<!-- Source: https://github.com/video-dev/hls.js (7d51214f06e4b129cd0a4be8d063d8ab5ce5c722) — demo/main.js | License: Apache-2.0 | 说明: 基于上游源码迁移并适配 -->
<template>
  <div class="hls-video-player" data-testid="hls-video-player" :data-playing="(!isPaused).toString()">
    <div ref="containerRef" class="video-stage">
      <video
        v-show="protocol !== 'MJPEG'"
        ref="videoRef"
        class="video-element"
        data-role="camera-video"
        :style="{ height }"
        muted
        playsinline
        loop
        @play="onVideoPlay"
        @pause="onVideoPause"
        @playing="onVideoPlaying"
      ></video>
      <img
        v-if="protocol === 'MJPEG' && mjpegSrc"
        v-show="!isPaused"
        ref="mjpegImgRef"
        class="mjpeg-element"
        data-role="camera-mjpeg"
        :src="mjpegSrc"
        :style="{ height }"
        alt="MJPEG 实时视频流"
        @load="onMjpegLoad"
        @error="onMjpegError"
      />
      <canvas
        v-show="protocol === 'MJPEG' && isPaused && hasFrozenFrame"
        ref="freezeCanvasRef"
        class="mjpeg-freeze-canvas"
        data-role="camera-mjpeg-freeze"
        :style="{ height }"
      ></canvas>
      <div v-if="!src && emptyHint" class="camera-offline-hint" data-testid="camera-offline-hint">{{ emptyHint }}</div>
      <div class="video-overlay-label">
        <span class="camera-title">{{ title }}</span>
        <span class="status-dot" :class="{ active: !isPaused && !statusDetail && !!src, error: !!statusDetail }"></span>
        <span class="status-text">{{ statusText }}</span>
        <span v-if="statusDetail" class="status-detail" :title="statusDetail">：{{ statusDetail }}</span>
      </div>
    </div>

    <div class="video-toolbar">
      <div class="toolbar-row">
        <el-select v-model="protocol" size="small" style="width: 92px" class="protocol-select">
          <el-option label="HLS" value="HLS" />
          <el-option label="RTMP" value="RTMP" />
          <el-option label="MJPEG" value="MJPEG" />
        </el-select>
        <el-input v-model="inputUrl" placeholder="输入流地址..." size="small" class="url-input" @keyup.enter="loadFromInput" />
        <el-button size="small" type="primary" @click="loadFromInput">加载</el-button>
      </div>
      <div class="toolbar-row">
        <el-select v-model="qualityValue" size="small" style="width: 118px" placeholder="清晰度" @change="onQualityChange">
          <el-option v-for="opt in qualityOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
        </el-select>
        <el-button size="small" :disabled="!src && !inputUrl" @click="togglePause">{{ isPaused ? '播放' : '暂停' }}</el-button>
        <el-button size="small" @click="toggleFullscreen">{{ isFullscreen ? '退出全屏' : '全屏' }}</el-button>
        <el-button size="small" :disabled="!src && !inputUrl" @click="reload">重试</el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Hls from 'hls.js'
import { ElMessage } from 'element-plus'
import { startRtmpRelay, stopRtmpRelay } from '@/api/video'

type ProtocolType = 'HLS' | 'RTMP' | 'MJPEG'

interface Props {
  src?: string
  title?: string
  autoplay?: boolean
  height?: string
  emptyHint?: string
}

const props = withDefaults(defineProps<Props>(), {
  src: '',
  title: '摄像头',
  autoplay: true,
  height: '220px',
  emptyHint: '',
})

const emit = defineEmits<{
  playing: []
  error: [message: string]
  'quality-change': [label: string]
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)
const protocol = ref<ProtocolType>('HLS')
const inputUrl = ref(props.src)
const isPaused = ref(true)
const isFullscreen = ref(false)
const statusText = ref(props.emptyHint || '空闲')
const statusDetail = ref('')
const qualityValue = ref<number>(-1)
const qualityOptions = ref<Array<{ label: string; value: number }>>([
  { label: '自动', value: -1 },
  { label: '360p', value: 0 },
  { label: '720p', value: 1 },
])
const levelsInfo = ref<Array<{ index: number; label: string; height: number }>>([])

/** MJPEG 实时流状态：暂停时用 canvas 定格最后一帧上屏并断开流连接（跨域 drawImage 上屏无需导出权限）。 */
const mjpegSrc = ref('')
const mjpegBaseUrl = ref('')
const mjpegQuality = ref(85)
const mjpegImgRef = ref<HTMLImageElement | null>(null)
const freezeCanvasRef = ref<HTMLCanvasElement | null>(null)
const hasFrozenFrame = ref(false)

/** 当前 Hls 实例（保留模块内变量引用便于播放控制与状态查询）。 */
let hls: Hls | null = null
let currentRelayId: string | null = null
let currentUrl = ''
let currentPlayUrl = ''
let loadSeq = 0

const DEFAULT_QUALITY_OPTIONS = [
  { label: '自动', value: -1 },
  { label: '360p', value: 0 },
  { label: '720p', value: 1 },
]
const MJPEG_QUALITY_OPTIONS = [
  { label: '高清（JPEG 95）', value: 95 },
  { label: '标准（JPEG 85）', value: 85 },
  { label: '省流（JPEG 60）', value: 60 },
]

function isMjpegUrl(url: string): boolean {
  return /^https?:\/\/[^/]+\/stream\?/i.test(url) && /[?&]topic=/.test(url)
}

function detectProtocol(src: string): ProtocolType {
  if (isMjpegUrl(src)) return 'MJPEG'
  return src.startsWith('rtmp://') ? 'RTMP' : 'HLS'
}

function syncProtocolAndInput(src: string) {
  inputUrl.value = src
  protocol.value = src ? detectProtocol(src) : 'HLS'
}

function updateLevels(instance: Hls) {
  const options: Array<{ label: string; value: number }> = [{ label: '自动', value: -1 }]
  const list = instance.levels.map((level, i) => {
    const label = level.height
      ? `${level.height}p`
      : level.name || (level.bitrate ? `${Math.round(level.bitrate / 1024)}kbps` : `档位 ${i + 1}`)
    options.push({ label, value: i })
    return { index: i, label, height: level.height || 0 }
  })
  qualityOptions.value = options.length > 1 ? options : [...DEFAULT_QUALITY_OPTIONS]
  levelsInfo.value = list
}

function destroyPlayback() {
  if (hls) {
    hls.destroy()
    hls = null
  }
  const video = videoRef.value
  if (video) {
    video.pause()
    video.removeAttribute('src')
  }
  mjpegSrc.value = ''
  mjpegBaseUrl.value = ''
  hasFrozenFrame.value = false
  levelsInfo.value = []
  if (protocol.value !== 'MJPEG') {
    qualityOptions.value = [...DEFAULT_QUALITY_OPTIONS]
    qualityValue.value = -1
  }
}

function cleanupRelay() {
  if (currentRelayId) {
    const id = currentRelayId
    currentRelayId = null
    void stopRtmpRelay(id)
  }
}

function failWith(message: string) {
  statusText.value = '加载失败'
  statusDetail.value = message
  emit('error', message)
}

/** 挂载 HLS 播放（核心迁移自 hls.js demo/main.js：isSupported → new Hls → loadSource/attachMedia → ERROR 恢复）。 */
function attachHls(playUrl: string) {
  const video = videoRef.value
  if (!video) return
  statusText.value = '加载中...'
  statusDetail.value = ''
  currentPlayUrl = playUrl

  if (Hls.isSupported()) {
    const instance = new Hls({ enableWorker: true, lowLatencyMode: false })
    hls = instance
    instance.on(Hls.Events.MANIFEST_PARSED, () => {
      updateLevels(instance)
      statusText.value = currentRelayId ? 'RTMP 转流中' : 'HLS 播放中'
      if (props.autoplay) video.play().catch(() => {})
    })
    instance.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      const level = instance.levels[data.level]
      if (level && qualityValue.value !== -1) {
        qualityValue.value = data.level
      }
    })
    instance.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return
      switch (data.type) {
        case Hls.ErrorTypes.NETWORK_ERROR:
          // 网络错误自动恢复：重启加载
          statusText.value = '网络重连中...'
          instance.startLoad()
          break
        case Hls.ErrorTypes.MEDIA_ERROR:
          // 媒体解码错误恢复
          statusText.value = '媒体恢复中...'
          instance.recoverMediaError()
          break
        default:
          failWith(`视频流播放失败：${data.details}`)
          instance.destroy()
          if (hls === instance) hls = null
          break
      }
    })
    instance.loadSource(playUrl)
    instance.attachMedia(video)
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    // Safari 原生 HLS 回退
    video.src = playUrl
    if (props.autoplay) video.play().catch(() => {})
  } else {
    failWith('当前浏览器不支持 HLS 播放')
  }
}

function buildMjpegUrl(base: string, quality: number): string {
  // 不用 URL.searchParams 重写，避免把 topic=/camera/image_raw 的斜杠编码成 %2F 导致 web_video_server 匹配失败
  const qIndex = base.indexOf('?')
  const pathPart = qIndex >= 0 ? base.slice(0, qIndex) : base
  const queryPart = qIndex >= 0 ? base.slice(qIndex + 1) : ''
  const kept = queryPart.split('&').filter((kv) => kv && !kv.startsWith('quality='))
  kept.push(`quality=${quality}`)
  return `${pathPart}?${kept.join('&')}`
}

function startMjpegStream(baseUrl: string) {
  if (!baseUrl) {
    mjpegSrc.value = ''
    statusText.value = props.emptyHint || '空闲'
    isPaused.value = true
    return
  }
  mjpegBaseUrl.value = baseUrl
  mjpegQuality.value = 85
  qualityValue.value = 85
  qualityOptions.value = [...MJPEG_QUALITY_OPTIONS]
  hasFrozenFrame.value = false
  isPaused.value = false
  statusText.value = 'MJPEG 连接中...'
  statusDetail.value = ''
  mjpegSrc.value = buildMjpegUrl(baseUrl, mjpegQuality.value)
}

function onMjpegLoad() {
  if (protocol.value !== 'MJPEG' || isPaused.value) return
  statusText.value = 'MJPEG 实时流'
  statusDetail.value = ''
  emit('playing')
}

function onMjpegError() {
  if (protocol.value !== 'MJPEG' || isPaused.value) return
  statusText.value = '连接失败'
  statusDetail.value = 'MJPEG 视频流不可达，请检查 web_video_server 与相机话题'
}

function pauseMjpeg() {
  const img = mjpegImgRef.value
  const canvas = freezeCanvasRef.value
  hasFrozenFrame.value = false
  if (img && canvas && img.complete && img.naturalWidth > 0) {
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      hasFrozenFrame.value = true
    }
  }
  mjpegSrc.value = ''
  isPaused.value = true
  statusText.value = '已暂停'
}

function playMjpeg() {
  if (!mjpegBaseUrl.value && !currentUrl) return
  const base = mjpegBaseUrl.value || currentUrl
  mjpegBaseUrl.value = base
  hasFrozenFrame.value = false
  isPaused.value = false
  statusText.value = 'MJPEG 连接中...'
  statusDetail.value = ''
  mjpegSrc.value = buildMjpegUrl(base, mjpegQuality.value)
}

/** 加载流地址（支持 HLS m3u8、MJPEG HTTP 流与 RTMP 转流中继；切换时自动清理旧实例与旧 relay）。 */
async function loadSource(url: string, proto?: ProtocolType) {
  const seq = ++loadSeq
  const actualProto = proto || (url ? detectProtocol(url) : 'HLS')
  const video = videoRef.value
  cleanupRelay()
  protocol.value = actualProto
  destroyPlayback()
  if (video) video.removeAttribute('src')
  isPaused.value = true
  statusDetail.value = ''
  currentUrl = url
  currentPlayUrl = url

  if (!url) {
    statusText.value = props.emptyHint || '空闲'
    return
  }

  if (actualProto === 'MJPEG') {
    startMjpegStream(url)
    return
  }

  qualityOptions.value = [...DEFAULT_QUALITY_OPTIONS]
  qualityValue.value = -1

  let playUrl = url
  if (actualProto === 'RTMP' || url.startsWith('rtmp://')) {
    statusText.value = 'RTMP 转流中...'
    try {
      const info = await startRtmpRelay(url)
      if (seq !== loadSeq) {
        void stopRtmpRelay(info.relayId)
        return
      }
      currentRelayId = info.relayId
      playUrl = info.hlsUrl
    } catch (error: any) {
      if (seq !== loadSeq) return
      failWith(error?.message || 'RTMP 拉流转流失败')
      return
    }
  }

  attachHls(playUrl)
}

function loadFromInput() {
  const url = inputUrl.value.trim()
  if (!url) {
    ElMessage.warning('请输入流地址')
    return
  }
  void loadSource(url, detectProtocol(url))
}

function onVideoPlay() {
  isPaused.value = false
}

function onVideoPlaying() {
  isPaused.value = false
  statusDetail.value = ''
  statusText.value = currentRelayId ? 'RTMP 转流中' : 'HLS 播放中'
  emit('playing')
}

function onVideoPause() {
  if (protocol.value === 'MJPEG') return
  isPaused.value = true
  if (statusText.value === 'HLS 播放中' || statusText.value === 'RTMP 转流中') {
    statusText.value = '已暂停'
  }
}

function play() {
  if (protocol.value === 'MJPEG') {
    playMjpeg()
    return
  }
  const video = videoRef.value
  if (!video) return
  video.play().catch(() => {})
}

function pause() {
  if (protocol.value === 'MJPEG') {
    pauseMjpeg()
    return
  }
  const video = videoRef.value
  if (!video) return
  video.pause()
  isPaused.value = true
  if (currentUrl) statusText.value = '已暂停'
}

function togglePause() {
  if (protocol.value === 'MJPEG') {
    if (isPaused.value) playMjpeg()
    else pauseMjpeg()
    return
  }
  const video = videoRef.value
  if (!video) return
  if (video.paused) play()
  else pause()
}

function reload() {
  const url = currentUrl || inputUrl.value.trim()
  if (!url) {
    loadFromInput()
    return
  }
  void loadSource(url, protocol.value)
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    void document.exitFullscreen()
  } else {
    containerRef.value?.requestFullscreen?.().catch(() => {
      ElMessage.warning('当前环境不支持全屏')
    })
  }
}

function onFullscreenChange() {
  isFullscreen.value = document.fullscreenElement === containerRef.value
}

function onQualityChange(value: number) {
  setQuality(value)
}

/** 设置清晰度：HLS 切码率档位；MJPEG 切 JPEG 质量参数（不伪标虚假分辨率）。 */
function setQuality(indexOrLabel: number | string): void {
  if (protocol.value === 'MJPEG') {
    let q = -1
    if (typeof indexOrLabel === 'number') {
      q = indexOrLabel
    } else {
      const found = MJPEG_QUALITY_OPTIONS.find((o) => o.label === indexOrLabel)
      if (found) q = found.value
    }
    if (MJPEG_QUALITY_OPTIONS.some((o) => o.value === q)) {
      mjpegQuality.value = q
      qualityValue.value = q
      const opt = MJPEG_QUALITY_OPTIONS.find((o) => o.value === q)!
      emit('quality-change', opt.label)
      if (!isPaused.value && mjpegBaseUrl.value) {
        mjpegSrc.value = buildMjpegUrl(mjpegBaseUrl.value, q)
      }
    }
    return
  }
  if (!hls) return
  if (indexOrLabel === -1 || indexOrLabel === '自动') {
    hls.currentLevel = -1
    qualityValue.value = -1
    emit('quality-change', '自动')
    return
  }
  let index = -1
  if (typeof indexOrLabel === 'number') {
    index = indexOrLabel
  } else {
    const heightMatch = indexOrLabel.match(/(\d+)\s*p/i)
    const targetHeight = heightMatch ? Number(heightMatch[1]) : null
    const found = levelsInfo.value.find(
      (item) => item.label === indexOrLabel || (targetHeight != null && item.height === targetHeight),
    )
    if (found) index = found.index
  }
  if (index >= 0 && index < hls.levels.length) {
    hls.currentLevel = index
    hls.nextLevel = index
    qualityValue.value = index
    emit('quality-change', levelsInfo.value[index]?.label ?? `${index}`)
  }
}

function getCurrentTime(): number {
  return videoRef.value?.currentTime ?? 0
}

function setCurrentTime(t: number): void {
  if (videoRef.value && Number.isFinite(t)) videoRef.value.currentTime = t
}

function getLevels(): Array<{ index: number; label: string; height: number }> {
  if (hls?.levels?.length) {
    return hls.levels.map((level, i) => ({
      index: i,
      label: level.height ? `${level.height}p` : level.name || `档位 ${i + 1}`,
      height: level.height || 0,
    }))
  }
  return levelsInfo.value.map((item) => ({ ...item }))
}

watch(() => props.src, (next) => {
  syncProtocolAndInput(next)
  void loadSource(next, next ? detectProtocol(next) : 'HLS')
})

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
  if (props.src) {
    syncProtocolAndInput(props.src)
    void loadSource(props.src, detectProtocol(props.src))
  }
})

onBeforeUnmount(() => {
  loadSeq += 1
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  cleanupRelay()
  mjpegSrc.value = ''
  destroyPlayback()
})

defineExpose({
  setQuality,
  play,
  pause,
  reload,
  getCurrentTime,
  setCurrentTime,
  getLevels,
})
</script>

<style scoped lang="scss">
.hls-video-player {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  background: #0f172a;
  border-radius: 8px;
  overflow: hidden;

  .video-stage {
    position: relative;
    width: 100%;
    background: #0b1220;
    display: flex;
    align-items: center;
    justify-content: center;

    &:fullscreen {
      width: 100vw;
      height: 100vh;

      .video-element,
      .mjpeg-element,
      .mjpeg-freeze-canvas {
        height: 100vh !important;
        max-height: 100vh;
      }
    }
  }

  .video-element,
  .mjpeg-element,
  .mjpeg-freeze-canvas {
    display: block;
    width: 100%;
    background: #0b1220;
    object-fit: contain;
  }

  .camera-offline-hint {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #94a3b8;
    font-size: 13px;
    letter-spacing: 0.5px;
    pointer-events: none;
  }

  .video-overlay-label {
    position: absolute;
    top: 8px;
    left: 8px;
    max-width: calc(100% - 16px);
    display: flex;
    align-items: center;
    padding: 3px 8px;
    font-size: 12px;
    color: #f8fafc;
    background: rgba(15, 23, 42, 0.72);
    border-radius: 4px;
    pointer-events: none;
    overflow: hidden;
    white-space: nowrap;

    .camera-title {
      font-weight: 600;
      margin-right: 8px;
    }

    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #9ca3af;
      margin-right: 5px;
      flex-shrink: 0;

      &.active {
        background: #22c55e;
      }

      &.error {
        background: #ef4444;
      }
    }

    .status-detail {
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .video-toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 6px 8px 8px;
    background: #1e293b;

    .toolbar-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }

    .url-input {
      width: 200px;
      max-width: 100%;
    }
  }
}
</style>
