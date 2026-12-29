// 出厂 3 个任务模板零 Mock 逐个全程实测：状态 completed + 独立物理位移 + Gazebo 世界真值核对 + 真实抓拍/充电积分验证
// 用法: node scripts/verify-templates-vm.mjs [VM_IP]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const VM_IP = process.argv[2] || process.env.VM_IP || '192.168.88.128'
const BASE = process.env.ZERO_MOCK_BASE_URL || `http://${VM_IP}:3001`
const shotDir = path.join(rootDir, 'test-results', 'screenshots')
fs.mkdirSync(shotDir, { recursive: true })

const SSH_KEY = process.env.VM_SSH_KEY || path.join(rootDir, 'test-results', 'ssh', 'id_ed25519')
const KNOWN_HOSTS = process.env.VM_SSH_KNOWN_HOSTS || path.join(rootDir, 'test-results', 'ssh', 'known_hosts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function extractBraceBlock(text, openIdx) {
  let depth = 0
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}') { depth--; if (depth === 0) return text.slice(openIdx, i + 1) }
  }
  return ''
}

function readGazeboCarPose() {
  const out = execFileSync('ssh', [
    '-i', SSH_KEY, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${KNOWN_HOSTS}`, '-o', 'ConnectTimeout=10',
    `ugv@${VM_IP}`, "ign topic -e -t /world/ugv_world/dynamic_pose/info -n 1 2>/dev/null",
  ], { encoding: 'utf8', timeout: 25000, maxBuffer: 16 * 1024 * 1024 })
  let idx = 0
  while (true) {
    const p = out.indexOf('pose {', idx)
    if (p < 0) break
    const block = extractBraceBlock(out, out.indexOf('{', p))
    if (/name:\s*"ugv_car"/.test(block)) {
      const posAt = block.indexOf('position {')
      if (posAt >= 0) {
        const pb = extractBraceBlock(block, block.indexOf('{', posAt))
        const mx = pb.match(/x:\s*([-0-9.eE]+)/)
        const my = pb.match(/y:\s*([-0-9.eE]+)/)
        return { x: Number(mx ? mx[1] : 0), y: Number(my ? my[1] : 0) }
      }
    }
    idx = p + 6
  }
  throw new Error('Gazebo dynamic_pose 未找到 ugv_car 位姿')
}

function startRosStream(token) {
  const gpsSamples = []
  let lastOdom = null
  const u = new URL(BASE)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  u.pathname = '/api/rosbridge'
  u.search = ''
  if (token) u.searchParams.set('token', token)
  const ws = new WebSocket(u.toString())
  ws.on('open', () => {
    ws.send(JSON.stringify({ op: 'subscribe', topic: '/gps/fix', throttle_rate: 200 }))
    ws.send(JSON.stringify({ op: 'subscribe', topic: '/odom', throttle_rate: 200 }))
  })
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString())
      if (m.topic === '/gps/fix' && Number.isFinite(m.msg?.latitude)) {
        const cosLat = Math.cos((31.2304 * Math.PI) / 180)
        gpsSamples.push({ x: (m.msg.longitude - 121.4737) * 111320 * cosLat, y: (m.msg.latitude - 31.2304) * 111320, at: Date.now() })
      } else if (m.topic === '/odom') {
        lastOdom = m.msg?.pose?.pose?.position || null
      }
    } catch {}
  })
  return { gpsSamples, getLastOdom: () => lastOdom, close: () => { try { ws.close() } catch {} } }
}

async function apiGet(p, token) {
  const r = await fetch(BASE + p, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(15000) })
  return { status: r.status, body: await r.json() }
}

async function apiPost(p, body, token) {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}), signal: AbortSignal.timeout(20000),
  })
  return { status: r.status, body: await r.json() }
}

async function dismissDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const btn = page.locator('.el-message-box__btns button:visible, .el-overlay-message-box .el-button--primary:visible').first()
    if ((await btn.count()) && await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {})
      await sleep(250)
    } else break
  }
}

async function runOneTemplate(tpl, token, page) {
  const beforePhotos = new Set(((await apiGet('/api/history/photos', token)).body?.data || []).map((p) => p.id))
  const gzStart = readGazeboCarPose()
  const stream = startRosStream(token)
  await sleep(600)
  const steps = tpl.steps.map((s) => ({ type: s.type, params: s.params }))
  const cmdId = `tpl_verify_${tpl.id}_${Date.now()}`
  const t0 = Date.now()
  const disp = await apiPost('/api/tasks/dispatch', { steps, commandId: cmdId }, token)
  if (disp.body?.code !== 200) {
    stream.close()
    return { id: tpl.id, code: tpl.code, name: tpl.name, pass: false, reason: `dispatch 返回 ${JSON.stringify(disp.body)}` }
  }

  const samples = []
  const stepTransitions = []
  let lastStepIdx = -1
  let finalStatus = 'unknown'
  let finalReason = ''
  let finalProgress = 0
  let shotRunningTaken = false
  let seenRunning = false
  const deadline = Date.now() + 210000

  while (Date.now() < deadline) {
    const [stRes, csRes] = await Promise.all([apiGet('/api/tasks/status', token), apiGet('/api/control/state', token)])
    const st = stRes.body?.data || {}
    const cs = csRes.body?.data || {}
    const now = Date.now()
    const elapsedS = (now - t0) / 1000
    const bat = cs.battery
    const pos = cs.position ? { x: Number(cs.position.x), y: Number(cs.position.y) } : null
    samples.push({ t: Number(elapsedS.toFixed(2)), status: st.status, step: st.current_step, stepName: st.current_step_name, progress: st.progress, battery: bat, pos })
    if (st.status === 'running' && Number(st.total) === steps.length) {
      seenRunning = true
      if (st.current_step !== lastStepIdx) {
        lastStepIdx = st.current_step
        stepTransitions.push({ step: st.current_step, stepType: st.current_step_name, atSec: Number(elapsedS.toFixed(2)), worldPos: pos, battery: bat, note: st.note })
      }
    }
    if (!shotRunningTaken && seenRunning && Number(st.progress) >= 12 && page) {
      shotRunningTaken = true
      await dismissDialogs(page)
      await page.screenshot({ path: path.join(shotDir, `template-0${tpl.id}-running.png`) }).catch(() => {})
    }
    finalStatus = st.status || finalStatus
    finalReason = st.reason || ''
    finalProgress = Number(st.progress) || 0
    // 只有先观测到本任务的 running，才接受终态，防止读到上一任务的残留 error/completed
    if (seenRunning && (st.status === 'completed' || st.status === 'error' || st.status === 'stopped')) break
    await sleep(500)
  }

  // photo 步骤发抓拍后后台异步抓 JPEG 落盘，完成后给最多 10s 落盘窗口
  const newPhotos = []
  if (finalStatus === 'completed') {
    for (let i = 0; i < 20; i++) {
      const list = (await apiGet('/api/history/photos', token)).body?.data || []
      const fresh = list.filter((p) => !beforePhotos.has(p.id))
      if (fresh.length) { newPhotos.push(...fresh); break }
      await sleep(500)
    }
  }
  await sleep(1200)
  const gzEnd = readGazeboCarPose()
  const odomEnd = stream.getLastOdom()
  const lastPos = samples.filter((s) => s.pos).pop()?.pos || null
  stream.close()

  // 计算独立 GPS 天线航迹累计物理里程与位移
  let gpsPathLen = 0
  for (let i = 1; i < stream.gpsSamples.length; i++) {
    const a = stream.gpsSamples[i - 1], b = stream.gpsSamples[i]
    gpsPathLen += Math.hypot(b.x - a.x, b.y - a.y)
  }
  const gpsDisplacement = stream.gpsSamples.length >= 2
    ? Math.hypot(stream.gpsSamples[stream.gpsSamples.length - 1].x - stream.gpsSamples[0].x, stream.gpsSamples[stream.gpsSamples.length - 1].y - stream.gpsSamples[0].y)
    : 0

  const chargeSamples = samples.filter((s) => s.status === 'running' && s.stepName === 'charge' && typeof s.battery === 'number').map((s) => s.battery)
  const chargeStartSoc = chargeSamples.length ? chargeSamples[0] : null
  const chargeMaxSoc = chargeSamples.length ? Math.max(...chargeSamples) : null
  const chargeDelta = chargeSamples.length ? Number((chargeMaxSoc - chargeStartSoc).toFixed(2)) : null

  let photoCheck = { required: steps.some((s) => s.type === 'photo'), ok: true, count: newPhotos.length, bytes: 0 }
  if (photoCheck.required) {
    photoCheck.ok = newPhotos.length >= 1
    if (newPhotos.length) {
      const pr = await fetch(BASE + newPhotos[0].url, { signal: AbortSignal.timeout(10000) })
      const buf = Buffer.from(await pr.arrayBuffer())
      photoCheck.bytes = buf.length
      photoCheck.ts = newPhotos[0].ts
      photoCheck.id = newPhotos[0].id
      photoCheck.ok = photoCheck.ok && buf[0] === 0xff && buf[1] === 0xd8 && buf.length > 2000
    }
  }

  const hasCharge = steps.some((s) => s.type === 'charge')
  const chargeOk = !hasCharge || (chargeDelta !== null && (chargeDelta >= 2.0 || (chargeStartSoc !== null && chargeStartSoc >= 89)))
  const endFusedErr = lastPos ? Number(Math.hypot(lastPos.x - gzEnd.x, lastPos.y - gzEnd.y).toFixed(3)) : null
  // 轮式里程计原点为出生点 (-4,0)，理想无漂移 odom 应为 Gazebo 世界坐标减出生偏移
  const wheelOdomDriftEnd = odomEnd ? Number(Math.hypot(Number(odomEnd.x) - (gzEnd.x + 4), Number(odomEnd.y) - gzEnd.y).toFixed(3)) : null

  const checks = {
    dispatch200: true,
    statusCompleted: finalStatus === 'completed' && finalProgress === 100,
    physicalMoved: gpsPathLen > 2.0,
    localizationAccurateAtEnd: endFusedErr !== null && endFusedErr < 0.35,
    chargePhysicalRise: chargeOk,
    photoValid: photoCheck.ok,
  }
  const pass = Object.values(checks).every(Boolean)
  if (page) {
    await dismissDialogs(page)
    await page.screenshot({ path: path.join(shotDir, `template-0${tpl.id}-${pass ? 'completed' : 'failed'}.png`) }).catch(() => {})
  }

  const result = {
    id: tpl.id, code: tpl.code, name: tpl.name, pass, checks,
    durationSec: Number(((samples[samples.length - 1]?.t) || 0).toFixed(2)),
    finalStatus, finalProgress, finalReason,
    gpsPathLengthM: Number(gpsPathLen.toFixed(2)), gpsDisplacementM: Number(gpsDisplacement.toFixed(2)),
    gazeboStart: { x: Number(gzStart.x.toFixed(3)), y: Number(gzStart.y.toFixed(3)) },
    gazeboEnd: { x: Number(gzEnd.x.toFixed(3)), y: Number(gzEnd.y.toFixed(3)) },
    endFusedVsGazeboErrorM: endFusedErr,
    wheelOdomDriftAtEndM: wheelOdomDriftEnd,
    charge: hasCharge ? { startSocPct: chargeStartSoc, maxSocDuringChargePct: chargeMaxSoc, risePctPoint: chargeDelta, pass: chargeOk } : null,
    photo: photoCheck,
    stepTransitions,
    samplesCount: samples.length,
    batteryStartPct: samples[0]?.battery ?? null,
    batteryEndPct: samples[samples.length - 1]?.battery ?? null,
    samples: samples.filter((_, i) => i % 2 === 0),
  }
  console.log(`[${pass ? 'PASS' : 'FAIL'}] 模板 ${tpl.id} ${tpl.name} -> completed=${finalStatus} 耗时=${result.durationSec}s GPS里程=${result.gpsPathLengthM}m 定位误差=${endFusedErr}m 轮式漂移=${wheelOdomDriftEnd}m`, hasCharge ? `充电涨幅=${chargeDelta}个百分点` : '', photoCheck.required ? `新照片=${photoCheck.count}张 ${photoCheck.bytes}B` : '')
  if (!pass) console.log('  未过子项:', JSON.stringify(checks), 'reason:', finalReason)
  return result
}

async function main() {
  const login = await apiPost('/api/auth/login', { username: 'admin', password: 'admin123' })
  const token = login.body?.data?.access_token
  if (!token) throw new Error('管理员登录失败: ' + JSON.stringify(login.body))
  const info = (await apiGet('/api/server/info')).body?.data
  if (!info?.zeroMockBackend || !info?.bridgeConnected) throw new Error('VM 零 Mock 后端未就绪: ' + JSON.stringify(info))

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('login-username').fill('admin')
  await page.getByTestId('login-password').fill('admin123')
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/monitor', { timeout: 20000 })
  await page.goto(`${BASE}/control`, { waitUntil: 'domcontentloaded' })
  await sleep(2500)

  const tplRes = await apiGet('/api/task/template/all', token)
  const tpls = (tplRes.body?.data || []).filter((t) => [1, 2, 3].includes(Number(t.id))).sort((a, b) => Number(a.id) - Number(b.id))
  if (tpls.length !== 3) throw new Error('未从数据库读取到 3 个出厂模板')

  const results = []
  for (const tpl of tpls) {
    results.push(await runOneTemplate(tpl, token, page))
    await sleep(2000)
  }
  await browser.close()

  const report = {
    timestamp: new Date().toISOString(),
    vmIp: VM_IP,
    baseUrl: BASE,
    pass: results.every((r) => r.pass),
    passCount: results.filter((r) => r.pass).length,
    total: results.length,
    results,
  }
  const outPath = path.join(rootDir, 'test-results', 'template-verification-report.json')
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2))
  console.log(`报告已写入 ${outPath}，总计 ${report.passCount}/${report.total}，pass=${report.pass}`)
  process.exit(report.pass ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
