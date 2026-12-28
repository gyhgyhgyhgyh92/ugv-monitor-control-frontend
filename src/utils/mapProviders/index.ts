// Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/maps/providers/ (Provider 工厂结构参考) | License: MIT | 说明: 基于上游源码迁移并适配

import type { GeoMapProvider, LngLat } from '../../types/map'
import { createAmapProvider } from './amapProvider'
import { createLeafletProvider } from './leafletProvider'

export type { GeoMapProvider } from '../../types/map'
export { createAmapProvider, createLeafletProvider }

export interface CreateGeoMapProviderOptions {
  preferred: 'amap' | 'leaflet'
  amapKey?: string
  amapSecurityCode?: string
  el: HTMLElement
  onMapClick?: (pt: LngLat) => void
  onMarkerDrag?: (id: string | number, pt: LngLat) => void
}

export interface CreateGeoMapProviderResult {
  provider: GeoMapProvider
  actualProvider: 'amap' | 'leaflet'
  fallbackReason?: string
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>
}

/**
 * 创建统一地图 Provider：优先高德（带 8 秒级超时/鉴权失败自动降级），否则直接用 Leaflet 离线底图。
 */
export async function createGeoMapProvider(options: CreateGeoMapProviderOptions): Promise<CreateGeoMapProviderResult> {
  const initArgs = {
    el: options.el,
    center: { lng: 121.4737, lat: 31.2304 },
    zoom: 16,
    onMapClick: options.onMapClick,
    onMarkerDrag: options.onMarkerDrag,
  }

  if (options.preferred === 'amap' && options.amapKey) {
    let created: GeoMapProvider | null = null
    try {
      const attempt = (async () => {
        const p = await createAmapProvider({ key: options.amapKey!, securityCode: options.amapSecurityCode })
        created = p
        await p.init(initArgs)
        return p
      })()
      // 竞争失败分支挂 catch，避免超时后内层 reject 触发未处理拒绝
      attempt.catch(() => {})
      const provider = await withTimeout(attempt, 8500, '高德地图初始化超时（8.5s）')
      return { provider, actualProvider: 'amap' }
    } catch (err) {
      ;(created as GeoMapProvider | null)?.destroy()
      options.el.innerHTML = ''
      options.el.classList.remove('amap-container')
      const leafletProvider = createLeafletProvider()
      await leafletProvider.init(initArgs)
      const detail = err instanceof Error ? err.message : String(err)
      return {
        provider: leafletProvider,
        actualProvider: 'leaflet',
        fallbackReason: `高德地图初始化失败，已降级 Leaflet 本地离线底图：${detail}`,
      }
    }
  }

  const leafletProvider = createLeafletProvider()
  await leafletProvider.init(initArgs)
  return {
    provider: leafletProvider,
    actualProvider: 'leaflet',
    fallbackReason: options.preferred === 'amap' ? '未配置高德 Key，已使用 Leaflet 本地离线底图' : undefined,
  }
}
