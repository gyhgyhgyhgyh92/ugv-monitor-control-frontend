import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { TrackPoint, TrackSource } from '@/utils/track'
import { segmentTrackBySource, downsampleTrack, TRACK_COLORS } from '@/utils/track'
import { APP_CONFIG } from '@/config'
import { useRobotStore } from '@/pinia/robot'
import { useAlarmStore } from '@/pinia/alarm'
import { useControlStore } from '@/pinia/control'
import { getHistoryTrajectory, getHistorySensors, getHistoryPhotos } from '@/api/history'

/** 历史轨迹与实时轨迹 store：实时三色轨迹采样、时间范围查询与多源回放数据。 */
export const useHistoryStore = defineStore('history', () => {
  const livePoints = ref<TrackPoint[]>([])
  const historyPoints = ref<TrackPoint[]>([])
  const sensorPoints = ref<any[]>([])
  const photos = ref<any[]>([])
  const loading = ref(false)

  const liveSegments = computed(() => segmentTrackBySource(livePoints.value))
  const historySegments = computed(() => segmentTrackBySource(historyPoints.value))

  let recordingTimer: ReturnType<typeof setInterval> | null = null

  function computeSource(): TrackSource {
    const controlStore = useControlStore()
    const robotStore = useRobotStore()
    const alarmStore = useAlarmStore()
    if (Date.now() < controlStore.manualActiveUntil || robotStore.modeLabel === '手动') return 'manual'
    if (alarmStore.activeAlarms.length > 0) return 'alarm'
    return 'normal'
  }

  /** 启动实时轨迹采样（每 500ms 记录一个点，受阈值与最大缓存上限约束）。 */
  function startRecording() {
    if (recordingTimer) return
    recordingTimer = setInterval(() => {
      const robotStore = useRobotStore()
      if (!robotStore.status.connected) return
      const pt: TrackPoint = {
        lng: Number(robotStore.gps.longitude.toFixed(7)),
        lat: Number(robotStore.gps.latitude.toFixed(7)),
        ts: Date.now(),
        source: computeSource(),
      }
      const last = livePoints.value[livePoints.value.length - 1]
      if (last && Math.abs(last.lng - pt.lng) < 1e-7 && Math.abs(last.lat - pt.lat) < 1e-7) return
      livePoints.value.push(pt)
      if (livePoints.value.length > APP_CONFIG.trackMaxPoints) {
        livePoints.value.splice(0, livePoints.value.length - APP_CONFIG.trackMaxPoints)
      }
    }, 500)
  }

  /** 拉取指定时间范围内的历史轨迹与同步传感器数据。 */
  async function queryRange(from?: number, to?: number, maxPoints = 2000) {
    loading.value = true
    try {
      const tRes: any = await getHistoryTrajectory({ from, to, maxPoints })
      const sRes: any = await getHistorySensors({ from, to })
      const rows = tRes?.data || []
      historyPoints.value = rows.map((r: any) => ({
        lng: r.lng,
        lat: r.lat,
        ts: r.ts,
        source: (r.source as TrackSource) || 'normal',
      }))
      sensorPoints.value = sRes?.data || []
      return historyPoints.value
    } finally {
      loading.value = false
    }
  }

  async function loadPhotos() {
    const res: any = await getHistoryPhotos()
    photos.value = res?.data || []
    return photos.value
  }

  function clearLive() {
    livePoints.value = []
  }

  return {
    livePoints, historyPoints, sensorPoints, photos, loading,
    liveSegments, historySegments,
    startRecording, queryRange, loadPhotos, clearLive,
  }
})

export { TRACK_COLORS, downsampleTrack }
