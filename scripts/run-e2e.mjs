import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMockServer } from '../mock-server/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const mode = process.argv[2] || 'prod' // prod | dev | spec
const extraSpecs = process.argv.slice(3)

fs.mkdirSync(path.join(rootDir, 'test-results'), { recursive: true })
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugv-e2e-data-'))

const mock = await createMockServer({ dataDir: tmpDataDir })
await mock.start()
// 预置一张带 JPEG SOI 魔数的测试图片供 dev 代理 /history-photos 断言（验证代理到后端而非 SPA HTML）
const probePhotosDir = path.join(tmpDataDir, 'photos')
fs.mkdirSync(probePhotosDir, { recursive: true })
fs.writeFileSync(path.join(probePhotosDir, 'probe_dev.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(256, 0x11), Buffer.from([0xff, 0xd9])]))
await new Promise((r) => setTimeout(r, 600))

let viteProc = null
let viteLogStream = null

// E2E 断言默认 Leaflet 离线底图与本地 Mock 模式；覆盖本机 .env.local 中的高德 Key 和 external 联调配置，保证离线确定性
const offlineMapEnv = {
  VITE_MAP_PROVIDER: 'leaflet',
  VITE_AMAP_KEY: '',
  VITE_AMAP_SECURITY_CODE: '',
  VITE_DATA_MODE: 'mock',
  VITE_ROSBRIDGE_URL: '',
  VITE_API_BASE_URL: '',
}

function runOfflineBuild() {
  console.log('[run-e2e] 使用离线 Leaflet 配置构建 dist（不修改 .env.local）')
  const res = spawnSync(process.execPath, [path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, ...offlineMapEnv },
  })
  if (res.status !== 0) throw new Error(`E2E 离线 dist 构建失败（exitCode=${res.status}）`)
}

function runPlaywright(envExtra, cliArgs) {
  return new Promise((resolve) => {
    const cliPath = path.join(rootDir, 'node_modules', '@playwright', 'test', 'cli.js')
    const proc = spawn(process.execPath, [cliPath, ...cliArgs], {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        NO_PROXY: `127.0.0.1,localhost,${process.env.NO_PROXY || ''}`,
        E2E_REPORT_FILE: mode === 'dev' ? 'test-results/e2e-dev-results.json' : mode === 'spec' ? 'test-results/e2e-spec-results.json' : 'test-results/e2e-results.json',
        ...envExtra,
      },
    })
    proc.on('close', (code) => resolve(code ?? 1))
    proc.on('error', () => resolve(1))
  })
}

function killTree(proc) {
  if (!proc || !proc.pid || proc.exitCode !== null) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      proc.kill('SIGTERM')
    }
  } catch {
    // ignore
  }
}

let exitCode = 0
try {
  if (mode === 'dev') {
    const logPath = path.join(rootDir, 'test-results', 'vite-dev.log')
    viteLogStream = fs.createWriteStream(logPath)
    viteProc = spawn(process.execPath, [path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', ...offlineMapEnv },
    })
    viteProc.stdout.pipe(viteLogStream)
    viteProc.stderr.pipe(viteLogStream)

    // 等待 Vite 5173 可访问
    let ready = false
    for (let i = 0; i < 120; i++) {
      try {
        const r = await fetch('http://127.0.0.1:5173/login')
        if (r.status === 200) { ready = true; break }
      } catch {
        // not ready yet
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    if (!ready) throw new Error('Vite 开发服务器未能在限定时间内启动（见 test-results/vite-dev.log）')
    exitCode = await runPlaywright({ E2E_BASE_URL: 'http://127.0.0.1:5173' }, ['test', 'dev-mode.spec.ts'])
  } else if (mode === 'spec') {
    runOfflineBuild()
    exitCode = await runPlaywright({ E2E_BASE_URL: 'http://127.0.0.1:3001' }, ['test', ...extraSpecs])
  } else {
    runOfflineBuild()
    exitCode = await runPlaywright({ E2E_BASE_URL: 'http://127.0.0.1:3001' }, [
      'test',
      'auth-rbac.spec.ts',
      'monitor-perception.spec.ts',
      'control-task.spec.ts',
      'alarms-fault.spec.ts',
      'history-export-video.spec.ts',
      'responsive.spec.ts',
      'map-library-slam.spec.ts',
    ])
  }
} catch (err) {
  console.error('E2E runner error:', err)
  exitCode = 1
} finally {
  if (viteProc) killTree(viteProc)
  if (viteLogStream) viteLogStream.end()
  await mock.stop().catch(() => {})
  await new Promise((r) => setTimeout(r, 500))
  try {
    fs.rmSync(tmpDataDir, { recursive: true, force: true })
  } catch {
    // ignore cleanup lock
  }
}
console.log(`E2E_FINISHED exitCode=${exitCode}`)
process.exit(exitCode)
