<template>
  <div class="login-layout">
    <div class="login-shell">
      <div class="login-brand">
        <div class="brand-badge">UGV · SLAM · HLS</div>
        <h1>无人车实时监控与任务控制系统</h1>
        <p>课程设计 · Vue3 + TypeScript</p>
      </div>
      <router-view />
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'LoginLayout' })
</script>

<style scoped lang="scss">
.login-layout {
  min-height: 100vh;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  box-sizing: border-box;
  background:
    radial-gradient(circle at 20% 20%, rgba(56, 189, 248, 0.24), transparent 38%),
    radial-gradient(circle at 80% 80%, rgba(37, 99, 235, 0.28), transparent 40%),
    linear-gradient(135deg, #0f172a 0%, #1e3a8a 52%, #0f172a 100%);
}

.login-shell {
  width: 460px;
  max-width: 100%;
}

.login-brand {
  text-align: center;
  color: #fff;
  margin-bottom: 22px;

  .brand-badge {
    display: inline-block;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 12px;
    letter-spacing: 2px;
    background: rgba(56, 189, 248, 0.18);
    border: 1px solid rgba(125, 211, 252, 0.35);
    color: #bae6fd;
    margin-bottom: 14px;
  }

  h1 {
    font-size: 26px;
    line-height: 1.4;
    margin-bottom: 8px;
    letter-spacing: 1px;
  }

  p {
    color: #cbd5e1;
    font-size: 14px;
  }
}

@media (max-width: 767px) {
  .login-layout {
    padding: 20px 0;
  }

  .login-shell {
    width: 92%;
  }

  .login-brand h1 {
    font-size: 21px;
  }
}
</style>
