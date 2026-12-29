// 鉴权 rosbridge WebSocket 网关：每个浏览器连接对应独立回环上游 rosbridge 连接，逐帧执行 RBAC 与急停 ACL
import { WebSocket, WebSocketServer } from 'ws'
import { isAllowedRosFrame } from './rosAcl.js'

const MAX_PENDING_FRAMES = 500
const MAX_PENDING_BYTES = 4 * 1024 * 1024
const MAX_CLIENT_BACKLOG = 32 * 1024 * 1024
const MAX_UPSTREAM_BACKLOG = 64 * 1024 * 1024

export function createRosGateway({
  upstreamUrl = 'ws://127.0.0.1:9090',
  resolveSession,
  getEstopActive = () => false,
  addLog = () => {},
  logger = console,
  allowInitialPoseTopic = false,
  allowLegacyMapEditorTopic = false,
} = {}) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 * 1024 * 1024 })
  const activeCleanups = new Set()
  let closed = false

  function handleUpgrade(req, socket, head) {
    if (closed) { socket.destroy(); return }
    let token = ''
    try { token = new URL(req.url || '/', 'http://localhost').searchParams.get('token') || '' } catch { token = '' }
    const session = token && typeof resolveSession === 'function' ? resolveSession(token) : null
    if (!session) {
      try {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      } catch { /* ignore */ }
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (closed) { try { ws.terminate() } catch { /* ignore */ } return }
      attach(ws, token)
    })
  }

  function attach(client, token) {
    const upstream = new WebSocket(upstreamUrl, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 })
    let upOpen = false
    let done = false
    let pendingBytes = 0
    const pending = []
    let lastRejectLogAt = 0

    const cleanup = (force = false) => {
      if (done) return
      done = true
      activeCleanups.delete(cleanup)
      pending.length = 0
      pendingBytes = 0
      // 绝不 removeAllListeners('error')：ws 对 CONNECTING 状态 socket 执行 close/terminate 会异步 emit 'error'，
      // 没有常驻 error 监听会触发 Node 未捕获 'error' 事件导致后端进程崩溃。
      try { client.removeAllListeners('message') } catch { /* ignore */ }
      try {
        if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
          if (force) client.terminate()
          else client.close()
        }
      } catch { /* ignore */ }
      try { upstream.removeAllListeners('message') } catch { /* ignore */ }
      try {
        if (upstream.readyState === WebSocket.OPEN) {
          if (force) upstream.terminate()
          else upstream.close()
        } else if (upstream.readyState === WebSocket.CONNECTING) {
          upstream.terminate()
        }
      } catch { /* ignore */ }
    }
    activeCleanups.add(cleanup)

    client.on('error', () => cleanup(true))
    client.on('close', () => cleanup(false))
    // 常驻 error 吸收监听（挂到 socket 生命周期结束自然回收）
    upstream.on('error', () => { if (!done) cleanup(true) })
    upstream.on('close', () => {
      if (done) return
      try { if (client.readyState === WebSocket.OPEN) client.close(1011, 'rosbridge upstream closed') } catch { /* ignore */ }
      cleanup(true)
    })

    upstream.on('open', () => {
      if (done) {
        try { upstream.close() } catch { /* ignore */ }
        return
      }
      upOpen = true
      for (const item of pending) {
        if (upstream.readyState !== WebSocket.OPEN) break
        try { upstream.send(item.raw, { binary: false }) } catch { break }
      }
      pending.length = 0
      pendingBytes = 0
    })

    upstream.on('message', (data, isBinary) => {
      if (done || client.readyState !== WebSocket.OPEN) return
      if (client.bufferedAmount > MAX_CLIENT_BACKLOG) {
        try { client.close(1013, 'client too slow') } catch { /* ignore */ }
        cleanup(true)
        return
      }
      try { client.send(data, { binary: isBinary }) } catch { cleanup(true) }
    })

    const sendReject = (frame, reason) => {
      if (client.readyState !== WebSocket.OPEN) return
      const out = []
      if (frame.op === 'call_service' && frame.id) {
        out.push(JSON.stringify({ op: 'service_response', service: frame.service, id: frame.id, result: false, values: `403 ${reason}` }))
      }
      out.push(JSON.stringify({ op: 'status', level: 'error', msg: `403 ${reason}`, ...(frame.id ? { id: frame.id } : {}) }))
      for (const s of out) {
        try { client.send(s) } catch { /* ignore */ }
      }
    }

    client.on('message', (data, isBinary) => {
      if (done) return
      if (isBinary) {
        sendReject({ op: 'binary' }, '不支持二进制 rosbridge 帧')
        return
      }
      const raw = typeof data === 'string' ? data : data.toString('utf8')
      let frame
      try { frame = JSON.parse(raw) } catch {
        sendReject({ op: 'invalid' }, '非法 JSON 报文')
        return
      }

      // 每条入站帧实时重查会话：退出登录、角色变更、Token 过期立即生效
      const liveSession = typeof resolveSession === 'function' ? resolveSession(token) : null
      if (!liveSession) {
        sendReject(frame, '401 登录状态已失效，请重新登录')
        try { client.close(4401, 'unauthorized') } catch { /* ignore */ }
        cleanup(true)
        return
      }

      const verdict = isAllowedRosFrame(liveSession, frame, {
        isEstopActive: getEstopActive,
        allowInitialPoseTopic,
        allowLegacyMapEditorTopic,
      })
      if (!verdict.allow) {
        sendReject(frame, verdict.reason)
        const now = Date.now()
        if (now - lastRejectLogAt >= 5000) {
          lastRejectLogAt = now
          try {
            addLog({
              username: liveSession.username || 'unknown',
              role: liveSession.role || 'unknown',
              commandType: 'ros_acl_reject',
              params: { op: frame.op, topic: frame.topic || '', service: frame.service || '', reason: verdict.reason },
              result: 'failed',
              message: `网关拦截越权 ROS 操作: ${verdict.reason}`,
            })
          } catch { /* 日志失败不影响拦截 */ }
        }
        return
      }

      if (upOpen && upstream.readyState === WebSocket.OPEN) {
        if (upstream.bufferedAmount > MAX_UPSTREAM_BACKLOG) {
          logger.warn?.('[ros-gateway] 上游写入缓冲超限，断开慢上游连接')
          cleanup(true)
          return
        }
        try { upstream.send(raw, { binary: false }) } catch { cleanup(true) }
      } else {
        if (pending.length >= MAX_PENDING_FRAMES || pendingBytes + raw.length > MAX_PENDING_BYTES) {
          cleanup(true)
          return
        }
        pending.push({ raw })
        pendingBytes += raw.length
      }
    })
  }

  return {
    handleUpgrade,
    close() {
      closed = true
      for (const fn of [...activeCleanups]) {
        try { fn(true) } catch { /* ignore */ }
      }
      activeCleanups.clear()
      try { wss.close() } catch { /* ignore */ }
      return Promise.resolve()
    },
  }
}
