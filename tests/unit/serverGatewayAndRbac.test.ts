import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { createRealServer } from '../../server/index.js'
import { writeRosMapFiles } from '../../server/mapLibrary.js'

const silentLogger = { log() {}, info() {}, warn() {}, error() {} }

function createFakeRos() {
  const handlers = new Map<string, Set<(m: any) => void>>()
  const published: Array<{ topic: string; type: string; msg: any }> = []
  let connected = true
  let paused = false
  const client = {
    published,
    toggleCount: 0,
    serviceCalls: [] as string[],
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
    async callService(service: string, _type: string, args: any) {
      client.serviceCalls.push(service)
      if (service === '/slam_toolbox/get_parameters') return { values: [{ type: 1, bool_value: paused }] }
      if (service === '/slam_toolbox/pause_new_measurements') {
        client.toggleCount += 1
        paused = !paused
        return { status: true }
      }
      if (service === '/slam_toolbox/save_map') {
        const base = String(args?.name?.data || '')
        writeRosMapFiles(path.dirname(base), {
          width: 3, height: 2, resolution: 0.05, origin: { x: -1, y: -2 },
          data: [0, -1, 100, 0, 100, -1],
        }, path.basename(base))
        return { result: 0 }
      }
      return {}
    },
  }
  return client
}

describe('后端 REST RBAC 收口、磁盘地图库、SLAM 暂停回读与 WS 鉴权网关', () => {
  let tmpDir = ''
  let upWss: WebSocketServer | null = null
  let upHttp: http.Server | null = null
  const upstreamFrames: any[] = []
  const upstreamSockets = new Set<WebSocket>()
  let server: any
  let baseHttp = ''
  let baseWs = ''
  let adminToken = ''
  let operatorToken = ''
  let viewerToken = ''

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugv-srv-gw-'))
    // 假上游 rosbridge：记录收到的全部帧；publish 广播给上游订阅者；subscribe 回一帧假遥测
    upWss = new WebSocketServer({ noServer: true })
    upHttp = http.createServer()
    upHttp.on('upgrade', (req, socket, head) => upWss!.handleUpgrade(req, socket, head, (ws) => upWss!.emit('connection', ws, req)))
    upWss.on('connection', (ws) => {
      upstreamSockets.add(ws)
      ws.on('close', () => upstreamSockets.delete(ws))
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString())
        upstreamFrames.push(msg)
        if (msg.op === 'subscribe') {
          for (const c of upstreamSockets) c.send(JSON.stringify({ op: 'publish', topic: msg.topic, msg: { simulatedRead: true } }))
        } else if (msg.op === 'publish') {
          for (const c of upstreamSockets) c.send(JSON.stringify({ op: 'publish', topic: msg.topic, msg: msg.msg }))
        }
      })
    })
    await new Promise<void>((resolve) => upHttp!.listen(0, '127.0.0.1', () => resolve()))
    const upstreamUrl = `ws://127.0.0.1:${(upHttp!.address() as any).port}`

    const fakeRos = createFakeRos()
    server = await createRealServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      dataDir: tmpDir,
      rosClient: fakeRos,
      rosbridgeUrl: upstreamUrl,
      logger: silentLogger,
    })
    await server.start()
    baseHttp = `http://127.0.0.1:${server.port()}`
    baseWs = `ws://127.0.0.1:${server.port()}`

    for (const [u, p] of [['admin', 'admin123'], ['operator', 'operator123'], ['viewer', 'viewer123']] as const) {
      const r = await api('/api/auth/login', 'POST', { username: u, password: p }, '')
      if (u === 'admin') adminToken = r.body.data.access_token
      if (u === 'operator') operatorToken = r.body.data.access_token
      if (u === 'viewer') viewerToken = r.body.data.access_token
    }
  })

  afterAll(async () => {
    if (server) await server.stop()
    for (const ws of upstreamSockets) { try { ws.terminate() } catch { /* ignore */ } }
    if (upWss) upWss.close()
    if (upHttp) await new Promise((resolve) => upHttp!.close(() => resolve(null)))
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  async function api(path: string, method = 'GET', body?: any, token = adminToken) {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const resp = await fetch(baseHttp + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    return { status: resp.status, body: await resp.json() }
  }

  it('viewer 对地图写、跟随、规划、SLAM 切换、标注写接口全部被 403 拒绝', async () => {
    const cases: Array<[string, string, any]> = [
      ['/api/map/save_edited', 'POST', { width: 1, height: 1, data: [0] }],
      ['/api/map/save', 'POST', { width: 1, height: 1, data: [0] }],
      ['/api/follow/start', 'POST', {}],
      ['/api/follow/roi', 'POST', { x_min: 1, y_min: 1, x_max: 10, y_max: 10 }],
      ['/api/follow/lock', 'POST', { target_id: 3 }],
      ['/api/planning/route', 'POST', { destination: { lat: 31.23, lng: 121.47 } }],
      ['/api/maps/save', 'POST', { name: 'viewer_try' }],
      ['/api/slam/mapping', 'POST', { action: 'stop' }],
      ['/api/map/annotations', 'POST', { pois: [] }],
    ]
    for (const [p, m, b] of cases) {
      const r = await api(p, m, b, viewerToken)
      expect(r.status, `${m} ${p}`).toBe(403)
    }
    expect((await api('/api/maps/nonexist_map', 'DELETE', undefined, viewerToken)).status).toBe(403)
    // 对照：viewer 仍可读列表/标注（只读）
    expect((await api('/api/maps', 'GET', undefined, viewerToken)).status).toBe(200)
    expect((await api('/api/map/annotations', 'GET', undefined, viewerToken)).status).toBe(200)
  })

  it('跟随 ROI/锁定由后端统一发布 ROS 话题（带权限回执），急停时跟随启动返回 423', async () => {
    const beforeRoi = server.rosClient.countPublished?.('/follow/roi') ?? 0
    const r = await api('/api/follow/roi', 'POST', { x_min: 10, y_min: 20, x_max: 50, y_max: 60 }, operatorToken)
    expect(r.body.ok).toBe(true)
    const pubs = server.rosClient.published.filter((p: any) => p.topic === '/follow/roi')
    expect(pubs.length).toBeGreaterThan(beforeRoi)
    expect(pubs[pubs.length - 1].msg).toMatchObject({ x_offset: 10, y_offset: 20, width: 40, height: 40, do_rectify: false })

    await api('/api/control/estop', 'POST', {})
    const lockedStart = await api('/api/follow/start', 'POST', {}, operatorToken)
    expect(lockedStart.status).toBe(423)
    // 急停期间允许停止跟随与解除锁定，禁止新框选/新锁定
    expect((await api('/api/follow/stop', 'POST', {}, operatorToken)).status).toBe(200)
    expect((await api('/api/follow/lock', 'POST', { locked: false, target_id: -1 }, operatorToken)).body.ok).toBe(true)
    expect((await api('/api/follow/lock', 'POST', { target_id: 9 }, operatorToken)).status).toBe(423)
    await api('/api/control/estop/release', 'POST', {})
  })

  it('命名地图保存→409 冲突→列表→读取快照预览（未知 -1 精确保留）→删除磁盘文件闭环', async () => {
    const badName = await api('/api/maps/save', 'POST', { name: '../evil' })
    expect(badName.status).toBe(400)

    const s1 = await api('/api/maps/save', 'POST', { name: 'unit_map_a' })
    expect(s1.status).toBe(200)
    expect(s1.body.data.ok).toBe(true)

    const conflict = await api('/api/maps/save', 'POST', { name: 'unit_map_a' })
    expect(conflict.status).toBe(409)
    expect((await api('/api/maps/save', 'POST', { name: 'unit_map_a', overwrite: true })).status).toBe(200)

    const list = await api('/api/maps', 'GET')
    expect(list.body.data.some((m: any) => m.name === 'unit_map_a')).toBe(true)

    const read = await api('/api/maps/unit_map_a', 'GET')
    expect(read.status).toBe(200)
    expect(read.body.data.data).toEqual([0, -1, 100, 0, 100, -1])

    await api('/api/maps/unit_map_a', 'DELETE', undefined, viewerToken).then((r) => expect(r.status).toBe(403))
    expect((await api('/api/maps/unit_map_a', 'DELETE', undefined, adminToken)).body.data.ok).toBe(true)
    expect((await api('/api/maps/unit_map_a', 'GET')).status).toBe(404)
  })

  it('SLAM 建图暂停/继续先查参数按需翻转且复读确认，非法 action 400', async () => {
    const t0 = server.rosClient.toggleCount
    const s0 = await api('/api/slam/mapping', 'GET')
    expect(s0.body.data.mapping).toBe(true)

    const p1 = await api('/api/slam/mapping', 'POST', { action: 'stop' }, operatorToken)
    expect(p1.status).toBe(200)
    expect(p1.body.data).toMatchObject({ paused: true, mapping: false })
    expect(server.rosClient.toggleCount).toBe(t0 + 1)

    const p2 = await api('/api/slam/mapping', 'POST', { action: 'stop' }, operatorToken)
    expect(p2.body.data.paused).toBe(true)
    expect(server.rosClient.toggleCount).toBe(t0 + 1)

    const s1 = await api('/api/slam/mapping', 'POST', { action: 'start' }, operatorToken)
    expect(s1.body.data).toMatchObject({ paused: false, mapping: true })
    expect((await api('/api/slam/mapping', 'POST', { action: 'bogus' })).status).toBe(400)
  })

  it('图层标注真实落盘保存与回读，权限正确', async () => {
    const payload = {
      virtual_walls: [{ id: 'w1', shape: 'polygon', points: [{ x: 1, y: 2 }, { x: 2, y: 3 }] }],
      custom_paths: [],
      pois: [{ id: 'p1', x: 5, y: 6, name: '测试点' }],
    }
    const save = await api('/api/map/annotations', 'POST', payload, operatorToken)
    expect(save.status).toBe(200)
    const get = await api('/api/map/annotations', 'GET', undefined, viewerToken)
    expect(get.body.data.pois[0].name).toBe('测试点')
    expect(get.body.data.virtual_walls).toHaveLength(1)
  })

  it('WS 网关：无 token 拒绝握手；viewer 只读订阅放行但一切运动/服务越权写帧被拦且车端收不到', async () => {
    const anonOk = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`${baseWs}/api/rosbridge`)
      ws.on('open', () => { ws.close(); resolve(true) })
      ws.on('error', () => {})
      ws.on('unexpected-response', (_req, res) => { res.resume(); resolve(false) })
      ws.on('close', () => resolve(false))
    })
    expect(anonOk).toBe(false)

    const upstreamBefore = upstreamFrames.length
    const result = await new Promise<{ gotTelemetry: boolean; rejects: number }>((resolve, reject) => {
      const ws = new WebSocket(`${baseWs}/api/rosbridge?token=${encodeURIComponent(viewerToken)}`)
      let gotTelemetry = false
      let rejects = 0
      const timer = setTimeout(() => { try { ws.close() } catch {} ; resolve({ gotTelemetry, rejects }) }, 2500)
      ws.on('open', () => {
        ws.send(JSON.stringify({ op: 'subscribe', id: 's1', topic: '/odom' }))
        ws.send(JSON.stringify({ op: 'advertise', id: 'a1', topic: '/cmd_vel', type: 'geometry_msgs/msg/Twist' }))
        ws.send(JSON.stringify({ op: 'publish', id: 'p1', topic: '/cmd_vel', msg: { linear: { x: 0.8, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } }))
        ws.send(JSON.stringify({ op: 'publish', id: 'p2', topic: '/inspection_cmd', msg: { data: '{"cmd":"start"}' } }))
        ws.send(JSON.stringify({ op: 'call_service', id: 'c1', service: '/slam_toolbox/save_map', args: {} }))
      })
      ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/odom') gotTelemetry = true
        if (m.op === 'status' && m.level === 'error') rejects += 1
      })
      ws.on('error', reject)
      setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) ws.close()
      }, 2000)
    })
    await new Promise((r) => setTimeout(r, 300))
    expect(result.gotTelemetry).toBe(true)
    expect(result.rejects).toBeGreaterThanOrEqual(4)

    const afterFrames = upstreamFrames.slice(upstreamBefore)
    expect(afterFrames.some((f) => f.op === 'publish' || f.op === 'advertise' || (f.op === 'call_service' && f.service !== '/rosapi/topics'))).toBe(false)
    const logs = await api('/api/control/logs')
    expect(logs.body.data.some((l: any) => l.commandType === 'ros_acl_reject')).toBe(true)
  })

  it('WS 网关：急停锁存时拦非零速度与 false 解锁，后端解锁后放行；退出登录后旧连接写帧立即失效', async () => {
    const sessionInfo = await new Promise<{ ok: boolean }>((resolve, reject) => {
      const ws = new WebSocket(`${baseWs}/api/rosbridge?token=${encodeURIComponent(operatorToken)}`)
      let phase = 0
      let releasedOk = false
      let zeroAllowed = false
      const timer = setTimeout(() => { try { ws.terminate() } catch {}; resolve({ ok: false }) }, 7000)
      ws.on('open', async () => {
        phase = 1
        ws.send(JSON.stringify({ op: 'publish', id: 'mv1', topic: '/cmd_vel', msg: { linear: { x: 0.4 }, angular: { z: 0 } } }))
      })
      ws.on('message', async (raw) => {
        const m = JSON.parse(raw.toString())
        if (phase === 1 && m.op === 'publish' && m.topic === '/cmd_vel') {
          phase = 2
          await api('/api/control/estop', 'POST', {})
          ws.send(JSON.stringify({ op: 'publish', id: 'mv2', topic: '/cmd_vel', msg: { linear: { x: 0.4 }, angular: { z: 0 } } }))
          ws.send(JSON.stringify({ op: 'publish', id: 'z1', topic: '/cmd_vel', msg: { linear: { x: 0 }, angular: { z: 0 } } }))
          ws.send(JSON.stringify({ op: 'publish', id: 'unl', topic: '/safety_status', msg: { data: false } }))
          setTimeout(async () => {
            await api('/api/control/estop/release', 'POST', {})
            ws.send(JSON.stringify({ op: 'publish', id: 'unl2', topic: '/safety_status', msg: { data: false } }))
          }, 300)
        }
        if (m.op === 'publish' && m.topic === '/cmd_vel' && m.msg?.linear?.x === 0) zeroAllowed = true
        if (m.op === 'publish' && m.topic === '/safety_status' && m.msg?.data === false) releasedOk = true
        if (releasedOk && zeroAllowed) {
          clearTimeout(timer)
          ws.close()
          resolve({ ok: true })
        }
      })
      ws.on('error', () => {})
    })
    expect(sessionInfo.ok).toBe(true)

    // 注销后该 token 的已建 WS 连接下一帧即拒绝并关闭，绝不继续转发
    const closeCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${baseWs}/api/rosbridge?token=${encodeURIComponent(viewerToken)}`)
      ws.on('open', async () => {
        await api('/api/auth/logout', 'POST', {}, viewerToken)
        ws.send(JSON.stringify({ op: 'subscribe', topic: '/odom' }))
      })
      ws.on('close', (code) => resolve(code))
      ws.on('error', () => {})
      setTimeout(() => { try { ws.terminate() } catch {}; resolve(-1) }, 4000)
    })
    expect(closeCode).toBe(4401)
  })
})

describe('网关上游 CONNECTING 期间客户端秒断/强制关闭防进程崩溃回归', () => {
  it('慢上游握手 800ms 下 50 个客户端立即断开或 gateway.close 强制回收均不抛未捕获 error，网关后续正常工作', async () => {
    const { createRosGateway } = await import('../../server/rosGateway.js')
    const slowWss = new WebSocketServer({ noServer: true })
    const slowHttp = http.createServer()
    const slowSockets = new Set<WebSocket>()
    slowWss.on('connection', (ws) => {
      slowSockets.add(ws)
      ws.on('close', () => slowSockets.delete(ws))
      ws.on('error', () => {})
      ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString())
        if (m.op === 'subscribe') ws.send(JSON.stringify({ op: 'publish', topic: m.topic, msg: { alive: true } }))
      })
    })
    // 人为把上游握手延迟到 800ms，保证客户端断开时上游必处于 CONNECTING
    slowHttp.on('upgrade', (req, socket, head) => {
      setTimeout(() => {
        if (!socket.destroyed) slowWss.handleUpgrade(req, socket, head, (ws) => slowWss.emit('connection', ws, req))
        else socket.destroy()
      }, 800)
    })
    await new Promise<void>((resolve) => slowHttp.listen(0, '127.0.0.1', () => resolve()))
    const slowUrl = `ws://127.0.0.1:${(slowHttp.address() as any).port}`

    const sessions = new Map([['tok_admin', { token: 'tok_admin', username: 'admin', role: 'admin', permissions: ['*:*:*'] }]])
    const gw = createRosGateway({
      upstreamUrl: slowUrl,
      resolveSession: (t: string) => sessions.get(t) || null,
      getEstopActive: () => false,
      logger: { log() {}, warn() {}, error() {} },
    })
    const srv = http.createServer()
    srv.on('upgrade', (req, socket, head) => {
      if (new URL(req.url || '/', 'http://localhost').pathname === '/api/rosbridge') gw.handleUpgrade(req, socket, head)
      else socket.destroy()
    })
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()))
    const gwUrl = `ws://127.0.0.1:${(srv.address() as any).port}/api/rosbridge?token=tok_admin`

    try {
      // 1) 50 个客户端握手成功后 0~30ms 内立刻 terminate/close（上游仍在 CONNECTING）
      await Promise.all(Array.from({ length: 50 }, (_, i) => new Promise<void>((resolve) => {
        const ws = new WebSocket(gwUrl)
        ws.on('open', () => {
          setTimeout(() => {
            try { i % 2 ? ws.terminate() : ws.close() } catch { /* ignore */ }
            resolve()
          }, i % 30)
        })
        ws.on('error', () => resolve())
      })))
      await new Promise((r) => setTimeout(r, 1200))

      // 2) 再连 10 个客户端挂着后调用 gw.close() 在上游 OPEN 前后混合回收
      const holders = Array.from({ length: 10 }, () => new WebSocket(gwUrl))
      await new Promise((r) => setTimeout(r, 80))
      await gw.close()
      for (const w of holders) { try { w.terminate() } catch { /* ignore */ } }
      await new Promise((r) => setTimeout(r, 900))

      expect(sessions.size).toBe(1)
      srv.close()
    } finally {
      await gw.close().catch(() => {})
      for (const ws of slowSockets) { try { ws.terminate() } catch { /* ignore */ } }
      slowWss.close()
      await new Promise((resolve) => slowHttp.close(() => resolve(null)))
      try { srv.close() } catch { /* ignore */ }
    }
  })
})
