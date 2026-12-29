import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { ElMessage, ElNotification } from 'element-plus'
import { listMonitorAlarms, ackMonitorAlarm, getAlarmRules, updateAlarmRules, triggerSimScenario, runTestCondition, type MonitorAlarmVO } from '@/api/alarm'
import { onRealtimeMessage } from '@/utils/realtimeBus'

export interface AlarmRule {
  key: string
  label: string
  enabled: boolean
  threshold: number
  unit: string
  severity: string
}

/** 告警中心 store：REST 查询/确认/规则配置 + /api/ws 实时告警推送、声音与桌面通知。 */
export const useAlarmStore = defineStore('alarm', () => {
  const alarms = ref<MonitorAlarmVO[]>([])
  const rules = ref<AlarmRule[]>([])
  const loading = ref(false)
  const soundEnabled = ref(true)
  const notifyEnabled = ref(true)
  const filterParams = ref<Record<string, any>>({})

  const activeAlarms = computed(() => alarms.value.filter((a) => !a.acked && !a.recovered))
  const unackedCount = computed(() => activeAlarms.value.length)

  let started = false
  const notifiedIds = new Set<string>()
  let audioCtx: AudioContext | null = null

  function upsertAlarm(item: MonitorAlarmVO, unshiftNew = false) {
    const idx = alarms.value.findIndex((a) => a.alarmId === item.alarmId)
    if (idx >= 0) alarms.value.splice(idx, 1, { ...alarms.value[idx], ...item })
    else if (unshiftNew) alarms.value.unshift(item)
  }

  /** Web Audio 合成提示音（无需外部音频文件），失败时静默降级不影响主流程。 */
  function playBeep() {
    if (!soundEnabled.value) return false
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext
      if (!Ctx) return false
      if (!audioCtx) audioCtx = new Ctx()
      if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {})
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(880, audioCtx.currentTime)
      osc.frequency.exponentialRampToValueAtTime(520, audioCtx.currentTime + 0.25)
      gain.gain.setValueAtTime(0.08, audioCtx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.28)
      osc.connect(gain)
      gain.connect(audioCtx.destination)
      osc.start()
      osc.stop(audioCtx.currentTime + 0.3)
      return true
    } catch {
      return false
    }
  }

  /** 桌面通知（原生 Notification 授权后发送，未授权或拒绝时降级 ElNotification 并保留页面红框）。 */
  async function sendDesktopNotification(title: string, body: string) {
    if (!notifyEnabled.value) return false
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        let perm = Notification.permission
        if (perm === 'default') perm = await Notification.requestPermission()
        if (perm === 'granted') {
          new Notification(title, { body })
          return true
        }
      } catch {
        // 桌面通知被策略拦截时降级页面通知
      }
    }
    ElNotification({
      title,
      message: body,
      type: 'error',
      duration: 4500,
      position: 'bottom-right',
      offset: typeof window !== 'undefined' && window.innerWidth < 768 ? 135 : 24,
    })
    return false
  }

  function presentNewAlarm(a: MonitorAlarmVO) {
    if (notifiedIds.has(a.alarmId)) return
    notifiedIds.add(a.alarmId)
    playBeep()
    void sendDesktopNotification(`【${a.category || '告警'}】${a.title}`, a.message)
  }

  async function fetchAlarms(extraParams?: Record<string, any>) {
    loading.value = true
    try {
      const res: any = await listMonitorAlarms({ ...filterParams.value, ...(extraParams || {}) })
      const list = res?.data || []
      if (Array.isArray(list)) alarms.value = list
    } finally {
      loading.value = false
    }
  }

  async function fetchRules() {
    const res: any = await getAlarmRules()
    if (res?.data && Array.isArray(res.data)) rules.value = res.data
  }

  async function saveRules(nextRules?: AlarmRule[]) {
    const target = nextRules || rules.value
    const res: any = await updateAlarmRules(target)
    if (res?.data && Array.isArray(res.data)) rules.value = res.data
    ElMessage.success('告警规则已保存并实时生效')
    return res
  }

  async function ack(id: string) {
    await ackMonitorAlarm(id)
    const item = alarms.value.find((a) => a.alarmId === id)
    if (item) item.acked = true
    ElMessage.success('已确认')
  }

  async function runScenario(type: string, extra?: Record<string, any>) {
    const res: any = await triggerSimScenario(type, extra)
    if (res?.code !== 200) {
      ElMessage.warning(res?.msg || '场景触发失败')
    }
    // 场景触发后短暂延迟立即拉取一次保证表格同步（WS 推送会先行到达）
    setTimeout(() => { void fetchAlarms() }, 400)
    return res
  }

  /** 零 Mock 真实工况测试：只发真实控制指令到 VM 后端，不直接生成告警。 */
  async function runCondition(condition: string, extra?: Record<string, any>) {
    const res: any = await runTestCondition(condition, extra)
    if (res?.code !== 200) {
      ElMessage.warning(res?.msg || '工况测试指令失败')
    }
    setTimeout(() => { void fetchAlarms() }, 800)
    return res
  }

  function bindRealtime() {
    if (started) return
    started = true
    void fetchAlarms()
    void fetchRules()
    onRealtimeMessage('alarm', (data: MonitorAlarmVO) => {
      if (!data?.alarmId) return
      upsertAlarm(data, true)
      presentNewAlarm(data)
    })
    onRealtimeMessage('alarm_update', (data: MonitorAlarmVO) => {
      if (!data?.alarmId) return
      upsertAlarm(data, false)
    })
    // 保留迁移供体告警页的定时同步机制，兜底网络抖动丢帧
    setInterval(() => { void fetchAlarms() }, 5000)
  }

  function setSoundEnabled(v: boolean) { soundEnabled.value = v }
  function setNotifyEnabled(v: boolean) { notifyEnabled.value = v }

  return {
    alarms, rules, loading, soundEnabled, notifyEnabled, activeAlarms, unackedCount,
    fetchAlarms, fetchRules, saveRules, ack, runScenario, runCondition, bindRealtime, playBeep, sendDesktopNotification, setSoundEnabled, setNotifyEnabled,
  }
})
