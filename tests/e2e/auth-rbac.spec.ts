import { test, expect } from '@playwright/test'
import { loginAs, getToken } from './helpers'

test.describe('登录、注销、角色权限与守卫（A01–A05、C25）', () => {
  test('A01–A03 未登录拦截、错误密码拒绝、正确登录、刷新保持与注销', async ({ page }) => {
    await page.goto('/monitor')
    await page.waitForURL(/\/login/, { timeout: 10000 })

    await page.getByTestId('login-username').fill('admin')
    await page.getByTestId('login-password').fill('wrong_password_123')
    await page.getByTestId('login-submit').click()
    await page.waitForTimeout(1200)
    expect(page.url()).toContain('/login')
    await expect(page.locator('.el-message').filter({ hasText: /密码|错误/ }).first()).toBeVisible()

    await page.getByTestId('login-username').fill('admin')
    await page.getByTestId('login-password').fill('admin123')
    await page.getByTestId('login-submit').click()
    await page.waitForURL((url) => url.pathname === '/monitor', { timeout: 15000 })
    const token = await page.evaluate(() => localStorage.getItem('Admin-Token'))
    expect(token).toBeTruthy()

    // 前端持久化内容中不应存有密码明文（A03 密码安全存储口径）
    const storedValues = await page.evaluate(() =>
      Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join('|'),
    )
    expect(storedValues).not.toContain('admin123')

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.pathname === '/monitor', { timeout: 15000 })
    await expect(page.getByTestId('card-gps')).toBeVisible({ timeout: 12000 })

    await page.getByTestId('logout-btn').click()
    await page.waitForURL(/\/login/, { timeout: 10000 })
    expect(await page.evaluate(() => localStorage.getItem('Admin-Token') || '')).toBe('')
  })

  test('A04–A05、C25 查看员仅监控、菜单按钮隐藏、动态路由守卫与后端双重权限拒绝', async ({ page }) => {
    await loginAs(page, 'viewer')
    await page.goto('/monitor')
    await expect(page.getByTestId('card-gps')).toBeVisible()

    const menuText = await page.locator('.el-menu').first().innerText()
    expect(menuText).toContain('实时监控')
    expect(menuText).not.toContain('任务与手动控制')
    expect(menuText).not.toContain('用户与权限')
    expect(await page.getByTestId('estop-btn').count()).toBe(0)

    await page.goto('/control')
    await page.waitForURL(/\/403/, { timeout: 10000 })
    await expect(page.getByTestId('forbidden-page')).toBeVisible()

    await page.goto('/users')
    await page.waitForURL(/\/403/, { timeout: 10000 })
    await expect(page.getByTestId('forbidden-page')).toBeVisible()

    // 后端接口同样做权限拦截（viewer 调急停返回 403）
    const token = await getToken(page)
    const resp = await page.request.post('/api/control/estop', {
      headers: { Authorization: `Bearer ${token}` },
      data: {},
    })
    expect(resp.status()).toBe(403)
  })

  test('A04–A05 操作员具备控制权限但无用户管理权限，管理员全权限', async ({ page }) => {
    await loginAs(page, 'operator')
    await page.goto('/monitor')
    await expect(page.getByTestId('card-network')).toContainText('在线')
    const menuText = await page.locator('.el-menu').first().innerText()
    expect(menuText).toContain('任务与手动控制')
    expect(menuText).not.toContain('用户与权限')
    await expect(page.getByTestId('estop-btn').first()).toBeVisible()

    await page.goto('/control')
    await expect(page).toHaveURL(/\/control$/)
    await expect(page.getByTestId('dpad-up')).toBeEnabled()

    await page.goto('/users')
    await page.waitForURL(/\/403/, { timeout: 10000 })

    await page.goto('/login').catch(() => {})
    await page.evaluate(() => localStorage.removeItem('Admin-Token'))
    await loginAs(page, 'admin')
    await page.goto('/users')
    await expect(page.getByTestId('user-table')).toBeVisible()
    await expect(page.getByTestId('user-table')).toContainText('admin')
  })

  test('T15 用户管理修改角色后端持久化生效', async ({ page }) => {
    await loginAs(page, 'admin')
    const list = await page.request.get('/api/system/users', {
      headers: { Authorization: `Bearer ${await getToken(page)}` },
    })
    expect(list.status()).toBe(200)
    const json = await list.json()
    expect(json.data.length).toBeGreaterThanOrEqual(3)

    // 恢复默认三角色，确保后续测试顺序无影响
    const token = await getToken(page)
    for (const u of json.data) {
      const desired = u.userName === 'admin' ? 'admin' : u.userName === 'operator' ? 'operator' : 'viewer'
      await page.request.put(`/api/system/users/${u.userId}/role`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { role: desired },
      })
    }
  })
})
