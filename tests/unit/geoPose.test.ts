import { describe, expect, it } from 'vitest'
import { gpsToWorldBase, resolveFusedPose, yawFromQuat } from '../../server/geoPose.js'

describe('GNSS+IMU 场地世界位姿融合纯函数', () => {
  it('用实测 GPS 与 IMU 四元数经杆臂补偿还原 Gazebo 世界真值（误差 <5mm）', () => {
    // 现场实测：IMU 四元数 (0,0,-0.188781131, 0.982019187)，GPS (31.230393409030356, 121.47369794925643)
    // 同一时刻 Gazebo dynamic_pose 世界真值为 (-0.148946, -0.749304)，yaw=-0.379842
    const yaw = yawFromQuat({ x: 5.57e-8, y: 2.87e-7, z: -0.18878113147492356, w: 0.9820191873883941 })
    expect(yaw).toBeCloseTo(-0.379842, 4)
    const p = gpsToWorldBase(31.230393409030356, 121.47369794925643, yaw)
    expect(Math.hypot(p.x - -0.148946, p.y - -0.749304)).toBeLessThan(0.005)
  })

  it('新鲜 GNSS+IMU 优先输出世界融合位姿，过期时回退轮式里程计', () => {
    const odom = { x: -1.48, y: 1.04, theta: 1.46, vx: 0.2, at: 9900 }
    const gps = { lat: 31.2304, lng: 121.4737, at: 9800 }
    const fused = resolveFusedPose({ gps, imuYaw: 0.5, imuAt: 9900, odom, nowMs: 10000 })
    expect(fused.source).toBe('gnss_imu')
    expect(fused.x).toBeCloseTo(0.05 * Math.cos(0.5), 6)
    expect(fused.theta).toBe(0.5)

    const stale = resolveFusedPose({ gps: { ...gps, at: 7000 }, imuYaw: 0.5, imuAt: 9900, odom, nowMs: 10000 })
    expect(stale.source).toBe('odom')
    expect(stale.x).toBe(-1.48)
  })
})
