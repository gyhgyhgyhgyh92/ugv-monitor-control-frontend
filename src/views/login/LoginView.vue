<template>
  <div class="login-view">
    <el-card class="login-card" data-testid="login-card" shadow="always">
      <template #header>
        <div class="card-header">
          <span>账号登录</span>
          <el-tag size="small" type="info">三级权限角色</el-tag>
        </div>
      </template>

      <el-form :model="form" label-position="top" @submit.prevent="onSubmit">
        <el-form-item label="登录账号">
          <el-input v-model="form.username" data-testid="login-username" placeholder="请输入账号" autocomplete="username" />
        </el-form-item>
        <el-form-item label="登录密码">
          <el-input
            v-model="form.password"
            type="password"
            show-password
            data-testid="login-password"
            placeholder="请输入密码"
            autocomplete="current-password"
            @keyup.enter="onSubmit"
          />
        </el-form-item>
        <div class="remember-row">
          <el-checkbox v-model="remember">记住登录状态</el-checkbox>
          <span class="remember-tip">仅保存访问令牌，不保存密码</span>
        </div>
        <el-button
          type="primary"
          native-type="submit"
          :loading="loading"
          data-testid="login-submit"
          size="large"
          style="width: 100%"
        >登录</el-button>
      </el-form>

      <div class="demo-accounts">
        <div class="demo-title">演示账号与权限说明</div>
        <div v-for="item in demoAccounts" :key="item.username" class="demo-row">
          <div class="demo-info">
            <strong>{{ item.role }}</strong>
            <code>{{ item.username }} / {{ item.password }}</code>
            <span>{{ item.desc }}</span>
          </div>
          <el-button
            link
            type="primary"
            :data-testid="'demo-fill-' + item.username"
            @click="fillAccount(item.username, item.password)"
          >一键填入</el-button>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import router from '@/router'
import { useUserStore } from '@/pinia/user'
import { removeToken } from '@/utils/auth'

defineOptions({ name: 'LoginView' })

const route = useRoute()
const userStore = useUserStore()

function readRememberFlag(): boolean {
  try {
    return localStorage.getItem('ugv_remember') !== 'false'
  } catch {
    return true
  }
}

const form = reactive({ username: 'admin', password: '' })
const remember = ref(readRememberFlag())
const loading = ref(false)

const demoAccounts = [
  { username: 'admin', password: 'admin123', role: '管理员', desc: '全部监控、控制、规则、导出与用户权限' },
  { username: 'operator', password: 'operator123', role: '操作员', desc: '监控、手动控制、任务下发、告警确认与导出' },
  { username: 'viewer', password: 'viewer123', role: '查看员', desc: '仅实时监控、感知查看与历史回放' },
]

function fillAccount(username: string, password: string) {
  form.username = username
  form.password = password
}

/** 提交登录；仅在勾选记住登录状态时保留本地 Token，绝不持久化密码。 */
async function onSubmit() {
  if (loading.value) return
  if (!form.username.trim() || !form.password) {
    ElMessage.warning('请输入账号和密码')
    return
  }
  loading.value = true
  try {
    await userStore.login({ username: form.username.trim(), password: form.password, rememberMe: remember.value })
    try {
      localStorage.setItem('ugv_remember', String(remember.value))
      if (!remember.value) removeToken()
    } catch {
      // 浏览器禁用本地存储时不影响本次内存会话登录
    }
    ElMessage.success('登录成功')
    await router.push(String(route.query.redirect || '/monitor'))
  } catch (err: any) {
    ElMessage.error(err?.message || '登录失败')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped lang="scss">
.login-view {
  width: 100%;
}

.login-card {
  width: 100%;
  border-radius: 12px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 18px;
  font-weight: 700;
}

.remember-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: -4px 0 16px;

  .remember-tip {
    font-size: 12px;
    color: #64748b;
  }
}

.demo-accounts {
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px dashed #cbd5e1;

  .demo-title {
    font-size: 13px;
    font-weight: 700;
    color: #475569;
    margin-bottom: 10px;
  }
}

.demo-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #f8fafc;
  margin-bottom: 8px;

  &:last-child {
    margin-bottom: 0;
  }
}

.demo-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 12px;
  color: #64748b;

  strong {
    color: #1e293b;
    font-size: 13px;
  }

  code {
    color: #1d4ed8;
    font-weight: 600;
    word-break: break-all;
  }
}
</style>
