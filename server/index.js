// VM 真实后端服务入口：REST + SQLite 落库 + /api/ws 实时广播 + 标准 rosbridge 遥测订阅 + 静态托管前端 dist/
// 运行时不包含任何车辆物理模拟、场景注入、预填历史/告警/日志逻辑（本地 mock-server 与本服务完全独立）。
import express from 'express'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { createDatabase, hashPassword, verifyPassword } from './db.js'
import { ROLE_PERMISSIONS, formatTime } from './seedData.js'
import { createStateStore } from './stateStore.js'
import { createAlarmEngine } from './alarmEngine.js'
import { createRosBridgeClient } from './rosBridgeClient.js'
import { planRoute, metersToGeo, computeRigid2D, invertRigid2D, transform2D } from './plannerCore.js'
import { createRosGateway } from './rosGateway.js'
import { writeRosMapFiles, readPgmToOccupancyGrid, listMapFiles, resolveMapPaths, validateMapName, normalizeMapAnnotations } from './mapLibrary.js'
import { getMappingStatus, setMappingPaused, saveMapViaService } from './slamControl.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const TELEMETRY_TOPICS = [
  ['/odom', 'nav_msgs/msg/Odometry'],
  ['/amcl_pose', 'geometry_msgs/msg/PoseWithCovarianceStamped'],
  ['/robot_pose', 'geometry_msgs/msg/PoseStamped'],
  ['/battery_state', 'sensor_msgs/msg/BatteryState'],
  ['/robot_mode', 'std_msgs/msg/String'],
  ['/gps/fix', 'sensor_msgs/msg/NavSatFix'],
  ['/env/temperature', 'sensor_msgs/msg/Temperature'],
  ['/env/humidity', 'std_msgs/msg/Float32'],
  ['/env/pressure', 'std_msgs/msg/Float32'],
  ['/radar/range', 'sensor_msgs/msg/Range'],
  ['/ultrasonic/range', 'sensor_msgs/msg/Range'],
  ['/imu/data', 'sensor_msgs/msg/Imu'],
  ['/scan', 'sensor_msgs/msg/LaserScan'],
  ['/map', 'nav_msgs/msg/OccupancyGrid'],
  ['/map_bridge', 'nav_msgs/msg/OccupancyGrid'],
  ['/vehicle/telemetry', 'std_msgs/msg/String'],
  ['/task_chain/status', 'std_msgs/msg/String'],
]

const DEFAULT_TASK_STATUS = { status: 'idle', progress: 0, current_step: 0, total: 0, remaining_sec: 0, current_step_name: '', reason: '' }
const ALLOWED_CONDITIONS = new Set([
  'overspeed_drive', 'approach_obstacle', 'battery_drain', 'env_temp_high',
  'sensor_offline', 'loc_lost_test', 'normal',
])

function defaultFindMissionRunnerPids() {
  const out = []
  let entries = []
  try { entries = fs.readdirSync('/proc') } catch { return out }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    if (pid === process.pid) continue
    try {
      const cmd = fs.readFileSync('/proc/' + name + '/cmdline', 'utf8').replace(/\0/g, ' ')
      if (cmd.includes('mission_runner_node.py')) out.push(pid)
    } catch { /* 进程在读取间退出 */ }
  }
  return out
}

/** 可注入 findPids/killFn/定时器的进程暂停控制器：用真实 SIGSTOP/SIGCONT 暂停目标进程，定时与 cancel 均保证 SIGCONT 恢复。 */
export function createProcessPauseController(options = {}) {
  const findPids = options.findPids || defaultFindMissionRunnerPids
  const pauseMs = options.pauseMs || 5000
  const killFn = options.killFn || ((pid, sig) => process.kill(pid, sig))
  const setTimer = options.setTimer || ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer || ((t) => clearTimeout(t))
  let timer = null
  let activePids = []

  const resumeAll = () => {
    for (const pid of activePids) {
      try { killFn(pid, 'SIGCONT') } catch { /* 进程已退出或已结束时忽略 */ }
    }
    activePids = []
  }

  return {
    trigger() {
      if (timer) return { status: 'in_progress' }
      const pids = (findPids() || []).filter((p) => Number.isInteger(p) && p > 0 && p !== process.pid)
      const stopped = []
      for (const pid of pids) {
        try { killFn(pid, 'SIGSTOP'); stopped.push(pid) } catch { /* 跳过发信号失败的目标 */ }
      }
      if (!stopped.length) return { status: 'no_target' }
      activePids = stopped
      timer = setTimer(() => {
        timer = null
        resumeAll()
      }, pauseMs)
      return { status: 'started', pids: stopped }
    },
    cancel() {
      if (timer) { clearTimer(timer); timer = null }
      resumeAll()
    },
  }
}

export async function createRealServer(options = {}) {
  const dataDir = options.dataDir || path.join(__dirname, 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  const db = options.db || createDatabase({ dbPath: options.dbPath || path.join(dataDir, 'ugv.sqlite') })
  const logger = options.logger || console
  const port = Number(options.port ?? process.env.PORT ?? process.env.UGV_SERVER_PORT ?? 3001)
  const host = options.host || process.env.HOST || '0.0.0.0'
  const rosbridgeUrl = options.rosbridgeUrl || process.env.ROSBRIDGE_URL || 'ws://127.0.0.1:9090'
  const publicDir = options.publicDir || process.env.PUBLIC_DIR || path.join(__dirname, 'public')

  const dbCreatedAt = db.getMeta('dbCreatedAt')
  const serverStartAt = Date.now()

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '10mb' }))
  app.use(express.urlencoded({ extended: true, limit: '5mb' }))
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Admin-Token')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS')
    if (req.method === 'OPTIONS') return res.status(204).end()
    next()
  })

  const trackIntervals = new Set()
  const trackTimeouts = new Set()
  const every = (fn, ms) => { const t = setInterval(fn, ms); trackIntervals.add(t); return t }
  const later = (fn, ms) => { const t = setTimeout(() => { trackTimeouts.delete(t); fn() }, ms); trackTimeouts.add(t); return t }
  const offlinePause = options.offlinePauseController || createProcessPauseController({
    setTimer: later,
    clearTimer: (t) => { clearTimeout(t); trackTimeouts.delete(t) },
  })

  // ---------- /api/ws 实时总线 ----------
  const wssApi = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  wssApi.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'hello', data: { ts: Date.now() } }))
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', timestamp: msg.timestamp ?? Date.now() }))
      } catch { /* ignore */ }
    })
    ws.on('error', () => {})
  })
  function broadcastApiWs(payload) {
    const text = JSON.stringify(payload)
    for (const ws of wssApi.clients) if (ws.readyState === WebSocket.OPEN) ws.send(text)
  }

  // ---------- 认证与权限（与原前端请求头/响应结构严格对齐） ----------
  const tokens = new Map()
  const TOKEN_TTL = 24 * 60 * 60 * 1000
  const permsOf = (role) => ROLE_PERMISSIONS[role] || []
  const hasPerm = (perms, perm) => perms.includes('*:*:*') || perms.includes(perm)
  const ok = (res, data, msg = '操作成功', extra = {}) => res.status(200).json({ code: 200, msg, data, ...extra })

  function rawTokenOf(req) {
    const h = req.headers.authorization || ''
    if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim()
    const alt = req.headers['admin-token'] || req.headers['x-token']
    return typeof alt === 'string' ? alt.trim() : ''
  }
  function sessionByToken(token) {
    if (!token || typeof token !== 'string') return null
    const sess = tokens.get(token)
    if (!sess) return null
    if (Date.now() - sess.createdAt > TOKEN_TTL) { tokens.delete(token); return null }
    const user = db.findUserById(sess.userId)
    if (!user) return null
    sess.role = user.role
    sess.username = user.username
    return { token, user, role: user.role, username: user.username, permissions: permsOf(user.role) }
  }
  function sessionOf(req) {
    return sessionByToken(rawTokenOf(req))
  }
  function authRequired(req, res, next) {
    const sess = sessionOf(req)
    if (!sess) return res.status(401).json({ code: 401, msg: '未登录或登录已过期' })
    req.auth = sess
    next()
  }
  function requirePerm(perm) {
    return (req, res, next) => {
      const sess = sessionOf(req)
      if (!sess) return res.status(401).json({ code: 401, msg: '未登录或登录已过期' })
      req.auth = sess
      if (!hasPerm(sess.permissions, perm)) return res.status(403).json({ code: 403, msg: '无操作权限' })
      next()
    }
  }
  function requireAdmin(req, res, next) {
    const sess = sessionOf(req)
    if (!sess) return res.status(401).json({ code: 401, msg: '未登录或登录已过期' })
    req.auth = sess
    if (sess.role !== 'admin') return res.status(403).json({ code: 403, msg: '无操作权限' })
    next()
  }

  function addLog({ username = 'system', role = 'system', commandType = 'command', params = {}, result = 'success', message = '' }) {
    const now = Date.now()
    db.addLog({ ts: now, time: formatTime(now), username, role, commandType, params, result, message })
  }

  // ---------- ROS 客户端与真实遥测状态 ----------
  const rosClient = options.rosClient || createRosBridgeClient({ url: rosbridgeUrl, logger })
  const store = createStateStore()
  store.state.connectedSince = Date.now()
  let latestTaskStatus = { ...DEFAULT_TASK_STATUS }
  let lastManualCmdAt = 0

  rosClient.onStatus((okState) => {
    store.state.bridgeConnected = okState
    if (okState) store.state.connectedSince = Date.now()
  })

  for (const [topic, type] of TELEMETRY_TOPICS) {
    rosClient.subscribe(topic, type, (msg) => {
      store.applyMessage(topic, msg)
      if (topic === '/task_chain/status' && typeof msg?.data === 'string') {
        try { latestTaskStatus = JSON.parse(msg.data) } catch { /* ignore */ }
      }
    }, topic === '/scan' ? 100 : 0)
  }

  // ---------- 告警引擎（只按真实遥测评估） ----------
  const alarmEngine = createAlarmEngine({
    db, store,
    getBridgeConnected: () => rosClient.isConnected(),
    getEstopActive: () => getEstopActive(),
    broadcast: broadcastApiWs,
    setIntervalFn: (fn, ms) => every(fn, ms),
    clearIntervalFn: (t) => { clearInterval(t); trackIntervals.delete(t) },
  })

  function getEstopActive() {
    return db.getMeta('estopActive', '0') === '1'
  }

  // ---------- 历史真实采集（按固定周期落库当前真实状态，无数据时不写） ----------
  const sampleSource = () => {
    const mode = String(store.state.mode || '').toUpperCase()
    if (Date.now() - lastManualCmdAt < 2000 || mode === 'MANUAL') return 'manual'
    if (alarmEngine.activeCount() > 0) return 'alarm'
    return 'normal'
  }

  function recordTrackNow(now = Date.now()) {
    // 轨迹：有新鲜真实定位（amcl 或 odom，优先新鲜 amcl）且 ROS 桥在线才记录，绝不回退 (0,0) 假坐标
    if (!store.isOnline(now, 3000)) return false
    const odomFresh = store.state.odom && now - store.state.odom.at <= 3000
    const amclFresh = store.state.amcl && now - store.state.amcl.at <= 3000
    if (!amclFresh && !odomFresh) return false
    // 轨迹统一使用 odom 里程计坐标系（与控制端一致，不因 SLAM map 修正产生跳变折线）
    const pose = odomFresh ? store.state.odom : store.state.amcl
    let lat, lng
    if (store.state.gps) {
      lat = Number(store.state.gps.lat.toFixed(8))
      lng = Number(store.state.gps.lng.toFixed(8))
    } else {
      const g = metersToGeo(pose.x, pose.y)
      lat = Number(g.lat.toFixed(8))
      lng = Number(g.lng.toFixed(8))
    }
    db.insertTrack({
      ts: now, lng, lat, source: sampleSource(),
      speedKmh: Math.round(store.speedKmh() * 100) / 100,
      battery: store.batteryPct(),
      mode: store.state.mode || 'UNKNOWN',
    })
    return true
  }

  function recordSensorNow(now = Date.now()) {
    if (!store.isOnline(now, 3000)) return false
    const e = store.state.env
    if (e.temperature == null && e.humidity == null && !store.state.imu) return false
    const im = store.state.imu
    db.insertSensor({
      ts: now,
      temperature: e.temperature,
      imu: im ? { ax: im.ax, ay: im.ay, az: im.az } : null,
      env: { temperature: e.temperature, humidity: e.humidity, pressure: e.pressure },
      radar: store.state.ranges.radar,
      ultrasonic: store.state.ranges.ultrasonic,
    })
    return true
  }
  every(() => recordTrackNow(), 500)
  every(() => recordSensorNow(), 1000)
  // 历史保留期：默认只保留最近 7 天，防止长期运行 SQLite 无限膨胀
  const pruneOldHistory = () => {
    try { db.pruneHistory(Date.now() - 7 * 24 * 3600 * 1000) } catch (e) { logger.warn?.('[history] 清理过期历史失败:', e?.message || e) }
  }
  pruneOldHistory()
  every(pruneOldHistory, 24 * 3600 * 1000)

  // ---------- 路由 ----------
  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {}
    const user = db.findUserByName(String(username || ''))
    if (!user || !verifyPassword(password, user)) return res.status(200).json({ code: 500, msg: '用户名或密码错误' })
    const token = crypto.randomBytes(32).toString('hex')
    tokens.set(token, { userId: user.userId, username: user.username, role: user.role, createdAt: Date.now() })
    addLog({ username: user.username, role: user.role, commandType: 'login', message: '用户登录成功' })
    return ok(res, { access_token: token }, '操作成功')
  })
  app.post('/api/auth/logout', (req, res) => {
    const t = rawTokenOf(req)
    if (t) tokens.delete(t)
    return ok(res, null, '操作成功')
  })
  app.get('/api/system/user/getInfo', authRequired, (req, res) => {
    const u = req.auth.user
    return ok(res, {
      user: { userId: u.userId, userName: u.username, nickName: u.nickName || u.username, avatar: '' },
      roles: [u.role],
      permissions: permsOf(u.role),
    })
  })
  app.get('/api/system/users', requireAdmin, (req, res) => {
    res.json({
      code: 200,
      data: db.listUsers().map((u) => ({ userId: u.userId, userName: u.username, nickName: u.nickName || u.username, role: u.role, status: '启用' })),
    })
  })
  app.put('/api/system/users/:userId/role', requireAdmin, (req, res) => {
    const role = String(req.body?.role || '')
    if (!['admin', 'operator', 'viewer'].includes(role)) return res.json({ code: 400, msg: '角色必须是 admin / operator / viewer 之一' })
    const updated = db.updateUserRole(req.params.userId, role)
    if (!updated) return res.json({ code: 404, msg: '用户不存在' })
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'user_role_update', params: { userId: updated.userId, role }, message: '修改用户角色' })
    return res.json({ code: 200, msg: '角色已更新' })
  })

  // 控制、急停
  const cmdCache = new Map()
  const taskCmdCache = new Map()
  const setCacheBounded = (map, key, value, max) => {
    if (map.has(key)) map.delete(key)
    map.set(key, value)
    while (map.size > max) map.delete(map.keys().next().value)
  }

  app.post('/api/control/estop', requirePerm('control:manual'), (req, res) => {
    db.setMeta('estopActive', '1')
    rosClient.publish('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } })
    rosClient.publish('/safety_status', 'std_msgs/msg/Bool', { data: true })
    rosClient.publish('/emergency_stop', 'std_msgs/msg/Bool', { data: true })
    const ts = Date.now()
    broadcastApiWs({ type: 'estop', data: { active: true, timestamp: ts } })
    const commandId = req.body?.commandId || `estop_${crypto.randomBytes(6).toString('hex')}`
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'estop', params: { commandId }, message: '急停已触发' })
    return ok(res, { estopActive: true, commandId, executedAt: ts }, '急停已触发')
  })

  app.post('/api/control/estop/release', requirePerm('control:manual'), (req, res) => {
    db.setMeta('estopActive', '0')
    rosClient.publish('/safety_status', 'std_msgs/msg/Bool', { data: false })
    rosClient.publish('/emergency_stop', 'std_msgs/msg/Bool', { data: false })
    const ts = Date.now()
    broadcastApiWs({ type: 'estop', data: { active: false, timestamp: ts } })
    const commandId = req.body?.commandId || `release_${crypto.randomBytes(6).toString('hex')}`
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'estop_release', params: { commandId }, message: '急停已解除' })
    return ok(res, { estopActive: false, commandId, executedAt: ts }, '急停已解除')
  })

  app.post('/api/control/command', requirePerm('control:manual'), (req, res) => {
    const body = req.body || {}
    const commandId = body.commandId || crypto.randomUUID()
    if (cmdCache.has(commandId)) {
      const cached = cmdCache.get(commandId)
      return res.status(200).json({ ...cached, duplicate: true, data: { ...cached.data, duplicate: true } })
    }
    if (getEstopActive() && body.type !== 'mode_query') {
      return res.status(423).json({ code: 423, msg: '急停锁定中，指令被拒绝' })
    }

    let published = true
    if (body.type === 'velocity') {
      lastManualCmdAt = Date.now()
      const maxMps = 5 / 3.6 // 手动限速安全闸门 ≤5km/h
      const rawLin = Number(body.linear) || 0
      const lin = Math.max(-maxMps, Math.min(maxMps, rawLin))
      const rawAng = Number(body.angular) || 0
      const ang = Math.max(-1.5, Math.min(1.5, rawAng))
      published = rosClient.publish('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: lin, y: 0, z: 0 }, angular: { x: 0, y: 0, z: ang } })
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'velocity', params: { linear: lin, angular: ang, commandId }, result: published ? 'success' : 'failed', message: published ? '速度指令已发布' : 'ROS 未连接' })
    } else if (body.type === 'mode') {
      const raw = String(body.mode || '').toUpperCase()
      const mapped = { MANUAL: 'MANUAL', AUTO: 'AUTO', SIM: 'SIM', 手动: 'MANUAL', 自动: 'AUTO', 仿真: 'SIM' }[raw] || 'SIM'
      published = rosClient.publish('/control/mode_request', 'std_msgs/msg/String', { data: mapped })
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'mode_switch', params: { mode: mapped, commandId }, result: published ? 'success' : 'failed', message: '模式切换请求已发布' })
    }

    if (!published) return res.status(503).json({ code: 503, msg: 'VM 仿真控制通道未连接（rosbridge 不可达）' })
    const resp = { code: 200, msg: '指令已执行', data: { accepted: true, commandId, executedAt: Date.now(), duplicate: false } }
    setCacheBounded(cmdCache, commandId, resp, 500)
    return res.status(200).json(resp)
  })

  // 零 Mock 真实工况测试：只把白名单真实控制指令转发给 VM 仿真节点，绝不向告警表写入任何记录
  app.post('/api/control/test-condition', requirePerm('control:manual'), (req, res) => {
    const condition = String(req.body?.condition || '')
    if (!ALLOWED_CONDITIONS.has(condition)) return res.status(200).json({ code: 400, msg: '不支持的测试工况类型' })
    if (condition === 'sensor_offline') {
      // 真实暂停车端 mission_runner 进程 5 秒（心跳与自主控制同时真实中断，cmd_mux 500ms 看门狗自动刹停），绝不直写告警表
      const r = offlinePause.trigger()
      if (r.status === 'in_progress') return ok(res, { accepted: false, inProgress: true, condition }, '断流测试进行中，请等待自动恢复')
      if (r.status === 'no_target') return res.status(503).json({ code: 503, msg: '未找到运行中的 mission_runner 进程，断流测试未执行' })
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'test_condition', params: { condition, pids: r.pids }, result: 'success', message: '已暂停真实 mission_runner 进程 5 秒，离线告警由规则引擎按心跳超时触发' })
      return ok(res, { accepted: true, condition, sentToRos: false, mechanism: 'process_sigstop', durationMs: 5000 }, '已暂停真实遥测节点 5 秒（告警由规则引擎按真实心跳超时触发）')
    }
    const sent = rosClient.publish('/test_condition', 'std_msgs/msg/String', {
      data: JSON.stringify({ condition, ts: Date.now() }),
    })
    addLog({
      username: req.auth.username, role: req.auth.role, commandType: 'test_condition',
      params: { condition }, result: sent ? 'success' : 'failed',
      message: sent ? '真实工况控制指令已下发至 VM 仿真节点' : 'VM 仿真控制通道未连接',
    })
    if (!sent) return res.status(503).json({ code: 503, msg: 'VM 仿真控制通道未连接（rosbridge 不可达）' })
    return ok(res, { accepted: true, condition, sentToRos: true }, '真实工况指令已下发（告警由规则引擎按真实遥测触发）')
  })

  app.get('/api/control/logs', authRequired, (req, res) => res.json({ code: 200, data: db.listLogs(500) }))
  app.get('/api/control/state', (req, res) => {
    res.json({
      code: 200,
      data: {
        estopActive: getEstopActive(),
        speedKmh: Math.round(store.speedKmh() * 100) / 100,
        battery: store.batteryPct(),
        mode: store.state.mode,
        localizationLost: store.state.localizationLost,
        bridgeConnected: rosClient.isConnected(),
        online: store.isOnline(),
        position: store.currentPose(),
      },
    })
  })

  // AI 任务链：REST 回执 + 后端单一发布源向 ROS /task_chain/command 发指令，进度由 VM 节点经 /task_chain/status 回报
  app.post('/api/tasks/dispatch', requirePerm('task:manage'), (req, res) => {
    if (getEstopActive()) return res.status(423).json({ code: 423, msg: '急停锁定中' })
    const body = req.body || {}
    const commandId = body.commandId
    if (commandId && taskCmdCache.has(commandId)) {
      return res.json({ ...taskCmdCache.get(commandId), data: { ...taskCmdCache.get(commandId).data, duplicate: true } })
    }
    const steps = Array.isArray(body.steps) ? body.steps : Array.isArray(body.nodes) ? body.nodes : null
    if (!steps || !steps.length) return res.json({ code: 400, msg: 'steps 必须为任务节点数组' })
    const sent = rosClient.publish('/task_chain/command', 'std_msgs/msg/String', { data: JSON.stringify({ steps, commandId: commandId || `task_${Date.now()}` }) })
    if (!sent) return res.status(503).json({ code: 503, msg: 'VM 任务执行通道未连接（rosbridge 不可达）' })
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'task_dispatch', params: { commandId, stepCount: steps.length }, message: '任务下发至物理仿真执行器' })
    const resp = { code: 200, msg: '任务已下发', data: { accepted: true, status: 'running' } }
    if (commandId) setCacheBounded(taskCmdCache, commandId, resp, 500)
    return res.json(resp)
  })

  app.post('/api/tasks/control', requirePerm('task:manage'), (req, res) => {
    const action = String(req.body?.action || '')
    if (action === 'resume' && getEstopActive()) return res.status(423).json({ code: 423, msg: '急停锁定中' })
    if (!['pause', 'resume', 'stop'].includes(action)) return res.json({ code: 400, msg: 'action 仅支持 pause / resume / stop' })
    const sent = rosClient.publish('/task_chain/command', 'std_msgs/msg/String', { data: JSON.stringify({ cmd: action, commandId: req.body?.commandId || `tc_${action}_${Date.now()}` }) })
    if (!sent) return res.status(503).json({ code: 503, msg: 'VM 任务执行通道未连接（rosbridge 不可达）' })
    addLog({ username: req.auth.username, role: req.auth.role, commandType: `task_${action}`, params: { action }, message: `任务控制指令 ${action} 已下发` })
    return ok(res, { accepted: true, status: action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'stopped' }, '操作成功')
  })
  app.get('/api/tasks/status', (req, res) => res.json({ code: 200, data: latestTaskStatus }))

  // 任务模板 CRUD（持久化在 SQLite templates 表）
  app.get('/api/task/template/list', authRequired, (req, res) => {
    const q = req.query
    const pageNum = Math.max(1, Number(q.pageNum) || 1)
    const pageSize = Math.max(1, Number(q.pageSize) || 20)
    const keyword = q.keyword ? String(q.keyword).trim().toLowerCase() : ''
    let list = db.listTemplates()
    if (q.enabled === 'true' || q.enabled === 'false') {
      const flag = q.enabled === 'true'
      list = list.filter((t) => !!t.enabled === flag)
    }
    if (keyword) {
      list = list.filter((t) => `${t.name} ${t.code} ${t.sourcePoint} ${t.destPoint} ${t.remark || ''}`.toLowerCase().includes(keyword))
    }
    const total = list.length
    const rows = list.slice((pageNum - 1) * pageSize, pageNum * pageSize)
    res.json({ code: 200, msg: '查询成功', rows, total })
  })
  app.get('/api/task/template/all', authRequired, (req, res) => res.json({ code: 200, data: db.listTemplates() }))
  app.get('/api/task/template/:id', authRequired, (req, res) => res.json({ code: 200, data: db.findTemplate(req.params.id) || null }))
  app.post('/api/task/template/add', requirePerm('task:manage'), (req, res) => {
    const body = req.body || {}
    let id = body.id !== undefined && body.id !== '' ? body.id : Date.now()
    while (db.findTemplate(id)) id = `${Date.now()}${Math.floor(Math.random() * 10)}`
    const now = formatTime(Date.now())
    const tpl = {
      code: body.code || `TPL_${String(id).slice(-8)}`,
      name: body.name || '未命名任务模板',
      navigationMapId: body.navigationMapId ?? 1,
      sourcePoint: body.sourcePoint || '',
      destPoint: body.destPoint || '',
      priority: body.priority ?? 1,
      enabled: body.enabled !== undefined ? (body.enabled === true || body.enabled === 'true') : true,
      remark: body.remark || '',
      steps: Array.isArray(body.steps) ? body.steps : [],
      ...body, id, createTime: now, updateTime: now,
    }
    db.saveTemplate(tpl)
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_add', params: { id: tpl.id, name: tpl.name }, message: '新增任务模板' })
    res.json({ code: 200, msg: '新增成功', data: { id: tpl.id } })
  })
  app.put('/api/task/template/edit', requirePerm('task:manage'), (req, res) => {
    const body = req.body || {}
    const prev = db.findTemplate(body.id)
    if (!prev) return res.json({ code: 404, msg: '模板不存在' })
    const merged = { ...prev, ...body, id: prev.id, updateTime: formatTime(Date.now()) }
    if (body.enabled !== undefined) merged.enabled = body.enabled === true || body.enabled === 'true'
    db.saveTemplate(merged)
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_edit', params: { id: body.id }, message: '修改任务模板' })
    res.json({ code: 200, msg: '修改成功', data: merged })
  })
  app.delete('/api/task/template/:id', requirePerm('task:manage'), (req, res) => {
    const ids = String(req.params.id).split(',').map((s) => s.trim()).filter(Boolean)
    db.deleteTemplates(ids)
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_delete', params: { ids }, message: '删除任务模板' })
    res.json({ code: 200, msg: '删除成功' })
  })
  app.put('/api/task/template/changeStatus', requirePerm('task:manage'), (req, res) => {
    const { id, enabled } = req.body || {}
    const tpl = db.findTemplate(id)
    if (!tpl) return res.json({ code: 404, msg: '模板不存在' })
    tpl.enabled = enabled === true || enabled === 'true'
    tpl.updateTime = formatTime(Date.now())
    db.saveTemplate(tpl)
    res.json({ code: 200, data: tpl })
  })

  // 告警与规则（SQLite 持久化 + 真实遥测规则引擎）
  app.get('/api/ops/monitor/alarms', authRequired, (req, res) => {
    const q = req.query || {}
    const keyword = q.keyword ? String(q.keyword).trim().toLowerCase() : ''
    const filtered = db.listAlarms(2000).filter((a) => {
      if (q.type && a.type !== q.type) return false
      if (q.category && a.category !== q.category) return false
      if (q.severity && String(a.severity).toUpperCase() !== String(q.severity).toUpperCase()) return false
      if (q.acked === 'true' || q.acked === true) { if (!a.acked) return false }
      else if (q.acked === 'false' || q.acked === false) { if (a.acked) return false }
      if (keyword && !`${a.title} ${a.message} ${a.category} ${a.alarmId}`.toLowerCase().includes(keyword)) return false
      return true
    })
    res.json({ code: 200, data: filtered })
  })
  app.post('/api/ops/monitor/alarms/:alarmId/ack', requirePerm('alarm:ack'), (req, res) => {
    const found = alarmEngine.ack(req.params.alarmId)
    res.json({ code: 200, data: !!found, ...(found ? {} : { msg: '告警记录不存在' }) })
  })
  app.get('/api/alarms/rules', authRequired, (req, res) => res.json({ code: 200, data: alarmEngine.getRules() }))
  app.put('/api/alarms/rules', requirePerm('alarm:rule'), (req, res) => {
    const list = Array.isArray(req.body) ? req.body : req.body?.rules
    const saved = alarmEngine.reloadRules(list)
    if (!saved) return res.json({ code: 400, msg: '规则数组不能为空' })
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'alarm_rules_update', params: { count: saved.length }, message: '告警规则已保存' })
    res.json({ code: 200, data: saved, msg: '告警规则已保存' })
  })

  // 路径规划：真实地图/雷达栅格 A* 计算 + 后端向 ROS /plan、/local_plan 发布 Path（仅手动控制权限角色可用）
  app.post('/api/planning/route', requirePerm('control:manual'), (req, res) => {
    try {
      const body = req.body || {}
      const pose = store.currentPose()
      const origin = body.origin || (store.state.gps ? { lat: store.state.gps.lat, lng: store.state.gps.lng } : null)
      // mapToWorld 把 SLAM map 系坐标映射到场地世界系；SLAM 位姿新鲜时用它对齐栅格与经纬度，过期时退回实时激光栅格
      const amcl = store.state.amcl
      const amclFresh = amcl && Number.isFinite(amcl.at) && Date.now() - amcl.at < 3000
      const mapToWorld = amclFresh ? computeRigid2D(amcl, pose) : { theta: 0, tx: 0, ty: 0 }
      const worldToMap = invertRigid2D(mapToWorld)
      const result = planRoute({
        origin,
        destination: body.destination,
        waypoints: body.waypoints || [],
        avoidZones: body.avoidZones || [],
        mapGrid: amclFresh ? store.state.mapGrid : null,
        scan: store.state.scan,
        robotX: pose.x,
        robotY: pose.y,
        robotTheta: pose.theta,
        worldToMap,
      })
      const nowMs = Date.now()
      const stamp = { sec: Math.floor(nowMs / 1000), nanosec: (nowMs % 1000) * 1e6 }
      const mapFramePoints = result.meterPoints.map((p) => (amclFresh ? transform2D(worldToMap, p) : p))
      const poses = mapFramePoints.map((mp, i) => {
        const next = mapFramePoints[Math.min(i + 1, mapFramePoints.length - 1)]
        const prev = mapFramePoints[Math.max(i - 1, 0)]
        const yaw = Math.atan2(next.y - prev.y, next.x - prev.x)
        return {
          header: { frame_id: 'map', stamp },
          pose: {
            position: { x: Number(mp.x.toFixed(4)), y: Number(mp.y.toFixed(4)), z: 0 },
            orientation: { x: 0, y: 0, z: Number(Math.sin(yaw / 2).toFixed(6)), w: Number(Math.cos(yaw / 2).toFixed(6)) },
          },
        }
      })
      const pathMsg = { header: { frame_id: 'map', stamp }, poses }
      rosClient.publish('/plan', 'nav_msgs/msg/Path', pathMsg)
      rosClient.publish('/local_plan', 'nav_msgs/msg/Path', pathMsg)
      res.json({ code: 200, data: result.response })
    } catch (e) {
      res.json({ code: 400, msg: e.message || '路径规划参数错误' })
    }
  })

  // 历史查询（只读 SQLite 真实采集记录）
  function parseTimeParam(v) {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
    const s = String(v).trim()
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
    const parsed = Date.parse(s)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  app.get('/api/history/trajectory', authRequired, (req, res) => {
    const from = parseTimeParam(req.query.from)
    const to = parseTimeParam(req.query.to)
    const maxPoints = Number(req.query.maxPoints) || 3000
    res.json({ code: 200, data: db.queryTrack(from, to, maxPoints) })
  })
  app.get('/api/history/sensors', authRequired, (req, res) => {
    const from = parseTimeParam(req.query.from)
    const to = parseTimeParam(req.query.to)
    const maxPoints = Number(req.query.maxPoints) || 3000
    res.json({ code: 200, data: db.querySensor(from, to, maxPoints) })
  })
  // 拍照真实落盘：收到任务执行节点 /snapshot/request 请求后，从官方 web_video_server 抓真实相机 JPEG 存盘
  const photoDir = path.join(dataDir, 'photos')
  fs.mkdirSync(photoDir, { recursive: true })
  app.use('/history-photos', express.static(photoDir))
  let snapshotInFlight = false
  rosClient.subscribe('/snapshot/request', 'std_msgs/msg/String', async () => {
    if (snapshotInFlight) return
    snapshotInFlight = true
    try {
      const resp = await fetch('http://127.0.0.1:8080/snapshot?topic=/camera/image_raw', { signal: AbortSignal.timeout(8000) })
      if (resp.ok) {
        const buf = Buffer.from(await resp.arrayBuffer())
        if (buf.length > 200) {
          // 以 JPEG 写入完成的墙钟时间作为拍摄落盘时间戳（用于历史回放游标匹配）
          const ts = Date.now()
          fs.writeFileSync(path.join(photoDir, `photo_${ts}.jpg`), buf)
          addLog({ commandType: 'photo_capture', params: { file: `photo_${ts}.jpg`, bytes: buf.length }, message: '前视物理相机真实抓拍已保存' })
        }
      }
    } catch (e) {
      logger.warn?.('[photo] 真实相机快照抓取失败:', e?.message || e)
    } finally {
      snapshotInFlight = false
    }
  })

  app.get('/api/history/photos', authRequired, (req, res) => {
    let items = []
    try {
      items = fs.readdirSync(photoDir)
        .filter((f) => /\.(jpg|jpeg|png)$/i.test(f))
        .map((f) => {
          const m = f.match(/photo_(\d+)\.(?:jpg|jpeg|png)$/i)
          let ts = m ? Number(m[1]) : NaN
          if (!Number.isFinite(ts)) {
            try { ts = fs.statSync(path.join(photoDir, f)).mtimeMs } catch { ts = 0 }
          }
          return { id: f.replace(/\.[^.]+$/, ''), url: `/history-photos/${f}`, path: `/history-photos/${f}`, name: f, ts }
        })
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 100)
    } catch { items = [] }
    res.json({ code: 200, data: items })
  })

  // 地图修补保存：把含画笔修补的栅格写入独立 PGM/YAML 快照文件，并发布到 /map_edited 回显（绝不抢占 SLAM 实时 /map）
  const mapSaveHandler = (req, res) => {
    try {
      const body = req.body || {}
      const saved = writeRosMapFiles(path.join(dataDir, 'maps'), body)
      const origin = body.origin || { x: 0, y: 0 }
      const w = Number(body.width), h = Number(body.height)
      const msg = {
        header: { frame_id: 'map', stamp: { sec: Math.floor(saved.ts / 1000), nanosec: (saved.ts % 1000) * 1e6 } },
        info: {
          map_load_time: { sec: 0, nanosec: 0 },
          resolution: Number(body.resolution) || 0.05,
          width: w, height: h,
          origin: { position: { x: Number(origin.x) || 0, y: Number(origin.y) || 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        },
        data: (body.data || []).map((v) => (Number(v) < 0 ? -1 : Math.max(0, Math.min(100, Number(v) || 0)))),
      }
      rosClient.publish('/map_edited', 'nav_msgs/msg/OccupancyGrid', msg)
      rosClient.publish('/map_convert_status', 'std_msgs/msg/String', { data: JSON.stringify({ status: 'done', source: 'map_save_edited', detail: '修补地图快照已写入磁盘', map_path: saved.yamlPath, timestamp: saved.ts }) })
      addLog({ username: req.auth?.username || 'user', role: req.auth?.role || 'user', commandType: 'map_save', params: { file: saved.yamlPath, width: w, height: h }, message: '地图文件已保存到 VM 磁盘' })
      res.json({ code: 200, success: true, message: '地图保存成功', data: { ok: true, message: '地图已保存到 VM 磁盘', path: saved.yamlPath } })
    } catch (e) {
      res.status(400).json({ code: 400, msg: e.message || '保存地图失败' })
    }
  }
  for (const p of ['/api/map/save_edited', '/api/map/editor', '/map/save_edited', '/api/map/save', '/map/save']) app.post(p, requirePerm('control:manual'), mapSaveHandler)
  app.get('/api/map/save_edited/health', (req, res) => res.json({ code: 200, ok: true, status: 'ok' }))

  // ---------- 磁盘地图库（不中断实时 SLAM）：命名保存 / 列表 / 快照读取 / 删除 ----------
  const mapsDir = path.join(dataDir, 'maps')
  fs.mkdirSync(mapsDir, { recursive: true })
  app.get('/api/maps', authRequired, (req, res) => {
    ok(res, listMapFiles(mapsDir))
  })
  app.post('/api/maps/save', requirePerm('control:manual'), async (req, res) => {
    const name = String(req.body?.name || '').trim()
    if (!validateMapName(name)) {
      return res.status(400).json({ code: 400, msg: '地图名称仅支持字母/数字开头，可含字母、数字、下划线、短横线（1-64 位）' })
    }
    let paths
    try { paths = resolveMapPaths(mapsDir, name) } catch (e) {
      return res.status(400).json({ code: 400, msg: e.message })
    }
    const exists = fs.existsSync(paths.pgmPath) || fs.existsSync(paths.yamlPath)
    if (exists && req.body?.overwrite !== true) {
      return res.status(409).json({ code: 409, msg: '同名地图已存在，请确认是否覆盖' })
    }
    try {
      const r = await saveMapViaService(rosClient, paths.base, { timeoutMs: 25000 })
      if (!r.ok) {
        addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_save', params: { name, result: r.result }, result: 'failed', message: 'SLAM 地图保存未确认落盘' })
        return res.status(500).json({ code: 500, msg: `SLAM 地图保存失败（服务结果码 ${Number.isFinite(r.result) ? r.result : '异常'}）` })
      }
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_save', params: { name }, message: '命名 SLAM 地图已保存到磁盘' })
      return ok(res, { ok: true, name, path: r.yamlPath, message: '地图已保存到磁盘' }, '地图已保存')
    } catch (e) {
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_save', params: { name }, result: 'failed', message: String(e?.message || e).slice(0, 200) })
      return res.status(503).json({ code: 503, msg: 'SLAM 地图保存服务不可用：' + (e?.message || '调用失败') })
    }
  })
  app.get('/api/maps/:name', authRequired, (req, res) => {
    const name = String(req.params.name || '')
    if (!validateMapName(name)) return res.status(400).json({ code: 400, msg: '地图名称不合法' })
    try {
      const { pgmPath, yamlPath } = resolveMapPaths(mapsDir, name)
      if (!fs.existsSync(pgmPath) || !fs.existsSync(yamlPath)) return res.status(404).json({ code: 404, msg: '地图文件不存在' })
      const grid = readPgmToOccupancyGrid(fs.readFileSync(pgmPath), fs.readFileSync(yamlPath, 'utf8'))
      return ok(res, { name, ...grid })
    } catch (e) {
      return res.status(400).json({ code: 400, msg: '地图文件读取失败：' + (e?.message || '') })
    }
  })
  app.delete('/api/maps/:name', requirePerm('control:manual'), (req, res) => {
    const name = String(req.params.name || '')
    if (!validateMapName(name)) return res.status(400).json({ code: 400, msg: '地图名称不合法' })
    try {
      const { pgmPath, yamlPath } = resolveMapPaths(mapsDir, name)
      if (!fs.existsSync(pgmPath) && !fs.existsSync(yamlPath)) return res.status(404).json({ code: 404, msg: '地图文件不存在' })
      if (fs.existsSync(pgmPath)) fs.unlinkSync(pgmPath)
      if (fs.existsSync(yamlPath)) fs.unlinkSync(yamlPath)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_delete', params: { name }, message: '已从磁盘删除地图文件' })
      return ok(res, { ok: true, name }, '地图已删除')
    } catch (e) {
      return res.status(500).json({ code: 500, msg: '删除地图文件失败：' + (e?.message || '') })
    }
  })

  // ---------- SLAM 建图暂停/继续（官方 pause_new_measurements + 参数回读确认） ----------
  app.get('/api/slam/mapping', authRequired, async (req, res) => {
    try {
      const st = await getMappingStatus(rosClient)
      return ok(res, { ...st, available: true })
    } catch (e) {
      return res.status(503).json({ code: 503, msg: 'SLAM 节点状态查询失败：' + (e?.message || ''), data: { available: false } })
    }
  })
  app.post('/api/slam/mapping', requirePerm('control:manual'), async (req, res) => {
    const action = String(req.body?.action || '').trim()
    if (!['start', 'resume', 'stop', 'pause'].includes(action)) {
      return res.status(400).json({ code: 400, msg: 'action 必须为 start / resume / stop / pause' })
    }
    const targetPaused = action === 'stop' || action === 'pause'
    try {
      const st = await setMappingPaused(rosClient, targetPaused)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: targetPaused ? 'slam_mapping_pause' : 'slam_mapping_resume', params: { action }, message: targetPaused ? '已暂停接收新扫描建图' : '已恢复接收新扫描建图' })
      return ok(res, { ...st, available: true }, targetPaused ? '已暂停建图' : '已继续建图')
    } catch (e) {
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'slam_mapping_toggle', params: { action }, result: 'failed', message: String(e?.message || e).slice(0, 200) })
      return res.status(503).json({ code: 503, msg: 'SLAM 建图状态切换失败：' + (e?.message || '') })
    }
  })

  // ---------- 画布图层标注持久化（仅作图层显示与存档，不约束车端运动） ----------
  const annotationsFile = path.join(dataDir, 'map_annotations.json')
  const readAnnotations = () => {
    try {
      if (!fs.existsSync(annotationsFile)) return { virtual_walls: [], custom_paths: [], pois: [] }
      return normalizeMapAnnotations(JSON.parse(fs.readFileSync(annotationsFile, 'utf8')))
    } catch { return { virtual_walls: [], custom_paths: [], pois: [] } }
  }
  app.get('/api/map/annotations', authRequired, (req, res) => {
    ok(res, readAnnotations())
  })
  app.post('/api/map/annotations', requirePerm('control:manual'), (req, res) => {
    try {
      const normalized = normalizeMapAnnotations(req.body || {})
      const tmpFile = annotationsFile + '.tmp'
      fs.writeFileSync(tmpFile, JSON.stringify(normalized), 'utf8')
      fs.renameSync(tmpFile, annotationsFile)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_annotations_save', params: { walls: normalized.virtual_walls.length, paths: normalized.custom_paths.length, pois: normalized.pois.length }, message: '图层标注已保存' })
      return ok(res, normalized, '标注已保存')
    } catch (e) {
      return res.status(400).json({ code: 400, msg: '标注数据不合法：' + (e?.message || '') })
    }
  })

  // 跟随：全部写接口要求 control:manual，运行/模式/ROI/锁定统一由后端鉴权后转发 ROS（浏览器不直发）
  const followState = { running: false, mode: 'trace', roi: null, locked: false, targetId: null, config: {} }
  const followReply = (res, detail, okFlag = true) => {
    if (!okFlag) return res.json({ code: 200, ok: false, detail, ...followState, data: { ...followState } })
    return res.json({ code: 200, ok: true, detail, ...followState, data: { ...followState } })
  }
  const sendFollowMode = () => rosClient.publish('/follow/mode_cmd', 'std_msgs/msg/String', { data: JSON.stringify({ running: followState.running, mode: followState.mode }) })

  app.post('/api/follow/start', requirePerm('control:manual'), (req, res) => {
    if (getEstopActive()) return res.status(423).json({ code: 423, msg: '急停锁定中，无法启动跟随' })
    followState.running = true
    const sent = sendFollowMode()
    if (!sent) { followState.running = false; return followReply(res, '跟随启动指令发送失败（rosbridge 未连接）', false) }
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'follow_start', params: { mode: followState.mode }, message: '智能跟随已启动' })
    return followReply(res, '跟随启动指令已下发至车端控制节点')
  })
  app.post('/api/follow/stop', requirePerm('control:manual'), (req, res) => {
    followState.running = false
    followState.roi = null
    followState.locked = false
    followState.targetId = null
    sendFollowMode()
    return followReply(res, '跟随模式已停止')
  })
  app.post('/api/follow/config', requirePerm('control:manual'), (req, res) => {
    const mode = req.body?.mode !== undefined ? String(req.body.mode) : followState.mode
    if (!['trace', 'parallel', 'orbit'].includes(mode)) return res.status(200).json({ code: 400, msg: '不支持的跟随模式（仅支持 trace / parallel / orbit）' })
    followState.mode = mode
    followState.config = { ...followState.config, ...(req.body || {}) }
    // 无论当前是否正在跟随都下发模式更新（携带真实 running 状态），使车端及时切换闭环律而不会误启动
    const sent = sendFollowMode()
    if (!sent) return followReply(res, '跟随模式已记录，但下发 ROS 失败（rosbridge 未连接）', false)
    return followReply(res, '跟随模式已下发至车端控制节点')
  })
  app.post('/api/follow/roi', requirePerm('control:manual'), (req, res) => {
    if (getEstopActive()) return res.status(423).json({ code: 423, msg: '急停锁定中，无法下发框选跟随区域' })
    const b = req.body || {}
    const num = (v, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def)
    const roiMsg = {
      x_offset: Math.max(0, Math.round(num(b.x_offset, num(b.x_min, 0)))),
      y_offset: Math.max(0, Math.round(num(b.y_offset, num(b.y_min, 0)))),
      width: Math.max(1, Math.round(b.width !== undefined ? num(b.width, 1) : num(b.x_max, 1) - num(b.x_min, 0))),
      height: Math.max(1, Math.round(b.height !== undefined ? num(b.height, 1) : num(b.y_max, 1) - num(b.y_min, 0))),
      do_rectify: false,
    }
    const sent = rosClient.publish('/follow/roi', 'sensor_msgs/msg/RegionOfInterest', roiMsg)
    if (!sent) return followReply(res, '框选区域发布到 ROS 失败（rosbridge 未连接）', false)
    followState.roi = b || null
    return followReply(res, '框选区域已下发至车端控制节点')
  })
  app.post('/api/follow/lock', requirePerm('control:manual'), (req, res) => {
    const body = req.body || {}
    const nextLocked = body.locked !== undefined ? !!body.locked : body.target_id !== -1
    if (getEstopActive() && nextLocked) return res.status(423).json({ code: 423, msg: '急停锁定中，无法锁定跟随目标' })
    const bb = body.bbox || {}
    const n0 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0)
    const lockData = nextLocked
      ? [n0(body.class_id ?? 0), n0(body.target_id ?? 0), n0(bb.x_min ?? body.x_min), n0(bb.y_min ?? body.y_min), n0(bb.x_max ?? body.x_max), n0(bb.y_max ?? body.y_max)]
      : [-1, -1, 0, 0, 0, 0]
    const sent = rosClient.publish('/follow/lock', 'std_msgs/msg/Int32MultiArray', { data: lockData })
    if (!sent) return followReply(res, '锁定状态发布到 ROS 失败（rosbridge 未连接）', false)
    followState.locked = nextLocked
    followState.targetId = nextLocked ? (body.target_id ?? null) : null
    return followReply(res, nextLocked ? '目标锁定指令已下发至车端' : '目标锁定已解除并下发车端')
  })
  app.get('/api/follow/status', authRequired, (req, res) => followReply(res, 'ok'))

  // 视频元信息：零 Mock 下不返回本地预录 HLS；外部模式前端直接使用 VM 8080 web_video_server MJPEG
  app.get('/api/video/hls-info', (req, res) => {
    res.json({ code: 200, data: { mode: 'mjpeg', durationSec: 0, sources: { front: '', rear: '', left: '', right: '' } } })
  })

  // 诊断端点：公开返回服务器启动时间、数据库创建时间与真实统计（供验收脚本核验 0 预填与无本地 Mock）
  app.get('/api/server/info', (req, res) => {
    res.json({
      code: 200,
      data: {
        service: 'ugv-real-server',
        zeroMockBackend: true,
        serverStartAt,
        dbCreatedAt: Number(dbCreatedAt) || null,
        stats: db.stats(),
        bridgeConnected: rosClient.isConnected(),
        rosbridgeUrl,
      },
    })
  })

  // 未命中的 /api 返回 JSON 404（绝不回退到 HTML）
  app.use('/api', (req, res) => res.status(404).json({ code: 404, msg: '接口不存在' }))

  // 静态托管 dist + SPA fallback
  if (fs.existsSync(path.join(publicDir, 'index.html'))) {
    app.use(express.static(publicDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws') || req.path.startsWith('/history-photos')) return next()
      res.sendFile(path.join(publicDir, 'index.html'))
    })
  }

  // 浏览器 ROS 鉴权网关：上游固定为后端配置的回环 rosbridge（默认 ws://127.0.0.1:9090）
  const rosGateway = createRosGateway({
    upstreamUrl: rosbridgeUrl,
    resolveSession: sessionByToken,
    getEstopActive: () => getEstopActive(),
    addLog,
    logger,
    allowInitialPoseTopic: false,
    allowLegacyMapEditorTopic: false,
  })

  let httpServer = null
  return {
    app,
    db,
    store,
    rosClient,
    rosGateway,
    alarmEngine,
    dbCreatedAt,
    serverStartAt,
    recordTrackNow,
    recordSensorNow,
    start() {
      if (httpServer) return Promise.resolve(httpServer)
      return new Promise((resolve, reject) => {
        httpServer = app.listen(port, host, () => {
          store.state.bridgeConnected = rosClient.isConnected()
          alarmEngine.start()
          if (rosClient.connect) rosClient.connect()
          resolve(httpServer)
        })
        httpServer.on('upgrade', (req, socket, head) => {
          let pathname = ''
          try { pathname = new URL(req.url, 'http://localhost').pathname } catch { socket.destroy(); return }
          if (pathname === '/api/ws') {
            wssApi.handleUpgrade(req, socket, head, (ws) => wssApi.emit('connection', ws, req))
          } else if (pathname === '/api/rosbridge') {
            rosGateway.handleUpgrade(req, socket, head)
          } else {
            socket.destroy()
          }
        })
        httpServer.on('error', reject)
      })
    },
    port() { return httpServer?.address()?.port || port },
    async stop() {
      try { offlinePause.cancel() } catch { /* ignore */ }
      alarmEngine.stop()
      for (const t of trackIntervals) clearInterval(t)
      trackIntervals.clear()
      for (const t of trackTimeouts) clearTimeout(t)
      trackTimeouts.clear()
      await rosGateway.close()
      try { rosClient.close() } catch { /* ignore */ }
      for (const ws of wssApi.clients) { try { ws.terminate() } catch { /* ignore */ } }
      wssApi.close()
      if (httpServer) {
        await new Promise((resolve) => httpServer.close(() => resolve()))
        httpServer = null
      }
      try { db.close() } catch { /* ignore */ }
    },
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  const bridge = process.platform === 'win32'
    ? (await import('../scripts/local-location-bridge.mjs')).startLocationBridgeProcess()
    : null
  const server = await createRealServer()
  await server.start()
  console.log(`[ugv-real-server] 真实后端已启动：http://${server.app ? '0.0.0.0' : ''}:${server.port()}，rosbridge=${server.rosClient ? '已配置' : ''}，DB 创建时间=${new Date(Number(server.dbCreatedAt)).toISOString()}`)
  const shutdown = async () => { bridge?.stop(); await server.stop(); process.exit(0) }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
