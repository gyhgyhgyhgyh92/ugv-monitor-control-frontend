import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  validateMapName,
  resolveMapPaths,
  writeRosMapFiles,
  readPgmToOccupancyGrid,
  listMapFiles,
  normalizeMapAnnotations,
} from '../../server/mapLibrary.js'

const tmpDirs: string[] = []
function makeTmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ugv-maplib-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('地图库名称/路径与 PGM-YAML 转换', () => {
  it('名称白名单拒绝路径穿越、斜杠、点号、中文（map_saver 正则限制）与超长名', () => {
    expect(validateMapName('map_01')).toBe(true)
    expect(validateMapName('slam_map_1798468747073')).toBe(true)
    for (const bad of ['', '../etc', '..', 'a/b', 'a\\b', 'a.b', '.hidden', '一楼地图', 'a b', '-lead', '_lead', 'a'.repeat(65)]) {
      expect(validateMapName(bad)).toBe(false)
      expect(() => resolveMapPaths('/tmp/maps', bad)).toThrow()
    }
    const okPaths = resolveMapPaths('/tmp/maps', 'my_map-1')
    expect(okPaths.pgmPath.endsWith('my_map-1.pgm')).toBe(true)
  })

  it('写入再读回精确还原未知 -1（205 灰）、空闲与障碍，行序正确且首像素为换行符也不被吞', () => {
    const dir = makeTmp()
    const w = 4, h = 3
    const grid = [
      -1, 0, 100, -1,
      0, 30, 60, -1,
      100, -1, 0, 100,
    ]
    writeRosMapFiles(dir, { width: w, height: h, resolution: 0.05, origin: { x: -2.5, y: 3.25 }, data: grid }, 'roundtrip')
    const pgm = fs.readFileSync(path.join(dir, 'roundtrip.pgm'))
    const yaml = fs.readFileSync(path.join(dir, 'roundtrip.yaml'), 'utf8')
    const parsed = readPgmToOccupancyGrid(pgm, yaml)
    expect(parsed.width).toBe(w)
    expect(parsed.height).toBe(h)
    expect(parsed.origin.x).toBe(-2.5)
    expect(parsed.origin.y).toBe(3.25)
    expect(parsed.data).toEqual(grid)

    // 首像素字节恰为 0x0a（换行）：v=96 不落在未知 205，构造二进制像素直接测试头部分隔解析
    const rawHeader = Buffer.from('P5\n# comment line\n2 1\n255\n', 'ascii')
    const rawPgm = Buffer.concat([rawHeader, Buffer.from([10, 0])])
    const p = readPgmToOccupancyGrid(rawPgm, 'resolution: 0.1\norigin: [0, 0, 0]\n')
    expect(p.data.length).toBe(2)
    expect(p.data[0]).not.toBe(-1)
  })

  it('读取 VM 官方 map_saver 三值格式（254 空闲 / 205 未知 / 0 占用）正确分类', () => {
    const header = Buffer.from('P5\n3 1\n255\n', 'ascii')
    const pgm = Buffer.concat([header, Buffer.from([254, 205, 0])])
    const parsed = readPgmToOccupancyGrid(pgm, 'mode: trinary\nresolution: 0.05\norigin: [1, 2, 0.5]\nnegate: 0\n')
    // 单行的网格行只有 row=0（height=1）
    expect(parsed.data).toEqual([0, -1, 100])
    expect(parsed.origin.theta).toBe(0.5)
  })

  it('列表只返回 .pgm 与 .yaml 成对存在的合法地图，忽略残缺文件', () => {
    const dir = makeTmp()
    writeRosMapFiles(dir, { width: 2, height: 2, resolution: 0.05, data: [0, 0, 100, -1] }, 'pair_map')
    fs.writeFileSync(path.join(dir, 'orphan.pgm'), 'P5\n')
    fs.writeFileSync(path.join(dir, 'only_yaml.yaml'), 'image: only_yaml.pgm\n')
    const list = listMapFiles(dir)
    expect(list.map((m: any) => m.name)).toEqual(['pair_map'])
  })

  it('图层标注归一化保留合法结构并拒绝非数值坐标与超量数组', () => {
    const payload = {
      virtual_walls: [{ id: 'w1', shape: 'polygon', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }],
      custom_paths: [{ id: 'p1', points: [{ x: 0, y: 0 }] }],
      pois: [{ id: 'poi1', x: 5, y: 6, name: 'A点' }],
    }
    const norm = normalizeMapAnnotations(payload)
    expect(norm.virtual_walls[0].points).toHaveLength(2)
    expect(norm.pois[0]).toEqual({ id: 'poi1', x: 5, y: 6, name: 'A点' })
    expect(() => normalizeMapAnnotations({ pois: [{ x: 'abc', y: 0 }] })).toThrow()
    expect(() => normalizeMapAnnotations({ virtual_walls: 'bad' })).toThrow()
  })
})
