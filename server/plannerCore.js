// A* 网格路径规划纯算法（来源：项目内 mock-server/planner.js 的纯计算部分移植，去掉写死的 BUILTIN_ZONES，改用真实地图/雷达栅格）

export const ORIGIN_LAT = 31.2304
export const ORIGIN_LNG = 121.4737
const METERS_PER_DEG_LAT = 111320

export function geoToMeters(lat, lng, originLat = ORIGIN_LAT, originLng = ORIGIN_LNG) {
  const cosLat = Math.cos((originLat * Math.PI) / 180)
  return {
    x: (Number(lng) - originLng) * METERS_PER_DEG_LAT * cosLat,
    y: (Number(lat) - originLat) * METERS_PER_DEG_LAT,
  }
}

export function metersToGeo(x, y, originLat = ORIGIN_LAT, originLng = ORIGIN_LNG) {
  const cosLat = Math.cos((originLat * Math.PI) / 180)
  return {
    lat: originLat + Number(y) / METERS_PER_DEG_LAT,
    lng: originLng + Number(x) / (METERS_PER_DEG_LAT * cosLat),
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
]

export function aStarGrid(grid, start, goal) {
  const rows = grid.length
  const cols = rows ? grid[0].length : 0
  const inBounds = (c, r) => c >= 0 && c < cols && r >= 0 && r < rows
  const blocked = (c, r) => !inBounds(c, r) || !!grid[r][c]
  if (!rows || !cols || !inBounds(start.x, start.y) || !inBounds(goal.x, goal.y)) return null
  if (blocked(start.x, start.y) || blocked(goal.x, goal.y)) return null

  const total = rows * cols
  const gScore = new Float64Array(total).fill(Infinity)
  const closed = new Uint8Array(total)
  const cameFrom = new Int32Array(total).fill(-1)
  const idx = (x, y) => y * cols + x
  const heuristic = (x, y) => {
    const dx = Math.abs(x - goal.x)
    const dy = Math.abs(y - goal.y)
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
  }

  gScore[idx(start.x, start.y)] = 0
  const open = [{ x: start.x, y: start.y, f: heuristic(start.x, start.y) }]
  while (open.length) {
    let bestPos = 0
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bestPos].f) bestPos = i
    const current = open.splice(bestPos, 1)[0]
    const curIdx = idx(current.x, current.y)
    if (closed[curIdx]) continue
    closed[curIdx] = 1
    if (current.x === goal.x && current.y === goal.y) {
      const path = []
      let cur = curIdx
      while (cur !== -1) {
        path.push({ x: cur % cols, y: Math.floor(cur / cols) })
        cur = cameFrom[cur]
      }
      return path.reverse()
    }
    for (const [dx, dy, cost] of DIRS) {
      const nx = current.x + dx
      const ny = current.y + dy
      if (!inBounds(nx, ny) || grid[ny][nx] || closed[idx(nx, ny)]) continue
      if (dx !== 0 && dy !== 0 && (blocked(current.x + dx, current.y) || blocked(current.x, current.y + dy))) continue
      const ni = idx(nx, ny)
      const tentative = gScore[curIdx] + cost
      if (tentative < gScore[ni]) {
        gScore[ni] = tentative
        cameFrom[ni] = curIdx
        open.push({ x: nx, y: ny, f: tentative + heuristic(nx, ny) })
      }
    }
  }
  return null
}

function nearestFreeCell(grid, cx, cy) {
  const rows = grid.length
  const cols = grid[0].length
  const isFree = (x, y) => x >= 0 && x < cols && y >= 0 && y < rows && !grid[y][x]
  if (isFree(cx, cy)) return { x: cx, y: cy }
  const maxR = Math.min(80, Math.max(rows, cols))
  for (let r = 1; r < maxR; r++) {
    let best = null
    let bestD = Infinity
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const x = cx + dx
        const y = cy + dy
        if (!isFree(x, y)) continue
        const d = dx * dx + dy * dy
        if (d < bestD) { bestD = d; best = { x, y } }
      }
    }
    if (best) return best
  }
  return { x: cx, y: cy }
}

function isValidGeoPoint(p) {
  return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))
}

/** 从真实 OccupancyGrid（优先）或实时 LaserScan 投影点云构造米制障碍栅格，不含任何写死假障碍。 */
export function buildRealGrid({ mapGrid, scan, robotX = 0, robotY = 0, avoidZones = [], originLat = ORIGIN_LAT, originLng = ORIGIN_LNG }) {
  const cellSize = 0.25
  if (mapGrid && Number(mapGrid.width) > 0 && Number(mapGrid.height) > 0 && Array.isArray(mapGrid.data)) {
    const w = Number(mapGrid.width)
    const h = Number(mapGrid.height)
    // OccupancyGrid 栅格默认直接在 SLAM map 坐标系；若局部坐标与经纬原点偏差大，使用给定 origin 地理换算
    const originX = Number(mapGrid.originX || 0)
    const originY = Number(mapGrid.originY || 0)
    // 以地图中心为局部原点构建米制网格（与 MissionRunner 使用的 SLAM map 坐标一致）
    const minX = originX
    const minY = originY
    const cols = w
    const rows = h
    const grid = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => {
        const v = Number(mapGrid.data[r * w + c])
        // 占用概率 >= 65 判为障碍，未知区域 (<0) 在非地图有效外边界时也保守判障碍？保留未知可通行便于规划去新区域
        return v >= 65 ? 1 : 0
      })
    )
    // 叠加前端传入的自定义避障圈（经纬度）
    for (const z of avoidZones || []) {
      if (!isValidGeoPoint(z)) continue
      const m = geoToMeters(Number(z.lat), Number(z.lng), originLat, originLng)
      const rad = Number.isFinite(Number(z.radius)) && Number(z.radius) > 0 ? Number(z.radius) : 3
      const rCells = Math.ceil(rad / Number(mapGrid.resolution || cellSize))
      const cx = Math.round((m.x - originX) / Number(mapGrid.resolution || cellSize))
      const cy = Math.round((m.y - originY) / Number(mapGrid.resolution || cellSize))
      for (let dy = -rCells; dy <= rCells; dy++) {
        for (let dx = -rCells; dx <= rCells; dx++) {
          const rr = cy + dy
          const cc = cx + dx
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue
          if (Math.hypot(dx, dy) <= rad / Number(mapGrid.resolution || cellSize)) grid[rr][cc] = 1
        }
      }
    }
    return {
      grid,
      cellSize: Number(mapGrid.resolution || cellSize),
      minX,
      minY,
      frame: 'map',
    }
  }

  if (scan && Array.isArray(scan.ranges) && scan.ranges.length > 0) {
    // SLAM 地图尚未生成时用实时雷达点构建局部窗口障碍栅格（仍全部来自真实测量）
    const span = 16
    const cols = Math.ceil((span * 2) / cellSize)
    const rows = cols
    const minX = robotX - span
    const minY = robotY - span
    const grid = Array.from({ length: rows }, () => Array(cols).fill(0))
    for (let i = 0; i < scan.ranges.length; i++) {
      const r = Number(scan.ranges[i])
      if (!Number.isFinite(r) || r < Number(scan.range_min || 0.05) || r > Number(scan.range_max || 12)) continue
      const ang = Number(scan.angle_min || 0) + i * Number(scan.angle_increment || 0)
      const wx = robotX + r * Math.cos(ang)
      const wy = robotY + r * Math.sin(ang)
      const cc = Math.floor((wx - minX) / cellSize)
      const rr = Math.floor((wy - minY) / cellSize)
      if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) grid[rr][cc] = 1
    }
    for (const z of avoidZones || []) {
      if (!isValidGeoPoint(z)) continue
      const m = geoToMeters(Number(z.lat), Number(z.lng), originLat, originLng)
      const rad = Number(z.radius) > 0 ? Number(z.radius) : 3
      const rCells = Math.ceil(rad / cellSize)
      const cx = Math.floor((m.x - minX) / cellSize)
      const cy = Math.floor((m.y - minY) / cellSize)
      for (let dy = -rCells; dy <= rCells; dy++) {
        for (let dx = -rCells; dx <= rCells; dx++) {
          const rr = cy + dy, cc = cx + dx
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue
          if (Math.hypot(dx * cellSize, dy * cellSize) <= rad) grid[rr][cc] = 1
        }
      }
    }
    return { grid, cellSize, minX, minY, frame: 'odom_local' }
  }
  return null
}

/**
 * 经纬度路径规划（基于真实地图/雷达栅格 A*）：
 * 返回 response（供前端 REST {lat,lng}）与 meterPoints（供后端发布 nav_msgs/Path 米制坐标）。
 */
export function planRoute({ origin, destination, waypoints = [], avoidZones = [], mapGrid, scan, robotX = 0, robotY = 0, originLat = ORIGIN_LAT, originLng = ORIGIN_LNG }) {
  if (!isValidGeoPoint(origin) || !isValidGeoPoint(destination)) {
    throw new Error('origin 与 destination 必须包含有效经纬度')
  }
  const built = buildRealGrid({ mapGrid, scan, robotX, robotY, avoidZones, originLat, originLng })
  if (!built) throw new Error('尚未收到真实 SLAM 地图或激光雷达数据，无法规划避障路径')

  const { grid, cellSize, minX, minY } = built
  const rows = grid.length
  const cols = grid[0].length
  const toCell = (m) => nearestFreeCell(
    grid,
    Math.max(0, Math.min(cols - 1, Math.floor((m.x - minX) / cellSize))),
    Math.max(0, Math.min(rows - 1, Math.floor((m.y - minY) / cellSize))),
  )
  const toWorld = (c) => ({ x: minX + (c.x + 0.5) * cellSize, y: minY + (c.y + 0.5) * cellSize })

  const wps = (Array.isArray(waypoints) ? waypoints : []).filter(isValidGeoPoint)
  const anchors = [origin, ...wps, destination]
  const meterPts = anchors.map((p) => geoToMeters(Number(p.lat), Number(p.lng), originLat, originLng))
  const meterRoute = []
  for (let i = 0; i < meterPts.length - 1; i++) {
    const seg = aStarGrid(grid, toCell(meterPts[i]), toCell(meterPts[i + 1]))
    const rawStart = meterPts[i]
    const rawEnd = meterPts[i + 1]
    const segWorld = seg ? seg.map(toWorld) : []
    // 若规划不可达直接报错，绝不退化为穿墙直线（真实路径规划语义）
    if (!segWorld.length) throw new Error('起点或终点被障碍物阻挡，在真实地图栅格上无可达路径')
    if (i === 0) segWorld.unshift(rawStart)
    if (i === meterPts.length - 2) segWorld.push(rawEnd)
    for (const p of segWorld) {
      const last = meterRoute[meterRoute.length - 1]
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) meterRoute.push(p)
    }
  }

  let distance = 0
  for (let i = 1; i < meterRoute.length; i++) distance += Math.hypot(meterRoute[i].x - meterRoute[i - 1].x, meterRoute[i].y - meterRoute[i - 1].y)
  const distanceMeters = Math.round(distance * 10) / 10
  const points = meterRoute.map((p) => {
    const g = metersToGeo(p.x, p.y, originLat, originLng)
    return { lat: Number(g.lat.toFixed(8)), lng: Number(g.lng.toFixed(8)) }
  })

  return {
    response: {
      points,
      distanceMeters,
      estimatedSeconds: Math.ceil(distanceMeters / 1.2),
      waypointsCount: wps.length,
    },
    meterPoints: meterRoute,
  }
}
