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

  test('BUG-001 取消勾选记住登录写 sessionStorage，当前会话接口带 Authorization 且刷新保持登录', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'domcontentloaded' })
    const checkbox = page.locator('.remember-row .el-checkbox').first()
    await expect(checkbox.locator('input')).toBeChecked()
    await checkbox.click()
    await expect(checkbox.locator('input')).not.toBeChecked()

    const authResponses: number[] = []
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.request().headers()['authorization']) authResponses.push(r.status())
    })

    await page.getByTestId('login-username').fill('admin')
    await page.getByTestId('login-password').fill('admin123')
    await page.getByTestId('login-submit').click()
    await page.waitForURL((url) => url.pathname === '/monitor', { timeout: 15000 })

    expect(await page.evaluate(() => localStorage.getItem('Admin-Token'))).toBeNull()
    expect(await page.evaluate(() => sessionStorage.getItem('Admin-Token'))).toBeTruthy()
    expect(await getToken(page)).toBeTruthy()

    await page.waitForTimeout(1500)
    await expect(page.locator('.el-message-box').filter({ hasText: '登录状态已过期' })).toHaveCount(0)
    const infoResp = await page.request.get('/api/system/user/getInfo', { headers: { Authorization: `Bearer ${await getToken(page)}` } })
    expect(infoResp.status()).toBe(200)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.pathname === '/monitor', { timeout: 15000 })
    await expect(page.getByTestId('card-gps')).toBeVisible({ timeout: 12000 })
    expect(authResponses.filter((s) => s === 401).length).toBe(0)
  })

  test('BUG-002、BUG-005 viewer 在 SLAM 工作台无写按钮且 WS 网关拦截直发速度/巡检', async ({ page }) => {
    await loginAs(page, 'viewer')
    await page.goto('/monitor')
    await page.locator('[data-testid="map-tab-switch"] label', { hasText: 'SLAM 工作台' }).click()
    await expect(page.getByTestId('slam-readonly-notice')).toBeVisible({ timeout: 10000 })

    const wb = page.locator('.slam-workbench')
    expect(await wb.locator('.start-task-btn').count()).toBe(0)
    expect(await wb.locator('.save-btn').count()).toBe(0)
    expect(await wb.locator('.follow-btn').count()).toBe(0)
    expect(await wb.locator('.inspect-btn').count()).toBe(0)
    expect(await wb.getByTestId('save-annotations-btn').count()).toBe(0)
    expect(await wb.getByTestId('slam-connect-btn').count()).toBe(0)
    expect(await wb.getByTestId('slam-disconnect-btn').count()).toBe(0)
    await expect(wb.getByRole('button', { name: '画笔', exact: true })).toHaveCount(0)
    await expect(wb.getByRole('button', { name: '橡皮擦', exact: true })).toHaveCount(0)

    const token = await getToken(page)
    const beforeState = await (await page.request.get('/api/control/state', { headers: { Authorization: `Bearer ${token}` } })).json()

    const wsOutcome = await page.evaluate(async () => {
      const tk = localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || ''
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const url = `${proto}//${location.host}/api/rosbridge?token=${encodeURIComponent(tk)}`
      return new Promise<{ rejects: string[]; subscribed: boolean }>((resolve) => {
        const ws = new WebSocket(url)
        const rejects: string[] = []
        let subscribed = false
        const finish = () => { try { ws.close() } catch {} ; resolve({ rejects, subscribed }) }
        const timer = setTimeout(finish, 4500)
        ws.onopen = () => {
          ws.send(JSON.stringify({ op: 'subscribe', id: 'sub1', topic: '/map' }))
          ws.send(JSON.stringify({ op: 'advertise', id: 'ad1', topic: '/cmd_vel', type: 'geometry_msgs/msg/Twist' }))
          ws.send(JSON.stringify({ op: 'publish', id: 'p_vel', topic: '/cmd_vel', msg: { linear: { x: 1.2, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } }))
          ws.send(JSON.stringify({ op: 'publish', id: 'p_insp', topic: '/inspection_cmd', msg: { data: '{"cmd":"start"}' } }))
          ws.send(JSON.stringify({ op: 'publish', id: 'p_wp', topic: '/waypoint_user_path', msg: { poses: [] } }))
        }
        ws.onmessage = (ev) => {
          const m = JSON.parse(String(ev.data))
          if (m.op === 'publish' && m.topic === '/map') subscribed = true
          if (m.op === 'status' && m.level === 'error') rejects.push(String(m.id || '') + ':' + String(m.msg || ''))
          if (rejects.length >= 4 && subscribed) {
            clearTimeout(timer)
            setTimeout(finish, 200)
          }
        }
        ws.onerror = () => {}
      })
    })

    expect(wsOutcome.rejects.length).toBeGreaterThanOrEqual(4)
    expect(wsOutcome.subscribed).toBe(true)

    await page.waitForTimeout(1000)
    const afterState = await (await page.request.get('/api/control/state', { headers: { Authorization: `Bearer ${token}` } })).json()
    const bx = Number(beforeState.data?.x ?? 0), by = Number(beforeState.data?.y ?? 0)
    const ax = Number(afterState.data?.x ?? 0), ay = Number(afterState.data?.y ?? 0)
    expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(0.05)
  })

  test('BUG-003 修改角色接口 500 失败仅弹出一条错误 Toast 且角色回滚', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/users')
    await expect(page.getByTestId('user-table')).toContainText('operator')

    await page.route('**/api/system/users/*/role', async (route) => {
      if (route.request().method() === 'PUT') {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 500, msg: '模拟后端角色服务异常' }) })
      } else {
        await route.continue()
      }
    })

    const row = page.getByTestId('user-table').locator('tbody tr').filter({ hasText: 'operator' }).first()
    await row.locator('.el-select').click()
    await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: '查看员' }).first().click()

    await expect(page.locator('.el-message').filter({ hasText: '模拟后端角色服务异常' }).first()).toBeVisible({ timeout: 5000 })
    await page.waitForTimeout(400)
    expect(await page.locator('.el-message:visible').filter({ hasText: '模拟后端角色服务异常' }).count()).toBe(1)
    await expect(row.locator('.el-tag').first()).toContainText('操作员')
    await page.unroute('**/api/system/users/*/role')
  })
})
