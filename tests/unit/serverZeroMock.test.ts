import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from '../../server/db.js'
import { createRealServer } from '../../server/index.js'

function createFakeRos() {
  const handlers = new Map<string, Set<(m: any) => void>>()
  const published: Array<{ topic: string; type: string; msg: any }> = []
  let connected = true
  return {
    published,
    setConnected(v: boolean) { connected = v },
    connect() {},
    close() {},
    isConnected: () => connected,
    onStatus: () => () => {},
    subscribe(topic: string, _type: string, cb: (m: any) => void) {
      if (!handlers.has(topic)) handlers.set(topic, new Set())
      handlers.get(topic)!.add(cb)
      return () => handlers.get(topic)?.delete(cb)
    },
    publish(topic: string, type: string, msg: any) {
      published.push({ topic, type, msg })
      return connected
    },
    async callService() { return {} },
    emit(topic: string, msg: any) {
      for (const cb of handlers.get(topic) || []) cb(msg)
    },
    countPublished(topic: string) { return published.filter((p) => p.topic === topic).length },
  }
}

const silentLogger = { log() {}, info() {}, warn() {}, error() {} }

describe('VM 真实后端 server/（零 Mock、SQLite 真实落库逻辑）', () => {
  let fakeRos: ReturnType<typeof createFakeRos>
  let server: any
  let base = ''
  let adminToken = ''
  let viewerToken = ''

  beforeAll(async () => {
    fakeRos = createFakeRos()
    server = await createRealServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      rosClient: fakeRos,
      logger: silentLogger,
    })
    await server.start()
    base = `http://127.0.0.1:${server.port()}`
  })

  afterAll(async () => {
    if (server) await server.stop()
  })

  async function api(path: string, method = 'GET', body?: any, token = adminToken) {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const resp = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    return { status: resp.status, body: await resp.json() }
  }

  it('数据库首次初始化严格只有 3 账号 + 6 规则 + 3 模板，历史/告警/日志全为 0', () => {
    const db = createDatabase({ dbPath: ':memory:' })
    expect(db.stats()).toMatchObject({ users: 3, rules: 6, templates: 3, alarms: 0, track: 0, sensor: 0, logs: 0 })
    db.close()
  })

  it('登录鉴权、getInfo 角色权限与 viewer 越权 403 拦截', async () => {
    const bad = await api('/api/auth/login', 'POST', { username: 'admin', password: 'wrong' }, '')
    expect(bad.body.code).toBe(500)

    const okLogin = await api('/api/auth/login', 'POST', { username: 'admin', password: 'admin123' }, '')
    expect(okLogin.status).toBe(200)
    expect(okLogin.body.code).toBe(200)
    adminToken = okLogin.body.data.access_token
    expect(adminToken).toBeTruthy()

    const vLogin = await api('/api/auth/login', 'POST', { username: 'viewer', password: 'viewer123' }, '')
    viewerToken = vLogin.body.data.access_token

    const info = await api('/api/system/user/getInfo')
    expect(info.body.data.roles).toEqual(['admin'])
    expect(info.body.data.permissions).toContain('*:*:*')

    const forbidden = await api('/api/tasks/dispatch', 'POST', { steps: [{ type: 'wait', params: { duration: 1 } }], commandId: 'v_forbid' }, viewerToken)
    expect(forbidden.status).toBe(403)
  })

  it('任务下发后端单一发布到 ROS，commandId 幂等去重', async () => {
    const before = fakeRos.countPublished('/task_chain/command')
    const body = { steps: [{ type: 'wait', params: { duration: 2 } }], commandId: 'task_unit_1' }
    const r1 = await api('/api/tasks/dispatch', 'POST', body)
    expect(r1.body.code).toBe(200)
    expect(fakeRos.countPublished('/task_chain/command')).toBe(before + 1)
    const sent = fakeRos.published.filter((p) => p.topic === '/task_chain/command').pop()!
    expect(sent.type).toBe('std_msgs/msg/String')
    expect(JSON.parse(sent.msg.data).commandId).toBe('task_unit_1')

    const r2 = await api('/api/tasks/dispatch', 'POST', body)
    expect(r2.body.data.duplicate).toBe(true)
    expect(fakeRos.countPublished('/task_chain/command')).toBe(before + 1)
  })

  it('急停触发锁定、锁定期指令与任务返回 423、确认解锁后恢复', async () => {
    const estop = await api('/api/control/estop', 'POST', {})
    expect(estop.body.code).toBe(200)
    expect(estop.body.data.estopActive).toBe(true)

    const cmd = await api('/api/control/command', 'POST', { type: 'velocity', linear: 0.5 })
    expect(cmd.status).toBe(423)
    const task = await api('/api/tasks/dispatch', 'POST', { steps: [{ type: 'wait', params: {} }], commandId: 'during_estop' })
    expect(task.status).toBe(423)
    expect(fakeRos.published.some((p) => p.topic === '/safety_status' && p.msg.data === true)).toBe(true)

    const rel = await api('/api/control/estop/release', 'POST', {})
    expect(rel.body.data.estopActive).toBe(false)
    const cmdAfter = await api('/api/control/command', 'POST', { type: 'velocity', linear: 0.3 })
    expect(cmdAfter.body.code).toBe(200)
  })

  it('真实工况接口只下发 ROS 控制指令、绝不直写告警；真实温度超限由规则引擎产生告警', async () => {
    // 启动后尚未收到任何遥测时，不应产生启动噪声告警
    server.alarmEngine.evaluateOnce(Date.now())
    expect(server.db.countAlarms()).toBe(0)
    fakeRos.emit('/env/temperature', { temperature: 24.0 })
    server.alarmEngine.evaluateOnce(Date.now())
    const beforeAlarms = server.db.countAlarms()

    const r = await api('/api/control/test-condition', 'POST', { condition: 'env_temp_high' })
    expect(r.status).toBe(200)
    expect(r.body.code).toBe(200)
    expect(server.db.countAlarms()).toBe(beforeAlarms)
    const sentTest = fakeRos.published.filter((p) => p.topic === '/test_condition').pop()
    expect(sentTest).toBeTruthy()
    expect(JSON.parse(sentTest!.msg.data).condition).toBe('env_temp_high')

    // 模拟物理环境真实升温到 72.5℃ 后，规则引擎评估才产生告警
    fakeRos.emit('/env/temperature', { temperature: 72.5 })
    server.alarmEngine.evaluateOnce(Date.now())
    expect(server.db.countAlarms()).toBe(beforeAlarms + 1)
    const list = await api('/api/ops/monitor/alarms')
    const item = list.body.data.find((a: any) => a.type === 'sensor_anomaly' && !a.recovered)
    expect(item).toBeTruthy()
    expect(Number(item.triggerValue)).toBe(72.5)

    const ack = await api(`/api/ops/monitor/alarms/${encodeURIComponent(item.alarmId)}/ack`, 'POST')
    expect(ack.body.data).toBe(true)

    fakeRos.emit('/env/temperature', { temperature: 24.0 })
    server.alarmEngine.evaluateOnce(Date.now())
    const afterList = await api('/api/ops/monitor/alarms')
    expect(afterList.body.data.find((a: any) => a.alarmId === item.alarmId).recovered).toBe(true)
  })

  it('历史轨迹只记录服务器启动后的真实遥测，支持时间范围过滤', async () => {
    expect(server.db.countTrack()).toBe(0)
    server.store.state.bridgeConnected = true
    fakeRos.emit('/odom', {
      pose: { pose: { position: { x: 1.2, y: 3.4 }, orientation: { z: 0, w: 1 } } },
      twist: { twist: { linear: { x: 0.5 }, angular: { z: 0 } } },
    })
    fakeRos.emit('/gps/fix', { latitude: 31.23055, longitude: 121.47388, altitude: 10 })
    const now = Date.now()
    server.recordTrackNow(now)

    const all = await api('/api/history/trajectory')
    expect(all.body.data.length).toBe(1)
    expect(Number(all.body.data[0].ts)).toBeGreaterThanOrEqual(server.serverStartAt)
    expect(Number(all.body.data[0].lng)).toBeCloseTo(121.47388, 5)

    const future = await api(`/api/history/trajectory?from=${now + 60000}`)
    expect(future.body.data).toEqual([])
  })
})
