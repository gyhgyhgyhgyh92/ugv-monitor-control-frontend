import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { ElMessage } from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import 'vant/lib/index.css'
import App from './App.vue'
import router from './router'
import { setupPermissionDirectives } from './directives/permission'
import { useTheme } from '@/composables/useTheme'
import './styles/global.scss'
import './styles/responsive.scss'

const app = createApp(App)
const pinia = createPinia()

let lastErrorToast = 0
app.config.errorHandler = (err, _instance, info) => {
  console.error('[Global ErrorHandler]', info, err)
  const now = Date.now()
  if (now - lastErrorToast > 3000) {
    lastErrorToast = now
    ElMessage.error('界面组件出现异常，已自动隔离保护，其他功能可继续使用')
  }
}

// 初始主题必须在挂载前应用，保证主体 SCSS 变量（CSS 自定义属性）立即可用
const theme = useTheme()
theme.initTheme()

app.use(pinia)
app.use(router)
setupPermissionDirectives(app)
app.mount('#app')
