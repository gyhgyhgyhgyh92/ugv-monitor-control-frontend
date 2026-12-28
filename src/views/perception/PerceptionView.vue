<template>
  <div class="page-shell perception-view">
    <div class="perception-top-grid">
      <el-card class="settings-card" shadow="never" data-testid="pointcloud-settings-card">
        <template #header><strong>点云渲染参数</strong></template>
        <PointCloudSettings
          :point-size="mapStore.pointSize"
          :max-points="mapStore.pointMaxPoints"
          :opacity="mapStore.pointOpacity"
          @change="onPointSettingsChange"
        />
        <div class="point-count-meta">
          已采样 2D 点云 {{ mapStore.pointCloud2DCount }} 点 · 原始点云 {{ mapStore.rawPointCloudPoints.length }} 点
        </div>
      </el-card>

      <el-card class="scatter-card" shadow="never">
        <PointCloudScatterChart />
      </el-card>

      <el-card class="obstacle-card" shadow="never">
        <template #header><strong>2D 障碍物实时标注</strong></template>
        <div class="obstacle-summary" data-testid="obstacle-list">
          <div class="obstacle-total">识别障碍物 {{ obstacleClusters.length }} 处</div>
          <div v-if="!obstacleClusters.length" class="obstacle-empty">当前范围内暂未达到聚类阈值</div>
          <ul v-else class="obstacle-list-items">
            <li v-for="(item, idx) in obstacleClusters.slice(0, 6)" :key="item.id">
              <span class="obs-index">#{{ idx + 1 }}</span>
              <span>距离 {{ item.distance.toFixed(2) }} m</span>
              <span>中心 ({{ item.cx.toFixed(1) }}, {{ item.cy.toFixed(1) }})</span>
              <el-tag v-if="item.near" type="danger" size="small">过近</el-tag>
            </li>
          </ul>
        </div>
      </el-card>
    </div>

    <el-card class="slam-mini-card" shadow="never">
      <template #header>
        <div class="slam-mini-header">
          <strong>SLAM 原生点云与障碍物标注画布</strong>
          <el-button size="small" data-testid="toggle-slam-mini" @click="showSlamMini = !showSlamMini">
            {{ showSlamMini ? '隐藏 SLAM 点云画布' : '显示 SLAM 点云画布' }}
          </el-button>
        </div>
      </template>
      <div v-if="showSlamMini" class="slam-mini-wrap">
        <MapCanvas />
      </div>
    </el-card>

    <el-card class="video-section-card" shadow="never">
      <template #header>
        <div class="video-section-header">
          <strong>多路摄像头实时监控（{{ isExternalMode ? 'MJPEG / 物理相机' : 'HLS / RTMP' }}）</strong>
          <span v-if="isExternalMode">零 Mock 外部模式：前视接入 Gazebo 物理相机 MJPEG 流；后/左/右未配置物理相机，如实显示离线</span>
          <span v-else>离线测试模式：加载本地 4 路多分辨率 HLS 流；支持 hls.js 播放 HLS，输入 rtmp:// 地址经 ffmpeg 转封装播放</span>
        </div>
      </template>
      <div class="video-grid">
        <div class="cam-window" data-testid="cam-front">
          <HlsVideoPlayer :src="camSources.front" title="前视摄像头" height="200px" empty-hint="前视物理相机未接入" />
        </div>
        <div class="cam-window" data-testid="cam-rear">
          <HlsVideoPlayer :src="camSources.rear" title="后视摄像头" height="200px" :empty-hint="isExternalMode ? '后视物理相机未接入' : ''" />
        </div>
        <div class="cam-window" data-testid="cam-left">
          <HlsVideoPlayer :src="camSources.left" title="左环视摄像头" height="200px" :empty-hint="isExternalMode ? '左视物理相机未接入' : ''" />
        </div>
        <div class="cam-window" data-testid="cam-right">
          <HlsVideoPlayer :src="camSources.right" title="右环视摄像头" height="200px" :empty-hint="isExternalMode ? '右视物理相机未接入' : ''" />
        </div>
      </div>
    </el-card>

    <SensorCharts />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import PointCloudSettings from '@/components/perception/PointCloudSettings.vue'
import PointCloudScatterChart from '@/components/perception/PointCloudScatterChart.vue'
import SensorCharts from '@/components/perception/SensorCharts.vue'
import MapCanvas from '@/components/MapCanvas.vue'
import HlsVideoPlayer from '@/components/video/HlsVideoPlayer.vue'
import { useMapStore } from '@/pinia/map'
import { useRobotStore } from '@/pinia/robot'
import { useSensorStore } from '@/pinia/sensor'
import { clusterObstacles } from '@/utils/track'
import { resolveRosbridgeHost } from '@/utils/rosbridgeAdapter'
import { getHlsInfo } from '@/api/video'
import { APP_CONFIG } from '@/config'

defineOptions({ name: 'PerceptionView' })

const mapStore = useMapStore()
const robotStore = useRobotStore()
const sensorStore = useSensorStore()

const isExternalMode = import.meta.env.VITE_DATA_MODE === 'external'
const rosHost = resolveRosbridgeHost(import.meta.env.VITE_ROSBRIDGE_URL, robotStore.ip || 'localhost')
const showSlamMini = ref(true)
const camSources = ref(isExternalMode
  ? { front: `http://${rosHost}:8080/stream?topic=/camera/image_raw`, rear: '', left: '', right: '' }
  : { ...APP_CONFIG.defaultCameraSources })

const obstacleClusters = computed(() => {
  const robotPos = { x: robotStore.status.x, y: robotStore.status.y }
  const source = mapStore.rawPointCloudPoints
  return clusterObstacles(source, robotPos, { maxRange: 30 })
})

function onPointSettingsChange(settings: { pointSize: number; maxPoints: number; opacity: number }) {
  mapStore.setPointCloudSettings(settings)
}

onMounted(() => {
  sensorStore.start()
  if (isExternalMode) {
    camSources.value = {
      front: `http://${rosHost}:8080/stream?topic=/camera/image_raw`,
      rear: '',
      left: '',
      right: '',
    }
    return
  }
  void getHlsInfo()
    .then((info) => {
      if (info?.sources) {
        camSources.value = {
          front: info.sources.front || APP_CONFIG.defaultCameraSources.front,
          rear: info.sources.rear || APP_CONFIG.defaultCameraSources.rear,
          left: info.sources.left || APP_CONFIG.defaultCameraSources.left,
          right: info.sources.right || APP_CONFIG.defaultCameraSources.right,
        }
      }
    })
    .catch(() => {
      camSources.value = { ...APP_CONFIG.defaultCameraSources }
    })
})
</script>

<style scoped lang="scss">
.perception-view {
  min-width: 0;
}

.perception-top-grid {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(250px, 0.85fr) minmax(0, 1.5fr) minmax(250px, 0.85fr);
  gap: 14px;

  @media (max-width: 1399px) {
    grid-template-columns: minmax(240px, 0.8fr) minmax(0, 1.4fr);
  }

  @media (max-width: 1023px) {
    grid-template-columns: 1fr;
  }
}

.perception-top-grid > * {
  min-width: 0;
}

.point-count-meta {
  margin-top: 12px;
  font-size: 12px;
  color: #64748b;
  line-height: 1.5;
}

.obstacle-summary {
  min-height: 220px;
}

.obstacle-total {
  font-size: 16px;
  font-weight: 800;
  color: #1d4ed8;
  margin-bottom: 10px;
}

.obstacle-empty {
  font-size: 12px;
  color: #94a3b8;
}

.obstacle-list-items {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 7px;

  li {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    font-size: 12px;
    color: #475569;
    padding-bottom: 6px;
    border-bottom: 1px dashed #e2e8f0;
  }

  .obs-index {
    color: #dc2626;
    font-weight: 800;
  }
}

.slam-mini-header,
.video-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.video-section-header span {
  font-size: 12px;
  color: #64748b;
  font-weight: 400;
}

.slam-mini-wrap {
  width: 100%;
  height: 360px;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  border-radius: 6px;

  :deep(.map-canvas-container) {
    flex: 1;
    min-height: 0;
    height: 100%;
    width: 100%;
  }
}

.video-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;

  @media (max-width: 767px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

.cam-window {
  min-width: 0;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  overflow: hidden;
}
</style>
