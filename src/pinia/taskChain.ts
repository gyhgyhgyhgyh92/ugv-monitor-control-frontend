import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { TaskNode, TaskNodeType, TaskChainStatus } from '@/types'
import { rosApi } from '@/api/ros'
import request from '@/api/request'
import { useRobotStore } from '@/pinia/robot'
import { useUserStore } from '@/pinia/user'
import { useLogStore } from '@/pinia/log'

export type NavPathType = 'single' | 'linear' | 'square' | 'loop'

function defaultParams(type: TaskNodeType): Record<string, any> {
  switch (type) {
    case 'nav':
      return { pathType: 'single', x: 0, y: 0, yaw: 0, waypoints: [{ x: 0, y: 0, yaw: 0 }] }
    case 'wait':
      return { duration: 3 }
    case 'robot':
      return { mode: 'patrol', max_speed: 0.5 }
    case 'charge':
      return {}
    case 'avoid':
      return { offset: 2 }
    case 'park':
      return { duration: 2 }
    case 'photo':
      return { camera: 'front' }
    default:
      return {}
  }
}

export const NODE_TYPE_LABELS: Record<TaskNodeType, string> = {
  nav: '导航到点',
  avoid: '避障行驶',
  charge: '回充补能',
  wait: '等待',
  park: '停车',
  photo: '拍照',
  robot: '车端动作',
}

function autoWaypoints(pathType: string): { x: number; y: number; yaw: number }[] {
  switch (pathType) {
    case 'square':
      return [
        { x: 1.0, y: 2.0, yaw: 0 }, { x: 5.0, y: 2.0, yaw: 1.57 },
        { x: 5.0, y: 6.0, yaw: 3.14 }, { x: 1.0, y: 6.0, yaw: -1.57 },
      ]
    case 'loop':
      return [
        { x: 0, y: 0, yaw: 0 }, { x: 4, y: 0, yaw: 1.57 },
        { x: 4, y: 4, yaw: 3.14 }, { x: 0, y: 4, yaw: -1.57 },
      ]
    case 'linear':
      return [{ x: 0, y: 0, yaw: 0 }, { x: 4, y: 0, yaw: 0 }]
    default:
      return [{ x: 0, y: 0, yaw: 0 }]
  }
}

let nodeSeq = 0
function genId(): string {
  nodeSeq += 1
  return 'tn_' + Date.now().toString(36) + '_' + nodeSeq
}

/** AI 任务链 store（主体 taskChain 增强版）：REST 指令回执 + rosbridge 实时进度回推 + 完整模板持久化。 */
export const useTaskChainStore = defineStore('taskChain', () => {
  const robotStore = useRobotStore()

  const nodes = ref<TaskNode[]>([])
  const status = ref<TaskChainStatus>('idle')
  const currentStep = ref(0)
  const progress = ref(0)
  const remainingSec = ref(0)
  const currentStepName = ref('')
  const failureReason = ref('')
  const logs = ref<string[]>([])
  const savedChains = ref<{ id: string; name: string; nodes: TaskNode[] }[]>([])

  const total = computed(() => nodes.value.length)
  const isRunning = computed(() => status.value === 'running')
  const isPaused = computed(() => status.value === 'paused')
  const canPause = computed(() => status.value === 'running')
  const canResume = computed(() => status.value === 'paused')
  const statusText = computed(() => {
    switch (status.value) {
      case 'idle': return nodes.value.length === 0 ? '未开始（空链条）' : '未开始'
      case 'running': return `执行中：第 ${currentStep.value}/${total.value} 步`
      case 'paused': return '已暂停'
      case 'completed': return '已完成'
      case 'stopped': return '已终止'
      case 'error': return '执行失败'
      default: return '未知'
    }
  })

  let statusTopicSubscribed = false

  function addLog(text: string) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    logs.value.unshift(`[${time}] ${text}`)
    if (logs.value.length > 200) logs.value.splice(200)
  }

  function checkTaskPermission(): boolean {
    const userStore = useUserStore()
    if (!userStore.hasPerm('task:manage')) {
      ElMessage.warning('当前账号无任务控制权限')
      return false
    }
    if (robotStore.safetyStopped) {
      ElMessage.warning('急停锁定中，请先解除急停后再操作任务')
      return false
    }
    if (!rosApi.isConnected()) {
      ElMessage.warning('未连接到车端服务，请稍候自动连接完成后再试')
      return false
    }
    return true
  }

  function addNode(type: TaskNodeType, atIndex?: number) {
    const node: TaskNode = { id: genId(), type, params: defaultParams(type), expanded: true }
    const arr = [...nodes.value]
    if (atIndex === undefined || atIndex < 0 || atIndex > arr.length) arr.push(node)
    else arr.splice(atIndex, 0, node)
    nodes.value = arr
  }

  function removeNode(id: string) {
    nodes.value = nodes.value.filter((n) => n.id !== id)
    if (currentStep.value > nodes.value.length) currentStep.value = nodes.value.length
  }

  function moveNode(from: number, to: number) {
    const arr = [...nodes.value]
    if (from < 0 || from >= arr.length || to < 0 || to > arr.length) return
    const [item] = arr.splice(from, 1)
    let insertAt = to
    if (to > from) insertAt = to - 1
    insertAt = Math.max(0, Math.min(insertAt, arr.length))
    arr.splice(insertAt, 0, item)
    nodes.value = arr
  }

  function moveUp(id: string) { const i = nodes.value.findIndex((n) => n.id === id); if (i > 0) moveNode(i, i - 1) }
  function moveDown(id: string) { const i = nodes.value.findIndex((n) => n.id === id); if (i >= 0 && i < nodes.value.length - 1) moveNode(i, i + 1) }
  function updateParam(id: string, key: string, value: any) { const n = nodes.value.find((n) => n.id === id); if (n) n.params[key] = value }

  function setNavPathType(id: string, pathType: NavPathType) {
    const node = nodes.value.find((n) => n.id === id)
    if (!node) return
    node.params.pathType = pathType
    if (pathType === 'single') {
      const wp = Array.isArray(node.params.waypoints) && node.params.waypoints[0]
      if (wp) { node.params.x = wp.x; node.params.y = wp.y; node.params.yaw = wp.yaw }
      node.params.waypoints = [{ x: node.params.x ?? 0, y: node.params.y ?? 0, yaw: node.params.yaw ?? 0 }]
    } else {
      node.params.waypoints = autoWaypoints(pathType).map((w) => ({ ...w }))
    }
  }

  function addWaypoint(id: string) {
    const node = nodes.value.find((n) => n.id === id)
    if (!node) return
    if (!Array.isArray(node.params.waypoints)) node.params.waypoints = []
    node.params.waypoints.push({ x: 0, y: 0, yaw: 0 })
  }

  function removeWaypoint(id: string, index: number) {
    const node = nodes.value.find((n) => n.id === id)
    if (!node || !Array.isArray(node.params.waypoints)) return
    if (node.params.waypoints.length <= 1) return
    node.params.waypoints.splice(index, 1)
  }

  function toggleExpand(id: string) { const n = nodes.value.find((n) => n.id === id); if (n) n.expanded = !n.expanded }
  function clearChain() { nodes.value = []; currentStep.value = 0; progress.value = 0 }

  /** 下发任务：走 REST Axios 封装（带服务端指令回执与最多重试 3 次），进度通过 rosbridge 实时回推。 */
  async function startChain(stepsOverride?: TaskNode[]) {
    if (!checkTaskPermission()) return false
    const payload = (stepsOverride || nodes.value).map((n) => ({ type: n.type, params: { ...n.params } }))
    if (!payload.length) {
      ElMessage.warning('任务步骤为空，请先编排任务步骤')
      return false
    }
    ensureStatusSubscription()
    const commandId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    try {
      const res: any = await request({
        url: '/api/tasks/dispatch',
        method: 'post',
        data: { steps: payload, commandId },
        retryable: true,
        retryTimes: 3,
        retryDelayMs: 500,
        repeatSubmit: false,
        silentError: true,
      })
      if (res?.code === 200) {
        status.value = 'running'
        failureReason.value = ''
        progress.value = 0
        addLog(`任务已下发并收到回执（${payload.length} 步，ID=${commandId}）`)
        useLogStore().add({
          category: 'task', commandType: '任务下发', params: { commandId, steps: payload.length, summary: payload.map((p) => p.type).join('→') }, result: 'success', message: '收到车端任务受理回执',
        })
        ElMessage.success('任务已下发并收到车端受理回执')
        return true
      }
      const msg = res?.msg || '任务未被车端受理'
      recordTaskFailure(msg, payload.length)
      return false
    } catch (e: any) {
      recordTaskFailure(e?.message || '任务下发失败，请检查设备连接', payload.length)
      return false
    }
  }

  function recordTaskFailure(reason: string, stepCount: number) {
    failureReason.value = reason
    status.value = 'error'
    addLog('任务下发/执行失败：' + reason)
    try {
      useLogStore().add({ category: 'failure', commandType: 'AI任务', params: { stepCount }, result: 'failed', message: reason })
    } catch { /* ignore */ }
    ElMessageBox.alert(reason, '任务执行失败', { type: 'error', confirmButtonText: '知道了' }).catch(() => {})
  }

  async function sendTaskControl(action: 'pause' | 'resume' | 'stop', label: string): Promise<boolean> {
    if (!checkTaskPermission()) return false
    ensureStatusSubscription()
    try {
      const res: any = await request({
        url: '/api/tasks/control',
        method: 'post',
        data: { action, commandId: `tc_${action}_${Date.now()}` },
        retryable: true,
        retryTimes: 3,
        retryDelayMs: 500,
        repeatSubmit: false,
        silentError: true,
      })
      if (res?.code === 200) {
        if (action === 'pause') status.value = 'paused'
        else if (action === 'resume') status.value = 'running'
        else if (action === 'stop') { status.value = 'stopped'; currentStep.value = 0 }
        addLog(`已发送${label}指令并收到回执`)
        useLogStore().add({ category: 'task', commandType: `任务${label}`, params: { action }, result: 'success', message: '指令回执确认成功' })
        return true
      }
      useLogStore().add({ category: 'task', commandType: `任务${label}`, params: { action }, result: 'failed', message: res?.msg || '车端拒绝' })
      return false
    } catch (e: any) {
      useLogStore().add({ category: 'failure', commandType: `任务${label}`, params: { action }, result: 'failed', message: e?.message || '指令发送失败' })
      return false
    }
  }

  function stopChain() { return sendTaskControl('stop', '终止') }
  function pauseChain() { return sendTaskControl('pause', '暂停') }
  function resumeChain() { return sendTaskControl('resume', '继续') }

  function ensureStatusSubscription() {
    if (statusTopicSubscribed) return
    statusTopicSubscribed = true
    rosApi.subscribeTopic('/task_chain/status', 'std_msgs/msg/String', (msg: any) => {
      if (!msg?.data) return
      try {
        const p = JSON.parse(msg.data)
        const prev = status.value
        const s = p.status
        const curStep = Number(p.current_step || 0)
        const tot = Number(p.total || total.value || 0)
        currentStep.value = curStep
        if (typeof p.progress === 'number' && Number.isFinite(p.progress)) {
          progress.value = Math.max(0, Math.min(100, Math.round(p.progress * 10) / 10))
        } else if (tot > 0) {
          progress.value = s === 'completed' ? 100 : Math.min(99, Math.round(((curStep - 1) / tot) * 100))
        }
        remainingSec.value = typeof p.remaining_sec === 'number' ? Math.max(0, Math.round(p.remaining_sec)) : 0
        currentStepName.value = p.current_step_name || ''

        if (p.note && (s === 'running' || s === 'paused')) {
          addLog(`[步骤提示] ${p.note}`)
        }
        if (s === 'executing' || s === 'running') {
          status.value = 'running'
        } else if (s === 'paused') {
          status.value = 'paused'
        } else if (s === 'completed') {
          status.value = 'completed'
          progress.value = 100
          remainingSec.value = 0
          currentStep.value = tot || nodes.value.length
          if (prev !== 'completed') {
            addLog('任务链执行完成')
            ElMessage.success('任务执行完成')
          }
        } else if (s === 'stopped') {
          status.value = 'stopped'
          if (prev !== 'stopped') addLog('任务链已终止')
        } else if (s === 'idle') {
          if (prev === 'idle') {
            status.value = 'idle'
            currentStep.value = 0
            progress.value = 0
          }
        } else if (s === 'error') {
          const reason = p.reason || '未知错误'
          failureReason.value = reason
          status.value = 'error'
          if (prev !== 'error') {
            addLog('任务链执行出错：' + reason)
            try {
              useLogStore().add({ category: 'failure', commandType: 'AI任务执行', params: { currentStep: curStep, total: tot }, result: 'failed', message: reason })
            } catch { /* ignore */ }
            // 仅当前会话正在执行的任务刚转为失败时弹阻断弹窗；新页面/重连订阅到历史遗留 error 只更新状态与日志不弹窗阻断操作
            if (prev === 'running' || prev === 'paused') {
              ElMessageBox.alert(reason, '任务执行失败', { type: 'error', confirmButtonText: '知道了' }).catch(() => {})
            }
          }
        }
      } catch {
        // 忽略非 JSON 帧
      }
    })
  }

  function loadSavedChains() {
    try {
      const raw = localStorage.getItem('task_chain_saved')
      if (raw) savedChains.value = JSON.parse(raw)
    } catch {
      savedChains.value = []
    }
  }

  function persistSavedChains() {
    try { localStorage.setItem('task_chain_saved', JSON.stringify(savedChains.value)) } catch { /* ignore */ }
  }

  function saveChain(name: string) {
    if (!name.trim()) { ElMessage.warning('请输入任务链名称'); return }
    if (!nodes.value.length) { ElMessage.warning('当前任务链为空，无法保存'); return }
    const entry = { id: 'tc_' + Date.now().toString(36), name: name.trim(), nodes: nodes.value.map((n) => ({ ...n, expanded: false })) }
    savedChains.value.push(entry)
    persistSavedChains()
    ElMessage.success(`任务链「${entry.name}」已保存`)
    addLog(`已保存任务链「${entry.name}」(${entry.nodes.length} 步)`)
  }

  function updateSavedChain(id: string, name: string, chainNodes: TaskNode[]): boolean {
    const entry = savedChains.value.find((c) => c.id === id)
    if (!entry) return false
    entry.name = (name || entry.name).trim()
    entry.nodes = chainNodes.map((n) => ({ ...n, params: { ...n.params }, expanded: false }))
    persistSavedChains()
    return true
  }

  function applySteps(steps: TaskNode[]) {
    nodes.value = (steps || []).map((n) => ({
      id: n.id || genId(),
      type: n.type,
      params: JSON.parse(JSON.stringify(n.params || {})),
      expanded: true,
    }))
    currentStep.value = 0
    progress.value = 0
    status.value = 'idle'
  }

  function loadChain(id: string) {
    const entry = savedChains.value.find((c) => c.id === id)
    if (!entry) return
    applySteps(entry.nodes)
    addLog(`已加载任务链「${entry.name}」`)
  }

  function deleteChain(id: string) {
    savedChains.value = savedChains.value.filter((c) => c.id !== id)
    persistSavedChains()
  }

  function resetData() {
    nodes.value = []
    status.value = 'idle'
    currentStep.value = 0
    progress.value = 0
    remainingSec.value = 0
    currentStepName.value = ''
    logs.value = []
  }

  loadSavedChains()
  ensureStatusSubscription()

  return {
    nodes, status, currentStep, progress, remainingSec, currentStepName, failureReason, logs, savedChains,
    total, isRunning, isPaused, canPause, canResume, statusText,
    addNode, removeNode, moveNode, moveUp, moveDown, updateParam, setNavPathType, addWaypoint, removeWaypoint, toggleExpand, clearChain,
    startChain, stopChain, pauseChain, resumeChain, subscribeStatus: ensureStatusSubscription,
    loadSavedChains, saveChain, updateSavedChain, applySteps, loadChain, deleteChain, addLog, resetData,
  }
})
