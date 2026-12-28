<!-- 点云 ECharts 散点视图：按 mapStore 点数上限抽样绘制激光点云，并用红色菱形标注障碍物聚类中心。 -->
<template>
  <div class="pointcloud-scatter-card">
    <div class="scatter-header">
      <strong>点云 ECharts 散点可视化（当前 {{ count }} 点）</strong>
      <span>密度上限 {{ mapStore.pointMaxPoints }} · 红色菱形为障碍物聚类中心</span>
    </div>
    <div ref="chartEl" class="scatter-chart" data-testid="pointcloud-scatter"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onUnmounted } from 'vue'
import type { EChartsOption } from 'echarts'
import { useEchart } from '@/composables/useEchart'
import { useMapStore } from '@/pinia/map'
import { useRobotStore } from '@/pinia/robot'
import { samplePoints, generateRingLidarPoints } from '@/utils/pointCloudSim'
import { clusterObstacles } from '@/utils/track'

defineOptions({ name: 'PointCloudScatterChart' })

const mapStore = useMapStore()
const robotStore = useRobotStore()
const chartEl = ref<HTMLElement | null>(null)
const option = shallowRef<EChartsOption>({})
const refreshTick = ref(0)
const pointCount = ref(0)

const count = computed(() => pointCount.value)

const { setOption } = useEchart({ surface: chartEl, option })

/** 生成抽样点云、障碍物聚类叠加层并节流刷新 ECharts。 */
function buildScatterOption(): EChartsOption {
  const maxPoints = Math.max(100, mapStore.pointMaxPoints)
  const hasRealCloud = mapStore.rawPointCloudPoints.length >= 20
  const rawPoints = hasRealCloud
    ? mapStore.rawPointCloudPoints.map((p) => ({ x: p.x, y: p.y, z: p.z }))
    : generateRingLidarPoints(maxPoints, 2.6).points.map((p) => ({ x: p.x, y: p.y, z: 0 }))
  const sampled = samplePoints(rawPoints, maxPoints)
  pointCount.value = sampled.length

  const robotPos = hasRealCloud ? { x: robotStore.status.x, y: robotStore.status.y } : { x: 0, y: 0 }
  const clusters = clusterObstacles(sampled, robotPos, { cellSize: 0.8, minPoints: 5, maxRange: 35, nearDist: 1.5 })
    .slice(0, 8)
    .map((c) => [Number(c.cx.toFixed(2)), Number(c.cy.toFixed(2))])

  return {
    animation: false,
    tooltip: {
      trigger: 'item',
      formatter: (params: any) => Array.isArray(params?.value)
        ? `${params.seriesName}<br/>X: ${params.value[0]} m，Y: ${params.value[1]} m`
        : String(params?.name || ''),
    },
    legend: { top: 0, right: 8, data: ['激光点云', '障碍物中心'] },
    grid: { left: 48, right: 22, top: 38, bottom: 42 },
    xAxis: { type: 'value', name: 'X (m)', scale: true, splitLine: { lineStyle: { color: '#e2e8f0' } } },
    yAxis: { type: 'value', name: 'Y (m)', scale: true, splitLine: { lineStyle: { color: '#e2e8f0' } } },
    series: [
      {
        name: '激光点云',
        type: 'scatter',
        data: sampled.map((p) => [Number(p.x.toFixed(2)), Number(p.y.toFixed(2))]),
        large: sampled.length > 500,
        symbolSize: Math.max(2, Math.min(12, mapStore.pointSize * 2.2)),
        itemStyle: { color: '#2563eb', opacity: mapStore.pointOpacity },
      },
      {
        name: '障碍物中心',
        type: 'scatter',
        data: clusters,
        symbol: 'diamond',
        symbolSize: 16,
        z: 5,
        itemStyle: { color: '#ef4444', borderColor: '#fff', borderWidth: 2 },
      },
    ],
  }
}

function refreshChart() {
  refreshTick.value += 1
  setOption(buildScatterOption())
}

let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  refreshChart()
  timer = setInterval(refreshChart, 300)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<style scoped lang="scss">
.pointcloud-scatter-card {
  width: 100%;
  min-width: 0;
}

.scatter-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;

  strong {
    font-size: 14px;
    color: #1e293b;
  }

  span {
    font-size: 11px;
    color: #64748b;
  }
}

.scatter-chart {
  width: 100%;
  height: 280px;
}
</style>
