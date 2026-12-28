/**
 * 指数退避重连状态机（纯逻辑、定时器无关，便于单元测试）。
 */
export interface ReconnectOptions {
  baseDelayMs: number
  maxDelayMs: number
  maxAttempts: number
}

export interface ReconnectInfo {
  reconnecting: boolean
  attempt: number
  maxAttempts: number
  nextDelayMs: number
}

export class ReconnectBackoff {
  private attemptCount = 0
  private stopped = false

  constructor(private options: ReconnectOptions) {}

  get attempt(): number {
    return this.attemptCount
  }

  get maxAttempts(): number {
    return this.options.maxAttempts
  }

  get isActive(): boolean {
    return !this.stopped
  }

  /**
   * 获取下一次重试前的退避毫秒数；已停止或超过最大次数时返回 null。
   * @returns 退避延迟 ms 或 null
   */
  nextDelay(): number | null {
    if (this.stopped || this.attemptCount >= this.options.maxAttempts) return null
    this.attemptCount += 1
    const delay = Math.min(
      this.options.baseDelayMs * Math.pow(2, this.attemptCount - 1),
      this.options.maxDelayMs,
    )
    return delay
  }

  /** 记录一次连接成功并复位退避计数。 */
  reset(): void {
    this.attemptCount = 0
    this.stopped = false
  }

  /** 停止后续重连（主动断开或达到上限时调用）。 */
  stop(): void {
    this.stopped = true
  }

  info(nextDelayMs = 0): ReconnectInfo {
    return {
      reconnecting: !this.stopped && this.attemptCount > 0,
      attempt: this.attemptCount,
      maxAttempts: this.options.maxAttempts,
      nextDelayMs,
    }
  }
}
