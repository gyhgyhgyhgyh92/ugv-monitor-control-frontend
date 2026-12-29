import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { startLocationBridgeProcess } from './local-location-bridge.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

// 与 Vite 一致的读取优先级：process.env 显式 VITE_* 覆盖 .env.local（run-e2e 注入 mock 时仍走本机 Mock）
const env = { ...loadEnv(process.env.NODE_ENV || 'development', rootDir, ''), ...process.env }
const isExternal = env.VITE_DATA_MODE === 'external'

if (!isExternal) {
  const hlsMaster = path.join(rootDir, 'mock-server', 'media', 'hls', 'front', 'index.m3u8')
  if (!fs.existsSync(hlsMaster)) {
    console.log('[dev] 本地 HLS 素材不存在，先用 ffmpeg 生成...')
    const gen = spawnSync(process.execPath, [path.join(__dirname, 'generate-hls.mjs')], { stdio: 'inherit' })
    if (gen.status !== 0) {
      console.error('[dev] HLS 素材生成失败，请检查 ffmpeg 是否可用')
      process.exit(1)
    }
  }
}

const children = []
const locationBridge = startLocationBridgeProcess()
function runChild(label, command, args) {
  const child = spawn(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, NO_PROXY: `localhost,127.0.0.1,${process.env.NO_PROXY || ''}` },
  })
  child.on('exit', (code) => {
    console.log(`[dev] ${label} 已退出，code=${code}`)
    shutdown(code ?? 0)
  })
  children.push(child)
  return child
}

let shuttingDown = false
function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  locationBridge.stop()
  for (const child of children) {
    if (!child.killed && child.pid) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
        } else {
          child.kill('SIGTERM')
        }
      } catch {
        // 忽略已退出进程
      }
    }
  }
  setTimeout(() => process.exit(code), 300).unref()
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

if (isExternal) {
  console.log(`[dev] external 零 Mock 模式：不启动本机 Mock（未拉起 3001/9090 模拟服务），ROS 直连 ${env.VITE_ROSBRIDGE_URL || '配置项未设'}，REST 由 Vite 代理到 VM 后端`)
} else {
  runChild('Mock车端服务', process.execPath, [path.join(rootDir, 'mock-server', 'index.js')])
}
runChild('Vite开发服务器', process.execPath, [path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')])
