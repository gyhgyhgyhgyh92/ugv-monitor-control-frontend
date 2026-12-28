import { describe, expect, it } from 'vitest'
import { buildNavStepsFromRoute, compactRoutePoints } from '@/utils/planSimplify'

describe('规划安全折线合并与导航步骤展开', () => {
  it('只合并相邻近点、完整保留顶点先后顺序（不跨点跳采切弯）', () => {
    const pts = [{ x: 0, y: 0 }, { x: 0.1, y: 0.05 }, { x: 1.5, y: 0 }, { x: 3, y: 1 }, { x: 5, y: 2 }]
    const out = compactRoutePoints(pts, 0.3)
    expect(out).toEqual([{ x: 0, y: 0 }, { x: 1.5, y: 0 }, { x: 3, y: 1 }, { x: 5, y: 2 }])
  })

  it('展开为连续单目标 nav 步骤并以 park 收尾，x/y 与 waypoints[0] 一致', () => {
    const steps = buildNavStepsFromRoute([{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 5, y: 2 }])
    expect(steps.length).toBe(4)
    expect(steps[steps.length - 1].type).toBe('park')
    for (const st of steps.slice(0, -1)) {
      expect(st.type).toBe('nav')
      expect(st.id).toBeTruthy()
      expect(st.expanded).toBe(true)
      expect(st.params.waypoints[0].x).toBe(st.params.x)
      expect(st.params.waypoints[0].y).toBe(st.params.y)
    }
  })
})
