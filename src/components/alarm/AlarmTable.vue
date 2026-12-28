<!-- Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/views/monitor/alarm/index.vue | License: GPL-3.0 | 说明: 基于上游源码迁移并适配 -->
<template>
  <div class="alarm-table-wrap">
    <el-table
      v-loading="loading"
      :data="alarms"
      border
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="45" align="center" />
      <el-table-column prop="severity" label="级别" width="100" align="center">
        <template #default="{ row }">
          <el-tag :type="row.severity === 'ERROR' ? 'danger' : 'warning'" size="small">
            {{ row.severity === 'ERROR' ? '紧急' : row.severity === 'WARN' ? '警告' : row.severity }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="category" label="分类" width="120" show-overflow-tooltip />
      <el-table-column prop="title" label="标题" min-width="140" show-overflow-tooltip />
      <el-table-column prop="message" label="详情" min-width="220" show-overflow-tooltip />
      <el-table-column label="触发值/阈值" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">
          {{ formatTrigger(row) }}
        </template>
      </el-table-column>
      <el-table-column prop="vehicleName" label="车辆" min-width="130" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.vehicleName || '-' }}
        </template>
      </el-table-column>
      <el-table-column prop="createdAt" label="告警时间" min-width="170">
        <template #default="{ row }">
          {{ formatTime(row.createdAt) }}
        </template>
      </el-table-column>
      <el-table-column prop="acked" label="确认状态" width="100" align="center">
        <template #default="{ row }">
          <el-tag :type="row.acked ? 'success' : 'info'" size="small">
            {{ row.acked ? '已确认' : '未确认' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="100" fixed="right" align="center">
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            class="alarm-ack-btn"
            data-testid="alarm-ack-btn"
            :disabled="row.acked"
            v-hasPermi="['alarm:ack']"
            @click="emit('ack', row.alarmId)"
          >
            确认
          </el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import dayjs from 'dayjs'
import type { MonitorAlarmVO } from '@/api/alarm'

defineOptions({ name: 'AlarmTable' })

withDefaults(
  defineProps<{
    alarms?: MonitorAlarmVO[]
    loading?: boolean
  }>(),
  {
    alarms: () => [],
    loading: false
  }
)

const emit = defineEmits<{
  (e: 'ack', alarmId: string): void
  (e: 'selection-change', rows: MonitorAlarmVO[]): void
}>()

function formatTrigger(row: MonitorAlarmVO): string {
  const valueText = `${row.triggerValue ?? '-'} ${row.unit || ''}`.trim()
  return row.threshold !== undefined ? `${valueText} / 阈值 ${row.threshold}` : valueText
}

function formatTime(value?: string): string {
  if (!value) return '-'
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : value
}

function onSelectionChange(rows: MonitorAlarmVO[]) {
  emit('selection-change', rows)
}
</script>

<style scoped>
.alarm-table-wrap {
  width: 100%;
}
</style>
