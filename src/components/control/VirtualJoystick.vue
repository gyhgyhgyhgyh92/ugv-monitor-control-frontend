<!--
Source: https://github.com/introlab/opentera-webrtc-teleop-frontend (eef8bcd0133e080b4ce7ce0bd1dd386f0b1ed2ba) — teleop-vue/src/components/Joystick/Joystick.vue | License: Apache-2.0 | 说明: 基于上游源码迁移并适配
已修复供体 4 个审计 bug：
1. 摇杆超出圆盘半径未限幅：现按 dist > maxRadius 等比缩放至圆周；
2. getCenterY() 误用 canvas.width / 2：已改为 canvas.height / 2；
3. 污染 CanvasRenderingContext2D.prototype.roundRect：已彻底移除原型补丁，改为文件内局部辅助函数；
4. 多指触摸跟错手指：记录 activeTouchId 并用 touch.identifier 精确匹配，touch 事件 { passive: false } 绑定防滚动并在卸载时完整移除。
-->
<template>
  <div class="virtual-joystick" data-testid="virtual-joystick" :data-disabled="disabled">
    <canvas
      ref="canvasRef"
      class="joystick-canvas"
      :class="{ disabled }"
      :style="{ width: `${size}px`, height: `${size}px` }"
      @mousedown="onMouseDown"
    ></canvas>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

interface Props {
  size?: number
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  size: 200,
  disabled: false,
})

const emit = defineEmits<{
  change: [pos: { x: number; y: number; angle?: number }]
  start: []
  stop: []
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
let isDragging = false
let activeTouchId: number | null = null
let knobX = 0
let knobY = 0

function getCenterX(): number {
  return (canvasRef.value?.width ?? 0) / 2
}

/** 修复供体 bug 2：纵中心必须取 canvas.height / 2 */
function getCenterY(): number {
  return (canvasRef.value?.height ?? 0) / 2
}

function getCanvasRadius(): number {
  const canvas = canvasRef.value
  return canvas ? Math.min(canvas.width, canvas.height) / 2 : 0
}

function getJoystickRadius(): number {
  return getCanvasRadius() / 4
}

function getMaxRadius(): number {
  return Math.max(1, getCanvasRadius() - getJoystickRadius())
}

/** 局部圆角矩形路径（替代供体全局 prototype.roundRect 补丁）。 */
function traceRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function setupCanvasSize() {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(props.size * dpr)
  canvas.height = Math.round(props.size * dpr)
  if (!isDragging) {
    knobX = getCenterX()
    knobY = getCenterY()
  }
}

function drawBackground(ctx: CanvasRenderingContext2D) {
  const centerX = getCenterX()
  const centerY = getCenterY()
  const radius = getCanvasRadius()
  const pointOffset = radius / 8
  const halfPointOffset = pointOffset / 2

  ctx.fillStyle = '#87CEEB'
  traceRoundRect(ctx, centerX - radius, centerY - radius, radius * 2, radius * 2, radius / 4)
  ctx.fill()

  ctx.strokeStyle = '#4682B4'
  ctx.lineWidth = Math.max(2, radius * 0.02)
  ctx.beginPath()
  ctx.arc(centerX, centerY, radius * 0.75, 0, Math.PI * 2)
  ctx.stroke()

  // 中心十字
  ctx.beginPath()
  ctx.moveTo(centerX, centerY - pointOffset)
  ctx.lineTo(centerX, centerY + pointOffset)
  ctx.moveTo(centerX - pointOffset, centerY)
  ctx.lineTo(centerX + pointOffset, centerY)
  ctx.stroke()

  ctx.fillStyle = '#4682B4'
  // 上三角（屏幕上方 = 前进方向）
  const upY = centerY - (3 * radius) / 4
  ctx.beginPath()
  ctx.moveTo(centerX, upY)
  ctx.lineTo(centerX - halfPointOffset, upY + pointOffset)
  ctx.lineTo(centerX + halfPointOffset, upY + pointOffset)
  ctx.fill()
  // 下三角
  const downY = centerY + (3 * radius) / 4
  ctx.beginPath()
  ctx.moveTo(centerX, downY)
  ctx.lineTo(centerX - halfPointOffset, downY - pointOffset)
  ctx.lineTo(centerX + halfPointOffset, downY - pointOffset)
  ctx.fill()
  // 左三角
  const leftX = centerX - (3 * radius) / 4
  ctx.beginPath()
  ctx.moveTo(leftX, centerY)
  ctx.lineTo(leftX + pointOffset, centerY - halfPointOffset)
  ctx.lineTo(leftX + pointOffset, centerY + halfPointOffset)
  ctx.fill()
  // 右三角
  const rightX = centerX + (3 * radius) / 4
  ctx.beginPath()
  ctx.moveTo(rightX, centerY)
  ctx.lineTo(rightX - pointOffset, centerY - halfPointOffset)
  ctx.lineTo(rightX - pointOffset, centerY + halfPointOffset)
  ctx.fill()
}

function drawFrame() {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  drawBackground(ctx)
  ctx.fillStyle = isDragging ? 'rgba(15, 23, 42, 0.78)' : '#0f172a'
  ctx.beginPath()
  ctx.arc(knobX, knobY, getJoystickRadius(), 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = Math.max(2, canvas.width * 0.008)
  ctx.stroke()
}

/** 由屏幕指针位置更新摇杆（限幅在 maxRadius 内），向上推 y 为正。 */
function updateFromClient(clientX: number, clientY: number) {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const scaleX = canvas.width / (rect.width || props.size || 1)
  const scaleY = canvas.height / (rect.height || props.size || 1)
  let px = (clientX - rect.left) * scaleX
  let py = (clientY - rect.top) * scaleY
  const cx = getCenterX()
  const cy = getCenterY()
  let dx = px - cx
  let dy = py - cy
  const dist = Math.hypot(dx, dy)
  const maxRadius = getMaxRadius()
  if (dist > maxRadius) {
    const ratio = maxRadius / dist
    dx *= ratio
    dy *= ratio
    px = cx + dx
    py = cy + dy
  }
  knobX = px
  knobY = py
  // x 右为正；屏幕 y 向下，取负保证向上推 y = +1（前进）
  const nx = Math.max(-1, Math.min(1, dx / maxRadius))
  const ny = Math.max(-1, Math.min(1, -dy / maxRadius))
  const angle = nx === 0 && ny === 0 ? 0 : Math.atan2(ny, nx)
  drawFrame()
  emit('change', { x: nx, y: ny, angle })
}

function removeWindowMouseListeners() {
  window.removeEventListener('mousemove', onWindowMouseMove)
  window.removeEventListener('mouseup', onWindowMouseUp)
}

/** 松手复位中心 (0,0)，先发零值 change 再发 stop。 */
function release() {
  isDragging = false
  removeWindowMouseListeners()
  knobX = getCenterX()
  knobY = getCenterY()
  drawFrame()
  emit('change', { x: 0, y: 0, angle: 0 })
  emit('stop')
}

function onMouseDown(e: MouseEvent) {
  if (props.disabled || e.button !== 0 || isDragging) return
  e.preventDefault()
  isDragging = true
  emit('start')
  window.addEventListener('mousemove', onWindowMouseMove)
  window.addEventListener('mouseup', onWindowMouseUp)
  updateFromClient(e.clientX, e.clientY)
}

function onWindowMouseMove(e: MouseEvent) {
  if (!isDragging || props.disabled) return
  updateFromClient(e.clientX, e.clientY)
}

function onWindowMouseUp(e: MouseEvent) {
  if (e.button !== 0 || !isDragging) return
  release()
}

function onTouchStart(e: TouchEvent) {
  e.preventDefault()
  if (props.disabled || activeTouchId !== null) return
  const touch = e.changedTouches[0] ?? e.touches[0]
  if (!touch) return
  activeTouchId = touch.identifier
  isDragging = true
  emit('start')
  updateFromClient(touch.clientX, touch.clientY)
}

function onTouchMove(e: TouchEvent) {
  if (activeTouchId === null) return
  const touch = [...e.touches].find((t) => t.identifier === activeTouchId)
  if (!touch) return
  e.preventDefault()
  updateFromClient(touch.clientX, touch.clientY)
}

function onTouchEnd(e: TouchEvent) {
  if (activeTouchId === null) return
  for (const changed of Array.from(e.changedTouches)) {
    if (changed.identifier === activeTouchId) {
      e.preventDefault()
      activeTouchId = null
      release()
      break
    }
  }
}

watch(() => props.disabled, (disabled) => {
  if (disabled && (isDragging || activeTouchId !== null)) {
    activeTouchId = null
    release()
  }
})

watch(() => props.size, () => {
  setupCanvasSize()
  drawFrame()
})

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return
  setupCanvasSize()
  drawFrame()
  canvas.addEventListener('touchstart', onTouchStart, { passive: false })
  canvas.addEventListener('touchmove', onTouchMove, { passive: false })
  canvas.addEventListener('touchend', onTouchEnd, { passive: false })
  canvas.addEventListener('touchcancel', onTouchEnd, { passive: false })
})

onUnmounted(() => {
  removeWindowMouseListeners()
  const canvas = canvasRef.value
  if (!canvas) return
  canvas.removeEventListener('touchstart', onTouchStart)
  canvas.removeEventListener('touchmove', onTouchMove)
  canvas.removeEventListener('touchend', onTouchEnd)
  canvas.removeEventListener('touchcancel', onTouchEnd)
})
</script>

<style scoped lang="scss">
.virtual-joystick {
  display: inline-flex;
  user-select: none;
  -webkit-user-select: none;

  .joystick-canvas {
    display: block;
    touch-action: none;
    cursor: grab;
    border-radius: 25%;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.18);

    &:active {
      cursor: grabbing;
    }

    &.disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }
}
</style>
