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
// 场地尺寸与 vm-gazebo/world_layout.json field（20×16m）一致，留 0.5m 墙体安全余量
export const FIELD_WIDTH_X = 20
export const FIELD_DEPTH_Y = 16

/** 二维刚体变换：把 src 系坐标变换到 dst 系（p_dst = R(theta) p_src + t）。 */
export function computeRigid2D(srcPose, dstPose) {
  const theta = Number(dstPose?.theta || 0) - Number(srcPose?.theta || 0)
  const c = Math.cos(theta), s = Math.sin(theta)
  const sx = Number(srcPose?.x || 0), sy = Number(srcPose?.y || 0)
  return {
    theta,
    tx: Number(dstPose?.x || 0) - (c * sx - s * sy),
    ty: Number(dstPose?.y || 0) - (s * sx + c * sy),
  }
}

export function invertRigid2D(tr) {
  const theta = -Number(tr.theta || 0)
  const c = Math.cos(theta), s = Math.sin(theta)
  return { theta, tx: -(c * tr.tx - s * tr.ty), ty: -(s * tr.tx + c * tr.ty) }
}

export function transform2D(tr, p) {
  const c = Math.cos(tr.theta), s = Math.sin(tr.theta)
  return { x: c * p.x - s * p.y + tr.tx, y: s * p.x + c * p.y + tr.ty }
}

function overlayAvoidZones(grid, minX, minY, cellSize, avoidZones, originLat, originLng) {
  const rows = grid.length, cols = grid[0].length
  for (const z of avoidZones || []) {
    if (!isValidGeoPoint(z)) continue
    const m = geoToMeters(Number(z.lat), Number(z.lng), originLat, originLng)
    const rad = Number(z.radius) > 0 ? Number(z.radius) : 3
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = minX + (c + 0.5) * cellSize
        const wy = minY + (r + 0.5) * cellSize
        if (Math.hypot(wx - m.x, wy - m.y) <= rad) grid[r][c] = 1
      }
    }
  }
}

function markFieldBoundary(grid, minX, minY, cellSize) {
  const rows = grid.length, cols = grid[0].length
  const limX = FIELD_WIDTH_X / 2 - 0.5
  const limY = FIELD_DEPTH_Y / 2 - 0.5
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = minX + (c + 0.5) * cellSize
      const wy = minY + (r + 0.5) * cellSize
      if (Math.abs(wx) > limX || Math.abs(wy) > limY) grid[r][c] = 1
    }
  }
}

/** 障碍膨胀：按车体外廓半径在原始障碍栅格上做圆形膨胀，防止 A* 贴箱边规划导致真实车体擦碰。 */
export function inflateGrid(grid, radiusMeters, cellSize) {
  const rows = grid.length
  const cols = rows ? grid[0].length : 0
  const rCells = Math.max(1, Math.ceil(radiusMeters / cellSize))
  const offsets = []
  for (let dr = -rCells; dr <= rCells; dr++) {
    for (let dc = -rCells; dc <= rCells; dc++) {
      if (Math.hypot(dc * cellSize, dr * cellSize) <= radiusMeters) offsets.push([dr, dc])
    }
  }
  const out = Array.from({ length: rows }, () => Array(cols).fill(0))
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!grid[r][c]) continue
      for (const [dr, dc] of offsets) {
        const rr = r + dr, cc = c + dc
        if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) out[rr][cc] = 1
      }
    }
  }
  return out
}

/** 视线可达拉绳简化（string-pulling）：在膨胀栅格上贪心连接最远无碰点，相邻段保证碰撞自由且不跳过必经锚点。 */
export function simplifyPathVisibility(points, built) {
  const pts = (points || []).filter((p) => Number.isFinite(Number(p?.x)) && Number.isFinite(Number(p?.y)))
  if (pts.length <= 2) return pts.map((p) => ({ x: Number(p.x), y: Number(p.y) }))
  const { grid, cellSize, minX, minY } = built
  const rows = grid.length, cols = grid[0].length
  const segmentFree = (a, b) => {
    const dist = Math.hypot(b.x - a.x, b.y - a.y)
    const n = Math.max(1, Math.ceil(dist / (cellSize * 0.4)))
    for (let k = 1; k <= n; k++) {
      const t = k / n
      const x = a.x + (b.x - a.x) * t
      const y = a.y + (b.y - a.y) * t
      const c = Math.floor((x - minX) / cellSize)
      const r = Math.floor((y - minY) / cellSize)
      if (c < 0 || c >= cols || r < 0 || r >= rows || grid[r][c]) return false
    }
    return true
  }
  const clean = []
  for (const p of pts) {
    if (!clean.length || Math.hypot(p.x - clean[clean.length - 1].x, p.y - clean[clean.length - 1].y) > 0.05) clean.push({ x: Number(p.x), y: Number(p.y) })
  }
  const out = [clean[0]]
  let i = 0
  while (i < clean.length - 1) {
    let next = i + 1
    for (let j = clean.length - 1; j > i + 1; j--) {
      if (segmentFree(clean[i], clean[j])) { next = j; break }
    }
    out.push(clean[next])
    i = next
  }
  return out
}

export function buildRealGrid({ mapGrid, scan, robotX = 0, robotY = 0, robotTheta = 0, worldToMap = { theta: 0, tx: 0, ty: 0 }, avoidZones = [], originLat = ORIGIN_LAT, originLng = ORIGIN_LNG }) {
  const cellSize = 0.25
  if (mapGrid && Number(mapGrid.width) > 0 && Number(mapGrid.height) > 0 && Array.isArray(mapGrid.data)) {
    // SLAM map 原点/旋转相对场地世界系存在漂移偏移，不能直接拿 geoToMeters 米制坐标去减 originX。
    // 改为以机器人世界坐标为中心建场地世界系网格，每格中心经 worldToMap 逆变换回 SLAM map 栅格采样占用。
    const w = Number(mapGrid.width)
    const h = Number(mapGrid.height)
    const res = Number(mapGrid.resolution) || 0.05
    const mOx = Number(mapGrid.originX || 0)
    const mOy = Number(mapGrid.originY || 0)
    const gridRes = Math.max(0.2, res * 4) // 0.2m 规划分辨率：兼顾 0.8m 障碍几何细节与 A* 开销
    const span = 16
    const cols = Math.ceil((span * 2) / gridRes)
    const rows = cols
    const minX = robotX - span
    const minY = robotY - span
    const rawGrid = Array.from({ length: rows }, (_, r) => {
      const row = new Array(cols)
      const wy = minY + (r + 0.5) * gridRes
      for (let c = 0; c < cols; c++) {
        const wx = minX + (c + 0.5) * gridRes
        const mp = transform2D(worldToMap, { x: wx, y: wy })
        const mc = Math.floor((mp.x - mOx) / res)
        const mr = Math.floor((mp.y - mOy) / res)
        if (mc < 0 || mr < 0 || mc >= w || mr >= h) row[c] = 0
        else row[c] = Number(mapGrid.data[mr * w + mc]) >= 65 ? 1 : 0
      }
      return row
    })
    const grid = inflateGrid(rawGrid, 0.45, gridRes) // 0.45m > 车体侧向半宽约 0.31m + 到位容差 0.28m 余量
    markFieldBoundary(grid, minX, minY, gridRes)
    overlayAvoidZones(grid, minX, minY, gridRes, avoidZones, originLat, originLng)
    return { grid, cellSize: gridRes, minX, minY, frame: 'world' }
  }

  if (scan && Array.isArray(scan.ranges) && scan.ranges.length > 0) {
    // SLAM 地图尚未生成时用实时雷达点投影到场地世界系（乘上真实航向 robotTheta，不假设车头朝正东）
    const span = 16
    const cols = Math.ceil((span * 2) / cellSize)
    const rows = cols
    const minX = robotX - span
    const minY = robotY - span
    const rawGrid = Array.from({ length: rows }, () => Array(cols).fill(0))
    for (let i = 0; i < scan.ranges.length; i++) {
      const r = Number(scan.ranges[i])
      if (!Number.isFinite(r) || r < Number(scan.range_min || 0.05) || r > Number(scan.range_max || 12)) continue
      const ang = Number(scan.angle_min || 0) + i * Number(scan.angle_increment || 0) + Number(robotTheta || 0)
      const wx = robotX + r * Math.cos(ang)
      const wy = robotY + r * Math.sin(ang)
      const cc = Math.floor((wx - minX) / cellSize)
      const rr = Math.floor((wy - minY) / cellSize)
      if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) rawGrid[rr][cc] = 1
    }
    const grid = inflateGrid(rawGrid, 0.4, cellSize)
    markFieldBoundary(grid, minX, minY, cellSize)
    overlayAvoidZones(grid, minX, minY, cellSize, avoidZones, originLat, originLng)
    return { grid, cellSize, minX, minY, frame: 'world_scan' }
  }
  return null
}

/**
 * 经纬度路径规划（基于真实地图/雷达栅格 A*）：
 * 返回 response（供前端 REST {lat,lng}）与 meterPoints（供后端发布 nav_msgs/Path 米制坐标）。
 */
export function planRoute({ origin, destination, waypoints = [], avoidZones = [], mapGrid, scan, robotX = 0, robotY = 0, robotTheta = 0, worldToMap = { theta: 0, tx: 0, ty: 0 }, originLat = ORIGIN_LAT, originLng = ORIGIN_LNG }) {
  if (!isValidGeoPoint(origin) || !isValidGeoPoint(destination)) {
    throw new Error('origin 与 destination 必须包含有效经纬度')
  }
  const built = buildRealGrid({ mapGrid, scan, robotX, robotY, robotTheta, worldToMap, avoidZones, originLat, originLng })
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
    // 若规划不可达直接报错，绝不退化为穿墙直线（真实路径规划语义）
    if (!seg || !seg.length) throw new Error('起点或终点被障碍物阻挡，在真实地图栅格上无可达路径')
    // 每段锚点之间做膨胀栅格上的视线拉绳简化：减少锯齿并保证相邻段在膨胀后仍无碰
    const legPts = simplifyPathVisibility([rawStart, ...seg.map(toWorld), rawEnd], built)
    for (const p of legPts) {
      const last = meterRoute[meterRoute.length - 1]
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.05) meterRoute.push(p)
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
      meterPoints: meterRoute.map((p) => ({ x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)) })),
      distanceMeters,
      estimatedSeconds: Math.ceil(distanceMeters / 1.2),
      waypointsCount: wps.length,
      frame: 'world',
    },
    meterPoints: meterRoute,
  }
}
