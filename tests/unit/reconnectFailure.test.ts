import { describe, it, expect, vi } from 'vitest'
import { rosApi } from '../../src/api/ros'

/**
 * A19 真实 WebSocket 连接未监听端口验证：自动重连达到最大次数后触发重连失败回调（UI 据此弹窗提醒）。
 */
describe('重连次数耗尽触发失败提醒（A19）', () => {
  it('连接不可达地址时按退避重试并在达到 maxAttempts 后触发 onReconnectFailed', async () => {
    // 找一个当前未监听的端口
    const port = 59991
    rosApi.setAutoReconnect(true)
    rosApi.setReconnectOptions({ baseDelayMs: 30, maxDelayMs: 60, maxAttempts: 2 })

    const failedSpy = vi.fn()
    rosApi.onReconnectFailed(failedSpy)
    rosApi.onReconnecting(() => {})

    // 发起连接（首次失败后会自动尝试 2 次，随后耗尽）
    await rosApi.connectUrl(`ws://127.0.0.1:${port}`)

    await vi.waitFor(() => {
      expect(failedSpy).toHaveBeenCalled()
    }, { timeout: 8000, interval: 50 })

    // 验证断连后已停止继续重连且状态为非重连中
    expect(rosApi.getReconnectInfo().reconnecting).toBe(false)
    rosApi.disconnectRobot()
  }, 15000)
})
