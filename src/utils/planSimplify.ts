import type { TaskNode } from '@/types'

/** 相邻近点合并（保持原有顶点顺序与相邻连线，绝不跨点跳采破坏无碰撞线段保证）。 */
export function compactRoutePoints(points: Array<{ x: number; y: number }>, minGap = 0.3): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = []
  for (const p of points || []) {
    const x = Number(p?.x), y = Number(p?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const last = out[out.length - 1]
    if (!last || Math.hypot(x - last.x, y - last.y) >= minGap || p === points[points.length - 1]) out.push({ x, y })
  }
  return out
}

/** 将后端视线简化后的安全折线展开为连续单目标 nav 步骤（每个相邻段都已在膨胀栅格上验证无碰撞）。 */
export function buildNavStepsFromRoute(points: Array<{ x: number; y: number }>): TaskNode[] {
  const wps = compactRoutePoints(points)
  const navs: TaskNode[] = wps.map((w, i) => ({
    id: `tn_plan_${i}`,
    type: 'nav',
    expanded: true,
    params: {
      pathType: 'single',
      x: Number(w.x.toFixed(3)),
      y: Number(w.y.toFixed(3)),
      yaw: 0,
      waypoints: [{ x: Number(w.x.toFixed(3)), y: Number(w.y.toFixed(3)), yaw: 0 }],
    },
  }))
  return [...navs, { id: 'tn_plan_park', type: 'park', params: { duration: 2 }, expanded: true }]
}
