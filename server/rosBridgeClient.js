// 标准 rosbridge v2 客户端（连接 VM 本地官方 rosbridge_server，实现断线重连与自动重订阅）
import { WebSocket } from 'ws'

export function createRosBridgeClient({ url = 'ws://127.0.0.1:9090', logger = console } = {}) {
  let socket = null
  let stopped = false
  let connected = false
  let reconnectTimer = null
  let backoffMs = 1000
  const subs = new Map() // topic -> { type, throttle_rate, callbacks:Set }
  const advertised = new Map() // topic -> type
  const pendingCalls = new Map() // id -> { resolve, reject, timer }
  const statusListeners = new Set()

  const notifyStatus = (ok) => {
    connected = ok
    for (const fn of statusListeners) {
      try { fn(ok) } catch { /* isolate */ }
    }
  }

  function sendRaw(obj) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(obj))
      return true
    }
    return false
  }

  function openSocket() {
    if (stopped) return
    try {
      socket = new WebSocket(url, { handshakeTimeout: 5000, perMessageDeflate: false })
    } catch (e) {
      scheduleReconnect()
      return
    }

    socket.on('open', () => {
      backoffMs = 1000
      notifyStatus(true)
      for (const [topic, entry] of subs) {
        sendRaw({ op: 'subscribe', topic, type: entry.type, ...(entry.throttle_rate ? { throttle_rate: entry.throttle_rate } : {}) })
      }
      advertised.clear()
      for (const [topic, type] of subsPublishTypes) {
        sendRaw({ op: 'advertise', topic, type })
        advertised.set(topic, type)
      }
    })

    socket.on('message', (raw) => {
      let msg
      try { msg = JSON.parse(raw.toString()) } catch { return }
      if (msg.op === 'publish' && msg.topic) {
        const entry = subs.get(msg.topic)
        if (entry) {
          for (const cb of entry.callbacks) {
            try { cb(msg.msg) } catch (e) { logger.error?.('[ros-client] callback error', e?.message || e) }
          }
        }
      } else if (msg.op === 'service_response' && msg.id) {
        const pending = pendingCalls.get(msg.id)
        if (pending) {
          pendingCalls.delete(msg.id)
          clearTimeout(pending.timer)
          if (msg.result === false) pending.reject(new Error(typeof msg.values === 'string' ? msg.values : 'ROS 服务调用返回失败'))
          else pending.resolve(msg.values)
        }
      }
    })

    socket.on('close', () => {
      const wasConnected = connected
      notifyStatus(false)
      if (wasConnected) logger.warn?.('[ros-client] rosbridge 连接断开，准备自动重连')
      for (const [, p] of pendingCalls) { clearTimeout(p.timer); p.reject(new Error('rosbridge 连接断开')) }
      pendingCalls.clear()
      scheduleReconnect()
    })

    socket.on('error', () => {
      try { socket?.close() } catch { /* ignore */ }
    })
  }

  const subsPublishTypes = new Map()
  function scheduleReconnect() {
    if (stopped || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      openSocket()
    }, backoffMs)
    backoffMs = Math.min(8000, backoffMs * 2)
  }

  return {
    connect() { stopped = false; if (!socket || socket.readyState !== WebSocket.OPEN) openSocket() },
    close() {
      stopped = true
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
      if (socket) { try { socket.close() } catch { /* ignore */ } socket = null }
      connected = false
    },
    isConnected: () => connected,
    onStatus(fn) { statusListeners.add(fn); return () => statusListeners.delete(fn) },
    subscribe(topic, messageType, callback, throttleRate) {
      let entry = subs.get(topic)
      if (!entry) {
        entry = { type: messageType, throttle_rate: throttleRate || 0, callbacks: new Set() }
        subs.set(topic, entry)
      }
      entry.callbacks.add(callback)
      if (connected) {
        sendRaw({ op: 'subscribe', topic, type: messageType, ...(throttleRate ? { throttle_rate: throttleRate } : {}) })
      }
      return () => {
        entry.callbacks.delete(callback)
        if (!entry.callbacks.size) {
          subs.delete(topic)
          sendRaw({ op: 'unsubscribe', topic })
        }
      }
    },
    publish(topic, messageType, msg) {
      if (!advertised.has(topic)) {
        sendRaw({ op: 'advertise', topic, type: messageType })
        advertised.set(topic, messageType)
        subsPublishTypes.set(topic, messageType)
      }
      return sendRaw({ op: 'publish', topic, msg })
    },
    callService(service, serviceType, args = {}, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const id = `svc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        const timer = setTimeout(() => {
          pendingCalls.delete(id)
          reject(new Error(`服务 ${service} 调用超时（${timeoutMs}ms）`))
        }, timeoutMs)
        pendingCalls.set(id, { resolve, reject, timer })
        if (!sendRaw({ op: 'call_service', id, service, type: serviceType, args })) {
          clearTimeout(timer)
          pendingCalls.delete(id)
          reject(new Error('rosbridge 未连接，无法调用服务'))
        }
      })
    },
  }
}
