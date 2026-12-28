<template>
  <div class="error-page" data-testid="forbidden-page">
    <el-card shadow="never" class="error-card">
      <div class="code">403</div>
      <h2>无权限访问</h2>
      <p>当前角色（{{ rolesText }}）无权限访问该页面，请切换到有权限的账号或返回实时监控。</p>
      <el-button type="primary" @click="$router.push('/monitor')">返回实时监控</el-button>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useUserStore } from '@/pinia/user'

const userStore = useUserStore()
const rolesText = computed(() => (userStore.roles.length ? userStore.roles.join('、') : '未知'))
</script>

<style scoped lang="scss">
.error-page {
  min-height: 60vh;
  display: flex;
  align-items: center;
  justify-content: center;
}

.error-card {
  width: 420px;
  max-width: 92vw;
  text-align: center;
  padding: 16px;
}

.code {
  font-size: 56px;
  font-weight: 800;
  color: #ef4444;
}

p {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin-bottom: 20px;
}
</style>
