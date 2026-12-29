<template>
  <footer class="bottom-bar">
    <div class="bar-left">
      <span class="bar-item"><span class="label">FPS</span><span class="value">{{ fps }}</span></span>
      <span class="bar-item"><span class="label">ROS</span><span class="value" :class="{ online: robotStore.status.connected }">{{ robotStore.status.connected ? 'Connected' : 'Disconnected' }}</span></span>
      <span class="bar-item"><span class="label">WebSocket</span><span class="value ws-value" :title="wsLabel" :class="{ online: robotStore.status.connected }">{{ wsLabel }}</span></span>
    </div>
    <div class="bar-right">
      <span class="bar-item"><span class="label">CPU</span><span class="value">{{ cpu }}%</span></span>
      <span class="bar-item"><span class="label">Mem</span><span class="value">{{ memory }}%</span></span>
      <span class="bar-item"><span class="label">{{ currentTime }}</span></span>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRobotStore } from '@/pinia/robot'
import { sanitizeWsUrl } from '@/utils/rosUrl'

const robotStore = useRobotStore()
const fps = ref(0)
const cpu = computed(() => (robotStore.load.cpu || 0).toFixed(0))
const memory = computed(() => (robotStore.load.mem || 0).toFixed(0))
const wsLabel = computed(() => (robotStore.status.connected ? sanitizeWsUrl(robotStore.getWsUrl()) : 'N/A'))
const currentTime = ref('')

let timeInterval: ReturnType<typeof setInterval>
let rafId = 0
let frameCount = 0
let windowStart = performance.now()

function updateTime() {
  currentTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
}

function measureFps(now: number) {
  frameCount += 1
  if (now - windowStart >= 1000) {
    fps.value = Math.round((frameCount * 1000) / (now - windowStart))
    frameCount = 0
    windowStart = now
  }
  rafId = requestAnimationFrame(measureFps)
}

onMounted(() => {
  updateTime()
  timeInterval = setInterval(updateTime, 1000)
  rafId = requestAnimationFrame(measureFps)
})

onUnmounted(() => {
  clearInterval(timeInterval)
  if (rafId) cancelAnimationFrame(rafId)
})
</script>

<style lang="scss" scoped>
.bottom-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: $bottom-height;
  padding: 0 16px;
  background: var(--bg-panel);
  border-top: 1px solid $border-color;
  font-size: 12px;
  flex-shrink: 0;
}
.bar-left, .bar-right { display: flex; align-items: center; gap: 16px; }
.bar-item { display: flex; align-items: center; gap: 6px; }
.label { color: $text-muted; }
.value { color: $text-secondary; font-family: monospace; &.online { color: $accent-green; } }
.ws-value { max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block; vertical-align: bottom; }
</style>
