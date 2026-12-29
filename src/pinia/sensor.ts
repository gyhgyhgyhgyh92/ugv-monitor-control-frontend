import { defineStore } from 'pinia'
import { ref, reactive } from 'vue'
import {
  createRangeAdapter,
  createFloat32Adapter,
  createBatteryStateAdapter,
} from '@/utils/rosAdapters'
import type { AltaraDataSource } from '@/utils/rosbridgeAdapter'
import { SensorValueGuard } from '@/utils/sensorGuard'
import { rosApi } from '@/api/ros'
import { APP_CONFIG } from '@/config'
import { getToken } from '@/utils/auth'
import { getDefaultRosGatewayBaseUrl, withRosToken } from '@/utils/rosUrl'

export interface ImuSample {
  t: number
  ax: number
  ay: number
  az: number
  gx: number
  gy: number
  gz: number
}

export interface ScalarSample {
  t: number
  v: number
}

/**
 * 传感器数据 store：接入迁移的 altara 类型化 rosbridge 适配器（毫米波、超声波、湿度、气压、电量）
 * 以及原始温度与 IMU 加速度/陀螺仪订阅；所有物理量经过 SensorValueGuard 做 NaN/越界/突变识别与上一帧兜底。
 */
export const useSensorStore = defineStore('sensor', () => {
  const imuHistory = ref<ImuSample[]>([])
  const radarHistory = ref<ScalarSample[]>([])
  const ultrasonicHistory = ref<ScalarSample[]>([])
  const tempHistory = ref<ScalarSample[]>([])

  const current = reactive({
    ax: 0, ay: 0, az: 9.81,
    gx: 0, gy: 0, gz: 0,
    temperature: 24.2,
    humidity: 46,
    pressure: 1013.2,
    radar: 3.5,
    ultrasonic: 3.2,
    batteryPct: 86,
  })

  const anomaly = reactive({
    temperature: false,
    imu: false,
    radar: false,
    ultrasonic: false,
  })

  const anomalyCount = ref(0)
  const lastAnomalyInfo = ref('')

  /** 图表阈值配置（集中初始化自 config，支持界面调整并实时作用于 markLine 与异常点高亮） */
  const thresholds = reactive({
    tempMaxC: APP_CONFIG.alertThresholds.tempMaxC,
    radarMinM: APP_CONFIG.alertThresholds.radarMinM,
    ultrasonicMinM: APP_CONFIG.alertThresholds.ultrasonicMinM,
    imuMaxG: 3,
  })

  const tempGuard = new SensorValueGuard({ min: -20, max: 80, maxDelta: 12 }, 24.2)
  const accelGuard = new SensorValueGuard({ min: -30, max: 30, maxDelta: 18 }, 9.81)
  const radarGuard = new SensorValueGuard({ min: 0, max: 60, maxDelta: 20 }, 3.5)
  const ultraGuard = new SensorValueGuard({ min: 0, max: 40, maxDelta: 20 }, 3.2)

  let started = false
  const altaraSources: AltaraDataSource[] = []
  const unsubs: (() => void)[] = []

  function pushCapped<T>(arr: T[], item: T, cap = 80) {
    arr.push(item)
    if (arr.length > cap) arr.splice(0, arr.length - cap)
  }

  function markAnomaly(kind: 'temperature' | 'imu' | 'radar' | 'ultrasonic', reason: string) {
    anomaly[kind] = true
    anomalyCount.value += 1
    lastAnomalyInfo.value = `${kind} 数据异常（${reason}），已使用上一帧有效数据兜底`
    // 通知后端告警引擎（Mock 端也实时在检测并广播告警；前端兜底再补一条本地提示交由 AlarmStore 呈现）
  }

  function start() {
    if (started) return
    started = true
    const url = withRosToken(getDefaultRosGatewayBaseUrl(), getToken())

    // 1) 迁移的 altara 类型化适配器直接接入传感器通道（自动重连 + 环形历史）
    const bindAltara = (source: AltaraDataSource, cb: (v: number, ts: number) => void) => {
      altaraSources.push(source)
      unsubs.push(source.subscribe((s) => cb(s.value, s.timestamp)))
    }

    bindAltara(createRangeAdapter({ url, topic: '/radar/range', throttleMs: 150 }), (v, ts) => {
      const g = radarGuard.check(v)
      anomaly.radar = !g.valid
      if (!g.valid) markAnomaly('radar', g.reason)
      current.radar = Number(g.value.toFixed(2))
      pushCapped(radarHistory.value, { t: ts, v: current.radar })
    })

    bindAltara(createRangeAdapter({ url, topic: '/ultrasonic/range', throttleMs: 150 }), (v, ts) => {
      const g = ultraGuard.check(v)
      anomaly.ultrasonic = !g.valid
      if (!g.valid) markAnomaly('ultrasonic', g.reason)
      current.ultrasonic = Number(g.value.toFixed(2))
      pushCapped(ultrasonicHistory.value, { t: ts, v: current.ultrasonic })
    })

    bindAltara(createFloat32Adapter({ url, topic: '/env/humidity', throttleMs: 150 }), (v) => {
      if (Number.isFinite(v)) current.humidity = Number(v.toFixed(1))
    })

    bindAltara(createFloat32Adapter({ url, topic: '/env/pressure', throttleMs: 150 }), (v) => {
      if (Number.isFinite(v)) current.pressure = Number(v.toFixed(1))
    })

    bindAltara(createBatteryStateAdapter({ url, topic: '/battery_state', throttleMs: 200 }), (v) => {
      if (Number.isFinite(v)) current.batteryPct = Math.round(v)
    })

    // 2) 温度原始通道（Mock 以 null 模拟 NaN 等 JSON 非法浮点）先过 SensorValueGuard 再绘图
    rosApi.subscribeTopic('/env/temperature', 'sensor_msgs/msg/Temperature', (msg: any) => {
      const raw = msg?.temperature
      const num = raw === null || raw === undefined ? NaN : Number(raw)
      const g = tempGuard.check(num)
      anomaly.temperature = !g.valid
      if (!g.valid) markAnomaly('temperature', g.reason)
      current.temperature = Number(g.value.toFixed(2))
      pushCapped(tempHistory.value, { t: Date.now(), v: current.temperature })
    })

    // 3) IMU 线加速度与角速度（任务书要求加速度与陀螺仪曲线）
    rosApi.subscribeTopic('/imu/data', 'sensor_msgs/msg/Imu', (msg: any) => {
      if (!msg) return
      const rawAx = Number(msg.linear_acceleration?.x ?? 0)
      const az = Number(msg.linear_acceleration?.z ?? 9.81)
      const ay = Number(msg.linear_acceleration?.y ?? 0)
      const gx = Number(msg.angular_velocity?.x ?? 0)
      const gy = Number(msg.angular_velocity?.y ?? 0)
      const gz = Number(msg.angular_velocity?.z ?? 0)
      const g = accelGuard.check(Math.hypot(rawAx, ay, az) - 9.81)
      anomaly.imu = !g.valid
      const ax = Number.isFinite(rawAx) && g.valid ? rawAx : current.ax
      if (!Number.isFinite(rawAx)) {
        anomaly.imu = true
        markAnomaly('imu', 'not-finite')
      }
      current.ax = Number(ax.toFixed(3))
      current.ay = Number((Number.isFinite(ay) ? ay : current.ay).toFixed(3))
      current.az = Number((Number.isFinite(az) ? az : current.az).toFixed(3))
      current.gx = Number((Number.isFinite(gx) ? gx : current.gx).toFixed(3))
      current.gy = Number((Number.isFinite(gy) ? gy : current.gy).toFixed(3))
      current.gz = Number((Number.isFinite(gz) ? gz : current.gz).toFixed(3))
      pushCapped(imuHistory.value, {
        t: Date.now(),
        ax: current.ax, ay: current.ay, az: current.az,
        gx: current.gx, gy: current.gy, gz: current.gz,
      })
    })
  }

  function stop() {
    unsubs.forEach((fn) => fn())
    unsubs.length = 0
    altaraSources.forEach((s) => s.destroy())
    altaraSources.length = 0
    started = false
  }

  function setThreshold(key: keyof typeof thresholds, val: number) {
    if (Number.isFinite(val)) thresholds[key] = val
  }

  return {
    imuHistory, radarHistory, ultrasonicHistory, tempHistory,
    current, anomaly, anomalyCount, lastAnomalyInfo, thresholds,
    start, stop, setThreshold,
  }
})
