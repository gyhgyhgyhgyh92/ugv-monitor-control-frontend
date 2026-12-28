<!-- Source: https://github.com/LeonDev1024/opentcs-plus-web (3eb5e75d9805b64e63dec9f056b99933bc66e1ab) — src/views/task/template/index.vue | License: GPL-3.0 | 说明: 基于上游源码迁移并适配 -->
<template>
  <div class="task-template-panel" data-testid="task-template-panel">
    <el-card shadow="never">
      <div class="query-toolbar">
        <el-input
          v-model="queryParams.keyword"
          placeholder="模板号或名称"
          clearable
          style="width: 220px"
          @keyup.enter="handleQuery"
        />
        <el-select
          v-model="queryParams.enabled"
          placeholder="全部状态"
          clearable
          style="width: 140px"
        >
          <el-option label="启用" :value="true" />
          <el-option label="禁用" :value="false" />
        </el-select>
        <el-button type="primary" :icon="Search" @click="handleQuery">查询</el-button>
        <el-button :icon="Refresh" @click="resetQuery">重置</el-button>
      </div>

      <div class="action-toolbar">
        <el-button
          v-hasPermi="['task:manage']"
          type="primary"
          class="tpl-add-btn"
          :icon="Plus"
          @click="handleAdd"
        >
          新增模板
        </el-button>
        <el-button
          v-hasPermi="['task:manage']"
          type="primary"
          plain
          @click="handleAdd"
        >
          保存当前编排为新模板
        </el-button>
        <el-button
          v-hasPermi="['task:manage']"
          type="success"
          plain
          :icon="Edit"
          :disabled="selectedItems.length !== 1"
          @click="handleUpdate()"
        >
          修改
        </el-button>
        <el-button
          v-hasPermi="['task:manage']"
          type="danger"
          plain
          :icon="Delete"
          :disabled="!selectedItems.length"
          @click="handleDelete()"
        >
          删除
        </el-button>
        <el-button
          v-hasPermi="['task:manage']"
          plain
          :disabled="!selectedItems.length"
          @click="changeSelectedStatus(true)"
        >
          批量启用
        </el-button>
        <el-button
          v-hasPermi="['task:manage']"
          plain
          :disabled="!selectedItems.length"
          @click="changeSelectedStatus(false)"
        >
          批量禁用
        </el-button>
      </div>

      <el-table
        v-loading="loading"
        :data="templateList"
        border
        row-key="id"
        @selection-change="handleSelectionChange"
      >
        <el-table-column type="selection" width="50" align="center" />
        <el-table-column prop="code" label="模板号" min-width="120" show-overflow-tooltip />
        <el-table-column prop="name" label="模板名称" min-width="150" show-overflow-tooltip />
        <el-table-column label="起终点" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.sourcePoint || '-' }} → {{ row.destPoint || '-' }}
          </template>
        </el-table-column>
        <el-table-column label="任务流程" min-width="220">
          <template #default="{ row }">
            <div>{{ row.steps?.length || 0 }} 步</div>
            <div class="step-summary">{{ stepsSummary(row.steps) }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="priority" label="优先级" width="80" align="center">
          <template #default="{ row }">
            {{ row.priority ?? 0 }}
          </template>
        </el-table-column>
        <el-table-column label="启停" width="90" align="center">
          <template #default="{ row }">
            <el-switch
              :model-value="row.enabled"
              @change="handleStatusChange(row, $event)"
            />
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="120" show-overflow-tooltip />
        <el-table-column label="更新时间" width="170" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.updateTime || row.createTime || '-' }}
          </template>
        </el-table-column>
        <el-table-column label="操作" width="290" fixed="right" align="center">
          <template #default="{ row }">
            <el-button
              link
              type="primary"
              class="tpl-load-btn"
              @click="handleLoadToChain(row)"
            >
              加载到编排
            </el-button>
            <el-button
              link
              type="success"
              class="tpl-dispatch-btn"
              :disabled="disabled || !row.enabled || !(row.steps && row.steps.length)"
              :title="!(row.steps && row.steps.length) ? '请先编辑模板并配置任务步骤' : ''"
              @click="emit('dispatch', row)"
            >
              下发任务
            </el-button>
            <el-button
              v-hasPermi="['task:manage']"
              link
              type="primary"
              class="tpl-edit-btn"
              @click="handleUpdate(row)"
            >
              编辑
            </el-button>
            <el-button
              v-hasPermi="['task:manage']"
              link
              type="danger"
              class="tpl-del-btn"
              @click="handleDelete(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-wrap">
        <el-pagination
          v-model:current-page="queryParams.pageNum"
          v-model:page-size="queryParams.pageSize"
          :total="total"
          :page-sizes="[10, 20, 50, 100]"
          layout="total, prev, pager, next, sizes"
          background
          @current-change="handleCurrentChange"
          @size-change="handleSizeChange"
        />
      </div>
    </el-card>

    <el-dialog
      v-model="dialogVisible"
      :title="editing ? '编辑任务模板' : '新增任务模板'"
      width="640px"
      align-center
      destroy-on-close
      append-to-body
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px">
        <el-form-item label="模板号" prop="code">
          <el-input v-model="form.code" placeholder="请输入模板号" maxlength="64" />
        </el-form-item>
        <el-form-item label="模板名称" prop="name">
          <el-input v-model="form.name" placeholder="请输入模板名称" maxlength="100" />
        </el-form-item>
        <el-form-item label="起点" prop="sourcePoint">
          <el-select
            v-model="form.sourcePoint"
            placeholder="请选择或输入起点"
            filterable
            allow-create
            default-first-option
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="point in pointOptions"
              :key="'src-' + point.pointId"
              :label="point.name"
              :value="point.pointId"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="终点" prop="destPoint">
          <el-select
            v-model="form.destPoint"
            placeholder="请选择或输入终点"
            filterable
            allow-create
            default-first-option
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="point in pointOptions"
              :key="'dst-' + point.pointId"
              :label="point.name"
              :value="point.pointId"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="优先级" prop="priority">
          <el-input-number v-model="form.priority" :min="0" :max="9999" />
        </el-form-item>
        <el-form-item label="启用状态" prop="enabled">
          <el-switch v-model="form.enabled" active-text="启用" inactive-text="禁用" />
        </el-form-item>
        <el-form-item label="备注" prop="remark">
          <el-input v-model="form.remark" type="textarea" :rows="2" maxlength="200" />
        </el-form-item>
        <el-form-item label="任务步骤">
          <div class="steps-editor">
            <div class="steps-actions">
              <el-button
                size="small"
                class="tpl-fill-steps-btn"
                :disabled="!props.currentSteps.length"
                @click="fillStepsFromCurrent"
              >
                使用当前编排步骤
              </el-button>
              <el-button
                size="small"
                :disabled="!(form.steps && form.steps.length)"
                @click="form.steps = []"
              >
                清空模板步骤
              </el-button>
            </div>
            <ul v-if="form.steps && form.steps.length" class="steps-list">
              <li v-for="(step, index) in form.steps" :key="step.id || index" class="step-item">
                <span class="step-label">{{ index + 1 }}. {{ stepTypeLabel(step.type) }}</span>
                <span class="step-btns">
                  <el-button link size="small" :disabled="index === 0" @click="moveStep(index, -1)">
                    上移
                  </el-button>
                  <el-button
                    link
                    size="small"
                    :disabled="index === (form.steps?.length || 0) - 1"
                    @click="moveStep(index, 1)"
                  >
                    下移
                  </el-button>
                  <el-button link type="danger" size="small" @click="removeStep(index)">
                    删除
                  </el-button>
                </span>
              </li>
            </ul>
            <div v-else class="steps-empty">暂无步骤，可从当前编排导入或保存后补充</div>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取 消</el-button>
        <el-button
          type="primary"
          class="tpl-dialog-save-btn"
          :loading="buttonLoading"
          @click="submitForm"
        >
          保 存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Delete, Edit, Plus, Refresh, Search } from '@element-plus/icons-vue'
import {
  addTaskTemplate,
  changeTaskTemplateStatus,
  delTaskTemplate,
  getTaskTemplate,
  listTaskTemplate,
  updateTaskTemplate
} from '@/api/task/template'
import type { TaskTemplateForm, TaskTemplateVO } from '@/api/task/template/types'
import type { TaskNode } from '@/types/index'

interface Props {
  currentSteps?: TaskNode[]
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  currentSteps: () => [],
  disabled: false
})

const emit = defineEmits<{
  (e: 'apply-steps', payload: { steps: TaskNode[]; template: TaskTemplateVO }): void
  (e: 'dispatch', template: TaskTemplateVO): void
}>()

const STEP_TYPE_LABELS: Record<string, string> = {
  nav: '导航',
  avoid: '避障',
  park: '停车',
  photo: '拍照',
  charge: '充电',
  wait: '等待',
  robot: '动作'
}

const pointOptions = [
  { pointId: 'P1', name: 'A(出发区)' },
  { pointId: 'P2', name: 'B(北侧巡检点)' },
  { pointId: 'P3', name: 'C(南侧巡检点)' },
  { pointId: 'P4', name: '充电区' }
]

const templateList = ref<TaskTemplateVO[]>([])
const selectedItems = ref<TaskTemplateVO[]>([])
const loading = ref(false)
const total = ref(0)
const buttonLoading = ref(false)
const dialogVisible = ref(false)
const editing = ref(false)
const formRef = ref<FormInstance>()

const queryParams = reactive<{
  pageNum: number
  pageSize: number
  keyword?: string
  enabled?: boolean
}>({
  pageNum: 1,
  pageSize: 10,
  keyword: undefined,
  enabled: undefined
})

const form = ref<TaskTemplateForm>({ steps: [] })
const rules: FormRules = {
  name: [{ required: true, message: '请输入模板名称', trigger: 'blur' }]
}

function stepTypeLabel(type: string): string {
  return STEP_TYPE_LABELS[type] || type
}

function stepsSummary(steps?: TaskNode[]): string {
  if (!steps || !steps.length) return '未配置步骤'
  return steps.map((item) => stepTypeLabel(item.type)).join(' → ')
}

function cloneSteps(steps?: TaskNode[]): TaskNode[] {
  return steps ? JSON.parse(JSON.stringify(steps)) : []
}

function handleStatusChange(row: TaskTemplateVO, val: string | number | boolean) {
  handleSwitchStatus(row, Boolean(val))
}

async function handleSwitchStatus(row: TaskTemplateVO, enabled: boolean) {
  try {
    await changeTaskTemplateStatus({ id: row.id, enabled })
    row.enabled = enabled
    ElMessage.success(enabled ? '模板已启用' : '模板已禁用')
  } catch {
    // 失败由请求拦截器统一提示，开关回退为原状态
  }
}

async function getList() {
  loading.value = true
  try {
    const params: Record<string, any> = {
      pageNum: queryParams.pageNum,
      pageSize: queryParams.pageSize
    }
    if (queryParams.keyword) params.keyword = queryParams.keyword
    if (typeof queryParams.enabled === 'boolean') params.enabled = queryParams.enabled
    const res: any = await listTaskTemplate(params)
    const rows = res?.rows || (Array.isArray(res?.data) ? res.data : []) || []
    templateList.value = rows
    total.value = Number(res?.total ?? rows.length)
  } catch {
    // 请求失败保留已有列表，错误提示由拦截器统一处理
  } finally {
    loading.value = false
  }
}

function handleQuery() {
  queryParams.pageNum = 1
  getList()
}

function resetQuery() {
  queryParams.keyword = undefined
  queryParams.enabled = undefined
  handleQuery()
}

function handleCurrentChange() {
  getList()
}

function handleSizeChange() {
  queryParams.pageNum = 1
  getList()
}

function handleSelectionChange(selection: TaskTemplateVO[]) {
  selectedItems.value = selection
}

function handleAdd() {
  form.value = {
    id: undefined,
    code: 'TPL_' + Date.now().toString(36).slice(-6).toUpperCase(),
    name: '',
    sourcePoint: 'P1',
    destPoint: 'P2',
    priority: 0,
    enabled: true,
    remark: '',
    steps: cloneSteps(props.currentSteps)
  }
  editing.value = false
  dialogVisible.value = true
}

async function handleUpdate(row?: TaskTemplateVO) {
  const target = row || selectedItems.value[0]
  if (!target) {
    ElMessage.warning('请选择要修改的任务模板')
    return
  }
  try {
    const res: any = await getTaskTemplate(target.id)
    const detail = res?.data || target
    form.value = {
      ...detail,
      steps: cloneSteps(detail.steps || target.steps)
    }
    editing.value = true
    dialogVisible.value = true
  } catch {
    // 详情加载失败不打开脏数据弹窗
  }
}

function fillStepsFromCurrent() {
  form.value.steps = cloneSteps(props.currentSteps)
}

function moveStep(index: number, direction: number) {
  const list = [...(form.value.steps || [])]
  const targetIndex = index + direction
  if (targetIndex < 0 || targetIndex >= list.length) return
  const [item] = list.splice(index, 1)
  list.splice(targetIndex, 0, item)
  form.value.steps = list
}

function removeStep(index: number) {
  const list = [...(form.value.steps || [])]
  list.splice(index, 1)
  form.value.steps = list
}

function handleLoadToChain(row: TaskTemplateVO) {
  emit('apply-steps', { steps: cloneSteps(row.steps), template: row })
}

async function submitForm() {
  if (formRef.value) {
    try {
      await formRef.value.validate()
    } catch {
      return
    }
  }
  buttonLoading.value = true
  try {
    const payload: TaskTemplateForm = {
      ...form.value,
      steps: cloneSteps(form.value.steps)
    }
    if (editing.value && payload.id != null) {
      await updateTaskTemplate(payload)
    } else {
      await addTaskTemplate(payload)
    }
    ElMessage.success('保存成功')
    dialogVisible.value = false
    await getList()
  } catch {
    // 接口错误由请求拦截器提示
  } finally {
    buttonLoading.value = false
  }
}

async function handleDelete(row?: TaskTemplateVO) {
  const targetIds = row ? [row.id] : selectedItems.value.map((item) => item.id)
  if (!targetIds.length) {
    ElMessage.warning('请选择要删除的任务模板')
    return
  }
  const confirmed = await ElMessageBox.confirm('是否确认删除选中的任务模板？', '提示', {
    type: 'warning',
    confirmButtonText: '确定',
    cancelButtonText: '取消'
  }).catch(() => null)
  if (!confirmed) return
  try {
    await Promise.all(targetIds.map((id) => delTaskTemplate(id)))
    ElMessage.success('删除成功')
    await getList()
  } catch {
    // 接口错误由请求拦截器提示
  }
}

async function changeSelectedStatus(enabled: boolean) {
  const targets = selectedItems.value.filter((item) => item.enabled !== enabled)
  if (!targets.length) {
    ElMessage.warning(`所选模板均已${enabled ? '启用' : '禁用'}`)
    return
  }
  const confirmed = await ElMessageBox.confirm(`确认${enabled ? '启用' : '禁用'}选中的任务模板？`, '提示', {
    type: 'warning'
  }).catch(() => null)
  if (!confirmed) return
  try {
    await Promise.all(targets.map((item) => changeTaskTemplateStatus({ id: item.id, enabled })))
    ElMessage.success('操作成功')
    await getList()
  } catch {
    // 接口错误由请求拦截器提示
  }
}

onMounted(() => {
  getList()
})

defineExpose({ getList })
</script>

<style scoped>
.query-toolbar,
.action-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.step-summary {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.pagination-wrap {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}

.steps-editor {
  width: 100%;
}

.steps-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.steps-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 2px 0;
}

.steps-empty {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
