// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/api/map', () => ({
  listMaps: vi.fn(),
  saveMapFile: vi.fn(),
  getMapFile: vi.fn(),
  deleteMapFile: vi.fn(),
  getMappingState: vi.fn(),
  setMappingState: vi.fn(),
  getMapAnnotations: vi.fn(),
  saveMapAnnotations: vi.fn(),
  saveEditedGridMap: vi.fn(),
}))

import * as mapApi from '@/api/map'
import { useMapStore } from '../../src/pinia/map'

const liveFrame = (x = 0) => ({
  info: { width: 3, height: 2, resolution: 0.05, origin: { position: { x, y: 1 } } },
  data: [0, -1, 100, 0, 100, -1],
})

describe('map store：栅格编码、真实建图启停、磁盘地图库与快照预览', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(mapApi.getMapAnnotations).mockResolvedValue({ code: 200, data: {} } as any)
  })

  it('mapBuffer 使用 Int8Array 保留未知 -1，保存修补地图发送的未知值不会被误写成障碍', async () => {
    vi.mocked(mapApi.saveEditedGridMap).mockResolvedValue({ code: 200, data: { ok: true } } as any)
    const store = useMapStore()
    store.mapping = true
    store.updateMapFromRos(liveFrame() as any)
    expect(store.mapBuffer.data).toBeInstanceOf(Int8Array)
    expect(store.mapBuffer.data[1]).toBe(-1)

    store.paintCell(1, 100)
    await store.saveEditedMap()
    const sent = vi.mocked(mapApi.saveEditedGridMap).mock.calls[0][0]
    expect(sent.data[0]).toBe(0)
    expect(sent.data[1]).toBe(100)
    // 未涂抹的未知格保持 -1（修复前为 255 被后端当成 >=65 障碍）
    expect(sent.data[5]).toBe(-1)
  })

  it('暂停建图/继续建图按后端真实回执更新 mapping 并在暂停时冻结画布回灌', async () => {
    const store = useMapStore()
    store.mapping = true
    store.updateMapFromRos(liveFrame(10) as any)
    expect(store.mapBuffer.originX).toBe(10)

    vi.mocked(mapApi.setMappingState).mockResolvedValueOnce({ code: 200, data: { paused: true, mapping: false } } as any)
    await store.stopMapping()
    expect(store.mapping).toBe(false)

    // 暂停期间即使收到 /map 心跳重发帧也不覆盖画布
    store.updateMapFromRos(liveFrame(99) as any)
    expect(store.mapBuffer.originX).toBe(10)

    vi.mocked(mapApi.setMappingState).mockResolvedValueOnce({ code: 200, data: { paused: false, mapping: true } } as any)
    await store.startMapping()
    expect(store.mapping).toBe(true)
    store.updateMapFromRos(liveFrame(12) as any)
    expect(store.mapBuffer.originX).toBe(12)

    vi.mocked(mapApi.getMappingState).mockResolvedValueOnce({ code: 200, data: { paused: true, mapping: false } } as any)
    await store.refreshMappingState()
    expect(store.mapping).toBe(false)
  })

  it('磁盘地图保存失败不塞进本地数组；保存/删除成功后重新拉取真实磁盘列表', async () => {
    const store = useMapStore()
    const conflictErr: any = new Error('同名地图已存在')
    conflictErr.code = 409
    vi.mocked(mapApi.saveMapFile).mockRejectedValueOnce(conflictErr)
    await expect(store.saveMap('dup_map')).rejects.toThrow()
    expect(store.savedMaps).toEqual([])

    vi.mocked(mapApi.saveMapFile).mockResolvedValueOnce({ code: 200, data: { ok: true } } as any)
    vi.mocked(mapApi.listMaps).mockResolvedValue({ code: 200, data: [{ name: 'disk_a' }] } as any)
    await store.saveMap('disk_a')
    expect(vi.mocked(mapApi.saveMapFile)).toHaveBeenCalledWith('disk_a', false)
    expect(store.savedMaps).toEqual(['disk_a'])

    vi.mocked(mapApi.deleteMapFile).mockResolvedValueOnce({ code: 200, data: { ok: true } } as any)
    vi.mocked(mapApi.listMaps).mockResolvedValueOnce({ code: 200, data: [] } as any)
    await store.deleteMap('disk_a')
    expect(vi.mocked(mapApi.deleteMapFile)).toHaveBeenCalledWith('disk_a')
    expect(store.savedMaps).toEqual([])
  })

  it('加载历史地图在画布预览且不被实时 /map 覆盖，返回实时地图后恢复回灌', async () => {
    const store = useMapStore()
    store.mapping = true
    store.updateMapFromRos(liveFrame(1) as any)

    vi.mocked(mapApi.getMapFile).mockResolvedValueOnce({
      code: 200,
      data: { name: 'old_map', width: 2, height: 1, resolution: 0.2, origin: { x: -5, y: -3, theta: 0 }, data: [100, -1] },
    } as any)
    await store.loadMap('old_map')
    expect(store.viewingSnapshot).toBe(true)
    expect(store.currentMap.name).toBe('old_map')
    expect(Array.from(store.mapBuffer.data)).toEqual([100, -1])

    store.updateMapFromRos(liveFrame(7) as any)
    expect(store.currentMap.name).toBe('old_map')

    store.returnToLiveMap()
    expect(store.viewingSnapshot).toBe(false)
    store.updateMapFromRos(liveFrame(8) as any)
    expect(store.currentMap.name).toBe('ros_map')
    expect(store.mapBuffer.originX).toBe(8)
  })
})
