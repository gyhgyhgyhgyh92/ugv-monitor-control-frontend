// 为本工程编写的接口/权限辅助模块（配合迁移模块使用）
import { describe, expect, it } from 'vitest'
import {
  ROLE_PERMISSIONS,
  filterMenusByRoles,
  getPermissionsByRole,
  hasPermission
} from '@/utils/permission'

describe('utils/permission', () => {
  describe('hasPermission', () => {
    const adminPerms = getPermissionsByRole('admin')
    const operatorPerms = getPermissionsByRole('operator')
    const viewerPerms = getPermissionsByRole('viewer')

    it('admin 通配符匹配任意权限字符串与数组', () => {
      expect(hasPermission(adminPerms, 'control:manual')).toBe(true)
      expect(hasPermission(adminPerms, 'any:unknown:perm')).toBe(true)
      expect(hasPermission(adminPerms, ['alarm:ack', 'task:manage'])).toBe(true)
    })

    it('operator 匹配自身权限，不匹配规则配置等越权权限', () => {
      expect(hasPermission(operatorPerms, 'control:manual')).toBe(true)
      expect(hasPermission(operatorPerms, 'alarm:ack')).toBe(true)
      expect(hasPermission(operatorPerms, 'alarm:rule')).toBe(false)
      expect(hasPermission(operatorPerms, ['alarm:ack', 'task:manage'])).toBe(true)
      expect(hasPermission(operatorPerms, ['user:manage', 'alarm:rule'])).toBe(false)
    })

    it('viewer 仅有查看权限', () => {
      expect(hasPermission(viewerPerms, 'monitor:view')).toBe(true)
      expect(hasPermission(viewerPerms, 'history:view')).toBe(true)
      expect(hasPermission(viewerPerms, 'control:manual')).toBe(false)
      expect(hasPermission(viewerPerms, 'alarm:ack')).toBe(false)
    })

    it('处理空数组、空权限与 null/undefined 边界', () => {
      expect(hasPermission(operatorPerms, [])).toBe(true)
      expect(hasPermission([], [])).toBe(true)
      expect(hasPermission([], 'monitor:view')).toBe(false)
      expect(hasPermission(undefined, 'monitor:view')).toBe(false)
      expect(hasPermission(null, 'monitor:view')).toBe(false)
    })
  })

  describe('getPermissionsByRole', () => {
    it('三角色返回值与 ROLE_PERMISSIONS 一致且为副本', () => {
      for (const role of ['admin', 'operator', 'viewer']) {
        const list = getPermissionsByRole(role)
        expect(list).toEqual(ROLE_PERMISSIONS[role])
        expect(list).not.toBe(ROLE_PERMISSIONS[role])
        list.push('mutated:item')
        expect(ROLE_PERMISSIONS[role]).not.toContain('mutated:item')
      }
      expect(getPermissionsByRole('unknown')).toEqual([])
    })
  })

  describe('filterMenusByRoles', () => {
    const routes = [
      {
        path: '/menu',
        children: [
          { path: '/monitor', meta: { title: '监控' } },
          { path: '/control', meta: { roles: ['admin', 'operator'] } },
          { path: '/users', meta: { roles: ['admin'] } }
        ]
      },
      {
        path: '/system-dir',
        children: [{ path: '/users-only', meta: { roles: ['admin'] } }]
      }
    ]

    it('admin 全部菜单可见', () => {
      const visible = filterMenusByRoles(routes, ['admin'])
      expect(visible).toHaveLength(2)
      const children = visible[0].children!.map((item) => item.path)
      expect(children).toEqual(['/monitor', '/control', '/users'])
      expect(visible[1].children!.map((item) => item.path)).toContain('/users-only')
    })

    it('operator 可见 /control 但不可见 /users，纯目录空子节点被剔除', () => {
      const visible = filterMenusByRoles(routes, ['operator'])
      expect(visible).toHaveLength(1)
      expect(visible[0].path).toBe('/menu')
      const children = visible[0].children!.map((item) => item.path)
      expect(children).toContain('/control')
      expect(children).toContain('/monitor')
      expect(children).not.toContain('/users')
    })

    it('viewer 看不到 /control 与 /users，且不修改原始路由树', () => {
      const visible = filterMenusByRoles(routes, ['viewer'])
      expect(visible).toHaveLength(1)
      const children = visible[0].children!.map((item) => item.path)
      expect(children).toEqual(['/monitor'])
      expect(routes[0].children).toHaveLength(3)
      expect(routes[1].children).toHaveLength(1)
    })
  })
})
