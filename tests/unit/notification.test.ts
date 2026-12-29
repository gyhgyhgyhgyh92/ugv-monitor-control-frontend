// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('element-plus', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    ElNotification: vi.fn(),
    ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
  }
})

import { ElNotification } from 'element-plus'
import { useAlarmStore } from '../../src/pinia/alarm'

/** R34 / R35 桌面通知与声音开关分支单元测试（模拟浏览器 Notification 权限状态）。 */
describe('桌面通知与声音开关（R34/R35）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('Notification 权限已授予时创建原生桌面通知对象', async () => {
    const ctor = vi.fn()
    const fakeNotification: any = vi.fn(function (this: any, title: string) {
      ctor(title)
      return { title }
    })
    fakeNotification.permission = 'granted'
    fakeNotification.requestPermission = vi.fn().mockResolvedValue('granted')
    vi.stubGlobal('Notification', fakeNotification)

    const store = useAlarmStore()
    store.setNotifyEnabled(true)
    const ok = await store.sendDesktopNotification('测试告警', '触发值 15%')
    expect(ok).toBe(true)
    expect(ctor).toHaveBeenCalledWith('测试告警')
    vi.unstubAllGlobals()
  })

  it('Notification 未授权或拒绝时降级页面通知且不抛错', async () => {
    const fakeNotification: any = { permission: 'denied', requestPermission: vi.fn().mockResolvedValue('denied') }
    vi.stubGlobal('Notification', fakeNotification)

    const store = useAlarmStore()
    store.setNotifyEnabled(true)
    const ok = await store.sendDesktopNotification('测试告警', '降级提示')
    expect(ok).toBe(false)
    expect(ElNotification).toHaveBeenCalled()
    // 降级通知放在右下角，避免覆盖顶部告警横幅右侧按钮（BUG-011）
    expect(ElNotification).toHaveBeenCalledWith(expect.objectContaining({ position: 'bottom-right' }))
    vi.unstubAllGlobals()
  })

  it('声音开关关闭时 playBeep 返回 false 不播放', () => {
    const store = useAlarmStore()
    store.setSoundEnabled(false)
    expect(store.playBeep()).toBe(false)
  })
})
