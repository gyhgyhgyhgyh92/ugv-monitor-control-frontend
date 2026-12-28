import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildDefaultTemplates } from '../../server/seedData.js'

function rectEdgeClearance(px: number, py: number, cx: number, cy: number, hw: number, hd: number) {
  const dx = Math.max(Math.abs(px - cx) - hw, 0)
  const dy = Math.max(Math.abs(py - cy) - hd, 0)
  return Math.hypot(dx, dy)
}

describe('出厂 3 个任务模板在场地世界系的几何安全性', () => {
  it('3 个模板均为启用状态、步骤顺序符合业务语义且所有导航点与箱体/墙体有充足净距', () => {
    const layout = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vm-gazebo', 'world_layout.json'), 'utf8'))
    const halfX = Number(layout.field.widthX) / 2
    const halfY = Number(layout.field.depthY) / 2
    const tpls = buildDefaultTemplates(1700000000000)
    expect(tpls).toHaveLength(3)
    expect(tpls.map((t: any) => t.steps.map((s: any) => s.type))).toEqual([
      ['nav', 'avoid', 'nav', 'park', 'photo'],
      ['nav', 'wait', 'nav', 'photo'],
      ['nav', 'charge', 'park'],
    ])
    for (const tpl of tpls) {
      expect(tpl.enabled).toBe(true)
      for (const step of tpl.steps) {
        if (step.type !== 'nav') continue
        const x = Number(step.params.x), y = Number(step.params.y)
        expect(x, tpl.code).not.toBeNaN()
        for (const o of layout.obstacles) {
          const clear = rectEdgeClearance(x, y, Number(o.x), Number(o.y), Number(o.w) / 2, Number(o.d) / 2)
          expect(clear, `${tpl.code} 距障碍 ${o.name} 过近`).toBeGreaterThan(0.8)
        }
        expect(halfX - Math.abs(x)).toBeGreaterThan(1.0)
        expect(halfY - Math.abs(y)).toBeGreaterThan(1.0)
      }
    }
    expect(tpls[2].destPoint).toContain('充电')
  })

  it('模板 1 满足圆盘通视保证：避障终点圆盘任意点到 B 直线与所有障碍净距 >1.2m，多代表起点到 A 亦畅通', () => {
    const layout = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vm-gazebo', 'world_layout.json'), 'utf8'))
    const tpl1 = buildDefaultTemplates(1700000000000)[0]
    const [navA, avoid, navB] = tpl1.steps
    const ax = Number(navA.params.x), ay = Number(navA.params.y)
    const bx = Number(navB.params.x), by = Number(navB.params.y)
    const offset = Number(avoid.params.offset)
    // 车端 avoid 锁定目标距 A 的距离为 hypot(2.0, offset)，叠加到位容差与跟踪余量取半径 R
    const R = Math.hypot(2.0, offset) + 0.5

    const segClear = (x0: number, y0: number, x1: number, y1: number) => {
      let minD = Infinity
      for (let k = 0; k <= 60; k++) {
        const t = k / 60
        const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t
        minD = Math.min(minD, 9.9 - Math.abs(px), 7.9 - Math.abs(py))
        for (const o of layout.obstacles) {
          minD = Math.min(minD, rectEdgeClearance(px, py, Number(o.x), Number(o.y), Number(o.w) / 2, Number(o.d) / 2))
        }
      }
      return minD
    }

    for (let deg = 0; deg < 360; deg += 12) {
      const rad = (deg * Math.PI) / 180
      const ex = ax + R * Math.cos(rad), ey = ay + R * Math.sin(rad)
      expect(segClear(ex, ey, bx, by), `圆盘角 ${deg}° 避障终点到 B 净距不足`).toBeGreaterThan(1.2)
    }
    for (const [sx, sy] of [[-4, 0], [-2, -1], [-4, 1], [-3, -1]]) {
      expect(segClear(sx, sy, ax, ay)).toBeGreaterThan(1.2)
    }
  })
})
