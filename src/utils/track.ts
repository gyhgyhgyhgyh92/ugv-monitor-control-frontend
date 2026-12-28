/**
 * 轨迹分段、抽稀、障碍物聚类与坐标换算纯函数集合（配 Vitest 单元测试）。
 */

export type TrackSource = 'normal' | 'alarm' | 'manual'

export interface TrackPoint {
  lng: number
  lat: number
  ts?: number
  source: TrackSource
}

export const TRACK_COLORS: Record<TrackSource, string> = {
  normal: '#16a34a',
  alarm: '#dc2626',
  manual: '#2563eb',
}

export interface TrackSegment {
  source: TrackSource
  color: string
  points: TrackPoint[]
}

/**
 * 将轨迹点按来源（正常/告警/手动）合并为连续颜色分段。
 * 相邻不同颜色分段共享边界点，保证折线在视觉上连续不断线。
 * @param points 轨迹点数组（含 source）
 * @returns 分段轨迹数组
 */
export function segmentTrackBySource(points: TrackPoint[]): TrackSegment[] {
  const segments: TrackSegment[] = []
  for (const p of points) {
    const last = segments[segments.length - 1]
    if (last && last.source === p.source) {
      last.points.push(p)
    } else if (last) {
      // 新分段把上一段末尾点作为起点，实现首尾相接
      const boundary = last.points[last.points.length - 1]
      segments.push({
        source: p.source,
        color: TRACK_COLORS[p.source],
        points: boundary ? [boundary, p] : [p],
      })
    } else {
      segments.push({ source: p.source, color: TRACK_COLORS[p.source], points: [p] })
    }
  }
  return segments.filter((s) => s.points.length > 0)
}

/**
 * 等距抽样轨迹点，保证返回点数不超过 maxPoints 且首尾点尽量保留。
 * @param points 输入点数组
 * @param maxPoints 最大输出点数
 * @returns 抽样后的新数组
 */
export function downsampleTrack<T>(points: T[], maxPoints: number): T[] {
  if (maxPoints <= 0) return []
  if (points.length <= maxPoints) return points.slice()
  if (maxPoints === 1) return [points[0]]
  const result: T[] = []
  const lastIdx = points.length - 1
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * lastIdx) / (maxPoints - 1))
    result.push(points[idx])
  }
  return result
}

export interface ObstacleCluster {
  id: string
  cx: number
  cy: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  count: number
  distance: number
  near: boolean
}

/**
 * 网格连通聚类：从地图坐标点云中识别障碍物点簇，计算外接框与到车距离。
 * @param points 世界/地图米坐标点
 * @param robot 车辆当前位置（米坐标）
 * @param options 聚类参数（栅格尺寸、最少点数、搜索半径、过近距离阈值）
 * @returns 障碍物聚类结果列表
 */
export function clusterObstacles(
  points: { x: number; y: number }[],
  robot: { x: number; y: number },
  options: { cellSize?: number; minPoints?: number; maxRange?: number; nearDist?: number } = {},
): ObstacleCluster[] {
  const cellSize = options.cellSize ?? 0.8
  const minPoints = options.minPoints ?? 6
  const maxRange = options.maxRange ?? 15
  const nearDist = options.nearDist ?? 1.2

  const buckets = new Map<string, { x: number; y: number }[]>()
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    const dx = p.x - robot.x
    const dy = p.y - robot.y
    if (Math.hypot(dx, dy) > maxRange) continue
    const gx = Math.floor(p.x / cellSize)
    const gy = Math.floor(p.y / cellSize)
    const key = `${gx},${gy}`
    const list = buckets.get(key)
    if (list) list.push(p)
    else buckets.set(key, [p])
  }

  const visited = new Set<string>()
  const clusters: ObstacleCluster[] = []
  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [1, -1], [-1, 1], [1, 1],
  ]

  for (const key of buckets.keys()) {
    if (visited.has(key)) continue
    const queue: string[] = [key]
    visited.add(key)
    const members: { x: number; y: number }[] = []
    while (queue.length) {
      const cur = queue.pop()!
      members.push(...(buckets.get(cur) || []))
      const [cx, cy] = cur.split(',').map(Number)
      for (const [dx, dy] of dirs) {
        const nk = `${cx + dx},${cy + dy}`
        if (buckets.has(nk) && !visited.has(nk)) {
          visited.add(nk)
          queue.push(nk)
        }
      }
    }
    if (members.length < minPoints) continue
    const xs = members.map((m) => m.x)
    const ys = members.map((m) => m.y)
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    const distance = Math.min(...members.map((m) => Math.hypot(m.x - robot.x, m.y - robot.y)))
    clusters.push({
      id: `obs_${clusters.length + 1}`,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      minX,
      maxX,
      minY,
      maxY,
      count: members.length,
      distance,
      near: distance < nearDist,
    })
  }
  return clusters.sort((a, b) => a.distance - b.distance)
}

/**
 * 时间戳对齐：判断新状态帧是否为不早于已应用帧且在有效期内的帧。
 * @param ts 新消息时间戳（ms）
 * @param lastTs 已应用消息时间戳（ms）
 * @param now 当前时间（ms，默认 Date.now()）
 * @returns 是否应接受该帧
 */
export function isFreshTimestamp(ts: number | undefined, lastTs: number, now: number = Date.now()): boolean {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return true
  if (ts < lastTs) return false
  if (now - ts > 10_000) return false
  return true
}
