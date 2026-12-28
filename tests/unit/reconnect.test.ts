import { describe, expect, it } from 'vitest'
import { ReconnectBackoff } from '@/utils/reconnect'

describe('ReconnectBackoff 指数退避与停止/复位状态机', () => {
  it('按 base*2^n 退避并受 maxDelayMs 封顶，超过 maxAttempts 返回 null，attempt 计数准确', () => {
    const backoff = new ReconnectBackoff({ baseDelayMs: 100, maxDelayMs: 350, maxAttempts: 4 })
    expect(backoff.attempt).toBe(0)
    expect(backoff.isActive).toBe(true)

    expect(backoff.nextDelay()).toBe(100)
    expect(backoff.attempt).toBe(1)
    expect(backoff.nextDelay()).toBe(200)
    expect(backoff.attempt).toBe(2)
    expect(backoff.nextDelay()).toBe(350)
    expect(backoff.attempt).toBe(3)
    expect(backoff.nextDelay()).toBe(350)
    expect(backoff.attempt).toBe(4)

    expect(backoff.nextDelay()).toBeNull()
    expect(backoff.attempt).toBe(4)
    expect(backoff.info(0)).toMatchObject({ attempt: 4, maxAttempts: 4, reconnecting: true })
  })

  it('stop() 后立即停止后续重连，reset() 后计数清零并从 baseDelayMs 重新开始', () => {
    const backoff = new ReconnectBackoff({ baseDelayMs: 100, maxDelayMs: 350, maxAttempts: 4 })
    expect(backoff.nextDelay()).toBe(100)
    backoff.stop()
    expect(backoff.isActive).toBe(false)
    expect(backoff.nextDelay()).toBeNull()

    backoff.reset()
    expect(backoff.isActive).toBe(true)
    expect(backoff.attempt).toBe(0)
    expect(backoff.nextDelay()).toBe(100)
    expect(backoff.info(100)).toMatchObject({ attempt: 1, nextDelayMs: 100, reconnecting: true })
  })
})
