import os from 'node:os'
import { ORIGIN_LAT, ORIGIN_LNG, metersToGeo } from './planner.js'

export const MAP_CONFIG = { width: 100, height: 100, resolution: 0.2, originX: -10, originY: -10 }

export const STATIC_BOXES = [
  { cx: -6, cy: 5, hx: 1.4, hy: 1.4 },
  { cx: 6, cy: -5, hx: 1.4, hy: 1.4 },
  { cx: -6, cy: -6, hx: 1.3, hy: 1.3 },
  { cx: 0, cy: 7, hx: 1.2, hy: 1.2 },
]

function normalizeAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

function nowStamp() {
  const ms = Date.now()
  return { sec: Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 }
}

function header(frameId = 'map') {
  return { stamp: nowStamp(), frame_id: frameId }
}

// 射线与轴对齐矩形求交（slab 法），返回最近正向距离或 Infinity
function rayRect(ox, oy, dx, dy, minX, minY, maxX, maxY) {
  let tmin = -Infinity
  let tmax = Infinity
  if (Math.abs(dx) < 1e-9) {
    if (ox < minX || ox > maxX) return Infinity
  } else {
    const t1 = (minX - ox) / dx
    const t2 = (maxX - ox) / dx
    tmin = Math.max(tmin, Math.min(t1, t2))
    tmax = Math.min(tmax, Math.max(t1, t2))
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < minY || oy > maxY) return Infinity
  } else {
    const t1 = (minY - oy) / dy
    const t2 = (maxY - oy) / dy
    tmin = Math.max(tmin, Math.min(t1, t2))
    tmax = Math.min(tmax, Math.max(t1, t2))
  }
  if (tmax < Math.max(0, tmin)) return Infinity
  return tmin >= 0 ? tmin : tmax
}

function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx
  const fy = oy - cy
  const b = 2 * (fx * dx + fy * dy)
  const c = fx * fx + fy * fy - r * r
  const disc = b * b - 4 * c
  if (disc < 0) return Infinity
  const t = (-b - Math.sqrt(disc)) / 2
  return t >= 0 ? t : Infinity
}

export class PhysicsEngine {
  constructor(rosHub, scenario) {
    this.rosHub = rosHub
    this.scenario = scenario
    this.state = {
      x: 2,
      y: 3,
      theta: 0,
      vx: 0,
      w: 0,
      targetVx: 0,
      targetW: 0,
      batteryPct: 86,
      voltage: 24.3,
      mode: 'SIM',
      estopActive: false,
      localizationLost: false,
      speedLimitKmh: 5,
    }
    this.originLat = Number(process.env.ORIGIN_LAT || ORIGIN_LAT)
    this.originLng = Number(process.env.ORIGIN_LNG || ORIGIN_LNG)
    this.elapsed = 0
    this.tickCount = 0
    this.externalStep = null // (dt) => boolean，任务/巡检接管位置推进时返回 true
    this.planPoints = []
    this.dynamicObstacle = { x: 8, y: 8 }
    this.obstacleDistance = 6
    this.normalTemperature = 24
    this.currentTemperature = 24
    this.lastAnomalyAt = 0
    this.lastAnomalyValue = 78.5
    this.cpuLoad = 12
    this.lastCpuSample = null
    this.mapExtra = null
    this.slamPaused = false
    this.mapWidth = MAP_CONFIG.width
    this.mapHeight = MAP_CONFIG.height
    this.mapResolution = MAP_CONFIG.resolution
    this.mapOriginX = MAP_CONFIG.originX
    this.mapOriginY = MAP_CONFIG.originY
    this.rebuildMapGrid()

    // 预生成静态箱体表面点（世界坐标），点云帧只需追加动态障碍点，避免每帧重复分配
    this.staticCloudPoints = []
    for (const b of STATIC_BOXES) {
      for (let side = 0; side < 4; side++) {
        for (let k = 0; k < 60; k++) {
          const t = (k / 60) * 2 - 1
          const jitter = Math.sin(k * 12.9898 + side * 78.233) * 0.06
          const px = side === 0 ? b.cx + t * b.hx : side === 1 ? b.cx + t * b.hx : side === 2 ? b.cx - b.hx + jitter : b.cx + b.hx + jitter
          const py = side === 0 ? b.cy - b.hy + jitter : side === 1 ? b.cy + b.hy + jitter : b.cy + t * b.hy
          const pz = 0.15 + ((k * 37) % 100) / 70
          this.staticCloudPoints.push([px, py, pz])
        }
      }
    }
    // 围墙与园区设施散射点，补充到约 1200 点规模
    for (let i = 0; i < 380; i++) {
      const a = (i / 380) * Math.PI * 2
      const r = 8.2 + Math.sin(i * 3.1) * 1.1
      this.staticCloudPoints.push([Math.cos(a) * r, Math.sin(a) * r, 0.1 + (i % 7) * 0.15])
    }
    this.rayDirs = Array.from({ length: 360 }, (_, i) => {
      const a = -Math.PI + (i * 2 * Math.PI) / 360
      return [Math.cos(a), Math.sin(a)]
    })

    this.physicsTimer = null
    this.sensorTimer = null
  }

  rebuildMapGrid() {
    const w = this.mapWidth
    const h = this.mapHeight
    const res = this.mapResolution
    const ox = this.mapOriginX
    const oy = this.mapOriginY
    const cells = new Uint8Array(w * h)
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const wx = ox + (c + 0.5) * res
        const wy = oy + (r + 0.5) * res
        const border = r === 0 || c === 0 || r === h - 1 || c === w - 1
        const inBox = STATIC_BOXES.some((b) => Math.abs(wx - b.cx) <= b.hx && Math.abs(wy - b.cy) <= b.hy)
        cells[r * w + c] = border || inBox ? 100 : 0
      }
    }
    this.mapBase64 = Buffer.from(cells).toString('base64')
  }

  applyEditedMap(body) {
    if (body && Number(body.width) > 0 && Number(body.height) > 0 && Array.isArray(body.data) && body.data.length === Number(body.width) * Number(body.height)) {
      this.mapWidth = Number(body.width)
      this.mapHeight = Number(body.height)
      this.mapResolution = Number(body.resolution) || 0.2
      this.mapOriginX = Number(body.origin?.x ?? body.originX ?? -10)
      this.mapOriginY = Number(body.origin?.y ?? body.originY ?? -10)
      const bytes = Uint8Array.from(body.data, (v) => Number(v) & 0xff)
      this.mapBase64 = Buffer.from(bytes).toString('base64')
      return true
    }
    return false
  }

  start() {
    if (this.physicsTimer) return
    let last = Date.now()
    this.physicsTimer = setInterval(() => {
      const now = Date.now()
      const dt = Math.min(0.2, Math.max(0.001, (now - last) / 1000))
      last = now
      this.step(dt)
    }, 50)
    this.sensorTimer = setInterval(() => this.publishSensors(), 100)
  }

  stop() {
    if (this.physicsTimer) clearInterval(this.physicsTimer)
    if (this.sensorTimer) clearInterval(this.sensorTimer)
    this.physicsTimer = null
    this.sensorTimer = null
  }

  get speedKmh() {
    if (this.scenario.overspeed) return 14 // 场景模拟传感器上报超速异常；手动物理限速仍保持 speedLimitKmh
    return Math.abs(this.state.vx) * 3.6
  }

  get headingDeg() {
    return ((90 - (this.state.theta * 180) / Math.PI) % 360 + 360) % 360
  }

  get position() {
    return { x: this.state.x, y: this.state.y }
  }

  setPlanPoints(points) {
    this.planPoints = Array.isArray(points) ? points.map((p) => ({ x: p.x, y: p.y })) : []
  }

  setVelocityTarget(linear, angular) {
    const maxVel = this.state.speedLimitKmh / 3.6
    if (this.state.estopActive) return
    if (linear !== 0 || angular !== 0) this.state.mode = 'MANUAL'
    this.state.targetVx = Math.max(-maxVel, Math.min(maxVel, Number(linear) || 0))
    this.state.targetW = Math.max(-3, Math.min(3, Number(angular) || 0))
  }

  setEstop(active) {
    this.state.estopActive = !!active
    this.state.targetVx = 0
    this.state.targetW = 0
    if (active) {
      this.state.vx = 0
      this.state.w = 0
    }
  }

  applyScenario(name) {
    if (name === 'low_battery') this.state.batteryPct = 15
    if (name === 'loc_lost') this.state.localizationLost = true
    if (name === 'sensor_anomaly') {
      this.lastAnomalyAt = Date.now()
      this.lastAnomalyValue = 78.5
    }
    if (name === 'normal') {
      this.state.batteryPct = 86
      this.state.localizationLost = false
      this.lastAnomalyAt = 0
      this.currentTemperature = this.normalTemperature
    }
    if (name === 'obstacle_near' || name === 'normal') this.computeObstacleDistance()
  }

  updateDynamicObstacle() {
    const s = this.state
    if (this.scenario.obstacleNear) {
      this.dynamicObstacle = { x: s.x + 0.35 * Math.cos(s.theta), y: s.y + 0.35 * Math.sin(s.theta) }
    } else {
      const a = this.elapsed * 0.06
      this.dynamicObstacle = { x: 7.5 * Math.cos(a), y: 7.5 * Math.sin(a) }
    }
  }

  computeObstacleDistance() {
    const s = this.state
    this.updateDynamicObstacle()
    // 真实最近障碍距离：静态箱体 + 动态移动障碍 + 地图围墙
    let minDist = 9.8 - Math.max(Math.abs(s.x), Math.abs(s.y))
    for (const b of STATIC_BOXES) {
      const dx = Math.max(Math.abs(s.x - b.cx) - b.hx, 0)
      const dy = Math.max(Math.abs(s.y - b.cy) - b.hy, 0)
      minDist = Math.min(minDist, Math.hypot(dx, dy))
    }
    const dynDist = Math.hypot(s.x - this.dynamicObstacle.x, s.y - this.dynamicObstacle.y) - 0.25
    minDist = Math.min(minDist, Math.max(0.05, dynDist))
    this.obstacleDistance = Math.round(Math.max(0.05, minDist) * 100) / 100
  }

  step(dt) {
    this.elapsed += dt
    const s = this.state
    if (s.estopActive) {
      s.vx = 0
      s.w = 0
    } else {
      const handled = this.externalStep ? this.externalStep(dt) : false
      if (!handled) {
        const maxVel = s.mode === 'MANUAL' ? s.speedLimitKmh / 3.6 : Math.max(s.speedLimitKmh / 3.6, 1.5)
        const tvx = Math.max(-maxVel, Math.min(maxVel, s.targetVx))
        const alpha = 1 - Math.exp(-dt / 0.2)
        s.vx += (tvx - s.vx) * alpha
        s.w += (s.targetW - s.w) * alpha
        if (Math.abs(s.vx) < 0.0005 && tvx === 0) s.vx = 0
        if (Math.abs(s.w) < 0.0005 && s.targetW === 0) s.w = 0
        let nx = s.x + s.vx * Math.cos(s.theta) * dt
        let ny = s.y + s.vx * Math.sin(s.theta) * dt
        if (Math.abs(nx) > 40) {
          nx = Math.sign(nx) * 40
          s.vx *= 0.5
          s.targetVx = 0
        }
        if (Math.abs(ny) > 30) {
          ny = Math.sign(ny) * 30
          s.vx *= 0.5
          s.targetVx = 0
        }
        s.x = nx
        s.y = ny
        s.theta = normalizeAngle(s.theta + s.w * dt)
      }
    }

    this.computeObstacleDistance()

    if (this.scenario.lowBattery) {
      s.batteryPct = 15
    } else {
      const target = 85.8 + 0.25 * Math.sin(this.elapsed / 30)
      s.batteryPct += (target - s.batteryPct) * 0.02
    }
    s.voltage = Math.round((21.6 + (s.batteryPct / 100) * 3.6) * 100) / 100
  }

  computeCpuLoad() {
    const cpus = os.cpus()
    let idle = 0
    let total = 0
    for (const c of cpus) {
      idle += c.times.idle
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq
    }
    const prev = this.lastCpuSample
    this.lastCpuSample = { idle, total }
    if (!prev || total <= prev.total) return this.cpuLoad
    const pct = (1 - (idle - prev.idle) / (total - prev.total)) * 100
    return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10
  }

  buildPathMsg(points) {
    const stamp = nowStamp()
    const poses = points.map((p, i) => {
      const next = points[Math.min(points.length - 1, i + 1)]
      const yaw = i < points.length - 1 ? Math.atan2(next.y - p.y, next.x - p.x) : this.state.theta
      return {
        header: { stamp, frame_id: 'map' },
        pose: {
          position: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: 0 },
          orientation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) },
        },
      }
    })
    return { header: { stamp, frame_id: 'map' }, poses }
  }

  buildPointCloud2() {
    const dynPts = []
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2
      dynPts.push([this.dynamicObstacle.x + 0.28 * Math.cos(a), this.dynamicObstacle.y + 0.28 * Math.sin(a), 0.1 + (i % 8) * 0.08])
    }
    const all = [...this.staticCloudPoints, ...dynPts]
    const n = all.length
    const buf = Buffer.allocUnsafe(n * 12)
    for (let i = 0; i < n; i++) {
      buf.writeFloatLE(all[i][0], i * 12)
      buf.writeFloatLE(all[i][1], i * 12 + 4)
      buf.writeFloatLE(all[i][2], i * 12 + 8)
    }
    return {
      header: header('map'),
      height: 1,
      width: n,
      fields: [
        { name: 'x', offset: 0, datatype: 7, count: 1 },
        { name: 'y', offset: 4, datatype: 7, count: 1 },
        { name: 'z', offset: 8, datatype: 7, count: 1 },
      ],
      is_bigendian: false,
      point_step: 12,
      row_step: n * 12,
      data: Array.from(buf),
      is_dense: true,
    }
  }

  buildLaserScan() {
    const s = this.state
    const ranges = new Array(360)
    const minX = this.mapOriginX
    const minY = this.mapOriginY
    const maxX = minX + this.mapWidth * this.mapResolution
    const maxY = minY + this.mapHeight * this.mapResolution
    for (let i = 0; i < 360; i++) {
      const [dirX, dirY] = this.rayDirs[i]
      // 雷达局部角换算到世界方向
      const wx = dirX * Math.cos(s.theta) - dirY * Math.sin(s.theta)
      const wy = dirX * Math.sin(s.theta) + dirY * Math.cos(s.theta)
      let best = rayRect(s.x, s.y, wx, wy, minX, minY, maxX, maxY)
      for (const b of STATIC_BOXES) {
        best = Math.min(best, rayRect(s.x, s.y, wx, wy, b.cx - b.hx, b.cy - b.hy, b.cx + b.hx, b.cy + b.hy))
      }
      best = Math.min(best, rayCircle(s.x, s.y, wx, wy, this.dynamicObstacle.x, this.dynamicObstacle.y, 0.28))
      ranges[i] = Number(Math.min(20, Math.max(0.05, best)).toFixed(3))
    }
    return {
      header: header('base_scan'),
      angle_min: -3.14,
      angle_max: 3.14,
      angle_increment: (2 * Math.PI) / 360,
      time_increment: 0,
      scan_time: 0.1,
      range_min: 0.05,
      range_max: 20,
      ranges,
      intensities: new Array(360).fill(50),
    }
  }

  pushMapNow() {
    this.rosHub.publish('/map', {
      header: header('map'),
      info: {
        map_load_time: nowStamp(),
        resolution: this.mapResolution,
        width: this.mapWidth,
        height: this.mapHeight,
        origin: {
          position: { x: this.mapOriginX, y: this.mapOriginY, z: 0 },
          orientation: { x: 0, y: 0, z: 0, w: 1 },
        },
      },
      data: this.mapBase64,
    })
  }

  publishSensors() {
    const s = this.state
    const ros = this.rosHub
    this.tickCount++
    const orient = { x: 0, y: 0, z: Math.sin(s.theta / 2), w: Math.cos(s.theta / 2) }

    ros.publish('/robot_pose', { header: header('map'), pose: { position: { x: s.x, y: s.y, z: 0 }, orientation: orient } })
    ros.publish('/odom', {
      header: header('odom'),
      child_frame_id: 'base_link',
      pose: { pose: { position: { x: s.x, y: s.y, z: 0 }, orientation: orient }, covariance: new Array(36).fill(0) },
      twist: { twist: { linear: { x: s.vx, y: 0, z: 0 }, angular: { x: 0, y: 0, z: s.w } }, covariance: new Array(36).fill(0) },
    })
    ros.publish('/battery_state', {
      header: header('battery'),
      percentage: Number((s.batteryPct / 100).toFixed(4)), // 主体 robot.ts 用 percentage * 100，故发 0~1
      voltage: s.voltage,
      current: Number((-0.8 - Math.abs(s.vx)).toFixed(2)),
      charge: 18.5,
      capacity: 20,
      power_supply_status: 2,
      power_supply_health: 1,
      power_supply_technology: 1,
      present: true,
      charging: this.state.mode === 'SIM' && s.batteryPct < 84.5,
    })
    ros.publish('/robot_mode', { data: s.mode })

    const headingDeg = Math.round(this.headingDeg * 10) / 10
    const geo = metersToGeo(s.x, s.y, this.originLat, this.originLng)
    ros.publish('/gps/fix', {
      header: header('gps'),
      status: { status: s.localizationLost ? -1 : 0, service: 1 },
      latitude: geo.lat,
      longitude: geo.lng,
      altitude: 12.5 + 0.3 * Math.sin(this.elapsed * 0.2),
      position_covariance: new Array(9).fill(0),
      position_covariance_type: 0,
    })
    ros.publish('/imu/data', {
      header: header('imu'),
      orientation: orient,
      orientation_covariance: new Array(9).fill(0),
      angular_velocity: { x: 0, y: 0, z: s.w },
      angular_velocity_covariance: new Array(9).fill(0),
      linear_acceleration: { x: 0.05 * Math.sin(this.elapsed), y: 0.02 * Math.cos(this.elapsed), z: 9.81 },
      linear_acceleration_covariance: new Array(9).fill(0),
    })

    const radarRange = Math.round(Math.min(20, this.obstacleDistance) * 100) / 100
    const usRange = Math.round(Math.max(0.05, this.obstacleDistance - 0.08) * 100) / 100
    ros.publish('/radar/range', { header: header('radar'), radiation_type: 0, field_of_view: 0.5, min_range: 0.05, max_range: 20, range: radarRange })
    ros.publish('/ultrasonic/range', { header: header('ultrasonic'), radiation_type: 0, field_of_view: 0.5, min_range: 0.02, max_range: 5, range: usRange })

    this.normalTemperature = Number((24 + 0.3 * Math.sin(this.elapsed * 0.05)).toFixed(2))
    let temperature = this.normalTemperature
    if (this.scenario.sensorAnomaly) {
      const phase = this.tickCount % 10
      if (phase === 2) {
        temperature = null // JSON null 表示 NaN 非法帧
        this.lastAnomalyAt = Date.now()
        this.lastAnomalyValue = 'null(NaN)'
      } else if (phase === 3) {
        temperature = 78.5 // 紧接的突变超量程帧
        this.lastAnomalyAt = Date.now()
        this.lastAnomalyValue = 78.5
      }
    }
    this.currentTemperature = temperature
    ros.publish('/env/temperature', { header: header('env'), temperature, variance: 0.01 })
    ros.publish('/env/humidity', { data: Number((46 + 1.5 * Math.sin(this.elapsed * 0.03)).toFixed(2)) })
    ros.publish('/env/pressure', { data: Number((1013.25 + 0.2 * Math.cos(this.elapsed * 0.02)).toFixed(2)) })

    if (this.tickCount % 5 === 0) {
      this.cpuLoad = this.computeCpuLoad()
    }
    const memLoad = Math.round((1 - os.freemem() / os.totalmem()) * 1000) / 10
    ros.publish('/vehicle/telemetry', {
      data: JSON.stringify({
        speedKmh: Number(this.speedKmh.toFixed(2)),
        heading: headingDeg,
        cpuLoad: this.cpuLoad,
        memLoad,
        gpuLoad: Number((42 + 2.5 * Math.sin(this.elapsed * 0.4)).toFixed(1)), // 模拟 GPU 负载
        battery: Number(s.batteryPct.toFixed(2)),
        obstacleDistance: this.obstacleDistance,
        localizationLost: s.localizationLost,
        estopActive: s.estopActive,
        simOffline: !!this.scenario.offline,
        x: Number(s.x.toFixed(3)),
        y: Number(s.y.toFixed(3)),
        mode: s.mode,
        timestamp: Date.now(),
      }),
    })

    if (this.tickCount % 10 === 0) {
      const stamp = nowStamp()
      ros.publish('/rosout', {
        stamp,
        header: { stamp, frame_id: '' },
        level: 20,
        name: 'ugv_sim',
        msg: s.estopActive ? '急停锁定激活中' : '模拟运行正常',
        file: 'ugv_sim.cpp',
        function: 'loop',
        line: 1,
        topics: ['/odom', '/robot_pose'],
      })
    }

    // 激光与点云仅在有订阅者时计算发送，减少空转开销
    if (ros.subscriberCount('/scan') > 0) ros.publish('/scan', this.buildLaserScan())
    if (ros.subscriberCount('/points2') > 0) ros.publish('/points2', this.buildPointCloud2())
    if (!this.slamPaused && this.tickCount % 20 === 0 && ros.subscriberCount('/map') > 0) this.pushMapNow()

    const pathPoints = this.planPoints.length >= 2 ? this.planPoints : [{ x: s.x, y: s.y }, { x: s.x + 1.5 * Math.cos(s.theta), y: s.y + 1.5 * Math.sin(s.theta) }]
    const pathMsg = this.buildPathMsg(pathPoints)
    ros.publish('/plan', pathMsg)
    ros.publish('/local_plan', pathMsg)
  }

  pushLiveHistoryFrame() {
    const s = this.state
    const geo = metersToGeo(s.x, s.y, this.originLat, this.originLng)
    const ts = Date.now()
    const traj = {
      ts,
      x: Number(s.x.toFixed(3)),
      y: Number(s.y.toFixed(3)),
      lat: geo.lat,
      lng: geo.lng,
      heading: headingDegRound(this.headingDeg),
      speedKmh: Number(this.speedKmh.toFixed(2)),
      battery: Number(s.batteryPct.toFixed(2)),
      mode: s.mode,
      source: s.mode === 'MANUAL' ? 'manual' : 'normal',
    }
    const sensor = {
      ts,
      imu: { ax: 0.03, ay: 0.01, az: 9.81, gx: 0, gy: 0, gz: Number(s.w.toFixed(3)) },
      env: {
        temperature: this.normalTemperature,
        humidity: 46,
        pressure: 1013.25,
      },
      radar: this.obstacleDistance,
      ultrasonic: Number(Math.max(0.05, this.obstacleDistance - 0.08).toFixed(2)),
      obstacleDistance: this.obstacleDistance,
    }
    return { traj, sensor }
  }
}

function headingDegRound(h) {
  return Math.round(h * 10) / 10
}
