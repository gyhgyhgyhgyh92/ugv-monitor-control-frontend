import { defineStore } from 'pinia'
import { ref, reactive, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import * as ROSLIB from 'roslib'
import type { RobotStatus, GpsInfo, SystemLoad } from '@/types'
import { rosApi } from '@/api/ros'
import { APP_CONFIG } from '@/config'
import { useMapStore } from '@/pinia/map'
import { useNavigationStore } from '@/pinia/navigation'
import { useUserStore } from '@/pinia/user'
import type { ReconnectInfo } from '@/utils/reconnect'
import { getDefaultRosGatewayBaseUrl, normalizeGatewayBaseUrl, sanitizeWsUrl } from '@/utils/rosUrl'

const INITIAL_OFFLINE_STATUS: RobotStatus = {
  connected: false,
  battery: 0,
  voltage: 0,
  speed: 0,
  angularVelocity: 0,
  latency: 0,
  mode: 'OFFLINE',
  navStatus: 'idle',
  x: 0,
  y: 0,
  theta: 0,
}

export const useRobotStore = defineStore('robot', () => {
  const initialGatewayUrl = new URL(getDefaultRosGatewayBaseUrl())
  const status = ref<RobotStatus>({ ...INITIAL_OFFLINE_STATUS })
  const ip = ref(initialGatewayUrl.hostname || (typeof window !== 'undefined' ? window.location.hostname : 'localhost'))
  const port = ref(initialGatewayUrl.port || (initialGatewayUrl.protocol === 'wss:' ? '443' : '80'))
  const wsUrlOverride = ref<string>('')
  const connecting = ref(false)
  const safetyStopped = ref(false)
  const cruiseEnabled = ref(false)
  const autoReconnect = ref(true)
  const reconnectInfo = reactive<ReconnectInfo>({ reconnecting: false, attempt: 0, maxAttempts: APP_CONFIG.reconnect.maxAttempts, nextDelayMs: 0 })

  const gps = reactive<GpsInfo>({
    latitude: APP_CONFIG.originGeo.latitude,
    longitude: APP_CONFIG.originGeo.longitude,
    altitude: 12.5,
    heading: 0,
  })
  const load = reactive<SystemLoad>({ cpu: 0, mem: 0, gpu: 0 })
  const obstacleDistance = ref(5)
  const localizationLost = ref(false)
  const lastTelemetryAt = ref(0)

  let latencyTimer: ReturnType<typeof setInterval> | null = null
  let pingService: ROSLIB.Service | null = null
  let pingServiceRos: any = null

  const modeLabel = computed(() => {
    const m = String(status.value.mode || '').toUpperCase()
    if (m.includes('MANUAL')) return '手动'
    if (m.includes('AUTO')) return '自动'
    if (m.includes('SIM')) return '仿真'
    if (m.includes('EMERGENCY')) return '急停'
    return status.value.mode || '仿真'
  })

  const speedKmh = computed(() => Math.round(Math.abs(status.value.speed) * 3.6 * 100) / 100)
  const headingDeg = computed(() => Math.round((((90 - status.value.theta) % 360 + 360) % 360) * 10) / 10)

  function getWsUrl(): string {
    if (wsUrlOverride.value) return wsUrlOverride.value
    return getDefaultRosGatewayBaseUrl()
  }

  function connect() {
    connecting.value = true
    void rosApi.connectUrl(getWsUrl())
  }

  function connectWsUrl(url: string) {
    const normalized = sanitizeWsUrl(normalizeGatewayBaseUrl(url))
    wsUrlOverride.value = normalized
    const u = new URL(normalized)
    ip.value = u.hostname
    port.value = u.port || (u.protocol === 'wss:' ? '443' : '80')
    connecting.value = true
    void rosApi.connectUrl(normalized)
  }

  function disconnect() {
    status.value.connected = false
    connecting.value = false
    stopLatencyPing()
    rosApi.disconnectRobot()
    resetAllStores()
    ElMessage.info('已断开连接')
  }

  function setAutoReconnect(enabled: boolean) {
    autoReconnect.value = enabled
    rosApi.setAutoReconnect(enabled)
  }

  function reconnectNow() {
    connecting.value = true
    rosApi.reconnectNow()
  }

  function sendVelocity(linear: number, angular: number): boolean {
    if (safetyStopped.value) return false
    const userStore = useUserStore()
    if (!userStore.hasPerm('control:manual')) return false
    const maxMps = APP_CONFIG.maxSpeedKmh / 3.6
    const lin = Number.isFinite(linear) ? Math.max(-maxMps, Math.min(maxMps, linear)) : 0
    const ang = Number.isFinite(angular) ? Math.max(-APP_CONFIG.maxAngularRad, Math.min(APP_CONFIG.maxAngularRad, angular)) : 0
    rosApi.sendVelocity(lin, ang)
    return true
  }

  function sendZeroVelocityImmediate() {
    rosApi.sendVelocity(0, 0)
  }

  function stopContinuousVelocityNow() {
    sendZeroVelocityImmediate()
    setTimeout(() => sendZeroVelocityImmediate(), 30)
    setTimeout(() => sendZeroVelocityImmediate(), 60)
  }

  function subscribeToTopics() {
    const safe = (cb: (m: any) => void) => (m: any) => {
      try {
        cb(m)
      } catch (e) {
        console.error('[subscribeToTopics] 回调异常（已隔离）:', e)
      }
    }

    let hasRobotPose = false
    let hasAmclPose = false
    let hasOdomSpeed = false

    rosApi.subscribeTopic('/robot_pose', 'geometry_msgs/msg/PoseStamped', safe((message: any) => {
      if (!message || !message.pose) return
      const frameId = message.header?.frame_id
      if (frameId && frameId !== 'map') return
      const pos = message.pose.position
      const orient = message.pose.orientation
      if (!pos) return
      status.value.x = pos.x ?? status.value.x
      status.value.y = pos.y ?? status.value.y
      if (orient) {
        const yaw = Math.atan2(2 * (orient.w || 1) * (orient.z || 0), 1 - 2 * ((orient.z || 0) * (orient.z || 0)))
        status.value.theta = yaw * 180 / Math.PI
      }
      status.value.poseSource = 'robot_pose'
      hasRobotPose = true
    }))

    const onAmclPose = safe((message: any) => {
      if (hasRobotPose) return
      if (!message?.pose?.pose) return
      const pos = message.pose.pose.position
      const orient = message.pose.pose.orientation
      status.value.x = pos.x ?? status.value.x
      status.value.y = pos.y ?? status.value.y
      if (orient) {
        const yaw = Math.atan2(2 * (orient.w || 1) * (orient.z || 0), 1 - 2 * ((orient.z || 0) * (orient.z || 0)))
        status.value.theta = yaw * 180 / Math.PI
      }
      status.value.poseSource = 'amcl'
      hasAmclPose = true
    })
    rosApi.subscribeTopic('/amcl_pose', 'geometry_msgs/msg/PoseWithCovarianceStamped', onAmclPose,
      { durability: 'transient_local', reliability: 'reliable', history: 'keep_last', depth: 10 })
    rosApi.subscribeTopic('/amcl_pose_bridge', 'geometry_msgs/msg/PoseWithCovarianceStamped', onAmclPose,
      { durability: 'transient_local', reliability: 'reliable', history: 'keep_last', depth: 10 })

    rosApi.subscribeTopic('/battery_state', 'sensor_msgs/msg/BatteryState', safe((message: any) => {
      if (typeof message?.percentage === 'number') {
        status.value.battery = Math.round(message.percentage <= 1 ? message.percentage * 100 : message.percentage)
      }
      if (typeof message?.voltage === 'number' && Number.isFinite(message.voltage)) {
        status.value.voltage = Math.round(message.voltage * 100) / 100
      }
    }))

    rosApi.subscribeTopic('/robot_mode', 'std_msgs/msg/String', safe((message: any) => {
      if (message?.data) status.value.mode = message.data
    }))

    const onMap = safe((message: any) => {
      const mapStore = useMapStore()
      if (mapStore.isEditingMap || mapStore.mapReloading) return
      mapStore.updateMapFromRos(message)
    })
    rosApi.subscribeTopic('/map', 'nav_msgs/msg/OccupancyGrid', onMap,
      { durability: 'transient_local', reliability: 'reliable', history: 'keep_last', depth: 1 })
    rosApi.subscribeTopic('/map_bridge', 'nav_msgs/msg/OccupancyGrid', onMap,
      { durability: 'transient_local', reliability: 'reliable', history: 'keep_last', depth: 1 })

    rosApi.subscribeTopic('/odom', 'nav_msgs/msg/Odometry', safe((message: any) => {
      const pose = message?.pose?.pose
      const tw = message?.twist?.twist
      if (!hasRobotPose && !hasAmclPose && pose) {
        status.value.x = pose.position?.x ?? status.value.x
        status.value.y = pose.position?.y ?? status.value.y
        const orient = pose.orientation
        if (orient) {
          const yaw = Math.atan2(2 * (orient.w || 1) * (orient.z || 0), 1 - 2 * ((orient.z || 0) * (orient.z || 0)))
          status.value.theta = yaw * 180 / Math.PI
        }
        status.value.poseSource = 'odom'
      }
      if (tw) {
        status.value.speed = Math.abs(tw.linear?.x || 0)
        status.value.angularVelocity = Math.abs(tw.angular?.z || 0)
        hasOdomSpeed = true
      }
    }))

    rosApi.subscribeTopic('/scan', 'sensor_msgs/msg/LaserScan', safe((message: any) => {
      useMapStore().updateScanFromRos(message)
    }), { throttle_rate: 100 })
    rosApi.subscribeTopic('/points2', 'sensor_msgs/msg/PointCloud2', safe((message: any) => {
      useMapStore().updatePointCloudFromRos(message)
    }))

    rosApi.subscribeTopic('/gps/fix', 'sensor_msgs/msg/NavSatFix', safe((message: any) => {
      if (typeof message?.latitude === 'number' && Number.isFinite(message.latitude)) gps.latitude = message.latitude
      if (typeof message?.longitude === 'number' && Number.isFinite(message.longitude)) gps.longitude = message.longitude
      if (typeof message?.altitude === 'number' && Number.isFinite(message.altitude)) gps.altitude = message.altitude
      lastTelemetryAt.value = Date.now()
    }))

    rosApi.subscribeTopic('/vehicle/telemetry', 'std_msgs/msg/String', safe((message: any) => {
      if (!message?.data) return
      const t = typeof message.data === 'string' ? JSON.parse(message.data) : message.data
      if (typeof t.heading === 'number') gps.heading = t.heading
      if (typeof t.cpuLoad === 'number') load.cpu = t.cpuLoad
      if (typeof t.memLoad === 'number') load.mem = t.memLoad
      if (typeof t.gpuLoad === 'number') load.gpu = t.gpuLoad
      if (typeof t.obstacleDistance === 'number') obstacleDistance.value = t.obstacleDistance
      if (typeof t.localizationLost === 'boolean') localizationLost.value = t.localizationLost
      if (typeof t.speedKmh === 'number' && !hasOdomSpeed) status.value.speed = t.speedKmh / 3.6
      if (typeof t.battery === 'number') status.value.battery = Math.round(t.battery)
      lastTelemetryAt.value = Date.now()
    }))

    rosApi.subscribeTopic('/inspection_status', 'std_msgs/msg/String', safe((message: any) => {
      if (!message?.data) return
      try {
        const payload = JSON.parse(message.data)
        if (payload.status === 'completed' || payload.status === 'finished') {
          useNavigationStore().onInspectionComplete()
        }
      } catch {
        if (message.data === 'completed' || message.data === 'finished') useNavigationStore().onInspectionComplete()
      }
    }))

    rosApi.subscribeTopic('/map_convert_status', 'std_msgs/msg/String', safe((message: any) => {
      const navStore = useNavigationStore()
      let payload: any = {}
      try { payload = JSON.parse(message.data) } catch { payload = { status: message.data } }
      const st = payload.status
      const detail = payload.detail || payload.message || ''
      if (st === 'done' || st === 'success' || st === 'completed') {
        navStore.addLog(`栅格地图保存完成 ${detail}`)
        // 修补地图快照保存有自己的调用回执，避免再弹一条“2D 栅格地图已保存”重复且误导的提示
        if (payload.source !== 'map_save_edited') {
          ElMessage.success('2D 栅格地图已保存')
          void useMapStore().fetchSavedMaps().catch(() => {})
        }
      } else if (st === 'failed' || st === 'error') {
        navStore.addLog(`栅格地图保存失败 ${detail}`)
        ElMessage.error('栅格地图保存失败: ' + detail)
      }
    }))

    rosApi.subscribeTopic('/plan', 'nav_msgs/msg/Path', safe((m) => useMapStore().setGlobalPlan(m)))
    rosApi.subscribeTopic('/global_plan', 'nav_msgs/msg/Path', safe((m) => useMapStore().setGlobalPlan(m)))
    rosApi.subscribeTopic('/local_plan', 'nav_msgs/msg/Path', safe((m) => useMapStore().setLocalPlan(m)))

    rosApi.subscribeTopic('/rosout', 'rcl_interfaces/msg/Log', safe((message: any) => {
      if (!message?.msg) return
      const levelMap: Record<number, string> = { 0: 'DEBUG', 10: 'DEBUG', 1: 'INFO', 20: 'INFO', 2: 'WARN', 30: 'WARN', 4: 'ERROR', 40: 'ERROR', 50: 'FATAL' }
      const levelLabel = levelMap[message.level] || 'INFO'
      useNavigationStore().addLog(`[${levelLabel}] [${message.name || 'ros'}] ${message.msg}`)
    }))
  }

  function ensureRosListeners() {
    rosApi.onConnection(() => {
      status.value.connected = true
      connecting.value = false
      startLatencyPing()
      refreshTopics()
    })
    rosApi.onError(() => {})
    rosApi.onClose(() => {
      status.value.connected = false
      connecting.value = false
      stopLatencyPing()
    })
    rosApi.onReconnecting((info) => {
      reconnectInfo.reconnecting = info.reconnecting
      reconnectInfo.attempt = info.attempt
      reconnectInfo.maxAttempts = info.maxAttempts
      reconnectInfo.nextDelayMs = info.nextDelayMs
      if (info.reconnecting) connecting.value = true
    })
    rosApi.onReconnectFailed(() => {
      connecting.value = false
      ElMessageBox.alert('网络连接失败，自动重连已达最大次数。请检查设备网络连接。', '连接失败提醒', {
        type: 'error',
        confirmButtonText: '立即重连',
      }).then(() => reconnectNow()).catch(() => {})
    })
  }

  function refreshTopics() {
    window.dispatchEvent(new CustomEvent('ros-topics-refresh'))
  }

  function startLatencyPing() {
    if (latencyTimer) return
    const ping = () => {
      const ros = (rosApi as any).ros
      if (!ros || !ros.isConnected) {
        stopLatencyPing()
        return
      }
      try {
        if (!pingService || pingServiceRos !== ros) {
          pingService = new ROSLIB.Service({ ros, name: '/rosapi/get_time', serviceType: 'rosapi/GetTime' } as any)
          pingServiceRos = ros
        }
        const t0 = performance.now()
        pingService.callService({}, () => {
          status.value.latency = Math.max(1, Math.round(performance.now() - t0))
        }, () => {
          status.value.latency = -1
        })
      } catch {
        status.value.latency = -1
      }
    }
    latencyTimer = setInterval(ping, 2000)
    ping()
  }

  function stopLatencyPing() {
    if (latencyTimer) {
      clearInterval(latencyTimer)
      latencyTimer = null
    }
  }

  const navStore = useNavigationStore()
  watch(
    () => navStore.currentStatus,
    (val) => {
      if (val === 'RUNNING') status.value.navStatus = 'navigating'
      else if (val === 'PAUSED') status.value.navStatus = 'paused'
      else status.value.navStatus = 'idle'
    },
    { immediate: true },
  )

  function triggerSafetyStop(stop: boolean) {
    safetyStopped.value = stop
    rosApi.publishTopic('/safety_status', 'std_msgs/msg/Bool', { data: stop })
    rosApi.publishTopic('/emergency_stop', 'std_msgs/msg/Bool', { data: stop })
    if (stop) stopContinuousVelocityNow()
  }

  function toggleCruise(enabled: boolean) {
    cruiseEnabled.value = enabled
    rosApi.publishTopic('/cruise_cmd', 'std_msgs/msg/Bool', { data: enabled })
  }

  function resetStoreData() {
    status.value = { ...INITIAL_OFFLINE_STATUS }
    connecting.value = false
    safetyStopped.value = false
    cruiseEnabled.value = false
    stopLatencyPing()
    status.value.latency = 0
    status.value.navStatus = 'idle'
  }

  function resetAllStores() {
    resetStoreData()
    useMapStore().resetData()
    useNavigationStore().resetData()
  }

  subscribeToTopics()
  ensureRosListeners()

  return {
    status, ip, port, wsUrlOverride, connecting, safetyStopped, cruiseEnabled, autoReconnect, reconnectInfo,
    gps, load, obstacleDistance, localizationLost, lastTelemetryAt, modeLabel, speedKmh, headingDeg,
    getWsUrl, connect, connectWsUrl, disconnect, setAutoReconnect, reconnectNow,
    sendVelocity, sendZeroVelocityImmediate, stopContinuousVelocityNow,
    triggerSafetyStop, toggleCruise, resetStoreData, resetAllStores,
    startLatencyPing, stopLatencyPing, subscribeToTopics,
  }
})
