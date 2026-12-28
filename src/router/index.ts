import { ref, type Ref } from 'vue'
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useUserStore } from '@/pinia/user'
import { filterMenusByRoles } from '@/utils/permission'

const MainLayout = () => import('@/layouts/MainLayout.vue')
const LoginLayout = () => import('@/layouts/LoginLayout.vue')
const LoginView = () => import('@/views/login/LoginView.vue')
const ForbiddenView = () => import('@/views/error/ForbiddenView.vue')
const NotFoundView = () => import('@/views/error/NotFoundView.vue')

/** 动态权限路由池（登录后按角色权限通过 addRoute 动态注册） */
export const asyncChildRoutes: RouteRecordRaw[] = [
  {
    path: 'monitor',
    name: 'Monitor',
    component: () => import('@/views/monitor/MonitorView.vue'),
    meta: { title: '实时监控', roles: ['admin', 'operator', 'viewer'], icon: 'Monitor' },
  },
  {
    path: 'perception',
    name: 'Perception',
    component: () => import('@/views/perception/PerceptionView.vue'),
    meta: { title: '感知与视频', roles: ['admin', 'operator', 'viewer'], icon: 'VideoCamera' },
  },
  {
    path: 'control',
    name: 'Control',
    component: () => import('@/views/control/ControlView.vue'),
    meta: { title: '任务与手动控制', roles: ['admin', 'operator'], icon: 'Pointer' },
  },
  {
    path: 'alarms',
    name: 'Alarms',
    component: () => import('@/views/alarm/AlarmLogView.vue'),
    meta: { title: '告警与日志', roles: ['admin', 'operator', 'viewer'], icon: 'Bell' },
  },
  {
    path: 'history',
    name: 'History',
    component: () => import('@/views/history/HistoryView.vue'),
    meta: { title: '历史与回放', roles: ['admin', 'operator', 'viewer'], icon: 'DataLine' },
  },
  {
    path: 'users',
    name: 'Users',
    component: () => import('@/views/user/UserManageView.vue'),
    meta: { title: '用户与权限', roles: ['admin'], icon: 'User' },
  },
]

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    component: LoginLayout,
    children: [{ path: '', name: 'Login', component: LoginView, meta: { public: true, title: '用户登录' } }],
  },
  {
    path: '/',
    name: 'RootLayout',
    component: MainLayout,
    redirect: '/monitor',
    children: [
      { path: '403', name: 'Forbidden', component: ForbiddenView, meta: { title: '无权限访问', roles: ['admin', 'operator', 'viewer'] } },
      { path: '404', name: 'NotFound', component: NotFoundView, meta: { title: '页面不存在', roles: ['admin', 'operator', 'viewer'] } },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

/** 当前用户可见菜单（供侧边栏与移动端 Tabbar 渲染）。 */
export const menuItems: Ref<RouteRecordRaw[]> = ref([])

let addedRouteNames: string[] = []
let currentRoleSignature = ''

function removeDynamicRoutes() {
  for (const name of addedRouteNames) {
    if (router.hasRoute(name)) router.removeRoute(name)
  }
  if (router.hasRoute('CatchAll404')) router.removeRoute('CatchAll404')
  addedRouteNames = []
  menuItems.value = []
}

/**
 * 按角色过滤并动态注册可访问路由。
 * @param roles 用户角色数组
 * @returns 过滤后可访问的路由项
 */
export function registerDynamicRoutes(roles: string[]): RouteRecordRaw[] {
  removeDynamicRoutes()
  const allowed = filterMenusByRoles(asyncChildRoutes as any[], roles) as RouteRecordRaw[]
  menuItems.value = allowed
  for (const r of allowed) {
    router.addRoute('RootLayout', r)
    if (r.name) addedRouteNames.push(String(r.name))
  }
  // 兜底通配：若访问的是存在但无权限的路径则进 403，否则进 404
  router.addRoute({
    path: '/:pathMatch(.*)*',
    name: 'CatchAll404',
    redirect: (to) => {
      const target = to.path.replace(/^\//, '').split('/')[0]
      const known = asyncChildRoutes.find((r) => r.path === target)
      if (known && known.meta?.roles && !roles.some((role) => (known.meta!.roles as string[]).includes(role))) {
        return '/403'
      }
      return '/404'
    },
  })
  addedRouteNames.push('CatchAll404')
  currentRoleSignature = [...roles].sort().join(',')
  return allowed
}

router.beforeEach(async (to) => {
  document.title = `${to.meta?.title ? to.meta.title + ' - ' : ''}无人车实时监控与任务控制系统`
  const userStore = useUserStore()

  if (to.path === '/login') {
    if (userStore.token) return { path: '/monitor' }
    return true
  }

  if (!userStore.token) {
    return { path: '/login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : {} }
  }

  // 刷新页面后 token 尚在但角色/权限未加载，先拉取 getInfo 恢复会话
  if (userStore.roles.length === 0) {
    const ok = await userStore.getInfo()
    if (!ok) {
      await userStore.logout()
      return { path: '/login', query: { redirect: to.fullPath } }
    }
  }

  const sig = [...userStore.roles].sort().join(',')
  if (!addedRouteNames.length || sig !== currentRoleSignature) {
    registerDynamicRoutes(userStore.roles)
    return { ...to, replace: true }
  }

  // 兜底角色 meta 检查
  const metaRoles = to.meta?.roles as string[] | undefined
  if (metaRoles && metaRoles.length && !metaRoles.includes('*')) {
    const pass = metaRoles.some((r) => userStore.roles.includes(r))
    if (!pass) return { path: '/403' }
  }
  return true
})

export function resetRouterOnLogout() {
  removeDynamicRoutes()
  currentRoleSignature = ''
}

export default router
