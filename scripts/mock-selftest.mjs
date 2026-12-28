import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { planGeoRoute, aStarGrid, metersToGeo, geoToMeters, BUILTIN_ZONES } from '../mock-server/planner.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

const HTTP_PORT = Number(process.env.SELFTEST_HTTP_PORT || 13001)
const ROS_PORT = Number(process.env.SELFTEST_ROS_PORT || 19090)
const HTTP_BASE = `http://127.0.0.1:${HTTP_PORT}`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function api(method, urlPath, body, token) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${HTTP_BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const ct = res.headers.get('content-type') || ''
  const json = ct.includes('json') ? await res.json() : null
  return { status: res.status, body: json, headers: res.headers, raw: res }
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    import('ws').then(({ WebSocket }) => {
      const ws = new WebSocket(url)
      ws.inbox = []
      ws.on('message', (raw) => {
        try {
          ws.inbox.push(JSON.parse(raw.toString()))
        } catch {}
      })
      const timer = setTimeout(() => reject(new Error(`WS 连接超时: ${url}`)), 3000)
      ws.on('open', () => {
        clearTimeout(timer)
        resolve(ws)
      })
      ws.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    }, reject)
  })
}

async function waitFor(predicate, timeoutMs, label) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const val = predicate()
    if (val) return val
    await sleep(40)
  }
  throw new Error(`等待超时 (${timeoutMs}ms): ${label}`)
}

async function main() {
  let createMockServer
  try {
    const expressCheck = await import('express')
    const wsCheck = await import('ws')
    if (!expressCheck || !wsCheck) throw new Error('empty module')
    ;({ createMockServer } = await import('../mock-server/index.js'))
  } catch (e) {
    console.error('依赖 express/ws 尚未安装就绪，请先等待 npm install 完成后再运行本脚本:', e.message)
    process.exit(1)
  }
  const { WebSocket } = await import('ws')

  const tmpDir = path.join(os.tmpdir(), `ugv-mock-selftest-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  fs.mkdirSync(tmpDir, { recursive: true })
  const server = await createMockServer({ httpPort: HTTP_PORT, rosbridgePort: ROS_PORT, dataDir: tmpDir })

  const openSockets = []
  let mjpegAbort = null
  const results = []
  const logPass = (name) => {
    results.push(name)
    console.log(`  [PASS] ${name}`)
  }

  try {
    await server.start()
    console.log(`Mock 自测服务已启动: ${HTTP_BASE}, rosbridge ws://127.0.0.1:${ROS_PORT}`)

    // 1. 认证、RBAC 与角色
    console.log('\n[1] 认证、角色权限与写保护')
    const badLogin = await api('POST', '/api/auth/login', { username: 'admin', password: 'wrong' })
    assert.equal(badLogin.status, 200)
    assert.equal(badLogin.body.code, 500)
    assert.match(badLogin.body.msg, /用户名或密码错误/)

    const adminLogin = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })
    assert.equal(adminLogin.body.code, 200)
    const adminToken = adminLogin.body.data.access_token
    assert.ok(typeof adminToken === 'string' && adminToken.length > 20)

    const info = await api('GET', '/api/system/user/getInfo', undefined, adminToken)
    assert.deepEqual(info.body.data.roles, ['admin'])
    assert.ok(info.body.data.permissions.includes('*:*:*'))
    assert.equal(info.body.data.user.userName, 'admin')

    const viewerToken = (await api('POST', '/api/auth/login', { username: 'viewer', password: 'viewer123' })).body.data.access_token
    const opToken = (await api('POST', '/api/auth/login', { username: 'operator', password: 'operator123' })).body.data.access_token
    assert.ok(viewerToken && opToken)

    const noTokenEstop = await api('POST', '/api/control/estop', {})
    assert.equal(noTokenEstop.status, 401)
    assert.equal(noTokenEstop.body.code, 401)

    const viewerEstop = await api('POST', '/api/control/estop', {}, viewerToken)
    assert.equal(viewerEstop.status, 403)
    assert.equal(viewerEstop.body.code, 403)
    const viewerScenario = await api('POST', '/api/sim/scenario', { type: 'low_battery' }, viewerToken)
    assert.equal(viewerScenario.status, 403)
    const viewerUsers = await api('GET', '/api/system/users', undefined, viewerToken)
    assert.equal(viewerUsers.status, 403)
    const operatorRules = await api('PUT', '/api/alarms/rules', [], opToken)
    assert.equal(operatorRules.status, 403)

    // 角色修改后 getInfo 返回最新角色权限（改 viewer 账号为 operator 再改回 viewer）
    const usersList = (await api('GET', '/api/system/users', undefined, adminToken)).body.data
    const viewerRow = usersList.find((u) => u.userName === 'viewer')
    await api('PUT', `/api/system/users/${viewerRow.userId}/role`, { role: 'operator' }, adminToken)
    const infoAfterRole = await api('GET', '/api/system/user/getInfo', undefined, viewerToken)
    assert.deepEqual(infoAfterRole.body.data.roles, ['operator'])
    assert.ok(infoAfterRole.body.data.permissions.includes('control:manual'))
    await api('PUT', `/api/system/users/${viewerRow.userId}/role`, { role: 'viewer' }, adminToken)
    logPass('登录/错密、getInfo、401/403、admin 改角色实时生效')

    // /api/ws 心跳与事件收集
    const apiWs = await connectWs(`ws://127.0.0.1:${HTTP_PORT}/api/ws`)
    openSockets.push(apiWs)
    const apiWsMsgs = apiWs.inbox
    await waitFor(() => apiWsMsgs.some((m) => m.type === 'hello'), 2000, '/api/ws hello')
    apiWs.send(JSON.stringify({ type: 'ping', timestamp: 123456 }))
    await waitFor(() => apiWsMsgs.some((m) => m.type === 'pong' && m.timestamp === 123456), 2000, '/api/ws pong')
    logPass('/api/ws hello 与 ping/pong')

    // 2. rosbridge 协议、服务与话题推送
    console.log('\n[2] rosbridge 协议、PointCloud2 / OccupancyGrid 解码')
    const rosWs = await connectWs(`ws://127.0.0.1:${ROS_PORT}`)
    openSockets.push(rosWs)
    const rosMsgs = rosWs.inbox
    rosWs.send(JSON.stringify({ op: 'call_service', service: '/rosapi/topics', args: {}, id: 's1' }))
    const topicsResp = await waitFor(() => rosMsgs.find((m) => m.op === 'service_response' && m.id === 's1'), 2000, 'service_response s1')
    assert.equal(topicsResp.result, true)
    assert.ok(Array.isArray(topicsResp.values.topics) && topicsResp.values.topics.length > 10)
    assert.equal(topicsResp.values.topics.length, topicsResp.values.types.length)

    rosWs.send(JSON.stringify({ op: 'call_service', service: '/rosapi/get_time', args: [], id: 'time1' }))
    const timeResp = await waitFor(() => rosMsgs.find((m) => m.op === 'service_response' && m.id === 'time1'), 2000, 'get_time')
    assert.ok(timeResp.values.time.sec > 1700000000)
    rosWs.send(JSON.stringify({ op: 'call_service', service: '/rosapi/topic_type', args: { topic: '/odom' }, id: 'tt1' }))
    const typeResp = await waitFor(() => rosMsgs.find((m) => m.op === 'service_response' && m.id === 'tt1'), 2000, 'topic_type')
    assert.match(typeResp.values.type, /Odometry/)

    const odomMark = rosMsgs.length
    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/odom', type: 'nav_msgs/msg/Odometry', id: 'sub_odom' }))
    await waitFor(() => rosMsgs.slice(odomMark).filter((m) => m.op === 'publish' && m.topic === '/odom').length >= 3, 1000, '/odom 1秒内≥3帧')
    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/map', type: 'nav_msgs/msg/OccupancyGrid', id: 'sub_map' }))
    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/points2', type: 'sensor_msgs/msg/PointCloud2', id: 'sub_pc' }))
    const mapMsg = await waitFor(() => rosMsgs.find((m) => m.op === 'publish' && m.topic === '/map')?.msg, 2000, '/map 推送')
    assert.equal(typeof mapMsg.data, 'string')
    const mapBytes = Buffer.from(mapMsg.data, 'base64')
    assert.equal(mapBytes.length, mapMsg.info.width * mapMsg.info.height)
    assert.ok(mapBytes.includes(100) && mapBytes.includes(0))

    const pcMsg = await waitFor(() => rosMsgs.find((m) => m.op === 'publish' && m.topic === '/points2')?.msg, 2000, '/points2 推送')
    assert.equal(pcMsg.point_step, 12)
    assert.ok(pcMsg.width >= 800 && pcMsg.width <= 2000)
    assert.ok(Array.isArray(pcMsg.data) && pcMsg.data.length === pcMsg.width * pcMsg.point_step)
    const u8 = new Uint8Array(pcMsg.data)
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
    let finiteCount = 0
    for (let i = 0; i < pcMsg.width; i++) {
      const x = view.getFloat32(i * 12, true)
      const y = view.getFloat32(i * 12 + 4, true)
      if (Number.isFinite(x) && Number.isFinite(y) && (Math.abs(x) > 0.01 || Math.abs(y) > 0.01)) finiteCount++
    }
    assert.ok(finiteCount >= 800, `PointCloud2 有效点不足: ${finiteCount}`)

    // 同时验证 3001 上的 /api/rosbridge 路径也可用
    const rosViaHttp = await connectWs(`ws://127.0.0.1:${HTTP_PORT}/api/rosbridge`)
    openSockets.push(rosViaHttp)
    rosViaHttp.close()
    logPass('rosapi 服务应答（id 原样回传）、/odom 10Hz、OccupancyGrid base64、PointCloud2 二进制布局有效点 ≥800')

    // 3. 手动速度、急停、幂等与 /api/ws 急停广播
    console.log('\n[3] 速度驱动、急停优先级与指令幂等')
    const xBefore = server.getState().physics.x
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/cmd_vel', msg: { linear: { x: 0.8, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.2 } } }))
    await sleep(800)
    const stMoving = server.getState()
    assert.ok(stMoving.speedKmh > 1 && stMoving.physics.x !== xBefore, `速度未变化: ${stMoving.speedKmh}`)

    const estopRes = await api('POST', '/api/control/estop', {}, adminToken)
    assert.equal(estopRes.body.code, 200)
    assert.equal(estopRes.body.data.estopActive, true)
    assert.equal(server.getState().estopActive, true)
    assert.equal(server.getState().physics.vx, 0)
    await waitFor(() => apiWsMsgs.some((m) => m.type === 'estop' && m.data.active === true), 1000, '/api/ws estop 广播')

    rosWs.send(JSON.stringify({ op: 'publish', topic: '/cmd_vel', msg: { linear: { x: 1.2, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } }))
    await sleep(400)
    assert.equal(server.getState().physics.vx, 0)
    const cmdLocked = await api('POST', '/api/control/command', { type: 'velocity', linear: 1 }, adminToken)
    assert.equal(cmdLocked.status, 423)

    const releaseRes = await api('POST', '/api/control/estop/release', {}, adminToken)
    assert.equal(releaseRes.body.data.estopActive, false)
    assert.equal(server.getState().estopActive, false)

    const firstCmd = await api('POST', '/api/control/command', { commandId: 'idem-test-001', type: 'velocity', linear: 0.5, speedLimitKmh: 5 }, adminToken)
    assert.equal(firstCmd.body.code, 200)
    const tvxAfterFirst = server.getState().physics.targetVx
    const dupCmd = await api('POST', '/api/control/command', { commandId: 'idem-test-001', type: 'velocity', linear: 1.2 }, adminToken)
    assert.equal(dupCmd.body.code, 200)
    assert.equal(dupCmd.body.duplicate, true)
    assert.equal(server.getState().physics.targetVx, tvxAfterFirst)
    await api('POST', '/api/control/command', { type: 'velocity', linear: 0 }, adminToken)
    logPass('/cmd_vel 驱动速度、急停锁速与 WS 广播、急停中指令 423、commandId 幂等缓存')

    // 4. 模板 CRUD 与任务链 pause/resume/stop + 航点巡检
    console.log('\n[4] 任务模板 CRUD、任务链状态机与巡检')
    const listRes = await api('GET', '/api/task/template/list?pageNum=1&pageSize=20', undefined, adminToken)
    assert.equal(listRes.body.code, 200)
    assert.ok(listRes.body.total >= 3)
    const demoTpl = listRes.body.rows.find((t) => t.code === 'TPL_DEMO_001')
    assert.ok(demoTpl && demoTpl.name.includes('A点') && demoTpl.steps.length === 5)

    const addRes = await api('POST', '/api/task/template/add', { name: '自测模板', steps: [{ type: 'wait', params: { duration: 2 } }] }, adminToken)
    const newId = addRes.body.data.id
    assert.ok(addRes.body.code === 200 && newId)
    const editRes = await api('PUT', '/api/task/template/edit', { id: newId, name: '自测模板-改' }, adminToken)
    assert.equal(editRes.body.msg, '修改成功')
    await api('PUT', '/api/task/template/changeStatus', { id: newId, enabled: false }, adminToken)
    const gotTpl = await api('GET', `/api/task/template/${newId}`, undefined, adminToken)
    assert.equal(gotTpl.body.data.name, '自测模板-改')
    assert.equal(gotTpl.body.data.enabled, false)
    await api('DELETE', `/api/task/template/${newId}`, undefined, adminToken)
    const afterDel = await api('GET', `/api/task/template/${newId}`, undefined, adminToken)
    assert.equal(afterDel.body.data, null)
    const allTpl = await api('GET', '/api/task/template/all', undefined, adminToken)
    assert.ok(Array.isArray(allTpl.body.data))

    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/task_chain/status', type: 'std_msgs/msg/String', id: 'sub_tc' }))
    const statusLog = []
    const onStatusRaw = (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/task_chain/status') statusLog.push(JSON.parse(m.msg.data))
      } catch {}
    }
    rosWs.on('message', onStatusRaw)

    const customSteps = [
      { type: 'nav', params: { x: 4, y: -2 } },
      { type: 'avoid', params: { x: 5, y: 3 } },
      { type: 'photo', params: { camera: 'front' } },
      { type: 'park', params: {} },
    ]
    const viewerDispatch = await api('POST', '/api/tasks/dispatch', { steps: customSteps }, viewerToken)
    assert.equal(viewerDispatch.status, 403)

    const disp = await api('POST', '/api/tasks/dispatch', { steps: customSteps, commandId: 'task-cmd-1' }, adminToken)
    assert.equal(disp.body.code, 200)
    assert.equal(disp.body.data.accepted, true)
    await waitFor(() => statusLog.some((s) => s.status === 'running'), 2000, '任务 running 状态')
    statusLog.length = 0
    await sleep(500)
    const pEarly = statusLog[statusLog.length - 1].progress
    await sleep(700)
    const pLater = statusLog[statusLog.length - 1].progress
    assert.ok(pLater > pEarly, `进度未增长: ${pEarly} -> ${pLater}`)
    const runningSnap = statusLog[statusLog.length - 1]
    assert.ok(runningSnap.current_step_name && runningSnap.current_step_name.length > 0)
    assert.ok(runningSnap.remaining_sec >= 0 && Number.isInteger(runningSnap.remaining_sec))

    await api('POST', '/api/tasks/control', { action: 'pause' }, adminToken)
    await waitFor(() => statusLog.some((s) => s.status === 'paused'), 1500, '任务 paused')
    statusLog.length = 0
    await sleep(700)
    assert.ok(statusLog.length >= 2)
    const pausedProgressSet = new Set(statusLog.map((s) => s.progress))
    assert.equal(pausedProgressSet.size, 1, `暂停时进度仍在变化: ${[...pausedProgressSet].join(',')}`)

    await api('POST', '/api/tasks/control', { action: 'resume' }, adminToken)
    statusLog.length = 0
    await sleep(900)
    const resumed = statusLog.filter((s) => s.status === 'running')
    assert.ok(resumed.length >= 2 && resumed[resumed.length - 1].progress > resumed[0].progress, '恢复后进度未继续增长')

    await api('POST', '/api/tasks/control', { action: 'stop' }, adminToken)
    await waitFor(() => statusLog.some((s) => s.status === 'stopped'), 1500, '任务 stopped')
    assert.equal(server.getState().taskStatus.status, 'stopped')
    rosWs.off('message', onStatusRaw)

    // 航点巡检 start / stop / unreachable
    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/inspection_status', type: 'std_msgs/msg/String', id: 'sub_insp' }))
    const inspLog = []
    const onInspRaw = (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/inspection_status') inspLog.push(JSON.parse(m.msg.data))
      } catch {}
    }
    rosWs.on('message', onInspRaw)
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: JSON.stringify({ cmd: 'start', waypoints: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }) } }))
    await waitFor(() => inspLog.some((s) => s.status === 'running'), 1500, '巡检 running')
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: JSON.stringify({ cmd: 'pause' }) } }))
    await waitFor(() => inspLog.some((s) => s.status === 'paused'), 1500, '巡检 paused')
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: JSON.stringify({ cmd: 'resume' }) } }))
    await sleep(400)
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: JSON.stringify({ cmd: 'stop' }) } }))
    await waitFor(() => inspLog.some((s) => s.status === 'idle'), 1500, '巡检 idle')
    rosWs.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: JSON.stringify({ cmd: 'start', waypoints: [{ x: 999, y: 999 }] }) } }))
    await waitFor(() => inspLog.some((s) => s.status === 'error: unreachable' && s.error === 'unreachable'), 1500, '巡检不可达')
    rosWs.off('message', onInspRaw)
    logPass('模板 CRUD 全流程、任务进度增长/暂停冻结/恢复/终止、巡检 start/pause/resume/stop/不可达')

    // 5. 六类告警、规则修改、task_fail 与 cmd_fail
    console.log('\n[5] 6 类告警注入、确认、规则与失败场景')
    const scenarioTypes = [
      ['low_battery', 'low_battery'],
      ['overspeed', 'overspeed'],
      ['obstacle_near', 'obstacle_near'],
      ['loc_lost', 'loc_lost'],
      ['sensor_anomaly', 'sensor_anomaly'],
      ['offline', 'offline'],
    ]
    for (const [scenarioKey, alarmType] of scenarioTypes) {
      const inj = await api('POST', '/api/sim/scenario', { type: scenarioKey }, adminToken)
      assert.equal(inj.body.code, 200)
      const list = (await api('GET', `/api/ops/monitor/alarms?type=${alarmType}`, undefined, adminToken)).body.data
      const found = list.find((a) => !a.acked && !a.recovered)
      assert.ok(found, `场景 ${scenarioKey} 未生成 ${alarmType} 活跃告警`)
      assert.ok(found.triggerValue !== undefined && found.triggerValue !== null && found.triggerValue !== '')
      assert.ok(found.createdAt && !Number.isNaN(Date.parse(found.createdAt)))
    }
    await waitFor(() => new Set(apiWsMsgs.filter((m) => m.type === 'alarm').map((m) => m.data.type)).size >= 6, 2000, 'WS 收到 6 类告警广播')

    // 传感器异常帧断言：异常注入期间存在 null / 78.5 温度帧，同时保留 24℃ 正常帧
    rosWs.send(JSON.stringify({ op: 'subscribe', topic: '/env/temperature', type: 'sensor_msgs/msg/Temperature', id: 'sub_temp' }))
    const temps = []
    const onTempRaw = (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/env/temperature') temps.push(m.msg.temperature)
      } catch {}
    }
    rosWs.on('message', onTempRaw)
    await sleep(1300)
    rosWs.off('message', onTempRaw)
    assert.ok(temps.some((t) => t === null) && temps.some((t) => t > 70) && temps.some((t) => t > 20 && t < 30), `温度异常交替帧不符合预期: ${JSON.stringify(temps.slice(0, 20))}`)

    const ackTarget = (await api('GET', '/api/ops/monitor/alarms?type=overspeed', undefined, adminToken)).body.data[0]
    const ackRes = await api('POST', `/api/ops/monitor/alarms/${ackTarget.alarmId}/ack`, {}, adminToken)
    assert.equal(ackRes.body.data, true)
    const ackedList = (await api('GET', '/api/ops/monitor/alarms?type=overspeed&acked=true', undefined, adminToken)).body.data
    assert.ok(ackedList.some((a) => a.alarmId === ackTarget.alarmId))

    const rulesRes = await api('GET', '/api/alarms/rules', undefined, adminToken)
    const rules = rulesRes.body.data.map((r) => (r.key === 'overspeed' ? { ...r, threshold: 10 } : r))
    const putRules = await api('PUT', '/api/alarms/rules', { rules }, adminToken)
    assert.equal(putRules.body.code, 200)
    assert.equal(putRules.body.data.find((r) => r.key === 'overspeed').threshold, 10)

    await api('POST', '/api/sim/scenario', { type: 'task_fail' }, adminToken)
    await waitFor(() => {
      const st = server.getState().taskStatus
      return st.status === 'error' && st.reason.includes('障碍物')
    }, 2500, 'task_fail 任务进入 error 且 reason 非空')
    assert.equal(server.getState().taskStatus.reason, '检测到障碍物，任务终止')

    await api('POST', '/api/sim/scenario', { type: 'cmd_fail' }, adminToken)
    const failCmd = await api('POST', '/api/control/command', { commandId: 'cmd-fail-503-1', type: 'velocity', linear: 0.5 }, adminToken)
    assert.equal(failCmd.status, 503)
    assert.equal(failCmd.body.code, 503)

    await api('POST', '/api/sim/scenario', { type: 'normal' }, adminToken)
    // 同一 commandId 在 cmd_fail 关闭后重试成功（503 未进入幂等缓存）
    const retrySameCmd = await api('POST', '/api/control/command', { commandId: 'cmd-fail-503-1', type: 'velocity', linear: 0.5 }, adminToken)
    assert.equal(retrySameCmd.status, 200)
    assert.equal(retrySameCmd.body.code, 200)
    await api('POST', '/api/control/command', { type: 'velocity', linear: 0 }, adminToken)

    await sleep(300)
    const activeAfterNormal = (await api('GET', '/api/ops/monitor/alarms', undefined, adminToken)).body.data.filter(
      (a) => !a.acked && !a.recovered && scenarioTypes.some(([, t]) => t === a.type)
    )
    assert.equal(activeAfterNormal.length, 0, `normal 后仍有未恢复告警: ${activeAfterNormal.map((a) => a.type).join(',')}`)
    logPass('6 类告警触发值/时间戳/WS 广播/确认/规则修改、传感器异常帧、task_fail、cmd_fail 503 恢复与 normal 全部恢复')

    // 6. A* 规划纯函数与接口
    console.log('\n[6] 路径规划 A* 纯函数与接口')
    const wallGrid = [
      [0, 0, 0, 0, 0],
      [0, 1, 1, 1, 0],
      [0, 0, 0, 0, 0],
    ]
    const gridPath = aStarGrid(wallGrid, { x: 0, y: 1 }, { x: 4, y: 1 })
    assert.ok(gridPath && gridPath.length > 5)
    assert.ok(gridPath.every((c) => !wallGrid[c.y][c.x]))

    const originGeo = metersToGeo(-6, 3)
    const destGeo = metersToGeo(14, 3)
    const avoidCenterGeo = metersToGeo(2, -2)
    const avoidCenterM = { x: 2, y: -2 }
    const avoidRadius = 3.5
    const pureRoute = planGeoRoute({
      origin: originGeo,
      destination: destGeo,
      waypoints: [metersToGeo(0, 6)],
      avoidZones: [{ lat: avoidCenterGeo.lat, lng: avoidCenterGeo.lng, radius: avoidRadius }],
    })
    assert.ok(pureRoute.points.length > 2 && pureRoute.distanceMeters > 0)
    assert.equal(pureRoute.waypointsCount, 1)
    for (const p of pureRoute.points) {
      const m = geoToMeters(p.lat, p.lng)
      for (const z of BUILTIN_ZONES) {
        assert.ok(Math.hypot(m.x - z.x, m.y - z.y) >= z.r - 0.05, `路径点穿入内置障碍 (${z.x},${z.y}) r=${z.r}: (${m.x.toFixed(2)},${m.y.toFixed(2)})`)
      }
      assert.ok(Math.hypot(m.x - avoidCenterM.x, m.y - avoidCenterM.y) >= avoidRadius - 0.05, `路径点穿入自定义障碍区: (${m.x.toFixed(2)},${m.y.toFixed(2)})`)
    }
    const routeApi = await api('POST', '/api/planning/route', { origin: originGeo, destination: destGeo, waypoints: [metersToGeo(0, 6)] }, adminToken)
    assert.equal(routeApi.body.code, 200)
    assert.ok(routeApi.body.data.points.length > 2 && routeApi.body.data.distanceMeters > 0)
    logPass('planGeoRoute / aStarGrid 不穿障碍、HTTP 规划接口正常')

    // 7. 历史预填三色轨迹与传感器
    console.log('\n[7] 历史预填数据')
    const traj = (await api('GET', '/api/history/trajectory', undefined, adminToken)).body.data
    assert.ok(traj.length >= 1000, `预填轨迹不足 1000: ${traj.length}`)
    const sources = new Set(traj.map((t) => t.source))
    assert.ok(sources.has('normal') && sources.has('alarm') && sources.has('manual'))
    const sampled = (await api('GET', '/api/history/trajectory?maxPoints=100', undefined, adminToken)).body.data
    assert.ok(sampled.length <= 100 && sampled.length > 50)
    const narrow = (await api('GET', `/api/history/trajectory?from=${traj[10].ts}&to=${traj[20].ts}`, undefined, adminToken)).body.data
    assert.ok(narrow.length >= 11 && narrow.every((t) => t.ts >= traj[10].ts && t.ts <= traj[20].ts))
    const sensors = (await api('GET', '/api/history/sensors', undefined, adminToken)).body.data
    assert.ok(sensors.length >= 1000 && sensors[0].imu && sensors[0].env && sensors[0].radar !== undefined)
    logPass('45 分钟预填 ≥1000 帧且含 normal/alarm/manual 三色、时间窗过滤、等距抽稀与同步传感器')

    // 8. HLS、MJPEG、RTMP demo 转流（依赖存在时）与断网重连窗口
    console.log('\n[8] HLS / MJPEG / RTMP 视频与断网重连模拟')
    const hlsInfo = await api('GET', '/api/video/hls-info')
    assert.equal(hlsInfo.body.data.sources.front, '/hls/front/index.m3u8')
    const m3u8Res = await fetch(`${HTTP_BASE}/hls/front/index.m3u8`)
    assert.equal(m3u8Res.status, 200)
    assert.match(await m3u8Res.text(), /#EXTM3U/)
    assert.match(m3u8Res.headers.get('content-type'), /mpegurl/)
    const tsOk = await fetch(`${HTTP_BASE}/hls/front/seg_0_000.ts`)
    assert.equal(tsOk.status, 200)
    assert.match(tsOk.headers.get('content-type'), /mp2t/)
    await tsOk.arrayBuffer()
    const tsRes = await fetch(`${HTTP_BASE}/hls/rtmp/nonexistent.m3u8`)
    assert.equal(tsRes.status, 404)

    const snap = await fetch(`${HTTP_BASE}/api/camera/snapshot.jpg`)
    assert.equal(snap.status, 200)
    assert.match(snap.headers.get('content-type'), /image\/jpeg/)
    const snapBuf = Buffer.from(await snap.arrayBuffer())
    assert.ok(snapBuf[0] === 0xff && snapBuf[1] === 0xd8, 'snapshot 非 JPEG 字节')

    mjpegAbort = new AbortController()
    const mjpegRes = await fetch(`${HTTP_BASE}/api/camera/mjpeg`, { signal: mjpegAbort.signal })
    assert.equal(mjpegRes.status, 200)
    assert.match(mjpegRes.headers.get('content-type'), /multipart\/x-mixed-replace/)
    const reader = mjpegRes.body.getReader()
    const firstChunk = await Promise.race([reader.read(), sleep(5000).then(() => { throw new Error('MJPEG 首帧超时') })])
    const chunkStr = Buffer.from(firstChunk.value).toString('latin1')
    assert.ok(chunkStr.includes('--frame') && chunkStr.includes('image/jpeg'))
    await reader.cancel().catch(() => {})
    mjpegAbort.abort()
    mjpegAbort = null

    const badRelay = await api('POST', '/api/video/rtmp-relay', { url: 'http://not-rtmp.example/live' }, adminToken)
    assert.equal(badRelay.body.code, 400)
    const badUnknown = await api('GET', '/api/does-not-exist')
    assert.equal(badUnknown.status, 404)
    assert.deepEqual(badUnknown.body, { code: 404, msg: '接口不存在' })

    console.log('  纯 ffmpeg 本地 RTMP 服务端启动：启动本地 RTMP demo 并实测 RTMP -> HLS 转流...')
    const demo = await api('POST', '/api/video/rtmp-demo', { action: 'start' }, adminToken)
    assert.equal(demo.body.code, 200, JSON.stringify(demo.body))
    const rtmpUrl = demo.body.data.rtmpUrl
    let relayId = ''
    try {
      const relay = await api('POST', '/api/video/rtmp-relay', { url: rtmpUrl }, adminToken)
      assert.equal(relay.body.code, 200, JSON.stringify(relay.body))
      relayId = relay.body.data.relayId
      const hlsUrl = relay.body.data.hlsUrl
      assert.ok(hlsUrl.startsWith(`/hls/rtmp/${relayId}/index.m3u8`))
      let playlistText = ''
      for (let i = 0; i < 24; i++) {
        const r = await fetch(`${HTTP_BASE}${hlsUrl}`)
        if (r.status === 200) {
          const t = await r.text()
          if (t.includes('#EXTM3U') && t.includes('.ts')) {
            playlistText = t
            break
          }
        }
        await sleep(500)
      }
      assert.ok(playlistText, 'RTMP 转流后的 m3u8 未能通过 /hls/rtmp 下载到含 TS 分片的有效内容')
      const segName = playlistText.split('\n').map((l) => l.trim()).find((l) => l.endsWith('.ts'))
      const segRes = await fetch(`${HTTP_BASE}/hls/rtmp/${relayId}/${segName}`)
      assert.equal(segRes.status, 200, 'TS 分片 HTTP 下载失败')
      const segBuf = await segRes.arrayBuffer()
      assert.ok(segBuf.byteLength > 1000, 'TS 分片内容过小')
      logPass(`真实本地 RTMP -> HLS 转流闭环成功（${rtmpUrl} -> ${hlsUrl}，分片 ${segName} ${segBuf.byteLength}B）`)
    } finally {
      if (relayId) {
        await api('DELETE', `/api/video/rtmp-relay/${relayId}`, undefined, adminToken)
      }
      await api('POST', '/api/video/rtmp-demo', { action: 'stop' }, adminToken)
    }

    // 地图保存与跟随接口
    const mapSave = await api('POST', '/api/map/save_edited', { virtual_walls: [{ id: 'w1', shape: 'rect', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] }, adminToken)
    assert.equal(mapSave.body.code, 200)
    assert.equal(mapSave.body.success, true)
    const followStart = await api('POST', '/api/follow/start', {})
    assert.equal(followStart.body.ok, true)
    const followStatus = await api('GET', '/api/follow/status')
    assert.equal(followStatus.body.data.running, true)
    await api('POST', '/api/follow/stop', {})
    logPass('HLS 静态 MIME、MJPEG multipart 流、快照 JPEG、地图保存、跟随状态与接口 404')

    // reconnect_test：真实断开现有客户端、窗口内拒绝新连接、窗口后自动恢复
    const beforeDrop = rosWs.readyState
    assert.equal(beforeDrop, WebSocket.OPEN)
    await api('POST', '/api/sim/scenario', { type: 'reconnect_test', durationMs: 1200 }, adminToken)
    await waitFor(() => rosWs.readyState === WebSocket.CLOSED, 1500, 'rosbridge 客户端被强制断开')
    await api('POST', '/api/sim/scenario', { type: 'reconnect_test', durationMs: 500 }, adminToken)
    const blockedOk = await new Promise((resolve) => {
      const probe = new WebSocket(`ws://127.0.0.1:${ROS_PORT}`)
      probe.on('open', () => {
        probe.close()
        resolve(true)
      })
      probe.on('error', () => resolve(false))
      probe.on('close', () => resolve(false))
    })
    assert.equal(blockedOk, false, '断网窗口内仍接受了新的 rosbridge 连接')
    await sleep(900)
    const reconnectedWs = await connectWs(`ws://127.0.0.1:${ROS_PORT}`)
    openSockets.push(reconnectedWs)
    reconnectedWs.close()
    logPass('reconnect_test 强制断开、窗口期拒绝连接、到期恢复接受连接')

    // 9. stop 清理验证
    console.log('\n[9] 服务停止与资源清理')
    await server.stop()
    assert.equal(server.getState().running, false)
    assert.equal(server.getState().activeRelays, 0)
    let portClosed = false
    try {
      await fetch(`${HTTP_BASE}/api/health`)
    } catch {
      portClosed = true
    }
    assert.equal(portClosed, true, 'stop 后 HTTP 端口仍在响应')
    logPass('server.stop() 关闭全部监听、定时器与连接')

    console.log(`\n全部自测通过（${results.length} 组）。临时目录: ${tmpDir}`)
  } finally {
    if (mjpegAbort) mjpegAbort.abort()
    for (const ws of openSockets) {
      try {
        ws.removeAllListeners()
        ws.terminate()
      } catch {}
    }
    await server.stop().catch(() => {})
    await sleep(200)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch (e) {
      console.warn('临时目录清理警告:', e.message)
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n[SELFTEST FAILED]', err?.stack || err)
    process.exit(1)
  })
