// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/utils/auth.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
const TOKEN_KEY = 'Admin-Token'

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // 隐私模式下 localStorage 不可用时静默降级
  }
}

export function removeToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    // 忽略隐私模式存储异常
  }
}
