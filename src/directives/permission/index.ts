// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/directive/permission/index.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import type { App, Directive, DirectiveBinding } from 'vue'
import { useUserStore } from '@/pinia/user'
import { hasPermission } from '@/utils/permission'

function checkPermi(el: HTMLElement, binding: DirectiveBinding) {
  const { value } = binding
  if (!value || (typeof value !== 'string' && !Array.isArray(value))) {
    throw new Error('请设置操作权限标签值')
  }
  const required = Array.isArray(value) ? value : [value]
  const store = useUserStore()
  if (!hasPermission(store.permissions, required) && el.parentNode) {
    el.parentNode.removeChild(el)
  }
}

export const hasPermi: Directive = {
  mounted: checkPermi,
  updated: checkPermi
}

export const hasPerm = hasPermi

function checkRoles(el: HTMLElement, binding: DirectiveBinding) {
  const { value } = binding
  if (!value || (typeof value !== 'string' && !Array.isArray(value))) {
    throw new Error('请设置角色权限标签值')
  }
  const required: string[] = Array.isArray(value) ? value : [value]
  const roles = useUserStore().roles || []
  const ok = roles.includes('admin') || required.some((role) => roles.includes(role))
  if (!ok && el.parentNode) {
    el.parentNode.removeChild(el)
  }
}

export const hasRoles: Directive = {
  mounted: checkRoles,
  updated: checkRoles
}

export const permissionDirectives = { hasPermi, hasRoles }

export function setupPermissionDirectives(app: App) {
  app.directive('hasPermi', hasPermi)
  app.directive('hasRoles', hasRoles)
}
