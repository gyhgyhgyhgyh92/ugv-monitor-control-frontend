<template>
  <div class="page-shell monitor-view">
    <div class="card-grid status-cards">
      <div data-testid="card-gps" class="state-card">
        <div class="state-title">GPS 定位</div>
        <div class="state-lines">
          <div>纬度 {{ robotStore.status.connected ? robotStore.gps.latitude.toFixed(6) : '--' }}</div>
          <div>经度 {{ robotStore.status.connected ? robotStore.gps.longitude.toFixed(6) : '--' }}</div>
          <div>海拔 {{ robotStore.status.connected ? robotStore.gps.altitude.toFixed(2) + ' m' : '--' }}</div>
        </div>
      </div>

      <div data-testid="card-speed" class="state-card">
        <div class="state-title">实时车速</div>
        <div class="metric-value">{{ robotStore.status.connected ? robotStore.speedKmh.toFixed(1) + ' km/h' : '--' }}</div>
        <div class="metric-sub">{{ robotStore.status.connected ? robotStore.status.speed.toFixed(2) + ' m/s' : '未连接' }}</div>
      </div>

      <div
        data-testid="card-battery"
        class="state-card battery-card"
        :class="{ 'is-low': isLowBattery, 'low-battery': isLowBattery }"
      >
        <div class="state-title">剩余电量 <span v-if="isLowBattery" class="low-tag">电量不足</span></div>
        <div class="metric-value" :class="{ 'low-value': isLowBattery }">{{ robotStore.status.connected ? robotStore.status.battery + '%' : '--' }}</div>
        <div class="metric-sub">电压 {{ robotStore.status.connected ? Number(robotStore.status.voltage || 0).toFixed(2) + ' V' : '--' }}</div>
      </div>

      <div data-testid="card-mode" class="state-card">
        <div class="state-title">运行模式</div>
        <div class="metric-value mode-value">{{ robotStore.status.connected ? robotStore.modeLabel : '离线' }}</div>
        <div v-if="userStore.hasPerm('control:manual')" class="mode-buttons">
          <el-button
            v-for="item in modeOptions"
            :key="item.mode"
            size="small"
            :type="robotStore.modeLabel === item.label ? 'primary' : 'default'"
            :loading="switchingMode === item.mode"
            :disabled="robotStore.safetyStopped"
            @click="onSwitchMode(item.mode)"
          >{{ item.label }}</el-button>
        </div>
        <div v-else class="metric-sub">查看员仅可查看模式</div>
      </div>

      <div data-testid="card-network" class="state-card network-card" :class="{ 'is-offline': !robotStore.status.connected }">
        <div class="state-title">网络状态与延迟</div>
        <div class="metric-value network-value" :class="{ 'offline-value': !robotStore.status.connected }">
          {{ robotStore.status.connected ? '在线' : '离线' }}
        </div>
        <div class="metric-sub">网络延迟 {{ robotStore.status.latency }} ms</div>
      </div>

      <div data-testid="card-load" class="state-card">
        <div class="state-title">系统负载（本机）</div>
        <div class="load-row"><span>CPU {{ Number(robotStore.load.cpu || 0).toFixed(1) }}%</span><el-progress :percentage="clampPercent(robotStore.load.cpu)" :show-text="false" :stroke-width="6" /></div>
        <div class="load-row"><span>内存 {{ Number(robotStore.load.mem || 0).toFixed(1) }}%</span><el-progress :percentage="clampPercent(robotStore.load.mem)" :show-text="false" :stroke-width="6" /></div>
        <div class="load-row"><span>GPU {{ Number(robotStore.load.gpu || 0).toFixed(1) }}%</span><el-progress :percentage="clampPercent(robotStore.load.gpu)" :show-text="false" :stroke-width="6" /></div>
      </div>

      <div data-testid="card-heading" class="state-card">
        <div class="state-title">航向与坐标来源</div>
        <div class="metric-value">{{ robotStore.headingDeg }}°</div>
        <div class="metric-sub">SLAM x={{ Number(robotStore.status.x || 0).toFixed(2) }}, y={{ Number(robotStore.status.y || 0).toFixed(2) }}</div>
        <div class="metric-sub">最近障碍 {{ robotStore.obstacleDistance.toFixed(2) }} m</div>
        <el-tag v-if="robotStore.localizationLost" type="danger" size="small">定位丢失</el-tag>
      </div>

      <div data-testid="card-task" class="state-card">
        <div class="state-title">当前任务摘要</div>
        <div class="task-status-line">{{ taskChainStore.statusText }}</div>
        <el-progress :percentage="clampPercent(taskChainStore.progress)" :stroke-width="8" />
        <div class="metric-sub">当前步骤：{{ taskChainStore.currentStepName || '暂无执行步骤' }}</div>
      </div>
    </div>

    <el-card class="map-card" shadow="never">
      <div class="map-toolbar">
        <el-radio-group v-model="mapTab" data-testid="map-tab-switch">
          <el-radio-button value="geo">地理地图</el-radio-button>
          <el-radio-button value="slam">SLAM 工作台（主体原生）</el-radio-button>
        </el-radio-group>
        <span class="map-mode-tip" data-testid="map-mode-tip">{{ mapTab === 'geo' ? mapGeoTip : '原生 OccupancyGrid、画笔修补与巡检编排画布' }}</span>
      </div>
    </el-card>

    <template v-if="mapTab === 'geo'">
      <el-card class="track-card" shadow="never">
        <div class="track-filter-bar">
          <el-date-picker
            v-model="trackRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="轨迹开始时间"
            end-placeholder="轨迹结束时间"
            class="track-date-picker"
            data-testid="track-time-filter"
          />
          <el-button type="primary" data-testid="filter-track-btn" :loading="trackLoading" @click="onFilterTrack">筛选轨迹</el-button>
          <el-button data-testid="live-track-btn" @click="resetLiveTrack">实时轨迹</el-button>
          <span data-testid="track-point-count" class="track-count">{{ trackStatusText }}（当前绘制 {{ displayTrack.length }} 个轨迹点）</span>
          <div class="track-legend">
            <span><i style="background: #16a34a"></i>正常</span>
            <span><i style="background: #dc2626"></i>告警</span>
            <span><i style="background: #2563eb"></i>手动</span>
          </div>
        </div>
        <div class="geo-map-wrap">
          <VehicleGeoMap ref="geoMapRef" :markers="mapMarkers" :polylines="mapPolylines" height="420px" @provider-change="onGeoProviderChange" />
        </div>
      </el-card>

      <el-card class="simple-task-card" shadow="never">
        <template #header>
          <div class="simple-task-header">
            <strong>快捷任务控制</strong>
            <span>进度 {{ taskChainStore.progress }}% · 剩余 {{ formatDuration(taskChainStore.remainingSec) }}</span>
          </div>
        </template>
        <div class="simple-task-body">
          <el-select v-model="quickTemplateId" data-testid="quick-task-select" placeholder="选择任务模板" class="quick-task-select">
            <el-option v-for="tpl in quickTemplates" :key="String(tpl.id)" :label="tpl.name" :value="tpl.id" />
          </el-select>
          <div v-hasPermi="['task:manage']" class="quick-task-actions">
            <el-button
              type="primary"
              data-testid="quick-task-dispatch"
              :disabled="!canTaskControl"
              :loading="dispatching"
              @click="onQuickDispatch"
            >一键下发任务</el-button>
            <el-button
              data-testid="quick-task-pause"
              :disabled="!canTaskControl || !taskChainStore.canPause"
              @click="taskChainStore.pauseChain()"
            >暂停</el-button>
            <el-button
              data-testid="quick-task-resume"
              :disabled="!canTaskControl || !taskChainStore.canResume"
              @click="taskChainStore.resumeChain()"
            >继续</el-button>
            <el-button
              type="danger"
              plain
              data-testid="quick-task-stop"
              :disabled="!canTaskControl"
              @click="taskChainStore.stopChain()"
            >终止</el-button>
          </div>
          <div class="quick-task-progress">
            <el-progress :percentage="clampPercent(taskChainStore.progress)" />
            <span>状态：{{ taskChainStore.statusText }}；当前步骤：{{ taskChainStore.currentStepName || '-' }}；进度 {{ taskChainStore.progress }}%</span>
          </div>
        </div>
      </el-card>
    </template>

    <SlamWorkbench v-else-if="mapTab === 'slam'" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { ElMessage } from 'element-plus'
import VehicleGeoMap from '@/components/map/VehicleGeoMap.vue'
import SlamWorkbench from '@/components/workbench/SlamWorkbench.vue'
import { useRobotStore } from '@/pinia/robot'
import { useControlStore } from '@/pinia/control'
import { useUserStore } from '@/pinia/user'
import { useAlarmStore } from '@/pinia/alarm'
import { useHistoryStore } from '@/pinia/history'
import { useTaskChainStore } from '@/pinia/taskChain'
import { sendControlCommand } from '@/api/control'
import { listTaskTemplateAll } from '@/api/task/template'
import type { TaskNode } from '@/types'
import type { GeoMapMarker, GeoMapPolyline, LngLat } from '@/types/map'
import { computeShiftForAnchor, isValidGps, locatePcPrecise, shiftPoint } from '@/utils/pcLocation'
import { segmentTrackBySource, type TrackPoint, type TrackSource } from '@/utils/track'
import { formatDuration } from '@/utils/time'

defineOptions({ name: 'MonitorView' })

const robotStore = useRobotStore()
const controlStore = useControlStore()
const userStore = useUserStore()
const alarmStore = useAlarmStore()
const historyStore = useHistoryStore()
const taskChainStore = useTaskChainStore()

const mapTab = ref<'geo' | 'slam'>('geo')
const geoMapRef = ref<InstanceType<typeof VehicleGeoMap> | null>(null)
const switchingMode = ref('')
const modeOptions: Array<{ label: string; mode: 'MANUAL' | 'AUTO' | 'SIM' }> = [
  { label: '手动', mode: 'MANUAL' },
  { label: '自动', mode: 'AUTO' },
  { label: '仿真', mode: 'SIM' },
]

const trackRange = ref<[Date, Date] | null>(null)
const trackLoading = ref(false)
const displayTrack = ref<TrackPoint[]>([])
const liveTrackMode = ref(true)
const trackFilteredCount = ref<number | null>(null)
let trackTimer: ReturnType<typeof setInterval> | null = null

const fallbackSteps: TaskNode[] = [
  { id: 'quick_1', type: 'nav', params: { pathType: 'single', x: -3, y: -3, yaw: 0, waypoints: [{ x: -3, y: -3, yaw: 0 }], label: 'A点' }, expanded: true },
  { id: 'quick_2', type: 'avoid', params: { offset: 2 }, expanded: true },
  { id: 'quick_3', type: 'nav', params: { pathType: 'single', x: 4, y: 3, yaw: 0, waypoints: [{ x: 4, y: 3, yaw: 0 }], label: 'B点' }, expanded: true },
  { id: 'quick_4', type: 'park', params: { duration: 2 }, expanded: true },
  { id: 'quick_5', type: 'photo', params: { camera: 'front' }, expanded: true },
]

const fallbackTemplate = {
  id: 'builtin_demo',
  name: '示例：A→避障→B→停车→拍照',
  steps: fallbackSteps,
}
const quickTemplates = ref<Array<{ id: string | number; name: string; steps: TaskNode[] }>>([fallbackTemplate])
const quickTemplateId = ref<string | number>(fallbackTemplate.id)
const dispatching = ref(false)

const lowBatteryThreshold = computed(() => {
  const rule = alarmStore.rules.find((r) => r.key === 'low_battery')
  return rule ? Number(rule.threshold) : 20
})
const isLowBattery = computed(() => robotStore.status.battery < 20 || robotStore.status.battery < lowBatteryThreshold.value)
const canTaskControl = computed(() =>
  controlStore.canControl && !robotStore.safetyStopped && userStore.hasPerm('task:manage'),
)

const pcOriginWgs = ref<LngLat | null>(null)
const pcCity = ref('')
const pcAccuracy = ref<number | null>(null)
const pcSource = ref('')
// 锁定一次的显示层平移量：锚定时刻小车映射到本机精确/IP 位置，后续相对移动画在其周边
const mapShift = ref<LngLat | null>(null)
let geoProviderReady = false

const mapGeoTip = computed(() => {
  if (!mapShift.value) return '支持高德在线 / Leaflet 本地离线底图与三色轨迹分段渲染'
  if (pcAccuracy.value != null && pcOriginWgs.value) {
    const coord = `${pcOriginWgs.value.lng.toFixed(6)}, ${pcOriginWgs.value.lat.toFixed(6)}`
    return `已按本机精确定位对齐（${coord}，${pcSource.value || 'WiFi'} 误差约 ±${Math.round(pcAccuracy.value)}m，仅显示层映射）`
  }
  return `已按本机 IP 位置${pcCity.value ? `（${pcCity.value}）` : ''}粗定位兜底（仅显示层平移，车端坐标不变）`
})

function applyShift(p: LngLat): LngLat {
  return mapShift.value ? shiftPoint(p, mapShift.value) : p
}

const mapMarkers = computed<GeoMapMarker[]>(() => [
  {
    id: 'vehicle',
    ...applyShift({ lng: robotStore.gps.longitude, lat: robotStore.gps.latitude }),
    heading: robotStore.headingDeg,
    label: '当前无人车',
    kind: 'vehicle',
  },
])

const mapPolylines = computed<GeoMapPolyline[]>(() =>
  segmentTrackBySource(displayTrack.value)
    .filter((seg) => seg.points.length >= 2)
    .map((seg, i) => ({
      id: `seg_${i}`,
      points: seg.points.map((p) => applyShift({ lng: p.lng, lat: p.lat })),
      color: seg.color,
      strokeWeight: 4,
    })),
)

function applyLocalOriginView() {
  if (!pcOriginWgs.value || !geoProviderReady) return
  geoMapRef.value?.flyTo(pcOriginWgs.value, pcAccuracy.value != null ? 17 : 16)
}

function tryLockLocalOrigin() {
  if (mapShift.value || !pcOriginWgs.value) return
  const raw = { lng: robotStore.gps.longitude, lat: robotStore.gps.latitude }
  if (!isValidGps(raw.lng, raw.lat)) return
  mapShift.value = computeShiftForAnchor(raw, pcOriginWgs.value)
  nextTick(() => applyLocalOriginView())
}

function onGeoProviderChange() {
  geoProviderReady = true
  applyLocalOriginView()
}

watch([pcOriginWgs, () => [robotStore.gps.longitude, robotStore.gps.latitude]], () => {
  tryLockLocalOrigin()
})

async function loadLocalOrigin() {
  const res = await locatePcPrecise()
  if (!res) return
  pcCity.value = res.city
  pcAccuracy.value = res.accuracy
  pcSource.value = res.source
  pcOriginWgs.value = res.originWgs
  tryLockLocalOrigin()
}

const trackStatusText = computed(() =>
  liveTrackMode.value
    ? '实时轨迹模式'
    : `已筛选出 ${trackFilteredCount.value ?? displayTrack.value.length} 个轨迹点`,
)

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(Number(value || 0) * 10) / 10))
}

/** 通过带回执控制指令切换 MANUAL / AUTO / SIM 模式。 */
async function onSwitchMode(mode: 'MANUAL' | 'AUTO' | 'SIM') {
  if (!userStore.hasPerm('control:manual') || robotStore.safetyStopped || switchingMode.value) return
  switchingMode.value = mode
  try {
    const res = await sendControlCommand({ type: 'mode', mode })
    if (res?.code === 200) {
      robotStore.status.mode = mode
      ElMessage.success(`运行模式已切换为${modeOptions.find((m) => m.mode === mode)?.label || ''}模式`)
    } else {
      ElMessage.warning(res?.msg || '模式切换未获车端确认')
    }
  } catch (err: any) {
    if (!err?.__notified) ElMessage.error(err?.message || '模式切换失败，请检查设备连接')
  } finally {
    switchingMode.value = ''
  }
}

function normalizeSource(source: unknown): TrackSource {
  return source === 'alarm' || source === 'manual' ? source : 'normal'
}

async function loadRecentTrack() {
  trackLoading.value = true
  try {
    const points = await historyStore.queryRange(Date.now() - 30 * 60 * 1000, Date.now(), 2000)
    displayTrack.value = (points || []).map((p) => ({ ...p, source: normalizeSource(p.source) }))
  } catch {
    displayTrack.value = [...historyStore.livePoints]
  } finally {
    trackLoading.value = false
  }
}

/** 按时间范围查询历史轨迹并停止实时追加以便核对点数。 */
async function onFilterTrack() {
  if (!trackRange.value || trackRange.value.length !== 2 || !trackRange.value[0] || !trackRange.value[1]) {
    ElMessage.warning('请先选择轨迹开始时间和结束时间')
    return
  }
  trackLoading.value = true
  try {
    const points = await historyStore.queryRange(trackRange.value[0].getTime(), trackRange.value[1].getTime(), 2000)
    liveTrackMode.value = false
    displayTrack.value = (points || []).map((p) => ({ ...p, source: normalizeSource(p.source) }))
    trackFilteredCount.value = displayTrack.value.length
  } catch (err: any) {
    if (!err?.__notified) ElMessage.error(err?.message || '历史轨迹查询失败')
  } finally {
    trackLoading.value = false
  }
}

function resetLiveTrack() {
  liveTrackMode.value = true
  trackFilteredCount.value = null
  displayTrack.value = historyStore.livePoints.map((p) => ({ ...p }))
  appendLivePoint()
}

function appendLivePoint() {
  const point: TrackPoint = {
    lng: Number(robotStore.gps.longitude.toFixed(7)),
    lat: Number(robotStore.gps.latitude.toFixed(7)),
    ts: Date.now(),
    source: robotStore.modeLabel === '手动'
      ? 'manual'
      : alarmStore.activeAlarms.length > 0 ? 'alarm' : 'normal',
  }
  const last = displayTrack.value[displayTrack.value.length - 1]
  if (last && Math.abs(last.lng - point.lng) < 1e-7 && Math.abs(last.lat - point.lat) < 1e-7 && last.source === point.source) return
  displayTrack.value.push(point)
  if (displayTrack.value.length > 2000) displayTrack.value.splice(0, displayTrack.value.length - 2000)
}

async function loadQuickTemplates() {
  try {
    const res: any = await listTaskTemplateAll()
    const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : []
    const mapped = rows
      .filter((t: any) => Array.isArray(t.steps) && t.steps.length > 0)
      .map((t: any, index: number) => ({
        id: t.id ?? index + 1,
        name: String(t.name || `任务模板 ${index + 1}`),
        steps: t.steps.map((s: any, i: number) => ({
          id: String(s.id || `tpl_${index}_${i}`),
          type: s.type,
          params: { ...(s.params || {}) },
          expanded: true,
        })),
      }))
    quickTemplates.value = [fallbackTemplate, ...mapped]
  } catch {
    quickTemplates.value = [fallbackTemplate]
  }
}

async function onQuickDispatch() {
  if (!canTaskControl.value || dispatching.value) return
  const selected = quickTemplates.value.find((t) => t.id === quickTemplateId.value) || quickTemplates.value[0]
  if (!selected) return
  dispatching.value = true
  try {
    taskChainStore.applySteps(selected.steps)
    await taskChainStore.startChain(selected.steps)
  } finally {
    dispatching.value = false
  }
}

onMounted(() => {
  void loadRecentTrack()
  void loadQuickTemplates()
  void loadLocalOrigin()
  trackTimer = setInterval(() => {
    if (liveTrackMode.value) appendLivePoint()
  }, 2000)
})

onUnmounted(() => {
  if (trackTimer) clearInterval(trackTimer)
})
</script>

<style scoped lang="scss">
.monitor-view {
  min-width: 0;
}

.status-cards {
  grid-template-columns: repeat(4, minmax(0, 1fr));

  @media (max-width: 1399px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 767px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}

.state-card {
  min-width: 0;
  padding: 13px 14px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #e2e8f0;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
  color: #1e293b;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  transition: background-color 0.2s ease, border-color 0.2s ease;

  &.low-battery,
  &.is-low {
    background: #fef2f2;
    border: 2px solid #ef4444;
  }

  &.is-offline {
    background: #e2e8f0;
    color: #64748b;
    filter: grayscale(0.6);
    border-color: #cbd5e1;
  }
}

.state-title {
  font-size: 13px;
  color: #64748b;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.metric-value {
  font-size: 24px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #0f172a;
  word-break: break-word;

  &.low-value {
    color: #dc2626;
  }

  &.offline-value {
    color: #94a3b8;
  }

  &.mode-value {
    color: #1d4ed8;
  }
}

.metric-sub {
  font-size: 12px;
  color: #64748b;
  line-height: 1.4;
  word-break: break-word;
}

.state-lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #334155;
}

.low-tag {
  color: #dc2626;
  font-size: 11px;
}

.mode-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;

  .el-button {
    margin-left: 0;
    flex: 1;
    min-width: 44px;
    padding: 5px 6px;
  }
}

.load-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
  color: #475569;

  .el-progress {
    width: 100%;
  }
}

.task-status-line {
  font-size: 14px;
  font-weight: 700;
  color: #1d4ed8;
}

.map-card,
.track-card,
.simple-task-card {
  width: 100%;
  max-width: 100%;
}

.map-card :deep(.el-card__body) {
  padding: 10px 14px;
}

.map-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.map-mode-tip {
  font-size: 12px;
  color: #64748b;
}

.track-filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.track-date-picker {
  width: 360px;
  max-width: 100%;
}

.track-count {
  font-size: 12px;
  font-weight: 700;
  color: #334155;
}

.track-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
  color: #475569;

  span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
}

.geo-map-wrap {
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  border-radius: 6px;
}

.simple-task-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.simple-task-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;

  span {
    font-size: 12px;
    color: #64748b;
    font-weight: 400;
  }
}

.quick-task-select {
  width: 360px;
  max-width: 100%;
}

.quick-task-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  .el-button {
    margin-left: 0;
  }
}

.quick-task-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: #475569;
}

@media (max-width: 767px) {
  .state-card {
    padding: 10px;
  }

  .metric-value {
    font-size: 20px;
  }

  .state-lines {
    font-size: 11px;
  }

  .state-title {
    font-size: 12px;
  }

  .track-date-picker {
    width: 100%;
  }

  .track-date-picker :deep(.el-range-input) {
    min-width: 0;
    font-size: 11px;
  }

  .map-mode-tip {
    display: none;
  }
}
</style>
