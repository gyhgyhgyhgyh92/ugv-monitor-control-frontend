import { expect, type Page } from '@playwright/test'

export type RoleKey = 'admin' | 'operator' | 'viewer'

const CREDS: Record<RoleKey, { username: string; password: string }> = {
  admin: { username: 'admin', password: 'admin123' },
  operator: { username: 'operator', password: 'operator123' },
  viewer: { username: 'viewer', password: 'viewer123' },
}

/** 断言全局顶栏显示在线状态（适用于任何业务页面，不限于 /monitor 状态卡）。 */
export async function expectLayoutOnline(page: Page) {
  await expect(page.locator('.layout-header, .mobile-status-bar').first()).toContainText('在线', { timeout: 12000 })
}

/** 使用页面表单登录指定角色并等待车端 WebSocket 在线。 */
export async function loginAs(page: Page, role: RoleKey = 'admin') {
  const cred = CREDS[role]
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('login-username').fill(cred.username)
  await page.getByTestId('login-password').fill(cred.password)
  await page.getByTestId('login-submit').click()
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15000 })
  await expectLayoutOnline(page)
}

/** 读取浏览器当前登录 Token（localStorage 优先，sessionStorage 兜底）。 */
export async function getToken(page: Page): Promise<string> {
  return page.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || '')
}

/** 携带当前用户 Token 调用后端 REST 接口，返回 HTTP 状态码与 JSON。 */
export async function callApi(page: Page, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, data?: any) {
  const token = await getToken(page)
  const resp = await page.request.fetch(path, {
    method,
    data,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  let body: any = null
  try { body = await resp.json() } catch { /* ignore */ }
  return { status: resp.status(), body }
}

/** 恢复后端模拟场景与急停/任务为干净状态，避免测试间互相污染。 */
export async function resetBackendState(page: Page) {
  const token = await getToken(page)
  if (!token) return
  await page.request.post('/api/sim/scenario', { data: { type: 'normal' }, headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
  await page.request.post('/api/control/estop/release', { data: {}, headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
  await page.request.post('/api/tasks/control', { data: { action: 'stop' }, headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
  await page.request.post('/api/slam/mapping', { data: { action: 'start' }, headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
  // 关闭可能残留的提示弹窗
  const confirmBtn = page.locator('.el-message-box:visible .el-message-box__btns button').last()
  if (await confirmBtn.count()) await confirmBtn.click({ timeout: 1500 }).catch(() => {})
}

export function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

export function formatDateTimeLocal(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
