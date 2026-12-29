// ROS WebSocket 网关 URL 工具：默认同源网关地址、token 注入、脱敏与规范化（纯函数，无副作用）

export function getDefaultRosGatewayBaseUrl(): string {
  const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined || '').trim()
  if (apiBase) {
    try {
      const u = new URL(apiBase, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
      u.pathname = '/api/rosbridge'
      u.search = ''
      u.hash = ''
      return u.toString()
    } catch { /* 回退同源 */ }
  }
  const loc = typeof window !== 'undefined' && window.location ? window.location : null
  const proto = loc?.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = loc?.host || 'localhost'
  return `${proto}//${host}/api/rosbridge`
}

function parseWsUrl(url: string): { u: URL; relative: boolean } {
  const raw = String(url || '').trim()
  const relative = raw.startsWith('/')
  const u = new URL(raw, 'http://localhost')
  return { u, relative }
}

function formatWsUrl(u: URL, relative: boolean): string {
  if (relative) return `${u.pathname}${u.search}`
  return u.toString()
}

export function withRosToken(url: string, token: string): string {
  const { u, relative } = parseWsUrl(url)
  if (token) u.searchParams.set('token', token)
  else u.searchParams.delete('token')
  return formatWsUrl(u, relative)
}

export function sanitizeWsUrl(url: string): string {
  try {
    const { u, relative } = parseWsUrl(url)
    u.searchParams.delete('token')
    return formatWsUrl(u, relative)
  } catch {
    return String(url || '').replace(/([?&]token=)[^&]*/g, '$1')
  }
}

export function normalizeGatewayBaseUrl(input: string): string {
  const raw = String(input || '').trim()
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) && !/^wss?:\/\//i.test(raw)) {
    throw new Error('WebSocket 地址协议必须为 ws:// 或 wss://')
  }
  const withProto = /^wss?:\/\//i.test(raw)
    ? raw
    : `${typeof window !== 'undefined' && window.location?.protocol === 'https:' ? 'wss:' : 'ws:'}//${raw}`
  const u = new URL(withProto)
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new Error('WebSocket 地址协议必须为 ws:// 或 wss://')
  if (!u.hostname) throw new Error('WebSocket 地址缺少主机名')
  if (!u.pathname || u.pathname === '/') u.pathname = '/api/rosbridge'
  u.searchParams.delete('token')
  u.hash = ''
  return u.toString()
}
