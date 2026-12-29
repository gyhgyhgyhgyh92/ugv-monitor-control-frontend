import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { loginAs, getToken } from './helpers'

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const res = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(res.scrollWidth, `${label} 横向滚动宽度 ${res.scrollWidth} 不应超过视口 ${res.innerWidth}`).toBeLessThanOrEqual(res.innerWidth + 1)
}

test.describe('PC / 平板 / 手机响应式适配与 Vant 移动端组件（A12–A16、T10）', () => {
  test('A12 PC 1920×1080 与 A13 平板 768×1024 页面布局与核心功能', async ({ browser, baseURL }) => {
    const dir = path.resolve('test-results', 'screenshots')
    fs.mkdirSync(dir, { recursive: true })

    for (const spec of [
      { name: 'pc1920', width: 1920, height: 1080 },
      { name: 'tablet768', width: 768, height: 1024 },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, baseURL })
      const page = await ctx.newPage()
      await loginAs(page, 'admin')
      await page.goto('/monitor')
      await page.waitForTimeout(2000)
      await expect(page.getByTestId('card-gps')).toBeVisible()
      await assertNoHorizontalOverflow(page, `${spec.name} /monitor`)
      await page.screenshot({ path: path.join(dir, `monitor-${spec.name}.png`), fullPage: true })

      await page.goto('/perception')
      await page.waitForTimeout(1800)
      await assertNoHorizontalOverflow(page, `${spec.name} /perception`)

      await page.goto('/control')
      await page.waitForTimeout(1500)
      await expect(page.getByTestId('dpad-up')).toBeVisible()
      await assertNoHorizontalOverflow(page, `${spec.name} /control`)
      await page.screenshot({ path: path.join(dir, `control-${spec.name}.png`), fullPage: true })
      await ctx.close()
    }
  })

  test('A14–A16、T10 手机 375×667 Vant 界面、放大摇杆、急停与简单任务控制全流程', async ({ browser, baseURL }) => {
    const dir = path.resolve('test-results', 'screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, baseURL, isMobile: true, hasTouch: true })
    const page = await ctx.newPage()

    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await page.waitForTimeout(2000)

    // T10 移动端真实渲染 Vant 导航与 Tabbar
    await expect(page.locator('.van-nav-bar').first()).toBeVisible()
    await expect(page.locator('.van-tabbar').first()).toBeVisible()
    await expect(page.locator('.van-tabbar-item').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'mobile375 /monitor')
    await page.screenshot({ path: path.join(dir, 'monitor-mobile375.png'), fullPage: true })

    // 移动端监控查看与简单任务控制（一键下发示例模板）
    await expect(page.getByTestId('card-gps')).toBeVisible()
    const quickDispatch = page.getByTestId('quick-task-dispatch')
    await expect(quickDispatch).toBeVisible()
    await quickDispatch.click()
    await page.waitForTimeout(1200)
    // 任务已启动（状态包含执行中或进度大于 0，或服务端任务状态为 running）
    const token = await getToken(page)
    const tStatus = await page.request.get('/api/tasks/status', { headers: { Authorization: `Bearer ${token}` } })
    const tJson = await tStatus.json()
    const st = tJson.data?.status || tJson.status
    expect(['running', 'executing']).toContain(st)
    await page.request.post('/api/tasks/control', { headers: { Authorization: `Bearer ${token}` }, data: { action: 'stop' } })

    // 移动端急停操作闭环
    await page.getByTestId('estop-btn').first().click()
    await expect(page.locator('[data-testid="estop-banner"]:visible').first()).toBeVisible({ timeout: 8000 })
    await page.getByTestId('estop-release-btn').first().click()
    await page.getByRole('button', { name: '确认解锁' }).click()
    await expect(page.locator('[data-testid="estop-banner"]:visible')).toHaveCount(0, { timeout: 8000 })

    // 移动端放大摇杆尺寸（宽度 ≥ 200px）与页面无横向溢出
    await page.goto('/control')
    await page.waitForTimeout(1500)
    const joystickBox = await page.getByTestId('virtual-joystick').first().boundingBox()
    expect(joystickBox).toBeTruthy()
    expect(joystickBox!.width).toBeGreaterThanOrEqual(200)
    await assertNoHorizontalOverflow(page, 'mobile375 /control')
    await page.screenshot({ path: path.join(dir, 'control-mobile375.png'), fullPage: true })

    await ctx.close()
  })

  test('BUG-015、BUG-016 移动端完整导航/历史/用户/退出入口与告警表格不遮挡底部 Tabbar', async ({ browser, baseURL }) => {
    for (const role of ['admin', 'viewer'] as const) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, baseURL, isMobile: true, hasTouch: true })
      const p = await ctx.newPage()
      await loginAs(p, role)
      await p.bringToFront()

      await expect(p.locator('.van-nav-bar').first()).toBeVisible()
      await p.getByTestId('mobile-menu-btn').click()
      await expect(p.getByTestId('mobile-logout-btn')).toBeVisible({ timeout: 5000 })
      await expect(p.getByTestId('mobile-nav-history')).toBeVisible()
      if (role === 'admin') {
        await expect(p.getByTestId('mobile-nav-users')).toBeVisible()
        await p.getByTestId('mobile-nav-users').click()
        await p.waitForURL(/\/users$/, { timeout: 10000 })
      } else {
        await expect(p.getByTestId('mobile-nav-users')).toHaveCount(0)
        await p.getByTestId('mobile-nav-history').click()
        await p.waitForURL(/\/history$/, { timeout: 10000 })
      }

      // Tabbar 保留历史入口且不被表格固定列遮挡
      await expect(p.locator('.van-tabbar')).toContainText('历史')
      await p.goto('/alarms')
      await p.waitForTimeout(1000)
      await assertNoHorizontalOverflow(p, `mobile375 ${role} /alarms`)
      const hits = await p.evaluate(() => {
        return Array.from(document.querySelectorAll('.van-tabbar .van-tabbar-item')).map((el) => {
          const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return { text: el.textContent, insideTabbar: !!(hit && hit.closest('.van-tabbar')), cls: hit ? hit.className : '' }
        })
      })
      expect(hits.length).toBeGreaterThanOrEqual(4)
      for (const h of hits) expect(h.insideTabbar, `Tab ${h.text} 命中被 ${h.cls} 拦截`).toBe(true)

      await p.locator('.van-tabbar-item').filter({ hasText: '监控' }).first().click()
      await p.waitForURL(/\/monitor$/, { timeout: 10000 })
      await p.locator('.van-tabbar-item').filter({ hasText: '告警' }).first().click()
      await p.waitForURL(/\/alarms$/, { timeout: 10000 })

      // 移动端退出登录入口可用且清理双存储 Token
      await p.getByTestId('mobile-menu-btn').click()
      await expect(p.getByTestId('mobile-logout-btn')).toBeVisible()
      await p.getByTestId('mobile-logout-btn').click()
      await p.waitForURL(/\/login/, { timeout: 10000 })
      const leftover = await p.evaluate(() => (localStorage.getItem('Admin-Token') || '') + (sessionStorage.getItem('Admin-Token') || ''))
      expect(leftover).toBe('')
      await ctx.close()
    }
  })
})
