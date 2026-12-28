// Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/api/ops/monitor/index.ts | License: GPL-3.0 | 说明: 基于上游源码迁移并适配
import request from './request'

export interface MonitorAlarmVO {
  alarmId: string
  severity: string
  category: string
  title: string
  message: string
  vehicleName?: string
  resourceId?: string
  resourceType?: string
  acked?: boolean
  createdAt?: string
  type?: string
  triggerValue?: string | number
  threshold?: number
  unit?: string
  recovered?: boolean
}

export function listMonitorAlarms(params?: Record<string, any>): Promise<any> {
  return request({ url: '/api/ops/monitor/alarms', method: 'get', params })
}

export function ackMonitorAlarm(alarmId: string): Promise<any> {
  return request({
    url: '/api/ops/monitor/alarms/' + encodeURIComponent(alarmId) + '/ack',
    method: 'post'
  })
}

export function getAlarmRules(): Promise<any> {
  return request({ url: '/api/alarms/rules', method: 'get' })
}

export function updateAlarmRules(rules: any[]): Promise<any> {
  return request({ url: '/api/alarms/rules', method: 'put', data: { rules } })
}

/** 仅限仓库离线测试模式（本地 mock-server）调用的测试接口；零 Mock 运行链路不会调用。 */
export function triggerSimScenario(type: string, extra?: Record<string, any>): Promise<any> {
  return request({
    url: '/api/sim/scenario',
    method: 'post',
    data: { type, ...extra },
    silentError: true
  })
}

/** 零 Mock 真实工况测试接口：向 VM 后端发送真实控制/物理参数调整指令，由传感器与规则引擎自然触发告警。 */
export function runTestCondition(condition: string, extra?: Record<string, any>): Promise<any> {
  return request({
    url: '/api/control/test-condition',
    method: 'post',
    data: { condition, ...(extra || {}) },
    silentError: true,
    retryable: false,
    timeout: 20000
  })
}
