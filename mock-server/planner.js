// 纯计算模块：不依赖 express / ws，可直接 node import 做离线单测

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

// 园区局部米坐标（相对 SLAM 原点）下的内置圆形障碍区
export const BUILTIN_ZONES = [
  { x: 4, y: 3, r: 3 },
  { x: -6, y: -4, r: 2.5 },
  { x: 12, y: -8, r: 3 },
]

const DIRS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
]

/**
 * 网格 A* 最短路径（8 方向，禁止斜穿障碍角）
 * @param {number[][]} grid 二维数组 grid[row][col]，0/1 或 false/true 表示可通行/障碍
 * @param {{x:number,y:number}} start 起始格（x=列, y=行）
 * @param {{x:number,y:number}} goal 目标格（x=列, y=行）
 * @returns {{x:number,y:number}[]|null} 格子坐标数组（含起终点），不可达返回 null
 */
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

  const startIdx = idx(start.x, start.y)
  gScore[startIdx] = 0
  const open = [{ x: start.x, y: start.y, f: heuristic(start.x, start.y) }]

  while (open.length) {
    let bestPos = 0
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestPos].f) bestPos = i
    }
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
  const maxR = Math.max(rows, cols)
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
        if (d < bestD) {
          bestD = d
          best = { x, y }
        }
      }
    }
    if (best) return best
  }
  return { x: cx, y: cy }
}

function isValidGeoPoint(p) {
  return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))
}

/**
 * 经纬度路径规划：局部米坐标网格 A* 绕开内置与自定义障碍区
 * @param {{origin:{lat:number,lng:number}, destination:{lat:number,lng:number}, waypoints?:Array<{lat:number,lng:number}>, avoidZones?:Array<{lat:number,lng:number,radius?:number}>}} input
 * @returns {{points:Array<{lat:number,lng:number}>, distanceMeters:number, estimatedSeconds:number, waypointsCount:number}}
 */
export function planGeoRoute({ origin, destination, waypoints = [], avoidZones = [] } = {}) {
  if (!isValidGeoPoint(origin) || !isValidGeoPoint(destination)) {
    throw new Error('origin 与 destination 必须包含有效经纬度')
  }
  const wps = (Array.isArray(waypoints) ? waypoints : []).filter(isValidGeoPoint).map((p) => ({
    lat: Number(p.lat),
    lng: Number(p.lng),
  }))
  const anchors = [
    { lat: Number(origin.lat), lng: Number(origin.lng) },
    ...wps,
    { lat: Number(destination.lat), lng: Number(destination.lng) },
  ]
  const meterPts = anchors.map((p) => geoToMeters(p.lat, p.lng))
  const zones = BUILTIN_ZONES.map((z) => ({ ...z }))
  for (const z of Array.isArray(avoidZones) ? avoidZones : []) {
    if (!isValidGeoPoint(z)) continue
    const m = geoToMeters(Number(z.lat), Number(z.lng))
    const r = Number(z.radius)
    zones.push({ x: m.x, y: m.y, r: Number.isFinite(r) && r > 0 ? r : 4 })
  }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of meterPts) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  for (const z of zones) {
    minX = Math.min(minX, z.x - z.r)
    maxX = Math.max(maxX, z.x + z.r)
    minY = Math.min(minY, z.y - z.r)
    maxY = Math.max(maxY, z.y + z.r)
  }
  const margin = 10
  minX -= margin
  maxX += margin
  minY -= margin
  maxY += margin
  const cellSize = Math.max(0.5, Math.max(maxX - minX, maxY - minY) / 500)
  const cols = Math.ceil((maxX - minX) / cellSize)
  const rows = Math.ceil((maxY - minY) / cellSize)
  const inflate = cellSize * 0.5

  const grid = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const wx = minX + (c + 0.5) * cellSize
      const wy = minY + (r + 0.5) * cellSize
      return zones.some((z) => Math.hypot(wx - z.x, wy - z.y) < z.r + inflate) ? 1 : 0
    })
  )

  const toCell = (pt) =>
    nearestFreeCell(
      grid,
      Math.max(0, Math.min(cols - 1, Math.floor((pt.x - minX) / cellSize))),
      Math.max(0, Math.min(rows - 1, Math.floor((pt.y - minY) / cellSize)))
    )
  const toWorld = (cell) => ({ x: minX + (cell.x + 0.5) * cellSize, y: minY + (cell.y + 0.5) * cellSize })

  const meterRoute = []
  for (let i = 0; i < meterPts.length - 1; i++) {
    const segCells = aStarGrid(grid, toCell(meterPts[i]), toCell(meterPts[i + 1]))
    const segWorld = segCells ? segCells.map(toWorld) : [toWorld(toCell(meterPts[i])), toWorld(toCell(meterPts[i + 1]))]
    // 起终点本身在自由空间时保留精确起终点坐标
    const rawStart = meterPts[i]
    const rawEnd = meterPts[i + 1]
    const startFree = !zones.some((z) => Math.hypot(rawStart.x - z.x, rawStart.y - z.y) < z.r + inflate)
    const endFree = !zones.some((z) => Math.hypot(rawEnd.x - z.x, rawEnd.y - z.y) < z.r + inflate)
    if (startFree && i === 0) segWorld.unshift(rawStart)
    if (endFree && i === meterPts.length - 2) segWorld.push(rawEnd)

    for (const p of segWorld) {
      const last = meterRoute[meterRoute.length - 1]
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) meterRoute.push(p)
    }
  }

  let distance = 0
  for (let i = 1; i < meterRoute.length; i++) {
    distance += Math.hypot(meterRoute[i].x - meterRoute[i - 1].x, meterRoute[i].y - meterRoute[i - 1].y)
  }
  const distanceMeters = Math.round(distance * 10) / 10
  const points = meterRoute.map((p) => {
    const g = metersToGeo(p.x, p.y)
    return { lat: Number(g.lat.toFixed(8)), lng: Number(g.lng.toFixed(8)) }
  })

  return {
    points,
    distanceMeters,
    estimatedSeconds: Math.ceil(distanceMeters / 1.2),
    waypointsCount: wps.length,
  }
}
