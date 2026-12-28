<!-- Source: https://github.com/lovelyyoshino/RVIZ-RQT-VISUAL (efbfc927c196bb4886eb463597a12f95ef51b9a5) — frontend/src/components/RViz/DisplaySettings.vue | License: BSD-3-Clause | 说明: 基于上游源码迁移并适配 -->
<template>
  <div class="pointcloud-settings display-settings" :class="{ compact }" data-testid="pointcloud-settings">
    <el-form :label-width="compact ? '74px' : '88px'" size="small" label-position="left">
      <el-form-item label="点大小">
        <el-slider v-model="settings.pointSize" :min="0.1" :max="5" :step="0.1" />
      </el-form-item>

      <el-form-item label="最大点数">
        <div class="max-points-slider">
          <el-slider v-model="settings.maxPoints" :min="500" :max="20000" :step="500" />
          <div class="slider-meta">当前上限 {{ settings.maxPoints }} 点（约密度 {{ densityPercent }}%）</div>
        </div>
      </el-form-item>

      <el-form-item label="透明度">
        <el-slider v-model="settings.opacity" :min="0.1" :max="1" :step="0.05" />
      </el-form-item>
    </el-form>

    <div v-if="!compact" class="preset-divider">预设配置</div>
    <el-button-group size="small" class="preset-buttons">
      <el-button @click="applyPreset('sparse')">稀疏</el-button>
      <el-button @click="applyPreset('standard')">标准</el-button>
      <el-button @click="applyPreset('dense')">高密度</el-button>
    </el-button-group>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'

export interface PointCloudRenderSettings {
  pointSize: number
  maxPoints: number
  opacity: number
}

interface Props {
  pointSize?: number
  maxPoints?: number
  opacity?: number
  compact?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  pointSize: 2,
  maxPoints: 5000,
  opacity: 0.9,
  compact: false,
})

const emit = defineEmits<{
  change: [settings: PointCloudRenderSettings]
  'settings-changed': [settings: PointCloudRenderSettings]
}>()

// 点大小沿用供体 0.1~5 量纲（步长 0.1）；maxPoints 按点数上限 500~20000 控制
const settings = reactive<PointCloudRenderSettings>({
  pointSize: props.pointSize,
  maxPoints: props.maxPoints,
  opacity: props.opacity,
})

const densityPercent = computed(() => Math.round((settings.maxPoints / 20000) * 100))

const presets: Record<string, PointCloudRenderSettings> = {
  sparse: { pointSize: 1.4, maxPoints: 1500, opacity: 0.85 },
  standard: { pointSize: 1.0, maxPoints: 5000, opacity: 0.9 },
  dense: { pointSize: 0.6, maxPoints: 15000, opacity: 0.95 },
}

function applyPreset(name: string) {
  const preset = presets[name]
  if (!preset) return
  settings.pointSize = preset.pointSize
  settings.maxPoints = preset.maxPoints
  settings.opacity = preset.opacity
}

watch(settings, (val) => {
  const payload: PointCloudRenderSettings = {
    pointSize: val.pointSize,
    maxPoints: val.maxPoints,
    opacity: val.opacity,
  }
  emit('change', payload)
  emit('settings-changed', payload)
})

// 外部 props 同步（仅在值真正变化时回写，不触发循环）
watch(() => [props.pointSize, props.maxPoints, props.opacity] as const, ([size, max, opacity]) => {
  if (settings.pointSize !== size) settings.pointSize = size
  if (settings.maxPoints !== max) settings.maxPoints = max
  if (settings.opacity !== opacity) settings.opacity = opacity
})
</script>

<style scoped lang="scss">
.pointcloud-settings {
  padding: 4px 0;

  :deep(.el-form-item) {
    margin-bottom: 10px;
  }

  &.compact {
    :deep(.el-form-item) {
      margin-bottom: 4px;
    }
  }

  .max-points-slider {
    width: 100%;

    .slider-meta {
      font-size: 11px;
      color: #6b7280;
      line-height: 16px;
      margin-top: -4px;
    }
  }

  .preset-divider {
    margin: 8px 0;
    font-size: 12px;
    color: #6b7280;
    text-align: center;
  }

  .preset-buttons {
    display: flex;
    width: 100%;

    .el-button {
      flex: 1;
    }
  }
}
</style>
