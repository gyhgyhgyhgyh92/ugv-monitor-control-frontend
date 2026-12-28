<!-- 传感器曲线与仪表盘：基于 ECharts 5 渲染 IMU/雷达/超声波折线与温湿度气压仪表，并支持阈值调节与超阈高亮。 -->
<template>
  <div class="sensor-charts-panel page-shell">
    <el-card class="threshold-card" shadow="never">
      <template #header><strong>阈值标注与异常高亮</strong></template>

      <div class="threshold-controls">
        <div class="threshold-item" data-testid="threshold-temp-control">
          <div class="threshold-label">温度上限阈值 <b>{{ sensorStore.thresholds.tempMaxC }} ℃</b></div>
          <el-slider
            :model-value="sensorStore.thresholds.tempMaxC"
            :min="15"
            :max="80"
            :step="1"
            @update:model-value="onThresholdChange('tempMaxC', $event)"
          />
        </div>
        <div class="threshold-item" data-testid="threshold-radar-control">
          <div class="threshold-label">雷达安全距离阈值 <b>{{ sensorStore.thresholds.radarMinM }} m</b></div>
          <el-slider
            :model-value="sensorStore.thresholds.radarMinM"
            :min="0.1"
            :max="10"
            :step="0.1"
            @update:model-value="onThresholdChange('radarMinM', $event)"
          />
        </div>
        <div class="threshold-item" data-testid="threshold-ultrasonic-control">
          <div class="threshold-label">超声波安全距离阈值 <b>{{ sensorStore.thresholds.ultrasonicMinM }} m</b></div>
          <el-slider
            :model-value="sensorStore.thresholds.ultrasonicMinM"
            :min="0.1"
            :max="10"
            :step="0.1"
            @update:model-value="onThresholdChange('ultrasonicMinM', $event)"
          />
        </div>
      </div>

      <div class="sensor-live-bar">
        <div class="imu-values">
          IMU 当前值：ax={{ sensorStore.current.ax.toFixed(2) }}，ay={{ sensorStore.current.ay.toFixed(2) }}，az={{ sensorStore.current.az.toFixed(2) }} m/s²；
          gx={{ sensorStore.current.gx.toFixed(2) }}，gy={{ sensorStore.current.gy.toFixed(2) }}，gz={{ sensorStore.current.gz.toFixed(2) }} rad/s
        </div>
        <div class="scalar-values">
          <span data-testid="current-temp-value">温度 {{ sensorStore.current.temperature.toFixed(1) }}℃</span>
          <span>湿度 {{ sensorStore.current.humidity.toFixed(1) }}%RH</span>
          <span>气压 {{ sensorStore.current.pressure.toFixed(1) }}hPa</span>
          <span>毫米波 {{ sensorStore.current.radar.toFixed(2) }}m</span>
          <span>超声波 {{ sensorStore.current.ultrasonic.toFixed(2) }}m</span>
        </div>
        <div class="anomaly-tags">
          <el-tag v-if="sensorStore.anomaly.temperature" type="danger" data-testid="temp-anomaly-tag">数据异常·已用上帧兜底</el-tag>
          <el-tag v-if="sensorStore.anomaly.imu" type="danger">IMU 数据异常·已兜底</el-tag>
          <el-tag v-if="sensorStore.anomaly.radar" type="danger">毫米波数据异常·已兜底</el-tag>
          <el-tag v-if="sensorStore.anomaly.ultrasonic" type="danger">超声波数据异常·已兜底</el-tag>
          <span class="anomaly-count">累计异常帧 {{ sensorStore.anomalyCount }} 次</span>
          <span v-if="sensorStore.lastAnomalyInfo" class="anomaly-info">{{ sensorStore.lastAnomalyInfo }}</span>
        </div>
      </div>
    </el-card>

    <div class="sensor-chart-grid">
      <el-card shadow="never" class="chart-card">
        <div ref="imuEl" class="chart-box" data-testid="chart-imu"></div>
      </el-card>
      <el-card shadow="never" class="chart-card">
        <div ref="radarEl" class="chart-box" data-testid="chart-radar"></div>
      </el-card>
      <el-card shadow="never" class="chart-card">
        <div ref="ultraEl" class="chart-box" data-testid="chart-ultrasonic"></div>
      </el-card>
      <el-card shadow="never" class="chart-card gauge-card">
        <div class="gauge-title">温湿度与气压仪表盘</div>
        <div class="gauge-grid">
          <div ref="tempGaugeEl" class="gauge-box" data-testid="gauge-temp"></div>
          <div ref="humGaugeEl" class="gauge-box" data-testid="gauge-hum"></div>
          <div ref="presGaugeEl" class="gauge-box" data-testid="gauge-pres"></div>
        </div>
      </el-card>
    </div>

    <el-card shadow="never" class="temp-line-card">
      <div ref="tempEl" class="temp-line-box" data-testid="chart-temp"></div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, onMounted, onUnmounted } from 'vue'
import type { EChartsOption } from 'echarts'
import { useEchart } from '@/composables/useEchart'
import { useSensorStore } from '@/pinia/sensor'
import { buildSensorLineOption, buildGaugeOption } from '@/utils/chartOptions'
import { APP_CONFIG } from '@/config'
import { formatTime } from '@/utils/time'

defineOptions({ name: 'SensorCharts' })

type ThresholdKey = 'tempMaxC' | 'radarMinM' | 'ultrasonicMinM' | 'imuMaxG'
type ChartPoint = { t: number; v: number }

const sensorStore = useSensorStore()

const imuEl = ref<HTMLElement | null>(null)
const radarEl = ref<HTMLElement | null>(null)
const ultraEl = ref<HTMLElement | null>(null)
const tempEl = ref<HTMLElement | null>(null)
const tempGaugeEl = ref<HTMLElement | null>(null)
const humGaugeEl = ref<HTMLElement | null>(null)
const presGaugeEl = ref<HTMLElement | null>(null)

const imuOption = shallowRef<EChartsOption>({})
const radarOption = shallowRef<EChartsOption>({})
const ultraOption = shallowRef<EChartsOption>({})
const tempOption = shallowRef<EChartsOption>({})
const tempGaugeOption = shallowRef<EChartsOption>({})
const humGaugeOption = shallowRef<EChartsOption>({})
const presGaugeOption = shallowRef<EChartsOption>({})

const imuChart = useEchart({ surface: imuEl, option: imuOption })
const radarChart = useEchart({ surface: radarEl, option: radarOption })
const ultraChart = useEchart({ surface: ultraEl, option: ultraOption })
const tempChart = useEchart({ surface: tempEl, option: tempOption })
const tempGauge = useEchart({ surface: tempGaugeEl, option: tempGaugeOption })
const humGauge = useEchart({ surface: humGaugeEl, option: humGaugeOption })
const presGauge = useEchart({ surface: presGaugeEl, option: presGaugeOption })

function scalarSeries(rows: ChartPoint[], fallbackValue: number) {
  const slice = rows.length ? rows.slice(-60) : [{ t: Date.now(), v: fallbackValue }]
  return {
    labels: slice.map((row) => formatTime(row.t)),
    values: slice.map((row) => Number(row.v)),
  }
}

function buildImuOption(): EChartsOption {
  const rows = sensorStore.imuHistory.slice(-60)
  const labels = rows.length ? rows.map((r) => formatTime(r.t)) : [formatTime(Date.now())]
  const pick = (key: 'ax' | 'ay' | 'az' | 'gx' | 'gy' | 'gz', fallback: number) =>
    rows.length ? rows.map((r) => Number(r[key])) : [fallback]
  const c = sensorStore.current
  const seriesInputs = [
    { name: '加速度 X', color: '#2563eb', values: pick('ax', c.ax) },
    { name: '加速度 Y', color: '#16a34a', values: pick('ay', c.ay) },
    { name: '加速度 Z', color: '#f59e0b', values: pick('az', c.az) },
    { name: '陀螺仪 X', color: '#7c3aed', values: pick('gx', c.gx) },
    { name: '陀螺仪 Y', color: '#0891b2', values: pick('gy', c.gy) },
    { name: '陀螺仪 Z', color: '#e11d48', values: pick('gz', c.gz) },
  ]
  const base = buildSensorLineOption('IMU 加速度与陀螺仪（实线：m/s²，虚线：rad/s）', labels, seriesInputs)
  const series = (base.series as any[]).map((s, index) => ({
    ...s,
    showSymbol: false,
    lineStyle: { width: 1.8, type: index >= 3 ? 'dashed' : 'solid' },
    markLine: index === 0
      ? {
          symbol: 'none',
          silent: true,
          lineStyle: { color: '#ef4444', type: 'dashed', width: 1.5 },
          label: { formatter: `参考阈值 ${sensorStore.thresholds.imuMaxG}` },
          data: [{ yAxis: sensorStore.thresholds.imuMaxG }],
        }
      : undefined,
  }))
  return { ...base, legend: { top: 2, type: 'scroll', textStyle: { fontSize: 10 } }, series }
}

/** 统一刷新全部传感器曲线、阈值线与环境仪表盘。 */
function refreshCharts() {
  imuChart.setOption(buildImuOption())

  const radar = scalarSeries(sensorStore.radarHistory, sensorStore.current.radar)
  radarChart.setOption(buildSensorLineOption(
    '毫米波雷达测距 (m)',
    radar.labels,
    [{ name: '毫米波距离', values: radar.values, color: '#0284c7' }],
    { value: sensorStore.thresholds.radarMinM, direction: 'below', label: '安全下限' },
  ))

  const ultra = scalarSeries(sensorStore.ultrasonicHistory, sensorStore.current.ultrasonic)
  ultraChart.setOption(buildSensorLineOption(
    '超声波测距 (m)',
    ultra.labels,
    [{ name: '超声波距离', values: ultra.values, color: '#0d9488' }],
    { value: sensorStore.thresholds.ultrasonicMinM, direction: 'below', label: '安全下限' },
  ))

  const temp = scalarSeries(sensorStore.tempHistory, sensorStore.current.temperature)
  tempChart.setOption(buildSensorLineOption(
    '环境温度历史曲线 (℃)',
    temp.labels,
    [{ name: '温度', values: temp.values, color: '#ea580c' }],
    { value: sensorStore.thresholds.tempMaxC, direction: 'above', label: '温度上限' },
  ))

  tempGauge.setOption(buildGaugeOption('温度', sensorStore.current.temperature, -10, 80, sensorStore.thresholds.tempMaxC, '℃'))
  humGauge.setOption(buildGaugeOption('湿度', sensorStore.current.humidity, 0, 100, 85, '%RH'))
  presGauge.setOption(buildGaugeOption('气压', sensorStore.current.pressure, 980, 1040, 1035, 'hPa'))
}

function onThresholdChange(key: ThresholdKey, value: number | number[]) {
  if (typeof value === 'number') sensorStore.setThreshold(key, value)
}

let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  sensorStore.start()
  refreshCharts()
  timer = setInterval(refreshCharts, APP_CONFIG.refreshIntervalMs)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<style scoped lang="scss">
.sensor-charts-panel {
  min-width: 0;
}

.threshold-controls {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;

  @media (max-width: 767px) {
    grid-template-columns: 1fr;
    gap: 6px;
  }
}

.threshold-label {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: #475569;

  b {
    color: #dc2626;
  }
}

.sensor-live-bar {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
  color: #334155;
}

.imu-values {
  overflow-wrap: anywhere;
  line-height: 1.5;
}

.scalar-values,
.anomaly-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;

  span {
    font-weight: 600;
  }
}

.anomaly-count {
  color: #b45309;
  font-weight: 400 !important;
}

.anomaly-info {
  color: #b91c1c;
  font-weight: 400 !important;
}

.sensor-chart-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;

  @media (max-width: 767px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

.chart-card,
.gauge-card {
  min-width: 0;

  :deep(.el-card__body) {
    padding: 8px;
  }
}

.chart-box {
  width: 100%;
  height: 270px;
}

.gauge-title {
  font-size: 13px;
  font-weight: 600;
  color: #334155;
  padding: 4px 6px 0;
}

.gauge-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px;
}

.gauge-box {
  width: 100%;
  height: 228px;
  min-width: 0;
}

.temp-line-card {
  :deep(.el-card__body) {
    padding: 8px;
  }
}

.temp-line-box {
  width: 100%;
  height: 230px;
}
</style>
