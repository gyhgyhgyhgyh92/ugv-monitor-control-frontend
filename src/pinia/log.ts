import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { OperationLogEntry } from '@/types'
import { formatDateTime } from '@/utils/time'
import request from '@/api/request'

let seq = 0

/** 统一操作与失败日志 store：记录时间、指令类型、参数、执行结果、操作人与角色。 */
export const useLogStore = defineStore('appLog', () => {
  const entries = ref<OperationLogEntry[]>([])

  const failureLogs = computed(() =>
    entries.value.filter((e) => e.result === 'failed' || e.category === 'failure'),
  )

  /**
   * 添加一条操作日志。
   * @param input 指令类型、参数摘要、结果与分类信息
   * @returns 新增日志的 ID
   */
  function add(input: {
    commandType: string
    params?: string | Record<string, unknown>
    result?: 'success' | 'failed' | 'retrying'
    category?: OperationLogEntry['category']
    message?: string
    username?: string
    role?: string
    retryCount?: number
  }): string {
    seq += 1
    const ts = Date.now()
    const paramsStr = typeof input.params === 'string' ? input.params : JSON.stringify(input.params ?? {})
    const item: OperationLogEntry = {
      id: `log_${ts}_${seq}`,
      time: formatDateTime(ts),
      timestamp: ts,
      username: input.username || '当前用户',
      role: input.role || '',
      commandType: input.commandType,
      category: input.category || 'manual',
      params: paramsStr.slice(0, 300),
      result: input.result || 'success',
      retryCount: input.retryCount,
      message: (input.message || '').slice(0, 300),
    }
    entries.value.unshift(item)
    if (entries.value.length > 1500) entries.value.length = 1500
    return item.id
  }

  /** 从后端拉取服务端记录的控制与任务指令日志并合并展示。 */
  async function loadServerLogs() {
    try {
      const res: any = await request({ url: '/api/control/logs', method: 'get', silentError: true })
      const rows = res?.data || []
      if (Array.isArray(rows) && rows.length) {
        const mapped: OperationLogEntry[] = rows.map((r: any, i: number) => ({
          id: `srv_${r.id || i}_${r.timestamp || ''}`,
          time: r.time ? formatDateTime(r.time) : formatDateTime(r.timestamp || Date.now()),
          timestamp: Number(r.timestamp || Date.parse(r.time) || Date.now()),
          username: r.username || '系统',
          role: r.role || '',
          commandType: r.commandType || r.type || '控制指令',
          category: 'system',
          params: typeof r.params === 'string' ? r.params : JSON.stringify(r.params ?? {}).slice(0, 300),
          result: r.result === 'failed' ? 'failed' : 'success',
          message: r.message || '',
        }))
        const serverIds = new Set(mapped.map((m) => m.id))
        entries.value = [...mapped.filter((m) => !serverIds.has(m.id)), ...entries.value.filter((e) => e.id.startsWith('log_'))].slice(0, 1500)
      }
    } catch {
      // 后端日志暂不可用时保留本地日志
    }
  }

  function clear() {
    entries.value = []
  }

  return { entries, failureLogs, add, loadServerLogs, clear }
})
