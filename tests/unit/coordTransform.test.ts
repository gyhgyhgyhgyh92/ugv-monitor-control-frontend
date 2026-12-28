import { describe, expect, it } from 'vitest'
import { wgs84ToGcj02, gcj02ToWgs84 } from '../../src/utils/coordTransform'
import { laserScanToMapPoints } from '../../src/utils/pointCloudParser'

describe('WGS-84 ↔ GCJ-02 离线坐标转换（高德纠偏）', () => {
  it('中国境内坐标转换产生合理量级偏移（几十至几百米）', () => {
    const [glng, glat] = wgs84ToGcj02(121.4737, 31.2304)
    expect(glng).not.toBe(121.4737)
    const metersEast = (glng - 121.4737) * Math.cos((31.2304 * Math.PI) / 180) * 111320
    const metersNorth = (glat - 31.2304) * 110540
    const meters = Math.hypot(metersEast, metersNorth)
    expect(meters).toBeGreaterThan(50)
    expect(meters).toBeLessThan(800)
  })

  it('正转换后再反算回到原点误差小于 1e-6 度（亚毫米级）', () => {
    const origin: [number, number] = [121.473657, 31.230417]
    const gcj = wgs84ToGcj02(origin[0], origin[1])
    const back = gcj02ToWgs84(gcj[0], gcj[1])
    expect(Math.abs(back[0] - origin[0])).toBeLessThan(1e-6)
    expect(Math.abs(back[1] - origin[1])).toBeLessThan(1e-6)
  })

  it('中国境外坐标不偏移，非有限值原样返回不崩溃', () => {
    expect(wgs84ToGcj02(0.12, 51.5)).toEqual([0.12, 51.5])
    expect(gcj02ToWgs84(0.12, 51.5)).toEqual([0.12, 51.5])
    expect(wgs84ToGcj02(NaN, 30)).toEqual([NaN, 30])
  })
})

describe('LaserScan 极坐标转里程计平面点（只含真实距离束，不生成假点）', () => {
  it('空输入/非数组返回空点集', () => {
    expect(laserScanToMapPoints(null, { x: 0, y: 0, theta: 0 })).toEqual([])
    expect(laserScanToMapPoints({ ranges: null }, { x: 0, y: 0, theta: 0 })).toEqual([])
  })

  it('极坐标旋转平移正确并过滤 inf/NaN/超量程', () => {
    // 机器人朝 +Y 方向（theta=π/2），前向 2m 障碍点在里程计中应为 (0, 2)
    const scan = { ranges: [2.0, Infinity, NaN, 0.05, 99], angle_min: 0, angle_increment: 0.5, range_min: 0.1, range_max: 10 }
    const pts = laserScanToMapPoints(scan, { x: 0, y: 0, theta: Math.PI / 2 })
    expect(pts.length).toBe(1)
    expect(pts[0].x).toBeCloseTo(0, 6)
    expect(pts[0].y).toBeCloseTo(2, 6)
    expect(pts[0].z).toBe(0)
  })
})
