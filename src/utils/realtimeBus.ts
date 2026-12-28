/**
 * /api/ws 业务实时消息总线：分发 alarm / alarm_update / estop / task_status 事件，
 * 提供心跳保活与断线指数退避重连。
 */
import { reactive } from 'vue'

export interface RealtimeStatus {
  connected: boolean
  reconnecting: boolean
  attempt: number
  maxAttempts: number
}

const status = reactive<RealtimeStatus>({ connected: false, reconnecting: false, attempt: 0, maxAttempts: 10 })
const handlers = new Map<string, Set<(data: any) => void>>()
let socket: WebSocket | null = null
let started = false
let attempt = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null

function resolveWsUrl(): string {
  const base = import.meta.env.VITE_API_BASE_URL as string | undefined
  if (base) {
    return base.replace(/^http/, 'ws').replace(/\/$/, '') + '/api/ws'
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/api/ws`
}

/** 启动 /api/ws 实时消息总线（单例幂等），支持断线指数退避自动重连与心跳保活。 */
export function startRealtimeBus(): void {
  if (started || typeof window === 'undefined') return
  started = true
  connect()
}

function connect() {
  try {
    socket = new WebSocket(resolveWsUrl())
  } catch {
    scheduleReconnect()
    return
  }
  socket.onopen = () => {
    attempt = 0
    status.connected = true
    status.reconnecting = false
    status.attempt = 0
    if (heartbeatTimer) clearInterval(heartbeatTimer)
    heartbeatTimer = setInterval(() => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping', timestamp: Date.now() }))
      }
    }, 5000)
  }
  socket.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data)
      const set = handlers.get(msg.type)
      if (set) set.forEach((fn) => { try { fn(msg.data) } catch { /* isolate */ } })
      const anySet = handlers.get('*')
      if (anySet) anySet.forEach((fn) => { try { fn(msg) } catch { /* isolate */ } })
    } catch {
      // ignore malformed frame
    }
  }
  socket.onclose = () => {
    status.connected = false
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (started) scheduleReconnect()
  }
  socket.onerror = () => {
    try { socket?.close() } catch { /* ignore */ }
  }
}

function scheduleReconnect() {
  if (reconnectTimer || !started) return
  if (attempt >= status.maxAttempts) {
    status.reconnecting = false
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      attempt = 0
      scheduleReconnect()
    }, 15_000)
    return
  }
  attempt += 1
  const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000)
  status.reconnecting = true
  status.attempt = attempt
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

/** 订阅指定 type 的实时消息（如 'alarm'、'estop'、'task_status'），返回取消订阅函数。 */
export function onRealtimeMessage(type: string, handler: (data: any) => void): () => void {
  if (!handlers.has(type)) handlers.set(type, new Set())
  handlers.get(type)!.add(handler)
  startRealtimeBus()
  return () => handlers.get(type)?.delete(handler)
}

/** 订阅实时总线连接状态（连接/重连中/重连次数）。 */
export function useRealtimeBusStatus(): RealtimeStatus {
  startRealtimeBus()
  return status
}

/** 向实时总线发送 JSON 消息（连接中才可发送）。 */
export function sendRealtime(data: any): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data))
}
