<!-- Source: https://github.com/Aplicitywin/DispatchFlow (0e5074e20bec0db42cdc205f936ef506d4fdf2d1) — front/src/components/vehicle/TrajectoryReplayPanel.vue | License: MIT | 说明: 基于上游源码迁移并适配（改为外部 props 驱动的受控回放面板） -->
<template>
  <div class="trajectory-replay-panel" data-testid="trajectory-replay-panel">
    <div class="replay-header">
      <span class="replay-title">轨迹回放</span>
      <el-radio-group v-if="showSourceSwitch" v-model="source" size="small">
        <el-radio-button value="realtime">实时尾迹</el-radio-button>
        <el-radio-button value="history">历史回放</el-radio-button>
      </el-radio-group>
    </div>

    <div class="replay-controls">
      <el-date-picker
        v-model="rangeValue"
        type="datetimerange"
        range-separator="至"
        start-placeholder="开始时间"
        end-placeholder="结束时间"
        size="small"
        style="max-width: 340px"
        @change="onRangeChange"
      />
      <el-button size="small" :disabled="points.length === 0" @click="togglePlay">
        {{ playing ? '暂停' : '播放' }}
      </el-button>
      <el-select v-model="speedModel" size="small" style="width: 88px">
        <el-option v-for="opt in speedOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
      </el-select>
    </div>

    <div class="replay-slider-row">
      <el-slider
        v-model="indexModel"
        :min="0"
        :max="Math.max(0, points.length - 1)"
        :disabled="points.length === 0"
      />
      <span class="progress-text">第 {{ points.length ? clampedIndex + 1 : 0 }} / {{ points.length }} 点</span>
    </div>

    <canvas ref="canvasRef" class="replay-canvas"></canvas>
    <p class="replay-hint">{{ currentPointSummary }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

export interface TrajectoryPoint {
  ts?: number
  x?: number
  y?: number
  lng?: number
  lat?: number
  source?: string
}

interface Props {
  points?: TrajectoryPoint[]
  playing?: boolean
  speed?: number
  currentIndex?: number
  showSourceSwitch?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  points: () => [],
  playing: false,
  speed: 1,
  currentIndex: 0,
  showSourceSwitch: false,
})

const emit = defineEmits<{
  play: []
  pause: []
  'toggle-play': []
  'update:playing': [value: boolean]
  seek: [index: number]
  'update:currentIndex': [index: number]
  'speed-change': [speed: number]
  'update:speed': [speed: number]
  'range-change': [range: [number, number] | null]
}>()

const source = ref<'realtime' | 'history'>('realtime')
const rangeValue = ref<any>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)

const speedOptions = [
  { label: '0.5x', value: 0.5 },
  { label: '1x', value: 1 },
  { label: '2x', value: 2 },
  { label: '4x', value: 4 },
]

const clampedIndex = computed(() => Math.min(Math.max(0, props.currentIndex), Math.max(0, props.points.length - 1)))

const speedModel = computed({
  get: () => props.speed,
  set: (val: number) => {
    emit('update:speed', val)
    emit('speed-change', val)
  },
})

const indexModel = computed({
  get: () => clampedIndex.value,
  set: (val: number | number[]) => {
    const index = Array.isArray(val) ? val[0] ?? 0 : val
    emit('update:currentIndex', index)
    emit('seek', index)
  },
})

const currentPointSummary = computed(() => {
  const p = props.points[clampedIndex.value]
  if (!p) return '暂无轨迹点（支持经纬度 lng/lat 或平面坐标 x/y）'
  const parts: string[] = []
  if (p.lng != null && p.lat != null) parts.push(`经度 ${p.lng.toFixed(6)}，纬度 ${p.lat.toFixed(6)}`)
  else if (p.x != null && p.y != null) parts.push(`x: ${p.x.toFixed(2)}，y: ${p.y.toFixed(2)}`)
  if (p.ts != null) parts.push(`时间 ${new Date(p.ts).toLocaleTimeString()}`)
  return parts.join(' · ') || '当前点无坐标摘要'
})

function togglePlay() {
  const next = !props.playing
  if (next) emit('play')
  else emit('pause')
  emit('update:playing', next)
  emit('toggle-play')
}

function onRangeChange(value: unknown) {
  if (Array.isArray(value) && value.length === 2 && value[0] && value[1]) {
    emit('range-change', [new Date(value[0]).getTime(), new Date(value[1]).getTime()])
  } else {
    emit('range-change', null)
  }
}

interface XY {
  px: number
  py: number
  index: number
  source?: string
}

function pointXY(p: TrajectoryPoint): { x: number; y: number } | null {
  if (p.lng != null && p.lat != null) return { x: p.lng, y: p.lat }
  if (p.x != null && p.y != null) return { x: p.x, y: p.y }
  return null
}

function sourceColor(src?: string): string {
  if (src === 'normal') return '#16a34a'
  if (src === 'alarm') return '#dc2626'
  return '#2563eb'
}

/** 迁移供体 draw()：DPR 高清缩放 + 包围盒留白映射折线，叠加进度游标。 */
function draw() {
  const canvas = canvasRef.value
  if (!canvas) return
  const width = canvas.parentElement?.clientWidth || canvas.clientWidth || 480
  if (!width) return
  const height = 140
  const dpr = window.devicePixelRatio || 1
  canvas.width = width * dpr
  canvas.height = height * dpr
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, width, height)

  const rawPts: Array<{ x: number; y: number; index: number; source?: string }> = []
  props.points.forEach((p, i) => {
    const c = pointXY(p)
    if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) rawPts.push({ ...c, index: i, source: p.source })
  })
  if (!rawPts.length) return

  const xs = rawPts.map((p) => p.x)
  const ys = rawPts.map((p) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const pad = 20
  const scale = Math.min((width - pad * 2) / (maxX - minX || 1), (height - pad * 2) / (maxY - minY || 1))
  const tx = (x: number) => pad + (x - minX) * scale
  const ty = (y: number) => height - pad - (y - minY) * scale
  const pts: XY[] = rawPts.map((p) => ({ px: tx(p.x), py: ty(p.y), index: p.index, source: p.source }))

  // 完整路线浅灰底图
  ctx.strokeStyle = '#d1d5db'
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  pts.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.px, p.py)
    else ctx.lineTo(p.px, p.py)
  })
  ctx.stroke()

  // 已回放部分彩色轨迹
  const replayed = pts.filter((p) => p.index <= clampedIndex.value)
  if (replayed.length > 1) {
    ctx.lineWidth = 2.5
    for (let i = 1; i < replayed.length; i++) {
      ctx.strokeStyle = sourceColor(replayed[i].source)
      ctx.beginPath()
      ctx.moveTo(replayed[i - 1].px, replayed[i - 1].py)
      ctx.lineTo(replayed[i].px, replayed[i].py)
      ctx.stroke()
    }
  }

  // 当前回放游标圆点
  const cursor = replayed.length ? replayed[replayed.length - 1] : pts[0]
  ctx.fillStyle = '#dc2626'
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(cursor.px, cursor.py, 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

watch(() => [props.points, props.currentIndex], () => draw(), { deep: true })

onMounted(() => {
  draw()
  window.addEventListener('resize', draw)
})

onUnmounted(() => {
  window.removeEventListener('resize', draw)
})

defineExpose({ draw })
</script>

<style scoped lang="scss">
.trajectory-replay-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding: 10px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #ffffff;
  color: #1f2937;

  .replay-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;

    .replay-title {
      font-size: 13px;
      font-weight: 600;
    }
  }

  .replay-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .replay-slider-row {
    display: flex;
    align-items: center;
    gap: 12px;

    .el-slider {
      flex: 1;
    }

    .progress-text {
      flex-shrink: 0;
      font-size: 12px;
      color: #4b5563;
      white-space: nowrap;
    }
  }

  .replay-canvas {
    display: block;
    width: 100%;
    height: 140px;
    border-radius: 6px;
    border: 1px solid #e5e7eb;
  }

  .replay-hint {
    margin: 0;
    font-size: 12px;
    color: #6b7280;
  }
}
</style>
