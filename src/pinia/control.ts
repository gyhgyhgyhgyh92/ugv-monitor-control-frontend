import { defineStore } from 'pinia'
import { ref, reactive, computed } from 'vue'
import { ElMessage } from 'element-plus'
import request from '@/api/request'
import { getControlState } from '@/api/control'
import { rosApi } from '@/api/ros'
import { APP_CONFIG } from '@/config'
import { useRobotStore } from '@/pinia/robot'
import { useUserStore } from '@/pinia/user'
import { useLogStore } from '@/pinia/log'
import { onRealtimeMessage } from '@/utils/realtimeBus'

function genCommandId(): string {
  return `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 统一手动控制与急停安全网关。
 * 所有移动指令（摇杆、方向键、键盘）必须先经 sendVelocity 闸门校验权限与急停锁并限幅；
 * 急停立即本地锁定并下发独立通道，解锁必须等待后端成功回执。
 */
export const useControlStore = defineStore('control', () => {
  const robotStore = useRobotStore()
  const userStore = useUserStore()
  const logStore = useLogStore()

  const maxAllowedSpeedKmh = ref(APP_CONFIG.maxSpeedKmh)
  const speedLimitKmh = ref(APP_CONFIG.maxSpeedKmh)
  const maxSteerDeg = ref(APP_CONFIG.maxSteerDeg)
  const steerAngleDeg = ref(20)
  const maxAngularRad = ref(APP_CONFIG.maxAngularRad)

  const currentCommand = reactive({
    linear: 0,
    angular: 0,
    speedKmh: 0,
    steerDeg: 0,
    updatedAt: 0,
  })

  const estopLocked = computed(() => robotStore.safetyStopped)
  const canControl = computed(() => !estopLocked.value && userStore.hasPerm('control:manual'))
  const manualActiveUntil = ref(0)

  let lastWarnTs = 0
  let estopInFlight = false
  let bound = false

  function warnThrottled(msg: string) {
    const now = Date.now()
    if (now - lastWarnTs > 2000) {
      lastWarnTs = now
      ElMessage.warning(msg)
    }
  }

  /** 限速截断（km/h → m/s），支持单元测试直接调用。 */
  function clampSpeedMps(v: number, limitKmh = speedLimitKmh.value): number {
    const capKmh = Math.min(limitKmh, maxAllowedSpeedKmh.value)
    const maxMps = Math.max(0, capKmh) / 3.6
    if (!Number.isFinite(v)) return 0
    return Math.max(-maxMps, Math.min(maxMps, v))
  }

  function clampAngular(v: number): number {
    if (!Number.isFinite(v)) return 0
    return Math.max(-maxAngularRad.value, Math.min(maxAngularRad.value, v))
  }

  function setSpeedLimitKmh(val: number) {
    speedLimitKmh.value = Math.max(0.2, Math.min(maxAllowedSpeedKmh.value, val))
    logStore.add({
      category: 'manual',
      commandType: '速度上限设置',
      params: { speedLimitKmh: Number(speedLimitKmh.value.toFixed(2)) },
      result: 'success',
      message: '速度参数范围限制已更新',
    })
  }

  function setSteerAngle(deg: number) {
    steerAngleDeg.value = Math.max(-maxSteerDeg.value, Math.min(maxSteerDeg.value, deg))
    logStore.add({
      category: 'manual',
      commandType: '转向角度设置',
      params: { steerAngleDeg: steerAngleDeg.value },
      result: 'success',
      message: `转向角度设为 ${steerAngleDeg.value}°`,
    })
  }

  /**
   * 统一速度指令发送入口（带权限与急停锁定硬拦截）。
   * @returns 是否实际下发到车端
   */
  function sendVelocity(linear: number, angular: number): boolean {
    if (estopLocked.value) {
      warnThrottled('急停已锁定控制界面，请先解锁后再操作')
      return false
    }
    if (!userStore.hasPerm('control:manual')) {
      warnThrottled('当前账号无手动控制权限')
      return false
    }
    const lin = clampSpeedMps(linear)
    const ang = clampAngular(angular)
    rosApi.sendVelocity(lin, ang)
    currentCommand.linear = Number(lin.toFixed(3))
    currentCommand.angular = Number(ang.toFixed(3))
    currentCommand.speedKmh = Number((Math.abs(lin) * 3.6).toFixed(2))
    currentCommand.steerDeg = Math.abs(ang) < 0.001 ? 0 : Math.round((steerAngleDeg.value * ang) / maxAngularRad.value * 10) / 10
    currentCommand.updatedAt = Date.now()
    manualActiveUntil.value = Date.now() + 2500
    return true
  }

  function logManualAction(commandType: string, params: Record<string, unknown>, result: 'success' | 'failed' = 'success', message = '') {
    logStore.add({ category: 'manual', commandType, params, result, message })
  }

  /** 最高优先级急停：立即锁定界面、并行下发独立急停指令与零速，不走重试队列。 */
  async function triggerEmergencyStop(): Promise<boolean> {
    if (estopInFlight && estopLocked.value) return true
    estopInFlight = true
    robotStore.safetyStopped = true
    robotStore.stopContinuousVelocityNow()
    rosApi.publishTopic('/safety_status', 'std_msgs/msg/Bool', { data: true })
    rosApi.publishTopic('/emergency_stop', 'std_msgs/msg/Bool', { data: true })
    const commandId = genCommandId()
    let ok = false
    try {
      const res: any = await request({
        url: '/api/control/estop',
        method: 'post',
        data: { commandId },
        retryable: false,
        repeatSubmit: false,
        silentError: true,
      })
      ok = res?.code === 200
    } catch {
      ok = false
    } finally {
      estopInFlight = false
    }
    logStore.add({
      category: ok ? 'estop' : 'failure',
      commandType: '急停',
      params: { commandId, priority: 'highest' },
      result: ok ? 'success' : 'failed',
      message: ok ? '急停已执行，控制界面已锁定' : '急停 REST 回执超时，前端已本地强制锁定控制',
    })
    if (ok) ElMessage.warning('急停已触发：控制界面已锁定')
    else ElMessage.error('急停已本地锁定控制，但服务端回执异常，请检查设备连接')
    return true
  }

  /** 解锁急停：二次确认由 UI 负责，此处必须收到后端解除回执才清除锁定状态。 */
  async function releaseEmergencyStop(): Promise<boolean> {
    if (estopInFlight) return false
    estopInFlight = true
    const commandId = genCommandId()
    try {
      const res: any = await request({
        url: '/api/control/estop/release',
        method: 'post',
        data: { commandId },
        retryable: false,
        repeatSubmit: false,
        silentError: true,
      })
      const released = res?.code === 200 && res?.data?.estopActive === false
      if (released) {
        robotStore.safetyStopped = false
        rosApi.publishTopic('/safety_status', 'std_msgs/msg/Bool', { data: false })
        logStore.add({
          category: 'estop',
          commandType: '急停解除',
          params: { commandId },
          result: 'success',
          message: '收到解除回执，控制权限已恢复',
        })
        ElMessage.success('急停已解除，控制界面已恢复')
        return true
      }
      logStore.add({
        category: 'failure',
        commandType: '急停解除',
        params: { commandId },
        result: 'failed',
        message: res?.msg || '解除回执未确认',
      })
      ElMessage.error('未收到有效的解除回执，控制界面保持锁定')
      return false
    } catch (e: any) {
      logStore.add({
        category: 'failure',
        commandType: '急停解除',
        params: { commandId },
        result: 'failed',
        message: e?.message || '网络异常',
      })
      ElMessage.error('解锁指令发送失败，控制界面保持锁定，请检查设备连接')
      return false
    } finally {
      estopInFlight = false
    }
  }

  /** 从后端 /api/control/state 恢复持久化急停锁；请求失败时保持当前本地锁状态不变（fail-safe 绝不误解锁）。 */
  async function syncEstopState(): Promise<void> {
    try {
      const res: any = await getControlState()
      if (typeof res?.data?.estopActive === 'boolean') {
        robotStore.safetyStopped = res.data.estopActive
      }
    } catch { /* 网络异常保持当前锁存状态 */ }
  }

  function bindRealtimeSync() {
    if (bound) return
    bound = true
    onRealtimeMessage('estop', (data) => {
      if (data && typeof data.active === 'boolean') robotStore.safetyStopped = data.active
    })
    // /api/ws 每次连接与重连均会推送 hello，借此重同步后端持久化急停状态
    onRealtimeMessage('hello', () => { void syncEstopState() })
    rosApi.onConnection(() => { void syncEstopState() })
    void syncEstopState()
    window.addEventListener('ugv-command-retry-exhausted', (ev: any) => {
      logStore.add({
        category: 'failure',
        commandType: '控制指令重试耗尽',
        params: { url: ev?.detail?.url || '' },
        result: 'failed',
        retryCount: ev?.detail?.retries ?? APP_CONFIG.commandRetry.maxRetries,
        message: '重试 3 次仍失败，请检查设备连接',
      })
    })
  }

  return {
    maxAllowedSpeedKmh,
    speedLimitKmh,
    maxSteerDeg,
    steerAngleDeg,
    maxAngularRad,
    currentCommand,
    estopLocked,
    canControl,
    manualActiveUntil,
    clampSpeedMps,
    clampAngular,
    setSpeedLimitKmh,
    setSteerAngle,
    sendVelocity,
    logManualAction,
    triggerEmergencyStop,
    releaseEmergencyStop,
    syncEstopState,
    bindRealtimeSync,
  }
})
