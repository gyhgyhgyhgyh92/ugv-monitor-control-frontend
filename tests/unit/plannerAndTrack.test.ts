import { describe, expect, it } from 'vitest'
import { planGeoRoute, aStarGrid, geoToMeters } from '../../mock-server/planner.js'
import {
  TRACK_COLORS,
  segmentTrackBySource,
  downsampleTrack,
  clusterObstacles,
  isFreshTimestamp,
  type TrackPoint,
} from '@/utils/track'

describe('A* 网格寻路与园区经纬度绕障规划', () => {
  it('aStarGrid 找到绕过墙缺口的通路且不踩障碍格、不穿斜角', () => {
    // 7x7 网格：第 3 列第 0..4 行为墙（1），第 5..6 行为缺口（0）
    const grid = Array.from({ length: 7 }, (_, r) =>
      Array.from({ length: 7 }, (_, c) => (c === 3 && r <= 4 ? 1 : 0)),
    )
    const path = aStarGrid(grid, { x: 0, y: 3 }, { x: 6, y: 3 })
    expect(path).not.toBeNull()
    expect(path![0]).toEqual({ x: 0, y: 3 })
    expect(path![path!.length - 1]).toEqual({ x: 6, y: 3 })

    for (const p of path!) {
      expect(grid[p.y][p.x]).toBe(0)
    }
    for (let i = 1; i < path!.length; i++) {
      const dx = Math.abs(path![i].x - path![i - 1].x)
      const dy = Math.abs(path![i].y - path![i - 1].y)
      expect(dx).toBeLessThanOrEqual(1)
      expect(dy).toBeLessThanOrEqual(1)
      expect(dx + dy).toBeGreaterThan(0)
    }
  })

  it('aStarGrid 对不可达目标或障碍起点返回 null', () => {
    const grid = [
      [0, 1, 0],
      [0, 1, 1],
      [0, 0, 0],
    ]
    // goal (2,0) 被墙 (1,0)/(1,1) 与右边界包围 → 不可达
    expect(aStarGrid(grid, { x: 0, y: 0 }, { x: 2, y: 0 })).toBeNull()
    expect(aStarGrid(grid, { x: 1, y: 0 }, { x: 0, y: 0 })).toBeNull()
  })

  it('planGeoRoute 返回正里程路径且绕开园区内置障碍区（(4,3) r=3）', () => {
    const res = planGeoRoute({
      origin: { lat: 31.2304 - 0.0002, lng: 121.4737 - 0.0003 },
      destination: { lat: 31.2304 + 0.0003, lng: 121.4737 + 0.00035 },
      waypoints: [{ lat: 31.2304 + 0.00005, lng: 121.4737 + 0.0001 }],
    })
    expect(Array.isArray(res.points)).toBe(true)
    expect(res.points.length).toBeGreaterThan(2)
    expect(res.distanceMeters).toBeGreaterThan(0)
    expect(res.estimatedSeconds).toBeGreaterThan(0)
    expect(res.waypointsCount).toBe(1)

    const minDistToObstacle = Math.min(
      ...res.points.map((p: { lat: number; lng: number }) => {
        const m = geoToMeters(p.lat, p.lng)
        return Math.hypot(m.x - 4, m.y - 3)
      }),
    )
    expect(minDistToObstacle).toBeGreaterThan(3)
  })

  it('planGeoRoute 非法经纬度抛出错误', () => {
    expect(() => planGeoRoute({ origin: { lat: NaN, lng: 121.47 }, destination: { lat: 31.23, lng: 121.47 } })).toThrow()
  })
})

describe('轨迹分段、抽稀、障碍物聚类与时间戳对齐纯函数', () => {
  const mk = (source: TrackPoint['source'], i: number): TrackPoint => ({ lng: 121 + i * 1e-5, lat: 31, source, ts: 1000 + i })

  it('segmentTrackBySource 将 [normal, normal, alarm, manual, manual] 分为 3 段且相邻段首尾点衔接', () => {
    const pts = [mk('normal', 0), mk('normal', 1), mk('alarm', 2), mk('manual', 3), mk('manual', 4)]
    const segs = segmentTrackBySource(pts)
    expect(segs).toHaveLength(3)
    expect(segs.map((s) => s.source)).toEqual(['normal', 'alarm', 'manual'])
    expect(segs.map((s) => s.color)).toEqual([TRACK_COLORS.normal, TRACK_COLORS.alarm, TRACK_COLORS.manual])
    expect(segs[0].points.map((p) => p.ts)).toEqual([1000, 1001])
    expect(segs[1].points.map((p) => p.ts)).toEqual([1001, 1002])
    expect(segs[2].points.map((p) => p.ts)).toEqual([1002, 1003, 1004])
    expect(segs[0].points[segs[0].points.length - 1]).toBe(segs[1].points[0])
    expect(segs[1].points[segs[1].points.length - 1]).toBe(segs[2].points[0])
  })

  it('downsampleTrack 超限时严格输出 maxPoints 且保留首尾点，未超限保持原顺序', () => {
    const input = Array.from({ length: 100 }, (_, i) => i)
    const out = downsampleTrack(input, 10)
    expect(out).toHaveLength(10)
    expect(out[0]).toBe(0)
    expect(out[out.length - 1]).toBe(99)

    expect(downsampleTrack(input, 150)).toEqual(input)
    expect(downsampleTrack(input, 1)).toEqual([0])
    expect(downsampleTrack(input, 0)).toEqual([])
  })

  it('clusterObstacles 将两组密集点聚为 2 簇并正确给出距离与外接框', () => {
    const groupA = Array.from({ length: 10 }, (_, i) => ({
      x: 1 + ((i % 5) - 2) * 0.05,
      y: ((i % 3) - 1) * 0.05,
    }))
    const groupB = Array.from({ length: 8 }, (_, i) => ({
      x: -2 + ((i % 4) - 1.5) * 0.05,
      y: 0.1 + ((i % 2) - 0.5) * 0.05,
    }))
    const clusters = clusterObstacles([...groupA, ...groupB], { x: 0, y: 0 })
    expect(clusters).toHaveLength(2)

    const nearCluster = clusters.find((c) => c.cx > 0)!
    expect(nearCluster.cx).toBeCloseTo(1, 1)
    expect(nearCluster.cy).toBeCloseTo(0, 1)
    expect(nearCluster.count).toBe(10)
    expect(nearCluster.distance).toBeGreaterThan(0.7)
    expect(nearCluster.distance).toBeLessThan(1.1)
    expect(nearCluster.minX).toBeLessThanOrEqual(nearCluster.maxX)
    expect(clusters[0].distance).toBeLessThanOrEqual(clusters[1].distance)
  })

  it('isFreshTimestamp 拒绝过期帧与超 10s 旧帧，接受新帧与同时间戳帧', () => {
    const now = 1_700_000_000_000
    const lastTs = now - 500
    expect(isFreshTimestamp(lastTs - 1, lastTs, now)).toBe(false)
    expect(isFreshTimestamp(lastTs, lastTs, now)).toBe(true)
    expect(isFreshTimestamp(now - 100, lastTs, now)).toBe(true)
    // 独立验证 10 秒时效分支：lastTs 设为更早，排除 ts<lastTs 干扰
    expect(isFreshTimestamp(now - 10_001, now - 20_000, now)).toBe(false)
    expect(isFreshTimestamp(undefined, lastTs, now)).toBe(true)
  })
})
