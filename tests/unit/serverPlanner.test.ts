import { describe, expect, it } from 'vitest'
import { buildRealGrid, computeRigid2D, inflateGrid, invertRigid2D, metersToGeo, planRoute, transform2D } from '../../server/plannerCore.js'

describe('VM 后端 plannerCore 场地世界系栅格与 A* 规划', () => {
  it('刚体正逆变换互逆闭合', () => {
    const t = computeRigid2D({ x: 10.2, y: -3.4, theta: 1.1 }, { x: -0.5, y: 0.8, theta: -0.4 })
    const inv = invertRigid2D(t)
    const p = { x: 3.3, y: -1.7 }
    const back = transform2D(inv, transform2D(t, p))
    expect(back.x).toBeCloseTo(p.x, 9)
    expect(back.y).toBeCloseTo(p.y, 9)
  })

  it('SLAM map 原点与旋转偏移时，规划路径仍按世界系绕开真实障碍，不穿墙也不出场', () => {
    const res = 0.05
    const mOx = -18, mOy = -22, mw = 700, mh = 700
    // SLAM map 相对场地世界系存在明显平移与旋转（模拟 map->odom 漂移）
    const mapToWorld = computeRigid2D({ x: 8.5, y: -9.2, theta: 0.6 }, { x: 0, y: 0, theta: 0 })
    const worldToMap = invertRigid2D(mapToWorld)
    const data = new Array(mw * mh).fill(0)
    // 在场地世界系构造一道墙：x∈[0.7,1.3]、y∈[-3.0,3.0]（两头留绕行缺口）
    for (let mr = 0; mr < mh; mr++) {
      for (let mc = 0; mc < mw; mc++) {
        const mp = { x: mOx + (mc + 0.5) * res, y: mOy + (mr + 0.5) * res }
        const wp = transform2D(mapToWorld, mp)
        if (Math.abs(wp.x - 1.0) <= 0.3 && Math.abs(wp.y) <= 3.0) data[mr * mw + mc] = 100
      }
    }
    const mapGrid = { width: mw, height: mh, resolution: res, originX: mOx, originY: mOy, data }
    const out = planRoute({
      origin: metersToGeo(-2.5, 0),
      destination: metersToGeo(4.0, 0),
      robotX: -2.5,
      robotY: 0,
      robotTheta: 0,
      mapGrid,
      worldToMap,
    })
    expect(out.response.frame).toBe('world')
    expect(out.response.meterPoints.length).toBeGreaterThan(3)
    expect(out.response.distanceMeters).toBeGreaterThan(6.5) // 直穿墙是 6.5m，绕墙必然更长
    for (const p of out.meterPoints) {
      // 不得落入真实墙体内部（含 0.1m 栅格离散化余量），且全程在场内
      expect(Math.abs(p.x - 1.0) < 0.25 && Math.abs(p.y) < 2.9).toBe(false)
      expect(Math.abs(p.x)).toBeLessThan(9.6)
      expect(Math.abs(p.y)).toBeLessThan(7.6)
    }
    // 至少有一些路径点走到墙上方或下方绕行（y 绝对值超过 3m）
    expect(out.meterPoints.some((p) => Math.abs(p.y) > 3.0)).toBe(true)
  })

  it('障碍膨胀与拉绳简化后输出折线的每个相邻线段均不穿越原始墙体', () => {
    const raw = Array.from({ length: 40 }, (_, r) => Array.from({ length: 40 }, (_, c) => (c === 20 && r < 30 ? 1 : 0)))
    const inf = inflateGrid(raw, 0.5, 0.2) // 半径 2.5 格膨胀
    expect(inf[5][18]).toBe(1) // 距墙 2 格处被膨胀为障碍
    expect(raw[5][18]).toBe(0)

    // 真实场地内绕箱规划（用 scan 栅格分支，墙体在 x=0.5 附近 y∈[-1.6,-0.8]）
    const ranges = new Array(360).fill(8)
    // 在正前方不同角度注入模拟激光命中点：直接构造 world scan 太绕，这里用 mapGrid identity 构造方形箱
    void ranges
    const mw = 200, mh = 200, mres = 0.05, mOx = -5, mOy = -5
    const data = new Array(mw * mh).fill(0)
    for (let r = 0; r < mh; r++) for (let c = 0; c < mw; c++) {
      const x = mOx + (c + 0.5) * mres, y = mOy + (r + 0.5) * mres
      if (x > 0.1 && x < 0.9 && y > -1.6 && y < -0.8) data[r * mw + c] = 100 // 真实 box1 位置
    }
    const mapGrid = { width: mw, height: mh, resolution: mres, originX: mOx, originY: mOy, data }
    const out = planRoute({
      origin: metersToGeo(-2.5, -1.2), destination: metersToGeo(3.5, -1.2),
      robotX: -2.5, robotY: -1.2, mapGrid,
      worldToMap: { theta: 0, tx: 0, ty: 0 },
    })
    expect(out.meterPoints.length).toBeLessThan(20) // 拉绳后点数远少于 A* 栅格点
    // 对原始箱边缘（含车体 0.35m 半径）检查每个采样点不进入箱内扩张区
    for (let i = 1; i < out.meterPoints.length; i++) {
      const a = out.meterPoints[i - 1], b = out.meterPoints[i]
      for (let k = 0; k <= 40; k++) {
        const t = k / 40, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
        const insideExpanded = x > 0.1 - 0.2 && x < 0.9 + 0.2 && y > -1.6 - 0.2 && y < -0.8 + 0.2
        expect(insideExpanded).toBe(false)
      }
    }
  })

  it('激光雷达兜底栅格正确叠加机器人航向角 robotTheta', () => {
    const scan = { ranges: [2.0], angle_min: 0, angle_increment: 0.01, range_min: 0.1, range_max: 12 }
    const built = buildRealGrid({ scan, robotX: 0, robotY: 0, robotTheta: Math.PI / 2 })!
    const cs = built.cellSize
    const aheadC = Math.floor((0 - built.minX) / cs)
    const aheadR = Math.floor((2.0 - built.minY) / cs)
    const eastC = Math.floor((2.0 - built.minX) / cs)
    const eastR = Math.floor((0 - built.minY) / cs)
    expect(built.grid[aheadR][aheadC]).toBe(1) // 车头朝北 (+y)，正前方 2m 障碍应在世界 (0, 2)
    expect(built.grid[eastR][eastC]).toBe(0)
  })
})
