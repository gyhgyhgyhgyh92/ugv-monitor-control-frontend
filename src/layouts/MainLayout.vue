<template>
  <el-container v-if="!isMobile" class="main-layout" :data-bus-connected="realtimeBusStatus.connected">
    <el-aside :width="collapsed ? '64px' : '208px'" class="layout-aside">
      <div class="brand-block">
        <span class="brand-mark">UGV</span>
        <span v-if="!collapsed" class="brand-title">无人车监控控制</span>
      </div>
      <el-menu :default-active="activeMenu" :collapse="collapsed" router class="layout-menu">
        <el-menu-item v-for="item in menuItems" :key="String(item.path)" :index="'/' + item.path">
          <el-icon>
            <component :is="iconMap[String(item.meta?.icon)] || Monitor" />
          </el-icon>
          <template #title>{{ item.meta?.title }}</template>
        </el-menu-item>
      </el-menu>
    </el-aside>

    <el-container class="layout-right">
      <el-header class="layout-header">
        <div class="header-left">
          <el-button text class="collapse-btn" aria-label="折叠菜单" @click="collapsed = !collapsed">
            <el-icon :size="20"><component :is="collapsed ? Expand : Fold" /></el-icon>
          </el-button>
          <strong class="page-title">{{ route.meta.title || '无人车监控' }}</strong>
          <span class="connection-badge" :class="{ online: robotStore.status.connected, offline: !robotStore.status.connected }">
            {{ robotStore.status.connected ? '在线' : '离线' }}
          </span>
          <span class="latency-text">{{ robotStore.status.latency }}ms</span>
        </div>
        <div class="header-right">
          <div class="reconnect-switch">
            <span>自动重连</span>
            <el-switch
              :model-value="robotStore.autoReconnect"
              @change="(v: string | number | boolean) => robotStore.setAutoReconnect(Boolean(v))"
            />
          </div>
          <el-button
            v-hasPermi="['control:manual']"
            type="danger"
            class="estop-global-btn"
            data-testid="estop-btn"
            size="large"
            :disabled="robotStore.safetyStopped"
            @click="controlStore.triggerEmergencyStop()"
          >急停</el-button>
          <el-button
            v-if="robotStore.safetyStopped"
            v-hasPermi="['control:manual']"
            type="success"
            data-testid="estop-release-btn"
            @click="confirmReleaseEstop"
          >解锁控制</el-button>
          <span class="user-name">{{ userStore.nickname || userStore.name }}</span>
          <el-tag type="primary" effect="plain">{{ roleLabel }}</el-tag>
          <el-button data-testid="logout-btn" @click="handleLogout">退出登录</el-button>
        </div>
      </el-header>

      <el-main class="layout-main">
        <AlarmBanner />
        <el-alert
          v-if="robotStore.safetyStopped"
          type="error"
          :closable="false"
          class="estop-lock-banner"
          data-testid="estop-banner"
          show-icon
          title="急停已触发，控制界面已锁定 — 必须确认安全并手动解锁后才能继续操作"
        />
        <el-alert
          v-if="robotStore.reconnectInfo.reconnecting"
          type="warning"
          :closable="false"
          data-testid="reconnect-banner"
          class="reconnect-banner"
          :title="`网络连接中断，正在自动重连（第 ${robotStore.reconnectInfo.attempt} / ${robotStore.reconnectInfo.maxAttempts} 次）...`"
        />
        <router-view />
      </el-main>
    </el-container>
  </el-container>

  <div v-else class="mobile-layout" :data-bus-connected="realtimeBusStatus.connected">
    <van-nav-bar :title="String(route.meta.title || '无人车监控')">
      <template #right>
        <span class="mobile-menu-trigger" data-testid="mobile-menu-btn" @click="mobileMenuVisible = true">菜单</span>
      </template>
    </van-nav-bar>
    <div class="mobile-status-bar">
      <span :class="robotStore.status.connected ? 'online-text' : 'offline-text'">
        ● {{ robotStore.status.connected ? '在线' : '离线' }}
      </span>
      <span :class="{ 'battery-low-text': robotStore.status.battery < 20 }">电量 {{ robotStore.status.battery }}%</span>
      <span>模式 {{ robotStore.modeLabel }}</span>
      <span>{{ robotStore.status.latency }}ms</span>
    </div>
    <div class="mobile-banners">
      <AlarmBanner />
      <el-alert
        v-if="robotStore.safetyStopped"
        type="error"
        :closable="false"
        class="estop-lock-banner"
        data-testid="estop-banner"
        show-icon
        title="急停已触发，控制界面已锁定 — 必须确认安全并手动解锁后才能继续操作"
      />
      <el-alert
        v-if="robotStore.reconnectInfo.reconnecting"
        type="warning"
        :closable="false"
        data-testid="reconnect-banner"
        class="reconnect-banner"
        :title="`网络连接中断，正在自动重连（第 ${robotStore.reconnectInfo.attempt} / ${robotStore.reconnectInfo.maxAttempts} 次）...`"
      />
    </div>
    <div class="mobile-content">
      <router-view />
    </div>

    <div v-if="userStore.hasPerm('control:manual')" class="mobile-action-bar" data-testid="mobile-action-bar">
      <el-button
        type="danger"
        size="large"
        class="mobile-estop-btn"
        data-testid="estop-btn"
        :disabled="robotStore.safetyStopped"
        @click="controlStore.triggerEmergencyStop()"
      >紧急停止</el-button>
      <el-button
        v-if="robotStore.safetyStopped"
        type="success"
        size="large"
        class="mobile-estop-btn"
        data-testid="estop-release-btn"
        @click="confirmReleaseEstop"
      >解锁控制</el-button>
    </div>

    <van-tabbar :model-value="mobileTabIndex" :fixed="false" @update:model-value="onMobileTabChange">
      <van-tabbar-item v-for="(tab, index) in mobileTabs" :key="tab.to" :name="index">{{ tab.label }}</van-tabbar-item>
    </van-tabbar>

    <van-popup v-model:show="mobileMenuVisible" position="right" :style="{ width: '70%', maxWidth: '320px', height: '100%' }">
      <div class="mobile-drawer">
        <div class="mobile-drawer-header">
          <strong>功能导航</strong>
          <span class="mobile-drawer-close" data-testid="mobile-menu-close" @click="mobileMenuVisible = false">关闭</span>
        </div>
        <div class="mobile-drawer-body">
          <div
            v-for="item in menuItems"
            :key="String(item.path)"
            class="mobile-drawer-item"
            :class="{ active: route.path === '/' + item.path }"
            :data-testid="'mobile-nav-' + item.path"
            @click="goMobileMenu('/' + item.path)"
          >
            {{ item.meta?.title || item.path }}
          </div>
        </div>
        <div class="mobile-drawer-footer">
          <button type="button" class="mobile-drawer-logout" data-testid="mobile-logout-btn" @click="handleMobileLogout">退出登录</button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import { Monitor, VideoCamera, Pointer, Bell, DataLine, User, Expand, Fold } from '@element-plus/icons-vue'
import router, { menuItems, resetRouterOnLogout } from '@/router'
import { useUserStore } from '@/pinia/user'
import { useRobotStore } from '@/pinia/robot'
import { useControlStore } from '@/pinia/control'
import { useAlarmStore } from '@/pinia/alarm'
import { useSensorStore } from '@/pinia/sensor'
import { useHistoryStore } from '@/pinia/history'
import { startRealtimeBus, useRealtimeBusStatus } from '@/utils/realtimeBus'
import { startPcLocationHeartbeat } from '@/utils/pcLocation'
import { ROLE_NAMES } from '@/utils/permission'
import AlarmBanner from '@/components/common/AlarmBanner.vue'

defineOptions({ name: 'MainLayout' })

const route = useRoute()
const userStore = useUserStore()
const robotStore = useRobotStore()
const controlStore = useControlStore()
const alarmStore = useAlarmStore()
const sensorStore = useSensorStore()
const historyStore = useHistoryStore()

const collapsed = ref(false)
const isMobile = ref(window.innerWidth < 768)
const realtimeBusStatus = useRealtimeBusStatus()

const iconMap: Record<string, Component> = {
  Monitor,
  VideoCamera,
  Pointer,
  Bell,
  DataLine,
  User,
}

const activeMenu = computed(() => route.path)
const roleLabel = computed(() => ROLE_NAMES[userStore.roles[0]] || userStore.roles[0] || '未分配角色')

const mobileTabs = computed(() => {
  const isViewer = userStore.roles.includes('viewer') && !userStore.roles.some((r) => r === 'admin' || r === 'operator')
  const tabs = [
    { label: '监控', to: '/monitor' },
    { label: '感知', to: '/perception' },
  ]
  if (isViewer) {
    return [
      ...tabs,
      { label: '告警', to: '/alarms' },
      { label: '历史回放', to: '/history' },
    ]
  }
  return [
    ...tabs,
    { label: '控制', to: '/control' },
    { label: '告警/日志', to: '/alarms' },
    { label: '历史', to: '/history' },
  ]
})

const mobileTabIndex = computed(() => {
  const idx = mobileTabs.value.findIndex((tab) => route.path === tab.to || route.path.startsWith(tab.to + '/'))
  return idx >= 0 ? idx : 0
})

function onMobileTabChange(value: string | number) {
  const tab = mobileTabs.value[Number(value)]
  if (tab && route.path !== tab.to) void router.push(tab.to)
}

const mobileMenuVisible = ref(false)
function goMobileMenu(to: string) {
  mobileMenuVisible.value = false
  if (route.path !== to) void router.push(to)
}

function onResize() {
  isMobile.value = window.innerWidth < 768
}

/** 二次确认现场安全后请求车端解锁，由 controlStore 校验后端回执。 */
async function confirmReleaseEstop() {
  try {
    await ElMessageBox.confirm('确认现场环境安全，解除急停锁定？', '解除急停确认', {
      type: 'warning',
      confirmButtonText: '确认解锁',
      cancelButtonText: '取消',
    })
    await controlStore.releaseEmergencyStop()
  } catch {
    // 用户取消确认或解锁未完成时保持锁定
  }
}

async function handleLogout() {
  await userStore.logout()
  resetRouterOnLogout()
  await router.push('/login')
}

async function handleMobileLogout() {
  mobileMenuVisible.value = false
  await handleLogout()
}

let stopBridgeHeartbeat: (() => void) | undefined

onMounted(() => {
  window.addEventListener('resize', onResize)
  if (!robotStore.status.connected) robotStore.connect()
  controlStore.bindRealtimeSync()
  alarmStore.bindRealtime()
  sensorStore.start()
  historyStore.startRecording()
  startRealtimeBus()
  stopBridgeHeartbeat = startPcLocationHeartbeat()
})

onUnmounted(() => {
  window.removeEventListener('resize', onResize)
  sensorStore.stop()
  stopBridgeHeartbeat?.()
})
</script>

<style scoped lang="scss">
.main-layout {
  width: 100%;
  height: 100vh;
  overflow: hidden;
  background: #f1f5f9;
}

.layout-aside {
  background: #0f172a;
  overflow-x: hidden;
  overflow-y: auto;
  transition: width 0.2s ease;
}

.brand-block {
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: #fff;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  white-space: nowrap;
  overflow: hidden;

  .brand-mark {
    flex-shrink: 0;
    padding: 4px 7px;
    border-radius: 6px;
    background: #2563eb;
    font-weight: 800;
    font-size: 14px;
  }

  .brand-title {
    font-size: 16px;
    font-weight: 700;
  }
}

.layout-menu {
  border-right: 0;
  background: transparent;

  :deep(.el-menu-item) {
    color: #cbd5e1;

    &:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
    }

    &.is-active {
      background: #1d4ed8;
      color: #fff;
    }
  }
}

.layout-right {
  min-width: 0;
  height: 100vh;
  overflow: hidden;
}

.layout-header {
  min-height: 60px;
  height: auto;
  padding: 8px 16px;
  background: #fff;
  border-bottom: 1px solid #e2e8f0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.header-left,
.header-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.page-title {
  font-size: 17px;
  color: #1e293b;
}

.connection-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;

  &.online {
    color: #15803d;
    background: #dcfce7;
  }

  &.offline {
    color: #64748b;
    background: #e2e8f0;
  }
}

.latency-text {
  color: #64748b;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.reconnect-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #475569;
  white-space: nowrap;
}

.estop-global-btn {
  min-width: 82px;
  font-weight: 800;
  letter-spacing: 2px;
}

.user-name {
  color: #334155;
  font-weight: 600;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layout-main {
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.layout-main > * {
  flex-shrink: 0;
}

.mobile-layout {
  width: 100%;
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: #f1f5f9;
}

.mobile-status-bar {
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 8px 12px;
  font-size: 12px;
  background: #fff;
  border-top: 1px solid #f1f5f9;
  border-bottom: 1px solid #e2e8f0;
  color: #334155;

  .online-text { color: #16a34a; font-weight: 700; }
  .offline-text { color: #64748b; font-weight: 700; }
  .battery-low-text { color: #dc2626; font-weight: 700; }
}

.mobile-banners {
  flex-shrink: 0;
  max-height: 38vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mobile-banners:empty {
  display: none;
}

.mobile-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px 10px 12px;
  isolation: isolate;
}

.mobile-action-bar {
  position: relative;
  flex-shrink: 0;
  left: auto;
  right: auto;
  bottom: auto;
  z-index: 20;
  display: flex;
  gap: 10px;
  padding: 8px 12px;
  background: #ffffff;
  border-top: 1px solid #cbd5e1;
}

.mobile-estop-btn {
  flex: 1;
  margin-left: 0 !important;
  font-weight: 800;
  letter-spacing: 1px;
}

:deep(.van-tabbar) {
  position: relative;
  flex-shrink: 0;
  z-index: 30;
  border-top: 1px solid #e2e8f0;
}

:deep(.van-tabbar-item) {
  font-size: 11px;
  padding: 0 2px;
}

.mobile-menu-trigger {
  color: #2563eb;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 6px;
  user-select: none;
}

.mobile-drawer {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #ffffff;
}

.mobile-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 14px;
  border-bottom: 1px solid #e2e8f0;
  font-size: 15px;
}

.mobile-drawer-close {
  color: #2563eb;
  cursor: pointer;
  font-size: 13px;
}

.mobile-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
}

.mobile-drawer-item {
  padding: 13px 18px;
  font-size: 14px;
  color: #1e293b;
  cursor: pointer;
  border-bottom: 1px solid #f1f5f9;
}

.mobile-drawer-item.active {
  color: #2563eb;
  background: #eff6ff;
  font-weight: 600;
}

.mobile-drawer-footer {
  padding: 14px;
  border-top: 1px solid #e2e8f0;
}

.mobile-drawer-logout {
  width: 100%;
  padding: 10px 0;
  border: 1px solid #ef4444;
  border-radius: 6px;
  background: #fef2f2;
  color: #dc2626;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
</style>
