<!-- Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/maps/ (地图组件封装参考) | License: MIT | 说明: 基于上游源码迁移并适配 -->
<template>
  <div class="vehicle-geo-map" :data-map-provider="actualProvider">
    <div ref="mapEl" class="map-canvas" :style="{ height }"></div>
    <div
      v-if="actualProvider"
      class="map-provider-badge"
      :title="fallbackReason || (actualProvider === 'amap' ? '高德 JS API 底图' : '本地离线底图')"
    >
      {{ actualProvider === 'amap' ? '高德地图' : 'Leaflet 本地离线底图' }}
    </div>
    <div v-if="pickMode" class="map-pick-hint">选点模式：点击地图拾取经纬度</div>
    <div class="map-legend">
      <span><i style="background: #16a34a"></i>正常轨迹</span>
      <span><i style="background: #dc2626"></i>告警轨迹</span>
      <span><i style="background: #2563eb"></i>手动轨迹</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * VehicleGeoMap：车辆/点位/轨迹通用地图组件。
 * 支持高德在线底图与 Leaflet 本地离线底图自动降级；对外坐标统一 { lng, lat }，内部兼容 [lng, lat] 元组。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createGeoMapProvider } from '@/utils/mapProviders'
import type {
  GeoMapMarker,
  GeoMapPolygon,
  GeoMapPolyline,
  GeoMapProvider,
  LngLat,
} from '@/types/map'

interface Props {
  markers?: GeoMapMarker[]
  polylines?: GeoMapPolyline[]
  polygons?: GeoMapPolygon[]
  height?: string
  followVehicle?: boolean
  pickMode?: boolean
  mapMode?: 'auto' | 'amap' | 'leaflet'
}

const props = withDefaults(defineProps<Props>(), {
  markers: () => [],
  polylines: () => [],
  polygons: () => [],
  height: '420px',
  followVehicle: false,
  pickMode: false,
  mapMode: 'auto',
})

const emit = defineEmits<{
  'map-click': [point: LngLat]
  'marker-drag': [id: string | number, point: LngLat]
  'provider-change': [actual: 'amap' | 'leaflet', reason?: string]
}>()

const mapEl = ref<HTMLDivElement | null>(null)
const actualProvider = ref<'' | 'amap' | 'leaflet'>('')
const fallbackReason = ref<string | undefined>(undefined)

let provider: GeoMapProvider | null = null
let resizeObserver: ResizeObserver | null = null
let disposed = false

/** 坐标归一化：兼容 `{ lng, lat }` 对象与 `[lng, lat]` 元组。 */
function normalizePoint(raw: unknown): LngLat {
  if (Array.isArray(raw)) {
    return { lng: Number(raw[0]) || 0, lat: Number(raw[1]) || 0 }
  }
  const obj = (raw ?? {}) as { lng?: number; lat?: number; position?: [number, number] }
  if (typeof obj.lng === 'number' && typeof obj.lat === 'number') {
    return { lng: obj.lng, lat: obj.lat }
  }
  const p = obj.position ?? [0, 0]
  return { lng: p[0], lat: p[1] }
}

function renderOverlays() {
  if (!provider) return
  const normalizedMarkers = props.markers.map((m) => {
    const pt = normalizePoint(typeof m.lng === 'number' ? m : m.position)
    return { ...m, lng: pt.lng, lat: pt.lat }
  })
  provider.updateMarkers(normalizedMarkers)
  provider.setPolylines(
    props.polylines.map((p) => ({
      ...p,
      points: (p.points ?? p.path ?? []).map(normalizePoint),
    })),
  )
  provider.setPolygons(
    props.polygons.map((p) => ({
      ...p,
      points: (p.points ?? p.path ?? []).map(normalizePoint),
    })),
  )
  if (props.followVehicle) {
    const vehicle = normalizedMarkers.find((m) => m.kind === 'vehicle' || (!m.kind && m.markerType === 'vehicle'))
    if (vehicle) provider.setView({ lng: vehicle.lng, lat: vehicle.lat })
  }
}

async function initMap() {
  const el = mapEl.value
  if (!el) return
  const preferred: 'amap' | 'leaflet' =
    props.mapMode === 'auto'
      ? (import.meta.env.VITE_MAP_PROVIDER === 'leaflet' ? 'leaflet' : 'amap')
      : props.mapMode
  const res = await createGeoMapProvider({
    preferred,
    amapKey: import.meta.env.VITE_AMAP_KEY as string | undefined,
    amapSecurityCode: import.meta.env.VITE_AMAP_SECURITY_CODE as string | undefined,
    el,
    onMapClick: (pt) => {
      if (props.pickMode) emit('map-click', pt)
    },
    onMarkerDrag: (id, pt) => emit('marker-drag', id, pt),
  })
  if (disposed) {
    res.provider.destroy()
    return
  }
  provider = res.provider
  actualProvider.value = res.actualProvider
  fallbackReason.value = res.fallbackReason
  renderOverlays()
  res.provider.resize()
  emit('provider-change', res.actualProvider, res.fallbackReason)
}

/** 移动到指定经纬度（可选缩放级别）。 */
function flyTo(point: LngLat, zoom?: number) {
  provider?.setView(point, zoom)
}

/** 强制重绘覆盖物并触发尺寸重排。 */
function refresh() {
  renderOverlays()
  provider?.resize()
}

/** 获取当前实际生效的底图类型。 */
function getActualProvider(): 'amap' | 'leaflet' {
  return actualProvider.value === 'amap' ? 'amap' : 'leaflet'
}

watch(() => props.markers, renderOverlays, { deep: true })
watch(() => props.polylines, renderOverlays, { deep: true })
watch(() => props.polygons, renderOverlays, { deep: true })
watch(() => props.followVehicle, renderOverlays)

onMounted(() => {
  initMap().catch((err) => {
    console.error('[VehicleGeoMap] 地图初始化失败', err)
  })
  if (mapEl.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => provider?.resize())
    resizeObserver.observe(mapEl.value)
  }
})

onBeforeUnmount(() => {
  disposed = true
  resizeObserver?.disconnect()
  resizeObserver = null
  provider?.destroy()
  provider = null
})

defineExpose({ flyTo, refresh, getActualProvider })
</script>

<style scoped lang="scss">
.vehicle-geo-map {
  position: relative;
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
  background: #e8eef2;

  .map-canvas {
    width: 100%;
    background: #e8eef2;
  }

  .map-provider-badge {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 1200;
    padding: 3px 8px;
    font-size: 11px;
    line-height: 18px;
    color: #374151;
    background: rgba(255, 255, 255, 0.9);
    border: 1px solid #e5e7eb;
    border-radius: 4px;
    pointer-events: none;
  }

  .map-pick-hint {
    position: absolute;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1200;
    padding: 3px 10px;
    font-size: 12px;
    color: #1d4ed8;
    background: rgba(239, 246, 255, 0.95);
    border-radius: 4px;
    pointer-events: none;
  }

  .map-legend {
    position: absolute;
    bottom: 8px;
    left: 10px;
    z-index: 1200;
    display: flex;
    gap: 10px;
    padding: 2px 8px;
    font-size: 11px;
    color: #6b7280;
    background: rgba(255, 255, 255, 0.82);
    border-radius: 4px;
    pointer-events: none;

    span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    i {
      display: inline-block;
      width: 10px;
      height: 3px;
      border-radius: 2px;
    }
  }
}
</style>
