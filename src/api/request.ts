// Source: https://github.com/pure-admin/vue-pure-admin (069131a9c82a717383aade6a7c8b3ea0686d61dd) — src/utils/http/index.ts | License: MIT | 说明: 基于上游源码迁移并适配
// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/utils/request.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import axios, { type AxiosRequestConfig, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { ElLoading, ElMessage, ElMessageBox } from 'element-plus'
import { saveAs } from 'file-saver'
import { getToken, removeToken } from '@/utils/auth'
import { blobValidate, tansParams } from '@/utils/ruoyi'

declare module 'axios' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 模块声明合并必须与 axios 原泛型参数名 D/P 保持一致
  interface AxiosRequestConfig<D = any, P = any> {
    isToken?: boolean
    silentError?: boolean
    retryable?: boolean
    retryTimes?: number
    retryDelayMs?: number
    repeatSubmit?: boolean
    __retryCount?: number
  }
}

export interface RequestExtraConfig {
  isToken?: boolean
  silentError?: boolean
  retryable?: boolean
  retryTimes?: number
  retryDelayMs?: number
  repeatSubmit?: boolean
}

export type CustomRequestConfig = AxiosRequestConfig

type InternalConfig = AxiosRequestConfig & RequestExtraConfig & { __retryCount?: number }

const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '',
  timeout: 15000
})

// 防止重复提交：key -> 最近一次提交时间戳
const recentSubmits = new Map<string, number>()
let isReloginShowing = false

function shouldDefaultRetry(url?: string): boolean {
  if (!url || url.includes('/estop')) return false
  return url.startsWith('/api/control/') || url.startsWith('/api/tasks/')
}

function canRetryByError(error: any): boolean {
  if (axios.isCancel(error)) return false
  if (error.__businessError) return Number(error.code) === 503
  const status = error.response?.status
  return !error.response || status === 408 || Number(status) >= 500
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

service.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const headerFlags = (config.headers || {}) as Record<string, any>
    const isToken = config.isToken ?? headerFlags.isToken
    const repeatSubmit = config.repeatSubmit ?? headerFlags.repeatSubmit
    const token = getToken()
    if (isToken !== false && token) {
      config.headers.Authorization = 'Bearer ' + token
    }

    const method = (config.method || '').toLowerCase()
    if ((method === 'post' || method === 'put') && repeatSubmit !== false && config.__retryCount === undefined) {
      const key = `${config.url}:${typeof config.data === 'string' ? config.data : JSON.stringify(config.data)}`
      const now = Date.now()
      const last = recentSubmits.get(key)
      if (last !== undefined && now - last < 500) {
        return Promise.reject(new axios.CanceledError('重复提交已拦截'))
      }
      recentSubmits.set(key, now)
      if (recentSubmits.size > 500) {
        for (const [k, time] of recentSubmits) {
          if (now - time > 5000) recentSubmits.delete(k)
        }
      }
    }
    return config
  },
  (error) => Promise.reject(error)
)

async function handleRequestError(
  error: any,
  retryFn: (cfg: InternalConfig) => Promise<any> = (cfg) => service.request(cfg as any)
): Promise<any> {
  if (axios.isCancel(error)) {
    return Promise.reject(error)
  }

  const cfg: InternalConfig = error.config || {}
  const retryable = cfg.retryable ?? shouldDefaultRetry(cfg.url)
  const canRetryError = canRetryByError(error)
  const maxRetries = cfg.retryTimes ?? 3
  const count = cfg.__retryCount || 0

  // 可重试且未耗尽时直接重放并 return，不弹中间错误提示
  if (retryable && canRetryError && count < maxRetries) {
    const nextCfg: InternalConfig = { ...cfg, __retryCount: count + 1 }
    await sleep(cfg.retryDelayMs ?? 500)
    return retryFn(nextCfg)
  }

  const status: number | undefined = error.__businessError ? Number(error.code) : error.response?.status
  const backendMsg = error.response?.data?.msg
  const msg = backendMsg
    || (status === 401 ? '登录状态已过期，请重新登录' : '')
    || (error.__businessError ? error.message : '')
    || (!error.response ? '网络连接异常，请检查网络或服务状态' : '')
    || (canRetryError && retryable ? '指令发送失败，请检查设备连接状态' : `请求失败${status ? `（状态码 ${status}）` : ''}`)

  // 标记拦截器已弹过提示，业务层 catch 据此去重（保留重试耗尽弹窗与静默配置原语义）
  let notified = false
  if (status === 401) {
    const headerFlags = (cfg.headers || {}) as Record<string, any>
    const noTokenWhitelist = (cfg.isToken ?? headerFlags.isToken) === false
    if (!noTokenWhitelist && !isReloginShowing) {
      isReloginShowing = true
      notified = true
      ElMessageBox.confirm('登录状态已过期，请重新登录', '系统提示', {
        type: 'warning',
        confirmButtonText: '重新登录',
        cancelButtonText: '取消'
      })
        .then(() => {
          removeToken()
          window.location.href = '/login'
        })
        .catch(() => {})
        .finally(() => {
          isReloginShowing = false
        })
    }
  } else if (canRetryError && retryable) {
    if (!cfg.silentError) {
      notified = true
      ElMessageBox.alert(`指令发送失败（已重试 ${maxRetries} 次），请检查设备连接状态`, '控制指令发送失败', {
        type: 'error',
        confirmButtonText: '知道了'
      }).catch(() => {})
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('ugv-command-retry-exhausted', {
          detail: { url: cfg.url, retries: maxRetries, message: msg }
        })
      )
    }
  } else if (!cfg.silentError) {
    ElMessage.error(msg)
    notified = true
  }

  if (error.__businessError) {
    error.message = msg
    if (notified) error.__notified = true
    return Promise.reject(error)
  }
  const err: any = new Error(msg)
  err.code = status ?? error.code
  err.response = error.response
  if (notified) err.__notified = true
  return Promise.reject(err)
}

service.interceptors.response.use(
  (response: AxiosResponse) => {
    const cfg = response.config as InternalConfig
    if (cfg.responseType === 'blob' || cfg.responseType === 'arraybuffer') {
      return response.data
    }
    const res = response.data
    if (res && typeof res === 'object' && 'code' in res) {
      if (Number(res.code) === 200) {
        return res
      }
      const err: any = new Error(res.msg || '操作失败')
      err.code = Number(res.code)
      err.__businessError = true
      err.response = response
      err.config = response.config
      return handleRequestError(err)
    }
    return res
  },
  (error) => handleRequestError(error)
)

// AxiosInstance 本身可调用且自带 get/post/put/delete/request 方法
const request = service

export async function download(
  url: string,
  params: Record<string, any>,
  fileName: string
): Promise<void> {
  const loadingInstance = ElLoading.service({
    text: '正在下载数据，请稍候',
    background: 'rgba(0, 0, 0, 0.7)'
  })
  try {
    const resp = (await request({
      url,
      method: 'post',
      data: params,
      transformRequest: [(data) => tansParams(data)],
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      responseType: 'blob',
      silentError: true
    } as AxiosRequestConfig)) as unknown as Blob

    if (blobValidate(resp)) {
      saveAs(new Blob([resp]), fileName)
    } else {
      const text = await resp.text()
      const rspObj = JSON.parse(text)
      ElMessage.error(rspObj.msg || '下载文件失败')
    }
  } catch {
    ElMessage.error('下载文件出现错误，请联系管理员！')
  } finally {
    loadingInstance.close()
  }
}

export default request
export { request, service }
