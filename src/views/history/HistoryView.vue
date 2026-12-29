<template>
  <div class="history-view">
    <el-card shadow="never" class="query-card">
      <template #header>
        <div class="card-header">
          <span>历史轨迹查询与回放</span>
          <span class="count-hint">当前加载轨迹点数：<b data-testid="history-count">{{ trajectoryPoints.length }}</b></span>
        </div>
      </template>
      <div class="query-bar">
        <el-date-picker
          v-model="timeRange"
          type="datetimerange"
          start-placeholder="开始时间"
          end-placeholder="结束时间"
          range-separator="至"
          data-testid="history-time-range"
          style="max-width: 420px"
        />
        <el-button type="primary" data-testid="history-query-btn" :loading="historyStore.loading" @click="onQuery">查询历史数据</el-button>
      </div>
    </el-card>

    <div class="main-grid">
      <el-card shadow="never" class="map-card">
        <template #header><span>历史轨迹回放地图</span></template>
        <VehicleGeoMap :markers="replayMarkers" :polylines="replayPolylines" height="380px" />
        <div class="map-caption">灰色为全程轨迹底图，蓝色为截至当前游标已回放轨迹，箭头为当前回放位置与航向</div>
      </el-card>

      <div class="right-col">
        <el-card shadow="never">
          <template #header><span>回放控制与同步数据</span></template>

          <TrajectoryReplayPanel
            :points="trajectoryPoints"
            :playing="playing"
            :speed="speed"
            :current-index="cursor"
            @play="onPanelPlay"
            @pause="onPanelPause"
            @update:current-index="onSeekIndex"
            @speed-change="onSpeedChange"
            @range-change="onPanelRangeChange"
          />

          <div class="sensors-card" data-testid="replay-sensors">
            <div class="sensors-title">同步传感器数值（按回放时间戳对齐）</div>
            <div class="sensors-grid">
              <div>IMU ax：<b data-testid="sensor-ax">{{ sensorCurrent.ax }}</b> m/s²</div>
              <div>温度：<b data-testid="sensor-temperature">{{ sensorCurrent.temperature }}</b> ℃</div>
              <div>雷达距离：<b data-testid="sensor-radar">{{ sensorCurrent.radar }}</b> m</div>
              <div>湿度：<b data-testid="sensor-humidity">{{ sensorCurrent.humidity }}</b> %</div>
            </div>
            <div class="time-line">当前回放时间：<span data-testid="replay-current-time">{{ currentTimeText }}</span></div>
          </div>

          <div class="video-box" data-testid="replay-video-box">
            <div class="sensors-title">{{ isExternalMode ? '对应时刻真实相机抓拍（来自物理相机落盘照片）' : '同步回放视频片段（统一时间轴相位对齐）' }}</div>
            <template v-if="isExternalMode">
              <div v-if="currentRealPhoto" style="display:flex;justify-content:center;background:#0b1220">
                <img :src="currentRealPhoto.url" alt="对应时刻真实相机抓拍" data-testid="replay-real-photo" style="max-width:100%;height:220px;object-fit:contain" />
              </div>
              <div v-else data-testid="replay-no-photo-hint" style="padding:40px 10px;text-align:center;color:#94a3b8;background:#0b1220">
                该时段暂无真实相机抓拍存档（不播放预录视频冒充）
              </div>
            </template>
            <div v-else class="video-grid">
              <HlsVideoPlayer
                ref="frontPlayerRef"
                :src="replayFrontSrc"
                title="前视同步回放"
                :autoplay="false"
                height="180px"
              />
              <HlsVideoPlayer
                ref="rearPlayerRef"
                :src="replayRearSrc"
                title="后视同步回放"
                :autoplay="false"
                height="180px"
              />
            </div>
          </div>
        </el-card>

        <el-card shadow="never" class="export-card">
          <template #header><span>导出中心（CSV / Excel / ZIP 打包）</span></template>
          <div class="export-group">
            <span class="export-label">传感器数据：</span>
            <el-button v-hasPermi="['history:export']" size="small" data-testid="export-sensor-csv" @click="exportSensorCsv">导出 CSV</el-button>
            <el-button v-hasPermi="['history:export']" size="small" data-testid="export-sensor-excel" @click="exportSensorExcel">导出 Excel</el-button>
          </div>
          <div class="export-group">
            <span class="export-label">轨迹数据：</span>
            <el-button v-hasPermi="['history:export']" size="small" data-testid="export-track-csv" @click="exportTrackCsv">导出 CSV</el-button>
            <el-button v-hasPermi="['history:export']" size="small" data-testid="export-track-excel" @click="exportTrackExcel">导出 Excel</el-button>
          </div>
          <div class="export-group">
            <span class="export-label">多类打包：</span>
            <el-button v-hasPermi="['history:export']" type="primary" plain size="small" data-testid="export-bundle-zip" @click="exportBundleZip">导出全部 ZIP（传感器+轨迹+告警）</el-button>
          </div>
        </el-card>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import VehicleGeoMap from '@/components/map/VehicleGeoMap.vue'
import TrajectoryReplayPanel from '@/components/history/TrajectoryReplayPanel.vue'
import HlsVideoPlayer from '@/components/video/HlsVideoPlayer.vue'
import { useHistoryStore } from '@/pinia/history'
import { useAlarmStore } from '@/pinia/alarm'
import { useHistoryPlayback } from '@/composables/useHistoryPlayback'
import { getHlsInfo } from '@/api/video'
import { exportRowsCsv, exportRowsExcel, exportCsvBundleZip, type ExportColumnSpec } from '@/utils/exportAll'
import type { GeoMapMarker, GeoMapPolyline } from '@/types/map'

interface VideoPlayerExpose {
  setCurrentTime: (t: number) => void
  getCurrentTime: () => number
  play: () => void
  pause: () => void
}

const historyStore = useHistoryStore()
const alarmStore = useAlarmStore()

const timeRange = ref<[Date, Date]>([new Date(Date.now() - 30 * 60 * 1000), new Date()])
const trajectoryPoints = computed(() => historyStore.historyPoints)

const {
  cursor,
  playing,
  speed,
  currentTime,
  trail,
  setSamples,
  seek,
  stopPlayback,
  togglePlay,
  seekToTime,
} = useHistoryPlayback({
  poseOf: (s) => (typeof s.lng === 'number' && typeof s.lat === 'number' ? { x: s.lng, y: s.lat } : null),
})

/** 由相邻轨迹点经纬度增量推算当前航向角（正北为 0 度顺时针）。 */
function computeHeading(idx: number): number {
  const pts = trajectoryPoints.value
  const cur = pts[idx]
  const other = pts[idx + 1] || pts[idx - 1]
  if (!cur || !other) return 0
  const dLng = (other.lng - cur.lng) * Math.cos((cur.lat * Math.PI) / 180)
  const dLat = other.lat - cur.lat
  if (Math.hypot(dLng, dLat) < 1e-9) return 0
  return (Math.atan2(dLng, dLat) * 180) / Math.PI
}

const replayMarkers = computed<GeoMapMarker[]>(() => {
  const p = trajectoryPoints.value[cursor.value]
  if (!p) return []
  return [{
    id: 'replay-vehicle',
    lng: p.lng,
    lat: p.lat,
    kind: 'vehicle',
    markerType: 'vehicle',
    heading: computeHeading(cursor.value),
    color: '#2563eb',
    label: '回放位置',
  }]
})

const replayPolylines = computed<GeoMapPolyline[]>(() => {
  const full: GeoMapPolyline = {
    id: 'replay-full',
    points: trajectoryPoints.value.map((p) => ({ lng: p.lng, lat: p.lat })),
    color: '#cbd5e1',
    strokeColor: '#cbd5e1',
    strokeWeight: 3,
  }
  const done: GeoMapPolyline = {
    id: 'replay-trail',
    points: trail.value.map((p) => ({ lng: p.x, lat: p.y })),
    color: '#2563eb',
    strokeColor: '#2563eb',
    strokeWeight: 4,
  }
  return [full, done]
})

const currentSensor = computed(() => {
  const list = historyStore.sensorPoints
  const ts = currentTime.value
  if (!list.length) return null
  for (let i = list.length - 1; i >= 0; i--) {
    if (Number(list[i]?.ts) <= ts) return list[i]
  }
  return list[0]
})

const sensorCurrent = computed(() => {
  const s = currentSensor.value
  return {
    ax: s?.imu?.ax != null ? Number(s.imu.ax).toFixed(3) : '-',
    temperature: s?.env?.temperature != null ? Number(s.env.temperature).toFixed(2) : '-',
    radar: s?.radar != null ? Number(s.radar).toFixed(2) : '-',
    humidity: s?.env?.humidity != null ? Number(s.env.humidity).toFixed(1) : '-',
  }
})

const currentTimeText = computed(() => (currentTime.value ? new Date(currentTime.value).toLocaleString('zh-CN', { hour12: false }) : '-'))

const frontPlayerRef = ref<VideoPlayerExpose | null>(null)
const rearPlayerRef = ref<VideoPlayerExpose | null>(null)
const isExternalMode = import.meta.env.VITE_DATA_MODE === 'external'
const currentRealPhoto = computed(() => {
  const list = historyStore.photos || []
  if (!list.length || !currentTime.value) return null
  const best = list.reduce((b, item) => {
    const t = Number(item.ts) || 0
    const bt = Number(b.ts) || 0
    return Math.abs(t - currentTime.value) < Math.abs(bt - currentTime.value) ? item : b
  }, list[0])
  // 仅匹配游标前后 5 秒内的真实抓拍，超出窗口如实显示无抓拍提示，不拿其他时段照片冒充
  return Math.abs(Number(best.ts) - currentTime.value) <= 5000 ? best : null
})
const replayFrontSrc = ref('/hls/front/index.m3u8')
const replayRearSrc = ref('/hls/rear/index.m3u8')
const clipDuration = ref(60)

/**
 * 视频与回放轨迹统一时钟对齐：把样本时间戳（ms）映射到循环视频片段相位 phase = (ts/1000) % durationSec；
 * 播放状态与回放状态同步，漂移超过 0.5s 时硬校正 video.currentTime，保证多路画面与传感器同一时刻。
 */
function syncVideos() {
  const phase = ((currentTime.value / 1000) % clipDuration.value + clipDuration.value) % clipDuration.value
  for (const player of [frontPlayerRef.value, rearPlayerRef.value]) {
    if (!player) continue
    try {
      if (playing.value) player.play()
      else player.pause()
      if (Math.abs(player.getCurrentTime() - phase) > 0.5) player.setCurrentTime(phase)
    } catch {
      // 流尚未就绪时忽略本次同步，下一轮 tick 自动重试
    }
  }
}

watch([currentTime, playing], () => syncVideos())
const videoSyncTimer = setInterval(() => {
  if (playing.value) syncVideos()
}, 300)
onUnmounted(() => clearInterval(videoSyncTimer))

function onPanelPlay() {
  if (!playing.value) togglePlay()
}

function onPanelPause() {
  stopPlayback()
}

function onSeekIndex(index: number) {
  seek(index)
}

function onSpeedChange(val: number) {
  speed.value = val
}

function onPanelRangeChange(range: [number, number] | null) {
  if (range) seekToTime(range[0])
}

/** 按时间范围查询轨迹与传感器并装载到回放状态机。 */
async function onQuery() {
  const [start, end] = timeRange.value || []
  const from = start ? new Date(start).getTime() : undefined
  const to = end ? new Date(end).getTime() : undefined
  try {
    await historyStore.queryRange(from, to, 2000)
    setSamples(trajectoryPoints.value.map((p) => ({ lng: p.lng, lat: p.lat, ts: p.ts ?? 0, source: p.source })))
    if (isExternalMode) await historyStore.loadPhotos()
  } catch (e: any) {
    if (!e?.__notified) ElMessage.error(e?.message || '历史数据查询失败')
  }
}

const sensorColumns: ExportColumnSpec[] = [
  { header: '时间戳', key: 'ts', formatter: (r) => (r.ts ? new Date(r.ts).toLocaleString('zh-CN', { hour12: false }) : '') },
  { header: '加速度X(m/s²)', key: 'ax', formatter: (r) => r.imu?.ax },
  { header: '加速度Y(m/s²)', key: 'ay', formatter: (r) => r.imu?.ay },
  { header: '加速度Z(m/s²)', key: 'az', formatter: (r) => r.imu?.az },
  { header: '温度(℃)', key: 'temperature', formatter: (r) => r.env?.temperature },
  { header: '湿度(%)', key: 'humidity', formatter: (r) => r.env?.humidity },
  { header: '气压(hPa)', key: 'pressure', formatter: (r) => r.env?.pressure },
  { header: '雷达距离(m)', key: 'radar' },
  { header: '超声波距离(m)', key: 'ultrasonic' },
]

const trackColumns: ExportColumnSpec[] = [
  { header: '时间戳', key: 'ts', formatter: (r) => (r.ts ? new Date(r.ts).toLocaleString('zh-CN', { hour12: false }) : '') },
  { header: '经度', key: 'lng' },
  { header: '纬度', key: 'lat' },
  { header: '轨迹来源', key: 'source' },
]

const alarmColumns: ExportColumnSpec[] = [
  { header: '告警ID', key: 'alarmId' },
  { header: '标题', key: 'title' },
  { header: '类型', key: 'type', formatter: (r) => r.type || r.category },
  { header: '触发值', key: 'triggerValue' },
  { header: '阈值', key: 'threshold' },
  { header: '告警时间', key: 'createdAt' },
  { header: '已确认', key: 'acked', formatter: (r) => (r.acked ? '是' : '否') },
]

function exportSensorCsv() {
  exportRowsCsv('传感器历史数据.csv', sensorColumns, historyStore.sensorPoints)
}

async function exportSensorExcel() {
  try {
    await exportRowsExcel('传感器历史数据.xlsx', sensorColumns, historyStore.sensorPoints, '传感器数据')
    ElMessage.success('传感器 Excel 导出成功')
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败')
  }
}

function exportTrackCsv() {
  exportRowsCsv('历史轨迹数据.csv', trackColumns, historyStore.historyPoints)
}

async function exportTrackExcel() {
  try {
    await exportRowsExcel('历史轨迹数据.xlsx', trackColumns, historyStore.historyPoints, '轨迹数据')
    ElMessage.success('轨迹 Excel 导出成功')
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败')
  }
}

async function exportBundleZip() {
  try {
    await exportCsvBundleZip('历史数据打包导出.zip', [
      { filename: '传感器数据.csv', columns: sensorColumns, rows: historyStore.sensorPoints },
      { filename: '轨迹数据.csv', columns: trackColumns, rows: historyStore.historyPoints },
      { filename: '告警记录.csv', columns: alarmColumns, rows: alarmStore.alarms },
    ])
    ElMessage.success('ZIP 打包导出成功')
  } catch (e: any) {
    ElMessage.error(e?.message || 'ZIP 导出失败')
  }
}

onMounted(async () => {
  timeRange.value = [new Date(Date.now() - 30 * 60 * 1000), new Date()]
  await onQuery()
  if (!isExternalMode) {
    try {
      const info = await getHlsInfo()
      if (info?.sources?.front) replayFrontSrc.value = info.sources.front
      if (info?.sources?.rear) replayRearSrc.value = info.sources.rear
      if (info?.durationSec) clipDuration.value = info.durationSec
    } catch {
      // 离线测试模式下视频信息获取失败沿用本地默认 HLS 地址与 60s 片段时长
    }
  }
  syncVideos()
})
</script>

<style scoped lang="scss">
.query-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-weight: 600;
}

.count-hint {
  font-size: 13px;
  font-weight: 400;
}

.main-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  gap: 16px;
  margin-top: 16px;
}

@media (max-width: 1100px) {
  .main-grid {
    grid-template-columns: 1fr;
  }
}

.map-caption {
  margin-top: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.sensors-card {
  margin-top: 12px;
  padding: 10px 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}

.sensors-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.sensors-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px 12px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.time-line {
  margin-top: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.video-box {
  margin-top: 12px;
}

.video-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

@media (max-width: 640px) {
  .video-grid {
    grid-template-columns: 1fr;
  }
}

.export-card {
  margin-top: 12px;
}

.export-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }
}

.export-label {
  font-size: 13px;
  width: 78px;
}
</style>
