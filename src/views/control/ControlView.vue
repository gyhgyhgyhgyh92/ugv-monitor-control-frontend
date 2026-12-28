<template>
  <div class="control-view">
    <!-- 区块 A：手动控制与急停安全 -->
    <el-card shadow="never" class="manual-card">
      <template #header>
        <div class="card-header">
          <span>手动控制与安全急停</span>
          <div class="header-tags">
            <el-tag v-if="controlStore.estopLocked" type="danger" data-testid="estop-lock-tag">急停锁定中</el-tag>
            <el-tag v-else type="success" data-testid="control-ready-tag">可操作</el-tag>
            <el-tag size="small" type="info">当前角色：{{ userStore.roles.join(',') || '-' }}</el-tag>
          </div>
        </div>
      </template>

      <el-alert
        v-if="controlStore.estopLocked"
        type="error"
        :closable="false"
        show-icon
        title="急停已触发：全部手动与任务控制输入已锁定，须确认现场安全并收到后端解锁回执后才能恢复"
        class="estop-banner"
        data-testid="estop-banner"
      />

      <div class="estop-row">
        <el-button
          type="danger"
          size="large"
          class="estop-panel-btn"
          data-testid="estop-control-btn"
          :disabled="controlStore.estopLocked"
          @click="controlStore.triggerEmergencyStop()"
        >
          紧急停止（急停锁定）
        </el-button>
        <el-button
          v-if="controlStore.estopLocked"
          type="success"
          size="large"
          data-testid="estop-release-btn"
          @click="onConfirmRelease"
        >
          确认安全并解锁
        </el-button>
      </div>

      <el-row :gutter="16" class="params-row">
        <el-col :xs="24" :md="12">
          <div class="param-box">
            <div class="param-title">
              速度上限：{{ controlStore.speedLimitKmh.toFixed(1) }} km/h
              （{{ (controlStore.speedLimitKmh / 3.6).toFixed(2) }} m/s）
            </div>
            <el-slider
              v-model="speedLimitProxy"
              :min="0.5"
              :max="controlStore.maxAllowedSpeedKmh"
              :step="0.1"
              :disabled="!controlStore.canControl"
              show-input
              data-testid="speed-limit-slider"
              @change="onSpeedLimitChange"
            />
            <div class="param-hint">速度范围限制：≤ {{ controlStore.maxAllowedSpeedKmh }} km/h</div>
          </div>
        </el-col>
        <el-col :xs="24" :md="12">
          <div class="param-box">
            <div class="param-title">当前转向角设置 {{ controlStore.steerAngleDeg }}°</div>
            <el-slider
              v-model="steerProxy"
              :min="-controlStore.maxSteerDeg"
              :max="controlStore.maxSteerDeg"
              :step="1"
              :disabled="!controlStore.canControl"
              show-input
              data-testid="steer-slider"
              @change="onSteerChange"
            />
            <div class="param-hint">转向角范围：-{{ controlStore.maxSteerDeg }}° ~ +{{ controlStore.maxSteerDeg }}°</div>
          </div>
        </el-col>
      </el-row>

      <div class="current-cmd" data-testid="current-command">
        <div>目标线速度：<span data-testid="cmd-linear">{{ controlStore.currentCommand.linear.toFixed(3) }}</span> m/s</div>
        <div>目标速度：<span data-testid="cmd-speed-kmh">{{ controlStore.currentCommand.speedKmh.toFixed(2) }}</span> km/h</div>
        <div>目标角速度：<span data-testid="cmd-angular">{{ controlStore.currentCommand.angular.toFixed(3) }}</span> rad/s</div>
        <div>转向角：<span data-testid="cmd-steer-deg">{{ controlStore.currentCommand.steerDeg.toFixed(1) }}</span> °</div>
        <div>实际车速：<span data-testid="actual-speed-kmh">{{ robotStore.speedKmh.toFixed(2) }}</span> km/h</div>
      </div>

      <el-row :gutter="16" class="input-area">
        <el-col :xs="24" :sm="8" class="joy-col">
          <div class="col-title">虚拟摇杆</div>
          <VirtualJoystick
            :size="220"
            :disabled="!controlStore.canControl"
            @start="onJoyStart"
            @change="onJoyChange"
            @stop="onJoyStop"
          />
          <div class="param-hint">拖动实时控制速度方向，松手自动发送零速停止</div>
        </el-col>

        <el-col :xs="24" :sm="8" class="dpad-col">
          <div class="col-title">方向按键</div>
          <div class="dpad-grid">
            <span></span>
            <el-button
              data-testid="dpad-up"
              class="dpad-btn"
              :disabled="!controlStore.canControl"
              @mousedown="startDir('up')"
              @mouseup="stopDir"
              @mouseleave="stopDir"
              @touchstart.prevent="startDir('up')"
              @touchend="stopDir"
            >前进</el-button>
            <span></span>

            <el-button
              data-testid="dpad-left"
              class="dpad-btn"
              :disabled="!controlStore.canControl"
              @mousedown="startDir('left')"
              @mouseup="stopDir"
              @mouseleave="stopDir"
              @touchstart.prevent="startDir('left')"
              @touchend="stopDir"
            >左转</el-button>
            <el-button
              type="danger"
              plain
              data-testid="brake-btn"
              class="dpad-btn"
              :disabled="!controlStore.canControl"
              @click="onBrake"
            >刹车</el-button>
            <el-button
              data-testid="dpad-right"
              class="dpad-btn"
              :disabled="!controlStore.canControl"
              @mousedown="startDir('right')"
              @mouseup="stopDir"
              @mouseleave="stopDir"
              @touchstart.prevent="startDir('right')"
              @touchend="stopDir"
            >右转</el-button>

            <span></span>
            <el-button
              data-testid="dpad-down"
              class="dpad-btn"
              :disabled="!controlStore.canControl"
              @mousedown="startDir('down')"
              @mouseup="stopDir"
              @mouseleave="stopDir"
              @touchstart.prevent="startDir('down')"
              @touchend="stopDir"
            >后退</el-button>
            <span></span>
          </div>
        </el-col>

        <el-col :xs="24" :sm="8" class="kb-col">
          <div class="col-title">键盘控制</div>
          <el-switch v-model="kbEnabled" active-text="键盘控制 (W/A/S/D)" data-testid="kb-switch" />
          <ul class="kb-help">
            <li>W / S：前进 / 后退（受当前速度上限约束）</li>
            <li>A / D：原地左转 / 原地右转</li>
            <li>Space 空格：立即刹车归零</li>
            <li>输入框聚焦时自动忽略键盘控制按键</li>
          </ul>
        </el-col>
      </el-row>

      <div class="log-block" data-testid="recent-manual-logs">
        <div class="col-title">最近手动与急停操作日志（时间 / 类型 / 参数 / 结果）</div>
        <el-table :data="recentLogs" size="small" border>
          <el-table-column prop="time" label="时间" width="170" />
          <el-table-column prop="commandType" label="指令类型" width="150" />
          <el-table-column prop="params" label="参数" min-width="220" show-overflow-tooltip />
          <el-table-column label="结果" width="90">
            <template #default="{ row }">
              <el-tag size="small" :type="row.result === 'success' ? 'success' : row.result === 'failed' ? 'danger' : 'warning'">{{ row.result === 'success' ? '成功' : row.result === 'failed' ? '失败' : '重试中' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="message" label="说明" min-width="160" show-overflow-tooltip />
        </el-table>
      </div>
    </el-card>

    <!-- 区块 B：AI 路径规划 -->
    <PlanningPanel />

    <!-- 区块 C：AI 任务序列与执行状态 -->
    <el-card shadow="never" class="task-card">
      <template #header>
        <div class="card-header">
          <span>AI 任务序列与执行状态</span>
          <el-tag size="small" :type="taskChainStore.status === 'error' ? 'danger' : taskChainStore.isRunning ? 'success' : 'info'">
            {{ taskChainStore.statusText }}
          </el-tag>
        </div>
      </template>

      <div class="task-overview">
        <div class="overview-line">任务状态：<span data-testid="task-status-text">{{ taskChainStore.statusText }}</span></div>
        <div class="progress-row">
          <el-progress
            data-testid="task-progress-bar"
            :percentage="Math.min(100, Math.round(taskChainStore.progress))"
            class="task-progress"
          />
          <span data-testid="task-progress-value">{{ taskChainStore.progress }}%</span>
        </div>
        <div data-testid="task-current-step">当前步骤：{{ taskChainStore.currentStep }}/{{ taskChainStore.total }} — {{ taskChainStore.currentStepName || '-' }}</div>
        <div data-testid="task-remaining-time">预计剩余时间：{{ taskChainStore.remainingSec }} 秒</div>

        <div class="task-btns">
          <el-button
            type="primary"
            data-testid="task-start-btn"
            :disabled="!controlStore.canControl || !taskChainStore.nodes.length"
            @click="taskChainStore.startChain()"
          >下发任务</el-button>
          <el-button
            type="warning"
            data-testid="task-pause-btn"
            :disabled="!controlStore.canControl || !taskChainStore.canPause"
            @click="taskChainStore.pauseChain()"
          >暂停</el-button>
          <el-button
            type="success"
            data-testid="task-resume-btn"
            :disabled="!controlStore.canControl || !taskChainStore.canResume"
            @click="taskChainStore.resumeChain()"
          >继续</el-button>
          <el-button
            type="danger"
            plain
            data-testid="task-stop-btn"
            :disabled="!controlStore.canControl || (!taskChainStore.isRunning && !taskChainStore.isPaused)"
            @click="taskChainStore.stopChain()"
          >终止</el-button>
        </div>

        <el-alert
          v-if="taskChainStore.failureReason"
          type="error"
          :title="`失败原因：${taskChainStore.failureReason}`"
          :closable="false"
          show-icon
          class="task-fail-alert"
          data-testid="task-failure-reason"
        />
      </div>

      <el-tabs v-model="activeTab" class="task-tabs">
        <el-tab-pane label="步骤快速编排" name="quick">
          <div class="step-add-bar">
            <el-button size="small" data-testid="add-nav-node" @click="taskChainStore.addNode('nav')">添加导航点</el-button>
            <el-button size="small" data-testid="add-avoid-node" @click="taskChainStore.addNode('avoid')">添加避障</el-button>
            <el-button size="small" data-testid="add-park-node" @click="taskChainStore.addNode('park')">添加停车</el-button>
            <el-button size="small" data-testid="add-photo-node" @click="taskChainStore.addNode('photo')">添加拍照</el-button>
            <el-button size="small" data-testid="add-wait-node" @click="taskChainStore.addNode('wait')">添加等待</el-button>
            <el-button size="small" type="primary" plain data-testid="load-demo-chain" @click="loadDemoChain">载入示例：A→避障→B→停车→拍照</el-button>
            <el-button size="small" type="danger" plain data-testid="clear-chain-btn" @click="taskChainStore.clearChain()">清空步骤</el-button>
          </div>

          <el-table :data="taskChainStore.nodes" border size="small">
            <el-table-column type="index" label="序号" width="64" />
            <el-table-column label="类型" width="110">
              <template #default="{ row }">{{ typeLabels[row.type] || row.type }}</template>
            </el-table-column>
            <el-table-column label="参数设置" min-width="320">
              <template #default="{ row }">
                <div v-if="row.type === 'nav'" class="param-inline">
                  <span>X</span>
                  <el-input-number
                    :model-value="row.params.x"
                    size="small"
                    :step="1"
                    controls-position="right"
                    style="width: 120px"
                    @change="(v: number | undefined) => taskChainStore.updateParam(row.id, 'x', v ?? 0)"
                  />
                  <span>Y</span>
                  <el-input-number
                    :model-value="row.params.y"
                    size="small"
                    :step="1"
                    controls-position="right"
                    style="width: 120px"
                    @change="(v: number | undefined) => taskChainStore.updateParam(row.id, 'y', v ?? 0)"
                  />
                </div>
                <div v-else-if="row.type === 'avoid'" class="param-inline">
                  <span>偏移量</span>
                  <el-input-number
                    :model-value="row.params.offset"
                    size="small"
                    :min="0.5"
                    :max="10"
                    style="width: 120px"
                    @change="(v: number | undefined) => taskChainStore.updateParam(row.id, 'offset', v ?? 2)"
                  />
                </div>
                <div v-else-if="row.type === 'wait' || row.type === 'park'" class="param-inline">
                  <span>时长(秒)</span>
                  <el-input-number
                    :model-value="row.params.duration"
                    size="small"
                    :min="1"
                    :max="120"
                    style="width: 120px"
                    @change="(v: number | undefined) => taskChainStore.updateParam(row.id, 'duration', v ?? 1)"
                  />
                </div>
                <span v-else>{{ JSON.stringify(row.params) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="210">
              <template #default="{ row }">
                <el-button link size="small" @click="taskChainStore.moveUp(row.id)">上移</el-button>
                <el-button link size="small" @click="taskChainStore.moveDown(row.id)">下移</el-button>
                <el-button link type="danger" size="small" class="step-del-btn" @click="taskChainStore.removeNode(row.id)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="任务模板管理" name="template" lazy>
          <TaskTemplatePanel
            :current-steps="taskChainStore.nodes"
            :disabled="!controlStore.canControl"
            @apply-steps="onApplyTemplate"
            @dispatch="dispatchTemplate"
          />
        </el-tab-pane>

        <el-tab-pane label="主体拖拽编排工作台" name="workbench" lazy>
          <div class="workbench-hint">主体拖拽工作台与上方“步骤快速编排”共享同一个 taskChainStore.nodes 任务链数据，修改实时互通。</div>
          <div class="base-taskchain-wrap">
            <TaskChain />
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import VirtualJoystick from '@/components/control/VirtualJoystick.vue'
import TaskTemplatePanel from '@/components/control/TaskTemplatePanel.vue'
import TaskChain from '@/components/TaskChain.vue'
import PlanningPanel from '@/components/control/PlanningPanel.vue'
import { useControlStore } from '@/pinia/control'
import { useRobotStore } from '@/pinia/robot'
import { useUserStore } from '@/pinia/user'
import { useLogStore } from '@/pinia/log'
import { useTaskChainStore, NODE_TYPE_LABELS } from '@/pinia/taskChain'
import { useManualControl } from '@/composables/useManualControl'
import type { TaskNode, TaskNodeType } from '@/types'

const controlStore = useControlStore()
const robotStore = useRobotStore()
const userStore = useUserStore()
const logStore = useLogStore()
const taskChainStore = useTaskChainStore()
const mc = useManualControl()

const typeLabels: Record<string, string> = {
  ...NODE_TYPE_LABELS,
  charge: '回充',
  robot: '动作',
}

const activeTab = ref('quick')
const speedLimitProxy = ref(controlStore.speedLimitKmh)
const steerProxy = ref(controlStore.steerAngleDeg)

watch(() => controlStore.speedLimitKmh, (v) => { speedLimitProxy.value = v })
watch(() => controlStore.steerAngleDeg, (v) => { steerProxy.value = v })

const recentLogs = computed(() =>
  logStore.entries.filter((e) => e.category === 'manual' || e.category === 'estop').slice(0, 8),
)

/** 二次确认后请求后端解除急停；仅后端确认回执才会解锁（由 store 保证）。 */
async function onConfirmRelease() {
  try {
    await ElMessageBox.confirm('确认现场安全，解除急停锁定？', '急停解锁确认', {
      type: 'warning',
      confirmButtonText: '确认解锁',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  await controlStore.releaseEmergencyStop()
}

function onSpeedLimitChange(val: number | number[]) {
  const v = Array.isArray(val) ? val[0] : val
  if (typeof v === 'number') controlStore.setSpeedLimitKmh(v)
}

function onSteerChange(val: number | number[]) {
  const v = Array.isArray(val) ? val[0] : val
  if (typeof v === 'number') controlStore.setSteerAngle(v)
}

let joyActive = false
let joyLin = 0
let joyAng = 0

function onJoyStart() {
  joyActive = true
  mc.startContinuous('虚拟摇杆', joyLin, joyAng, '虚拟摇杆控制')
}

function onJoyChange(p: { x: number; y: number }) {
  joyLin = p.y * (controlStore.speedLimitKmh / 3.6)
  joyAng = -p.x * controlStore.maxAngularRad
  if (joyActive) mc.updateTarget(joyLin, joyAng)
}

function onJoyStop() {
  joyActive = false
  joyLin = 0
  joyAng = 0
  mc.stopContinuous('虚拟摇杆松手停止')
}

type DirKey = 'up' | 'down' | 'left' | 'right'

/** 方向键按下开始 15Hz 连续指令；松开/移出立即停止并归零。 */
function startDir(dir: DirKey) {
  const lMax = controlStore.speedLimitKmh / 3.6
  const aMax = controlStore.maxAngularRad
  const table: Record<DirKey, [number, number, string]> = {
    up: [lMax, 0, '前进'],
    down: [-lMax, 0, '后退'],
    left: [0, aMax, '左转'],
    right: [0, -aMax, '右转'],
  }
  const [l, a, label] = table[dir]
  mc.startContinuous('方向键-' + label, l, a, label)
}

function stopDir() {
  mc.stopContinuous('方向键松开')
}

function onBrake() {
  mc.stopContinuous('刹车按钮制动')
  controlStore.sendVelocity(0, 0)
}

const kbEnabled = ref(false)
const pressedKeys = new Set<string>()

function isInputTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable)
}

function kbTargetVelocity(): [number, number] {
  const lMax = controlStore.speedLimitKmh / 3.6
  const aMax = controlStore.maxAngularRad
  const l = ((pressedKeys.has('KeyW') ? 1 : 0) - (pressedKeys.has('KeyS') ? 1 : 0)) * lMax
  const a = ((pressedKeys.has('KeyA') ? 1 : 0) - (pressedKeys.has('KeyD') ? 1 : 0)) * aMax
  return [l, a]
}

function onKeyDown(e: KeyboardEvent) {
  if (!kbEnabled.value || isInputTarget(e.target)) return
  if (e.code === 'Space') {
    e.preventDefault()
    if (!e.repeat) onBrake()
    return
  }
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
    e.preventDefault()
    const isNew = !pressedKeys.has(e.code)
    pressedKeys.add(e.code)
    const [l, a] = kbTargetVelocity()
    if (isNew) mc.startContinuous('键盘控制', l, a, '键盘 WASD 控制')
    else mc.updateTarget(l, a)
  }
}

function onKeyUp(e: KeyboardEvent) {
  if (!pressedKeys.has(e.code)) return
  pressedKeys.delete(e.code)
  if (!kbEnabled.value) return
  if (pressedKeys.size > 0) {
    const [l, a] = kbTargetVelocity()
    mc.updateTarget(l, a)
  } else {
    mc.stopContinuous('键盘按键松开')
  }
}

watch(kbEnabled, (enabled) => {
  if (!enabled) {
    pressedKeys.clear()
    mc.stopContinuous('关闭键盘控制开关')
  }
})

onMounted(() => {
  controlStore.bindRealtimeSync()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  pressedKeys.clear()
})

/** 载入演示任务链：A 导航 → 避障 → B 导航 → 停车 → 拍照。 */
function loadDemoChain() {
  const isExternal = import.meta.env.VITE_DATA_MODE === 'external'
  const ax = isExternal ? -5 : 6, ay = isExternal ? -3 : 3
  const bx = isExternal ? -4 : 5, by = isExternal ? 3 : 3
  const steps: TaskNode[] = [
    { id: 'demo_nav_a', type: 'nav' as TaskNodeType, params: { pathType: 'single', x: ax, y: ay, yaw: 0, waypoints: [{ x: ax, y: ay, yaw: 0 }] }, expanded: true },
    { id: 'demo_avoid', type: 'avoid', params: { offset: isExternal ? 1.5 : 2 }, expanded: true },
    { id: 'demo_nav_b', type: 'nav' as TaskNodeType, params: { pathType: 'single', x: bx, y: by, yaw: 0, waypoints: [{ x: bx, y: by, yaw: 0 }] }, expanded: true },
    { id: 'demo_park', type: 'park', params: { duration: 2 }, expanded: true },
    { id: 'demo_photo', type: 'photo', params: { camera: 'front' }, expanded: true },
  ]
  taskChainStore.applySteps(steps)
  ElMessage.success('已载入示例任务链（5 步）')
}

function onApplyTemplate(payload: { steps: TaskNode[] }) {
  taskChainStore.applySteps(payload.steps)
  ElMessage.success('模板已加载到当前编排')
}

/** 模板下发先同步当前编排再下发，确保下发步骤与进度总步数完全一致。 */
async function dispatchTemplate(tpl: { steps?: TaskNode[] }) {
  taskChainStore.applySteps(tpl.steps || [])
  await taskChainStore.startChain()
}
</script>

<style scoped lang="scss">
.control-view {
  padding: 4px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-weight: 600;
}

.header-tags {
  display: flex;
  gap: 8px;
}

.estop-banner {
  margin-bottom: 12px;
}

.estop-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}

.params-row {
  margin-bottom: 8px;
}

.param-box {
  padding: 10px 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  margin-bottom: 8px;
}

.param-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 4px;
}

.param-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.current-cmd {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  padding: 10px 14px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  margin-bottom: 16px;
}

.col-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.joy-col {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.dpad-grid {
  display: grid;
  grid-template-columns: repeat(3, 84px);
  gap: 8px;
  justify-content: center;

  .dpad-btn {
    width: 84px;
    height: 48px;
    margin: 0;
  }
}

.kb-help {
  margin: 12px 0 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.9;
}

.log-block {
  margin-top: 12px;
}

.task-card {
  margin-top: 16px;
}

.task-overview {
  padding: 12px 14px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  font-size: 13px;

  > div {
    margin-bottom: 6px;
  }
}

.progress-row {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 560px;
}

.task-progress {
  flex: 1;
}

.task-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.task-fail-alert {
  margin-top: 10px;
}

.step-add-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }
}

.param-inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.workbench-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 8px;
}

.base-taskchain-wrap {
  height: 600px;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  display: flex;

  :deep(.task-chain) {
    height: 100% !important;
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: hidden;
  }

  :deep(.tc-toolbox),
  :deep(.tc-canvas) {
    max-height: 100%;
    overflow-y: auto;
  }
}
</style>
