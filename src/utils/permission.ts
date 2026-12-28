// 为本工程编写的接口/权限辅助模块（配合迁移模块使用）
export const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: ['*:*:*'],
  operator: [
    'monitor:view',
    'control:manual',
    'task:manage',
    'alarm:ack',
    'history:view',
    'history:export'
  ],
  viewer: ['monitor:view', 'history:view']
}

export const ROLE_NAMES: Record<string, string> = {
  admin: '管理员',
  operator: '操作员',
  viewer: '查看员'
}

export function hasPermission(
  permissions: string[] | undefined | null,
  required: string | string[]
): boolean {
  if (Array.isArray(required) && required.length === 0) return true
  if (!permissions || permissions.length === 0) return false
  if (permissions.includes('*:*:*')) return true
  if (Array.isArray(required)) {
    return required.some((item) => permissions.includes(item))
  }
  return !!required && permissions.includes(required)
}

export function getPermissionsByRole(role: string): string[] {
  return [...(ROLE_PERMISSIONS[role] || [])]
}

export function filterMenusByRoles<
  T extends { meta?: { roles?: string[] }; children?: T[] }
>(routes: T[], roles: string[]): T[] {
  const result: T[] = []
  for (const route of routes || []) {
    const metaRoles = route.meta?.roles
    if (metaRoles && metaRoles.length > 0 && !metaRoles.some((r) => (roles || []).includes(r))) {
      continue
    }
    const next: T = { ...route }
    if ('children' in route && Array.isArray(route.children)) {
      next.children = filterMenusByRoles(route.children, roles)
      if (next.children.length === 0 && !(route as Record<string, any>).component) {
        continue
      }
    }
    result.push(next)
  }
  return result
}
