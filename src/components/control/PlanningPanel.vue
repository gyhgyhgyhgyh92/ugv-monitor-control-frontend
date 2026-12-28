<!-- A* 网格避障路径规划面板：设置起终点与途经点、增删/拖拽调整后调用 /api/planning/route 并重绘路线。 -->
<template>
  <el-card shadow="never" class="planning-panel">
    <template #header>
      <div class="card-header">
        <span>AI 路径规划与途经点调整</span>
        <el-tag size="small" type="info">A* 网格避障规划</el-tag>
      </div>
    </template>

    <div class="plan-toolbar">
      <el-radio-group v-model="pickModeType" size="small">
        <el-radio-button value="start">设置起点</el-radio-button>
        <el-radio-button value="end">设置终点</el-radio-button>
        <el-radio-button value="waypoint">添加途经点</el-radio-button>
      </el-radio-group>
      <el-button size="small" data-testid="use-current-origin" @click="useCurrentOrigin">以当前车位置为起点</el-button>
      <el-button size="small" data-testid="add-waypoint-btn" @click="addNearbyWaypoint">在终点附近添加途经点</el-button>
      <el-button size="small" type="primary" data-testid="plan-demo-btn" @click="runDemoPlan">示例起终点自动规划</el-button>
      <el-button size="small" type="success" data-testid="plan-route-btn" :disabled="!origin || !dest" :loading="planning" @click="runPlan">路径规划</el-button>
    </div>
    <div class="pick-hint">当前点击模式：{{ pickModeLabel }}（直接在地图上点击选点，拖拽途经点标记可自动重新规划）</div>

    <div class="plan-points-info">
      <div data-testid="plan-origin-text">起点：{{ origin ? `${origin.lng.toFixed(6)}, ${origin.lat.toFixed(6)}` : '未设置' }}</div>
      <div data-testid="plan-dest-text">终点：{{ dest ? `${dest.lng.toFixed(6)}, ${dest.lat.toFixed(6)}` : '未设置' }}</div>
    </div>

    <div class="waypoint-block">
      <div class="wp-title">途经点列表（{{ waypoints.length }} 个）</div>
      <ul class="wp-list" data-testid="waypoint-list">
        <li v-for="(wp, idx) in waypoints" :key="idx" class="wp-item">
          <span class="wp-coord">#{{ idx + 1 }}：{{ wp.lng.toFixed(6) }}, {{ wp.lat.toFixed(6) }}</span>
          <el-button link size="small" :disabled="idx === 0" @click="moveWp(idx, -1)">上移</el-button>
          <el-button link size="small" type="danger" class="wp-del-btn" @click="removeWp(idx)">删除</el-button>
        </li>
      </ul>
    </div>

    <VehicleGeoMap
      ref="mapRef"
      :markers="planMarkers"
      :polylines="planPolylines"
      :polygons="avoidPolygons"
      height="380px"
      :pick-mode="true"
      @map-click="onMapClick"
      @marker-drag="onMarkerDrag"
    />

    <div v-if="hasPlan" class="plan-summary" data-testid="plan-summary">
      规划成功：路径里程 {{ distanceMeters }} m，预计时间 {{ estimatedSeconds }} s，路径点 {{ plannedPoints.length }} 个
    </div>
  </el-card>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import VehicleGeoMap from '@/components/map/VehicleGeoMap.vue'
import { planRoute } from '@/api/planning'
import { useRobotStore } from '@/pinia/robot'
import type { GeoMapMarker, GeoMapPolygon, GeoMapPolyline } from '@/types/map'

interface GeoPt { lat: number; lng: number }

const ORIGIN_GEO = { lat: 31.2304, lng: 121.4737 }

const robotStore = useRobotStore()
const mapRef = ref<InstanceType<typeof VehicleGeoMap> | null>(null)
const origin = ref<GeoPt | null>(null)
const dest = ref<GeoPt | null>(null)
const waypoints = ref<GeoPt[]>([])
const pickModeType = ref<'start' | 'end' | 'waypoint'>('start')
const plannedPoints = ref<GeoPt[]>([])
const distanceMeters = ref(0)
const estimatedSeconds = ref(0)
const hasPlan = ref(false)
const planning = ref(false)

const pickModeLabel = computed(() => ({ start: '设置起点', end: '设置终点', waypoint: '添加途经点' }[pickModeType.value]))

/** 将局部米坐标圆障碍区转换为地图多边形，用于直观展示避障区域。 */
function circlePolygon(id: string, mx: number, my: number, r: number): GeoMapPolygon {
  const mPerDegLat = 111320
  const mPerDegLng = 111320 * Math.cos((ORIGIN_GEO.lat * Math.PI) / 180)
  const pts: GeoPt[] = []
  for (let i = 0; i < 32; i++) {
    const ang = (i / 32) * Math.PI * 2
    pts.push({
      lng: ORIGIN_GEO.lng + (mx + r * Math.cos(ang)) / mPerDegLng,
      lat: ORIGIN_GEO.lat + (my + r * Math.sin(ang)) / mPerDegLat,
    })
  }
  return { id, points: pts, color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.25 }
}

const avoidPolygons = computed<GeoMapPolygon[]>(() => [
  circlePolygon('zone_1', 4, 3, 3),
  circlePolygon('zone_2', -6, -4, 2.5),
  circlePolygon('zone_3', 12, -8, 3),
])

const planMarkers = computed<GeoMapMarker[]>(() => {
  const list: GeoMapMarker[] = []
  if (origin.value) list.push({ id: 'origin', lng: origin.value.lng, lat: origin.value.lat, kind: 'start', label: '起点', draggable: true })
  waypoints.value.forEach((wp, idx) => {
    list.push({ id: 'wp_' + idx, lng: wp.lng, lat: wp.lat, kind: 'waypoint', label: `途经${idx + 1}`, draggable: true })
  })
  if (dest.value) list.push({ id: 'dest', lng: dest.value.lng, lat: dest.value.lat, kind: 'end', label: '终点', draggable: true })
  return list
})

const planPolylines = computed<GeoMapPolyline[]>(() => {
  const lines: GeoMapPolyline[] = []
  if (plannedPoints.value.length) {
    lines.push({
      id: 'plan-route',
      points: plannedPoints.value.map((p) => ({ lng: p.lng, lat: p.lat })),
      color: '#7c3aed',
      strokeColor: '#7c3aed',
      strokeWeight: 5,
    })
  } else if (origin.value && dest.value) {
    lines.push({
      id: 'plan-guide',
      points: [origin.value, ...waypoints.value, dest.value].map((p) => ({ lng: p.lng, lat: p.lat })),
      color: '#94a3b8',
      strokeWeight: 2,
      lineDash: [6, 6],
    })
  }
  return lines
})

let debounceTimer: ReturnType<typeof setTimeout> | null = null

/** 起终点或途经点变更后防抖 300ms 自动重新规划。 */
function schedulePlan() {
  if (debounceTimer) clearTimeout(debounceTimer)
  if (!origin.value || !dest.value) return
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void runPlan()
  }, 300)
}

function onMapClick(pt: { lng: number; lat: number }) {
  const p = { lat: Number(pt.lat), lng: Number(pt.lng) }
  if (pickModeType.value === 'start') origin.value = p
  else if (pickModeType.value === 'end') dest.value = p
  else waypoints.value = [...waypoints.value, p]
  schedulePlan()
}

/** 地图 marker 拖拽回调：起点/终点/途经点（wp_ 前缀）位置更新并自动重规划。 */
function onMarkerDrag(id: string | number, point: { lng: number; lat: number }) {
  const key = String(id)
  const p = { lat: Number(point.lat), lng: Number(point.lng) }
  if (key === 'origin') origin.value = p
  else if (key === 'dest') dest.value = p
  else if (key.startsWith('wp_')) {
    const idx = Number(key.slice(3))
    if (Number.isInteger(idx) && idx >= 0 && idx < waypoints.value.length) {
      const next = [...waypoints.value]
      next[idx] = p
      waypoints.value = next
    }
  }
  schedulePlan()
}

function useCurrentOrigin() {
  origin.value = { lat: robotStore.gps.latitude, lng: robotStore.gps.longitude }
  schedulePlan()
}

function addNearbyWaypoint() {
  const base = dest.value || origin.value || ORIGIN_GEO
  const step = (waypoints.value.length + 1) * 0.00006
  waypoints.value = [...waypoints.value, { lat: base.lat + step, lng: base.lng - step }]
  schedulePlan()
}

function moveWp(idx: number, dir: number) {
  const to = idx + dir
  if (to < 0 || to >= waypoints.value.length) return
  const next = [...waypoints.value]
  const [item] = next.splice(idx, 1)
  next.splice(to, 0, item)
  waypoints.value = next
  schedulePlan()
}

function removeWp(idx: number) {
  waypoints.value = waypoints.value.filter((_, i) => i !== idx)
  schedulePlan()
}

/** 一键填入跨过园区内置障碍区的示例起终点与途经点并立即规划。 */
function runDemoPlan() {
  origin.value = { lat: 31.2304 - 0.0002, lng: 121.4737 - 0.0003 }
  dest.value = { lat: 31.2304 + 0.0003, lng: 121.4737 + 0.00035 }
  waypoints.value = [{ lat: 31.2304 + 0.00005, lng: 121.4737 + 0.0001 }]
  void runPlan()
}

/** 调用后端 /api/planning/route 规划避障路径并更新折线与摘要。 */
async function runPlan() {
  if (!origin.value || !dest.value) return
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null }
  planning.value = true
  try {
    const res: any = await planRoute({
      origin: origin.value,
      destination: dest.value,
      waypoints: waypoints.value.map((w) => ({ lat: w.lat, lng: w.lng })),
      avoidZones: [],
    })
    if (res?.code === 200 && Array.isArray(res.data?.points)) {
      plannedPoints.value = res.data.points
      distanceMeters.value = res.data.distanceMeters ?? 0
      estimatedSeconds.value = res.data.estimatedSeconds ?? 0
      hasPlan.value = true
    } else {
      ElMessage.error(res?.msg || '路径规划失败')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '路径规划失败，请检查网络或起终点参数')
  } finally {
    planning.value = false
  }
}

onUnmounted(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
})
</script>

<style scoped lang="scss">
.planning-panel {
  margin-top: 16px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}

.plan-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }
}

.pick-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 10px;
}

.plan-points-info {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  font-size: 13px;
  margin-bottom: 8px;
}

.waypoint-block {
  margin-bottom: 10px;
}

.wp-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
}

.wp-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  .wp-item {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--el-border-color);
    border-radius: 4px;
    font-size: 12px;
  }
}

.plan-summary {
  margin-top: 10px;
  padding: 8px 12px;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 6px;
  color: #166534;
  font-size: 13px;
  font-weight: 600;
}
</style>
