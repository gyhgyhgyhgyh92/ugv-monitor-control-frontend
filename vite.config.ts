import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver, VantResolver } from 'unplugin-vue-components/resolvers'

/** 解析开发/预览 API 代理目标：显式 VITE_DEV_PROXY_TARGET 优先；external 模式默认连 VITE_ROSBRIDGE_URL 所在 VM 的 3001，避免误连本机 Mock。 */
export function resolveDevProxyTarget(env: Record<string, string | undefined>): string {
  if (env.VITE_DEV_PROXY_TARGET) return env.VITE_DEV_PROXY_TARGET
  if (env.VITE_DATA_MODE === 'external') {
    try {
      const u = new URL(env.VITE_ROSBRIDGE_URL || '')
      if (u.hostname && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return `http://${u.hostname}:3001`
    } catch { /* 地址无效时走下方回退 */ }
  }
  return 'http://localhost:3001'
}

export default defineConfig(({ mode }) => {
  // process.env 中的显式 VITE_*（如 run-e2e.mjs 离线隔离注入）优先级高于 .env.local，保证离线回归不被本机联调配置污染
  const env: Record<string, string | undefined> = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const proxyTarget = resolveDevProxyTarget(env)
  const proxy = {
    '/api': { target: proxyTarget, changeOrigin: true, ws: true },
    '/hls': { target: proxyTarget, changeOrigin: true },
    '/history-photos': { target: proxyTarget, changeOrigin: true },
  }
  return {
    plugins: [
      vue(),
      Components({
        dts: false,
        resolvers: [ElementPlusResolver(), VantResolver()],
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    css: {
      preprocessorOptions: {
        scss: {
          additionalData: '@use "@/styles/variables" as *;\n',
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-echarts': ['echarts'],
            'vendor-hls': ['hls.js'],
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy,
    },
    preview: {
      proxy,
    },
  }
})
