// N01 零 Mock 真实环境端到端验收脚本
// 用法: set VM_IP=192.168.88.x && node scripts/verify-zero-mock-vm.mjs
// 前置：VM 上 Gazebo/桥/SLAM/节点/rosbridge(9090)/web_video_server(8080)/ugv-server(3001) 已启动，
//       且 Windows 本机未启动任何本地 mock-server。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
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
// VM 官方 rosbridge 仅绑 127.0.0.1:9090，外部脚本统一通过 3001 鉴权网关访问（admin token 登录后赋值）
let adminRosToken = ''
function gatewayRosUrl() {
  const u = new URL(BASE)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  u.pathname = '/api/rosbridge'
  u.search = ''
  if (adminRosToken) u.searchParams.set('token', adminRosToken)
  return u.toString()
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SSH_KEY = process.env.VM_SSH_KEY || path.join(rootDir, 'test-results', 'ssh', 'id_ed25519')
const KNOWN_HOSTS = process.env.VM_SSH_KNOWN_HOSTS || path.join(rootDir, 'test-results', 'ssh', 'known_hosts')
const VM_USER = process.env.VM_SSH_USER || 'ugv'
const SSH_BASE = ['-i', SSH_KEY, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${KNOWN_HOSTS}`, '-o', 'ConnectTimeout=10', `${VM_USER}@${VM_IP}`]
/** 通过 stdin 把脚本交给远端 bash -s 执行，避免远端命令行自匹配 pkill 或引号转义问题 */
function sshBash(script, timeoutMs = 30000) {
  return execFileSync('ssh', [...SSH_BASE, 'bash', '-s'], { input: script, encoding: null, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
}
async function dismissBlockingDialogs(page) {
  for (let i = 0; i < 4; i++) {
    const btn = page.locator('.el-message-box__btns button:visible, .el-overlay-message-box .el-button--primary:visible').first()
    if ((await btn.count()) && await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {})
      await sleep(300)
    } else break
  }
}

function wrapPi(a) { return Math.atan2(Math.sin(a), Math.cos(a)) }
function yawOfQuat(q) { return Math.atan2(2 * ((q?.w || 1) * (q?.z || 0) + (q?.x || 0) * (q?.y || 0)), 1 - 2 * ((q?.y || 0) ** 2 + (q?.z || 0) ** 2)) }

function rosPublishFor(topic, type, msg, durationMs) {
  return new Promise((resolve) => {
    const ws = new WebSocket(gatewayRosUrl())
    const timer = setTimeout(() => {
      try { ws.send(JSON.stringify({ op: 'publish', topic, msg: { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } })); ws.close() } catch {}
      resolve()
    }, durationMs)
    ws.on('open', () => {
      ws.send(JSON.stringify({ op: 'advertise', topic, type }))
      const iv = setInterval(() => { try { ws.send(JSON.stringify({ op: 'publish', topic, msg })) } catch {} }, 100)
      setTimeout(() => clearInterval(iv), durationMs - 50)
    })
    ws.on('error', () => { clearTimeout(timer); resolve() })
  })
}

function rosCallMapSaveAndWaitStatus(timeoutMs = 25000) {
  return new Promise((resolve) => {
    const ws = new WebSocket(gatewayRosUrl())
    let replied = false
    const finish = (val) => { if (!replied) { replied = true; clearTimeout(timer); try { ws.close() } catch {} resolve(val) } }
    const timer = setTimeout(() => finish(null), timeoutMs)
    ws.on('open', () => {
      ws.send(JSON.stringify({ op: 'subscribe', topic: '/map_convert_status', throttle_rate: 0 }))
      setTimeout(() => {
        ws.send(JSON.stringify({ op: 'advertise', topic: '/map_convert_cmd', type: 'std_msgs/msg/String' }))
        setTimeout(() => {
          ws.send(JSON.stringify({ op: 'publish', topic: '/map_convert_cmd', msg: { data: JSON.stringify({ cmd: 'save_map' }) } }))
        }, 300)
      }, 400)
    })
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/map_convert_status' && m.msg?.data) {
          const j = JSON.parse(m.msg.data)
          if (j.status === 'done' || j.status === 'error' || j.status === 'failed') finish(j)
        }
      } catch {}
    })
    ws.on('error', () => finish(null))
  })
}

function rosTrackOdom(durationMs) {
  return new Promise((resolve) => {
    const ws = new WebSocket(gatewayRosUrl())
    const poses = []
    const timer = setTimeout(() => { try { ws.close() } catch {} resolve(poses) }, durationMs)
    ws.on('open', () => ws.send(JSON.stringify({ op: 'subscribe', topic: '/odom', throttle_rate: 100 })))
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === '/odom') poses.push(m.msg.pose.pose)
      } catch {}
    })
    ws.on('error', () => {})
  })
}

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
    const ws = new WebSocket(gatewayRosUrl())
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
    const ws = new WebSocket(gatewayRosUrl())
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
  // 1. Windows 本机 3001 / 9090 端口必须无本地 Mock 监听，且 VM 9090 对外不可达（仅绑 127.0.0.1 回环）
  const local3001 = await checkTcpPortOpen('127.0.0.1', 3001)
  const local9090 = await checkTcpPortOpen('127.0.0.1', 9090)
  const vmPublic9090 = await checkTcpPortOpen(VM_IP, 9090)
  report.localPortsStatus = { localTcp3001Listening: local3001, localTcp9090Listening: local9090, vmPublicTcp9090Listening: vmPublic9090 }
  record('local-no-mock-process', !local3001 && !local9090, { localTcp3001Listening: local3001, localTcp9090Listening: local9090 })
  record('vm-rosbridge-9090-loopback-only', !vmPublic9090, { vmPublicTcp9090Listening: vmPublic9090 })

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

  const token = await page.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token'))
  assert.ok(token, '未获取到 Admin-Token')
  adminRosToken = token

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

  // 4. 手动控制物理闭环：先原地转向用真实 /scan 确认前方净空跑道 >=2.5m，再按前进键对比真实里程计位移
  for (let t = 0; t < 8; t++) {
    const sc = await rosReadOnce('/scan')
    let frontMin = 99
    for (let i = 0; i < (sc?.ranges || []).length; i++) {
      const a = Math.atan2(Math.sin((sc.angle_min || 0) + i * (sc.angle_increment || 0)), Math.cos((sc.angle_min || 0) + i * (sc.angle_increment || 0)))
      if (Math.abs(a) <= 0.35) { const r = Number(sc.ranges[i]); if (Number.isFinite(r) && r >= (sc.range_min || 0.1) && r <= (sc.range_max || 12) && r < frontMin) frontMin = r }
    }
    if (frontMin >= 2.5) break
    await rosPublishFor('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.7 } }, 1200)
    await sleep(500)
  }
  await page.goto(BASE + '/control', { waitUntil: 'domcontentloaded' })
  await sleep(1200)
  await dismissBlockingDialogs(page)
  await page.waitForTimeout(2500)
  const s0 = await apiGet('/api/control/state', token)
  const p0 = s0.body?.data?.position || { x: 0, y: 0 }
  await dismissBlockingDialogs(page)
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
  await dismissBlockingDialogs(page)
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
    { condition: 'sensor_offline', type: 'offline', timeoutMs: 20000 },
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
  // sensor_offline 真实暂停 mission_runner 5 秒后必须自动恢复心跳，且 offline 告警自动恢复 recovered=true
  const offlineFound = report.metrics.triggeredAlarms.find((x) => x.condition === 'sensor_offline')?.found || null
  let offlineAutoRecovered = false
  if (offlineFound) {
    const rec = await pollUntil(async () => {
      const r = await apiGet('/api/ops/monitor/alarms', token)
      const list = Array.isArray(r.body?.data) ? r.body.data : []
      const a = list.find((x) => x.alarmId === offlineFound.alarmId)
      return a && a.recovered === true ? a : null
    }, 15000, 1200)
    offlineAutoRecovered = !!rec
  }
  await page.getByTestId('cond-normal').click().catch(() => {})
  await sleep(2000)
  await page.getByTestId('search-alarm-btn').click().catch(() => {})
  await sleep(1000)
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-04-alarms.png'), fullPage: true })
  report.metrics.offlineAutoRecovered = offlineAutoRecovered
  const allSixFound = report.metrics.triggeredAlarms.filter((x) => x.found).length === alarmSpecs.length
  const offlineTriggerValid = Number(offlineFound?.triggerValue || 0) > Number(offlineFound?.threshold || 3000)
  record('real-condition-alarms-rule-engine',
    allSixFound && offlineAutoRecovered && offlineTriggerValid,
    { allSixFound, offlineAutoRecovered, offlineTriggerValid, details: report.metrics.triggeredAlarms })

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
  // 确定性帧流统计：静止车体对着无纹理墙面时两张截图字节可能完全相同（假阴性），
  // 故直接统计 8080 MJPEG 流在 4 秒内实际到达的 JPEG SOI (FF D8) 帧数验证流持续推送。
  async function sampleMjpegFrameCount(streamUrl, durationMs = 4000) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), durationMs)
    let soiCount = 0
    let bytes = 0
    let prevTailByte = -1
    try {
      const resp = await fetch(streamUrl, { signal: ctrl.signal })
      if (!resp.ok || !resp.body) return { ok: false, status: resp.status, soiCount: 0, bytes: 0 }
      const reader = resp.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done || !value) break
        bytes += value.length
        for (let i = 0; i < value.length; i++) {
          const prev = i > 0 ? value[i - 1] : prevTailByte
          if (prev === 0xff && value[i] === 0xd8) soiCount += 1
        }
        prevTailByte = value[value.length - 1]
      }
    } catch { /* AbortController 到期中断属预期 */ } finally {
      clearTimeout(timer)
    }
    return { ok: true, soiCount, bytes }
  }
  await page.goto(BASE + '/perception', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="cam-front"] [data-role="camera-mjpeg"]', { timeout: 20000 })
  await page.waitForTimeout(3500)
  const nat = await page.locator('[data-testid="cam-front"] [data-role="camera-mjpeg"]').evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, complete: img.complete, src: img.currentSrc }))
  const frontBox = page.getByTestId('cam-front')
  const shotA = await frontBox.screenshot()
  const streamSample = await sampleMjpegFrameCount(`http://${VM_IP}:8080/stream?topic=/camera/image_raw`, 4000)
  await sleep(1200)
  const shotB = await frontBox.screenshot()
  const rearHint = await page.locator('[data-testid="cam-rear"] [data-testid="camera-offline-hint"]').innerText().catch(() => '')
  const liveStreamOk = streamSample.ok && streamSample.soiCount >= 3
  report.metrics.mjpeg = { natural: nat, streamFramesIn4s: streamSample.soiCount, streamBytes: streamSample.bytes, screenshotBytesDiffer: !shotA.equals(shotB), rearHint }
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-06-perception-video.png'), fullPage: true })
  record('mjpeg-live-physical-camera-and-others-honest-offline',
    nat.complete && nat.w > 0 && (liveStreamOk || !shotA.equals(shotB)) && rearHint.includes('未接入'),
    report.metrics.mjpeg)

  // 9B. 点云散点图只渲染真实激光点（无 generateRingLidarPoints 假兜底）
  const scatterStrong = await page.locator('.pointcloud-scatter-card .scatter-header strong').innerText().catch(() => '')
  const scatterMatch = scatterStrong.match(/当前\s*(\d+)\s*点/)
  const scatterCount = scatterMatch ? Number(scatterMatch[1]) : 0
  const emptyHintCount = await page.getByTestId('pointcloud-empty-hint').count()
  record('pointcloud-scatter-real-lidar-no-fake-ring', scatterCount >= 20 && emptyHintCount === 0, { scatterHeader: scatterStrong, scatterCount, emptyHintCount })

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
  record('follow-popup-real-video', followImgOk === true, { streamReady: followImgOk === true })

  // 10B. 跟随模式切换闭环 + 环绕真实物理运动 + 锁定状态一致性 + 停止后物理停车
  let blueSeen = false
  for (let attempt = 0; attempt < 6 && !blueSeen; attempt++) {
    const detMsg = await rosReadOnce('/yolo_detections', 3500).catch(() => null)
    try { blueSeen = (JSON.parse(detMsg?.data || '{}').detections || []).length > 0 } catch { blueSeen = false }
    if (!blueSeen) {
      await rosPublishFor('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.6 } }, 2000)
      await sleep(500)
    }
  }
  await page.locator('.follow-panel .mode-btn', { hasText: '环绕' }).click()
  const modeSyncedOrbit = await pollUntil(async () => {
    const st = await apiGet('/api/follow/status', token)
    return st.body?.data?.mode === 'orbit' && st.body?.data?.running === true ? true : null
  }, 10000, 800)

  const posesPromise = rosTrackOdom(8000)
  await sleep(8200)
  const odomPoses = await posesPromise
  let accumTurnRad = 0
  for (let i = 1; i < odomPoses.length; i++) {
    const y0 = yawOfQuat(odomPoses[i - 1].orientation)
    const y1 = yawOfQuat(odomPoses[i].orientation)
    accumTurnRad += Math.abs(wrapPi(y1 - y0))
  }
  const firstP = odomPoses[0]?.position || { x: 0, y: 0 }
  const lastP = odomPoses[odomPoses.length - 1]?.position || { x: 0, y: 0 }
  const orbitMovedMeters = Math.hypot(lastP.x - firstP.x, lastP.y - firstP.y)

  await page.locator('.follow-panel .mode-btn', { hasText: '尾随' }).click()
  const modeSyncedTrace = await pollUntil(async () => {
    const st = await apiGet('/api/follow/status', token)
    return st.body?.data?.mode === 'trace' ? true : null
  }, 10000, 800)

  await apiPost('/api/follow/lock', { locked: true, target_id: 0 }, token)
  const stLocked = await apiGet('/api/follow/status', token)
  await apiPost('/api/follow/lock', { locked: false, target_id: -1 }, token)
  const stUnlocked = await apiGet('/api/follow/status', token)
  const lockStateConsistent = stLocked.body?.data?.locked === true && stUnlocked.body?.data?.locked === false

  await page.locator('.follow-panel .stop-btn').click()
  const stoppedState = await pollUntil(async () => {
    const st = await apiGet('/api/follow/status', token)
    return st.body?.data?.running === false ? true : null
  }, 10000, 800)
  await sleep(2000)
  const odomStop = await rosReadOnce('/odom')
  const stopSpeed = Math.hypot(Number(odomStop?.twist?.twist?.linear?.x || 0), Number(odomStop?.twist?.twist?.linear?.y || 0))
  const orbitMoved = accumTurnRad > 0.4 || orbitMovedMeters > 0.25
  report.metrics.followLoop = { blueSeen, modeSyncedOrbit: !!modeSyncedOrbit, modeSyncedTrace: !!modeSyncedTrace, lockStateConsistent, orbitSamples: odomPoses.length, accumTurnRad: Number(accumTurnRad.toFixed(3)), orbitMovedMeters: Number(orbitMovedMeters.toFixed(3)), stoppedState: !!stoppedState, stopSpeed }
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-07b-follow-loop.png'), fullPage: true })
  record('follow-modes-lock-and-orbit-physical-motion',
    blueSeen && !!modeSyncedOrbit && !!modeSyncedTrace && lockStateConsistent && !!stoppedState && orbitMoved && stopSpeed < 0.08,
    report.metrics.followLoop)

  // 10C. 完整短任务链执行到 completed + 真实相机抓拍落盘与历史回放游标精确匹配
  const ctrlState = await apiGet('/api/control/state', token)
  const curPos = ctrlState.body?.data?.position || { x: 0, y: 0, theta: 0 }
  const scanMsg = await rosReadOnce('/scan')
  const corridorMinAt = (relA) => {
    let best = 99
    for (let i = 0; i < (scanMsg?.ranges || []).length; i++) {
      const a = wrapPi((scanMsg.angle_min || 0) + i * (scanMsg.angle_increment || 0))
      if (Math.abs(wrapPi(a - relA)) <= 0.3) {
        const r = Number(scanMsg.ranges[i])
        if (Number.isFinite(r) && r >= (scanMsg.range_min || 0.1) && r <= (scanMsg.range_max || 12) && r < best) best = r
      }
    }
    return best
  }
  let bestRel = 0, bestScore = -1
  for (let rel = -Math.PI; rel <= Math.PI; rel += 0.2) {
    const d = corridorMinAt(rel)
    const score = d - 0.4 * Math.abs(rel)
    if (score > bestScore) { bestScore = score; bestRel = rel }
  }
  const openDist = corridorMinAt(bestRel)
  const goalYaw = Number(curPos.theta || 0) + bestRel
  const navDist = Math.min(1.5, Math.max(0.6, openDist * 0.45))
  const tx = Number(curPos.x || 0) + navDist * Math.cos(goalYaw)
  const ty = Number(curPos.y || 0) + navDist * Math.sin(goalYaw)
  const steps = [
    { type: 'nav', params: { x: Number(tx.toFixed(3)), y: Number(ty.toFixed(3)) } },
    { type: 'photo', params: { camera: 'front' } },
    { type: 'wait', params: { duration: 1 } },
    { type: 'park', params: {} },
  ]
  const beforePhotosRes = await apiGet('/api/history/photos', token)
  const beforePhotoIds = new Set((beforePhotosRes.body?.data || []).map((p) => String(p.id)))
  const dispatchRes = await apiPost('/api/tasks/dispatch', { steps, commandId: 'vfy_full_' + Date.now() }, token)
  // 先等待本轮任务的真实 running 帧到达，避免读到上一轮遗留的 stopped/completed 缓存快照
  const sawFreshRunning = await pollUntil(async () => {
    const r = await apiGet('/api/tasks/status', token)
    return r.body?.data?.status === 'running' ? true : null
  }, 8000, 250)
  const finalTask = sawFreshRunning ? await pollUntil(async () => {
    const r = await apiGet('/api/tasks/status', token)
    const d = r.body?.data
    if (d && (d.status === 'completed' || d.status === 'error' || d.status === 'stopped')) return d
    return null
  }, 60000, 1200) : null
  await sleep(1500)
  const afterPhotos1 = (await apiGet('/api/history/photos', token)).body?.data || []
  await sleep(1500)
  const afterPhotos2 = (await apiGet('/api/history/photos', token)).body?.data || []
  const newPhotos = afterPhotos1.filter((p) => !beforePhotoIds.has(String(p.id)))
  const targetPhoto = newPhotos[0] || null
  const targetPhotoRepeat = targetPhoto ? afterPhotos2.find((p) => p.id === targetPhoto.id) : null
  const tsStable = !!(targetPhoto && targetPhotoRepeat && Number(targetPhotoRepeat.ts) === Number(targetPhoto.ts))
  let jpegValid = false, jpegBytes = 0
  if (targetPhoto) {
    const imgResp = await fetch(BASE + targetPhoto.url)
    const imgBuf = Buffer.from(await imgResp.arrayBuffer())
    jpegBytes = imgBuf.length
    jpegValid = imgResp.status === 200 && imgBuf.length > 1000 && imgBuf[0] === 0xFF && imgBuf[1] === 0xD8
  }

  let historyPhotoMatched = false, matchedImgSrc = ''
  await page.goto(BASE + '/history', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.getByTestId('history-query-btn').click()
  await page.waitForTimeout(3500)
  if (targetPhoto) {
    const trkRes = await apiGet('/api/history/trajectory?maxPoints=2000', token)
    const trkRows = Array.isArray(trkRes.body?.data) ? trkRes.body.data : []
    if (trkRows.length >= 2) {
      const tMin = Number(trkRows[0].ts), tMax = Number(trkRows[trkRows.length - 1].ts)
      const ratio = Math.min(0.995, Math.max(0.005, (Number(targetPhoto.ts) - tMin) / Math.max(1, tMax - tMin)))
      const runway = page.getByTestId('trajectory-replay-panel').locator('.el-slider__runway').first()
      const rbox = await runway.boundingBox()
      if (rbox) await page.mouse.click(rbox.x + ratio * rbox.width, rbox.y + rbox.height / 2)
      const photoImgOk = await pollUntil(async () => {
        const loc = page.getByTestId('replay-real-photo')
        if (!(await loc.count())) return null
        const ok = await loc.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false)
        if (!ok) return null
        matchedImgSrc = await loc.getAttribute('src').catch(() => '') || ''
        return matchedImgSrc.includes(targetPhoto.name) ? true : null
      }, 8000, 800)
      historyPhotoMatched = !!photoImgOk
    }
  }
  report.metrics.fullTaskAndPhoto = { sawFreshRunning: !!sawFreshRunning, openDist: Number(openDist.toFixed(2)), navDist: Number(navDist.toFixed(2)), target: { x: Number(tx.toFixed(2)), y: Number(ty.toFixed(2)) }, dispatchCode: dispatchRes.body?.code, finalStatus: finalTask?.status || null, finalProgress: finalTask?.progress, taskReason: finalTask?.reason || '', newPhotoCount: newPhotos.length, targetPhoto, tsStable, jpegBytes, jpegValid, historyPhotoMatched, matchedImgSrc }
  await page.screenshot({ path: path.join(shotDir, 'zero-mock-08-history-real-photo.png'), fullPage: true })
  record('full-task-completed-and-real-photo-replay',
    dispatchRes.body?.code === 200 && finalTask?.status === 'completed' && Number(finalTask?.progress) === 100 && !!targetPhoto && tsStable && jpegValid && historyPhotoMatched,
    report.metrics.fullTaskAndPhoto)

  // 10D. 地图保存写真实独立 PGM/YAML 快照且不抢占实时 SLAM /map
  const mw = 20, mh = 20
  const gridData = new Array(mw * mh).fill(-1)
  const markerCells = [0, 5, 25, 210, 399]
  for (const idx of markerCells) gridData[idx] = 100
  const saveMapRes = await apiPost('/api/map/save_edited', { width: mw, height: mh, resolution: 0.05, origin: { x: 0, y: 0 }, data: gridData }, token)
  const yamlPath = saveMapRes.body?.data?.path || ''
  const pgmPath = yamlPath.replace(/\.yaml$/, '.pgm')
  let pgmCheckOk = false, pgmDetail = {}
  if (saveMapRes.body?.code === 200 && /^[\w./-]+$/.test(pgmPath)) {
    const pgm1 = sshBash(`cat '${pgmPath}'`)
    const m = pgm1.toString('latin1').match(/^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/)
    const headerLen = m ? m[0].length : 0
    const pw = m ? Number(m[1]) : 0, ph = m ? Number(m[2]) : 0
    let pixelOk = !!(m && pw === mw && ph === mh && pgm1.length === headerLen + mw * mh)
    const markerBytes = []
    if (pixelOk) {
      for (const idx of markerCells) {
        const row = Math.floor(idx / mw), col = idx % mw
        const pgmIndex = headerLen + (mh - 1 - row) * mw + col
        markerBytes.push(pgm1[pgmIndex])
        if (pgm1[pgmIndex] !== 0) pixelOk = false
      }
    }
    await sleep(4000)
    const pgm2 = sshBash(`cat '${pgmPath}'`)
    const stableOnDisk = pgm1.equals(pgm2)
    const liveSlam = await rosReadOnce('/map', 6000).catch(() => null)
    const slamAlive = Number(liveSlam?.info?.width || 0) > 0
    pgmCheckOk = pixelOk && stableOnDisk && slamAlive
    pgmDetail = { yamlPath, pgmPath, pw, ph, headerLen, totalBytes: pgm1.length, markerBytes, stableOnDisk, slamWidth: liveSlam?.info?.width }
  }
  report.metrics.mapSave = { code: saveMapRes.body?.code, ...pgmDetail }
  record('map-save-real-pgm-snapshot-no-slam-hijack', pgmCheckOk, report.metrics.mapSave)

  // 10D2. 右侧「保存栅格地图」通道（/map_convert_cmd）真实调用官方 slam_toolbox save_map 落盘验证
  const slamSaveStatus = await rosCallMapSaveAndWaitStatus(25000)
  let slamSaveFilesOk = false
  if (slamSaveStatus?.status === 'done' && typeof slamSaveStatus.path === 'string' && /^[\w./-]+$/.test(slamSaveStatus.path)) {
    try {
      sshBash(`test -s '${slamSaveStatus.path}.pgm' && test -s '${slamSaveStatus.path}.yaml' && head -c 2 '${slamSaveStatus.path}.pgm' | grep -q P5\n`)
      slamSaveFilesOk = true
    } catch { slamSaveFilesOk = false }
  }
  report.metrics.slamSaveService = { statusMsg: slamSaveStatus, filesOk: slamSaveFilesOk }
  record('map-convert-cmd-real-slam-save-service', slamSaveStatus?.status === 'done' && slamSaveFilesOk, report.metrics.slamSaveService)

  // 10E. 可选：重启官方 rosbridge 验证真实断连置灰/离线告警与自动重连恢复（--with-reconnect）
  if (process.argv.includes('--with-reconnect')) {
    sshBash('kill -TERM $(cat ~/ugv_sim/pids/rosbridge.pid) 2>/dev/null || true\npkill -TERM -f "rosbridge_server/rosbridge_websocket" 2>/dev/null || true\nsleep 1\nexit 0\n')
    const sawBridgeDown = await pollUntil(async () => {
      const info = await apiGet('/api/server/info')
      return info.body?.data?.bridgeConnected === false ? true : null
    }, 15000, 1000)
    await page.goto(BASE + '/monitor', { waitUntil: 'domcontentloaded' }).catch(() => {})
    const uiSawOffline = await pollUntil(async () => {
      const txt = await page.getByTestId('card-network').innerText().catch(() => '')
      return txt.includes('离线') ? true : null
    }, 15000, 1000)
    sshBash('cd ~/ugv_sim_pkg && ./sim_bringup.sh start\n', 90000)
    const recoveredBridge = await pollUntil(async () => {
      const info = await apiGet('/api/server/info')
      return info.body?.data?.bridgeConnected === true ? true : null
    }, 35000, 1500)
    const uiBackOnline = await pollUntil(async () => {
      const txt = await page.getByTestId('card-network').innerText().catch(() => '')
      return txt.includes('在线') ? true : null
    }, 25000, 1000)
    report.metrics.reconnect = { sawBridgeDown: !!sawBridgeDown, uiSawOffline: !!uiSawOffline, recoveredBridge: !!recoveredBridge, uiBackOnline: !!uiBackOnline }
    record('rosbridge-restart-real-offline-and-auto-reconnect', !!(sawBridgeDown && uiSawOffline && recoveredBridge && uiBackOnline), report.metrics.reconnect)
  }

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
