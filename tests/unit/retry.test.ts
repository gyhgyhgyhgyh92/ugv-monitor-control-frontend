// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'
import { service } from '@/api/request'

type MockAdapter = (config: InternalAxiosRequestConfig) => Promise<any>

function httpError(config: InternalAxiosRequestConfig, status: number, msg: string) {
  return Object.assign(new Error(`HTTP ${status}`), {
    config,
    response: { status, statusText: '', data: { code: status, msg }, headers: {}, config },
  })
}

describe('axios request 拦截器重试策略（A23/A24）', () => {
  let origAdapter: any

  beforeEach(() => {
    origAdapter = service.defaults.adapter
  })

  afterEach(() => {
    service.defaults.adapter = origAdapter
    vi.restoreAllMocks()
  })

  it('持续 HTTP 503 的控制指令：首发 1 次 + 重试 3 次共 4 次后 reject，并派发重试耗尽事件', async () => {
    let calls = 0
    const adapter: MockAdapter = async (config) => {
      calls += 1
      throw httpError(config, 503, '设备服务不可用')
    }
    service.defaults.adapter = adapter
    const exhaustedListener = vi.fn()
    window.addEventListener('ugv-command-retry-exhausted', exhaustedListener)

    await expect(service({
      url: '/api/control/command',
      method: 'post',
      data: { linear: 1, angular: 0 },
      retryable: true,
      retryDelayMs: 0,
      silentError: true,
      repeatSubmit: false,
    })).rejects.toBeTruthy()

    expect(calls).toBe(4)
    expect(exhaustedListener).toHaveBeenCalledTimes(1)
    expect((exhaustedListener.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
      url: '/api/control/command',
      retries: 3,
    })
    window.removeEventListener('ugv-command-retry-exhausted', exhaustedListener)
  })

  it('前 2 次 503 失败、第 3 次成功：共调用 3 次并 resolve 业务 body', async () => {
    let calls = 0
    const adapter: MockAdapter = async (config) => {
      calls += 1
      if (calls < 3) throw httpError(config, 503, '暂时不可用')
      return {
        data: { code: 200, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    service.defaults.adapter = adapter

    const res: any = await service({
      url: '/api/control/command',
      method: 'post',
      data: { linear: 0.5, angular: 0 },
      retryable: true,
      retryDelayMs: 0,
      silentError: true,
      repeatSubmit: false,
    })

    expect(calls).toBe(3)
    expect(res).toEqual({ code: 200, data: { ok: true } })
  })

  it('HTTP 403 即使 retryable:true 也不重试（调用 1 次即 reject）', async () => {
    let calls = 0
    service.defaults.adapter = (async (config) => {
      calls += 1
      throw httpError(config, 403, '无权限')
    }) as MockAdapter

    await expect(service({
      url: '/api/control/command',
      method: 'post',
      data: {},
      retryable: true,
      retryDelayMs: 0,
      silentError: true,
      repeatSubmit: false,
    })).rejects.toMatchObject({ code: 403 })

    expect(calls).toBe(1)
  })

  it('业务 code:500（参数错误）即使 HTTP 200 也不重试（调用 1 次即 reject）', async () => {
    let calls = 0
    service.defaults.adapter = (async (config) => {
      calls += 1
      return {
        data: { code: 500, msg: '参数错误' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }) as MockAdapter

    await expect(service({
      url: '/api/control/command',
      method: 'post',
      data: { linear: -99 },
      retryable: true,
      retryDelayMs: 0,
      silentError: true,
      repeatSubmit: false,
    })).rejects.toBeTruthy()

    expect(calls).toBe(1)
  })

  it('急停接口 /api/control/estop 默认豁免重试：HTTP 503 也只调用 1 次', async () => {
    let calls = 0
    service.defaults.adapter = (async (config) => {
      calls += 1
      throw httpError(config, 503, '设备服务不可用')
    }) as MockAdapter

    await expect(service({
      url: '/api/control/estop',
      method: 'post',
      data: { commandId: 'estop_test_1' },
      silentError: true,
      repeatSubmit: false,
    })).rejects.toBeTruthy()

    expect(calls).toBe(1)
  })
})
