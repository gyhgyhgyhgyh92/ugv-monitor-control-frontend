import { describe, expect, it } from 'vitest'
import { withRosToken, sanitizeWsUrl, normalizeGatewayBaseUrl, getDefaultRosGatewayBaseUrl } from '../../src/utils/rosUrl'

describe('ROS 网关 WS URL 工具', () => {
  it('withRosToken 正确编码 token 且不重复叠加旧 token', () => {
    const u1 = withRosToken('ws://127.0.0.1:3001/api/rosbridge', 'abc 123')
    expect(u1).toBe('ws://127.0.0.1:3001/api/rosbridge?token=abc+123')
    const u2 = withRosToken(u1, 'new_token')
    expect(u2).toBe('ws://127.0.0.1:3001/api/rosbridge?token=new_token')
    expect(withRosToken(u2, '')).toBe('ws://127.0.0.1:3001/api/rosbridge')
    expect(withRosToken('/api/rosbridge', 'tk')).toBe('/api/rosbridge?token=tk')
  })

  it('sanitizeWsUrl 去除 token 参数保留其余参数', () => {
    expect(sanitizeWsUrl('ws://127.0.0.1:3001/api/rosbridge?token=secret')).toBe('ws://127.0.0.1:3001/api/rosbridge')
    expect(sanitizeWsUrl('ws://127.0.0.1:3001/api/rosbridge?a=1&token=secret')).toBe('ws://127.0.0.1:3001/api/rosbridge?a=1')
  })

  it('normalizeGatewayBaseUrl 接受裸 host:port 并规范为 /api/rosbridge 基础地址', () => {
    expect(normalizeGatewayBaseUrl('192.168.88.128:3001')).toBe('ws://192.168.88.128:3001/api/rosbridge')
    expect(normalizeGatewayBaseUrl('ws://192.0.2.123:19099/')).toBe('ws://192.0.2.123:19099/api/rosbridge')
    expect(normalizeGatewayBaseUrl('ws://127.0.0.1:3001/api/rosbridge?token=old')).toBe('ws://127.0.0.1:3001/api/rosbridge')
    expect(() => normalizeGatewayBaseUrl('ftp://1.2.3.4')).toThrow()
  })

  it('默认网关地址指向 /api/rosbridge', () => {
    expect(getDefaultRosGatewayBaseUrl()).toMatch(/^wss?:\/\/.+\/api\/rosbridge$/)
  })
})
