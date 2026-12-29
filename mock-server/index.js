import express from 'express'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import { createStore, verifyPassword, ROLE_PERMISSIONS, formatTime, buildPrefillHistory, readJson, writeJson } from './store.js'
import { RosbridgeHub } from './rosbridge.js'
import { PhysicsEngine } from './physics.js'
import { TaskManager } from './tasks.js'
import { AlarmEngine } from './alarms.js'
import { VideoManager } from './video.js'
import { planGeoRoute, geoToMeters } from './planner.js'
import { isAllowedRosFrame } from '../server/rosAcl.js'
import { writeRosMapFiles, readPgmToOccupancyGrid, listMapFiles, resolveMapPaths, validateMapName, normalizeMapAnnotations } from '../server/mapLibrary.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export async function createMockServer(options = {}) {
  const httpPort = Number(process.env.MOCK_PORT || options.httpPort || 3001)
  const rosbridgePort = Number(options.rosbridgePort || process.env.ROSBRIDGE_PORT || 9090)
  const dataDir = path.resolve(options.dataDir || path.join(__dirname, 'data'))
  const hlsDir = path.join(__dirname, 'media', 'hls')

  const store = createStore(dataDir)
  const scenario = {
    lowBattery: false,
    overspeed: false,
    obstacleNear: false,
    offline: false,
    locLost: false,
    sensorAnomaly: false,
    cmdFail: false,
    taskFail: false,
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '5mb' }))
  app.use(express.urlencoded({ extended: true, limit: '5mb' }))
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Admin-Token')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS')
    if (req.method === 'OPTIONS') return res.status(204).end()
    next()
  })

  const rosHub = new RosbridgeHub()
  const physics = new PhysicsEngine(rosHub, scenario)
  physics.mapExtra = readJson(path.join(dataDir, 'map_extra.json'), null)
  const photos = Array.from({ length: 4 }, (_, i) => ({
    ts: Date.now() - (i + 1) * 9 * 60 * 1000,
    camera: ['front', 'rear', 'left', 'right'][i],
    label: '历史巡检拍照',
    x: 1 + i,
    y: 2 + i * 0.5,
  }))

  let wsDropUntil = 0
  const trackIntervals = new Set()
  const trackTimeouts = new Set()
  const every = (fn, ms) => {
    const t = setInterval(fn, ms)
    trackIntervals.add(t)
    return t
  }
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      trackTimeouts.delete(t)
      fn()
    }, ms)
    trackTimeouts.add(t)
    return t
  }

  // ---------- 认证与权限 ----------
  const tokens = new Map() // token -> {userId, username, role, createdAt}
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
    if (Date.now() - sess.createdAt > TOKEN_TTL) {
      tokens.delete(token)
      return null
    }
    const user = store.getUsers().find((u) => u.userId === sess.userId)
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

  // ---------- 自定义实时 WS /api/ws ----------
  const wssApi = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  wssApi.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'hello', data: { ts: Date.now() } }))
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: msg.timestamp ?? msg.data?.timestamp }))
        }
      } catch {
        // 忽略非 JSON 文本帧
      }
    })
    ws.on('error', () => {})
  })

  function broadcastApiWs(payload) {
    const text = JSON.stringify(payload)
    for (const ws of wssApi.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(text)
    }
  }

  // ---------- 业务引擎 ----------
  const video = new VideoManager(__dirname)
  const tasks = new TaskManager(physics, rosHub, scenario, {
    photos,
    addLog: (entry) => addLog(entry),
  })
  const alarms = new AlarmEngine(physics, scenario, store, broadcastApiWs)

  function addLog({ username = 'system', role = 'system', commandType = 'command', params = {}, result = 'success', message = '' }) {
    const now = Date.now()
    store.addLog({
      id: `LOG-${now}-${Math.random().toString(36).slice(2, 6)}`,
      time: formatTime(now),
      ts: now,
      username,
      role,
      commandType,
      params,
      result,
      message,
    })
  }

  // 历史预填与环形缓冲（上限 20,000 帧）
  const prefill = buildPrefillHistory(Date.now())
  const trajectoryHistory = prefill.trajectory
  const sensorHistory = prefill.sensors

  // ---------- 静态 HLS 与转流目录 ----------
  const hlsStaticOpts = {
    etag: false,
    setHeaders(res, filePath) {
      const ext = path.extname(filePath).toLowerCase()
      if (ext === '.m3u8') res.setHeader('Content-Type', 'application/vnd.apple.mpegurl')
      else if (ext === '.ts') res.setHeader('Content-Type', 'video/mp2t')
      res.setHeader('Cache-Control', 'no-cache')
      res.setHeader('Access-Control-Allow-Origin', '*')
    },
  }
  app.use('/hls/rtmp', express.static(video.relayDir, hlsStaticOpts))
  app.use('/hls', express.static(hlsDir, hlsStaticOpts))

  // ---------- 认证与用户 ----------
  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {}
    const user = store.getUsers().find((u) => u.username === String(username || ''))
    if (!user || !verifyPassword(password, user)) {
      return res.status(200).json({ code: 500, msg: '用户名或密码错误' })
    }
    const token = crypto.randomBytes(32).toString('hex')
    tokens.set(token, { userId: user.userId, username: user.username, role: user.role, createdAt: Date.now() })
    return ok(res, { access_token: token }, '操作成功')
  })

  app.post('/api/auth/logout', (req, res) => {
    const token = rawTokenOf(req)
    if (token) tokens.delete(token)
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
      data: store.getUsers().map((u) => ({
        userId: u.userId,
        userName: u.username,
        nickName: u.nickName || u.username,
        role: u.role,
        status: '启用',
      })),
    })
  })

  app.put('/api/system/users/:userId/role', requireAdmin, (req, res) => {
    const role = String(req.body?.role || '')
    if (!['admin', 'operator', 'viewer'].includes(role)) {
      return res.json({ code: 400, msg: '角色必须是 admin / operator / viewer 之一' })
    }
    const user = store.getUsers().find((u) => String(u.userId) === String(req.params.userId))
    if (!user) return res.json({ code: 404, msg: '用户不存在' })
    user.role = role
    store.saveUsers()
    return res.json({ code: 200, msg: '角色已更新' })
  })

  // ---------- 控制、急停与指令重试/幂等 ----------
  const cmdCache = new Map()
  const setCacheBounded = (map, key, value, max) => {
    if (map.has(key)) map.delete(key)
    map.set(key, value)
    while (map.size > max) map.delete(map.keys().next().value)
  }

  app.post('/api/control/estop', requirePerm('control:manual'), (req, res) => {
    physics.setEstop(true)
    tasks.onEstop()
    rosHub.publish('/safety_status', { data: true }, { force: true })
    rosHub.publish('/emergency_stop', { data: true }, { force: true })
    broadcastApiWs({ type: 'estop', data: { active: true, timestamp: Date.now() } })
    const commandId = req.body?.commandId || `estop_${crypto.randomBytes(6).toString('hex')}`
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'estop', params: { commandId }, message: '急停已触发' })
    return ok(res, { estopActive: true, commandId, executedAt: Date.now() }, '急停已触发')
  })

  app.post('/api/control/estop/release', requirePerm('control:manual'), (req, res) => {
    physics.setEstop(false)
    rosHub.publish('/safety_status', { data: false }, { force: true })
    rosHub.publish('/emergency_stop', { data: false }, { force: true })
    broadcastApiWs({ type: 'estop', data: { active: false, timestamp: Date.now() } })
    const commandId = req.body?.commandId || `release_${crypto.randomBytes(6).toString('hex')}`
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'estop_release', params: { commandId }, message: '急停已解除' })
    return ok(res, { estopActive: false, commandId, executedAt: Date.now() }, '急停已解除')
  })

  app.post('/api/control/command', requirePerm('control:manual'), (req, res) => {
    const body = req.body || {}
    const commandId = body.commandId || crypto.randomUUID()
    if (scenario.cmdFail) {
      return later(() => {
        if (!res.writableEnded) res.status(503).json({ code: 503, msg: '模拟设备指令服务不可用' })
      }, 50)
    }
    if (cmdCache.has(commandId)) {
      const cached = cmdCache.get(commandId)
      return res.status(200).json({ ...cached, duplicate: true, data: { ...cached.data, duplicate: true } })
    }
    if (physics.state.estopActive && body.type !== 'mode_query') {
      return res.status(423).json({ code: 423, msg: '急停锁定中，指令被拒绝' })
    }

    return later(() => {
      if (res.writableEnded) return
      const s = physics.state
      if (body.type === 'velocity') {
        const limit = Number(body.speedLimitKmh)
        if (Number.isFinite(limit) && limit > 0) s.speedLimitKmh = Math.min(5, limit)
        const linear = Number(body.linear) || 0
        const angular = body.angular !== undefined ? Number(body.angular) : 0
        physics.setVelocityTarget(linear, angular)
        s.speedLimitKmh = Math.min(5, Math.max(0.1, s.speedLimitKmh || 5))
      } else if (body.type === 'mode') {
        const raw = String(body.mode || '').toUpperCase()
        const mapped = { MANUAL: 'MANUAL', AUTO: 'AUTO', SIM: 'SIM', 手动: 'MANUAL', 自动: 'AUTO', 仿真: 'SIM' }[raw] || 'SIM'
        s.mode = mapped
        physics.setVelocityTarget(0, 0)
        rosHub.publish('/robot_mode', { data: mapped }, { force: true })
      } else if (body.type === 'steer' && Number.isFinite(Number(body.steerDeg))) {
        physics.setVelocityTarget(s.targetVx, Number(body.steerDeg) * 0.03)
      }

      addLog({
        username: req.auth.username,
        role: req.auth.role,
        commandType: body.type || 'command',
        params: { ...body, commandId },
        message: body.type === 'velocity' ? `线速度目标 ${body.linear ?? 0}m/s，限速 ${s.speedLimitKmh}km/h` : body.type === 'mode' ? `切换运行模式为 ${s.mode}` : '指令已执行',
      })
      const resp = { code: 200, msg: '指令已执行', data: { accepted: true, commandId, executedAt: Date.now() } }
      setCacheBounded(cmdCache, commandId, resp, 500)
      res.status(200).json(resp)
    }, 60)
  })

  app.get('/api/control/logs', authRequired, (req, res) => {
    res.json({ code: 200, data: store.getLogs() })
  })

  app.get('/api/control/state', (req, res) => {
    res.json({
      code: 200,
      data: {
        ...physics.state,
        speedKmh: Number(physics.speedKmh.toFixed(3)),
        headingDeg: Number(physics.headingDeg.toFixed(2)),
        obstacleDistance: physics.obstacleDistance,
      },
    })
  })

  app.get('/api/config/geo', (req, res) => {
    res.json({
      code: 200,
      originLat: physics.originLat,
      originLng: physics.originLng,
      data: { originLat: physics.originLat, originLng: physics.originLng },
    })
  })

  // ---------- 任务下发与任务模板 CRUD ----------
  const taskCmdCache = new Map()
  app.post('/api/tasks/dispatch', requirePerm('task:manage'), (req, res) => {
    if (physics.state.estopActive) return res.status(423).json({ code: 423, msg: '急停锁定中' })
    const body = req.body || {}
    const commandId = body.commandId
    if (commandId && taskCmdCache.has(commandId)) {
      return res.json({ ...taskCmdCache.get(commandId), data: { ...taskCmdCache.get(commandId).data, duplicate: true } })
    }
    const steps = Array.isArray(body.steps) ? body.steps : Array.isArray(body.nodes) ? body.nodes : null
    if (!steps) return res.json({ code: 400, msg: 'steps 必须为任务节点数组' })
    const result = tasks.startTask(steps, { username: req.auth.username, role: req.auth.role, commandId })
    if (!result.accepted) return res.json({ code: 400, msg: result.msg || '任务下发失败' })
    broadcastApiWs({ type: 'task_status', data: tasks.getStatusSnapshot() })
    const resp = { code: 200, msg: '任务已下发', data: { accepted: true, status: tasks.status } }
    if (commandId) setCacheBounded(taskCmdCache, commandId, resp, 500)
    return res.json(resp)
  })

  app.post('/api/tasks/control', requirePerm('task:manage'), (req, res) => {
    const action = String(req.body?.action || '')
    if (action === 'resume' && physics.state.estopActive) return res.status(423).json({ code: 423, msg: '急停锁定中' })
    if (!['pause', 'resume', 'stop'].includes(action)) return res.json({ code: 400, msg: 'action 仅支持 pause / resume / stop' })
    const r = tasks.control(action)
    broadcastApiWs({ type: 'task_status', data: tasks.getStatusSnapshot() })
    return ok(res, { accepted: true, status: r.status }, '操作成功')
  })

  app.get('/api/tasks/status', (req, res) => res.json({ code: 200, data: tasks.getStatusSnapshot() }))

  app.get('/api/task/template/list', authRequired, (req, res) => {
    const q = req.query
    const pageNum = Math.max(1, Number(q.pageNum) || 1)
    const pageSize = Math.max(1, Number(q.pageSize) || 20)
    const keyword = q.keyword ? String(q.keyword).trim().toLowerCase() : ''
    let list = store.getTemplates()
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

  app.get('/api/task/template/all', authRequired, (req, res) => {
    res.json({ code: 200, data: store.getTemplates() })
  })

  app.get('/api/task/template/:id', authRequired, (req, res) => {
    const tpl = store.getTemplates().find((t) => String(t.id) === String(req.params.id))
    res.json({ code: 200, data: tpl || null })
  })

  app.post('/api/task/template/add', requirePerm('task:manage'), (req, res) => {
    const body = req.body || {}
    const templates = store.getTemplates()
    let id = body.id !== undefined && body.id !== '' ? body.id : Date.now()
    while (templates.some((t) => String(t.id) === String(id))) id = `${Date.now()}${Math.floor(Math.random() * 10)}`
    const now = formatTime(Date.now())
    const tpl = {
      code: body.code || `TPL_${Date.now().toString().slice(-8)}`,
      name: body.name || '未命名任务模板',
      navigationMapId: body.navigationMapId ?? 1,
      sourcePoint: body.sourcePoint || 'A(充电/出发区)',
      destPoint: body.destPoint || 'B(北侧巡检点)',
      priority: body.priority ?? 1,
      enabled: body.enabled !== undefined ? (body.enabled === true || body.enabled === 'true') : true,
      remark: body.remark || '',
      steps: Array.isArray(body.steps) ? body.steps : [],
      ...body,
      id,
      code: body.code || `TPL_${String(id).slice(-8)}`,
      createTime: now,
      updateTime: now,
    }
    templates.unshift(tpl)
    store.saveTemplates()
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_add', params: { id, name: tpl.name }, message: '新增任务模板' })
    res.json({ code: 200, msg: '新增成功', data: { id: tpl.id } })
  })

  app.put('/api/task/template/edit', requirePerm('task:manage'), (req, res) => {
    const body = req.body || {}
    const templates = store.getTemplates()
    const idx = templates.findIndex((t) => String(t.id) === String(body.id))
    if (idx === -1) return res.json({ code: 404, msg: '模板不存在' })
    const merged = { ...templates[idx], ...body, id: templates[idx].id, updateTime: formatTime(Date.now()) }
    if (body.enabled !== undefined) merged.enabled = body.enabled === true || body.enabled === 'true'
    templates[idx] = merged
    store.saveTemplates()
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_edit', params: { id: body.id }, message: '修改任务模板' })
    res.json({ code: 200, msg: '修改成功', data: merged })
  })

  app.delete('/api/task/template/:id', requirePerm('task:manage'), (req, res) => {
    const templates = store.getTemplates()
    const next = templates.filter((t) => String(t.id) !== String(req.params.id))
    store.getTemplates().splice(0, store.getTemplates().length, ...next)
    store.saveTemplates()
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'template_delete', params: { id: req.params.id }, message: '删除任务模板' })
    res.json({ code: 200, msg: '删除成功' })
  })

  app.put('/api/task/template/changeStatus', requirePerm('task:manage'), (req, res) => {
    const { id, enabled } = req.body || {}
    const tpl = store.getTemplates().find((t) => String(t.id) === String(id))
    if (!tpl) return res.json({ code: 404, msg: '模板不存在' })
    tpl.enabled = enabled === true || enabled === 'true'
    tpl.updateTime = formatTime(Date.now())
    store.saveTemplates()
    res.json({ code: 200, data: tpl })
  })

  // ---------- 告警与规则与场景注入 ----------
  app.get('/api/ops/monitor/alarms', authRequired, (req, res) => {
    res.json({ code: 200, data: alarms.query(req.query) })
  })

  app.post('/api/ops/monitor/alarms/:alarmId/ack', requirePerm('alarm:ack'), (req, res) => {
    const alarm = alarms.ack(req.params.alarmId)
    res.json({ code: 200, data: !!alarm, ...(alarm ? {} : { msg: '告警记录不存在' }) })
  })

  app.get('/api/alarms/rules', authRequired, (req, res) => {
    res.json({ code: 200, data: alarms.rules })
  })

  app.put('/api/alarms/rules', requirePerm('alarm:rule'), (req, res) => {
    const list = Array.isArray(req.body) ? req.body : req.body?.rules
    const saved = alarms.setRules(list)
    if (!saved) return res.json({ code: 400, msg: '规则数组不能为空' })
    addLog({ username: req.auth.username, role: req.auth.role, commandType: 'alarm_rules_update', params: { count: saved.length }, message: '告警规则已保存' })
    res.json({ code: 200, data: saved, msg: '告警规则已保存' })
  })

  const scenarioFlagTimers = new Map()
  const clearScenarioTimer = (key) => {
    if (scenarioFlagTimers.has(key)) {
      clearTimeout(scenarioFlagTimers.get(key))
      trackTimeouts.delete(scenarioFlagTimers.get(key))
      scenarioFlagTimers.delete(key)
    }
  }

  app.post('/api/sim/scenario', requirePerm('control:manual'), (req, res) => {
    const type = String(req.body?.type || 'normal')
    const durationMs = Number(req.body?.durationMs)

    if (type === 'normal') {
      for (const key of Object.keys(scenario)) scenario[key] = false
      for (const key of [...scenarioFlagTimers.keys()]) clearScenarioTimer(key)
      physics.applyScenario('normal')
      physics.state.localizationLost = false
      alarms.evaluateNow()
      return res.json({ code: 200, msg: '已恢复正常模拟状态', data: { ok: true } })
    }

    if (type === 'reconnect_test') {
      const ms = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 3500
      wsDropUntil = Date.now() + ms
      rosHub.terminateAll()
      later(() => {
        wsDropUntil = 0
      }, ms)
      return res.json({ code: 200, msg: '已模拟网络断开与恢复窗口', data: { durationMs: ms } })
    }

    if (type === 'task_fail') {
      scenario.taskFail = true
      tasks.triggerTaskFailure()
      return res.json({ code: 200, msg: '已注入任务失败场景', data: { ok: true } })
    }

    const flagMap = {
      low_battery: 'lowBattery',
      overspeed: 'overspeed',
      obstacle_near: 'obstacleNear',
      offline: 'offline',
      loc_lost: 'locLost',
      sensor_anomaly: 'sensorAnomaly',
      cmd_fail: 'cmdFail',
    }
    const flag = flagMap[type]
    if (!flag) return res.json({ code: 400, msg: `未知的场景类型: ${type}` })

    scenario[flag] = true
    physics.applyScenario(type)
    if (type === 'loc_lost') physics.state.localizationLost = true
    alarms.evaluateNow()
    clearScenarioTimer(flag)
    if (Number.isFinite(durationMs) && durationMs > 0) {
      const timer = later(() => {
        scenarioFlagTimers.delete(flag)
        scenario[flag] = false
        if (type === 'loc_lost') physics.state.localizationLost = false
        if (type === 'low_battery') physics.applyScenario('normal')
        physics.computeObstacleDistance()
        alarms.evaluateNow()
      }, durationMs)
      scenarioFlagTimers.set(flag, timer)
    }
    return res.json({ code: 200, msg: `已注入 ${type} 场景`, data: { ok: true, type } })
  })

  // ---------- 路径规划与历史 ----------
  app.post('/api/planning/route', requirePerm('control:manual'), (req, res) => {
    const body = req.body || {}
    try {
      const result = planGeoRoute({
        origin: body.origin,
        destination: body.destination,
        waypoints: body.waypoints || [],
        avoidZones: body.avoidZones || [],
      })
      const meterPts = result.points.map((p) => geoToMeters(p.lat, p.lng, physics.originLat, physics.originLng))
      if (meterPts.length >= 2) physics.setPlanPoints(meterPts)
      res.json({ code: 200, data: result })
    } catch (e) {
      res.json({ code: 400, msg: e.message || '路径规划参数错误' })
    }
  })

  function parseTimeParam(v) {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
    const s = String(v).trim()
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
    const parsed = Date.parse(s)
    return Number.isFinite(parsed) ? parsed : undefined
  }

  function filterTimeWindow(list, query, sample = false) {
    const from = parseTimeParam(query.from)
    const to = parseTimeParam(query.to)
    const filtered = list.filter((item) => (from === undefined || item.ts >= from) && (to === undefined || item.ts <= to))
    if (!sample) return filtered
    const maxPoints = Math.max(2, Number(query.maxPoints) || 3000)
    if (filtered.length <= maxPoints) return filtered
    const out = []
    for (let i = 0; i < maxPoints; i++) {
      out.push(filtered[Math.round((i * (filtered.length - 1)) / (maxPoints - 1))])
    }
    return out
  }

  app.get('/api/history/trajectory', authRequired, (req, res) => {
    res.json({ code: 200, data: filterTimeWindow(trajectoryHistory, req.query, true) })
  })
  app.get('/api/history/sensors', authRequired, (req, res) => {
    res.json({ code: 200, data: filterTimeWindow(sensorHistory, req.query, false) })
  })
  app.get('/api/history/photos', authRequired, (req, res) => {
    res.json({ code: 200, data: photos })
  })

  // ---------- 地图保存（要求 control:manual，与真实后端权限一致） ----------
  const mapSaveHandler = (req, res) => {
    try {
      const body = req.body || {}
      const extraPayload = {
        savedAt: Date.now(),
        virtual_walls: body.virtual_walls || physics.mapExtra?.virtual_walls || [],
        custom_paths: body.custom_paths || physics.mapExtra?.custom_paths || [],
        pois: body.pois || physics.mapExtra?.pois || [],
        width: body.width,
        height: body.height,
      }
      physics.mapExtra = extraPayload
      writeJson(path.join(dataDir, 'map_extra.json'), extraPayload)
      physics.applyEditedMap(body)
      if (!physics.slamPaused) physics.pushMapNow()
      rosHub.publish('/map_convert_status', {
        data: JSON.stringify({ status: 'done', source: 'map_save_edited', detail: '地图保存成功', map_path: 'mock://maps/campus_map', timestamp: Date.now() }),
      }, { force: true })
      res.json({ code: 200, success: true, message: '地图保存成功', data: { ok: true, message: '地图已保存' } })
    } catch (e) {
      res.status(400).json({ code: 400, msg: e?.message || '地图保存失败' })
    }
  }
  app.post('/api/map/save_edited', requirePerm('control:manual'), mapSaveHandler)
  app.post('/api/map/editor', requirePerm('control:manual'), mapSaveHandler)
  app.post('/map/save_edited', requirePerm('control:manual'), mapSaveHandler)
  app.post('/api/map/save', requirePerm('control:manual'), mapSaveHandler)
  app.post('/map/save', requirePerm('control:manual'), mapSaveHandler)
  for (const p of ['/api/map/save_edited/health', '/map/save_edited/health']) {
    app.get(p, (req, res) => res.json({ code: 200, ok: true, status: 'ok', data: { ok: true } }))
  }

  // Mock 磁盘地图库：与真实后端同名路由、真实写/读/删 PGM-YAML 文件（使用独立临时 dataDir 不污染仓库）
  const mockMapsDir = path.join(dataDir, 'maps')
  fs.mkdirSync(mockMapsDir, { recursive: true })
  app.get('/api/maps', authRequired, (req, res) => ok(res, listMapFiles(mockMapsDir)))
  app.post('/api/maps/save', requirePerm('control:manual'), (req, res) => {
    const name = String(req.body?.name || '').trim()
    if (!validateMapName(name)) return res.status(400).json({ code: 400, msg: '地图名称仅支持字母/数字开头，可含字母、数字、下划线、短横线（1-64 位）' })
    const paths = resolveMapPaths(mockMapsDir, name)
    if ((fs.existsSync(paths.pgmPath) || fs.existsSync(paths.yamlPath)) && req.body?.overwrite !== true) {
      return res.status(409).json({ code: 409, msg: '同名地图已存在，请确认是否覆盖' })
    }
    try {
      const bytes = Buffer.from(String(physics.mapBase64 || ''), 'base64')
      const gridData = Array.from(bytes, (b) => (b === 255 || b === 205 ? -1 : b))
      const saved = writeRosMapFiles(mockMapsDir, {
        width: physics.mapWidth || 100,
        height: physics.mapHeight || 100,
        resolution: physics.mapResolution || 0.2,
        origin: { x: physics.mapOriginX || 0, y: physics.mapOriginY || 0 },
        data: gridData.length >= (physics.mapWidth || 100) * (physics.mapHeight || 100) ? gridData : new Array((physics.mapWidth || 100) * (physics.mapHeight || 100)).fill(0),
      }, name)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_save', params: { name }, message: '地图已保存到磁盘' })
      return ok(res, { ok: true, name, path: saved.yamlPath, message: '地图已保存到磁盘' }, '地图已保存')
    } catch (e) {
      return res.status(500).json({ code: 500, msg: '地图写盘失败：' + (e?.message || '') })
    }
  })
  app.get('/api/maps/:name', authRequired, (req, res) => {
    const name = String(req.params.name || '')
    if (!validateMapName(name)) return res.status(400).json({ code: 400, msg: '地图名称不合法' })
    try {
      const { pgmPath, yamlPath } = resolveMapPaths(mockMapsDir, name)
      if (!fs.existsSync(pgmPath) || !fs.existsSync(yamlPath)) return res.status(404).json({ code: 404, msg: '地图文件不存在' })
      const grid = readPgmToOccupancyGrid(fs.readFileSync(pgmPath), fs.readFileSync(yamlPath, 'utf8'))
      return ok(res, { name, ...grid })
    } catch (e) {
      return res.status(400).json({ code: 400, msg: '地图读取失败：' + (e?.message || '') })
    }
  })
  app.delete('/api/maps/:name', requirePerm('control:manual'), (req, res) => {
    const name = String(req.params.name || '')
    if (!validateMapName(name)) return res.status(400).json({ code: 400, msg: '地图名称不合法' })
    try {
      const { pgmPath, yamlPath } = resolveMapPaths(mockMapsDir, name)
      if (!fs.existsSync(pgmPath) && !fs.existsSync(yamlPath)) return res.status(404).json({ code: 404, msg: '地图文件不存在' })
      if (fs.existsSync(pgmPath)) fs.unlinkSync(pgmPath)
      if (fs.existsSync(yamlPath)) fs.unlinkSync(yamlPath)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_library_delete', params: { name }, message: '地图已删除' })
      return ok(res, { ok: true, name }, '地图已删除')
    } catch (e) {
      return res.status(500).json({ code: 500, msg: '删除地图失败：' + (e?.message || '') })
    }
  })

  app.get('/api/slam/mapping', authRequired, (req, res) => {
    ok(res, { paused: !!physics.slamPaused, mapping: !physics.slamPaused, available: true })
  })
  app.post('/api/slam/mapping', requirePerm('control:manual'), (req, res) => {
    const action = String(req.body?.action || '').trim()
    if (!['start', 'resume', 'stop', 'pause'].includes(action)) {
      return res.status(400).json({ code: 400, msg: 'action 必须为 start / resume / stop / pause' })
    }
    const targetPaused = action === 'stop' || action === 'pause'
    physics.slamPaused = targetPaused
    addLog({ username: req.auth.username, role: req.auth.role, commandType: targetPaused ? 'slam_mapping_pause' : 'slam_mapping_resume', params: { action }, message: targetPaused ? '已暂停接收新扫描建图' : '已恢复接收新扫描建图' })
    ok(res, { paused: targetPaused, mapping: !targetPaused, available: true })
  })

  const mockAnnotationsFile = path.join(dataDir, 'map_annotations.json')
  app.get('/api/map/annotations', authRequired, (req, res) => {
    try {
      if (!fs.existsSync(mockAnnotationsFile)) return ok(res, { virtual_walls: [], custom_paths: [], pois: [] })
      return ok(res, normalizeMapAnnotations(JSON.parse(fs.readFileSync(mockAnnotationsFile, 'utf8'))))
    } catch { return ok(res, { virtual_walls: [], custom_paths: [], pois: [] }) }
  })
  app.post('/api/map/annotations', requirePerm('control:manual'), (req, res) => {
    try {
      const norm = normalizeMapAnnotations(req.body || {})
      const tmp = mockAnnotationsFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(norm), 'utf8')
      fs.renameSync(tmp, mockAnnotationsFile)
      addLog({ username: req.auth.username, role: req.auth.role, commandType: 'map_annotations_save', params: { pois: norm.pois.length }, message: '标注已保存' })
      return ok(res, norm, '标注已保存')
    } catch (e) {
      return res.status(400).json({ code: 400, msg: '标注数据不合法：' + (e?.message || '') })
    }
  })

  // Mock 历史抓拍静态目录（供开发代理与图片解码测试返回真实 JPEG 而非 SPA HTML）
  const mockPhotoDir = path.join(dataDir, 'photos')
  fs.mkdirSync(mockPhotoDir, { recursive: true })
  app.use('/history-photos', express.static(mockPhotoDir))

  const followState = { running: false, mode: 'trace', roi: null, locked: false, targetId: null, config: {} }
  const followReply = (res, detail) =>
    res.json({ code: 200, ok: true, detail, ...followState, data: { ...followState } })
  app.post('/api/follow/start', requirePerm('control:manual'), (req, res) => {
    if (physics.state.estopActive) return res.status(423).json({ code: 423, msg: '急停锁定中，无法启动跟随' })
    followState.running = true
    followReply(res, '跟随模式已启动')
  })
  app.post('/api/follow/stop', requirePerm('control:manual'), (req, res) => {
    followState.running = false
    followState.roi = null
    followState.locked = false
    followState.targetId = null
    followReply(res, '跟随模式已停止')
  })
  app.post('/api/follow/config', requirePerm('control:manual'), (req, res) => {
    if (req.body?.mode) followState.mode = String(req.body.mode)
    followState.config = { ...followState.config, ...(req.body || {}) }
    followReply(res, '跟随参数已更新')
  })
  app.post('/api/follow/roi', requirePerm('control:manual'), (req, res) => {
    if (physics.state.estopActive) return res.status(423).json({ code: 423, msg: '急停锁定中，无法下发框选区域' })
    followState.roi = req.body || null
    followReply(res, '目标区域已发送')
  })
  app.post('/api/follow/lock', requirePerm('control:manual'), (req, res) => {
    const body = req.body || {}
    const nextLocked = body.locked !== undefined ? !!body.locked : body.target_id !== -1
    if (physics.state.estopActive && nextLocked) return res.status(423).json({ code: 423, msg: '急停锁定中，无法锁定目标' })
    followState.locked = nextLocked
    followState.targetId = body.target_id ?? null
    followState.lockInfo = body
    followReply(res, followState.locked ? '目标已锁定' : '目标锁定已解除')
  })
  app.get('/api/follow/status', (req, res) => followReply(res, 'ok'))

  app.get('/api/camera/mjpeg', (req, res) => video.handleMjpeg(req, res))
  app.get('/stream', (req, res) => video.handleMjpeg(req, res))
  app.get('/api/camera/snapshot.jpg', (req, res) => video.handleSnapshot(res))

  // ---------- 视频接口 ----------
  app.get('/api/video/hls-info', (req, res) => {
    res.json({
      code: 200,
      data: {
        durationSec: 60,
        sources: {
          front: '/hls/front/index.m3u8',
          rear: '/hls/rear/index.m3u8',
          left: '/hls/left/index.m3u8',
          right: '/hls/right/index.m3u8',
        },
      },
    })
  })

  app.post('/api/video/rtmp-relay', requirePerm('monitor:view'), asyncRoute(async (req, res) => {
    const r = await video.startRtmpRelay(req.body?.url)
    res.status(r.status).json(r.body)
  }))

  app.delete('/api/video/rtmp-relay/:id', requirePerm('monitor:view'), (req, res) => {
    video.stopRtmpRelay(req.params.id)
    res.json({ code: 200, msg: 'RTMP 转流已停止' })
  })

  app.post('/api/video/rtmp-demo', authRequired, asyncRoute(async (req, res) => {
    const action = String(req.body?.action || 'start')
    if (action === 'stop') {
      video.stopDemo()
      return res.json({ code: 200, msg: '本地 RTMP 演示源已停止' })
    }
    const result = await video.startDemo()
    res.json(result)
  }))

  app.get('/api/health', (req, res) => res.json({ code: 200, status: 'ok', data: { ok: true } }))

  // 所有 /api/* 未命中返回 JSON 404
  app.use('/api', (req, res) => res.status(404).json({ code: 404, msg: '接口不存在' }))

  // 生产静态托管 dist + SPA fallback
  const distDir = path.join(projectRoot, 'dist')
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/hls')) return next()
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  // JSON 解析错误等统一返回 JSON
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    const status = err.status || err.statusCode || 500
    res.status(status).json({ code: status >= 500 ? 500 : status, msg: err.type === 'entity.parse.failed' ? '请求体 JSON 格式错误' : err.message || '服务器内部错误' })
  })

  // ---------- ROS 话题指令处理 ----------
  const handleSafetyFromRos = (active) => {
    physics.setEstop(active)
    if (active) tasks.onEstop()
    broadcastApiWs({ type: 'estop', data: { active, timestamp: Date.now() } })
  }

  rosHub.onSubscribe = (topic) => {
    if (topic === '/map') physics.pushMapNow()
  }

  rosHub.onPublish = (topic, msg) => {
    switch (topic) {
      case '/cmd_vel':
      case '/cmd_vel_teleop':
      case '/twist_mux/input/teleop': {
        const linear = Number(msg?.linear?.x ?? msg?.twist?.linear?.x ?? 0) || 0
        const angular = Number(msg?.angular?.z ?? msg?.twist?.angular?.z ?? 0) || 0
        if (!physics.state.estopActive) physics.setVelocityTarget(linear, angular)
        break
      }
      case '/task_chain/command':
        addLog({ username: 'rosbridge', role: 'system', commandType: 'task_chain_command', params: typeof msg?.data === 'string' ? msg.data.slice(0, 300) : msg, message: '收到 /task_chain/command 指令' })
        tasks.handleCommandMessage(msg)
        break
      case '/inspection_cmd':
        tasks.handleInspectionCmd(msg)
        break
      case '/waypoint_user_path':
        tasks.handleWaypointPath(msg)
        break
      case '/safety_status':
      case '/emergency_stop':
        handleSafetyFromRos(!!msg?.data)
        break
      case '/initialpose': {
        const p = msg?.pose?.pose?.position || msg?.pose?.position
        const o = msg?.pose?.pose?.orientation || msg?.pose?.orientation
        if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
          physics.state.x = Number(p.x)
          physics.state.y = Number(p.y)
          if (o) physics.state.theta = 2 * Math.atan2(Number(o.z) || 0, Number(o.w) || 1)
          physics.state.localizationLost = false
          scenario.locLost = false
        }
        break
      }
      case '/map_convert_cmd':
        rosHub.publish('/map_convert_status', {
          data: JSON.stringify({ status: 'done', detail: '栅格地图保存完成', map_path: 'mock://maps/saved_map', timestamp: Date.now() }),
        }, { force: true })
        break
      case '/map_editor/update': {
        try {
          physics.mapExtra = typeof msg?.data === 'string' ? JSON.parse(msg.data) : msg
          writeJson(path.join(dataDir, 'map_extra.json'), physics.mapExtra)
        } catch {
          // 忽略非法 JSON
        }
        break
      }
      case '/follow/roi':
        followState.roi = msg
        break
      case '/follow/lock': {
        const arr = Array.isArray(msg?.data) ? msg.data : []
        if (arr[0] === -1 || !arr.length) {
          followState.locked = false
          followState.targetId = null
        } else {
          followState.locked = true
          followState.targetId = arr[1]
        }
        break
      }
      case '/goal_pose': {
        const p = msg?.pose?.position
        if (p && Number.isFinite(Number(p.x))) {
          physics.setPlanPoints([{ x: physics.state.x, y: physics.state.y }, { x: Number(p.x), y: Number(p.y) }])
        }
        break
      }
      default:
        break
    }
  }

  // ---------- HTTP 与 WebSocket 服务器及统一 upgrade 分发 ----------
  const httpServer = http.createServer(app)
  const rosStandaloneServer = http.createServer((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('WebSocket Rosbridge endpoint')
  })

  // Mock 网关鉴权：/api/rosbridge 带 token 连接按与真实网关一致的 ACL 校验；独立 9090 仅供离线测试只读探针
  const wsRejectLogAt = new Map()
  rosHub.authorize = (ws, msg) => {
    const session = sessionByToken(ws._authToken || '')
    if (!session) return { allow: false, reason: '401 登录状态已失效，请重新登录' }
    const verdict = isAllowedRosFrame(session, msg, {
      isEstopActive: () => !!physics.state.estopActive,
      allowInitialPoseTopic: true,
      allowLegacyMapEditorTopic: true,
    })
    if (!verdict.allow) {
      const now = Date.now()
      if (now - (wsRejectLogAt.get(session.token) || 0) >= 5000) {
        wsRejectLogAt.set(session.token, now)
        if (wsRejectLogAt.size > 1000) wsRejectLogAt.clear()
        addLog({ username: session.username, role: session.role, commandType: 'ros_acl_reject', params: { op: msg.op, topic: msg.topic || '', service: msg.service || '', reason: verdict.reason }, result: 'failed', message: `网关拦截越权 ROS 操作: ${verdict.reason}` })
      }
    }
    return verdict
  }

  const makeUpgradeHandler = (isRosStandalone) => (req, socket, head) => {
    let pathname = ''
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname
    } catch {
      socket.destroy()
      return
    }
    if (!isRosStandalone && pathname === '/api/ws') {
      wssApi.handleUpgrade(req, socket, head, (ws) => wssApi.emit('connection', ws, req))
      return
    }
    if (pathname === '/api/rosbridge' || isRosStandalone) {
      if (Date.now() < wsDropUntil) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      rosHub.handleUpgrade(req, socket, head, !isRosStandalone && pathname === '/api/rosbridge')
      return
    }
    socket.destroy()
  }
  httpServer.on('upgrade', makeUpgradeHandler(false))
  rosStandaloneServer.on('upgrade', makeUpgradeHandler(true))

  let running = false
  let stoppingPromise = null
  const listenServer = (srv, port) =>
    new Promise((resolve, reject) => {
      const onError = (err) => reject(err)
      srv.once('error', onError)
      srv.listen(port, () => {
        srv.removeListener('error', onError)
        resolve(srv.address().port)
      })
    })

  const server = {
    start: async () => {
      if (running) return server
      await listenServer(httpServer, httpPort)
      try {
        await listenServer(rosStandaloneServer, rosbridgePort)
      } catch (e) {
        httpServer.closeAllConnections?.()
        await new Promise((r) => httpServer.close(r))
        throw e
      }
      running = true
      physics.pushMapNow()
      physics.start()
      tasks.start()
      alarms.start()
      alarms.evaluateNow()
      every(() => {
        const { traj, sensor } = physics.pushLiveHistoryFrame()
        trajectoryHistory.push(traj)
        sensorHistory.push(sensor)
        while (trajectoryHistory.length > 20000) trajectoryHistory.shift()
        while (sensorHistory.length > 20000) sensorHistory.shift()
      }, 500)
      every(() => {
        if (tasks.status !== 'idle') broadcastApiWs({ type: 'task_status', data: tasks.getStatusSnapshot() })
      }, 500)
      every(() => {
        const t = Date.now() / 1000
        const b1x = 200 + 40 * Math.sin(t * 0.8)
        const b2x = 410 + 35 * Math.cos(t * 0.6)
        rosHub.publish('/yolo_detections', {
          data: JSON.stringify({
            header: { stamp: { sec: Math.floor(Date.now() / 1000), nanosec: (Date.now() % 1000) * 1e6 }, frame_id: 'camera' },
            detections: [
              { x_min: b1x, y_min: 120, x_max: b1x + 60, y_max: 240 },
              { x_min: b2x, y_min: 135, x_max: b2x + 50, y_max: 230 },
            ],
            confidences: [0.91, 0.84],
            class_ids: [0, 0],
            class_names: ['person', 'person'],
            image_width: 640,
            image_height: 360,
          }),
        })
      }, 200)
      return server
    },
    stop: async () => {
      if (stoppingPromise) return stoppingPromise
      stoppingPromise = (async () => {
        running = false
        for (const t of trackIntervals) clearInterval(t)
        trackIntervals.clear()
        for (const t of trackTimeouts) clearTimeout(t)
        trackTimeouts.clear()
        for (const t of scenarioFlagTimers.values()) clearTimeout(t)
        scenarioFlagTimers.clear()

        physics.stop()
        tasks.stop()
        alarms.stop()
        await video.stop()

        rosHub.close()
        for (const ws of wssApi.clients) {
          try {
            ws.terminate()
          } catch {
            // ignore
          }
        }
        try {
          wssApi.close()
        } catch {
          // ignore
        }
        tokens.clear()

        const closeHttp = (srv) =>
          new Promise((resolve) => {
            if (!srv.listening) return resolve()
            srv.close(() => resolve())
            srv.closeAllConnections?.()
          })
        await Promise.all([closeHttp(httpServer), closeHttp(rosStandaloneServer)])
      })()
      return stoppingPromise
    },
    httpServer,
    getState: () => ({
      httpPort: httpServer.listening ? httpServer.address().port : httpPort,
      rosbridgePort: rosStandaloneServer.listening ? rosStandaloneServer.address().port : rosbridgePort,
      physics: { ...physics.state },
      estopActive: physics.state.estopActive,
      speedKmh: Number(physics.speedKmh.toFixed(3)),
      obstacleDistance: physics.obstacleDistance,
      headingDeg: Number(physics.headingDeg.toFixed(2)),
      batteryPct: Number(physics.state.batteryPct.toFixed(2)),
      mode: physics.state.mode,
      localizationLost: physics.state.localizationLost,
      taskStatus: tasks.getStatusSnapshot(),
      inspection: { status: tasks.insp.status, progress: tasks.insp.progress },
      scenario: { ...scenario },
      wsDropUntil,
      rosClients: rosHub.clientCount,
      apiWsClients: wssApi.clients.size,
      activeRelays: video.relays.size,
      activeAlarms: alarms.alarms.filter((a) => !a.acked && !a.recovered).length,
      photoCount: photos.length,
      running,
    }),
  }

  return server
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const bridge = process.platform === 'win32'
    ? (await import('../scripts/local-location-bridge.mjs')).startLocationBridgeProcess()
    : null
  const server = await createMockServer()
  await server.start()
  const st = server.getState()
  console.log(`[Mock] HTTP 服务已启动: http://localhost:${st.httpPort} (含 /api/ws 与 /api/rosbridge, HLS /hls)`)
  console.log(`[Mock] Rosbridge WS 已启动: ws://localhost:${st.rosbridgePort}`)
  const shutdown = async () => {
    bridge?.stop()
    await server.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
