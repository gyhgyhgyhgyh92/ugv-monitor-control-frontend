import request from '@/api/request'

export interface ControlCommandPayload {
  commandId?: string
  type: string
  linear?: number
  angular?: number
  speedLimitKmh?: number
  steerDeg?: number
  mode?: 'MANUAL' | 'AUTO' | 'SIM'
}

/**
 * 发送带回执与失败重试（失败后最多重试 3 次）的控制指令（非急停专用）。
 * @param payload 指令参数
 * @returns 服务端执行回执 body
 */
export function sendControlCommand(payload: ControlCommandPayload): Promise<any> {
  return request({
    url: '/api/control/command',
    method: 'post',
    data: { commandId: payload.commandId || `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...payload },
    retryable: true,
    retryTimes: 3,
    retryDelayMs: 500,
    repeatSubmit: false,
    silentError: false,
  })
}

/** 查询后端控制状态（含持久化 estopActive），静默失败供调用方 fail-safe 处理。 */
export function getControlState(): Promise<any> {
  return request({
    url: '/api/control/state',
    method: 'get',
    silentError: true,
    retryable: false,
  })
}
