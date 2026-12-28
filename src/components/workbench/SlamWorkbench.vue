<template>
  <section class="slam-workbench">
    <div class="wb-intro">
      SLAM 工作台（主体原生组件组装）：含地图画笔修补、禁行区编辑、航点巡检、ROS 话题浏览器与 YOLO 智能跟随
    </div>
    <AppHeader />
    <div class="wb-body">
      <div class="wb-left"><LeftToolbar /></div>
      <div class="wb-center">
        <MapCanvas v-if="mapStore.activeTool !== 'taskchain'" />
        <TaskChain v-else />
      </div>
      <div v-if="mapStore.activeTool !== 'taskchain'" class="wb-right"><RightPanel /></div>
    </div>
    <BottomBar />
    <DataPanel />
    <FollowCameraPopup />
  </section>
</template>

<script setup lang="ts">
import { useMapStore } from '@/pinia/map'
import AppHeader from '@/components/Header.vue'
import LeftToolbar from '@/components/LeftToolbar.vue'
import MapCanvas from '@/components/MapCanvas.vue'
import RightPanel from '@/components/RightPanel.vue'
import BottomBar from '@/components/BottomBar.vue'
import DataPanel from '@/components/DataPanel.vue'
import TaskChain from '@/components/TaskChain.vue'
import FollowCameraPopup from '@/components/FollowCameraPopup.vue'

defineOptions({ name: 'SlamWorkbench' })

const mapStore = useMapStore()
</script>

<style scoped lang="scss">
.slam-workbench {
  width: 100%;
  max-width: 100%;
  height: 640px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: var(--bg-panel);
}

.wb-intro {
  flex-shrink: 0;
  padding: 8px 12px;
  font-size: 12px;
  color: #475569;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  line-height: 1.5;
}

.wb-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  position: relative;
}

.wb-left {
  flex-shrink: 0;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;

  :deep(.left-toolbar) {
    height: 100%;
  }
}

.wb-center {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;

  :deep(.map-canvas-container) {
    flex: 1;
    min-height: 0;
    height: 100%;
    width: 100%;
  }

  :deep(.task-chain) {
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: auto;
  }
}

.wb-right {
  flex-shrink: 0;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;

  :deep(.right-panel) {
    height: 100%;
  }
}

:deep(.app-header) {
  flex-shrink: 0;
  max-width: 100%;
}

:deep(.data-panel) {
  max-width: calc(100% - 24px);
  left: 264px;
}

@media (max-width: 1199px) {
  :deep(.data-panel) {
    left: 12px;
    width: min(420px, calc(100% - 24px));
  }
}

@media (max-width: 1024px) {
  .wb-left,
  .wb-right {
    display: none;
  }
}

@media (max-width: 767px) {
  .slam-workbench {
    height: 560px;
  }

  :deep(.app-header) {
    height: auto;
    min-height: 52px;
    flex-wrap: wrap;
    gap: 8px;
    padding: 6px 10px;
    overflow: hidden;
  }
}
</style>
