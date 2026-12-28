import request from '@/api/request'

export interface PlanRoutePayload {
  origin: { lat: number; lng: number }
  destination: { lat: number; lng: number }
  waypoints?: { lat: number; lng: number }[]
  avoidZones?: { lat: number; lng: number; radius?: number }[]
}

/** 调用后端 AI 路径规划接口（网格 A* 避障规划）。 */
export function planRoute(data: PlanRoutePayload): Promise<any> {
  return request({ url: '/api/planning/route', method: 'post', data, silentError: true })
}
