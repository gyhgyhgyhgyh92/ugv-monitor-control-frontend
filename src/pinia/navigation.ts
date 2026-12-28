import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import type { Waypoint, Path, NavigationStatus, InspectionStatus, SavedRoute } from '@/types'
import { rosApi } from '@/api/ros'
import { useRobotStore } from '@/pinia/robot'
import { useLogStore } from '@/pinia/log'

/** 导航与航点巡检状态机（主体 navigation store 修复版：断线重连安全、支持恢复、完整异常分支）。 */
export const useNavigationStore = defineStore('navigation', () => {
  const waypoints = ref<Waypoint[]>([])
  const paths = ref<Path[]>([])
  const currentPath = ref<Path | null>(null)
  const navStatus = ref<NavigationStatus>({ active: false, paused: false, currentWaypointIndex: 0, progress: 0 })

  const currentStatus = ref<InspectionStatus>('IDLE')
  const waypointList = ref<{ x: number; y: number; yaw: number; qz: number; qw: number }[]>([])
  const wpEditStage = ref(0)
  const wpEditStart = ref<{ wx: number; wy: number; cx: number; cy: number } | null>(null)
  const wpEditCurrent = ref<{ cx: number; cy: number } | null>(null)
  const inspectionStatusText = ref('⚪ 就绪')
  const waypointCountText = ref('航点: 0')
  const consoleLogs = ref<string[]>([])
  const savedRoutes = ref<SavedRoute[]>([])

  const isInitialPoseMode = ref(false)
  const initPoseStage = ref(0)
  const initPoseStart = ref<{ wx: number; wy: number; cx: number; cy: number } | null>(null)
  const initPoseCurrent = ref<{ cx: number; cy: number } | null>(null)

  const isAddingMode = computed(() => currentStatus.value === 'ADDING')
  const isRunning = computed(() => currentStatus.value === 'RUNNING')
  const isPausedState = computed(() => currentStatus.value === 'PAUSED')
  const isSaved = computed(() => currentStatus.value === 'SAVED')
  const isIdle = computed(() => currentStatus.value === 'IDLE')

  let subscribedStatus = false
  let lastCompleteTs = 0
  let lastErrorToast = { reason: '', ts: 0 }

  function addLog(text: string) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    consoleLogs.value.unshift(`[${time}] ${text}`)
    if (consoleLogs.value.length > 200) consoleLogs.value.splice(200)
  }

  function clearLogs() { consoleLogs.value = [] }

  function addWaypoint(wp: Omit<Waypoint, 'id' | 'order'>) {
    const id = 'wp' + (waypoints.value.length + 1)
    const order = waypoints.value.length + 1
    waypoints.value.push({ ...wp, id, order, yaw: wp.yaw || 0, qz: wp.qz || 0, qw: wp.qw || 1 })
  }
  function removeWaypoint(id: string) { waypoints.value = waypoints.value.filter((w) => w.id !== id) }
  function clearWaypoints() { waypoints.value.splice(0, waypoints.value.length) }

  function setInspectionStatus(newStatus: InspectionStatus) { currentStatus.value = newStatus }

  function resetInspection() {
    wpEditStage.value = 0
    wpEditStart.value = null
    wpEditCurrent.value = null
    setInspectionStatus('IDLE')
    updateInspectionUI()
    addLog('巡检状态已复位为就绪')
  }

  function loadSavedRoutesFromStorage() {
    try {
      const stored = localStorage.getItem('inspection_saved_routes')
      savedRoutes.value = stored ? JSON.parse(stored) : []
    } catch {
      savedRoutes.value = []
    }
  }

  function saveRoutesToStorage() {
    try { localStorage.setItem('inspection_saved_routes', JSON.stringify(savedRoutes.value)) } catch { /* ignore */ }
  }

  function saveCurrentRoute(name: string): SavedRoute | null {
    if (waypointList.value.length === 0) {
      addLog('航点列表为空，无法保存航线')
      return null
    }
    const route: SavedRoute = {
      id: 'route_' + Date.now(),
      name: name || `巡检航线_${savedRoutes.value.length + 1}`,
      waypoints: [...waypointList.value],
      createdAt: new Date().toLocaleString('zh-CN'),
    }
    savedRoutes.value.push(route)
    saveRoutesToStorage()
    addLog(`航线 "${route.name}" 已保存到本地`)
    return route
  }

  function loadRoute(id: string): boolean {
    const route = savedRoutes.value.find((r) => r.id === id)
    if (!route) return false
    waypointList.value = route.waypoints.map((w) => ({ ...w }))
    wpEditStage.value = 1
    wpEditStart.value = null
    wpEditCurrent.value = null
    setInspectionStatus('SAVED')
    updateInspectionUI()
    addLog(`已加载航线 "${route.name}" (${route.waypoints.length} 个航点)`)
    return true
  }

  function deleteRoute(id: string): boolean {
    const idx = savedRoutes.value.findIndex((r) => r.id === id)
    if (idx < 0) return false
    const name = savedRoutes.value[idx].name
    savedRoutes.value.splice(idx, 1)
    saveRoutesToStorage()
    addLog(`已删除航线 "${name}"`)
    return true
  }

  function updateInspectionUI() {
    const len = waypointList.value.length
    waypointCountText.value = `航点: ${len}`
    switch (currentStatus.value) {
      case 'IDLE': inspectionStatusText.value = '⚪ 就绪'; break
      case 'ADDING': inspectionStatusText.value = '🟡 航点录入中...'; break
      case 'SAVED': inspectionStatusText.value = `🟢 已保存 ${len} 个航点`; break
      case 'RUNNING': inspectionStatusText.value = '🔵 巡检运行中'; break
      case 'PAUSED': inspectionStatusText.value = '🟠 巡检已暂停'; break
    }
  }

  function onAddWaypoints() {
    if (currentStatus.value === 'ADDING') {
      resetInspection()
      addLog('已取消航点编辑')
      return
    }
    waypointList.value = []
    wpEditStage.value = 0
    wpEditStart.value = null
    wpEditCurrent.value = null
    setInspectionStatus('ADDING')
    updateInspectionUI()
    addLog('进入多航点录入模式 — 在地图上点击添加航点')
  }

  function onCompleteWaypoints() {
    if (waypointList.value.length === 0) {
      ElMessage.warning('请至少添加一个航点')
      return
    }
    publishWaypointPath()
    setInspectionStatus('SAVED')
    updateInspectionUI()
    addLog(`完成航点录入 — 已保存 ${waypointList.value.length} 个航点`)
  }

  function publishInspectionCmd(cmd: 'start' | 'pause' | 'resume' | 'stop'): boolean {
    if (!rosApi.isConnected()) {
      ElMessage.warning('未连接到车端服务，无法下发巡检指令')
      return false
    }
    rosApi.publishTopic('/inspection_cmd', 'std_msgs/msg/String', { data: JSON.stringify({ cmd }) })
    return true
  }

  async function onStartInspection() {
    if (currentStatus.value === 'PAUSED') {
      onResumeInspection()
      return
    }
    const robotStore = useRobotStore()
    if (robotStore.safetyStopped) {
      ElMessage.warning('急停锁定中，请先解除急停后再启动巡检')
      return
    }
    if (waypointList.value.length === 0) {
      ElMessage.warning('航点列表为空，请先添加航点')
      return
    }
    publishWaypointPath()
    await new Promise((r) => setTimeout(r, 200))
    if (publishInspectionCmd('start')) {
      setInspectionStatus('RUNNING')
      updateInspectionUI()
      navStatus.value = { active: true, paused: false, currentWaypointIndex: 0, progress: 0 }
      addLog('已发送"开始巡检"命令')
    }
  }

  function onPauseInspection() {
    if (publishInspectionCmd('pause')) {
      setInspectionStatus('PAUSED')
      updateInspectionUI()
      navStatus.value.paused = true
      addLog('已发送"暂停巡检"命令')
    }
  }

  function onResumeInspection() {
    const robotStore = useRobotStore()
    if (robotStore.safetyStopped) {
      ElMessage.warning('急停锁定中，请先解除急停')
      return
    }
    if (publishInspectionCmd('resume')) {
      setInspectionStatus('RUNNING')
      updateInspectionUI()
      navStatus.value.paused = false
      addLog('已发送"恢复巡检"命令')
    }
  }

  function onStopInspection() {
    if (publishInspectionCmd('stop')) {
      navStatus.value = { active: false, paused: false, currentWaypointIndex: 0, progress: 0 }
      resetInspection()
      addLog('已发送"终止巡检"命令')
    }
  }

  function publishWaypointPath() {
    if (!rosApi.isConnected()) {
      addLog('未连接车端服务，无法下发航点路径')
      return
    }
    const poses = waypointList.value.map((wp) => ({
      position: { x: wp.x, y: wp.y, z: 0 },
      orientation: { x: 0, y: 0, z: wp.qz || 0, w: wp.qw || 1 },
    }))
    rosApi.publishTopic('/waypoint_user_path', 'geometry_msgs/msg/PoseArray', {
      header: { frame_id: 'map', stamp: { sec: 0, nanosec: 0 } },
      poses,
    })
  }

  function subscribeInspectionStatus() {
    if (subscribedStatus) return
    subscribedStatus = true
    rosApi.subscribeTopic('/inspection_status', 'std_msgs/msg/String', (msg: any) => {
      if (!msg?.data) return
      let payload: any = {}
      try {
        payload = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data
      } catch {
        if (msg.data === 'completed' || msg.data === 'finished') { onInspectionComplete(); return }
        return
      }
      const st = String(payload.status || '')
      const errFlag = st.startsWith('error') || (!!payload.error && st !== 'running' && st !== 'paused')
      if (st === 'completed' || st === 'finished') {
        onInspectionComplete()
      } else if (errFlag) {
        const rawReason = payload.reason || payload.error || st.replace('error:', '').replace('error', '').trim() || '导航任务失败'
        const reasonMap: Record<string, string> = {
          unreachable: '目标点不可达或被取消',
          estop: '急停触发导致巡检终止',
          'bad localization': '定位丢失，巡检终止',
          'no waypoints': '缺少有效航点',
          'nav unavailable': '导航系统不可用',
        }
        const reason = reasonMap[rawReason] || rawReason
        currentStatus.value = 'IDLE'
        inspectionStatusText.value = '⚠ 巡检异常'
        navStatus.value = { active: false, paused: false, currentWaypointIndex: 0, progress: 0 }
        const now = Date.now()
        if (lastErrorToast.reason !== reason || now - lastErrorToast.ts > 3000) {
          lastErrorToast = { reason, ts: now }
          ElMessage.error('巡检失败：' + reason)
          addLog('巡检失败：' + reason)
          try {
            useLogStore().add({ category: 'failure', commandType: '航点巡检', params: { waypointCount: waypointList.value.length }, result: 'failed', message: reason })
          } catch { /* ignore */ }
        }
      } else if (st === 'idle') {
        if (currentStatus.value === 'RUNNING' || currentStatus.value === 'PAUSED') {
          currentStatus.value = 'IDLE'
          updateInspectionUI()
          navStatus.value.active = false
          navStatus.value.paused = false
          addLog('巡检已中断，状态复位为就绪')
        }
      } else if (st === 'running' || st === 'executing') {
        if (currentStatus.value !== 'RUNNING') {
          currentStatus.value = 'RUNNING'
          updateInspectionUI()
        }
        navStatus.value.active = true
        navStatus.value.paused = false
        if (typeof payload.progress === 'number') navStatus.value.progress = payload.progress
      } else if (st === 'paused') {
        if (currentStatus.value !== 'PAUSED') {
          currentStatus.value = 'PAUSED'
          updateInspectionUI()
        }
        navStatus.value.paused = true
      }
    })
  }

  function onInspectionComplete() {
    const now = Date.now()
    if (now - lastCompleteTs < 2500) return
    lastCompleteTs = now
    currentStatus.value = 'IDLE'
    updateInspectionUI()
    inspectionStatusText.value = '✅ 巡检已完成'
    navStatus.value = { active: false, paused: false, currentWaypointIndex: waypointList.value.length, progress: 100 }
    addLog('巡检任务已圆满完成')
  }

  function enterInitialPoseMode() {
    isInitialPoseMode.value = true
    initPoseStage.value = 0
    initPoseStart.value = null
    initPoseCurrent.value = null
    addLog('初始定位模式已开启 — 在地图上点击设定初始位置和朝向')
  }

  function exitInitialPoseMode() {
    isInitialPoseMode.value = false
    initPoseStage.value = 0
    initPoseStart.value = null
    initPoseCurrent.value = null
  }

  function savePath(name: string) {
    const path: Path = { id: 'path_' + Date.now(), name, waypoints: [...waypoints.value] }
    paths.value.push(path)
    return path
  }
  function loadPath(pathId: string) {
    const path = paths.value.find((p) => p.id === pathId)
    if (path) { currentPath.value = path; waypoints.value = [...path.waypoints] }
  }
  function deletePath(pathId: string) { paths.value = paths.value.filter((p) => p.id !== pathId) }
  function startNavigation() { void onStartInspection() }
  function pauseNavigation() { onPauseInspection() }
  function resumeNavigation() { onResumeInspection() }
  function cancelNavigation() { onStopInspection() }
  function stopNavigation() { onStopInspection() }

  function sendGoalPose(x: number, y: number, theta = 0) {
    rosApi.publishTopic('/goal_pose', 'geometry_msgs/msg/PoseStamped', {
      header: { stamp: { sec: Math.floor(Date.now() / 1000), nanosec: 0 }, frame_id: 'map' },
      pose: { position: { x, y, z: 0 }, orientation: { x: 0, y: 0, z: Math.sin(theta / 2), w: Math.cos(theta / 2) } },
    })
  }

  function generateWaypointsJson(): string {
    return JSON.stringify({
      timestamp: Date.now(),
      waypoints: waypoints.value.map((wp) => ({ id: wp.id, name: wp.name, x: wp.x, y: wp.y, yaw: wp.yaw, qz: wp.qz, qw: wp.qw, order: wp.order })),
      path: currentPath.value ? { id: currentPath.value.id, name: currentPath.value.name } : null,
      count: waypoints.value.length,
    }, null, 2)
  }

  function saveWaypointsToFile(): boolean {
    if (!waypoints.value.length) return false
    const blob = new Blob([generateWaypointsJson()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `waypoints_${Date.now()}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return true
  }

  function sendWaypointsToRos(): boolean {
    if (!waypoints.value.length) return false
    rosApi.publishTopic('/waypoints_json', 'std_msgs/msg/String', {
      header: { stamp: { sec: Math.floor(Date.now() / 1000), nanosec: 0 }, frame_id: 'map' },
      data: generateWaypointsJson(),
    })
    return true
  }

  function sendWaypointsAndSave(): boolean {
    return saveWaypointsToFile() && sendWaypointsToRos()
  }

  function resetData() {
    waypoints.value = []
    paths.value = []
    currentPath.value = null
    navStatus.value = { active: false, paused: false, currentWaypointIndex: 0, progress: 0 }
    waypointList.value = []
    currentStatus.value = 'IDLE'
    inspectionStatusText.value = '⚪ 就绪'
    waypointCountText.value = '航点: 0'
    consoleLogs.value = []
    wpEditStage.value = 0
    wpEditStart.value = null
    wpEditCurrent.value = null
  }

  loadSavedRoutesFromStorage()
  subscribeInspectionStatus()

  return {
    waypoints, paths, currentPath, navStatus,
    currentStatus, waypointList, wpEditStage, wpEditStart, wpEditCurrent,
    inspectionStatusText, waypointCountText, consoleLogs, savedRoutes,
    isAddingMode, isRunning, isPausedState, isSaved, isIdle,
    addWaypoint, removeWaypoint, clearWaypoints,
    savePath, loadPath, deletePath,
    startNavigation, pauseNavigation, resumeNavigation, cancelNavigation, stopNavigation,
    sendGoalPose, generateWaypointsJson, saveWaypointsToFile, sendWaypointsToRos, sendWaypointsAndSave,
    setInspectionStatus, resetInspection, updateInspectionUI,
    onAddWaypoints, onCompleteWaypoints, onStartInspection, onPauseInspection, onResumeInspection, resumeInspection: onResumeInspection, onStopInspection,
    publishWaypointPath, subscribeInspectionStatus, onInspectionComplete,
    isInitialPoseMode, initPoseStage, initPoseStart, initPoseCurrent,
    enterInitialPoseMode, exitInitialPoseMode,
    addLog, clearLogs, resetData,
    saveCurrentRoute, loadRoute, deleteRoute, loadSavedRoutesFromStorage,
  }
})
