import request from '@/api/request'

/** 按时间范围查询历史轨迹（支持 from/to 毫秒或 ISO、maxPoints 抽稀上限）。 */
export function getHistoryTrajectory(params: { from?: number; to?: number; maxPoints?: number }): Promise<any> {
  return request({ url: '/api/history/trajectory', method: 'get', params })
}

/** 按时间范围查询与轨迹时间戳对齐的传感器历史序列。 */
export function getHistorySensors(params: { from?: number; to?: number }): Promise<any> {
  return request({ url: '/api/history/sensors', method: 'get', params })
}

/** 查询任务拍照历史记录。 */
export function getHistoryPhotos(): Promise<any> {
  return request({ url: '/api/history/photos', method: 'get' })
}
