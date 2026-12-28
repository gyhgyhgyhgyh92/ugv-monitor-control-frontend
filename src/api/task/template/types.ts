// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/api/task/template/types.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import type { TaskNode } from '@/types/index'

export interface PageQuery {
  pageNum?: number
  pageSize?: number
}

export interface TaskTemplateVO {
  id: string | number
  code: string
  name: string
  navigationMapId?: number
  sourcePoint: string
  destPoint: string
  priority?: number
  enabled: boolean
  remark?: string
  createTime?: string
  updateTime?: string
  steps?: TaskNode[]
}

export interface TaskTemplateForm {
  id?: string | number
  code?: string
  name?: string
  navigationMapId?: number
  sourcePoint?: string
  destPoint?: string
  priority?: number
  enabled?: boolean
  remark?: string
  steps?: TaskNode[]
}

export interface TaskTemplateQuery extends PageQuery {
  keyword?: string
  enabled?: boolean
  code?: string
  name?: string
}
