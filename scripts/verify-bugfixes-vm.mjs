// 零 Mock VM 缺陷修复专项验收（非浏览器物理/接口层）：P0 旁路根治、地图库持久化与防穿越、SLAM 暂停独立回读
// 用法: node scripts/verify-bugfixes-vm.mjs [VM_IP]   （前置：VM 已部署修复后的 server/ 与 sim_bringup.sh 且 10 进程运行）
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'test-results', 'bugfix-verification')
fs.mkdirSync(outDir, { recursive: true })

const VM_IP = process.argv[2] || process.env.VM_IP || '192.168.88.128'
const BASE = process.env.ZERO_MOCK_BASE_URL || `http://${VM_IP}:3001`
const WS_GW = `ws://${VM_IP}:3001/api/rosbridge`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SSH_KEY = process.env.VM_SSH_KEY || path.join(rootDir, 'test-results', 'ssh', 'id_ed25519')
const KNOWN_HOSTS = process.env.VM_SSH_KNOWN_HOSTS || path.join(rootDir, 'test-results', 'ssh', 'known_hosts')
function sshBash(script, timeoutMs = 30000) {
  return execFileSync('ssh', ['-i', SSH_KEY, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${KNOWN_HOSTS}`, '-o', 'ConnectTimeout=10', `ugv@${VM_IP}`, 'bash', '-s'], { input: script, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 })
}

const report = { timestamp: new Date().toISOString(), vmIp: VM_IP, pass: false, checks: {}, metrics: {} }
function record(name, pass, detail = {}) {
  report.checks[name] = { pass: !!pass, detail }
  console.log(`${pass ? '[PASS]' : '[FAIL]'} ${name} ->`, JSON.stringify(detail).slice(0, 320))
}

async function login(username, password) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(10000),
  })
  const b = await r.json()
  if (!b?.data?.access_token) throw new Error(`登录失败 ${username}: ${JSON.stringify(b)}`)
  return b.data.access_token
}

async function api(method, pathname, body, token) {
  const headers = { Connection: 'close' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(BASE + pathname, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) })
  let j = null
  try { j = await r.json() } catch { /* ignore */ }
  return { status: r.status, body: j }
}

function openRosWs(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_GW}?token=${encodeURIComponent(token)}`)
    const t = setTimeout(() => { try { ws.terminate() } catch {} ; reject(new Error('网关 WS 握手超时')) }, 8000)
    ws.on('open', () => { clearTimeout(t); resolve(ws) })
    ws.on('unexpected-response', (_req, res) => { clearTimeout(t); reject(new Error(`网关拒绝握手 HTTP ${res.statusCode}`)) })
    ws.on('error', (e) => { clearTimeout(t); reject(e) })
  })
}

// 经指定角色 token 通过网关连续发指定话题若干秒，统计网关拒绝帧数并返回位移
async function probeGatewayPublish(token, sends, durationMs) {
  const ws = await openRosWs(token)
  let rejects = 0
  let odomFrames = 0
  const rejectMsgs = []
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString())
      if (m.op === 'status' && m.level === 'error') { rejects += 1; if (rejectMsgs.length < 6) rejectMsgs.push(m.msg) }
      if (m.op === 'publish' && m.topic === '/odom') odomFrames += 1
    } catch { /* ignore */ }
  })
  ws.send(JSON.stringify({ op: 'subscribe', id: 'sub_odom', topic: '/odom', throttle_rate: 100 }))
  for (const s of sends) {
    if (s.op === 'advertise' || s.op === 'publish') ws.send(JSON.stringify({ op: 'advertise', topic: s.topic, type: s.type || 'geometry_msgs/msg/Twist' }))
  }
  const iv = setInterval(() => {
    for (const s of sends) {
      try { ws.send(JSON.stringify({ op: 'publish', topic: s.topic, msg: s.msg })) } catch { /* ignore */ }
    }
  }, 100)
  await sleep(durationMs)
  clearInterval(iv)
  for (const topic of ['/cmd_vel']) {
    try { ws.send(JSON.stringify({ op: 'publish', topic, msg: { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } })) } catch {}
  }
  await sleep(300)
  ws.close()
  return { rejects, rejectMsgs, odomFrames }
}

const testMapName = 'qa_api_map_' + String(Date.now()).slice(-7)
let viewerToken = ''

try {
  const adminToken = await login('admin', 'admin123')
  await login('operator', 'operator123')
  viewerToken = await login('viewer', 'viewer123')

  // 0. 基线：急停未锁、SLAM 接收扫描、温度/场景恢复正常
  await api('POST', '/api/control/estop/release', {}, adminToken)
  await api('POST', '/api/control/test-condition', { condition: 'normal' }, adminToken)
  await api('POST', '/api/tasks/control', { action: 'stop' }, adminToken)
  await api('POST', '/api/slam/mapping', { action: 'start' }, adminToken)
  await sleep(1000)

  // 1. 直连 9090 必须不可达
  const directOk = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://${VM_IP}:9090`)
    const t = setTimeout(() => { try { ws.terminate() } catch {} ; resolve(false) }, 2500)
    ws.on('open', () => { clearTimeout(t); ws.close(); resolve(true) })
    ws.on('error', () => { clearTimeout(t); resolve(false) })
  })
  record('p0-direct-rosbridge-9090-closed', !directOk, { direct9090ConnectSucceeded: directOk })

  // 2. viewer 经网关发布运动/巡检/航点/服务全部被拒且车不动；只读订阅 /odom 正常
  const st0 = (await api('GET', '/api/control/state', undefined, viewerToken)).body.data
  const vProbe = await probeGatewayPublish(viewerToken, [
    { topic: '/cmd_vel', msg: { linear: { x: 0.8, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.3 } } },
    { topic: '/inspection_cmd', type: 'std_msgs/msg/String', msg: { data: JSON.stringify({ cmd: 'start' }) } },
    { topic: '/waypoint_user_path', type: 'geometry_msgs/msg/PoseArray', msg: { header: { frame_id: 'map' }, poses: [] } },
  ], 2200)
  await sleep(1200)
  const st1 = (await api('GET', '/api/control/state', undefined, viewerToken)).body.data
  const vMove = Math.hypot(st1.position.x - st0.position.x, st1.position.y - st0.position.y)
  record('p0-viewer-gateway-writes-blocked-no-motion',
    vProbe.rejects >= 5 && vProbe.odomFrames > 0 && vMove < 0.08,
    { rejects: vProbe.rejects, rejectSample: vProbe.rejectMsgs, odomTelemetryFrames: vProbe.odomFrames, viewerMovedMeters: Number(vMove.toFixed(4)) })

  // 3. viewer 直连 REST 越权写面（地图写盘/follow/planning/任务/控制）全部 403 且不写新地图快照
  const beforeSnapCount = Number(sshBash("ls -1 ~/ugv_server/data/maps/map_edited_*.pgm 2>/dev/null | wc -l").trim())
  const restChecks = []
  for (const [m, p, b] of [
    ['POST', '/api/map/save_edited', { width: 2, height: 2, data: [0, 0, 0, 0] }],
    ['POST', '/api/follow/start', {}],
    ['POST', '/api/follow/lock', { target_id: 1 }],
    ['POST', '/api/planning/route', { destination: { lat: 31.23, lng: 121.47 } }],
    ['POST', '/api/tasks/dispatch', { steps: [{ type: 'wait', params: { duration: 1 } }] }],
    ['POST', '/api/control/command', { type: 'velocity', linear: 0.5 }],
    ['POST', '/api/maps/save', { name: 'viewer_evil_map' }],
  ]) {
    const r = await api(m, p, b, viewerToken)
    restChecks.push({ path: p, status: r.status })
  }
  const afterSnapCount = Number(sshBash("ls -1 ~/ugv_server/data/maps/map_edited_*.pgm 2>/dev/null | wc -l").trim())
  record('p1-rest-rbac-closed-for-viewer',
    restChecks.every((r) => r.status === 403) && beforeSnapCount === afterSnapCount,
    { restChecks, mapEditedFilesBefore: beforeSnapCount, mapEditedFilesAfter: afterSnapCount })

  // 4. admin 阳性对照：同一网关发送 /cmd_vel 能真实驱动车辆（证明拦截来自 RBAC 而非网关坏了）
  const aPos0 = (await api('GET', '/api/control/state', undefined, adminToken)).body.data.position
  const aProbe = await probeGatewayPublish(adminToken, [
    { topic: '/cmd_vel', msg: { linear: { x: 0.45, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } },
  ], 1200)
  await sleep(600)
  const aPos1 = (await api('GET', '/api/control/state', undefined, adminToken)).body.data.position
  const aMove = Math.hypot(aPos1.x - aPos0.x, aPos1.y - aPos0.y)
  record('p0-admin-positive-control-moves-via-gateway', aMove > 0.12 && aProbe.rejects === 0, { adminMovedMeters: Number(aMove.toFixed(3)), adminRejects: aProbe.rejects })
  await api('POST', '/api/control/command', { type: 'velocity', linear: 0, angular: 0 }, adminToken).catch(() => {})

  // 5. 磁盘地图库：命名保存官方落盘、409 防覆盖、读取含未知 -1、删除真实删文件、防路径穿越
  const save1 = await api('POST', '/api/maps/save', { name: testMapName }, adminToken)
  const vmFilesExist = sshBash(`test -s ~/ugv_server/data/maps/${testMapName}.pgm && test -s ~/ugv_server/data/maps/${testMapName}.yaml && echo YES || echo NO`).trim()
  const conflict = await api('POST', '/api/maps/save', { name: testMapName }, adminToken)
  const list = await api('GET', '/api/maps', undefined, viewerToken)
  const readBack = await api('GET', `/api/maps/${testMapName}`, undefined, viewerToken)
  const hasUnknown = Array.isArray(readBack.body?.data?.data) && readBack.body.data.data.includes(-1)
  const badName = await api('POST', '/api/maps/save', { name: '../evil_map' }, adminToken)
  const traversalDelete = await api('DELETE', '/api/maps/..%2F..%2Fdata%2Fugv', undefined, adminToken)
  const sqliteIntact = sshBash("test -s ~/ugv_server/data/ugv.sqlite && echo INTACT").trim()
  const del = await api('DELETE', `/api/maps/${testMapName}`, undefined, adminToken)
  const vmFilesGone = sshBash(`test ! -e ~/ugv_server/data/maps/${testMapName}.pgm && test ! -e ~/ugv_server/data/maps/${testMapName}.yaml && echo YES || echo NO`).trim()
  record('map-library-real-persistence-and-traversal-safe',
    save1.status === 200 && vmFilesExist === 'YES' && conflict.status === 409 &&
    list.body.data.some((m) => m.name === testMapName) && readBack.status === 200 && hasUnknown &&
    badName.status === 400 && sqliteIntact === 'INTACT' && del.status === 200 && vmFilesGone === 'YES',
    { saveStatus: save1.status, vmFilesExist, conflictStatus: conflict.status, hasUnknown, badNameStatus: badName.status, traversalDeleteStatus: traversalDelete.status, sqliteIntact, deleteStatus: del.status, vmFilesGone })

  // 6. SLAM 暂停/继续：后端返回与 VM 独立 ros2 param get 结果一致，重复暂停不会误翻转回继续
  await api('POST', '/api/slam/mapping', { action: 'start' }, adminToken)
  const pA = await api('POST', '/api/slam/mapping', { action: 'stop' }, adminToken)
  const paramA1 = sshBash("set +u; source /opt/ros/humble/setup.bash; set -u; ros2 param get /slam_toolbox paused_new_measurements 2>/dev/null | tr -d '\\r'").trim()
  const pB = await api('POST', '/api/slam/mapping', { action: 'stop' }, adminToken)
  const paramA2 = sshBash("set +u; source /opt/ros/humble/setup.bash; set -u; ros2 param get /slam_toolbox paused_new_measurements 2>/dev/null | tr -d '\\r'").trim()
  const rA = await api('POST', '/api/slam/mapping', { action: 'start' }, adminToken)
  const paramR = sshBash("set +u; source /opt/ros/humble/setup.bash; set -u; ros2 param get /slam_toolbox paused_new_measurements 2>/dev/null | tr -d '\\r'").trim()
  record('slam-pause-resume-verified-by-ros2-param',
    pA.body?.data?.paused === true && /True/i.test(paramA1) && pB.body?.data?.paused === true && /True/i.test(paramA2) &&
    rA.body?.data?.mapping === true && /False/i.test(paramR),
    { pA: pA.body?.data, paramA1, pB: pB.body?.data, paramA2, rA: rA.body?.data, paramR })

  report.pass = Object.values(report.checks).every((c) => c.pass)
} catch (e) {
  report.fatalError = e?.stack || String(e)
  console.error('FATAL:', report.fatalError)
} finally {
  // 复原基础安全状态
  try {
    const t = viewerToken ? await login('admin', 'admin123') : ''
    if (t) {
      await api('POST', '/api/control/estop/release', {}, t)
      await api('POST', '/api/slam/mapping', { action: 'start' }, t)
      await api('POST', '/api/tasks/control', { action: 'stop' }, t)
      await api('POST', '/api/control/test-condition', { condition: 'normal' }, t)
      await api('DELETE', `/api/maps/${testMapName}`, undefined, t)
    }
  } catch { /* ignore */ }
  fs.writeFileSync(path.join(outDir, 'api-gateway-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log('API_GATEWAY_REPORT pass =', report.pass)
  process.exitCode = report.pass ? 0 : 1
}
