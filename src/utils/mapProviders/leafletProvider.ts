// Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/maps/providers/LeafletProvider.ts | License: MIT | 说明: 基于上游源码迁移并适配（改为纯离线本地底图 + Canvas 网格，无外部瓦片请求）

import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type {
  GeoMapCircle,
  GeoMapMarker,
  GeoMapPolygon,
  GeoMapPolyline,
  GeoMapProvider,
  GeoMapProviderInitOptions,
  LngLat,
} from '../../types/map'

const ORIGIN_LAT = 31.2304
const ORIGIN_LNG = 121.4737

function markerPos(item: GeoMapMarker): LngLat {
  if (typeof item.lng === 'number' && typeof item.lat === 'number') return { lng: item.lng, lat: item.lat }
  const p = item.position ?? [ORIGIN_LNG, ORIGIN_LAT]
  return { lng: p[0], lat: p[1] }
}

function toLatLng(p: { lng: number; lat: number } | [number, number]): [number, number] {
  // 输入统一为 [lng, lat] 口径，Leaflet 需要 [lat, lng]
  return Array.isArray(p) ? [p[1], p[0]] : [p.lat, p.lng]
}

/** 生成车辆/起终点/途经点/障碍点 divIcon HTML（车辆箭头随 heading 顺时针旋转）。 */
function markerHtml(item: GeoMapMarker, waypointSeq: number): string {
  const color = item.color
  const labelHtml = item.label && item.showLabel !== false
    ? `<div style="position:absolute;top:36px;left:50%;transform:translateX(-50%);white-space:nowrap;font-size:11px;line-height:16px;padding:0 4px;border-radius:3px;background:rgba(255,255,255,0.88);color:#1f2937;box-shadow:0 1px 2px rgba(0,0,0,0.12);pointer-events:none;">${escapeHtml(item.label)}</div>`
    : ''
  let inner: string
  if (item.kind === 'start' || (!item.kind && item.markerType === 'pickup')) {
    inner = `<div style="width:32px;height:32px;border-radius:50%;background:${color || '#16a34a'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:14px;">起</div>`
  } else if (item.kind === 'end' || (!item.kind && item.markerType === 'dropoff')) {
    inner = `<div style="width:32px;height:32px;border-radius:50%;background:${color || '#dc2626'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:14px;">终</div>`
  } else if (item.kind === 'waypoint') {
    inner = `<div style="width:28px;height:28px;margin:4px;border-radius:50%;background:${color || '#f59e0b'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:13px;">${waypointSeq}</div>`
  } else if (item.kind === 'obstacle') {
    inner = `<div style="width:26px;height:26px;margin:5px;border-radius:6px;background:${color || '#6b7280'};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:13px;">!</div>`
  } else {
    const heading = item.heading ?? 0
    inner = `<div style="width:36px;height:36px;border-radius:50%;background:${color || '#2563eb'};border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;"><svg width="22" height="22" viewBox="0 0 24 24" style="transform: rotate(${heading}deg);"><path d="M12 2 L20 20 L12 15.5 L4 20 Z" fill="#ffffff"/></svg></div>`
  }
  return `<div style="position:relative;width:36px;height:36px;">${inner}${labelHtml}</div>`
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string))
}

/** 创建 Leaflet 本地离线底图 Provider（零外部瓦片请求）。 */
export function createLeafletProvider(): GeoMapProvider {
  let map: L.Map | null = null
  let initOptions: GeoMapProviderInitOptions | null = null
  const markerEntries = new Map<string | number, { marker: L.Marker; html: string; draggable: boolean }>()
  const polylineLayers = new Map<string | number, L.Polyline>()
  const polygonLayers = new Map<string | number, L.Polygon>()
  const circleLayers = new Map<string | number, L.Circle>()

  return {
    id: 'leaflet',
    async init(options: GeoMapProviderInitOptions) {
      initOptions = options
      const center = options.center ?? { lng: ORIGIN_LNG, lat: ORIGIN_LAT }
      options.el.style.backgroundColor = '#e8eef2'
      const instance = L.map(options.el, {
        center: [center.lat, center.lng],
        zoom: options.zoom ?? 18,
        zoomControl: true,
        attributionControl: false,
      })
      map = instance
      options.el.style.isolation = 'isolate'

      const gridPane = instance.createPane('offlineGrid')
      gridPane.style.zIndex = '405'
      gridPane.style.pointerEvents = 'none'

      const overlayBounds = L.latLngBounds(
        [ORIGIN_LAT - 0.003, ORIGIN_LNG - 0.0035],
        [ORIGIN_LAT + 0.003, ORIGIN_LNG + 0.0035],
      )
      L.imageOverlay('/map-offline/campus-base.png', overlayBounds, { interactive: false }).addTo(instance)

      // Canvas 绘制经纬网格线与坐标文字（纯离线，无任何瓦片网络请求）
      const GridLayer = L.GridLayer.extend({
        createTile(coords: L.Coords) {
          const tileSize = 256
          const canvas = document.createElement('canvas')
          canvas.width = tileSize
          canvas.height = tileSize
          const ctx = canvas.getContext('2d')
          if (!ctx) return canvas
          const nw = instance.unproject(L.point(coords.x * tileSize, coords.y * tileSize), coords.z)
          const se = instance.unproject(L.point((coords.x + 1) * tileSize, (coords.y + 1) * tileSize), coords.z)
          const step = 0.001 // 约 100m 经纬网格间距
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)'
          ctx.fillStyle = '#64748b'
          ctx.lineWidth = 1
          ctx.font = '9px sans-serif'
          for (let lng = Math.ceil(nw.lng / step) * step; lng < se.lng; lng += step) {
            const x = instance.project(L.latLng(nw.lat, lng), coords.z).x - coords.x * tileSize
            ctx.beginPath()
            ctx.moveTo(Math.round(x) + 0.5, 0)
            ctx.lineTo(Math.round(x) + 0.5, tileSize)
            ctx.stroke()
            if (Math.abs(Math.round(lng / step)) % 2 === 0) {
              ctx.fillText(lng.toFixed(3), Math.round(x) + 2, 11)
            }
          }
          for (let lat = Math.ceil(se.lat / step) * step; lat < nw.lat; lat += step) {
            const y = instance.project(L.latLng(lat, nw.lng), coords.z).y - coords.y * tileSize
            ctx.beginPath()
            ctx.moveTo(0, Math.round(y) + 0.5)
            ctx.lineTo(tileSize, Math.round(y) + 0.5)
            ctx.stroke()
            if (Math.abs(Math.round(lat / step)) % 2 === 0) {
              ctx.fillText(lat.toFixed(3), 3, Math.round(y) - 3)
            }
          }
          return canvas
        },
      })
      const GridLayerCtor = GridLayer as unknown as new (opts: { tileSize: number; pane: string }) => L.GridLayer
      new GridLayerCtor({ tileSize: 256, pane: 'offlineGrid' }).addTo(instance)

      // 园区环路/主干路网折线参考（静态离线示意）
      const loopRect: [number, number][] = [
        [ORIGIN_LNG - 0.0024, ORIGIN_LAT - 0.0018],
        [ORIGIN_LNG + 0.0024, ORIGIN_LAT - 0.0018],
        [ORIGIN_LNG + 0.0024, ORIGIN_LAT + 0.0018],
        [ORIGIN_LNG - 0.0024, ORIGIN_LAT + 0.0018],
        [ORIGIN_LNG - 0.0024, ORIGIN_LAT - 0.0018],
      ]
      const roadLoops: [number, number][][] = [
        loopRect.map((p) => toLatLng(p)),
        [toLatLng([ORIGIN_LNG - 0.0024, ORIGIN_LAT]), toLatLng([ORIGIN_LNG + 0.0024, ORIGIN_LAT])],
        [toLatLng([ORIGIN_LNG, ORIGIN_LAT - 0.0018]), toLatLng([ORIGIN_LNG, ORIGIN_LAT + 0.0018])],
      ]
      roadLoops.forEach((latlngs) => {
        L.polyline(latlngs, { color: '#ffffff', weight: 8, opacity: 0.9, interactive: false }).addTo(instance)
        L.polyline(latlngs, { color: '#cbd5e1', weight: 1, dashArray: '4,4', interactive: false }).addTo(instance)
      })

      instance.on('click', (e: L.LeafletMouseEvent) => {
        initOptions?.onMapClick?.({ lng: e.latlng.lng, lat: e.latlng.lat })
      })
    },
    updateMarkers(markers: GeoMapMarker[]) {
      if (!map) return
      const alive = new Set<string | number>()
      let wpSeq = 0
      for (const item of markers) {
        const pos = markerPos(item)
        if (item.kind === 'waypoint') wpSeq += 1
        const html = markerHtml(item, wpSeq)
        const draggable = !!item.draggable
        const ll: [number, number] = [pos.lat, pos.lng]
        alive.add(item.id)
        const existing = markerEntries.get(item.id)
        if (!existing) {
          const marker = L.marker(ll, {
            icon: L.divIcon({ className: '', html, iconSize: [36, 36], iconAnchor: [18, 18] }),
            draggable,
            title: item.label ?? String(item.id),
          }).addTo(map)
          marker.on('dragend', () => {
            const p = marker.getLatLng()
            initOptions?.onMarkerDrag?.(item.id, { lng: p.lng, lat: p.lat })
          })
          markerEntries.set(item.id, { marker, html, draggable })
          continue
        }
        existing.marker.setLatLng(ll)
        if (existing.html !== html) {
          existing.marker.setIcon(L.divIcon({ className: '', html, iconSize: [36, 36], iconAnchor: [18, 18] }))
          existing.html = html
        }
        if (existing.draggable !== draggable) {
          if (draggable) existing.marker.dragging?.enable()
          else existing.marker.dragging?.disable()
          existing.draggable = draggable
        }
      }
      markerEntries.forEach((entry, id) => {
        if (alive.has(id)) return
        entry.marker.remove()
        markerEntries.delete(id)
      })
    },
    setPolylines(polylines: GeoMapPolyline[]) {
      if (!map) return
      const alive = new Set<string | number>()
      for (const item of polylines) {
        alive.add(item.id)
        const latlngs = (item.points ?? item.path ?? []).map(toLatLng)
        const style: L.PolylineOptions = {
          color: item.color ?? item.strokeColor ?? '#2563eb',
          weight: item.strokeWeight ?? 4,
          opacity: item.strokeOpacity ?? 0.85,
          dashArray: item.lineDash?.length ? item.lineDash.join(',') : undefined,
        }
        const existing = polylineLayers.get(item.id)
        if (existing) {
          existing.setLatLngs(latlngs)
          existing.setStyle(style)
        } else {
          polylineLayers.set(item.id, L.polyline(latlngs, style).addTo(map))
        }
      }
      polylineLayers.forEach((layer, id) => {
        if (alive.has(id)) return
        layer.remove()
        polylineLayers.delete(id)
      })
    },
    setPolygons(polygons: GeoMapPolygon[]) {
      if (!map) return
      const alive = new Set<string | number>()
      for (const item of polygons) {
        alive.add(item.id)
        const latlngs = (item.points ?? item.path ?? []).map(toLatLng)
        const style: L.PolylineOptions = {
          color: item.color ?? item.strokeColor ?? '#67C587',
          weight: item.strokeWeight ?? 2,
          fillColor: item.fillColor ?? item.color ?? item.strokeColor ?? '#67C587',
          fillOpacity: item.fillOpacity ?? 0.2,
          dashArray: item.lineDash?.length ? item.lineDash.join(',') : undefined,
        }
        const existing = polygonLayers.get(item.id)
        if (existing) {
          existing.setLatLngs(latlngs)
          existing.setStyle(style)
        } else {
          polygonLayers.set(item.id, L.polygon(latlngs, style).addTo(map))
        }
      }
      polygonLayers.forEach((layer, id) => {
        if (alive.has(id)) return
        layer.remove()
        polygonLayers.delete(id)
      })
    },
    setCircles(circles: GeoMapCircle[]) {
      if (!map) return
      const alive = new Set<string | number>()
      for (const item of circles) {
        alive.add(item.id)
        const center: LngLat = item.center
          ? (Array.isArray(item.center) ? { lng: item.center[0], lat: item.center[1] } : item.center)
          : { lng: item.lng ?? ORIGIN_LNG, lat: item.lat ?? ORIGIN_LAT }
        const style: L.CircleMarkerOptions = {
          radius: item.radiusMeters,
          color: item.color ?? item.strokeColor ?? '#2563eb',
          weight: item.strokeWeight ?? 1,
          fillColor: item.fillColor ?? item.color ?? '#2563eb',
          fillOpacity: item.fillOpacity ?? 0.15,
        }
        const existing = circleLayers.get(item.id)
        if (existing) {
          existing.setLatLng([center.lat, center.lng])
          existing.setRadius(item.radiusMeters)
          existing.setStyle(style)
        } else {
          circleLayers.set(item.id, L.circle([center.lat, center.lng], style).addTo(map))
        }
      }
      circleLayers.forEach((layer, id) => {
        if (alive.has(id)) return
        layer.remove()
        circleLayers.delete(id)
      })
    },
    setView(center: LngLat, zoom?: number) {
      map?.setView([center.lat, center.lng], zoom ?? map.getZoom())
    },
    fitBounds(points: LngLat[]) {
      if (!map || !points.length) return
      if (points.length === 1) {
        map.setView([points[0].lat, points[0].lng], 17)
        return
      }
      map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [60, 60], maxZoom: 19 })
    },
    resize() {
      map?.invalidateSize()
    },
    destroy() {
      markerEntries.clear()
      polylineLayers.clear()
      polygonLayers.clear()
      circleLayers.clear()
      map?.remove()
      map = null
    },
  }
}
