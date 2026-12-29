// 16 项原浏览器 FAIL 检查点修复复测（BUG-001～016 一一对应），在 5173 Vite external 与 VM 3001 双入口执行
// 用法: node scripts/verify-browser-bugfixes-vm.mjs [VM_IP]
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'test-results', 'bugfix-verification')
const shotRoot = path.join(outDir, 'screenshots')
fs.mkdirSync(shotRoot, { recursive: true })

const VM_IP = process.argv[2] || process.env.VM_IP || '192.168.88.128'
const VM_BASE = `http://${VM_IP}:3001`
const DEV_BASE = 'http://localhost:5173'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SSH_KEY = process.env.VM_SSH_KEY || path.join(rootDir, 'test-results', 'ssh', 'id_ed25519')
const KNOWN_HOSTS = process.env.VM_SSH_KNOWN_HOSTS || path.join(rootDir, 'test-results', 'ssh', 'known_hosts')
function sshBash(script, timeoutMs = 30000) {
  return execFileSync('ssh', ['-i', SSH_KEY, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${KNOWN_HOSTS}`, '-o', 'ConnectTimeout=10', `ugv@${VM_IP}`, 'bash', '-s'], { input: script, encoding: 'utf8', timeout: timeoutMs })
}

async function tcpOpen(port, host = '127.0.0.1', timeoutMs = 1000) {
  return new Promise((resolve) => {
    const s = new net.Socket()
    let done = false
    const fin = (v) => { if (!done) { done = true; s.destroy(); resolve(v) } }
    s.setTimeout(timeoutMs)
    s.once('connect', () => fin(true))
    s.once('timeout', () => fin(false))
    s.once('error', () => fin(false))
    s.connect(port, host)
  })
}

async function loginRest(u, p) {
  const r = await fetch(`${VM_BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }),
  })
  return (await r.json()).data.access_token
}

async function api(method, p, body, token) {
  const headers = token ? { Authorization: `Bearer ${token}`, Connection: 'close' } : { Connection: 'close' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(VM_BASE + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) })
  let b = null
  try { b = await r.json() } catch { /* ignore */ }
  return { status: r.status, body: b }
}

let viteProc = null
let adminToken = ''
const report = { timestamp: new Date().toISOString(), vmIp: VM_IP, entries: {}, summary: { totalBugs: 16, bugsPassAllEntries: 0 }, pass: false }

function rec(entryKey, bugId, checkpoint, pass, detail = {}) {
  const e = report.entries[entryKey]
  e.checks[bugId] = { checkpoint, pass: !!pass, detail }
  console.log(`[${entryKey}] ${pass ? 'PASS' : 'FAIL'} ${bugId} (${checkpoint}) ->`, JSON.stringify(detail).slice(0, 260))
}

async function shot(page, entryKey, name) {
  const dir = path.join(shotRoot, entryKey)
  fs.mkdirSync(dir, { recursive: true })
  const p = path.join(dir, `${name}.png`)
  await page.screenshot({ path: p, fullPage: false }).catch(() => {})
  return path.relative(rootDir, p)
}

async function loginUi(page, username, password, remember = true) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  const cb = page.locator('.remember-row .el-checkbox').first()
  const checked = await cb.locator('input').isChecked().catch(() => true)
  if (checked !== remember) await cb.click()
  await page.getByTestId('login-username').fill(username)
  await page.getByTestId('login-password').fill(password)
  await page.getByTestId('login-submit').click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20000 })
  await page.waitForTimeout(800)
}

async function enterSlam(page) {
  if (!page.url().includes('/monitor')) await page.goto('/monitor', { waitUntil: 'domcontentloaded' })
  await page.locator('[data-testid="map-tab-switch"] label', { hasText: 'SLAM 工作台' }).click()
  await page.locator('.slam-workbench').waitFor({ state: 'visible', timeout: 12000 })
  await page.waitForTimeout(800)
}

async function selectSub(page, subLabel, parentLabel = '建图') {
  const sub = page.locator('.slam-workbench .sub-btn').filter({ hasText: subLabel }).first()
  if (!(await sub.isVisible().catch(() => false))) {
    await page.locator('.slam-workbench .tree-parent').filter({ hasText: parentLabel }).first().click()
  }
  await sub.click()
  await page.waitForTimeout(400)
}

async function dismissBoxes(page) {
  for (let i = 0; i < 3; i++) {
    const btn = page.locator('.el-message-box:visible .el-message-box__btns button').last()
    if (await btn.count() && await btn.isVisible().catch(() => false)) {
      const txt = (await btn.innerText().catch(() => '')) || ''
      if (txt.includes('确认解锁') || txt.includes('确认删除') || txt.includes('确认覆盖')) break
      await btn.click({ timeout: 1500 }).catch(() => {})
      await sleep(200)
    } else break
  }
}

async function resetVmSafe() {
  try {
    await api('POST', '/api/control/estop/release', {}, adminToken)
    await api('POST', '/api/tasks/control', { action: 'stop' }, adminToken)
    await api('POST', '/api/control/test-condition', { condition: 'normal' }, adminToken)
    await api('POST', '/api/control/command', { type: 'velocity', linear: 0, angular: 0 }, adminToken)
    await api('POST', '/api/slam/mapping', { action: 'start' }, adminToken)
  } catch { /* ignore */ }
}

// 各检查函数：返回 { pass, detail, screenshots }
const checks = {
  async 'BUG-001'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    const autoApi = []
    p.on('request', (r) => {
      const u = new URL(r.url())
      if (u.pathname.startsWith('/api/') && u.pathname !== '/api/auth/login' && u.pathname !== '/api/auth/logout' && u.pathname !== '/api/ws') {
        autoApi.push({ url: u.pathname, hasAuth: !!r.headers()['authorization'] })
      }
    })
    await loginUi(p, 'admin', 'admin123', false)
    const ls = await p.evaluate(() => localStorage.getItem('Admin-Token'))
    const ss = await p.evaluate(() => sessionStorage.getItem('Admin-Token'))
    await p.waitForTimeout(1800)
    const expiredModal = await p.locator('.el-message-box').filter({ hasText: '登录状态已过期' }).count()
    await shot(p, entryKey, 'bug-001-monitor-session-storage')
    await p.reload({ waitUntil: 'domcontentloaded' })
    const afterReloadUrl = p.url()
    const stayed = new URL(afterReloadUrl).pathname === '/monitor'
    const needAuth = autoApi.filter((r) => !r.url.endsWith('/api/auth/login'))
    await p.close()
    return { pass: ls === null && !!ss && expiredModal === 0 && stayed && needAuth.length >= 2 && needAuth.every((r) => r.hasAuth), detail: { localStorageToken: ls, sessionTokenSet: !!ss, expiredModal, afterReloadPath: new URL(afterReloadUrl).pathname, autoApiRequestsWithAuth: `${needAuth.filter((r) => r.hasAuth).length}/${needAuth.length}` } }
  },

  async 'BUG-003'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await p.goto('/users')
    await p.getByTestId('user-table').waitFor()
    await p.route('**/api/system/users/*/role', async (route) => {
      if (route.request().method() === 'PUT') await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 500, msg: '模拟后端角色服务异常' }) })
      else await route.continue()
    })
    const row = p.getByTestId('user-table').locator('tbody tr').filter({ hasText: 'operator' }).first()
    await row.locator('.el-select').click()
    await p.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: '查看员' }).first().click()
    await p.locator('.el-message').filter({ hasText: '模拟后端角色服务异常' }).first().waitFor({ timeout: 6000 })
    await p.waitForTimeout(300)
    const toastCount = await p.locator('.el-message:visible').filter({ hasText: '模拟后端角色服务异常' }).count()
    const roleTag = await row.locator('.el-tag').first().innerText()
    const s = await shot(p, entryKey, 'bug-003-single-error-toast')
    await p.unroute('**/api/system/users/*/role')
    await p.close()
    return { pass: toastCount === 1 && roleTag.includes('操作员'), detail: { toastCount, roleAfterRollback: roleTag, screenshots: [s] } }
  },

  async 'BUG-005'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'viewer', 'viewer123', true)
    await enterSlam(p)
    await p.locator('.slam-workbench .tool-btn').filter({ hasText: '导航' }).first().click()
    await p.waitForTimeout(500)
    const wb = p.locator('.slam-workbench')
    const addWp = await wb.locator('button').filter({ hasText: '添加航点' }).count()
    const startInsp = await wb.locator('button').filter({ hasText: /开始巡检|开始任务/ }).count()
    const readonlyNotice = await p.getByTestId('slam-readonly-notice').count()
    const s = await shot(p, entryKey, 'bug-005-viewer-inspection-hidden')

    // 线级验证 viewer 直发 /inspection_cmd 与 /waypoints_json 被网关拒绝（admin 阳性对照已由 verify-bugfixes-vm 验证）
    const st0 = (await api('GET', '/api/control/state', undefined, adminToken)).body.data.position
    const wsRes = await p.evaluate(async () => {
      const tk = localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || ''
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/rosbridge?token=${encodeURIComponent(tk)}`)
      return new Promise((resolve) => {
        let rejects = 0
        const timer = setTimeout(() => { try { ws.close() } catch {}; resolve({ rejects }) }, 3500)
        ws.onopen = () => {
          ws.send(JSON.stringify({ op: 'advertise', topic: '/waypoints_json', type: 'std_msgs/msg/String' }))
          ws.send(JSON.stringify({ op: 'publish', topic: '/waypoints_json', msg: { data: '[{"x":1,"y":1,"yaw":0}]' } }))
          ws.send(JSON.stringify({ op: 'publish', topic: '/inspection_cmd', msg: { data: '{"cmd":"start"}' } }))
          ws.send(JSON.stringify({ op: 'publish', topic: '/waypoint_user_path', msg: { header: { frame_id: 'map' }, poses: [{ pose: { position: { x: 1, y: 1 } } }] } }))
        }
        ws.onmessage = (ev) => {
          const m = JSON.parse(String(ev.data))
          if (m.op === 'status' && m.level === 'error') rejects += 1
          if (rejects >= 3) { clearTimeout(timer); setTimeout(() => { ws.close(); resolve({ rejects }) }, 150) }
        }
      })
    })
    await p.waitForTimeout(1200)
    const st1 = (await api('GET', '/api/control/state', undefined, adminToken)).body.data.position
    const moved = Math.hypot(st1.x - st0.x, st1.y - st0.y)
    await p.close()
    return { pass: addWp === 0 && startInsp === 0 && readonlyNotice === 1 && wsRes.rejects >= 3 && moved < 0.08, detail: { addWpVisible: addWp, startInspVisible: startInsp, readonlyNotice, gatewayRejects: wsRes.rejects, movedMeters: Number(moved.toFixed(4)), screenshots: [s] } }
  },

  async 'BUG-004'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'viewer', 'viewer123', true)
    await enterSlam(p)
    const saveBtnCount = await p.locator('.slam-workbench .save-btn').count()
    const pencilCount = await p.locator('.slam-workbench').getByRole('button', { name: '画笔', exact: true }).count()
    const s = await shot(p, entryKey, 'bug-004-viewer-map-save-hidden')
    const tk = await p.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || '')
    const resp = await p.request.post((entryKey === 'dev5173' ? DEV_BASE : VM_BASE) + '/api/map/save_edited', {
      headers: { Authorization: `Bearer ${tk}` }, data: { width: 2, height: 2, data: [0, 0, 0, 0] },
    })
    await p.close()
    return { pass: saveBtnCount === 0 && pencilCount === 0 && resp.status() === 403, detail: { saveButtonCount: saveBtnCount, pencilCount, apiStatus: resp.status(), screenshots: [s] } }
  },

  async 'BUG-002'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'viewer', 'viewer123', true)
    await enterSlam(p)
    const wb = p.locator('.slam-workbench')
    const checksText = {}
    for (const label of ['开始任务', '画笔', '橡皮擦', '禁行区·多边形', '智能跟随', '断开连接', '保存修补地图']) {
      checksText[label] = await wb.locator('button').filter({ hasText: label }).count()
    }
    checksText['保存并上传'] = await wb.locator('button').filter({ hasText: '保存并上传' }).count()
    checksText['save-annotations-btn'] = await wb.getByTestId('save-annotations-btn').count()
    const s = await shot(p, entryKey, 'bug-002-viewer-slam-buttons')
    const totalVisible = Object.values(checksText).reduce((a, b) => a + b, 0)
    await p.close()
    return { pass: totalVisible === 0, detail: { buttonsFound: checksText, screenshots: [s] } }
  },

  async 'BUG-008'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await enterSlam(p)
    const txt = await p.locator('.slam-workbench .bottom-bar .ws-value').innerText({ timeout: 8000 })
    const s = await shot(p, entryKey, 'bug-008-bottombar-ws-url')
    await p.close()
    return { pass: txt !== 'ws://ok' && txt.includes('ws') && txt.includes('rosbridge'), detail: { websocketLabel: txt, screenshots: [s] } }
  },

  async 'BUG-007'(ctx, entryKey) {
    const name = `qa_ui_${entryKey}_${String(Date.now()).slice(-6)}`
    const p = await ctx.newPage()
    await p.bringToFront()
    let pass = false
    const details = {}
    try {
      await loginUi(p, 'admin', 'admin123', true)
      await enterSlam(p)
      await selectSub(p, '地图控制')
      await p.getByTestId('map-save-btn').click()
      const box = p.locator('.el-message-box:visible')
      await box.locator('input').fill(name)
      await box.getByRole('button', { name: '保存', exact: true }).click()
      await p.locator('.el-message').filter({ hasText: '地图已保存: ' + name }).first().waitFor({ timeout: 25000 })
      details.savedToast = true

      // 刷新后地图管理下拉仍在
      await p.reload({ waitUntil: 'domcontentloaded' })
      await enterSlam(p)
      await selectSub(p, '地图管理')
      await p.getByTestId('map-select').click()
      const opt = p.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: name }).first()
      await opt.waitFor({ state: 'visible', timeout: 10000 })
      details.presentAfterReload = true
      const s1 = await shot(p, entryKey, 'bug-007-option-after-refresh')
      await opt.click()

      await p.getByTestId('map-load-btn').click()
      await p.getByTestId('snapshot-banner').waitFor({ state: 'visible', timeout: 10000 })
      const mapNameShown = await p.locator('.slam-workbench .map-name').innerText()
      const s2 = await shot(p, entryKey, 'bug-007-snapshot-preview')
      details.mapNameShown = mapNameShown
      details.screenshots = [s1, s2]

      await p.getByTestId('return-live-map-btn').click()
      await p.getByTestId('snapshot-banner').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})

      await p.getByTestId('map-delete-btn').click()
      await p.locator('.el-message-box:visible').getByRole('button', { name: '确认删除', exact: true }).click()
      await p.locator('.el-message').filter({ hasText: '地图已删除' }).first().waitFor({ timeout: 10000 })
      const list = await api('GET', '/api/maps', undefined, adminToken)
      details.presentAfterDelete = (list.body?.data || []).some((m) => m.name === name)
      pass = mapNameShown.includes(name) && !details.presentAfterDelete
    } catch (e) {
      details.error = String(e?.message || e).slice(0, 300)
    } finally {
      await api('DELETE', `/api/maps/${encodeURIComponent(name)}`, undefined, adminToken).catch(() => {})
      await p.close()
    }
    return { pass, detail: details }
  },

  async 'BUG-006'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    const details = {}
    try {
      await loginUi(p, 'admin', 'admin123', true)
      await enterSlam(p)
      await selectSub(p, '地图控制')
      // 初始建图态与真实 SLAM 状态一致（允许初始是暂停但入口同步后一致）
      const st0 = await api('GET', '/api/slam/mapping', undefined, adminToken)
      await p.waitForTimeout(1200)
      details.initialBackendMapping = st0.body?.data?.mapping
      // 确保当前为运行态后再点暂停
      if (!st0.body?.data?.mapping) {
        await p.getByTestId('map-resume-btn').click()
        await p.waitForTimeout(1200)
      }
      details.pauseInitiallyEnabled = await p.getByTestId('map-pause-btn').isEnabled()
      const [pauseResp] = await Promise.all([
        p.waitForResponse((r) => r.url().includes('/api/slam/mapping') && r.request().method() === 'POST', { timeout: 20000 }),
        p.getByTestId('map-pause-btn').click(),
      ])
      details.pauseHttp = pauseResp.status()
      details.pauseRespBody = await pauseResp.json().catch(() => null)
      await expectDisabled(p.getByTestId('map-pause-btn'))
      const stPaused = await api('GET', '/api/slam/mapping', undefined, adminToken)
      const rosParamPaused = sshBash("set +u; source /opt/ros/humble/setup.bash; set -u; ros2 param get /slam_toolbox paused_new_measurements 2>/dev/null").includes('True')
      const s = await shot(p, entryKey, 'bug-006-paused-real')
      details.screenshots = [s]

      const [resumeResp] = await Promise.all([
        p.waitForResponse((r) => r.url().includes('/api/slam/mapping') && r.request().method() === 'POST', { timeout: 20000 }),
        p.getByTestId('map-resume-btn').click(),
      ])
      details.resumeHttp = resumeResp.status()
      await expectEnabled(p.getByTestId('map-pause-btn'), true)
      const stResumed = await api('GET', '/api/slam/mapping', undefined, adminToken)
      const rosParamResumed = sshBash("set +u; source /opt/ros/humble/setup.bash; set -u; ros2 param get /slam_toolbox paused_new_measurements 2>/dev/null").includes('False')
      details.pausedApi = stPaused.body?.data
      details.rosParamPausedTrue = rosParamPaused
      details.resumedApi = stResumed.body?.data
      details.rosParamResumedFalse = rosParamResumed
      return {
        pass: details.pauseInitiallyEnabled && details.pauseHttp === 200 && details.resumeHttp === 200 && stPaused.body?.data?.mapping === false && rosParamPaused && stResumed.body?.data?.mapping === true && rosParamResumed,
        detail: details,
      }
    } catch (e) {
      details.error = String(e?.message || e).slice(0, 300)
      return { pass: false, detail: details }
    } finally {
      await api('POST', '/api/slam/mapping', { action: 'start' }, adminToken).catch(() => {})
      await p.close()
    }
  },

  async 'BUG-009'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.addInitScript(() => {
      const OrigWS = window.WebSocket
      window.__wsUrls = []
      const Wrapped = function (url, ...rest) {
        window.__wsUrls.push(String(url))
        return new OrigWS(url, ...rest)
      }
      Wrapped.prototype = OrigWS.prototype
      Wrapped.CONNECTING = OrigWS.CONNECTING; Wrapped.OPEN = OrigWS.OPEN; Wrapped.CLOSING = OrigWS.CLOSING; Wrapped.CLOSED = OrigWS.CLOSED
      window.WebSocket = Wrapped
    })
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await enterSlam(p)
    await p.waitForTimeout(1000)
    const activeUrls = await p.evaluate(() => window.__wsUrls.filter((u) => u.includes('/api/rosbridge')))
    const activeUrl = activeUrls[activeUrls.length - 1] || ''
    const au = new URL(activeUrl)

    // 先断开（若在线）再打开连接弹窗
    if (await p.getByTestId('slam-disconnect-btn').count()) {
      await p.getByTestId('slam-disconnect-btn').click()
      await p.waitForTimeout(600)
    }
    await p.getByTestId('slam-connect-btn').click()
    await p.getByTestId('connect-ip-input').waitFor({ state: 'visible', timeout: 8000 })
    const preIp = await p.getByTestId('connect-ip-input').inputValue()
    const prePort = await p.getByTestId('connect-port-input').inputValue()

    await p.evaluate(() => { window.__wsUrls.length = 0 })
    await p.getByTestId('connect-ip-input').fill('192.0.2.123')
    await p.getByTestId('connect-port-input').fill('19099')
    await p.locator('.connect-dialog').getByRole('button', { name: '开始连接' }).click()
    await p.waitForTimeout(1800)
    const newUrls = await p.evaluate(() => window.__wsUrls)
    const s = await shot(p, entryKey, 'bug-009-connect-dialog-target')
    await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
    await p.close()

    const preOk = preIp === au.hostname && prePort === (au.port || (au.protocol === 'wss:' ? '443' : '80'))
    const usedInput = newUrls.some((u) => u.includes('192.0.2.123:19099') && u.includes('/api/rosbridge'))
    const ignoredOld = !newUrls.some((u) => u.includes(':9090'))
    return { pass: preOk && usedInput && ignoredOld, detail: { activeWsUrl: activeUrl.replace(/token=[^&]+/, 'token=***'), preIp, prePort, newWebSocketUrls: newUrls.map((u) => u.replace(/token=[^&]+/, 'token=***')), screenshots: [s] } }
  },

  async 'BUG-010'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    const details = {}
    try {
      await loginUi(p, 'admin', 'admin123', true)
      await p.goto('/control')
      await p.locator('.layout-header').first().waitFor()
      await p.getByTestId('estop-control-btn').click()
      await p.locator('[data-testid="estop-banner"]:visible').first().waitFor({ timeout: 8000 })
      await p.reload({ waitUntil: 'domcontentloaded' })
      await p.locator('[data-testid="estop-banner"]:visible').first().waitFor({ timeout: 15000 })
      await p.waitForTimeout(800)
      const bannerCount = await p.locator('[data-testid="estop-banner"]:visible').count()
      const lockTag = await p.locator('text=急停锁定中').count()
      const dpadDisabled = await p.getByTestId('dpad-up').first().isDisabled()
      const unlockVisible = await p.getByTestId('estop-release-btn').first().isVisible()
      const state = await api('GET', '/api/control/state', undefined, adminToken)
      const cmdTry = await api('POST', '/api/control/command', { type: 'velocity', linear: 0.4 }, adminToken)
      const s = await shot(p, entryKey, 'bug-010-after-reload-still-locked')
      Object.assign(details, { bannerCount, lockTag, dpadDisabled, unlockVisible, backendEstopActive: state.body?.data?.estopActive, commandHttp: cmdTry.status, screenshots: [s] })

      await p.getByTestId('estop-release-btn').first().click()
      await p.getByRole('button', { name: '确认解锁' }).click()
      await p.locator('[data-testid="estop-banner"]:visible').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
      await p.waitForTimeout(800)
      details.bannerAfterRelease = await p.locator('[data-testid="estop-banner"]:visible').count()
      const pass = bannerCount >= 1 && dpadDisabled && unlockVisible && state.body?.data?.estopActive === true && cmdTry.status === 423 && details.bannerAfterRelease === 0
      await p.close()
      return { pass, detail: details }
    } catch (e) {
      details.error = String(e?.message || e).slice(0, 250)
      await p.close().catch(() => {})
      return { pass: false, detail: details }
    } finally {
      await api('POST', '/api/control/estop/release', {}, adminToken).catch(() => {})
    }
  },

  async 'BUG-013'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await p.goto('/alarms')
    await p.getByRole('tab', { name: '操作与任务日志' }).click()
    await p.waitForTimeout(600)
    const tk = await p.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || '')
    const srvResp = await p.request.get('/api/control/logs', { headers: { Authorization: `Bearer ${tk}` } })
    const srvCount = ((await srvResp.json()).data || []).length
    await p.getByRole('button', { name: '同步车端日志' }).click()
    await p.waitForTimeout(1000)
    const summary = await p.locator('.log-summary-line').innerText()
    const m = summary.match(/共\s*(\d+)\s*条/)
    const shown = m ? Number(m[1]) : 0
    const s = await shot(p, entryKey, 'bug-013-logs-synced')
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.getByTestId('export-tasklog-csv').click()])
    const csvPath = path.join(outDir, `logs_export_${entryKey}.csv`)
    await dl.saveAs(csvPath)
    const lines = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean)
    await p.close()
    return { pass: srvCount > 0 && shown >= Math.min(500, srvCount) && lines.length > 1, detail: { serverLogCount: srvCount, uiShownCount: shown, csvBytes: fs.statSync(csvPath).size, csvRowsInclHeader: lines.length, screenshots: [s] } }
  },

  async 'BUG-012'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await p.goto('/alarms')
    await p.getByTestId('open-rules-btn').waitFor({ timeout: 10000 })
    const rounds = []
    for (let i = 0; i < 3; i++) {
      await p.getByTestId('open-rules-btn').click()
      await p.locator('.el-drawer:visible').waitFor()
      await p.waitForTimeout(700)
      await p.getByTestId('cancel-rules-btn').click({ timeout: 4000 })
      await p.waitForTimeout(700)
      const stillOpen = await p.locator('.el-drawer:visible').count()
      rounds.push({ round: i + 1, closedOnFirstClick: stillOpen === 0 })
      if (stillOpen !== 0) await p.keyboard.press('Escape').catch(() => {})
    }
    const s = await shot(p, entryKey, 'bug-012-drawer-closed')
    await p.close()
    return { pass: rounds.every((r) => r.closedOnFirstClick), detail: { rounds, screenshots: [s] } }
  },

  async 'BUG-011'(ctx, entryKey) {
    // 强制走 ElNotification 降级分支，真实触发新告警后不等通知消退立即点击横幅声音开关
    const p = await ctx.newPage()
    await p.addInitScript(() => { try { delete window.Notification } catch { /* ignore */ } })
    await p.bringToFront()
    const details = {}
    try {
      await loginUi(p, 'admin', 'admin123', true)
      await p.goto('/monitor')
      await p.locator('.layout-header').first().waitFor()
      await api('POST', '/api/control/test-condition', { condition: 'normal' }, adminToken)
      await sleep(500)
      await api('POST', '/api/control/test-condition', { condition: 'overspeed_drive' }, adminToken)
      await p.locator('.el-notification:visible').first().waitFor({ state: 'visible', timeout: 30000 })
      await p.getByTestId('alarm-sound-toggle').first().waitFor({ state: 'visible', timeout: 10000 })
      const before = await p.getByTestId('alarm-sound-toggle').first().innerText()
      let clickOk = false
      let after = before
      try {
        await p.getByTestId('alarm-sound-toggle').first().click({ timeout: 4000 })
        clickOk = true
        after = await p.getByTestId('alarm-sound-toggle').first().innerText()
      } catch (e) { details.clickError = String(e?.message || e).slice(0, 160) }
      const notifPos = await p.locator('.el-notification:visible').first().evaluate((el) => ({ cls: el.className, rect: el.getBoundingClientRect().top })).catch(() => null)
      const s = await shot(p, entryKey, 'bug-011-notification-not-covering-banner')
      Object.assign(details, { clickOk, before, after, notifPos, screenshots: [s] })
      return { pass: clickOk, detail: details }
    } catch (e) {
      details.error = String(e?.message || e).slice(0, 250)
      await p.close().catch(() => {})
      return { pass: false, detail: details }
    } finally {
      await api('POST', '/api/control/test-condition', { condition: 'normal' }, adminToken).catch(() => {})
      await p.close().catch(() => {})
    }
  },

  async 'BUG-014'(ctx, entryKey) {
    const p = await ctx.newPage()
    await p.bringToFront()
    const details = {}
    try {
      await loginUi(p, 'admin', 'admin123', true)
      // 先在页面内用真实历史抓拍照片验证静态代理返回 image/jpeg 并可解码
      const photos = await api('GET', '/api/history/photos', undefined, adminToken)
      const latest = photos.body?.data?.[0]
      if (!latest) { await p.close(); return { pass: false, detail: { error: '无历史真实照片' } } }
      const photoCheck = await p.evaluate(async (url) => {
        const r = await fetch(url)
        const ct = r.headers.get('content-type') || ''
        const blob = await r.blob()
        const objUrl = URL.createObjectURL(blob)
        const dims = await new Promise((resolve) => {
          const im = new Image()
          im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight })
          im.onerror = () => resolve({ w: 0, h: 0 })
          im.src = objUrl
        })
        URL.revokeObjectURL(objUrl)
        return { status: r.status, contentType: ct, ...dims }
      }, latest.url)
      Object.assign(details, { photoUrl: latest.url, photoCheck })

      // UI 回放游标对准照片 ±5s 验证页面 <img data-testid="replay-real-photo"> 真实解码
      await p.goto('/history')
      await p.getByTestId('history-query-btn').waitFor({ timeout: 10000 })
      await p.getByTestId('history-query-btn').click()
      await p.waitForTimeout(2500)
      const slider = p.getByTestId('trajectory-replay-panel').locator('[role="slider"]').first()
      if (await slider.count()) {
        const timeText = async () => {
          const t = (await p.getByTestId('replay-current-time').innerText()).trim()
          return Date.parse(t.replace(/\//g, '-').replace(' ', 'T'))
        }
        const maxIdx = Number(await slider.getAttribute('aria-valuemax') || 0)
        const runway = p.getByTestId('trajectory-replay-panel').locator('.el-slider__runway').first()
        const box = await runway.boundingBox()
        if (box && maxIdx > 0) {
          // 二分查找游标位置，使回放时间收敛到照片时间 ±4.5s 内（与抽样点数无关）
          let lo = 0, hi = maxIdx
          for (let step = 0; step < 16; step++) {
            const mid = Math.round((lo + hi) / 2)
            await p.mouse.click(box.x + box.width * (mid / maxIdx), box.y + box.height / 2)
            await p.waitForTimeout(160)
            const cur = await timeText()
            if (Number.isFinite(cur) && Math.abs(cur - latest.ts) <= 4000) break
            if (cur < latest.ts) lo = Math.min(maxIdx, mid + 1)
            else hi = Math.max(0, mid - 1)
          }
          // 方向键精修（一进 ±4s 窗口立即停，最多 80 步兜底）
          await slider.focus()
          for (let k = 0; k < 80; k++) {
            const cur = await timeText()
            if (Number.isFinite(cur) && Math.abs(cur - latest.ts) <= 4000) break
            await p.keyboard.press(cur < latest.ts ? 'ArrowRight' : 'ArrowLeft')
            await p.waitForTimeout(45)
          }
          details.cursorTime = await timeText()
          details.targetPhotoTs = latest.ts
          details.timeDiffMs = Number.isFinite(details.cursorTime) ? Math.abs(details.cursorTime - latest.ts) : null
        }
      }
      const img = p.getByTestId('replay-real-photo')
      const uiImgOk = await img.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)
      let uiNatural = 0
      let uiSrc = ''
      if (uiImgOk) {
        await p.waitForTimeout(800)
        uiNatural = await img.evaluate((el) => el.naturalWidth)
        uiSrc = await img.getAttribute('src') || ''
      }
      const s = await shot(p, entryKey, 'bug-014-photo-proxy-and-ui')
      details.uiRealPhotoVisible = uiImgOk
      details.uiImgNaturalWidth = uiNatural
      details.uiImgSrc = uiSrc
      details.screenshots = [s]
      await p.close()
      const proxyOk = photoCheck.status === 200 && (photoCheck.contentType || '').includes('image/jpeg') && photoCheck.w > 0
      const uiOk = uiImgOk && uiNatural > 0 && uiSrc.startsWith('/history-photos/')
      return { pass: proxyOk && uiOk, detail: { ...details, proxyOk, uiOk } }
    } catch (e) {
      details.error = String(e?.message || e).slice(0, 250)
      await p.close().catch(() => {})
      return { pass: false, detail: details }
    }
  },

  async 'BUG-015'(ctx, entryKey, browser) {
    const baseURL = ctx._options.baseURL
    const results = {}
    for (const role of ['admin', 'viewer', 'operator']) {
      const mctx = await browser.newContext({ viewport: { width: 375, height: 667 }, baseURL, isMobile: true, hasTouch: true })
      const p = await mctx.newPage()
      await p.bringToFront()
      try {
        await loginUi(p, role, `${role}123`, true)
        await p.getByTestId('mobile-menu-btn').click()
        await p.getByTestId('mobile-logout-btn').waitFor({ state: 'visible', timeout: 5000 })
        const hasUsersMenu = await p.getByTestId('mobile-nav-users').count()
        const hasHistoryMenu = await p.getByTestId('mobile-nav-history').count()
        const tabbarText = await p.locator('.van-tabbar').innerText()
        let navigatedUsers = false
        if (role === 'admin') {
          await p.getByTestId('mobile-nav-users').click()
          await p.waitForURL(/\/users$/, { timeout: 8000 })
          navigatedUsers = true
          await p.getByTestId('mobile-menu-btn').click()
        } else {
          await p.getByTestId('mobile-nav-history').click()
          await p.waitForURL(/\/history$/, { timeout: 8000 })
          await p.getByTestId('mobile-menu-btn').click()
        }
        await p.getByTestId('mobile-logout-btn').click()
        await p.waitForURL(/\/login/, { timeout: 8000 })
        const loggedOut = p.url().includes('/login')
        if (role === 'admin') await shot(p, entryKey, 'bug-015-mobile-after-logout')
        results[role] = { hasUsersMenu: hasUsersMenu > 0, hasHistoryMenu: hasHistoryMenu > 0, tabbarHasHistory: tabbarText.includes('历史'), navigatedUsers, loggedOut }
      } catch (e) {
        results[role] = { error: String(e?.message || e).slice(0, 150) }
      } finally {
        await mctx.close().catch(() => {})
      }
    }
    const adminOk = results.admin?.hasUsersMenu && results.admin?.navigatedUsers && results.admin?.tabbarHasHistory && results.admin?.loggedOut
    const opOk = results.operator?.hasHistoryMenu && results.operator?.tabbarHasHistory && results.operator?.loggedOut
    const viewOk = results.viewer?.hasHistoryMenu && results.viewer?.tabbarHasHistory && !results.viewer?.hasUsersMenu && results.viewer?.loggedOut
    return { pass: !!(adminOk && opOk && viewOk), detail: results }
  },

  async 'BUG-016'(ctx, entryKey, browser) {
    const baseURL = ctx._options.baseURL
    const mctx = await browser.newContext({ viewport: { width: 375, height: 667 }, baseURL, isMobile: true, hasTouch: true })
    const p = await mctx.newPage()
    await p.bringToFront()
    await loginUi(p, 'admin', 'admin123', true)
    await p.goto('/alarms')
    await p.waitForTimeout(1200)
    const s1 = await shot(p, entryKey, 'bug-016-alarms-mobile-before')
    const hits = await p.evaluate(() => Array.from(document.querySelectorAll('.van-tabbar .van-tabbar-item')).map((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { text: el.textContent?.trim(), insideTabbar: !!(hit && hit.closest('.van-tabbar')), hitCls: hit ? String(hit.className) : '' }
    }))
    const clicked = []
    for (const label of ['监控', '感知', '控制', '告警/日志', '历史']) {
      try {
        await p.locator('.van-tabbar-item').filter({ hasText: label }).first().click({ timeout: 5000 })
        await p.waitForTimeout(400)
        clicked.push({ label, ok: true, path: new URL(p.url()).pathname })
      } catch (e) {
        clicked.push({ label, ok: false })
      }
    }
    await p.locator('.van-tabbar-item').filter({ hasText: '告警' }).first().click({ timeout: 5000 }).catch(() => {})
    await p.waitForTimeout(500)
    const s2 = await shot(p, entryKey, 'bug-016-after-tab-clicks')
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    await mctx.close()
    return { pass: hits.every((h) => h.insideTabbar) && clicked.every((c) => c.ok) && overflow <= 1, detail: { hits, clicked, overflowPx: overflow, screenshots: [s1, s2] } }
  },
}

async function expectDisabled(loc) {
  for (let i = 0; i < 20; i++) { if (await loc.isDisabled()) return; await sleep(200) }
  throw new Error('locator 未变为 disabled')
}
async function expectEnabled(loc, enabled) {
  for (let i = 0; i < 20; i++) { if ((await loc.isEnabled()) === enabled) return; await sleep(200) }
  throw new Error('locator 未变为目标 enabled=' + enabled)
}

const ALL_BUGS = ['BUG-001', 'BUG-002', 'BUG-003', 'BUG-004', 'BUG-005', 'BUG-006', 'BUG-007', 'BUG-008', 'BUG-009', 'BUG-010', 'BUG-011', 'BUG-012', 'BUG-013', 'BUG-014', 'BUG-015', 'BUG-016']
const onlyArg = process.argv.find((a) => a.startsWith('--only='))
const order = onlyArg ? ALL_BUGS.filter((id) => onlyArg.slice(7).split(',').includes(id)) : ALL_BUGS

try {
  adminToken = await loginRest('admin', 'admin123')
  await resetVmSafe()

  // 启动 5173 Vite external（不启本机 Mock，代理目标显式指向 VM 3001）
  if (await tcpOpen(5173)) throw new Error('本机 5173 已被占用，请先关闭旧 Vite 进程后再运行复测')
  const viteLog = fs.createWriteStream(path.join(outDir, 'vite-dev-retest.log'))
  viteProc = spawn(process.execPath, [path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '0.0.0.0', '--port', '5173', '--strictPort'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_PROXY: '127.0.0.1,localhost,192.168.88.128', VITE_DEV_PROXY_TARGET: VM_BASE },
  })
  viteProc.stdout.pipe(viteLog)
  viteProc.stderr.pipe(viteLog)
  let viteReady = false
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch('http://127.0.0.1:5173/login'); if (r.status === 200) { viteReady = true; break } } catch { /* retry */ }
    await sleep(500)
  }
  if (!viteReady) throw new Error('Vite 5173 未启动成功')

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const [entryKey, baseURL] of [['dev5173', DEV_BASE], ['vm3001', VM_BASE]]) {
      report.entries[entryKey] = { baseURL, checks: {} }
      for (const bugId of order) {
        await resetVmSafe()
        const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, baseURL, ignoreHTTPSErrors: true })
        ctx._options = { baseURL }
        try {
          const r = await checks[bugId](ctx, entryKey, browser)
          rec(entryKey, bugId, '', r.pass, r.detail)
        } catch (e) {
          rec(entryKey, bugId, '', false, { uncaught: String(e?.stack || e).slice(0, 400) })
        } finally {
          await ctx.close().catch(() => {})
        }
      }
    }
    const perBug = ALL_BUGS.map((id) => report.entries.dev5173.checks[id]?.pass && report.entries.vm3001.checks[id]?.pass)
    report.summary.bugsPassAllEntries = perBug.filter(Boolean).length
    report.summary.passDetails = Object.fromEntries(ALL_BUGS.map((id, i) => [id, perBug[i]]))
    report.pass = perBug.every(Boolean)
  } finally {
    await browser.close().catch(() => {})
  }
} catch (e) {
  report.fatalError = e?.stack || String(e)
  console.error('FATAL:', report.fatalError)
} finally {
  if (viteProc) {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(viteProc.pid), '/T', '/F'], { stdio: 'ignore' })
      else viteProc.kill('SIGKILL')
    } catch { /* ignore */ }
  }
  await resetVmSafe()
  fs.writeFileSync(path.join(outDir, 'browser-16-retest.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log('BROWSER_16_RETEST pass =', report.pass, 'bugsPassAllEntries =', report.summary.bugsPassAllEntries, '/ 16')
  process.exitCode = report.pass ? 0 : 1
}
