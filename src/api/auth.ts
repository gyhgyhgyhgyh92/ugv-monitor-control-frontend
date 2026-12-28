// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/api/login.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import request from './request'
import type { LoginData } from '@/types/auth'

export function login(data: LoginData): Promise<any> {
  return request({
    url: '/api/auth/login',
    method: 'post',
    data,
    isToken: false,
    repeatSubmit: false,
    headers: { isToken: false, repeatSubmit: false },
    silentError: true
  })
}

export function logout(): Promise<any> {
  return request({
    url: '/api/auth/logout',
    method: 'post',
    silentError: true
  })
}

export function getInfo(): Promise<any> {
  return request({
    url: '/api/system/user/getInfo',
    method: 'get',
    silentError: true
  })
}
