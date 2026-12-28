// 真实遥测状态聚合器：仅由真实收到的 ROS 消息更新，不生成任何随机或内置假遥测
import { resolveFusedPose, yawFromQuat } from './geoPose.js'

function yawFromQuaternion(q) {
  if (!q) return 0
  const siny = 2 * ((q.w ?? 1) * (q.z ?? 0) + (q.x ?? 0) * (q.y ?? 0))
  const cosy = 1 - 2 * ((q.y ?? 0) * (q.y ?? 0) + (q.z ?? 0) * (q.z ?? 0))
  return Math.atan2(siny, cosy)
}

export function createStateStore() {
  const s = {
    odom: null,          // { x, y, theta, vx, vy, wz, at }
    amcl: null,          // { x, y, theta, at }
    gps: null,           // { lat, lng, alt, at }
    battery: null,       // { pct, voltage, at }
    mode: null,          // string
    env: { temperature: null, humidity: null, pressure: null, at: 0 },
    ranges: { radar: null, ultrasonic: null, at: 0 },
    imu: null,           // { ax, ay, az, wx, wy, wz, at }
    scan: null,          // { ranges, angle_min, angle_increment, range_min, range_max, at }
    mapGrid: null,       // { width, height, resolution, originX, originY, data:number[], at }
    telemetry: null,     // JSON object from /vehicle/telemetry
    localizationLost: false,
    obstacleDistance: null,
    lastMsgAt: 0,
    heartbeatAt: 0, // 仅由车端心跳话题 /vehicle/telemetry 刷新的后端本地接收时间
    bridgeConnected: false,
  }

  const touch = (now) => { s.lastMsgAt = now }

  function applyMessage(topic, msg, now = Date.now()) {
    if (!msg || typeof msg !== 'object') return
    touch(now)
    if (topic === '/odom' && msg.pose?.pose) {
      const pos = msg.pose.pose.position || {}
      const tw = msg.twist?.twist || {}
      s.odom = {
        x: Number(pos.x) || 0,
        y: Number(pos.y) || 0,
        theta: yawFromQuaternion(msg.pose.pose.orientation),
        vx: Number(tw.linear?.x) || 0,
        vy: Number(tw.linear?.y) || 0,
        wz: Number(tw.angular?.z) || 0,
        at: now,
      }
    } else if (topic === '/amcl_pose' && msg.pose?.pose) {
      const pos = msg.pose.pose.position || {}
      s.amcl = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, theta: yawFromQuaternion(msg.pose.pose.orientation), at: now }
    } else if (topic === '/robot_pose' && msg.pose) {
      const pos = msg.pose.position || {}
      s.amcl = { x: Number(pos.x) || 0, y: Number(pos.y) || 0, theta: yawFromQuaternion(msg.pose.orientation), at: now }
    } else if (topic === '/gps/fix') {
      if (typeof msg.latitude === 'number' && typeof msg.longitude === 'number') {
        s.gps = { lat: msg.latitude, lng: msg.longitude, alt: Number(msg.altitude) || 0, at: now }
      }
    } else if (topic === '/battery_state') {
      const pct = Number(msg.percentage)
      const voltage = Number(msg.voltage)
      s.battery = {
        pct: Number.isFinite(pct) ? Math.round((pct <= 1 ? pct * 100 : pct) * 10) / 10 : null,
        voltage: Number.isFinite(voltage) ? voltage : null,
        at: now,
      }
    } else if (topic === '/robot_mode') {
      if (typeof msg.data === 'string' && msg.data) s.mode = msg.data
    } else if (topic === '/env/temperature') {
      const v = Number(msg.temperature)
      s.env.temperature = msg.temperature === null ? null : (Number.isFinite(v) ? v : null)
      s.env.at = now
    } else if (topic === '/env/humidity') {
      const v = Number(msg.data)
      if (Number.isFinite(v)) { s.env.humidity = v; s.env.at = now }
    } else if (topic === '/env/pressure') {
      const v = Number(msg.data)
      if (Number.isFinite(v)) { s.env.pressure = v; s.env.at = now }
    } else if (topic === '/radar/range') {
      const v = Number(msg.range)
      if (Number.isFinite(v)) { s.ranges.radar = v; s.ranges.at = now }
    } else if (topic === '/ultrasonic/range') {
      const v = Number(msg.range)
      if (Number.isFinite(v)) { s.ranges.ultrasonic = v; s.ranges.at = now }
    } else if (topic === '/imu/data') {
      s.imu = {
        ax: Number(msg.linear_acceleration?.x) || 0,
        ay: Number(msg.linear_acceleration?.y) || 0,
        az: Number(msg.linear_acceleration?.z) || 0,
        wx: Number(msg.angular_velocity?.x) || 0,
        wy: Number(msg.angular_velocity?.y) || 0,
        wz: Number(msg.angular_velocity?.z) || 0,
        yaw: yawFromQuat(msg.orientation),
        at: now,
      }
    } else if (topic === '/scan') {
      if (Array.isArray(msg.ranges)) {
        s.scan = {
          ranges: msg.ranges.map((v) => Number(v)),
          angle_min: Number(msg.angle_min) || 0,
          angle_increment: Number(msg.angle_increment) || 0,
          range_min: Number(msg.range_min) || 0.1,
          range_max: Number(msg.range_max) || 12,
          at: now,
        }
      }
    } else if (topic === '/map' || topic === '/map_bridge') {
      const w = Number(msg.info?.width) || 0
      const h = Number(msg.info?.height) || 0
      if (w > 0 && h > 0 && msg.data != null) {
        let data
        if (Array.isArray(msg.data)) data = msg.data.map(Number)
        else if (typeof msg.data === 'string') {
          const buf = Buffer.from(msg.data, 'base64')
          data = Array.from(buf, (b) => (b > 127 ? b - 256 : b))
        } else return
        s.mapGrid = {
          width: w, height: h,
          resolution: Number(msg.info.resolution) || 0.05,
          originX: Number(msg.info.origin?.position?.x) || 0,
          originY: Number(msg.info.origin?.position?.y) || 0,
          data,
          at: now,
        }
      }
    } else if (topic === '/vehicle/telemetry' && typeof msg.data === 'string') {
      try {
        const j = JSON.parse(msg.data)
        if (j && typeof j === 'object') {
          s.telemetry = j
          s.heartbeatAt = now
          if (typeof j.localizationLost === 'boolean') s.localizationLost = j.localizationLost
          if (typeof j.obstacleDistance === 'number' && Number.isFinite(j.obstacleDistance)) s.obstacleDistance = j.obstacleDistance
        }
      } catch { /* ignore malformed json */ }
    }
  }

  function currentPose() {
    // 优先使用新鲜 GNSS + IMU 航向解算场地世界位姿（消除球轮打滑导致的轮式里程计累计漂移），
    // GNSS 不可用时回退 /odom，保证车端 drive_toward、控制回显与规划坐标同源。
    const fused = resolveFusedPose({
      gps: s.gps, imuYaw: s.imu?.yaw, imuAt: s.imu?.at, odom: s.odom, nowMs: Date.now(),
    })
    if (fused) {
      if (fused.source === 'gnss_imu' && s.odom) {
        return { ...fused, vx: s.odom.vx, vy: s.odom.vy, wz: s.odom.wz, at: s.gps.at }
      }
      return fused
    }
    if (s.amcl) return s.amcl
    return { x: 0, y: 0, theta: 0 }
  }

  function speedKmh() {
    if (s.telemetry && typeof s.telemetry.speedKmh === 'number' && Number.isFinite(s.telemetry.speedKmh)) return Math.abs(s.telemetry.speedKmh)
    if (s.odom) return Math.hypot(s.odom.vx, s.odom.vy) * 3.6
    return 0
  }

  function batteryPct() {
    if (s.battery && typeof s.battery.pct === 'number') return s.battery.pct
    if (s.telemetry && typeof s.telemetry.battery === 'number') return s.telemetry.battery
    return null
  }

  /** 前方 ±0.35 rad 扇区真实激光最小测距（优先），回退真实遥测距离。 */
  function obstacleDistance() {
    if (s.scan && Array.isArray(s.scan.ranges) && s.scan.ranges.length) {
      let min = Infinity
      const n = s.scan.ranges.length
      for (let i = 0; i < n; i++) {
        const a = s.scan.angle_min + i * s.scan.angle_increment
        if (Math.abs(a) > 0.35 && Math.abs(Math.abs(a) - 2 * Math.PI) > 0.35) continue
        const r = Number(s.scan.ranges[i])
        if (Number.isFinite(r) && r >= s.scan.range_min && r <= s.scan.range_max && r < min) min = r
      }
      if (Number.isFinite(min)) return Math.round(min * 1000) / 1000
    }
    return s.obstacleDistance
  }

  function isOnline(now = Date.now(), staleMs = 3000) {
    return !!s.bridgeConnected && s.lastMsgAt > 0 && now - s.lastMsgAt <= staleMs
  }

  return { state: s, applyMessage, currentPose, speedKmh, batteryPct, obstacleDistance, isOnline }
}
