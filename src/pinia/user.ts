// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/store/modules/user.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import { defineStore, getActivePinia } from 'pinia'
import { computed, ref } from 'vue'
import { getToken, removeToken, setToken } from '@/utils/auth'
import { getInfo as getInfoApi, login as loginApi, logout as logoutApi } from '@/api/auth'
import { getPermissionsByRole, hasPermission } from '@/utils/permission'
import { rosApi } from '@/api/ros'

export const useUserStore = defineStore('user', () => {
  const token = ref<string>(getToken())
  const userId = ref<number | string>('')
  const name = ref('')
  const nickname = ref('')
  const avatar = ref('')
  const roles = ref<string[]>([])
  const permissions = ref<string[]>([])
  const isLoggedIn = computed(() => !!token.value)

  // 切换账号或退出前断开旧 ROS/传感器连接，防止下一账号复用上一账号带旧 Token 的 WS 连接
  async function cleanupConnections(): Promise<void> {
    try { rosApi.disconnectRobot() } catch { /* ignore */ }
    const p = getActivePinia()
    try {
      const [{ useSensorStore }, { useRobotStore }] = await Promise.all([
        import('@/pinia/sensor'),
        import('@/pinia/robot'),
      ])
      useSensorStore(p).stop()
      useRobotStore(p).wsUrlOverride = ''
    } catch { /* 测试或未挂载环境无相关 store 时忽略 */ }
  }

  async function login(userInfo: { username: string; password: string; rememberMe?: boolean }): Promise<void> {
    const res: any = await loginApi({
      username: userInfo.username,
      password: userInfo.password,
      rememberMe: userInfo.rememberMe,
      clientId: import.meta.env.VITE_APP_CLIENT_ID || 'ugv-web',
      grantType: 'password'
    })
    const tokenVal = res?.data?.access_token || res?.access_token
    if (!tokenVal) {
      throw new Error(res?.msg || '登录失败，未返回访问令牌')
    }
    await cleanupConnections()
    setToken(tokenVal, userInfo.rememberMe !== false)
    token.value = tokenVal
    const ok = await getInfo()
    if (!ok) {
      throw new Error('登录成功但获取用户信息失败')
    }
  }

  async function getInfo(): Promise<boolean> {
    try {
      const res: any = await getInfoApi()
      const body = res?.data ? res.data : res
      const user = body?.user
      if (!user) return false

      const nextRoles = Array.isArray(body.roles) && body.roles.length > 0 ? body.roles : ['viewer']
      const nextPermissions =
        Array.isArray(body.permissions) && body.permissions.length > 0
          ? body.permissions
          : [...new Set(nextRoles.flatMap((role: string) => getPermissionsByRole(role)))]

      userId.value = user.userId
      name.value = user.userName || ''
      nickname.value = user.nickName || user.userName || ''
      avatar.value = user.avatar || ''
      roles.value = nextRoles
      permissions.value = nextPermissions
      return true
    } catch {
      return false
    }
  }

  async function logout(): Promise<void> {
    try {
      await logoutApi()
    } catch {
      // 后端注销失败也清理本地会话
    }
    await cleanupConnections()
    token.value = ''
    userId.value = ''
    name.value = ''
    nickname.value = ''
    avatar.value = ''
    roles.value = []
    permissions.value = []
    removeToken()
  }

  function hasPerm(required: string | string[]): boolean {
    return hasPermission(permissions.value, required)
  }

  function setAvatar(value: string) {
    avatar.value = value
  }

  return {
    token,
    userId,
    name,
    nickname,
    avatar,
    roles,
    permissions,
    isLoggedIn,
    login,
    getInfo,
    logout,
    hasPerm,
    setAvatar
  }
})
