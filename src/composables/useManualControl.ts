import { onUnmounted } from 'vue'
import { useControlStore } from '@/pinia/control'
import { useUserStore } from '@/pinia/user'

/**
 * 共享手动控制 composable：供虚拟摇杆、方向按钮与键盘统一使用。
 * 按住期间 15Hz 持续发送速度指令，松手发送三帧零速停止（避免车端惯性滑行）；
 * 每次动作开始/停止写入结构化操作日志。
 */
export function useManualControl() {
  const controlStore = useControlStore()
  const userStore = useUserStore()

  let timer: number | null = null
  let targetLinear = 0
  let targetAngular = 0
  let activeSource = ''

  function tick() {
    controlStore.sendVelocity(targetLinear, targetAngular)
  }

  function startContinuous(source: string, linear: number, angular: number, logLabel?: string) {
    if (!controlStore.canControl) {
      controlStore.sendVelocity(linear, angular) // 触发统一的锁定/权限提示
      return false
    }
    targetLinear = linear
    targetAngular = angular
    activeSource = source
    tick()
    if (timer !== null) window.clearInterval(timer)
    timer = window.setInterval(tick, 1000 / 15)
    controlStore.logManualAction(logLabel || '手动速度控制', {
      source,
      linear: Number(linear.toFixed(3)),
      angular: Number(angular.toFixed(3)),
      speedLimitKmh: controlStore.speedLimitKmh,
    }, 'success', '开始持续控制指令')
    return true
  }

  function updateTarget(linear: number, angular: number) {
    targetLinear = linear
    targetAngular = angular
  }

  /** 立即停止定时器并连续发送零速（急停与普通松手均安全）。 */
  function stopContinuous(reason = '松手停止') {
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
    targetLinear = 0
    targetAngular = 0
    controlStore.sendVelocity(0, 0)
    setTimeout(() => controlStore.sendVelocity(0, 0), 40)
    if (activeSource) {
      controlStore.logManualAction('手动停止', { source: activeSource, linear: 0, angular: 0 }, 'success', reason)
      activeSource = ''
    }
  }

  function sendDiscrete(name: string, linear: number, angular: number) {
    const ok = controlStore.sendVelocity(linear, angular)
    controlStore.logManualAction(name, { linear: controlStore.currentCommand.linear, angular: controlStore.currentCommand.angular }, ok ? 'success' : 'failed', ok ? '单步指令已下发' : '被急停锁或权限拒绝')
    if (!ok) return
    // 单步指令在 250ms 后归零，避免小车持续移动
    window.setTimeout(() => {
      controlStore.sendVelocity(0, 0)
    }, 250)
  }

  onUnmounted(() => {
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  })

  return {
    controlStore,
    userStore,
    startContinuous,
    updateTarget,
    stopContinuous,
    sendDiscrete,
  }
}
