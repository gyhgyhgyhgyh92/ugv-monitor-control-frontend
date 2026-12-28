// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/api/types.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
export interface LoginData {
  username?: string
  password?: string
  rememberMe?: boolean
  socialCode?: string
  socialState?: string
  source?: string
  code?: string
  uuid?: string
  tenantId?: string
  clientId?: string
  grantType?: string
}

export interface LoginResult {
  access_token: string
}

export interface UserInfoData {
  user: {
    userId: number | string
    userName: string
    nickName: string
    avatar: string
  }
  roles: string[]
  permissions: string[]
}
