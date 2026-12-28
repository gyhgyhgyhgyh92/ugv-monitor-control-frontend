import * as ROSLIB from 'roslib'
import { APP_CONFIG } from '@/config'
import { ReconnectBackoff, type ReconnectInfo } from '@/utils/reconnect'

export interface TopicInfo {
  name: string
  type: string
  message: any
  lastUpdate: number
  subscribed?: boolean
}

export interface TopicQosOptions {
  durability?: 'volatile' | 'transient_local'
  reliability?: 'reliable' | 'best_effort'
  history?: 'keep_last' | 'keep_all'
  depth?: number
  throttle_rate?: number
}

export interface RosApi {
  connectRobot: (ip: string, port: string) => Promise<boolean>
  connectUrl: (url: string) => Promise<boolean>
  disconnectRobot: () => void
  setAutoReconnect: (enabled: boolean) => void
  setReconnectOptions: (opts: { baseDelayMs?: number; maxAttempts?: number; maxDelayMs?: number }) => void
  isAutoReconnectEnabled: () => boolean
  onReconnecting: (cb: (info: ReconnectInfo) => void) => void
  onReconnectFailed: (cb: () => void) => void
  getReconnectInfo: () => ReconnectInfo
  reconnectNow: () => void
  isConnected: () => boolean
  callServiceOnce: (serviceName: string, serviceType: string, args: any) => Promise<any>
  startMapping: () => void
  saveMap: (name: string) => void
  startLocalization: () => void
  startNavigation: () => void
  pauseNavigation: () => void
  resumeNavigation: () => void
  cancelNavigation: () => void
  sendVelocity: (linear: number, angular: number) => void
  publishTopic: (topicName: string, messageType: string, message: any) => void
  onConnection: (callback: () => void) => void
  onError: (callback: (error: any) => void) => void
  onClose: (callback: () => void) => void
  subscribeTopic: <T>(topicName: string, messageType: string, callback: (message: T) => void, options?: TopicQosOptions) => void
  unsubscribeTopic: (topicName: string) => void
  getTopics: (callback: (topics: TopicInfo[]) => void) => void
  subscribeAllTopics: (callback: (topic: TopicInfo) => void) => void
  unsubscribeAllTopics: () => void
  getNumSubscribers: (topicName: string, callback: (n: number) => void) => void
}

export const VEL_TOPIC_NAME = '/cmd_vel'

interface SubscriptionEntry {
  messageType: string
  options?: TopicQosOptions
  callbacks: Set<(msg: any) => void>
  liveTopic: ROSLIB.Topic | null
}

/**
 * 基于 roslib 的车端 ROS Bridge 客户端（主体原有实现修复版）。
 * 核心改进：
 * 1. 订阅描述符与回调集合持久化在连接之上，重连后自动重建全部 ROSLIB.Topic 订阅；
 * 2. 断线按指数退避自动重连，可开关、可配置最大次数，达到上限触发失败事件；
 * 3. 使用连接代际（generation）隔离过期 socket 的 close/error 事件，避免一次断网触发多路并发重连。
 */
class RealRosApi implements RosApi {
  public ros: ROSLIB.Ros | null = null
  private topics: Map<string, ROSLIB.Topic> = new Map()
  private publishTopicsCache: Map<string, ROSLIB.Topic> = new Map()
  private subEntries: Map<string, SubscriptionEntry> = new Map()
  private topicInfo: Map<string, TopicInfo> = new Map()
  private connectionCallbacks: (() => void)[] = []
  private errorCallbacks: ((error: any) => void)[] = []
  private closeCallbacks: (() => void)[] = []
  private reconnectCallbacks: ((info: ReconnectInfo) => void)[] = []
  private reconnectFailedCallbacks: (() => void)[] = []
  private allTopicsCallback: ((topic: TopicInfo) => void) | null = null

  private connectionGen = 0
  private currentUrl = ''
  private manualDisconnect = false
  private autoReconnect = true
  private backoff = new ReconnectBackoff({ ...APP_CONFIG.reconnect })
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null
  private lastInfo: ReconnectInfo = { reconnecting: false, attempt: 0, maxAttempts: APP_CONFIG.reconnect.maxAttempts, nextDelayMs: 0 }

  async connectRobot(ip: string, port: string): Promise<boolean> {
    if (ip.startsWith('ws://') || ip.startsWith('wss://')) return this.connectUrl(ip)
    return this.connectUrl(`ws://${ip}:${port}`)
  }

  connectUrl(url: string): Promise<boolean> {
    this.currentUrl = url
    this.manualDisconnect = false
    this.backoff.reset()
    this.notifyReconnectInfo({ reconnecting: false, attempt: 0, maxAttempts: this.backoff.maxAttempts, nextDelayMs: 0 })
    return this.openSocket()
  }

  private openSocket(): Promise<boolean> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.clearConnectTimeout()
    const gen = ++this.connectionGen
    if (this.ros) {
      try {
        this.ros.close()
      } catch {
        // ignore stale socket close
      }
    }
    this.topics.clear()
    this.publishTopicsCache.clear()

    const url = this.currentUrl
    return new Promise<boolean>((resolve) => {
      let settled = false
      let closedHandled = false
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true
          resolve(ok)
        }
      }
      const ros = new ROSLIB.Ros({ url })
      this.ros = ros

      // 统一且每个 socket 只执行一次的断线收尾：覆盖未连接即 error、close、超时三条失败路径
      const onSocketClosed = () => {
        if (closedHandled || gen !== this.connectionGen) return
        closedHandled = true
        this.clearConnectTimeout()
        this.topics.clear()
        this.subEntries.forEach((e) => { e.liveTopic = null })
        this.publishTopicsCache.clear()
        this.closeCallbacks.forEach((cb) => cb())
        finish(false)
        this.scheduleReconnect()
      }

      this.connectTimeoutTimer = setTimeout(() => {
        if (gen === this.connectionGen && !ros.isConnected && !closedHandled) {
          try { ros.close() } catch { /* ignore */ }
          onSocketClosed()
        }
      }, APP_CONFIG.reconnect.connectTimeoutMs)

      ros.on('connection', () => {
        if (gen !== this.connectionGen || closedHandled) return
        this.clearConnectTimeout()
        this.manualDisconnect = false
        this.backoff.reset()
        this.notifyReconnectInfo({ reconnecting: false, attempt: 0, maxAttempts: this.backoff.maxAttempts, nextDelayMs: 0 })
        this.resubscribeAll()
        this.connectionCallbacks.forEach((cb) => cb())
        finish(true)
      })

      ros.on('error', (error: any) => {
        if (gen !== this.connectionGen || closedHandled) return
        this.errorCallbacks.forEach((cb) => cb(error))
        // WebSocket 握手阶段一旦触发 error 且尚未建立连接，底层 socket 不会再 open，立即按失败调度重连
        if (!ros.isConnected) onSocketClosed()
      })

      ros.on('close', () => {
        onSocketClosed()
      })
    })
  }

  private scheduleReconnect() {
    if (this.manualDisconnect || !this.autoReconnect || !this.currentUrl) return
    if (this.reconnectTimer) return
    const delay = this.backoff.nextDelay()
    if (delay === null) {
      this.notifyReconnectInfo({ reconnecting: false, attempt: this.backoff.attempt, maxAttempts: this.backoff.maxAttempts, nextDelayMs: 0 })
      this.reconnectFailedCallbacks.forEach((cb) => cb())
      return
    }
    this.notifyReconnectInfo({
      reconnecting: true,
      attempt: this.backoff.attempt,
      maxAttempts: this.backoff.maxAttempts,
      nextDelayMs: delay,
    })
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.openSocket()
    }, delay)
  }

  reconnectNow(): void {
    this.manualDisconnect = false
    this.backoff.reset()
    void this.openSocket()
  }

  private resubscribeAll() {
    if (!this.ros) return
    for (const [name, entry] of this.subEntries) {
      this.createLiveSubscription(name, entry)
    }
  }

  private createLiveSubscription(name: string, entry: SubscriptionEntry) {
    if (!this.ros || !entry.callbacks.size) return
    const options: any = { ros: this.ros, name, messageType: entry.messageType }
    if (entry.options) {
      if (entry.options.durability) options.durability = entry.options.durability
      if (entry.options.reliability) options.reliability = entry.options.reliability
      if (entry.options.history) options.history = entry.options.history
      if (entry.options.depth !== undefined) options.depth = entry.options.depth
      if (entry.options.throttle_rate !== undefined) options.throttle_rate = entry.options.throttle_rate
    }
    const topic = new ROSLIB.Topic(options)
    topic.subscribe((message: unknown) => {
      for (const cb of entry.callbacks) {
        try {
          cb(message)
        } catch (e) {
          console.error(`[ROS] 话题回调异常已隔离: ${name}`, e)
        }
      }
      this.topicInfo.set(name, {
        name,
        type: entry.messageType,
        message,
        lastUpdate: Date.now(),
      })
    })
    entry.liveTopic = topic
    this.topics.set(name, topic)
  }

  disconnectRobot(): void {
    this.manualDisconnect = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.clearConnectTimeout()
    this.connectionGen += 1
    const wasConnected = !!this.ros?.isConnected
    if (this.ros) {
      try {
        this.ros.close()
      } catch {
        // ignore
      }
      this.ros = null
    }
    this.topics.clear()
    this.publishTopicsCache.clear()
    this.subEntries.forEach((e) => { e.liveTopic = null })
    this.backoff.stop()
    this.notifyReconnectInfo({ reconnecting: false, attempt: 0, maxAttempts: this.backoff.maxAttempts, nextDelayMs: 0 })
    if (wasConnected) this.closeCallbacks.forEach((cb) => cb())
  }

  setReconnectOptions(opts: { baseDelayMs?: number; maxAttempts?: number; maxDelayMs?: number }): void {
    this.backoff = new ReconnectBackoff({
      baseDelayMs: opts.baseDelayMs ?? APP_CONFIG.reconnect.baseDelayMs,
      maxDelayMs: opts.maxDelayMs ?? APP_CONFIG.reconnect.maxDelayMs,
      maxAttempts: opts.maxAttempts ?? APP_CONFIG.reconnect.maxAttempts,
    })
    this.lastInfo.maxAttempts = this.backoff.maxAttempts
  }

  setAutoReconnect(enabled: boolean): void {
    this.autoReconnect = enabled
    if (!enabled && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
      this.backoff.stop()
      this.notifyReconnectInfo({ reconnecting: false, attempt: 0, maxAttempts: this.backoff.maxAttempts, nextDelayMs: 0 })
    }
  }

  isAutoReconnectEnabled(): boolean {
    return this.autoReconnect
  }

  onReconnecting(cb: (info: ReconnectInfo) => void): void {
    this.reconnectCallbacks.push(cb)
  }

  onReconnectFailed(cb: () => void): void {
    this.reconnectFailedCallbacks.push(cb)
  }

  getReconnectInfo(): ReconnectInfo {
    return { ...this.lastInfo }
  }

  isConnected(): boolean {
    return !!(this.ros && this.ros.isConnected)
  }

  private notifyReconnectInfo(info: ReconnectInfo) {
    this.lastInfo = info
    this.reconnectCallbacks.forEach((cb) => cb(info))
  }

  private clearConnectTimeout() {
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer)
      this.connectTimeoutTimer = null
    }
  }

  callServiceOnce(serviceName: string, serviceType: string, args: any): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ros || !this.ros.isConnected) {
        reject(new Error('ROS Bridge 未连接'))
        return
      }
      const service = new ROSLIB.Service({ ros: this.ros, name: serviceName, serviceType } as any)
      const timer = setTimeout(() => reject(new Error(`服务 ${serviceName} 调用超时`)), 5000)
      service.callService(args, (res: any) => {
        clearTimeout(timer)
        resolve(res)
      }, (err: any) => {
        clearTimeout(timer)
        reject(err)
      })
    })
  }

  private callTriggerService(name: string, args: any = {}, serviceType = 'std_srvs/srv/Trigger') {
    if (!this.ros || !this.ros.isConnected) return
    try {
      new ROSLIB.Service({ ros: this.ros, name, serviceType } as any).callService(args, () => {}, () => {})
    } catch {
      // 服务不存在时安全忽略
    }
  }

  startMapping() { this.callTriggerService('/start_mapping') }
  saveMap(name: string) { this.callTriggerService('/save_map', { map_file_name: name }, 'nav2_map_server/srv/SaveMap') }
  startLocalization() { this.callTriggerService('/start_localization') }
  startNavigation() { this.callTriggerService('/start_navigation') }
  pauseNavigation() { this.callTriggerService('/pause_navigation') }
  resumeNavigation() { this.callTriggerService('/resume_navigation') }
  cancelNavigation() { this.callTriggerService('/cancel_navigation') }

  sendVelocity(linear: number, angular: number): void {
    this.publishTopic(VEL_TOPIC_NAME, 'geometry_msgs/msg/Twist', {
      linear: { x: linear, y: 0, z: 0 },
      angular: { x: 0, y: 0, z: angular },
    })
  }

  publishTopic(topicName: string, messageType: string, message: any): void {
    if (!this.ros || !this.ros.isConnected) return
    let topic = this.publishTopicsCache.get(topicName)
    if (!topic || (topic as any).ros !== this.ros) {
      topic = new ROSLIB.Topic({ ros: this.ros, name: topicName, messageType, queue_size: 10 } as any)
      this.publishTopicsCache.set(topicName, topic)
    }
    try {
      topic.publish(message)
    } catch {
      // 发布异常静默兜底，避免高频定时器中断
    }
  }

  getNumSubscribers(topicName: string, callback: (n: number) => void): void {
    callback(0)
    void topicName
  }

  onConnection(callback: () => void): void { this.connectionCallbacks.push(callback) }
  onError(callback: (error: any) => void): void { this.errorCallbacks.push(callback) }
  onClose(callback: () => void): void { this.closeCallbacks.push(callback) }

  subscribeTopic<T>(topicName: string, messageType: string, callback: (message: T) => void, options?: TopicQosOptions): void {
    let entry = this.subEntries.get(topicName)
    if (!entry) {
      entry = { messageType, options, callbacks: new Set(), liveTopic: null }
      this.subEntries.set(topicName, entry)
    }
    entry.messageType = messageType || entry.messageType
    if (options) entry.options = { ...(entry.options || {}), ...options }
    entry.callbacks.add(callback as (msg: any) => void)

    if (this.ros && this.ros.isConnected) {
      if (entry.liveTopic) {
        entry.liveTopic.unsubscribe()
        entry.liveTopic = null
      }
      this.createLiveSubscription(topicName, entry)
    }
  }

  unsubscribeTopic(topicName: string): void {
    const entry = this.subEntries.get(topicName)
    if (entry?.liveTopic) entry.liveTopic.unsubscribe()
    this.subEntries.delete(topicName)
    this.topics.delete(topicName)
  }

  getTopics(callback: (topics: TopicInfo[]) => void): void {
    if (!this.ros || !this.ros.isConnected) {
      callback([])
      return
    }
    let done = false
    const finish = (list: TopicInfo[]) => {
      if (done) return
      done = true
      callback(list)
    }
    try {
      this.ros.getTopics((result: any) => {
        const names: string[] = Array.isArray(result?.topics) ? result.topics : []
        const types: string[] = Array.isArray(result?.types) ? result.types : []
        const list: TopicInfo[] = names.map((name, i) => ({
          name: typeof name === 'string' ? name : (name as any)?.name,
          type: types[i] || (typeof name === 'object' ? (name as any).type : '') || 'unknown',
          message: this.topicInfo.get(typeof name === 'string' ? name : '')?.message ?? null,
          lastUpdate: this.topicInfo.get(typeof name === 'string' ? name : '')?.lastUpdate ?? 0,
        })).filter((t) => !!t.name)
        if (list.length) finish(list)
        else this.fetchTopicsViaService(finish)
      })
      setTimeout(() => {
        if (!done) this.fetchTopicsViaService(finish)
      }, 1800)
    } catch {
      this.fetchTopicsViaService(finish)
    }
  }

  private fetchTopicsViaService(callback: (topics: TopicInfo[]) => void): void {
    if (!this.ros || !this.ros.isConnected) {
      callback([])
      return
    }
    try {
      const service = new ROSLIB.Service({ ros: this.ros, name: '/rosapi/topics', serviceType: 'rosapi/Topics' } as any)
      service.callService({}, (response: any) => {
        const topics = (response?.topics || []).map((name: string, i: number) => ({
          name,
          type: response?.types?.[i] || 'unknown',
          message: this.topicInfo.get(name)?.message ?? null,
          lastUpdate: this.topicInfo.get(name)?.lastUpdate ?? 0,
        }))
        callback(topics)
      }, () => callback([]))
    } catch {
      callback([])
    }
  }

  subscribeAllTopics(callback: (topic: TopicInfo) => void): void {
    this.allTopicsCallback = callback
    this.getTopics((topics) => {
      topics.forEach((t) => {
        this.subscribeTopic(t.name, t.type, (message: any) => {
          this.allTopicsCallback?.({ name: t.name, type: t.type, message, lastUpdate: Date.now() })
        })
      })
    })
  }

  unsubscribeAllTopics(): void {
    this.topics.forEach((t) => t.unsubscribe())
    this.topics.clear()
    this.subEntries.clear()
    this.allTopicsCallback = null
  }
}

/** 保留主体原有 MockRosApi 占位导出以兼容旧引用（本工程默认使用真实 roslib 连本地 Mock 服务）。 */
class MockRosApi implements RosApi {
  private noop = () => {}
  async connectRobot() { this.noop(); return true }
  async connectUrl() { this.noop(); return true }
  disconnectRobot() { this.noop() }
  setAutoReconnect() { this.noop() }
  setReconnectOptions() { this.noop() }
  isAutoReconnectEnabled() { return false }
  onReconnecting() { this.noop() }
  onReconnectFailed() { this.noop() }
  getReconnectInfo(): ReconnectInfo { return { reconnecting: false, attempt: 0, maxAttempts: 0, nextDelayMs: 0 } }
  reconnectNow() { this.noop() }
  isConnected() { return true }
  async callServiceOnce() { return {} }
  startMapping() { this.noop() }
  saveMap() { this.noop() }
  startLocalization() { this.noop() }
  startNavigation() { this.noop() }
  pauseNavigation() { this.noop() }
  resumeNavigation() { this.noop() }
  cancelNavigation() { this.noop() }
  sendVelocity() { this.noop() }
  publishTopic() { this.noop() }
  onConnection(cb: () => void) { cb() }
  onError() { this.noop() }
  onClose() { this.noop() }
  subscribeTopic() { this.noop() }
  unsubscribeTopic() { this.noop() }
  getTopics(cb: (t: TopicInfo[]) => void) { cb([]) }
  subscribeAllTopics() { this.noop() }
  unsubscribeAllTopics() { this.noop() }
  getNumSubscribers(_t: string, cb: (n: number) => void) { cb(0) }
}

export const rosApi: RosApi = new RealRosApi()
export const mockRosApi: RosApi = new MockRosApi()
