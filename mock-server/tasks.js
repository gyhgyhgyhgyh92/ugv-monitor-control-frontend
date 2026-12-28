import { STATIC_BOXES } from './physics.js'

const STEP_NAMES = {
  nav: '导航前往目标点',
  avoid: '避障绕行',
  wait: '定点等待',
  park: '终点停车制动',
  photo: '定点拍照',
  charge: '回充补能',
  robot: '执行机器人动作',
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v))
}

function toNum(v, fallback) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function polylineLengths(points) {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  }
  return lengths
}

function pointAtFraction(points, lengths, frac) {
  if (points.length === 0) return null
  if (points.length === 1 || frac <= 0) return { ...points[0] }
  const total = lengths[lengths.length - 1]
  if (total < 1e-6) return { ...points[points.length - 1] }
  const target = clamp(frac, 0, 1) * total
  for (let i = 1; i < points.length; i++) {
    if (lengths[i] >= target) {
      const segLen = lengths[i] - lengths[i - 1] || 1
      const t = (target - lengths[i - 1]) / segLen
      return {
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * t,
        y: points[i - 1].y + (points[i].y - points[i - 1].y) * t,
      }
    }
  }
  return { ...points[points.length - 1] }
}

function crossesStaticBox(a, b) {
  for (let k = 1; k < 20; k++) {
    const t = k / 20
    const x = a.x + (b.x - a.x) * t
    const y = a.y + (b.y - a.y) * t
    if (STATIC_BOXES.some((box) => Math.abs(x - box.cx) < box.hx + 0.3 && Math.abs(y - box.cy) < box.hy + 0.3)) return true
  }
  return false
}

function avoidDetourPoints(start, end) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const len = Math.hypot(dx, dy) || 1
  // 垂直偏移绕开直线上的障碍
  const ox = (-dy / len) * 2.2
  const oy = (dx / len) * 2.2
  const p1 = { x: clamp(start.x + dx * 0.25 + ox, -9.2, 9.2), y: clamp(start.y + dy * 0.25 + oy, -9.2, 9.2) }
  const p2 = { x: clamp(start.x + dx * 0.75 + ox, -9.2, 9.2), y: clamp(start.y + dy * 0.75 + oy, -9.2, 9.2) }
  return crossesStaticBox(start, p1) || crossesStaticBox(p2, end) ? [start, end] : [start, p1, p2, end]
}

export class TaskManager {
  constructor(physics, rosHub, scenario, hooks = {}) {
    this.physics = physics
    this.rosHub = rosHub
    this.scenario = scenario
    this.hooks = hooks // { photos: [], addLog(entry) }
    this.photos = hooks.photos || []

    this.nodes = []
    this.status = 'idle'
    this.stepIndex = 0
    this.stepElapsed = 0
    this.stepDuration = 3
    this.stepPath = []
    this.stepLengths = [0]
    this.currentStepName = '待命'
    this.reason = ''
    this.note = ''
    this.lastMovePos = null

    this.inspWaypoints = []
    this.insp = {
      status: 'idle',
      waypoints: [],
      idx: 0,
      segStart: null,
      segElapsed: 0,
      segDuration: 2.5,
      progress: 0,
      error: '',
      reason: '',
    }

    this.timer = null
    this.pendingTimeouts = new Set()
    physics.externalStep = (dt) => this.externalStep(dt)
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => {
      if (this.scenario.taskFail) this.triggerTaskFailure()
      this.publishTaskStatus()
      this.publishInspectionStatus()
    }, 250)
    this.publishTaskStatus()
    this.publishInspectionStatus()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const t of this.pendingTimeouts) clearTimeout(t)
    this.pendingTimeouts.clear()
  }

  setTimeoutTracked(fn, ms) {
    const t = setTimeout(() => {
      this.pendingTimeouts.delete(t)
      fn()
    }, ms)
    this.pendingTimeouts.add(t)
    return t
  }

  nodeName(node) {
    const type = node?.type
    if (type === 'robot') {
      const p = node.params || {}
      const custom = p.label || p.actionName || p.name || (typeof p.action === 'string' && /[一-龥]/.test(p.action) ? p.action : '')
      return custom || '执行机器人动作'
    }
    return STEP_NAMES[type] || '执行步骤'
  }

  prepareStep() {
    const node = this.nodes[this.stepIndex]
    if (!node) return
    const s = this.physics.state
    const start = { x: s.x, y: s.y }
    const p = node.params || {}
    this.stepElapsed = 0
    this.currentStepName = this.nodeName(node)
    let path = [start]
    let duration = 3

    switch (node.type) {
      case 'nav': {
        let targets = []
        if (p.pathType && p.pathType !== 'single' && Array.isArray(p.waypoints) && p.waypoints.length) {
          targets = p.waypoints.map((w) => ({ x: clamp(toNum(w.x, 0), -9.2, 9.2), y: clamp(toNum(w.y, 0), -9.2, 9.2) }))
        } else {
          const wp0 = Array.isArray(p.waypoints) && p.waypoints[0] ? p.waypoints[0] : {}
          targets = [{ x: clamp(toNum(p.x, toNum(wp0.x, start.x)), -9.2, 9.2), y: clamp(toNum(p.y, toNum(wp0.y, start.y)), -9.2, 9.2) }]
        }
        path = [start]
        let cur = start
        for (const target of targets) {
          const seg = avoidDetourPoints(cur, target)
          path.push(...seg.slice(1))
          cur = target
        }
        duration = 3
        break
      }
      case 'avoid': {
        const end = {
          x: clamp(toNum(p.x, start.x + 3), -9.2, 9.2),
          y: clamp(toNum(p.y, start.y + 2), -9.2, 9.2),
        }
        const dx = end.x - start.x
        const dy = end.y - start.y
        const len = Math.hypot(dx, dy) || 1
        const offset = clamp(toNum(p.offset, 3), 1.5, 4)
        const nx = (-dy / len) * offset
        const ny = (dx / len) * offset
        path = [
          start,
          { x: clamp(start.x + dx * 0.3 + nx, -9.2, 9.2), y: clamp(start.y + dy * 0.3 + ny, -9.2, 9.2) },
          { x: clamp(start.x + dx * 0.7 + nx, -9.2, 9.2), y: clamp(start.y + dy * 0.7 + ny, -9.2, 9.2) },
          end,
        ]
        duration = 3
        break
      }
      case 'wait':
        duration = clamp(toNum(p.duration, 3), 2, 5)
        break
      case 'park':
        duration = 2
        break
      case 'photo':
        duration = 2
        break
      case 'charge': {
        const end = { x: clamp(toNum(p.x, -1), -9.2, 9.2), y: clamp(toNum(p.y, -5), -9.2, 9.2) }
        path = Math.hypot(end.x - start.x, end.y - start.y) > 0.3 ? [start, end] : [start]
        duration = 3
        break
      }
      case 'robot':
      default:
        duration = 2
        break
    }

    this.stepDuration = duration
    this.stepPath = path
    this.stepLengths = polylineLengths(path)
    this.lastMovePos = { ...start }
    this.physics.setPlanPoints(path.length >= 2 ? path : [{ x: start.x, y: start.y }, { x: start.x + 0.01, y: start.y }])
  }

  startTask(steps, meta = {}) {
    if (!Array.isArray(steps) || steps.length === 0) {
      return { accepted: false, msg: '任务步骤为空' }
    }
    this.nodes = steps.map((n, i) => ({
      id: n.id || `tn_run_${i + 1}`,
      type: n.type || 'nav',
      params: n.params && typeof n.params === 'object' ? n.params : {},
      expanded: n.expanded !== false,
    }))
    this.status = 'running'
    this.stepIndex = 0
    this.reason = ''
    this.note = '任务已下发'
    this.physics.state.mode = 'AUTO'
    this.physics.state.targetVx = 0
    this.physics.state.targetW = 0
    this.prepareStep()
    this.hooks.addLog?.({
      username: meta.username || 'system',
      role: meta.role || 'system',
      commandType: 'task_dispatch',
      params: { steps: this.nodes.map((n) => n.type), commandId: meta.commandId },
      result: 'success',
      message: `下发任务链（${this.nodes.length} 步）`,
    })
    this.publishTaskStatus(true)
    return { accepted: true, status: this.status }
  }

  pause() {
    if (this.status === 'running') {
      this.status = 'paused'
      this.note = '任务已暂停'
      this.stopVelocity()
      this.publishTaskStatus(true)
    }
    return { accepted: true, status: this.status }
  }

  resume() {
    if (this.status === 'paused' && !this.physics.state.estopActive) {
      this.status = 'running'
      this.note = '任务已恢复'
      this.publishTaskStatus(true)
    } else if (this.status === 'paused' && this.physics.state.estopActive) {
      this.note = '急停锁定中，无法恢复'
      this.publishTaskStatus(true)
    }
    return { accepted: true, status: this.status }
  }

  stopTask() {
    this.status = 'stopped'
    this.reason = ''
    this.note = '任务已终止'
    this.stopVelocity()
    this.physics.setPlanPoints([])
    this.hooks.addLog?.({
      username: 'operator',
      role: 'operator',
      commandType: 'task_stop',
      params: { step: this.stepIndex + 1 },
      result: 'success',
      message: '任务已终止',
    })
    this.publishTaskStatus(true)
    return { accepted: true, status: this.status }
  }

  control(action) {
    if (action === 'pause') return this.pause()
    if (action === 'resume') return this.resume()
    if (action === 'stop') return this.stopTask()
    return { accepted: false, status: this.status, msg: '不支持的控制动作' }
  }

  onEstop() {
    if (this.status === 'running') {
      this.status = 'paused'
      this.note = '急停暂停'
      this.stopVelocity()
      this.publishTaskStatus(true)
    }
    if (this.insp.status === 'running') {
      this.insp.status = 'paused'
      this.physics.state.vx = 0
      this.physics.state.w = 0
      this.publishInspectionStatus()
    }
  }

  stopVelocity() {
    this.physics.state.vx = 0
    this.physics.state.w = 0
    this.physics.state.targetVx = 0
    this.physics.state.targetW = 0
  }

  completeCurrentStep() {
    const node = this.nodes[this.stepIndex]
    if (!node) return
    const p = node.params || {}
    if (node.type === 'photo') {
      const photo = {
        ts: Date.now(),
        camera: p.camera || 'front',
        label: '定点拍照',
        x: Number(this.physics.state.x.toFixed(2)),
        y: Number(this.physics.state.y.toFixed(2)),
      }
      this.photos.unshift(photo)
      if (this.photos.length > 500) this.photos.length = 500
      this.note = '已完成定点拍照'
      this.hooks.addLog?.({
        username: 'system',
        role: 'system',
        commandType: 'task_photo',
        params: { camera: photo.camera, step: this.stepIndex + 1 },
        result: 'success',
        message: '已完成定点拍照',
      })
    } else if (node.type === 'charge') {
      this.physics.state.batteryPct = Math.min(100, this.physics.state.batteryPct + 5)
      this.note = '回充补能完成，电量 +5%'
    } else if (node.type === 'wait') {
      this.note = '定点等待完成'
    } else if (node.type === 'park') {
      this.note = '已停稳制动'
    } else if (node.type === 'avoid') {
      this.note = '避障绕行完成'
    }

    if (this.stepIndex + 1 >= this.nodes.length) {
      this.status = 'completed'
      this.stepIndex = this.nodes.length - 1
      this.stepElapsed = this.stepDuration
      this.stopVelocity()
      this.publishTaskStatus(true)
      this.note = '' // publishTaskStatus 已消费本次 note
    } else {
      this.stepIndex++
      this.prepareStep()
    }
  }

  externalStep(dt) {
    const s = this.physics.state
    if (this.status === 'running') {
      this.stepElapsed = Math.min(this.stepDuration, this.stepElapsed + dt)
      const frac = this.stepDuration > 0 ? this.stepElapsed / this.stepDuration : 1
      const pos = pointAtFraction(this.stepPath, this.stepLengths, frac) || { x: s.x, y: s.y }
      const dx = pos.x - s.x
      const dy = pos.y - s.y
      if (this.nodes[this.stepIndex]?.type === 'park') {
        s.vx = Math.max(0, 0.4 * (1 - frac))
        s.w = 0
      } else {
        s.x = pos.x
        s.y = pos.y
        if (Math.hypot(dx, dy) > 0.002) {
          s.theta = Math.atan2(dy, dx)
          s.vx = Math.min(1.35, Math.hypot(dx, dy) / dt)
        } else {
          s.vx = 0
        }
        s.w = 0
      }
      if (this.stepElapsed >= this.stepDuration - 1e-6) this.completeCurrentStep()
      return true
    }
    if (this.status === 'paused') {
      this.stopVelocity()
      return true
    }

    // 航点巡检推进
    if (this.insp.status === 'running') {
      this.insp.segElapsed += dt
      const frac = Math.min(1, this.insp.segElapsed / this.insp.segDuration)
      const target = this.insp.waypoints[this.insp.idx]
      const from = this.insp.segStart
      if (target && from) {
        const nx = from.x + (target.x - from.x) * frac
        const ny = from.y + (target.y - from.y) * frac
        const dx = nx - s.x
        const dy = ny - s.y
        s.x = nx
        s.y = ny
        if (Math.hypot(dx, dy) > 1e-4) {
          s.theta = Math.atan2(dy, dx)
          s.vx = Math.min(1.35, Math.hypot(dx, dy) / dt)
        } else {
          s.vx = 0
        }
        s.w = 0
      }
      this.insp.progress = Math.round(((this.insp.idx + frac) / Math.max(1, this.insp.waypoints.length)) * 1000) / 10
      if (this.insp.segElapsed >= this.insp.segDuration - 1e-6) {
        this.insp.idx++
        this.insp.segElapsed = 0
        if (this.insp.idx >= this.insp.waypoints.length) {
          this.insp.status = 'idle'
          this.insp.progress = 100
          this.stopVelocity()
          this.rosHub.publish('/inspection_status', {
            data: JSON.stringify({ status: 'completed', error: '', current_index: this.insp.waypoints.length, currentWaypointIndex: this.insp.waypoints.length, progress: 100, total: this.insp.waypoints.length, reason: '' }),
          }, { force: true })
          return true
        }
        this.insp.segStart = { x: s.x, y: s.y }
        const dist = Math.hypot(target.x - s.x, target.y - s.y)
        this.insp.segDuration = Math.max(1.5, Math.min(4, dist / 1.2))
      }
      return true
    }
    if (this.insp.status === 'paused') {
      s.vx = 0
      s.w = 0
      return true
    }
    return false
  }

  remainingSeconds() {
    if (this.status === 'completed' || this.status === 'idle' || this.status === 'error' || this.status === 'stopped') return 0
    let sec = Math.max(0, this.stepDuration - this.stepElapsed)
    for (let i = this.stepIndex + 1; i < this.nodes.length; i++) {
      const t = this.nodes[i].type
      sec += t === 'wait' ? clamp(toNum(this.nodes[i].params?.duration, 3), 2, 5) : t === 'park' || t === 'photo' || t === 'robot' ? 2 : 3
    }
    return Math.max(0, Math.ceil(sec))
  }

  publishTaskStatus(force = false) {
    const total = this.nodes.length
    let progress = 0
    if (total > 0) {
      if (this.status === 'completed') progress = 100
      else if (this.status !== 'idle') {
        const inner = clamp(this.stepElapsed / Math.max(0.1, this.stepDuration), 0, 1)
        progress = Math.round(((this.stepIndex + inner) / total) * 1000) / 10
      }
    }
    const payload = {
      status: this.status,
      current_step: this.status === 'idle' ? 0 : this.status === 'completed' ? total : this.stepIndex + 1,
      total,
      progress,
      current_step_name: this.currentStepName || '待命',
      remaining_sec: this.remainingSeconds(),
      reason: this.reason || '',
      note: this.note || '',
      timestamp: Date.now(),
    }
    this.note = ''
    this.rosHub.publish('/task_chain/status', { data: JSON.stringify(payload) }, { force })
  }

  getStatusSnapshot() {
    const total = this.nodes.length
    const inner = clamp(this.stepElapsed / Math.max(0.1, this.stepDuration), 0, 1)
    return {
      status: this.status,
      current_step: this.status === 'idle' ? 0 : this.status === 'completed' ? total : this.stepIndex + 1,
      total,
      progress: this.status === 'completed' ? 100 : total ? Math.round(((this.stepIndex + inner) / total) * 1000) / 10 : 0,
      current_step_name: this.currentStepName,
      remaining_sec: this.remainingSeconds(),
      reason: this.reason,
    }
  }

  failTask() {
    this.scenario.taskFail = false
    this.status = 'error'
    this.reason = '检测到障碍物，任务终止'
    this.note = ''
    this.stopVelocity()
    this.hooks.addLog?.({
      username: 'system',
      role: 'system',
      commandType: 'task_error',
      params: { currentStep: this.stepIndex + 1 },
      result: 'fail',
      message: `任务执行失败：${this.reason}`,
    })
    this.publishTaskStatus(true)
  }

  triggerTaskFailure() {
    if (this.status === 'running' || this.status === 'paused') {
      this.failTask()
      return
    }
    // 当前无运行任务时自动下发内置模板并在 500ms 后失败，确保直接注入也能验证失败弹窗
    this.startTask([
      { type: 'nav', params: { x: 1, y: 1 } },
      { type: 'avoid', params: { x: 4, y: 3 } },
      { type: 'nav', params: { x: 5, y: 2 } },
      { type: 'park', params: {} },
      { type: 'photo', params: { camera: 'front' } },
    ], { username: 'scenario', role: 'system' })
    this.setTimeoutTracked(() => this.failTask(), 500)
  }

  handleCommandMessage(msg) {
    let payload = msg?.data !== undefined ? msg.data : msg
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload)
      } catch {
        payload = { cmd: payload }
      }
    }
    if (Array.isArray(payload)) return this.startTask(payload)
    if (payload && Array.isArray(payload.steps)) return this.startTask(payload.steps)
    if (payload && typeof payload.cmd === 'string') {
      if (payload.cmd === 'start' && Array.isArray(payload.nodes)) return this.startTask(payload.nodes)
      if (payload.cmd === 'start') return this.control('resume')
      return this.control(payload.cmd)
    }
    return { accepted: false }
  }

  handleWaypointPath(msg) {
    const poses = Array.isArray(msg?.poses) ? msg.poses : []
    this.inspWaypoints = poses
      .map((p) => ({ x: Number(p?.position?.x), y: Number(p?.position?.y) }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    this.insp.waypoints = [...this.inspWaypoints]
    if (this.insp.status === 'idle') {
      this.rosHub.publish('/inspection_status', {
        data: JSON.stringify({ status: 'idle', error: '', current_index: 0, currentWaypointIndex: 0, progress: 0, total: this.inspWaypoints.length, reason: '' }),
      }, { force: true })
    }
  }

  handleInspectionCmd(msg) {
    let payload = msg?.data !== undefined ? msg.data : msg
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload)
      } catch {
        payload = { cmd: payload }
      }
    }
    payload = payload || {}
    const cmd = payload.cmd || payload.action || payload
    const publish = () => this.publishInspectionStatus()

    if (cmd === 'start') {
      const s = this.physics.state
      const rawWps = Array.isArray(payload.waypoints) && payload.waypoints.length ? payload.waypoints : this.inspWaypoints.length ? this.inspWaypoints : [
        { x: s.x + 2, y: s.y },
        { x: s.x + 2, y: s.y + 2 },
        { x: s.x - 1, y: s.y + 2 },
      ]
      const wps = rawWps
        .map((wp) => ({ x: Number(wp.x ?? wp.position?.x), y: Number(wp.y ?? wp.position?.y) }))
        .filter((wp) => Number.isFinite(wp.x) && Number.isFinite(wp.y))

      const unreachable = payload.unreachable || payload.goalId === 'unknown' || wps.length === 0 ||
        wps.some((wp) => Math.abs(wp.x) > 39 || Math.abs(wp.y) > 29)
      if (unreachable) {
        this.insp.status = 'error: unreachable'
        this.insp.error = 'unreachable'
        this.insp.reason = '目标点不可达或未在园区地图范围内'
        this.insp.progress = 0
        this.stopVelocity()
        this.rosHub.publish('/inspection_status', {
          data: JSON.stringify({ status: 'error: unreachable', error: 'unreachable', current_index: 0, currentWaypointIndex: 0, progress: 0, total: wps.length, reason: this.insp.reason }),
        }, { force: true })
        return { accepted: false, error: 'unreachable' }
      }

      this.insp = {
        status: 'running',
        waypoints: wps,
        idx: 0,
        segStart: { x: s.x, y: s.y },
        segElapsed: 0,
        segDuration: 2.5,
        progress: 0,
        error: '',
        reason: '',
      }
      s.mode = 'AUTO'
      this.physics.setPlanPoints(wps)
      publish()
      return { accepted: true }
    }
    if (cmd === 'pause') {
      if (this.insp.status === 'running') this.insp.status = 'paused'
      this.physics.state.vx = 0
      this.physics.state.w = 0
      publish()
      return { accepted: true }
    }
    if (cmd === 'resume') {
      if (this.insp.status === 'paused' && !this.physics.state.estopActive) this.insp.status = 'running'
      publish()
      return { accepted: true }
    }
    if (cmd === 'stop') {
      this.insp.status = 'idle'
      this.insp.error = ''
      this.insp.reason = ''
      this.insp.progress = 0
      this.insp.idx = 0
      this.stopVelocity()
      this.physics.setPlanPoints([])
      publish()
      return { accepted: true }
    }
    return { accepted: false }
  }

  publishInspectionStatus() {
    const total = this.insp.waypoints.length || this.inspWaypoints.length
    const payload = {
      status: this.insp.status,
      error: this.insp.error || '',
      current_index: this.insp.status === 'idle' ? this.insp.idx : Math.min(this.insp.idx, Math.max(0, total - 1)),
      currentWaypointIndex: this.insp.idx,
      progress: this.insp.progress || 0,
      total,
      reason: this.insp.reason || '',
    }
    this.rosHub.publish('/inspection_status', { data: JSON.stringify(payload) })
  }
}
