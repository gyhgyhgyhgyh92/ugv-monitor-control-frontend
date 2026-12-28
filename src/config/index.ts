/**
 * 核心参数集中配置（对应任务书第九章“核心参数通过配置文件管理，避免硬编码”）。
 * 刷新频率、限速上限、告警阈值、重连策略等均在此集中定义并支持环境变量覆盖。
 */

const num = (raw: unknown, fallback: number): number => {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export const APP_CONFIG = {
  /** 前端状态渲染刷新/节流周期（ms），必须 ≤500ms */
  refreshIntervalMs: num(import.meta.env.VITE_REFRESH_INTERVAL_MS, 200),
  /** Mock/实时遥测目标推送周期（ms），10Hz=100ms ≤ 500ms */
  telemetryPeriodMs: 100,
  /** 速度上限默认值（km/h），任务书示例 ≤5km/h */
  maxSpeedKmh: num(import.meta.env.VITE_MAX_SPEED_KMH, 5),
  /** 转向角度上限（度） */
  maxSteerDeg: num(import.meta.env.VITE_MAX_STEER_DEG, 35),
  /** 最大角速度上限（rad/s） */
  maxAngularRad: 1.5,
  /** 自动重连配置 */
  reconnect: {
    baseDelayMs: 1000,
    maxDelayMs: 8000,
    maxAttempts: num(import.meta.env.VITE_RECONNECT_MAX_ATTEMPTS, 8),
    connectTimeoutMs: 4500,
  },
  /** 指令失败重试次数与间隔（失败后最多重试 3 次） */
  commandRetry: {
    maxRetries: 3,
    retryDelayMs: 500,
  },
  /** 默认告警阈值（可通过告警规则配置界面动态修改并持久化到后端） */
  alertThresholds: {
    offlineMs: 3000,
    lowBatteryPct: 20,
    overspeedKmh: 12,
    obstacleNearM: 0.8,
    tempMaxC: 40,
    radarMinM: 0.5,
    ultrasonicMinM: 0.4,
  },
  /** 默认参考经纬度（园区原点，与 Mock 与离线底图保持一致） */
  originGeo: { latitude: 31.2304, longitude: 121.4737 },
  /** 轨迹缓存点数上限 */
  trackMaxPoints: 6000,
  /** 默认虚拟摄像头流 */
  defaultCameraSources: {
    front: '/hls/front/index.m3u8',
    rear: '/hls/rear/index.m3u8',
    left: '/hls/left/index.m3u8',
    right: '/hls/right/index.m3u8',
  },
}
