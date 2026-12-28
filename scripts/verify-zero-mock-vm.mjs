// N01 零 Mock 真实环境端到端验收脚本
// 用法: set VM_IP=192.168.88.x && node scripts/verify-zero-mock-vm.mjs
// 前置：VM 上 Gazebo/桥/SLAM/节点/rosbridge(9090)/web_video_server(8080)/ugv-server(3001) 已启动，
//       且 Windows 本机未启动任何本地 mock-server。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const shotDir = path.join(rootDir, 'test-results', 'screenshots')
fs.mkdirSync(shotDir, { recursive: true })

const VM_IP = process.env.VM_IP || process.argv[2]
if (!VM_IP) {
  console.error('必须提供 VM_IP 环境变量或第一个参数')
  process.exit(2)
}
const BASE = process.env.ZERO_MOCK_BASE_URL || `http://${VM_IP}:3001`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const report = {
  timestamp: new Date().toISOString(),
  vmIp: VM_IP,
  baseUrl: BASE,
  pass: false,
  localPortsStatus: {},
  checks: {},
  metrics: {},
  pageErrors: [],
  consoleErrors: [],
}

function checkTcpPortOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const s = new net.Socket()
    let done = false
    const finish = (open) => { if (!done) { done = true; s.destroy(); resolve(open) } }
    s.setTimeout(timeoutMs)
    s.once('connect', () => finish(true))
    s.once('timeout', () => finish(false))
    s.once('error', () => finish(false))
    s.connect(port, host)
  })
}

async function apiGet(pathname, token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  const r = await fetch(BASE + pathname, { headers, signal: AbortSignal.timeout(15000) })
  return { status: r.status, body: await r.json() }
}

async function apiPost(pathname, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const r = await fetch(BASE + pathname, {
    method: 'POST', headers, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(20000),
  })
  return { status: r.status, body: await r.json() }
}

// 连接 VM 官方 rosbridge（9090）读取真实话题清单与单次消息
function rosCallService(service, args = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${VM_IP}:9090`)
    const id = 'vfy_' + Date.now()
    const timer = setTimeout(() => { ws.close(); reject(new Error('rosbridge call_service 超时')) }, timeoutMs)
    ws.on('open', () => ws.send(JSON.stringify({ op: 'call_service', id, service, args })))
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'service_response' && m.id === id) {
          clearTimeout(timer); ws.close(); resolve(m.values || m)
        }
      } catch {}
    })
    ws.on('error', (e) => { clearTimeout(timer); reject(e) })
  })
}

function rosReadOnce(topic, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${VM_IP}:9090`)
    const timer = setTimeout(() => { ws.close(); reject(new Error(`读 ${topic} 超时`)) }, timeoutMs)
    ws.on('open', () => ws.send(JSON.stringify({ op: 'subscribe', topic, throttle_rate: 200 })))
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === topic) {
          clearTimeout(timer)
          ws.send(JSON.stringify({ op: 'unsubscribe', topic }))
          ws.close()
          resolve(m.msg)
        }
      } catch {}
    })
    ws.on('error', (e) => { clearTimeout(timer); reject(e) })
  })
}

function record(name, pass, detail) {
  report.checks[name] = { pass: !!pass, detail }
  console.log(`${pass ? '[PASS]' : '[FAIL]'} ${name} ->`, typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 400))
}

async function pollUntil(fn, timeoutMs, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try { last = await fn(); if (last) return last } catch { /* retry */ }
    await sleep(intervalMs)
  }
  return null
}

let browser = null
try {
  // 1. Windows 本机 3001 / 9090 端口必须无本地 Mock 监听（硬性零 Mock 证明）
  const local3001 = await checkTcpPortOpen('127.0.0.1', 3001)
  const local9090 = await checkTcpPortOpen('127.0.0.1', 9090)
  report.localPortsStatus = { localTcp3001Listening: local3001, localTcp9090Listening: local9090 }
  record('local-no-mock-process', !local3001 && !local9090, report.localPortsStatus)

  // 2. 后端身份与零预填核验
  const info = await apiGet('/api/server/info')
  const dbCreatedAt = Number(info.body?.data?.dbCreatedAt) || 0
  record('vm-real-server-identity',
    info.status === 200 && info.body?.data?.zeroMockBackend === true && dbCreatedAt > 0,
    info.body?.data)

  // 3. 浏览器启动与登录
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (e) => report.pageErrors.push(String(e?.message || e).slice(0, 250)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon.ico')) {
      report.consoleErrors.push(m.text().slice(0, 250))
    }
  })

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-00-login.png'), fullPage: true })
  await page.getByTestId('login-username').fill('admin')
  await page.getByTestId('login-password').fill('admin123')
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/monitor', { timeout: 20000 })

  const token = await page.evaluate(() => localStorage.getItem('Admin-Token'))
  assert.ok(token, '未获取到 Admin-Token')

  const onlineOk = await pollUntil(async () => {
    const txt = await page.getByTestId('card-network').innerText()
    return txt.includes('在线') ? txt : null
  }, 30000, 1000)
  const gpsText = await page.getByTestId('card-gps').innerText()
  const speedText = await page.getByTestId('card-speed').innerText()
  const battText = await page.getByTestId('card-battery').innerText()
  record('monitor-online-real-telemetry', !!onlineOk && !gpsText.includes('--') && !speedText.includes('--') && !battText.includes('--'),
    { network: onlineOk, gps: gpsText.replace(/\s+/g, ' '), speed: speedText.replace(/\s+/g, ' '), battery: battText.replace(/\s+/g, ' ') })
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-01-monitor.png'), fullPage: true })

  // 通过 VM 官方 rosbridge 验证 ROS 图话题与真实激光/里程计存在
  const topicsRes = await rosCallService('/rosapi/topics', {})
  const tNames = topicsRes.topics || []
  report.metrics.rosTopicCount = tNames.length
  report.metrics.requiredTopicsPresent = ['/odom', '/scan', '/map', '/camera/image_raw', '/battery_state'].map((t) => ({ t, ok: tNames.includes(t) }))
  const odomMsg = await rosReadOnce('/odom')
  report.metrics.firstOdomPose = odomMsg?.pose?.pose?.position || null
  record('ros-graph-real-topics',
    ['/odom', '/scan', '/map'].every((t) => tNames.includes(t)) && !!odomMsg?.pose?.pose,
    { topicCount: tNames.length, required: report.metrics.requiredTopicsPresent })

  // 4. 手动控制物理闭环：对比后端来自 /odom 的真实位置位移
  await page.goto(BASE + '/control', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  const s0 = await apiGet('/api/control/state', token)
  const p0 = s0.body?.data?.position || { x: 0, y: 0 }
  await page.getByTestId('dpad-up').hover()
  await page.mouse.down()
  await sleep(2400)
  const movingSpeedText = await page.getByTestId('actual-speed-kmh').innerText().catch(() => '')
  await page.mouse.up()
  await sleep(1800)
  const s1 = await apiGet('/api/control/state', token)
  const p1 = s1.body?.data?.position || { x: 0, y: 0 }
  const movedMeters = Math.hypot(Number(p1.x) - Number(p0.x), Number(p1.y) - Number(p0.y))
  report.metrics.manualDrive = { p0, p1, movedMeters: Number(movedMeters.toFixed(3)), movingSpeedText }
  record('manual-drive-physical-odom-move', movedMeters > 0.12, report.metrics.manualDrive)

  // 5. 急停安全闭环：本地锁 + 后端 423 + 物理速度归零 + 二次确认解锁回执
  await page.getByTestId('estop-control-btn').click()
  await page.waitForSelector('[data-testid="estop-banner"]:visible', { timeout: 8000 })
  await sleep(1800)
  const lockedCmd = await apiPost('/api/control/command', { type: 'velocity', linear: 0.5 }, token)
  const afterEstopState = await apiGet('/api/control/state', token)
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-02-estop-locked.png'), fullPage: true })
  await page.getByTestId('estop-release-btn').first().click()
  await page.getByRole('button', { name: '确认解锁' }).click()
  await page.waitForSelector('[data-testid="estop-banner"]:visible', { state: 'detached', timeout: 10000 }).catch(async () => {
    const cnt = await page.locator('[data-testid="estop-banner"]:visible').count()
    assert.equal(cnt, 0)
  })
  const afterRel = await apiGet('/api/control/state', token)
  report.metrics.estop = { lockedHttpStatus: lockedCmd.status, estopDuring: afterEstopState.body?.data?.estopActive, estopAfterRelease: afterRel.body?.data?.estopActive }
  record('estop-loop-423-and-release',
    lockedCmd.status === 423 && afterEstopState.body?.data?.estopActive === true && afterRel.body?.data?.estopActive === false,
    report.metrics.estop)

  // 6. AI 任务链闭环：下发 → 进度增长 → 暂停冻结 → 继续 → 终止
  await page.getByTestId('load-demo-chain').click()
  await page.waitForTimeout(400)
  await page.getByTestId('task-start-btn').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="task-status-text"]')?.textContent?.includes('执行中'), null, { timeout: 10000 })
  const pA = parseFloat(await page.getByTestId('task-progress-value').innerText())
  await sleep(6500)
  const pB = parseFloat(await page.getByTestId('task-progress-value').innerText())
  await page.getByTestId('task-pause-btn').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="task-status-text"]')?.textContent?.includes('已暂停'), null, { timeout: 8000 })
  const pP1 = parseFloat(await page.getByTestId('task-progress-value').innerText())
  await sleep(2200)
  const pP2 = parseFloat(await page.getByTestId('task-progress-value').innerText())
  await page.getByTestId('task-resume-btn').click()
  await page.waitForTimeout(2000)
  await page.getByTestId('task-stop-btn').click()
  await page.waitForTimeout(2500)
  const stopStatus = await page.getByTestId('task-status-text').innerText()
  report.metrics.task = { pA, pB, pP1, pP2, stopStatus }
  record('task-chain-progress-pause-resume-stop',
    pB > pA && Math.abs(pP2 - pP1) <= 0.2 && /(终止|未开始)/.test(stopStatus),
    report.metrics.task)
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-03-task.png'), fullPage: true })

  // 7. 真实工况触发告警：每种测试条件点击后等待规则引擎产生对应真实告警（触发时间晚于点击时间）
  await page.goto(BASE + '/alarms', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  const hasCondBtn = await page.getByTestId('cond-overspeed_drive').count()
  record('external-condition-panel-visible-no-mock-buttons',
    hasCondBtn === 1 && (await page.getByTestId('scene-low_battery').count()) === 0,
    { conditionButtons: hasCondBtn, offlineMockButtonsShown: await page.getByTestId('scene-low_battery').count() })

  const alarmSpecs = [
    { condition: 'overspeed_drive', type: 'overspeed', timeoutMs: 25000 },
    { condition: 'approach_obstacle', type: 'obstacle_near', timeoutMs: 25000 },
    { condition: 'battery_drain', type: 'low_battery', timeoutMs: 30000 },
    { condition: 'env_temp_high', type: 'sensor_anomaly', timeoutMs: 25000 },
    { condition: 'loc_lost_test', type: 'loc_lost', timeoutMs: 25000 },
  ]
  report.metrics.triggeredAlarms = []
  for (const spec of alarmSpecs) {
    await page.getByTestId('cond-normal').click().catch(() => {})
    await sleep(3000)
    // 以点击前服务端告警 ID 快照求差集判定「点击后新产生的告警」，避免跨机器系统时钟差造成误判
    const beforeRes = await apiGet('/api/ops/monitor/alarms', token)
    const beforeList = Array.isArray(beforeRes.body?.data) ? beforeRes.body.data : []
    const beforeIds = new Set(beforeList.map((a) => String(a.alarmId)))
    const clickAt = Date.now()
    await page.getByTestId('cond-' + spec.condition).click()
    const found = await pollUntil(async () => {
      const res = await apiGet('/api/ops/monitor/alarms', token)
      const list = Array.isArray(res.body?.data) ? res.body.data : []
      return list.find((a) => a.type === spec.type && !beforeIds.has(String(a.alarmId))) || null
    }, spec.timeoutMs, 1200)
    report.metrics.triggeredAlarms.push({
      condition: spec.condition,
      type: spec.type,
      found: found ? { alarmId: found.alarmId, triggerValue: found.triggerValue, threshold: found.threshold, timestamp: found.timestamp, delayWallMsLocalMinusVm: clickAt - Number(found.timestamp) } : null,
    })
  }
  await page.getByTestId('cond-normal').click().catch(() => {})
  await sleep(2000)
  await page.getByTestId('search-alarm-btn').click().catch(() => {})
  await sleep(1000)
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-04-alarms.png'), fullPage: true })
  record('real-condition-alarms-rule-engine',
    report.metrics.triggeredAlarms.filter((x) => x.found).length >= 3,
    report.metrics.triggeredAlarms)

  // 8. 历史回放来自真实采集（无预填时间戳，轨迹有真实变化）
  const trk = await apiGet('/api/history/trajectory?maxPoints=2000', token)
  const rows = Array.isArray(trk.body?.data) ? trk.body.data : []
  const minTs = rows.length ? Math.min(...rows.map((r) => Number(r.ts))) : 0
  const anyBeforeDb = rows.some((r) => Number(r.ts) < dbCreatedAt - 5000)
  await page.goto(BASE + '/history', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.getByTestId('history-query-btn').click()
  await page.waitForTimeout(3000)
  const histCountText = await page.getByTestId('history-count').innerText()
  report.metrics.history = { apiPoints: rows.length, minTs, dbCreatedAt, prefillSuspected: anyBeforeDb, uiHistoryCount: histCountText }
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-05-history.png'), fullPage: true })
  record('history-real-recorded-zero-prefill',
    rows.length >= 15 && !anyBeforeDb && Number(histCountText) >= 15,
    report.metrics.history)

  // 9. 1 路真实前视物理相机 MJPEG + 其余 3 路如实离线提示
  await page.goto(BASE + '/perception', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="cam-front"] [data-role="camera-mjpeg"]', { timeout: 20000 })
  await page.waitForTimeout(3500)
  const nat = await page.locator('[data-testid="cam-front"] [data-role="camera-mjpeg"]').evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, complete: img.complete }))
  const frontBox = page.getByTestId('cam-front')
  const shotA = await frontBox.screenshot()
  await sleep(2600)
  const shotB = await frontBox.screenshot()
  const rearHint = await page.locator('[data-testid="cam-rear"] [data-testid="camera-offline-hint"]').innerText().catch(() => '')
  report.metrics.mjpeg = { natural: nat, framesDiffer: !shotA.equals(shotB), rearHint }
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-06-perception-video.png'), fullPage: true })
  record('mjpeg-live-physical-camera-and-others-honest-offline',
    nat.complete && nat.w > 0 && !shotA.equals(shotB) && rearHint.includes('未接入'),
    report.metrics.mjpeg)

  // 10. 跟随弹窗真实物理相机画面
  await page.goto(BASE + '/monitor', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.getByTestId('map-tab-switch').getByText('SLAM 工作台').click()
  await page.waitForSelector('.follow-btn', { timeout: 15000 })
  await page.locator('.follow-btn').first().click()
  const followImgOk = await pollUntil(async () => {
    const loc = page.locator('img.stream-img').first()
    if (!(await loc.count())) return null
    const v = await loc.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false)
    return v ? true : null
  }, 15000, 1000)
  report.metrics.followPopupStream = followImgOk === true
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-07-follow-popup.png'), fullPage: true })
  await page.locator('.follow-btn').first().click().catch(() => {})
  record('follow-popup-real-video', followImgOk === true, { streamReady: followImgOk })

  // 11. 页面异常检查
  record('zero-page-errors', report.pageErrors.length === 0, { pageErrors: report.pageErrors, consoleErrorsSample: report.consoleErrors.slice(0, 10) })

  report.pass = Object.values(report.checks).every((c) => c.pass)
} catch (err) {
  report.fatalError = err instanceof Error ? (err.stack || err.message) : String(err)
  console.error('FATAL:', report.fatalError)
} finally {
  if (browser) await browser.close().catch(() => {})
  const outPath = path.join(rootDir, 'test-results', 'zero-mock-vm-report.json')
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8')
  console.log('REPORT_SAVED', outPath, 'PASS=', report.pass)
  process.exitCode = report.pass ? 0 : 1
}
