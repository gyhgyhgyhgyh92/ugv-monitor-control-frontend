import { test, expect, type Page } from '@playwright/test'
import { loginAs, callApi, resetBackendState } from './helpers'

async function openSlamSubTab(page: Page, subLabel: '地图控制' | '地图管理') {
  await page.locator('[data-testid="map-tab-switch"] label', { hasText: 'SLAM 工作台' }).click()
  await expect(page.locator('.slam-workbench .left-toolbar')).toBeVisible({ timeout: 10000 })
  const subBtn = page.locator('.slam-workbench .sub-btn').filter({ hasText: subLabel }).first()
  if (!(await subBtn.isVisible().catch(() => false))) {
    await page.locator('.slam-workbench .tree-parent').filter({ hasText: '建图' }).first().click()
  }
  await subBtn.click()
  await expect(page.locator('.slam-workbench .right-panel .panel-title')).toContainText(subLabel)
}

test.describe('SLAM 建图暂停/继续与磁盘地图库真实持久化闭环（BUG-006、BUG-007）', () => {
  const createdNames: string[] = []

  test.afterEach(async ({ page }) => {
    for (const n of createdNames.splice(0)) {
      await callApi(page, 'DELETE', `/api/maps/${encodeURIComponent(n)}`).catch(() => {})
    }
    await resetBackendState(page)
  })

  test('BUG-006 暂停/继续建图调用真实后端状态、刷新后按钮同步真实状态', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await openSlamSubTab(page, '地图控制')

    const initialState = await callApi(page, 'GET', '/api/slam/mapping')
    expect(initialState.body?.data?.mapping).toBe(true)
    await expect(page.getByTestId('map-pause-btn')).toBeEnabled({ timeout: 8000 })

    await page.getByTestId('map-pause-btn').click()
    await expect(page.getByTestId('map-pause-btn')).toBeDisabled({ timeout: 10000 })
    await expect(page.getByTestId('map-resume-btn')).toBeEnabled()
    const pausedState = await callApi(page, 'GET', '/api/slam/mapping')
    expect(pausedState.body?.data?.mapping).toBe(false)
    expect(pausedState.body?.data?.paused).toBe(true)

    // 刷新页面后按钮态由后端真实 paused_new_measurements 决定（仍显示已暂停）
    await page.reload({ waitUntil: 'domcontentloaded' })
    await openSlamSubTab(page, '地图控制')
    await expect(page.getByTestId('map-pause-btn')).toBeDisabled({ timeout: 10000 })
    await expect(page.getByTestId('map-resume-btn')).toBeEnabled()

    await page.getByTestId('map-resume-btn').click()
    await expect(page.getByTestId('map-pause-btn')).toBeEnabled({ timeout: 10000 })
    const resumedState = await callApi(page, 'GET', '/api/slam/mapping')
    expect(resumedState.body?.data?.mapping).toBe(true)

    // 保存标注走真实后端持久化而非向空话题假上传
    await page.getByTestId('save-annotations-btn').click()
    await expect(page.locator('.el-message').filter({ hasText: '标注已保存到服务器' }).first()).toBeVisible({ timeout: 8000 })
    const ann = await callApi(page, 'GET', '/api/map/annotations')
    expect(ann.body?.code).toBe(200)
    expect(ann.body?.data).toHaveProperty('pois')
  })

  test('BUG-007 磁盘地图命名保存→刷新仍在列表→预览加载/返回实时→确认删除闭环', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await openSlamSubTab(page, '地图控制')

    const mapName = 'e2e_map_' + String(Date.now()).slice(-8)
    createdNames.push(mapName)

    await page.getByTestId('map-save-btn').click()
    const box = page.locator('.el-message-box:visible')
    await expect(box.locator('input')).toBeVisible()
    await box.locator('input').fill(mapName)
    await box.getByRole('button', { name: '保存', exact: true }).click()

    await expect(page.locator('.el-message').filter({ hasText: '地图已保存: ' + mapName }).first()).toBeVisible({ timeout: 20000 })
    const listAfterSave = await callApi(page, 'GET', '/api/maps')
    expect(listAfterSave.body?.data?.some((m: any) => m.name === mapName)).toBe(true)

    // 刷新后从后端磁盘列表恢复，不丢失
    await page.reload({ waitUntil: 'domcontentloaded' })
    await openSlamSubTab(page, '地图管理')
    await page.getByTestId('map-select').click()
    const option = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: mapName }).first()
    await expect(option).toBeVisible({ timeout: 10000 })
    await option.click()

    await page.getByTestId('map-load-btn').click()
    await expect(page.getByTestId('snapshot-banner')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.slam-workbench .map-name')).toContainText(mapName)

    await page.getByTestId('return-live-map-btn').click()
    await expect(page.getByTestId('snapshot-banner')).toHaveCount(0)

    await page.getByTestId('map-delete-btn').click()
    const confirmBox = page.locator('.el-message-box:visible')
    await confirmBox.getByRole('button', { name: '确认删除', exact: true }).click()
    await expect(page.locator('.el-message').filter({ hasText: '地图已删除' }).first()).toBeVisible({ timeout: 10000 })

    const listAfterDelete = await callApi(page, 'GET', '/api/maps')
    expect(listAfterDelete.body?.data?.some((m: any) => m.name === mapName)).toBe(false)
  })
})
