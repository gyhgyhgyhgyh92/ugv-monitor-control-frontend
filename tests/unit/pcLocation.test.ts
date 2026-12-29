import { describe, expect, it } from 'vitest'
import { computeShiftForAnchor, isValidGps, parseBoundsCenter, parseBridgePayload, shiftPoint } from '@/utils/pcLocation'

describe('本机 IP 定位 bounds 解析与显示平移映射', () => {
  const expectCenter = (got: { lng: number; lat: number } | null, lng: number, lat: number) => {
    expect(got).not.toBeNull()
    expect(got!.lng).toBeCloseTo(lng, 8)
    expect(got!.lat).toBeCloseTo(lat, 8)
  }

  it('支持分号分隔的四角字符串并取矩形中心', () => {
    expectCenter(parseBoundsCenter('116.10,39.70;116.70,40.10'), 116.4, 39.9)
  })

  it('支持逗号分隔四数值字符串（Bounds.toString 格式）且自动排序角点', () => {
    expectCenter(parseBoundsCenter('116.70,40.10,116.10,39.70'), 116.4, 39.9)
  })

  it('支持高德 Bounds 对象（getSouthWest/getNorthEast 返回 LngLat）', () => {
    const fake = {
      getSouthWest: () => ({ getLng: () => 121.0, getLat: () => 31.0 }),
      getNorthEast: () => ({ getLng: () => 122.0, getLat: () => 32.0 }),
    }
    expectCenter(parseBoundsCenter(fake), 121.5, 31.5)
  })

  it('非法字符串、NaN、超范围坐标返回 null', () => {
    expect(parseBoundsCenter('')).toBeNull()
    expect(parseBoundsCenter('abc,def;1,2')).toBeNull()
    expect(parseBoundsCenter('1,2;3')).toBeNull()
    expect(parseBoundsCenter('200,10;210,20')).toBeNull()
    expect(parseBoundsCenter(null)).toBeNull()
    expect(parseBoundsCenter({ foo: 1 })).toBeNull()
  })

  it('锚定后小车恰好位于电脑位置，后续相对移动原样保留（刚性平移）', () => {
    const rawStart = { lng: 121.4737, lat: 31.2304 }
    const pc = { lng: 116.4074, lat: 39.9042 }
    const shift = computeShiftForAnchor(rawStart, pc)

    const mappedStart = shiftPoint(rawStart, shift)
    expect(mappedStart.lng).toBeCloseTo(pc.lng, 10)
    expect(mappedStart.lat).toBeCloseTo(pc.lat, 10)

    // 车相对起点东移 0.0001°、北移 0.0002° 后，映射结果相对电脑位置保持完全相同的位移
    const mappedLater = shiftPoint({ lng: rawStart.lng + 0.0001, lat: rawStart.lat + 0.0002 }, shift)
    expect(mappedLater.lng - pc.lng).toBeCloseTo(0.0001, 10)
    expect(mappedLater.lat - pc.lat).toBeCloseTo(0.0002, 10)
  })

  it('GPS 有效性判断排除 (0,0) 与 NaN，避免初始空坐标提前锚定', () => {
    expect(isValidGps(0, 0)).toBe(false)
    expect(isValidGps(NaN, 31.2)).toBe(false)
    expect(isValidGps(121.4737, 31.2304)).toBe(true)
  })

  it('定位桥响应解析：接受带精度与来源的合法 WGS-84 结果', () => {
    expect(parseBridgePayload({ ok: true, lng: 106.532098, lat: 29.596765, accuracy: 63, source: 'WiFi' })).toEqual({
      lng: 106.532098, lat: 29.596765, accuracy: 63, source: 'WiFi',
    })
  })

  it('定位桥响应解析：精度缺失归一为 null，拒绝 ok:false、NaN 与越界坐标', () => {
    expect(parseBridgePayload({ ok: true, lng: 106.5, lat: 29.5 })?.accuracy).toBeNull()
    expect(parseBridgePayload({ ok: false, lng: 106.5, lat: 29.5 })).toBeNull()
    expect(parseBridgePayload({ lng: NaN, lat: 29.5 })).toBeNull()
    expect(parseBridgePayload({ lng: 190, lat: 29.5 })).toBeNull()
    expect(parseBridgePayload(null)).toBeNull()
  })
})
