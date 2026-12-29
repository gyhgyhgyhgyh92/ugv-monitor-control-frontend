/**
 * 本机定位与地图显示层平移映射工具（纯函数可单测）。
 * 优先读 Windows WinRT 本机定位桥（WGS-84 米级精度），未运行时回退高德 CitySearch IP 城市定位；
 * 不调用浏览器 geolocation、不弹权限框。
 */
import type { LngLat } from '@/types/map'
import { gcj02ToWgs84 } from '@/utils/coordTransform'

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string }
  }
}

export interface PcIpLocation {
  city: string
  originGcj: LngLat
  originWgs: LngLat
}

function numOfPoint(v: any, axis: 'lng' | 'lat'): number {
  if (!v) return NaN
  if (typeof v[axis] === 'number') return v[axis]
  const getter = axis === 'lng' ? v.getLng : v.getLat
  if (typeof getter === 'function') return Number(getter.call(v))
  if (Array.isArray(v)) return Number(axis === 'lng' ? v[0] : v[1])
  return NaN
}

/** 解析高德 CitySearch 的 bounds（支持 "swLng,swLat;neLng,neLat"、"lng1,lat1,lng2,lat2" 或 Bounds 对象），返回矩形中心经纬度。 */
export function parseBoundsCenter(bounds: unknown): LngLat | null {
  if (!bounds) return null
  let aLng = NaN, aLat = NaN, bLng = NaN, bLat = NaN

  if (typeof bounds === 'string') {
    const parts = bounds.split(/[;,]/).map((s) => Number(s.trim()))
    if (parts.length !== 4) return null
    ;[aLng, aLat, bLng, bLat] = parts
  } else {
    const b = bounds as any
    const sw = typeof b.getSouthWest === 'function' ? b.getSouthWest() : (b.southWest ?? b.southwest ?? b.sw)
    const ne = typeof b.getNorthEast === 'function' ? b.getNorthEast() : (b.northEast ?? b.northeast ?? b.ne)
    if (sw && ne) {
      aLng = numOfPoint(sw, 'lng'); aLat = numOfPoint(sw, 'lat')
      bLng = numOfPoint(ne, 'lng'); bLat = numOfPoint(ne, 'lat')
    } else {
      return null
    }
  }

  if (![aLng, aLat, bLng, bLat].every(Number.isFinite)) return null
  const lng = (Math.min(aLng, bLng) + Math.max(aLng, bLng)) / 2
  const lat = (Math.min(aLat, bLat) + Math.max(aLat, bLat)) / 2
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return null
  return { lng, lat }
}

/** 计算把原始锚点映射到本机经纬度所需的平移偏移量（只算一次，后续保持固定）。 */
export function computeShiftForAnchor(rawAnchor: LngLat, pcOrigin: LngLat): LngLat {
  return { lng: pcOrigin.lng - rawAnchor.lng, lat: pcOrigin.lat - rawAnchor.lat }
}

/** 对单个显示点应用平移偏移（刚性平移，不改变相对距离与轨迹形状）。 */
export function shiftPoint(point: LngLat, shift: LngLat): LngLat {
  return { lng: point.lng + shift.lng, lat: point.lat + shift.lat }
}

export function isValidGps(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && (Math.abs(lng) > 1e-4 || Math.abs(lat) > 1e-4)
}

export interface PcBridgeLocation {
  lng: number
  lat: number
  accuracy: number | null
  source: string
}

/** 解析本机 WinRT 定位桥的 JSON 响应（纯函数，非 ok 或越界坐标返回 null）。 */
export function parseBridgePayload(payload: unknown): PcBridgeLocation | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  if (p.ok === false) return null
  const lng = Number(p.lng)
  const lat = Number(p.lat)
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null
  const acc = Number(p.accuracy)
  const accuracy = Number.isFinite(acc) && acc > 0 ? acc : null
  return { lng, lat, accuracy, source: typeof p.source === 'string' ? p.source : '' }
}

export interface PcPreciseOrigin {
  originWgs: LngLat
  method: 'winrt-bridge' | 'amap-ip'
  accuracy: number | null
  source: string
  city: string
}

function getPcLocatorBase(): string {
  return ((import.meta.env.VITE_LOCAL_LOCATOR_URL as string | undefined) || 'http://192.168.88.1:18765').replace(/\/+$/, '')
}

/** 网页活跃期间定期给本机定位桥发轻量心跳（防止无网页时桥做定位查询）；返回停止函数。 */
export function startPcLocationHeartbeat(intervalMs = 5000): () => void {
  let stopped = false
  const ping = () => {
    if (stopped) return
    fetch(`${getPcLocatorBase()}/ping`, { signal: AbortSignal.timeout(2500) }).catch(() => {})
  }
  ping()
  const timer = setInterval(ping, intervalMs)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

/** 优先读取本机 WinRT 定位桥（WGS-84 精确坐标，休眠唤醒时给足冷启动时间）；桥未运行时回退高德 IP 城市级定位。 */
export async function locatePcPrecise(timeoutMs = 12000): Promise<PcPreciseOrigin | null> {
  const base = getPcLocatorBase()
  try {
    const res = await fetch(`${base}/location`, { signal: AbortSignal.timeout(timeoutMs) })
    if (res.ok) {
      const parsed = parseBridgePayload(await res.json())
      if (parsed) {
        return { originWgs: { lng: parsed.lng, lat: parsed.lat }, method: 'winrt-bridge', accuracy: parsed.accuracy, source: parsed.source, city: '' }
      }
    }
  } catch {
    // 定位桥未启动或不可达时静默回退 IP 定位
  }
  const ipRes = await locatePcByAmapIp()
  if (!ipRes) return null
  return { originWgs: ipRes.originWgs, method: 'amap-ip', accuracy: null, source: 'IP', city: ipRes.city }
}

/**
 * 仅用高德 IP 定位获取本机城市中心坐标（内部 GCJ-02 转 WGS-84 供统一地图组件使用）。
 * 无 Key、超时、非 complete 回调或解析失败均返回 null，不抛错、不弹权限框。
 */
export async function locatePcByAmapIp(timeoutMs = 6000): Promise<PcIpLocation | null> {
  const key = import.meta.env.VITE_AMAP_KEY as string | undefined
  if (!key) return null
  const securityCode = import.meta.env.VITE_AMAP_SECURITY_CODE as string | undefined
  if (securityCode) window._AMapSecurityConfig = { securityJsCode: securityCode }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const work = (async (): Promise<PcIpLocation | null> => {
      const loaderMod: any = await import('@amap/amap-jsapi-loader')
      const AMapLoader = loaderMod.default?.load ? loaderMod.default : loaderMod
      const AMap: any = await AMapLoader.load({ key, version: '2.0', plugins: ['AMap.CitySearch'] })
      if (typeof AMap.CitySearch !== 'function' && typeof AMap.plugin === 'function') {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('CitySearch 插件加载超时')), 5000)
          AMap.plugin('AMap.CitySearch', () => {
            clearTimeout(t)
            resolve()
          })
        })
      }
      if (typeof AMap.CitySearch !== 'function') return null

      return await new Promise<PcIpLocation | null>((resolve) => {
        try {
          const citySearch = new AMap.CitySearch()
          citySearch.getLocalCity((status: string, result: any) => {
            if (status !== 'complete' || !result) return resolve(null)
            const gcj = parseBoundsCenter(result.bounds)
            if (!gcj) return resolve(null)
            const [wLng, wLat] = gcj02ToWgs84(gcj.lng, gcj.lat)
            const cityName = typeof result.city === 'string' && result.city
              ? result.city
              : (typeof result.province === 'string' ? result.province : '')
            resolve({ city: cityName, originGcj: gcj, originWgs: { lng: wLng, lat: wLat } })
          })
        } catch {
          resolve(null)
        }
      })
    })()
    work.catch(() => {})
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs)
    })
    return await Promise.race([work, timeout])
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}
