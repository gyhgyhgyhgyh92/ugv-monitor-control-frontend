<template>
  <div class="error-page" data-testid="notfound-page">
    <el-card shadow="never" class="error-card">
      <div class="code">404</div>
      <h2>页面不存在</h2>
      <p>您访问的页面地址不存在或已被移除，请检查链接或返回实时监控页面。</p>
      <el-button type="primary" @click="$router.push('/monitor')">返回实时监控</el-button>
    </el-card>
  </div>
</template>

<script setup lang="ts">
/** 404 页面：提示路径不存在并引导用户返回实时监控。 */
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
  color: #2563eb;
}

p {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin-bottom: 20px;
}
</style>
