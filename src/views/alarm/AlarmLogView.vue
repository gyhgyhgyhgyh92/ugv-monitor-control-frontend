<template>
  <div class="page-shell alarm-log-view">
    <el-card shadow="never" class="alarm-log-card">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="告警记录" name="alarms">
          <div class="alarm-toolbar">
            <div class="filter-controls">
              <el-select v-model="alarmFilters.type" placeholder="告警类型" class="filter-select" data-testid="alarm-filter-type">
                <el-option label="全部类型" value="" />
                <el-option v-for="item in alarmTypeOptions" :key="item.value" :label="item.label" :value="item.value" />
              </el-select>
              <el-select v-model="alarmFilters.severity" placeholder="严重级别" class="filter-select" data-testid="alarm-filter-severity">
                <el-option label="全部级别" value="" />
                <el-option label="紧急 ERROR" value="ERROR" />
                <el-option label="警告 WARN" value="WARN" />
              </el-select>
              <el-select v-model="alarmFilters.ackStatus" placeholder="确认状态" class="filter-select" data-testid="alarm-filter-ack">
                <el-option label="全部状态" value="" />
                <el-option label="未确认" value="unacked" />
                <el-option label="已确认" value="acked" />
              </el-select>
              <el-input
                v-model="alarmFilters.keyword"
                placeholder="搜索标题 / 详情 / 分类 / 编号"
                clearable
                class="keyword-input"
                data-testid="alarm-filter-keyword"
                @keyup.enter="onSearchAlarms"
              />
              <el-button type="primary" data-testid="search-alarm-btn" :loading="alarmStore.loading" @click="onSearchAlarms">查询</el-button>
              <el-button v-hasPermi="['alarm:rule']" type="warning" data-testid="open-rules-btn" @click="openRulesDrawer">告警规则配置</el-button>
            </div>
            <div class="export-controls">
              <el-button v-hasPermi="['history:export']" data-testid="export-alarm-csv" @click="exportAlarmsCsv">导出 CSV</el-button>
              <el-button v-hasPermi="['history:export']" data-testid="export-alarm-excel" @click="exportAlarmsExcel">导出 Excel</el-button>
            </div>
          </div>

          <div class="alarm-summary-line">
            显示 {{ filteredAlarms.length }} 条 / 共 {{ alarmStore.alarms.length }} 条记录；未确认活跃告警 {{ alarmStore.unackedCount }} 条
          </div>
          <div class="table-scroll-wrap">
            <AlarmTable :alarms="filteredAlarms" :loading="alarmStore.loading" @ack="onAckAlarm" />
          </div>

          <el-card v-if="isExternalMode" class="scenario-card" shadow="never">
            <template #header>
              <div class="scenario-header">
                <strong>真实工况测试（改变物理仿真与模型参数）</strong>
                <span>通过真实控制指令改变车速、测距、放电或环境参数，由真实传感器与规则引擎触发告警，不伪造任何告警记录</span>
              </div>
            </template>
            <div v-if="userStore.hasPerm('control:manual')" class="scenario-buttons">
              <el-button
                v-for="scene in conditionOptions"
                :key="scene.condition"
                :type="scene.condition === 'normal' ? 'success' : 'primary'"
                :plain="scene.condition !== 'normal'"
                size="small"
                :data-testid="'cond-' + scene.condition"
                :disabled="!!scenarioLoading"
                @click="onRunCondition(scene.condition, scene.label)"
              >{{ scene.label }}</el-button>
            </div>
            <div v-else class="viewer-scenario-tip">查看员账号仅可查看告警与导出权限范围内的数据，无真实工况测试执行权限。</div>
          </el-card>

          <el-card v-else class="scenario-card" shadow="never">
            <template #header>
              <div class="scenario-header">
                <strong>异常场景模拟触发（仅离线测试环境显示）</strong>
                <span>仅用于仓库离线自动化测试，零 Mock 联调模式下不会显示此面板</span>
              </div>
            </template>
            <div v-if="userStore.hasPerm('control:manual')" class="scenario-buttons">
              <el-button
                v-for="scene in scenarioOptions"
                :key="scene.type"
                :type="scene.type === 'normal' ? 'success' : scene.type === 'reconnect_test' ? 'primary' : 'danger'"
                :plain="scene.type !== 'normal'"
                size="small"
                :data-testid="'scene-' + scene.type"
                :disabled="!!scenarioLoading"
                @click="onRunScenario(scene.type, scene.label)"
              >{{ scene.label }}</el-button>
            </div>
            <div v-else class="viewer-scenario-tip">查看员账号仅可查看告警与导出权限范围内的数据，无异常场景注入权限。</div>
          </el-card>
        </el-tab-pane>

        <el-tab-pane label="操作与任务日志" name="logs">
          <div class="logs-toolbar">
            <div class="filter-controls">
              <el-button @click="logStore.loadServerLogs()">同步车端日志</el-button>
              <el-input
                v-model="logKeyword"
                placeholder="搜索指令类型/参数/结果"
                clearable
                class="log-keyword-input"
                data-testid="log-keyword-input"
              />
              <el-select v-model="logResultFilter" placeholder="执行结果" class="result-select" data-testid="log-result-filter">
                <el-option label="全部结果" value="" />
                <el-option label="成功" value="success" />
                <el-option label="失败" value="failed" />
                <el-option label="重试中" value="retrying" />
              </el-select>
            </div>
            <div class="export-controls">
              <el-button v-hasPermi="['history:export']" data-testid="export-tasklog-csv" @click="exportTaskLogsCsv">导出日志 CSV</el-button>
              <el-button v-hasPermi="['history:export']" data-testid="export-tasklog-excel" @click="exportTaskLogsExcel">导出日志 Excel</el-button>
            </div>
          </div>

          <div class="log-summary-line">
            <span>共 {{ filteredLogs.length }} 条日志（虚拟滚动渲染，最多缓存 1500 条）</span>
            <span class="failure-log-count" data-testid="failure-log-count">失败日志记录：{{ logStore.failureLogs.length }} 条</span>
          </div>

          <div ref="logsTableWrapRef" class="virtual-table-wrap">
            <el-table-v2
              :columns="virtualColumns"
              :data="filteredLogs"
              :height="420"
              :width="tableWidth"
              :row-height="36"
              row-key="id"
            />
          </div>

          <div v-if="logStore.failureLogs.length" class="failure-preview">
            <div class="failure-title">最近失败日志</div>
            <div v-for="item in logStore.failureLogs.slice(0, 5)" :key="item.id" class="failure-item">
              <span>{{ item.time }}</span>
              <strong>{{ item.commandType }}</strong>
              <span>{{ item.message }}</span>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <el-drawer v-model="drawerVisible" title="告警规则配置" :size="drawerSize" :before-close="handleRulesBeforeClose" @open="onRulesOpen">
      <div class="rules-list">
        <div v-for="rule in alarmStore.rules" :key="rule.key" class="rule-row">
          <div class="rule-info">
            <div class="rule-name">{{ rule.label }}</div>
            <div class="rule-meta">
              {{ rule.key }} ·
              <el-tag size="small" :type="rule.severity === 'ERROR' ? 'danger' : 'warning'">{{ rule.severity }}</el-tag>
            </div>
          </div>
          <div class="rule-edit">
            <el-switch v-model="rule.enabled" />
            <el-input-number
              v-model="rule.threshold"
              :step="rule.threshold < 10 ? 0.1 : rule.key === 'offline' ? 100 : 1"
              controls-position="right"
              class="rule-number"
              data-testid="rule-threshold-input"
            />
            <span class="rule-unit">{{ rule.unit }}</span>
          </div>
        </div>
        <el-empty v-if="!alarmStore.rules.length" description="暂未加载到告警规则" />
      </div>
      <template #footer>
        <el-button data-testid="cancel-rules-btn" @click.stop="closeRulesDrawer">取消</el-button>
        <el-button
          v-hasPermi="['alarm:rule']"
          type="primary"
          data-testid="save-rules-btn"
          @click="alarmStore.saveRules()"
        >保存规则</el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import AlarmTable from '@/components/alarm/AlarmTable.vue'
import { useAlarmStore } from '@/pinia/alarm'
import { useLogStore } from '@/pinia/log'
import { useUserStore } from '@/pinia/user'
import type { MonitorAlarmVO } from '@/api/alarm'
import type { OperationLogEntry } from '@/types'
import { exportRowsCsv, exportRowsExcel, type ExportColumnSpec } from '@/utils/exportAll'
import { formatTime } from '@/utils/time'

defineOptions({ name: 'AlarmLogView' })

const alarmStore = useAlarmStore()
const logStore = useLogStore()
const userStore = useUserStore()

const activeTab = ref<'alarms' | 'logs'>('alarms')
const drawerVisible = ref(false)
const drawerSize = computed(() => (window.innerWidth < 520 ? '100%' : '480px'))
const scenarioLoading = ref('')

const alarmFilters = reactive({
  type: '',
  severity: '',
  ackStatus: '',
  keyword: '',
})

const alarmTypeOptions = [
  { label: '设备离线', value: 'offline' },
  { label: '电量低', value: 'low_battery' },
  { label: '车速超限', value: 'overspeed' },
  { label: '障碍物过近', value: 'obstacle_near' },
  { label: '定位丢失', value: 'loc_lost' },
  { label: '传感器异常', value: 'sensor_anomaly' },
]

const scenarioOptions = [
  { type: 'low_battery', label: '低电量告警' },
  { type: 'overspeed', label: '超速告警' },
  { type: 'obstacle_near', label: '障碍物过近' },
  { type: 'offline', label: '设备离线' },
  { type: 'loc_lost', label: '定位丢失' },
  { type: 'sensor_anomaly', label: '传感器异常' },
  { type: 'task_fail', label: '任务失败' },
  { type: 'cmd_fail', label: '指令失败重试测试' },
  { type: 'reconnect_test', label: '模拟断网重连' },
  { type: 'normal', label: '恢复正常' },
]

const filteredAlarms = computed<MonitorAlarmVO[]>(() => {
  const keyword = alarmFilters.keyword.trim().toLowerCase()
  return alarmStore.alarms.filter((item) => {
    if (alarmFilters.type && item.type !== alarmFilters.type && item.category !== alarmFilters.type) return false
    if (alarmFilters.severity && String(item.severity).toUpperCase() !== alarmFilters.severity) return false
    if (alarmFilters.ackStatus === 'acked' && !item.acked) return false
    if (alarmFilters.ackStatus === 'unacked' && item.acked) return false
    if (keyword) {
      const hay = `${item.title} ${item.message} ${item.category} ${item.type || ''} ${item.alarmId} ${item.triggerValue ?? ''}`.toLowerCase()
      if (!hay.includes(keyword)) return false
    }
    return true
  })
})

const alarmExportColumns: ExportColumnSpec[] = [
  { header: '告警编号', key: 'alarmId' },
  { header: '类型', key: 'type' },
  { header: '分类', key: 'category' },
  { header: '标题', key: 'title' },
  { header: '详情', key: 'message' },
  { header: '严重级别', key: 'severity' },
  { header: '触发值', key: 'triggerValue' },
  { header: '阈值', key: 'threshold' },
  { header: '单位', key: 'unit' },
  { header: '车辆', key: 'vehicleName' },
  { header: '确认状态', key: 'ackedText', formatter: (row: MonitorAlarmVO) => (row.acked ? '已确认' : '未确认') },
  { header: '恢复状态', key: 'recoveredText', formatter: (row: MonitorAlarmVO) => (row.recovered ? '已恢复' : '未恢复') },
  { header: '告警时间', key: 'createdAtText', formatter: (row: MonitorAlarmVO) => formatTime(row.createdAt, 'YYYY-MM-DD HH:mm:ss') },
]

async function onSearchAlarms() {
  try {
    await alarmStore.fetchAlarms()
  } catch (err: any) {
    if (!err?.__notified) ElMessage.error(err?.message || '告警查询失败，请检查设备服务连接')
  }
}

async function onAckAlarm(alarmId: string) {
  try {
    await alarmStore.ack(alarmId)
  } catch (err: any) {
    if (!err?.__notified) ElMessage.error(err?.message || '告警确认失败')
  }
}

function openRulesDrawer() {
  if (!alarmStore.rules.length) void alarmStore.fetchRules().catch(() => {})
  drawerVisible.value = true
}

function closeRulesDrawer() {
  drawerVisible.value = false
}

function handleRulesBeforeClose(done: () => void) {
  done()
}

function onRulesOpen() {
  if (!alarmStore.rules.length) void alarmStore.fetchRules().catch(() => {})
}

const isExternalMode = import.meta.env.VITE_DATA_MODE === 'external'

const conditionOptions = [
  { condition: 'overspeed_drive', label: '真实超速驱动测试' },
  { condition: 'approach_obstacle', label: '真实靠近障碍测试' },
  { condition: 'battery_drain', label: '电池快速放电测试' },
  { condition: 'env_temp_high', label: '高温环境参数测试' },
  { condition: 'sensor_offline', label: '遥测真实断流测试' },
  { condition: 'loc_lost_test', label: '定位源中断测试' },
  { condition: 'normal', label: '恢复正常物理工况' },
]

async function onRunScenario(type: string, label: string) {
  if (scenarioLoading.value) return
  scenarioLoading.value = type
  try {
    await alarmStore.runScenario(type)
    ElMessage.info(`已触发离线测试场景：${label}`)
  } catch (err: any) {
    ElMessage.error(err?.message || `场景触发失败：${label}`)
  } finally {
    scenarioLoading.value = ''
  }
}

async function onRunCondition(condition: string, label: string) {
  if (scenarioLoading.value) return
  scenarioLoading.value = condition
  try {
    const res = await alarmStore.runCondition(condition)
    if (res?.data?.inProgress) {
      ElMessage.info('断流测试正在进行中，请等待本轮自动恢复')
    } else if (condition === 'sensor_offline' && res?.code === 200) {
      ElMessage.info('已暂停真实遥测节点 5 秒：观察「设备离线」告警自动触发与恢复')
    } else {
      ElMessage.info(`已下发真实工况指令：${label}（告警将由规则引擎按真实遥测触发）`)
    }
  } catch (err: any) {
    ElMessage.error(err?.message || `工况指令下发失败：${label}`)
  } finally {
    scenarioLoading.value = ''
  }
}

function exportAlarmsCsv() {
  exportRowsCsv(`告警记录_${formatTime(Date.now(), 'YYYYMMDD_HHmmss')}.csv`, alarmExportColumns, filteredAlarms.value)
  ElMessage.success('告警 CSV 已导出')
}

async function exportAlarmsExcel() {
  try {
    await exportRowsExcel(`告警记录_${formatTime(Date.now(), 'YYYYMMDD_HHmmss')}.xlsx`, alarmExportColumns, filteredAlarms.value, '告警记录')
    ElMessage.success('告警 Excel 已导出')
  } catch {
    ElMessage.error('Excel 导出失败')
  }
}

const logKeyword = ref('')
const logResultFilter = ref('')
const logsTableWrapRef = ref<HTMLElement | null>(null)
const tableWidth = ref(1000)
let resizeObserver: ResizeObserver | null = null

const resultTextMap: Record<string, string> = { success: '成功', failed: '失败', retrying: '重试中' }

const filteredLogs = computed<Array<OperationLogEntry & { resultText: string }>>(() => {
  const keyword = logKeyword.value.trim().toLowerCase()
  return logStore.entries
    .filter((item) => {
      if (logResultFilter.value && item.result !== logResultFilter.value) return false
      if (keyword) {
        const hay = `${item.commandType} ${item.params} ${item.result} ${resultTextMap[item.result] || ''} ${item.message} ${item.username}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      return true
    })
    .map((item) => ({ ...item, resultText: resultTextMap[item.result] || item.result }))
})

const virtualColumns = [
  { key: 'time', dataKey: 'time', title: '时间', width: 168 },
  { key: 'username', dataKey: 'username', title: '操作人', width: 104 },
  { key: 'commandType', dataKey: 'commandType', title: '指令类型', width: 140 },
  { key: 'params', dataKey: 'params', title: '参数', width: 220 },
  { key: 'resultText', dataKey: 'resultText', title: '执行结果', width: 96 },
  { key: 'message', dataKey: 'message', title: '说明', width: 240 },
]

const logExportColumns: ExportColumnSpec[] = [
  { header: '时间', key: 'time' },
  { header: '操作人', key: 'username' },
  { header: '指令类型', key: 'commandType' },
  { header: '参数', key: 'params' },
  { header: '执行结果', key: 'resultText' },
  { header: '说明', key: 'message' },
]

function exportTaskLogsCsv() {
  exportRowsCsv(`操作与任务日志_${formatTime(Date.now(), 'YYYYMMDD_HHmmss')}.csv`, logExportColumns, filteredLogs.value)
  ElMessage.success('日志 CSV 已导出')
}

async function exportTaskLogsExcel() {
  try {
    await exportRowsExcel(`操作与任务日志_${formatTime(Date.now(), 'YYYYMMDD_HHmmss')}.xlsx`, logExportColumns, filteredLogs.value, '操作与任务日志')
    ElMessage.success('日志 Excel 已导出')
  } catch {
    ElMessage.error('日志 Excel 导出失败')
  }
}

onMounted(() => {
  void alarmStore.fetchAlarms().catch(() => {})
  if (!alarmStore.rules.length) void alarmStore.fetchRules().catch(() => {})
  void logStore.loadServerLogs()
  const el = logsTableWrapRef.value
  if (el) {
    tableWidth.value = Math.max(el.clientWidth || 1000, 260)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        tableWidth.value = Math.max(el.clientWidth || 1000, 260)
      })
      resizeObserver.observe(el)
    }
  }
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<style scoped lang="scss">
.alarm-log-view,
.alarm-log-card {
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.alarm-toolbar,
.logs-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 10px;
}

.filter-controls,
.export-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;

  .el-button {
    margin-left: 0;
  }
}

.filter-select {
  width: 136px;
}

.keyword-input {
  width: 240px;
  max-width: 100%;
}

.log-keyword-input {
  width: 250px;
  max-width: 100%;
}

.result-select {
  width: 130px;
}

.alarm-summary-line,
.log-summary-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: #64748b;
  margin-bottom: 10px;
}

.failure-log-count {
  color: #dc2626;
  font-weight: 700;
}

.scenario-card {
  margin-top: 16px;
}

.scenario-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;

  span {
    font-size: 12px;
    color: #64748b;
    font-weight: 400;
  }
}

.scenario-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  .el-button {
    margin-left: 0;
  }
}

.viewer-scenario-tip {
  font-size: 13px;
  color: #64748b;
}

.virtual-table-wrap {
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
}

.failure-preview {
  margin-top: 12px;
  padding: 10px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 6px;
  font-size: 12px;
  color: #7f1d1d;

  .failure-title {
    font-weight: 700;
    margin-bottom: 6px;
  }

  .failure-item {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 4px 0;
    overflow-wrap: anywhere;
  }
}

.rules-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rule-row {
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rule-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;

  .rule-name {
    font-weight: 700;
    color: #1e293b;
  }

  .rule-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: #64748b;
  }
}

.rule-edit {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;

  .rule-number {
    width: 160px;
    max-width: 100%;
  }

  .rule-unit {
    color: #64748b;
    font-size: 13px;
  }
}

@media (max-width: 767px) {
  .filter-select,
  .keyword-input,
  .log-keyword-input,
  .result-select {
    width: 100%;
  }

  .filter-controls {
    width: 100%;
  }

  .filter-controls :deep(.el-button) {
    flex: 1;
  }

  .table-scroll-wrap :deep(.el-table) {
    width: 100% !important;
  }
}
</style>
