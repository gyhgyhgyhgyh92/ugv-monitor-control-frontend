// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/api/task/template/index.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import request from '@/api/request'
import type { TaskTemplateForm, TaskTemplateQuery } from './types'

export const listTaskTemplate = (query?: TaskTemplateQuery): Promise<any> => {
  return request({
    url: '/api/task/template/list',
    method: 'get',
    params: query
  })
}

/** 启用模板下拉（创建任务用） */
export const listTaskTemplateAll = (): Promise<any> => {
  return request({
    url: '/api/task/template/all',
    method: 'get'
  })
}

export const getTaskTemplate = (id: string | number): Promise<any> => {
  return request({
    url: '/api/task/template/' + id,
    method: 'get'
  })
}

export const addTaskTemplate = (data: TaskTemplateForm): Promise<any> => {
  return request({
    url: '/api/task/template/add',
    method: 'post',
    data
  })
}

export const updateTaskTemplate = (data: TaskTemplateForm): Promise<any> => {
  return request({
    url: '/api/task/template/edit',
    method: 'put',
    data
  })
}

export const delTaskTemplate = (id: string | number | Array<string | number>): Promise<any> => {
  return request({
    url: '/api/task/template/' + (Array.isArray(id) ? id.join(',') : id),
    method: 'delete'
  })
}

export const changeTaskTemplateStatus = (data: TaskTemplateForm): Promise<any> => {
  return request({
    url: '/api/task/template/changeStatus',
    method: 'put',
    data
  })
}
