// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/api/request', () => ({ default: vi.fn() }))

import request from '@/api/request'
import { useLogStore } from '../../src/pinia/log'

const mockRequest = vi.mocked(request)

describe('操作与任务日志同步（BUG-013）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockRequest.mockReset()
  })

  it('同步后完整保留服务端审计日志与本地日志，失败日志与导出筛选有真实数据', async () => {
    const serverRows = Array.from({ length: 500 }, (_, i) => ({
      id: i + 1,
      timestamp: 1798500000000 + i * 1000,
      username: i % 2 ? 'admin' : 'operator',
      commandType: `cmd_${i}`,
      params: { linear: 0.5 },
      result: i % 10 === 0 ? 'failed' : 'success',
      message: i % 10 === 0 ? '指令执行失败' : '执行成功',
    }))
    mockRequest.mockResolvedValue({ code: 200, data: serverRows } as any)

    const store = useLogStore()
    store.add({ commandType: '本地手动操作', params: { v: 1 }, result: 'success' })
    await store.loadServerLogs()

    const srvEntries = store.entries.filter((e) => e.id.startsWith('srv_'))
    expect(srvEntries).toHaveLength(500)
    expect(store.entries.some((e) => e.commandType === '本地手动操作')).toBe(true)
    expect(store.failureLogs.length).toBe(50)
    expect(store.entries.some((e) => e.commandType === 'cmd_123')).toBe(true)

    // 重复点击同步：幂等不翻倍
    await store.loadServerLogs()
    expect(store.entries.filter((e) => e.id.startsWith('srv_'))).toHaveLength(500)
    expect(store.entries.filter((e) => e.id.startsWith('log_'))).toHaveLength(1)
  })

  it('后端返回空数组时清理旧服务端条目而保留本地条目，接口异常时保留当前日志', async () => {
    const store = useLogStore()
    store.add({ commandType: '本地操作', result: 'success' })
    mockRequest.mockResolvedValueOnce({ code: 200, data: [{ id: 1, timestamp: 1798500000000, commandType: '远程' }] } as any)
    await store.loadServerLogs()
    expect(store.entries).toHaveLength(2)

    mockRequest.mockResolvedValueOnce({ code: 200, data: [] } as any)
    await store.loadServerLogs()
    expect(store.entries).toHaveLength(1)
    expect(store.entries[0].commandType).toBe('本地操作')

    mockRequest.mockRejectedValueOnce(new Error('offline'))
    await store.loadServerLogs()
    expect(store.entries).toHaveLength(1)
  })
})
