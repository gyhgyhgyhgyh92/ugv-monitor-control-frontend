// 地图库纯模块：地图名称/路径校验、PGM/YAML 读写转换、磁盘地图列表与图层标注校验
import fs from 'node:fs'
import path from 'node:path'

// slam_toolbox /slam_toolbox/save_map 内部 map_saver 限制路径为 ^[A-Za-z0-9_./-]+$，名称不含点号天然防 ..
const MAP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const MAX_GRID_CELLS = 4_000_000

export function validateMapName(name) {
  return typeof name === 'string' && MAP_NAME_RE.test(name)
}

export function resolveMapPaths(mapDir, name) {
  if (!validateMapName(name)) throw new Error('地图名称仅支持字母/数字开头，可含字母、数字、下划线、短横线（最长 64 位）')
  const root = path.resolve(mapDir)
  const base = path.resolve(root, name)
  if (!base.startsWith(root + path.sep)) throw new Error('非法地图路径')
  return { base, pgmPath: base + '.pgm', yamlPath: base + '.yaml' }
}

function writeGridToBase(base, payload) {
  const w = Number(payload?.width)
  const h = Number(payload?.height)
  const data = payload?.data
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w * h > MAX_GRID_CELLS || !Array.isArray(data) || data.length < w * h) {
    throw new Error('地图尺寸或数据长度不合法')
  }
  const pixels = Buffer.alloc(w * h)
  for (let i = 0; i < w * h; i++) {
    const v = Number(data[i])
    if (!Number.isFinite(v)) throw new Error('地图栅格包含非法数值')
    const px = v < 0 ? 205 : v >= 65 ? 0 : Math.max(0, Math.min(254, Math.round(254 - (v / 100) * 254)))
    const row = Math.floor(i / w)
    const col = i % w
    pixels[(h - 1 - row) * w + col] = px
  }
  const header = Buffer.from(`P5\n${w} ${h}\n255\n`, 'ascii')
  fs.mkdirSync(path.dirname(base), { recursive: true })
  fs.writeFileSync(base + '.pgm', Buffer.concat([header, pixels]))
  const origin = payload.origin || { x: 0, y: 0 }
  const res = Number(payload.resolution) || 0.05
  const yaml = `image: ${path.basename(base)}.pgm\nresolution: ${res}\norigin: [${Number(origin.x) || 0}, ${Number(origin.y) || 0}, 0]\nnegate: 0\noccupied_thresh: 0.65\nfree_thresh: 0.25\n`
  fs.writeFileSync(base + '.yaml', yaml, 'utf8')
  return { pgmPath: base + '.pgm', yamlPath: base + '.yaml', base }
}

export function writeRosMapFiles(mapDir, payload, fixedBaseName = '') {
  if (fixedBaseName) return { ...writeGridToBase(resolveMapPaths(mapDir, fixedBaseName).base, payload), ts: Date.now() }
  fs.mkdirSync(mapDir, { recursive: true })
  const ts = Date.now()
  const base = path.join(mapDir, `map_edited_${ts}`)
  return { ...writeGridToBase(base, payload), ts }
}

function parsePgm(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) throw new Error('PGM 文件内容为空或格式错误')
  let pos = 0
  const nextToken = () => {
    for (;;) {
      while (pos < buf.length && buf[pos] <= 0x20) pos++
      if (pos < buf.length && buf[pos] === 0x23) {
        while (pos < buf.length && buf[pos] !== 0x0a) pos++
      } else break
    }
    const start = pos
    while (pos < buf.length && buf[pos] > 0x20 && buf[pos] !== 0x23) pos++
    return buf.subarray(start, pos).toString('ascii')
  }
  if (nextToken() !== 'P5') throw new Error('仅支持二进制 P5 格式 PGM 地图')
  const width = Number(nextToken())
  const height = Number(nextToken())
  const maxval = Number(nextToken())
  // maxval 后仅消耗一个分隔空白字节（或 CRLF），绝不继续跳过像素字节
  if (pos < buf.length && buf[pos] <= 0x20) {
    pos += (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) ? 2 : 1
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_GRID_CELLS) {
    throw new Error('PGM 地图尺寸非法')
  }
  if (!Number.isFinite(maxval) || maxval <= 0 || maxval > 255) throw new Error('PGM maxval 仅支持 1..255')
  if (buf.length < pos + width * height) throw new Error('PGM 像素数据长度不足')
  return { width, height, pixels: buf.subarray(pos, pos + width * height) }
}

function parseYamlMeta(yamlText) {
  const text = String(yamlText || '')
  const numField = (key, def) => {
    const m = new RegExp(`^\\s*${key}\\s*:\\s*([-+]?[0-9]*\\.?[0-9]+)`, 'm').exec(text)
    if (!m) return def
    const n = Number(m[1])
    return Number.isFinite(n) ? n : def
  }
  const originMatch = /^\s*origin\s*:\s*\[\s*([^,\]]+)\s*,\s*([^,\]]+)\s*,\s*([^\]]+)\s*\]/m.exec(text)
  let ox = 0, oy = 0, oyaw = 0
  if (originMatch) {
    ox = Number(originMatch[1]); oy = Number(originMatch[2]); oyaw = Number(originMatch[3])
    if (![ox, oy, oyaw].every(Number.isFinite)) throw new Error('地图 YAML origin 参数非法')
  }
  const resolution = numField('resolution', 0.05)
  if (!(resolution > 0)) throw new Error('地图分辨率必须大于 0')
  return {
    resolution,
    ox, oy, oyaw,
    negate: numField('negate', 0) !== 0,
  }
}

// 把磁盘 PGM（行 0 为地图顶部）转成前端画布可直接使用的 OccupancyGrid 语义数组（行 0 为 origin 底部，-1 未知 / 0 空闲 / 100 占用）
export function readPgmToOccupancyGrid(pgmBuffer, yamlText) {
  const { width, height, pixels } = parsePgm(pgmBuffer)
  const meta = parseYamlMeta(yamlText)
  const data = new Array(width * height)
  for (let pgmRow = 0; pgmRow < height; pgmRow++) {
    const gridRow = height - 1 - pgmRow
    for (let col = 0; col < width; col++) {
      const rawPx = pixels[pgmRow * width + col]
      const px = meta.negate ? 255 - rawPx : rawPx
      // 205 是 map_saver 的未知灰常量（writeRosMapFiles 的中间灰度公式不会产生 205），精确还原为 -1
      let v
      if (px === 205) v = -1
      else v = Math.max(0, Math.min(100, Math.round(((254 - px) * 100) / 254)))
      data[gridRow * width + col] = v
    }
  }
  return {
    width,
    height,
    resolution: meta.resolution,
    origin: { x: meta.ox, y: meta.oy, theta: meta.oyaw },
    data,
  }
}

export function listMapFiles(mapDir) {
  let entries = []
  try { entries = fs.readdirSync(mapDir) } catch { return [] }
  const basenames = new Set()
  for (const f of entries) {
    const m = /^(.+)\.(pgm|yaml)$/i.exec(f)
    if (m && validateMapName(m[1])) basenames.add(m[1])
  }
  const out = []
  for (const name of basenames) {
    try {
      const { pgmPath, yamlPath } = resolveMapPaths(mapDir, name)
      const pgmStat = fs.statSync(pgmPath)
      const yamlStat = fs.statSync(yamlPath)
      if (!pgmStat.isFile() || !yamlStat.isFile()) continue
      out.push({ name, mtime: yamlStat.mtimeMs, pgmBytes: pgmStat.size })
    } catch { /* 跳过残缺或不可读文件 */ }
  }
  out.sort((a, b) => b.mtime - a.mtime)
  return out
}

function cleanPoints(points) {
  if (!Array.isArray(points) || points.length > 2000) throw new Error('标注顶点数量超限或格式错误')
  return points.map((p) => {
    const x = Number(p?.x), y = Number(p?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('标注坐标必须为有限数值')
    return { x, y }
  })
}

export function normalizeMapAnnotations(body) {
  const src = body || {}
  for (const key of ['virtual_walls', 'custom_paths', 'pois']) {
    if (src[key] !== undefined && !Array.isArray(src[key])) throw new Error(`${key} 必须为数组`)
    if (Array.isArray(src[key]) && src[key].length > 500) throw new Error(`${key} 数量超过上限 500`)
  }
  const virtual_walls = (src.virtual_walls || []).map((w, i) => ({
    id: String(w?.id ?? `wall_${i}`).slice(0, 80),
    shape: w?.shape === 'rect' ? 'rect' : 'polygon',
    points: cleanPoints(w?.points || []),
  }))
  const custom_paths = (src.custom_paths || []).map((p, i) => ({
    id: String(p?.id ?? `path_${i}`).slice(0, 80),
    points: cleanPoints(p?.points || []),
  }))
  const pois = (src.pois || []).map((p, i) => {
    const x = Number(p?.x), y = Number(p?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('POI 坐标必须为有限数值')
    return { id: String(p?.id ?? `poi_${i}`).slice(0, 80), x, y, name: String(p?.name ?? '').slice(0, 100) }
  })
  return { virtual_walls, custom_paths, pois }
}
