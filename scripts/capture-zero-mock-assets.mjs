// 在 VM 零 Mock 正式入口验证「规划→生成导航任务→下发完成」并采集报告/PPT 用真实截图
// 用法: node scripts/capture-zero-mock-assets.mjs [VM_IP]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const VM_IP = process.argv[2] || process.env.VM_IP || '192.168.88.128'
const BASE = process.env.ZERO_MOCK_BASE_URL || `http://${VM_IP}:3001`
const shotDir = path.join(rootDir, 'test-results', 'screenshots')
fs.mkdirSync(shotDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function fmtLocal(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

async function dismissDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const btn = page.locator('.el-message-box__btns button:visible').first()
    if ((await btn.count()) && await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {})
      await sleep(300)
    } else break
  }
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const page = await ctx.newPage()
  const out = { base: BASE, timestamp: new Date().toISOString(), captures: [], planToTask: null }

  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await sleep(1200)
  await page.screenshot({ path: path.join(shotDir, 'final-login.png') })
  out.captures.push('final-login.png')

  await page.getByTestId('login-username').fill('admin')
  await page.getByTestId('login-password').fill('admin123')
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/monitor', { timeout: 20000 })
  await sleep(4500)
  await page.screenshot({ path: path.join(shotDir, 'final-monitor-geo.png') })
  out.captures.push('final-monitor-geo.png')

  await page.getByTestId('map-tab-switch').getByText('SLAM 工作台（主体原生）').click()
  await sleep(3500)
  await page.screenshot({ path: path.join(shotDir, 'final-monitor-slam.png') })
  out.captures.push('final-monitor-slam.png')

  await page.goto(`${BASE}/perception`, { waitUntil: 'domcontentloaded' })
  await sleep(5000)
  await page.screenshot({ path: path.join(shotDir, 'final-perception.png') })
  out.captures.push('final-perception.png')
  await page.locator('[data-testid="gauge-temp"], #gauge-temp, [data-testid="chart-imu"]').first().scrollIntoViewIfNeeded().catch(() => {})
  await sleep(800)
  await page.screenshot({ path: path.join(shotDir, 'final-perception-charts.png') }).catch(() => {})

  await page.goto(`${BASE}/control`, { waitUntil: 'domcontentloaded' })
  await sleep(3500)
  await dismissDialogs(page)

  // 1. 示例起终点自动规划
  await page.getByTestId('plan-demo-btn').click()
  await page.getByTestId('plan-summary').waitFor({ state: 'visible', timeout: 20000 })
  await sleep(1800)
  await page.getByTestId('plan-demo-btn').scrollIntoViewIfNeeded()
  await sleep(400)
  const summaryText = await page.getByTestId('plan-summary').innerText()
  await page.screenshot({ path: path.join(shotDir, 'final-control-plan.png') })
  out.captures.push('final-control-plan.png')
  console.log('规划摘要:', summaryText)

  // 2. 生成导航任务到编排并下发执行
  await page.getByTestId('apply-plan-to-chain').click()
  await sleep(1200)
  await dismissDialogs(page)
  const rowCount = await page.locator('.task-card .el-table__body tr').count()
  await page.locator('.task-card').scrollIntoViewIfNeeded().catch(() => {})
  await sleep(400)
  await page.screenshot({ path: path.join(shotDir, 'final-control-chain-generated.png') })
  out.captures.push('final-control-chain-generated.png')
  console.log('生成编排行数:', rowCount)

  let plannedStatus = 'not-dispatched'
  let plannedElapsed = 0
  const canStart = await page.getByTestId('task-start-btn').isEnabled().catch(() => false)
  if (canStart && rowCount > 0) {
    const t0 = Date.now()
    await page.getByTestId('task-start-btn').click()
    let seenRunning = false
    while (Date.now() - t0 < 180000) {
      await sleep(1000)
      const st = await page.evaluate(async () => {
        const r = await fetch('/api/tasks/status')
        return (await r.json()).data
      })
      if (st?.status === 'running') seenRunning = true
      if (seenRunning && ['completed', 'error', 'stopped'].includes(st?.status)) {
        plannedStatus = st.status
        break
      }
    }
    plannedElapsed = Number(((Date.now() - t0) / 1000).toFixed(2))
    await sleep(800)
    await dismissDialogs(page)
    await page.locator('.task-card').scrollIntoViewIfNeeded().catch(() => {})
    await sleep(300)
    await page.screenshot({ path: path.join(shotDir, 'final-control-task-done.png') })
    out.captures.push('final-control-task-done.png')
    console.log('规划生成任务执行结果:', plannedStatus, '耗时:', plannedElapsed)
  }
  out.planToTask = { summaryText, generatedRows: rowCount, status: plannedStatus, durationSec: plannedElapsed }

  await page.getByRole('tab', { name: '任务模板管理' }).click()
  await sleep(2000)
  await page.screenshot({ path: path.join(shotDir, 'final-templates-panel.png') })
  out.captures.push('final-templates-panel.png')

  await page.goto(`${BASE}/alarms`, { waitUntil: 'domcontentloaded' })
  await sleep(3000)
  await page.screenshot({ path: path.join(shotDir, 'final-alarms.png') })
  out.captures.push('final-alarms.png')
  await page.getByTestId('open-rules-btn').click().catch(() => {})
  await sleep(1200)
  await page.screenshot({ path: path.join(shotDir, 'final-alarm-rules.png') }).catch(() => {})
  await page.keyboard.press('Escape')
  await sleep(600)

  // 历史回放匹配真实抓拍
  await page.goto(`${BASE}/history`, { waitUntil: 'domcontentloaded' })
  await sleep(3000)
  const photo = await page.evaluate(async () => {
    const tok = localStorage.getItem('Admin-Token')
    const r = await fetch('/api/history/photos', { headers: { Authorization: `Bearer ${tok}` } })
    const j = await r.json()
    return j.data?.[0] || null
  })
  let photoMatched = false
  if (photo) {
    const fromMs = photo.ts - 40000
    const toMs = Date.now() + 2000
    const sIn = page.getByPlaceholder('开始时间').first()
    const eIn = page.getByPlaceholder('结束时间').first()
    await sIn.click()
    await sIn.fill(fmtLocal(fromMs))
    await eIn.fill(fmtLocal(toMs))
    await eIn.press('Enter')
    await page.keyboard.press('Escape')
    await sleep(400)
    await page.getByTestId('history-query-btn').click()
    await sleep(3000)
    const rows = await page.evaluate(async ({ fromMs, toMs }) => {
      const tok = localStorage.getItem('Admin-Token')
      const r = await fetch(`/api/history/trajectory?from=${fromMs}&to=${toMs}&maxPoints=2000`, { headers: { Authorization: `Bearer ${tok}` } })
      return (await r.json()).data || []
    }, { fromMs, toMs })
    if (rows.length >= 2) {
      let bestIdx = 0, bestDiff = Infinity
      rows.forEach((r, i) => { const d = Math.abs(Number(r.ts) - Number(photo.ts)); if (d < bestDiff) { bestDiff = d; bestIdx = i } })
      const ratio = bestIdx / (rows.length - 1)
      const runway = page.getByTestId('trajectory-replay-panel').locator('.el-slider__runway').first()
      const rb = await runway.boundingBox()
      if (rb) await page.mouse.click(rb.x + ratio * rb.width, rb.y + rb.height / 2)
      for (let i = 0; i < 12; i++) {
        const ok = await page.getByTestId('replay-real-photo').isVisible().catch(() => false)
        if (ok) { photoMatched = true; break }
        await sleep(400)
      }
    }
  }
  await page.getByTestId('replay-sensors').scrollIntoViewIfNeeded().catch(() => {})
  await page.locator('text=轨迹回放').first().scrollIntoViewIfNeeded().catch(() => {})
  await sleep(600)
  await page.screenshot({ path: path.join(shotDir, 'final-history-replay.png') })
  out.captures.push('final-history-replay.png')
  out.historyPhotoMatched = photoMatched
  console.log('历史回放匹配到本次真实抓拍:', photoMatched)

  await page.goto(`${BASE}/users`, { waitUntil: 'domcontentloaded' })
  await sleep(2000)
  await page.screenshot({ path: path.join(shotDir, 'final-users.png') })
  out.captures.push('final-users.png')

  // 移动端 375×667
  const mctx = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })
  const mp = await mctx.newPage()
  await mp.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await sleep(1200)
  await mp.getByTestId('login-username').fill('admin')
  await mp.getByTestId('login-password').fill('admin123')
  await mp.getByTestId('login-submit').click()
  await mp.waitForURL('**/monitor', { timeout: 20000 })
  await sleep(3500)
  await mp.screenshot({ path: path.join(shotDir, 'final-mobile-monitor.png') })
  out.captures.push('final-mobile-monitor.png')
  await mp.goto(`${BASE}/control`, { waitUntil: 'domcontentloaded' })
  await sleep(3000)
  await mp.screenshot({ path: path.join(shotDir, 'final-mobile-control.png') })
  out.captures.push('final-mobile-control.png')

  await browser.close()
  const outFile = path.join(rootDir, 'test-results', 'final-assets-report.json')
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2))
  console.log('采集完成:', out.captures.length, '张，报告:', outFile)
}

main().catch((e) => { console.error(e); process.exit(1) })
