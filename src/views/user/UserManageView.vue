<template>
  <div class="user-manage-view">
    <el-card shadow="never" class="matrix-card">
      <template #header><span>角色权限矩阵说明</span></template>
      <el-table :data="roleMatrix" border size="small">
        <el-table-column prop="roleName" label="角色" width="120" />
        <el-table-column prop="summary" label="权限范围概述" width="240" />
        <el-table-column prop="details" label="具体权限项" min-width="360" />
      </el-table>
    </el-card>

    <el-card shadow="never" class="users-card">
      <template #header>
        <div class="card-header">
          <span>用户与角色权限管理</span>
          <el-button size="small" @click="loadUsers">刷新列表</el-button>
        </div>
      </template>
      <div class="tip-text">修改角色立即写入后端并持久化；若将某管理员改为非管理员，请确保至少保留一名可用管理员账号。</div>
      <el-table :data="users" v-loading="loading" border data-testid="user-table">
        <el-table-column prop="userId" label="用户 ID" width="100" />
        <el-table-column prop="userName" label="账号" min-width="130" />
        <el-table-column prop="nickName" label="昵称" min-width="130" />
        <el-table-column label="当前角色" width="130">
          <template #default="{ row }">
            <el-tag :type="row.role === 'admin' ? 'danger' : row.role === 'operator' ? 'warning' : 'info'">
              {{ roleNames[row.role] || row.role }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="修改角色" min-width="180">
          <template #default="{ row }">
            <el-select v-model="row.role" @change="(val: string) => onRoleChange(row, val)">
              <el-option v-for="(label, key) in roleNames" :key="key" :label="label" :value="key" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="100" />
      </el-table>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getUserList, updateUserRole } from '@/api/user'
import { ROLE_NAMES } from '@/utils/permission'

interface UserRow {
  userId: string | number
  userName: string
  nickName: string
  role: string
  status?: string
}

const roleNames: Record<string, string> = ROLE_NAMES
const roleMatrix = [
  { roleName: '管理员', summary: '全部功能权限', details: '实时监控、手动控制、任务管理、告警确认与规则配置、历史回放与导出、用户与角色管理' },
  { roleName: '操作员', summary: '监控 + 手动控制 + 任务控制 + 告警确认与导出', details: '实时监控查看、手动控制与急停、任务编排与模板管理、告警确认、历史查看与数据导出' },
  { roleName: '查看员', summary: '仅监控查看', details: '实时监控与视频查看、历史轨迹与回放查看（无手动控制、任务下发、数据导出与用户管理权限）' },
]

const users = ref<UserRow[]>([])
const loading = ref(false)
/** 记录已确认落库的角色，接口失败时回滚 select 显示值。 */
const savedRoles = new Map<string, string>()

async function loadUsers() {
  loading.value = true
  try {
    const res: any = await getUserList()
    const rows: UserRow[] = Array.isArray(res?.data) ? res.data : []
    users.value = rows.map((u) => ({ ...u }))
    savedRoles.clear()
    for (const u of users.value) savedRoles.set(String(u.userId), u.role)
  } catch (e: any) {
    if (!e?.__notified) ElMessage.error(e?.message || '获取用户列表失败')
  } finally {
    loading.value = false
  }
}

/** 修改用户角色：校验后端 code，成功刷新列表并提示，失败回滚到修改前角色。 */
async function onRoleChange(row: UserRow, val: string) {
  const key = String(row.userId)
  const prev = savedRoles.get(key) || row.role
  try {
    const res: any = await updateUserRole(row.userId, val)
    if (res?.code === 200) {
      savedRoles.set(key, val)
      ElMessage.success('角色已更新')
      await loadUsers()
    } else {
      row.role = prev
      ElMessage.error(res?.msg || '角色更新失败')
    }
  } catch (e: any) {
    row.role = prev
    if (!e?.__notified) ElMessage.error(e?.message || '角色更新失败，请重试')
  }
}

onMounted(loadUsers)
</script>

<style scoped lang="scss">
.matrix-card {
  margin-bottom: 16px;
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
}

.tip-text {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 10px;
}
</style>
