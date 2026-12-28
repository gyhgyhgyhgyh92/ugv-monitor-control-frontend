<!-- 全局红色告警警示框：展示活跃告警时间、类型、标题与触发值，支持确认与声音/桌面通知联动。 -->
<template>
  <div v-if="latestAlarm" class="alarm-banner" data-testid="alarm-banner" role="alert">
    <div class="alarm-icon">!</div>
    <div class="alarm-content">
      <div class="alarm-headline">
        <span class="alarm-category">【{{ latestAlarm.category || latestAlarm.type || '异常告警' }}】</span>
        <span class="alarm-title">{{ latestAlarm.title }}</span>
        <span class="alarm-count">共 {{ alarmStore.activeAlarms.length }} 条活跃告警</span>
      </div>
      <div class="alarm-detail">
        {{ latestAlarm.message }}
        <span v-if="latestAlarm.triggerValue !== undefined" class="alarm-trigger">
          （触发值 {{ latestAlarm.triggerValue }}{{ latestAlarm.unit || '' }}）
        </span>
        <span class="alarm-time">{{ formatTime(latestAlarm.createdAt) }}</span>
      </div>
    </div>
    <div class="alarm-actions">
      <el-button
        size="small"
        class="sound-btn"
        data-testid="alarm-sound-toggle"
        @click="alarmStore.setSoundEnabled(!alarmStore.soundEnabled)"
      >声音:{{ alarmStore.soundEnabled ? '开' : '关' }}</el-button>
      <el-button size="small" type="danger" data-testid="alarm-view-btn" @click="router.push('/alarms')">查看告警</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import router from '@/router'
import { useAlarmStore } from '@/pinia/alarm'
import { formatTime } from '@/utils/time'

defineOptions({ name: 'AlarmBanner' })

const alarmStore = useAlarmStore()
const latestAlarm = computed(() => alarmStore.activeAlarms[0] || null)
</script>

<style scoped lang="scss">
.alarm-banner {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  background: #fee2e2;
  border: 2px solid #ef4444;
  border-radius: 8px;
  color: #b91c1c;
  font-weight: 700;
  box-shadow: 0 4px 14px rgba(239, 68, 68, 0.22);
  overflow-wrap: anywhere;
}

.alarm-icon {
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: #dc2626;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  font-weight: 900;
}

.alarm-content {
  flex: 1;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.alarm-headline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 15px;
}

.alarm-count {
  display: inline-block;
  padding: 2px 9px;
  border-radius: 999px;
  background: #dc2626;
  color: #fff;
  font-size: 12px;
  white-space: nowrap;
}

.alarm-detail {
  font-weight: 600;
  font-size: 13px;
  line-height: 1.5;

  .alarm-time {
    margin-left: 8px;
    color: #dc2626;
    white-space: nowrap;
  }
}

.alarm-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;

  .el-button + .el-button {
    margin-left: 0;
  }

  .sound-btn {
    background: #fff;
    color: #b91c1c;
    border-color: #ef4444;
    font-weight: 700;
  }
}

@media (max-width: 767px) {
  .alarm-banner {
    gap: 8px;
    padding: 10px;
  }

  .alarm-content {
    min-width: calc(100% - 40px);
  }

  .alarm-headline {
    font-size: 13px;
  }

  .alarm-detail {
    font-size: 12px;
  }

  .alarm-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
