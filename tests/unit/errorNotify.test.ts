// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'

vi.mock('element-plus', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    ElMessage: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
    ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')), alert: vi.fn(() => Promise.resolve()) },
  }
})

import { ElMessage, ElMessageBox } from 'element-plus'
import { service } from '@/api/request'

function httpError(config: InternalAxiosRequestConfig, status: number, msg: string) {
  return Object.assign(new Error(`HTTP ${status}`), {
    config,
    response: { status, statusText: '', data: { code: status, msg }, headers: {}, config },
  })
}

describe('Axios 错误提示单一出口标记 __notified（BUG-003）', () => {
  let origAdapter: any
  beforeEach(() => {
    origAdapter = service.defaults.adapter
    vi.clearAllMocks()
  })
  afterEach(() => {
    service.defaults.adapter = origAdapter
    vi.restoreAllMocks()
  })

  it('HTTP 500 非静默请求拦截器弹一次 Toast 并标记 __notified=true，业务层可据此去重', async () => {
    service.defaults.adapter = async (cfg: any) => { throw httpError(cfg, 500, '模拟后端角色服务异常') }
    try {
      await service({ url: '/api/system/users/2/role', method: 'put', data: { role: 'viewer' }, silentError: false })
      throw new Error('should reject')
    } catch (e: any) {
      expect(e.message).toBe('模拟后端角色服务异常')
      expect(e.__notified).toBe(true)
      if (!e.__notified) ElMessage.error(e.message)
    }
    expect(ElMessage.error).toHaveBeenCalledTimes(1)
  })

  it('silentError=true 不弹 Toast 且 __notified 不置真，交由视图层弹一次', async () => {
    service.defaults.adapter = async (cfg: any) => { throw httpError(cfg, 500, '静默异常') }
    let caught: any = null
    try {
      await service({ url: '/api/x', method: 'get', silentError: true })
    } catch (e: any) { caught = e }
    expect(caught).toBeTruthy()
    expect(caught.__notified).toBeUndefined()
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it('控制指令重试耗尽仍弹 alert 保留原契约并带 __notified 标记', async () => {
    service.defaults.adapter = async (cfg: any) => { throw httpError(cfg, 503, '不可用') }
    try {
      await service({ url: '/api/control/command', method: 'post', data: {}, retryable: true, retryTimes: 3, retryDelayMs: 0, silentError: false })
    } catch (e: any) {
      expect(e.__notified).toBe(true)
    }
    expect(ElMessageBox.alert).toHaveBeenCalledTimes(1)
    expect(ElMessage.error).not.toHaveBeenCalled()
  })
})
