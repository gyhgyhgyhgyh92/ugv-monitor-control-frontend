import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createMockServer } from '../mock-server/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'test-results', 'smoke')
fs.mkdirSync(outDir, { recursive: true })

const mock = await createMockServer()
await mock.start()
await new Promise((r) => setTimeout(r, 800))

let browser
const report = { pageErrors: [], consoleErrors: [], checks: {} }
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (e) => {
    report.pageErrors.push(String(e.message || e).slice(0, 300))
    console.log('[PAGEERROR]', String(e.message || e).slice(0, 250))
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const text = m.text().slice(0, 250)
      if (text.includes('favicon.ico')) return
      report.consoleErrors.push(text)
      console.log('[CONSOLE.ERROR]', text)
    }
  })

  const base = 'http://127.0.0.1:3001'
  await page.goto(base + '/login', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('login-username').fill('admin')
  await page.getByTestId('login-password').fill('admin123')
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/monitor', { timeout: 15000 })
  await page.waitForTimeout(3500)
  report.checks.monitorUrl = page.url()
  report.checks.gpsText = await page.getByTestId('card-gps').innerText().catch(() => 'MISSING')
  report.checks.batteryText = await page.getByTestId('card-battery').innerText().catch(() => 'MISSING')
  report.checks.networkText = await page.getByTestId('card-network').innerText().catch(() => 'MISSING')
  report.checks.mapProvider = await page.locator('.vehicle-geo-map').first().getAttribute('data-map-provider').catch(() => 'MISSING')
  await page.screenshot({ path: path.join(outDir, 'monitor.png'), fullPage: true })

  for (const p of ['/perception', '/control', '/alarms', '/history', '/users']) {
    await page.goto(base + p, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2800)
    const forbidden = await page.getByTestId('forbidden-page').count()
    const bodyText = (await page.locator('body').innerText()).slice(0, 220)
    report.checks['page' + p] = { forbidden, sample: bodyText.replace(/\s+/g, ' ') }
    await page.screenshot({ path: path.join(outDir, p.slice(1) + '.png'), fullPage: true })
  }

  // 告警场景注入测试
  await page.goto(base + '/alarms', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await page.getByTestId('scene-low_battery').click()
  await page.getByTestId('alarm-banner').waitFor({ state: 'visible', timeout: 8000 })
  report.checks.alarmBannerText = (await page.getByTestId('alarm-banner').innerText()).replace(/\s+/g, ' ').slice(0, 160)
  await page.getByTestId('scene-normal').click().catch(() => {})

  // 急停与解锁测试
  await page.goto(base + '/control', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await page.getByTestId('estop-control-btn').click()
  await page.waitForTimeout(1200)
  report.checks.estopBannerAfterPress = await page.getByTestId('estop-banner').count()
  await page.getByTestId('estop-release-btn').first().click()
  await page.getByRole('button', { name: '确认解锁' }).click()
  await page.waitForTimeout(1500)
  report.checks.estopBannerAfterRelease = await page.getByTestId('estop-banner').count()

  // 任务下发测试
  await page.getByTestId('load-demo-chain').click()
  await page.waitForTimeout(300)
  await page.getByTestId('task-start-btn').click()
  await page.waitForTimeout(2500)
  report.checks.taskProgress = await page.getByTestId('task-progress-value').innerText().catch(() => 'N/A')
  report.checks.taskStep = await page.getByTestId('task-current-step').innerText().catch(() => 'N/A')

  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log('SMOKE_SUMMARY=' + JSON.stringify(report.checks, null, 2))
  console.log('PAGE_ERRORS_COUNT=' + report.pageErrors.length + ' CONSOLE_ERRORS_COUNT=' + report.consoleErrors.length)
} catch (err) {
  console.error('SMOKE_FAILED:', err)
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  await mock.stop().catch(() => {})
}
