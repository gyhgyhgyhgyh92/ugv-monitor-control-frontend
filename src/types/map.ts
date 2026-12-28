// Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/maps/types.ts | License: MIT | 说明: 基于上游源码迁移并适配

/** 辅助经纬度对象（顺序 [lng, lat] 对应高德口径）。 */
export type LngLat = { lng: number; lat: number }

/** 坐标项兼容供体 `[lng, lat]` 元组与 `{ lng, lat }` 对象。 */
export type GeoPointInput = LngLat | [number, number]

export type MapProviderId = 'AMAP' | 'LEAFLET' | 'PARK_DIAGRAM'

export type GeoMapMarkerStatus = 'idle' | 'busy' | 'charging' | 'offline' | 'lowBattery'

export interface GeoMapMarker {
  id: string | number
  /** 经度（业务统一入口；缺省时回退读取 position[0]） */
  lng: number
  /** 纬度（缺省时回退读取 position[1]） */
  lat: number
  /** 供体原始位置 [lng, lat]，保留兼容 */
  position?: [number, number]
  label?: string
  heading?: number
  color?: string
  draggable?: boolean
  kind?: 'vehicle' | 'start' | 'end' | 'waypoint' | 'obstacle'
  labelDirection?: 'top' | 'right' | 'bottom' | 'left' | 'center'
  labelOffset?: [number, number]
  iconUrl?: string
  status?: GeoMapMarkerStatus | string
  markerType?: 'vehicle' | 'pickup' | 'dropoff' | 'express' | 'charging' | 'idle' | 'target' | 'swap' | 'warehouse' | 'slot'
  selected?: boolean
  showLabel?: boolean
  aggregatedCount?: number
  aggregatedLabels?: string[]
}

export interface GeoMapPolygon {
  id: string | number
  path?: [number, number][]
  points?: GeoPointInput[]
  color?: string
  strokeColor?: string
  fillColor?: string
  strokeWeight?: number
  fillOpacity?: number
  lineDash?: number[]
  zIndex?: number
}

export interface GeoMapPolyline {
  id: string | number
  path?: [number, number][]
  points?: GeoPointInput[]
  color?: string
  strokeColor?: string
  strokeWeight?: number
  strokeOpacity?: number
  lineDash?: number[]
  zIndex?: number
}

export interface GeoMapCircle {
  id: string | number
  center?: GeoPointInput
  lng?: number
  lat?: number
  radiusMeters: number
  color?: string
  strokeColor?: string
  fillColor?: string
  strokeWeight?: number
  fillOpacity?: number
  zIndex?: number
}

/** 统一地图 Provider 初始化参数。 */
export interface GeoMapProviderInitOptions {
  el: HTMLElement
  center?: LngLat
  zoom?: number
  onMapClick?: (pt: LngLat) => void
  onMarkerDrag?: (id: string | number, pt: LngLat) => void
}

/** 统一地图适配器接口（高德 / Leaflet 离线底图共用）。 */
export interface GeoMapProvider {
  readonly id: 'amap' | 'leaflet'
  init(options: GeoMapProviderInitOptions): Promise<void>
  updateMarkers(markers: GeoMapMarker[]): void
  setPolylines(polylines: GeoMapPolyline[]): void
  setPolygons(polygons: GeoMapPolygon[]): void
  setCircles(circles: GeoMapCircle[]): void
  setView(center: LngLat, zoom?: number): void
  fitBounds(points: LngLat[]): void
  resize(): void
  destroy(): void
}

export interface GeoMapInitOptions {
  container: HTMLElement
  center: [number, number]
  zoom: number
  onMarkerClick?: (marker: GeoMapMarker) => void
}

/** 供体地图句柄类型，保留导出兼容。 */
export interface GeoMapHandle {
  destroy(): void
  setCenter(center: [number, number]): void
  setZoom(zoom: number): void
  setMarkers(markers: GeoMapMarker[], options?: { fitView?: boolean }): void
  setPolygons(polygons: GeoMapPolygon[]): void
  setPolylines(polylines: GeoMapPolyline[]): void
  setCircles(circles: GeoMapCircle[]): void
  fitViewToPoints(points: [number, number][], padding?: number[]): void
  resize(): void
}

export interface MapProvider {
  readonly id: MapProviderId
  isAvailable(): boolean
  createMap(options: GeoMapInitOptions): Promise<GeoMapHandle>
}
