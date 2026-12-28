// 场地世界坐标融合纯函数：经纬度原点与 vm-gazebo/worlds/ugv_world.sdf spherical_coordinates 一致，
// 米/度换算与 plannerCore.geoToMeters 保持互逆；杆臂来自 ugv_world.sdf:242 gps_joint 相对 base_link 的 x=-0.05m 偏移。
export const ORIGIN_LAT = 31.2304
export const ORIGIN_LNG = 121.4737
export const M_PER_DEG_LAT = 111320
export const GPS_LEVER_ARM_X = -0.05

export function yawFromQuat(q) {
  if (!q) return 0
  const siny = 2 * ((q.w ?? 1) * (q.z || 0) + (q.x || 0) * (q.y || 0))
  const cosy = 1 - 2 * ((q.y || 0) ** 2 + (q.z || 0) ** 2)
  return Math.atan2(siny, cosy)
}

export function geoToWorldMeters(lat, lng) {
  const cosLat = Math.cos((ORIGIN_LAT * Math.PI) / 180)
  return {
    x: (Number(lng) - ORIGIN_LNG) * M_PER_DEG_LAT * cosLat,
    y: (Number(lat) - ORIGIN_LAT) * M_PER_DEG_LAT,
  }
}

/** GNSS 天线位置换算到 base_link 中心的场地世界系平面坐标（补偿 gps_joint 杆臂）。 */
export function gpsToWorldBase(lat, lng, yaw) {
  const g = geoToWorldMeters(lat, lng)
  const lx = GPS_LEVER_ARM_X
  return {
    x: g.x - lx * Math.cos(yaw),
    y: g.y - lx * Math.sin(yaw),
  }
}

/** 新鲜 GNSS + IMU 航向可用时输出场地世界位姿，否则回退轮式里程计 odom（纯函数不写状态）。 */
export function resolveFusedPose({ gps, imuYaw, imuAt, odom, nowMs, staleMs = 1500 }) {
  const fresh = (at, limit) => Number.isFinite(at) && nowMs - at <= limit && nowMs - at >= -2000
  const gpsOk = gps && Number.isFinite(Number(gps.lat)) && Number.isFinite(Number(gps.lng)) && fresh(Number(gps.at), staleMs)
  const imuOk = Number.isFinite(imuYaw) && (imuAt === undefined || fresh(Number(imuAt), 3000))
  if (gpsOk && imuOk) {
    const p = gpsToWorldBase(Number(gps.lat), Number(gps.lng), Number(imuYaw))
    return { x: p.x, y: p.y, theta: Number(imuYaw), source: 'gnss_imu' }
  }
  if (odom) return { ...odom, source: 'odom' }
  return null
}
