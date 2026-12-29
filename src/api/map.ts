import request from '@/api/request'
import type { MapEditorPayload } from '@/types'

export function listMaps(): Promise<any> {
  return request({ url: '/api/maps', method: 'get', silentError: true, retryable: false })
}

export function saveMapFile(name: string, overwrite = false): Promise<any> {
  return request({ url: '/api/maps/save', method: 'post', data: { name, overwrite }, silentError: true, retryable: false, timeout: 30000 })
}

export function getMapFile(name: string): Promise<any> {
  return request({ url: `/api/maps/${encodeURIComponent(name)}`, method: 'get', silentError: true, retryable: false })
}

export function deleteMapFile(name: string): Promise<any> {
  return request({ url: `/api/maps/${encodeURIComponent(name)}`, method: 'delete', silentError: true, retryable: false })
}

export function getMappingState(): Promise<any> {
  return request({ url: '/api/slam/mapping', method: 'get', silentError: true, retryable: false })
}

export function setMappingState(action: 'start' | 'resume' | 'stop' | 'pause'): Promise<any> {
  return request({ url: '/api/slam/mapping', method: 'post', data: { action }, silentError: true, retryable: false, timeout: 15000 })
}

export function getMapAnnotations(): Promise<any> {
  return request({ url: '/api/map/annotations', method: 'get', silentError: true, retryable: false })
}

export function saveMapAnnotations(data: MapEditorPayload): Promise<any> {
  return request({ url: '/api/map/annotations', method: 'post', data, silentError: true, retryable: false })
}

export function saveEditedGridMap(data: { width: number; height: number; resolution: number; origin: { x: number; y: number }; data: number[] }): Promise<any> {
  return request({ url: '/api/map/save_edited', method: 'post', data, silentError: true, retryable: false, timeout: 20000 })
}
