// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('element-plus', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    ElMessageBox: { alert: vi.fn().mockResolvedValue(true), confirm: vi.fn() },
    ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
  }
})

vi.mock('@/api/request', () => ({ default: vi.fn() }))

import { ElMessageBox } from 'element-plus'
import { rosApi } from '../../src/api/ros'
import { useRobotStore } from '../../src/pinia/robot'

/** A19：RealRosApi 触发 onReconnectFailed 回调时，主体 robot store 弹出重连失败 ElMessageBox 提醒。 */
describe('重连失败 UI 弹窗接线（A19）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    rosApi.setAutoReconnect(true)
  })

  it('重连失败回调触发连接失败提醒弹窗', () => {
    useRobotStore()
    const internalCallbacks = (rosApi as any).reconnectFailedCallbacks as Array<() => void>
    expect(internalCallbacks.length).toBeGreaterThan(0)
    internalCallbacks.forEach((cb) => cb())
    expect(ElMessageBox.alert).toHaveBeenCalledWith(
      expect.stringContaining('自动重连已达最大次数'),
      '连接失败提醒',
      expect.objectContaining({ type: 'error' }),
    )
  })
})
