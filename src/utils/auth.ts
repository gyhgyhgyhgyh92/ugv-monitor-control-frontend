// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/utils/auth.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
const TOKEN_KEY = 'Admin-Token'

export function getToken(): string {
  try {
    const localVal = localStorage.getItem(TOKEN_KEY)
    if (localVal) return localVal
  } catch { /* localStorage 不可用时继续读 sessionStorage */ }
  try {
    return sessionStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

/** 勾选记住登录写 localStorage（跨会话持久），未勾选写 sessionStorage（仅当前标签页会话）。 */
export function setToken(token: string, remember = true): void {
  try {
    if (remember) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* 忽略隐私模式存储异常 */ }
  try {
    if (!remember) sessionStorage.setItem(TOKEN_KEY, token)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch { /* 忽略隐私模式存储异常 */ }
}

export function removeToken(): void {
  try { localStorage.removeItem(TOKEN_KEY) } catch { /* 忽略隐私模式存储异常 */ }
  try { sessionStorage.removeItem(TOKEN_KEY) } catch { /* 忽略隐私模式存储异常 */ }
}
