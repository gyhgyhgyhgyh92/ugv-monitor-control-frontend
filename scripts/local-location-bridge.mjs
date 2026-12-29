#!/usr/bin/env node
/**
 * Windows 本机精确定位小助手（零 npm 依赖）。
 * 通过 Windows PowerShell 5.1 调用系统 WinRT Geolocator（Wi-Fi/GNSS 定位服务），
 * 以 HTTP JSON 提供给本机网页读取（不弹浏览器定位权限框、不要求 HTTPS）。
 *
 * 用法：
 *   node scripts/local-location-bridge.mjs            # 启动后台常驻 HTTP 服务（默认 192.168.88.1:18765）
 *   node scripts/local-location-bridge.mjs --once     # 执行一次定位并把 JSON 打到 stdout（自检用）
 */
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PORT = Number(process.env.LOCAL_LOCATOR_PORT || 18765)
const CACHE_TTL_MS = 20000
// 连续超过 IDLE_SLEEP_MS（默认 20s）没有任何网页心跳/位置请求，即判定无网页打开并进入休眠（停止定位查询，进程保留）
const IDLE_SLEEP_MS = Number(process.env.LOCAL_LOCATOR_IDLE_MS || 20000)
let lastActiveAt = 0
let queryCount = 0

function touchActive() {
  lastActiveAt = Date.now()
}

function isSleeping() {
  return !lastActiveAt || Date.now() - lastActiveAt > IDLE_SLEEP_MS
}

// WinRT Geolocator 返回 WGS-84 经纬度（PowerShell 5.1 实测可用；pwsh7 程序集引用不兼容故固定用 powershell.exe）
const PS_SCRIPT = [
  "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "[void][Windows.Devices.Geolocation.Geolocator,Windows.Devices.Geolocation,ContentType=WindowsRuntime]",
  "[void][Windows.Devices.Geolocation.PositionAccuracy,Windows.Devices.Geolocation,ContentType=WindowsRuntime]",
  "$m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 })[0]",
  "$loc = New-Object Windows.Devices.Geolocation.Geolocator",
  "$loc.DesiredAccuracy = [Windows.Devices.Geolocation.PositionAccuracy]::High",
  "$op = $loc.GetGeopositionAsync()",
  "$task = $m.MakeGenericMethod([Windows.Devices.Geolocation.Geoposition]).Invoke($null, @($op))",
  "$null = $task.Wait(12000)",
  "if (-not $task.Result) { exit 2 }",
  "$c = $task.Result.Coordinate",
  "$p = $c.Point.Position",
  "@{ ok = $true; lng = [double]$p.Longitude; lat = [double]$p.Latitude; accuracy = [double]$c.Accuracy; source = [string]$c.PositionSource } | ConvertTo-Json -Compress",
].join('\n')

function parseLocationJson(raw) {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('PowerShell 输出非 JSON')
  const j = JSON.parse(raw.slice(start, end + 1))
  const lng = Number(j.lng)
  const lat = Number(j.lat)
  if (j.ok !== true || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
    throw new Error('定位结果无效')
  }
  const acc = Number(j.accuracy)
  return {
    ok: true,
    lng,
    lat,
    accuracy: Number.isFinite(acc) && acc > 0 ? Math.round(acc * 10) / 10 : null,
    source: String(j.source || ''),
  }
}

function queryWinRtOnce() {
  queryCount += 1
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
      { timeout: 18000, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).slice(0, 200)))
        try {
          resolve(parseLocationJson(stdout))
        } catch (e) {
          reject(e)
        }
      },
    )
  })
}

let cache = null
let cacheAt = 0
let inflight = null

function getLocation(force = false) {
  if (!force && cache && Date.now() - cacheAt < CACHE_TTL_MS) return Promise.resolve({ ...cache, cached: true })
  if (!inflight) {
    inflight = queryWinRtOnce()
      .then((res) => {
        cache = res
        cacheAt = Date.now()
        return { ...res, cached: false }
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

/** 只绑定到 VMnet8 私有虚拟网卡（192.168.88.x），避免把坐标暴露到手机热点/WLAN 网络，同时避免浏览器私网访问拦截。 */
function findBindHost() {
  if (process.env.LOCAL_LOCATOR_HOST) return process.env.LOCAL_LOCATOR_HOST
  const nets = os.networkInterfaces()
  for (const [name, list] of Object.entries(nets)) {
    for (const item of list || []) {
      const ip = item.address || ''
      if (item.family === 'IPv4' && (name.includes('VMnet8') || ip.startsWith('192.168.88.'))) return ip
    }
  }
  return '127.0.0.1'
}

function startHttpServer() {
  const bindHost = findBindHost()
  const server = http.createServer(async (req, res) => {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Private-Network': 'true',
      'Cache-Control': 'no-store',
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, headers)
      return res.end()
    }
    const url = new URL(req.url || '/', 'http://localhost')
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, headers)
      return res.end(JSON.stringify({ ok: true, service: 'local-location-bridge', sleeping: isSleeping(), queryCount }))
    }
    // 轻量心跳：只更新活跃时间、绝不触发 PowerShell 定位查询
    if (req.method === 'GET' && url.pathname === '/ping') {
      touchActive()
      res.writeHead(200, headers)
      return res.end(JSON.stringify({ ok: true, sleeping: false }))
    }
    if (req.method === 'GET' && url.pathname === '/location') {
      const wasSleeping = isSleeping()
      touchActive()
      try {
        // 休眠后被重新请求视为唤醒：强制刷新一次确保拿到新坐标；活跃期走缓存防抖
        const data = await getLocation(wasSleeping || url.searchParams.get('refresh') === '1')
        res.writeHead(200, headers)
        return res.end(JSON.stringify({ ...data, updatedAt: Date.now() }))
      } catch (e) {
        res.writeHead(503, headers)
        return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }))
      }
    }
    res.writeHead(404, headers)
    res.end(JSON.stringify({ ok: false, error: 'not found' }))
  })

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      process.stderr.write(`[local-location-bridge] 端口 ${PORT} 上已有定位小助手在运行，无需重复启动。\n`)
    } else {
      process.stderr.write(`[local-location-bridge] 启动失败: ${e.message}\n`)
    }
    process.exit(1)
  })

  // 仅在网页活跃期（有心跳）才后台保鲜位置缓存；休眠期（无网页）绝不发起定位查询
  setInterval(() => {
    if (!isSleeping() && Date.now() - cacheAt >= CACHE_TTL_MS) {
      getLocation(true).catch(() => {})
    }
  }, 5000)

  server.listen(PORT, bindHost, () => {
    process.stdout.write(`[local-location-bridge] listening on http://${bindHost}:${PORT}/location (idle-sleep ${IDLE_SLEEP_MS}ms, initial sleeping=${isSleeping()})\n`)
  })
}

/**
 * 供项目启动入口调用的子进程生命周期管理：
 * 项目运行时自动拉起定位桥（非 Windows 或无 WinRT 环境下静默不启动），stop() 或父进程退出时同步清理子进程树。
 */
export function startLocationBridgeProcess() {
  if (process.platform !== 'win32') return { stop() {} }
  const bindHost = findBindHost()
  const baseUrl = `http://${bindHost}:${PORT}`
  const scriptPath = path.resolve(fileURLToPath(import.meta.url))
  let child = null
  let stopped = false

  const killChildTree = () => {
    if (!child || !child.pid || child.exitCode !== null) return
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch { /* 忽略已退出进程 */ }
  }

  const stop = () => {
    if (stopped) return
    stopped = true
    process.removeListener('exit', killChildTree)
    killChildTree()
  }

  const spawnBridge = () => {
    if (stopped || child) return
    child = spawn(process.execPath, [scriptPath], {
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
      env: { ...process.env, LOCAL_LOCATOR_HOST: bindHost, LOCAL_LOCATOR_PORT: String(PORT) },
    })
    process.on('exit', killChildTree)
    child.on('exit', (code) => {
      process.removeListener('exit', killChildTree)
      if (!stopped && code) console.log(`[loc-bridge] 定位小助手退出 (code=${code})，页面将回退 IP 粗定位`)
    })
  }

  fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(600) })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && j.ok) console.log('[loc-bridge] 复用已在运行的本机定位小助手')
      else spawnBridge()
    })
    .catch(() => spawnBridge())

  return { stop }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain && process.argv.includes('--once')) {
  getLocation(true)
    .then((res) => {
      process.stdout.write(JSON.stringify({ ...res, updatedAt: Date.now() }) + '\n')
      process.exit(0)
    })
    .catch((e) => {
      process.stderr.write(String(e?.message || e) + '\n')
      process.exit(1)
    })
} else if (isMain) {
  startHttpServer()
}
