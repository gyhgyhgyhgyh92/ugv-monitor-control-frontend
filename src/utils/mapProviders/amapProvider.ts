// Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/maps/amapProvider.ts, front/src/maps/amapAuth.ts | License: MIT | 说明: 基于上游源码迁移并适配

import type {
  GeoMapCircle,
  GeoMapMarker,
  GeoMapPolygon,
  GeoMapPolyline,
  GeoMapProvider,
  GeoMapProviderInitOptions,
  LngLat,
} from '../../types/map'
import { wgs84ToGcj02, gcj02ToWgs84 } from '../coordTransform'

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string }
  }
}

/** Hostname hints for Amap JS API domain whitelist (Web端). */
export function getAmapWhitelistHosts(): string[] {
  const { hostname, host } = window.location
  const hosts = new Set<string>()
  if (hostname) hosts.add(hostname)
  if (host && host !== hostname) hosts.add(host)
  return [...hosts]
}

export function formatAmapDomainAuthError(reason = 'INVALID_USER_DOMAIN'): string {
  const hosts = getAmapWhitelistHosts()
  const hostList = hosts.map((item) => `「${item}」`).join('、')
  return `高德域名未授权（${reason}）：请在控制台 → 应用管理 → Key 设置 →「Web端(JS API)」域名白名单中加入 ${hostList}，保存后等待 1–2 分钟再刷新。`
}

type AmapMapLike = {
  on: (event: string, handler: () => void) => void
  off?: (event: string, handler: () => void) => void
}

/** 等待高德底图 complete 或捕获 Key/域名鉴权失败（超时抛错触发降级）。 */
export function waitForAmapAuth(map: AmapMapLike, container: HTMLElement, timeoutMs = 8000): Promise<void> {
  const host = window.location.hostname
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      window.clearTimeout(timer)
      console.error = originalConsoleError
      map.off?.('complete', onComplete)
    }
    const finishOk = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const finishErr = (message: string) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(message))
    }
    const onConsoleError = (...args: unknown[]) => {
      const text = args.map(String).join(' ')
      if (text.includes('INVALID_USER_DOMAIN')) {
        finishErr(formatAmapDomainAuthError('INVALID_USER_DOMAIN'))
        return
      }
      if (text.includes('INVALID_USER_KEY') || text.includes('INVALID_USER_SCODE')) {
        finishErr(`高德 Key 或安全密钥无效，请核对 Key 与安全密钥（当前站点：${host}）`)
      }
    }
    const originalConsoleError = console.error
    console.error = (...args: unknown[]) => {
      onConsoleError(...args)
      originalConsoleError.apply(console, args as Parameters<typeof console.error>)
    }
    const onComplete = () => finishOk()
    map.on('complete', onComplete)
    const timer = window.setTimeout(() => {
      if (container.querySelector('.amap-layer') != null) finishOk()
      else finishErr(formatAmapDomainAuthError('MAP_LOAD_TIMEOUT'))
    }, timeoutMs)
  })
}

type AMapOverlay = { setMap: (map: unknown | null) => void }

// 以下两个绘制坐标函数仅在传给高德 API 前调用，把上游 WGS-84 坐标纠偏到 GCJ-02（高德火星坐标系）
function pointOfMarker(item: GeoMapMarker): [number, number] {
  const raw = typeof item.lng === 'number' && typeof item.lat === 'number' ? [item.lng, item.lat] : (item.position ?? [121.4737, 31.2304])
  return wgs84ToGcj02(raw[0], raw[1])
}

function toTuple(p: { lng: number; lat: number } | [number, number]): [number, number] {
  const raw = Array.isArray(p) ? p : [p.lng, p.lat]
  return wgs84ToGcj02(raw[0], raw[1])
}

/**
 * 创建高德地图 Provider（通过参数传入 Key，不在模块顶层抛错）。
 * 初始化失败/鉴权失败会 reject，由上层工厂自动降级 Leaflet。
 */
export async function createAmapProvider(options: {
  key: string
  securityCode?: string
}): Promise<GeoMapProvider> {
  if (!options.key) throw new Error('未配置高德 Key')
  if (options.securityCode) {
    window._AMapSecurityConfig = { securityJsCode: options.securityCode }
  }
  const loaderMod: any = await import('@amap/amap-jsapi-loader')
  const AMapLoader = loaderMod.default?.load ? loaderMod.default : loaderMod
  const AMap: any = await AMapLoader.load({
    key: options.key,
    version: '2.0',
    plugins: ['AMap.Scale'],
  })

  let map: any = null
  let initOptions: GeoMapProviderInitOptions | null = null
  const markerEntries = new Map<string | number, { overlay: any; item: GeoMapMarker }>()
  let polygons: AMapOverlay[] = []
  let polylines: AMapOverlay[] = []
  let circles: AMapOverlay[] = []

  const clear = (overlays: AMapOverlay[]) => {
    overlays.forEach((overlay) => overlay.setMap(null))
    overlays.length = 0
  }

  const markerOptions = (item: GeoMapMarker) => {
    const markerSize = item.selected ? 44 : 36
    const opts: Record<string, unknown> = {
      position: pointOfMarker(item),
      title: item.label ?? String(item.id),
      angle: item.heading ?? 0,
      draggable: !!item.draggable,
      cursor: item.draggable ? 'move' : 'pointer',
      offset: new AMap.Pixel(-markerSize / 2, -markerSize / 2),
      zIndex: item.selected ? 180 : item.kind === 'vehicle' || item.markerType === 'vehicle' ? 160 : 140,
    }
    if (item.iconUrl) {
      opts.icon = new AMap.Icon({
        image: item.iconUrl,
        size: new AMap.Size(markerSize, markerSize),
        imageSize: new AMap.Size(markerSize, markerSize),
      })
    } else if (item.color) {
      opts.icon = new AMap.Icon({
        image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="${item.color}" stroke="#fff" stroke-width="3"/><path d="M16 7 L22 21 L16 17 L10 21 Z" fill="#fff"/></svg>`)}`,
        size: new AMap.Size(32, 32),
        imageSize: new AMap.Size(32, 32),
      })
    }
    if (item.label && item.showLabel !== false) {
      opts.label = {
        content: item.label,
        direction: item.labelDirection ?? 'top',
        offset: new AMap.Pixel(item.labelOffset?.[0] ?? 0, item.labelOffset?.[1] ?? -8),
      }
    }
    return opts
  }

  const bindMarkerEvents = (marker: any, id: string | number) => {
    marker.on('dragend', (e: any) => {
      const pos = e.target.getPosition()
      // 高德回调返回 GCJ-02，反算回 WGS-84 再交给业务层，保证 Leaflet 与后端坐标基准不变
      const [lng, lat] = gcj02ToWgs84(pos.getLng(), pos.getLat())
      initOptions?.onMarkerDrag?.(id, { lng, lat })
    })
  }

  return {
    id: 'amap',
    async init(opts: GeoMapProviderInitOptions) {
      initOptions = opts
      const center = opts.center ?? { lng: 121.4737, lat: 31.2304 }
      map = new AMap.Map(opts.el, {
        zoom: opts.zoom ?? 16,
        center: wgs84ToGcj02(center.lng, center.lat),
        viewMode: '2D',
        mapStyle: 'amap://styles/normal',
      })
      try {
        map.addControl(new AMap.Scale())
      } catch {
        // 比例尺插件缺失不影响地图主体使用
      }
      map.on('click', (e: any) => {
        const ll = e.lnglat
        const [lng, lat] = gcj02ToWgs84(ll.getLng(), ll.getLat())
        opts.onMapClick?.({ lng, lat })
      })
      await waitForAmapAuth(map, opts.el, 8000)
    },
    updateMarkers(nextMarkers: GeoMapMarker[]) {
      if (!map) return
      const alive = new Set<string | number>()
      for (const item of nextMarkers) {
        alive.add(item.id)
        const pos = pointOfMarker(item)
        const existing = markerEntries.get(item.id)
        if (!existing) {
          const marker = new AMap.Marker(markerOptions(item))
          bindMarkerEvents(marker, item.id)
          marker.setMap(map)
          markerEntries.set(item.id, { overlay: marker, item })
          continue
        }
        existing.overlay.setPosition(pos)
        existing.overlay.setAngle(item.heading ?? 0)
        existing.overlay.setDraggable?.(!!item.draggable)
        existing.overlay.setLabel(item.label && item.showLabel !== false
          ? {
              content: item.label,
              direction: item.labelDirection ?? 'top',
              offset: new AMap.Pixel(item.labelOffset?.[0] ?? 0, item.labelOffset?.[1] ?? -8),
            }
          : null)
        existing.item = item
      }
      markerEntries.forEach((entry, id) => {
        if (alive.has(id)) return
        entry.overlay.setMap(null)
        markerEntries.delete(id)
      })
    },
    setPolylines(nextPolylines: GeoMapPolyline[]) {
      if (!map) return
      clear(polylines)
      polylines = nextPolylines.map((item) => {
        const path = (item.points ?? item.path ?? []).map(toTuple)
        const polyline = new AMap.Polyline({
          path,
          strokeColor: item.color ?? item.strokeColor ?? '#2563eb',
          strokeWeight: item.strokeWeight ?? 4,
          strokeOpacity: item.strokeOpacity ?? 0.85,
          strokeStyle: item.lineDash?.length ? 'dashed' : 'solid',
          strokeDasharray: item.lineDash,
          zIndex: item.zIndex ?? 50,
          showDir: true,
        })
        polyline.setMap(map)
        return polyline as AMapOverlay
      })
    },
    setPolygons(nextPolygons: GeoMapPolygon[]) {
      if (!map) return
      clear(polygons)
      polygons = nextPolygons.map((item) => {
        const path = (item.points ?? item.path ?? []).map(toTuple)
        const polygon = new AMap.Polygon({
          path,
          strokeColor: item.color ?? item.strokeColor ?? '#67C587',
          strokeWeight: item.strokeWeight ?? 2,
          fillColor: item.fillColor ?? 'rgba(103, 197, 135, 0.12)',
          fillOpacity: item.fillOpacity ?? 0.35,
          strokeStyle: item.lineDash?.length ? 'dashed' : 'solid',
          strokeDasharray: item.lineDash,
          zIndex: item.zIndex ?? 10,
        })
        polygon.setMap(map)
        return polygon as AMapOverlay
      })
    },
    setCircles(nextCircles: GeoMapCircle[]) {
      if (!map) return
      clear(circles)
      circles = nextCircles.map((item) => {
        const center = item.center
          ? toTuple(item.center)
          : ([item.lng ?? 121.4737, item.lat ?? 31.2304] as [number, number])
        const circle = new AMap.Circle({
          center,
          radius: item.radiusMeters,
          strokeColor: item.color ?? item.strokeColor ?? 'rgba(100, 149, 237, 0.5)',
          strokeWeight: item.strokeWeight ?? 1,
          fillColor: item.fillColor ?? 'rgba(100, 149, 237, 0.06)',
          fillOpacity: item.fillOpacity ?? 0.2,
          zIndex: item.zIndex ?? 2,
          bubble: true,
        })
        circle.setMap(map)
        return circle as AMapOverlay
      })
    },
    setView(center: LngLat, zoom?: number) {
      if (!map) return
      const gcj = wgs84ToGcj02(center.lng, center.lat)
      if (zoom != null) map.setZoomAndCenter(zoom, gcj)
      else map.setCenter(gcj)
    },
    fitBounds(points: LngLat[]) {
      if (!map || !points.length) return
      if (points.length === 1) {
        map.setZoomAndCenter(17, wgs84ToGcj02(points[0].lng, points[0].lat))
        return
      }
      let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity
      for (const p of points) {
        const [lng, lat] = wgs84ToGcj02(p.lng, p.lat)
        minLng = Math.min(minLng, lng)
        maxLng = Math.max(maxLng, lng)
        minLat = Math.min(minLat, lat)
        maxLat = Math.max(maxLat, lat)
      }
      map.setBounds(new AMap.Bounds([minLng, minLat], [maxLng, maxLat]), false, [60, 60, 60, 60])
    },
    resize() {
      map?.resize?.()
    },
    destroy() {
      markerEntries.forEach((entry) => entry.overlay.setMap(null))
      markerEntries.clear()
      clear(polygons)
      clear(polylines)
      clear(circles)
      map?.destroy?.()
      map = null
    },
  }
}
