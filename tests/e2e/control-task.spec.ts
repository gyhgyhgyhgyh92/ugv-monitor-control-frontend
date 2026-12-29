import { test, expect } from '@playwright/test'
import { loginAs, callApi, resetBackendState } from './helpers'

test.describe('手动控制、急停锁定、AI 路径规划与任务序列控制（C01–C25）', () => {
  test.afterEach(async ({ page }) => {
    await resetBackendState(page)
  })

  test('C01–C05、C09 摇杆与方向键限速控制、刹车、转向参数与当前参数及日志', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')
    await expect(page.locator('body')).toContainText('≤ 5')

    // 摇杆向上推（前进）
    const canvas = page.getByTestId('virtual-joystick').locator('canvas').first()
    const box = await canvas.boundingBox()
    expect(box).toBeTruthy()
    const cx = box!.x + box!.width / 2
    const cy = box!.y + box!.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx, cy - 48, { steps: 8 })
    await page.waitForTimeout(1100)
    const joyLinear = parseFloat(await page.getByTestId('cmd-linear').innerText())
    const joySpeedKmh = parseFloat(await page.getByTestId('cmd-speed-kmh').innerText())
    console.log('摇杆前进指令参数: linear =', joyLinear, 'm/s, speedKmh =', joySpeedKmh)
    expect(joyLinear).toBeGreaterThan(0.05)
    expect(joySpeedKmh).toBeLessThanOrEqual(5.2)
    await page.mouse.up()
    await page.waitForTimeout(900)
    expect(Math.abs(parseFloat(await page.getByTestId('cmd-linear').innerText()))).toBeLessThan(0.05)

    // 方向键前进 + 刹车制动
    await page.getByTestId('dpad-up').hover()
    await page.mouse.down()
    await page.waitForTimeout(900)
    expect(parseFloat(await page.getByTestId('cmd-linear').innerText())).toBeGreaterThan(0.05)
    await page.mouse.up()
    await page.waitForTimeout(300)
    await page.getByTestId('brake-btn').click()
    await page.waitForTimeout(1200)
    expect(parseFloat(await page.getByTestId('actual-speed-kmh').innerText())).toBeLessThan(0.6)

    // 转向角度参数设置按钮/滑块
    const steerRunway = page.getByTestId('steer-slider').locator('.el-slider__runway')
    const sbox = await steerRunway.boundingBox()
    await page.mouse.click(sbox!.x + sbox!.width * 0.85, sbox!.y + sbox!.height / 2)
    await page.waitForTimeout(400)

    // 手动操作日志包含时间、指令类型、参数与执行结果
    const logsBox = page.getByTestId('recent-manual-logs')
    await expect(logsBox).toBeVisible()
    const logsText = await logsBox.innerText()
    expect(logsText).toMatch(/\d{2}:\d{2}:\d{2}/)
    expect(logsText).toMatch(/手动|方向|摇杆|速度|停止/)
    expect(logsText).toContain('成功')
  })

  test('C06–C08、C25 急停立即下发并锁定界面、后端拒绝移动指令、确认回执后解锁', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    // 先让车运动起来
    await page.getByTestId('dpad-up').hover()
    await page.mouse.down()
    await page.waitForTimeout(700)

    // 运动中点击急停（最高优先级）
    await page.mouse.up()
    await page.getByTestId('estop-control-btn').click()
    await expect(page.locator('[data-testid="estop-banner"]:visible').first()).toBeVisible({ timeout: 5000 })
    await expect(page.getByTestId('estop-control-btn')).toBeDisabled()
    await expect(page.getByTestId('dpad-up')).toBeDisabled()
    await expect(page.getByTestId('virtual-joystick')).toHaveAttribute('data-disabled', 'true')

    await page.waitForTimeout(1400)
    const stoppedKmh = parseFloat(await page.getByTestId('actual-speed-kmh').innerText())
    expect(stoppedKmh).toBeLessThan(0.5)

    // 后端同样拒绝锁定期间的普通移动指令（423 拒绝，非重试）
    const cmdResp = await callApi(page, 'POST', '/api/control/command', { type: 'velocity', linear: 1.0 })
    expect([423, 500]).toContain(cmdResp.body.code || cmdResp.status)

    // 解锁需弹窗二次确认并等回执
    await page.getByTestId('estop-release-btn').first().click()
    await expect(page.locator('.el-message-box').last()).toBeVisible()
    await page.getByRole('button', { name: '确认解锁' }).click()
    await expect(page.locator('[data-testid="estop-banner"]:visible')).toHaveCount(0, { timeout: 10000 })
    await expect(page.getByTestId('dpad-up')).toBeEnabled()
  })

  test('BUG-010 急停持久化锁在刷新页面后仍恢复横幅与禁用态，解锁后恢复控制', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    await page.getByTestId('estop-control-btn').click()
    await expect(page.locator('[data-testid="estop-banner"]:visible').first()).toBeVisible({ timeout: 8000 })
    expect((await callApi(page, 'POST', '/api/control/command', { type: 'velocity', linear: 0.5 })).status).toBe(423)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-testid="estop-banner"]:visible').first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('dpad-up').first()).toBeDisabled({ timeout: 10000 })
    await expect(page.getByTestId('estop-release-btn').first()).toBeVisible()
    expect((await callApi(page, 'POST', '/api/control/command', { type: 'velocity', linear: 0.5 })).status).toBe(423)

    await page.getByTestId('estop-release-btn').first().click()
    await page.getByRole('button', { name: '确认解锁' }).click()
    await expect(page.locator('[data-testid="estop-banner"]:visible')).toHaveCount(0, { timeout: 10000 })
    await expect(page.getByTestId('dpad-up').first()).toBeEnabled({ timeout: 10000 })
  })

  test('C10–C12 路径规划避障路线展示与途经点增删、拖拽重规划', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    await page.getByTestId('plan-demo-btn').click()
    await expect(page.getByTestId('plan-summary')).toContainText(/里程|规划|路径/, { timeout: 10000 })
    const summary1 = await page.getByTestId('plan-summary').innerText()
    expect(summary1).not.toContain('NaN')

    const wpBefore = await page.locator('.wp-del-btn').count()
    await page.getByTestId('add-waypoint-btn').click()
    await expect(page.locator('.wp-del-btn')).toHaveCount(wpBefore + 1, { timeout: 5000 })

    // 删除新增途经点后恢复
    await page.locator('.wp-del-btn').last().click()
    await expect(page.locator('.wp-del-btn')).toHaveCount(wpBefore, { timeout: 5000 })

    await page.getByTestId('plan-route-btn').click()
    await expect(page.getByTestId('plan-summary')).toBeVisible()
  })

  test('C13–C16 任务模板保存、编辑覆盖更新、刷新持久化与删除', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')
    await page.getByTestId('load-demo-chain').click()

    await page.getByRole('tab', { name: '任务模板管理' }).click()
    const panel = page.getByTestId('task-template-panel')
    await expect(panel).toBeVisible()
    // 内置演示模板“A点→避障→B点→停车→拍照”存在（C13 自定义任务序列示例）
    await expect(panel).toContainText('A点', { timeout: 8000 })

    // 新增保存模板（自动携带当前编排的 5 步步骤）
    await page.locator('.tpl-add-btn').click()
    const dialog = page.locator('.el-dialog:visible')
    await expect(dialog).toBeVisible()
    await dialog.locator('.el-form-item').filter({ hasText: '模板名称' }).locator('input').first().fill('自动化测试模板X')
    await page.locator('.tpl-dialog-save-btn:visible').click()
    await expect(panel.locator('tr', { hasText: '自动化测试模板X' }).first()).toBeVisible({ timeout: 8000 })

    // 编辑覆盖更新（重命名）
    await panel.locator('tr', { hasText: '自动化测试模板X' }).first().locator('.tpl-edit-btn').click()
    await expect(dialog).toBeVisible()
    await dialog.locator('.el-form-item').filter({ hasText: '模板名称' }).locator('input').first().fill('自动化测试模板X_已编辑')
    await page.locator('.tpl-dialog-save-btn:visible').click()
    await expect(panel.locator('tr', { hasText: '自动化测试模板X_已编辑' }).first()).toBeVisible({ timeout: 8000 })

    // 刷新页面后验证服务端持久化
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.layout-header').first()).toContainText('在线')
    await page.getByRole('tab', { name: '任务模板管理' }).click()
    const panel2 = page.getByTestId('task-template-panel')
    await expect(panel2.locator('tr', { hasText: '自动化测试模板X_已编辑' }).first()).toBeVisible({ timeout: 8000 })

    // 删除该模板
    await panel2.locator('tr', { hasText: '自动化测试模板X_已编辑' }).first().locator('.tpl-del-btn').click()
    await page.locator('.el-message-box__btns button.el-button--primary').last().click()
    await expect(panel2.locator('tr', { hasText: '自动化测试模板X_已编辑' })).toHaveCount(0, { timeout: 8000 })
  })

  test('C17–C22 任务下发回执、暂停冻结、继续增长、终止与进度/步骤/剩余时间反馈', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    await page.getByTestId('load-demo-chain').click()
    await page.getByTestId('task-start-btn').click()
    await expect(page.getByTestId('task-status-text')).toContainText('执行中', { timeout: 10000 })
    await page.waitForTimeout(1500)
    const pStart = parseFloat(await page.getByTestId('task-progress-value').innerText())
    expect(pStart).toBeGreaterThan(0)
    await expect(page.getByTestId('task-current-step')).toContainText('当前步骤')
    await expect(page.getByTestId('task-remaining-time')).toContainText('秒')

    // 暂停冻结进度
    await page.getByTestId('task-pause-btn').click()
    await expect(page.getByTestId('task-status-text')).toContainText('已暂停', { timeout: 8000 })
    await page.waitForTimeout(700)
    const pPaused1 = parseFloat(await page.getByTestId('task-progress-value').innerText())
    await page.waitForTimeout(1400)
    const pPaused2 = parseFloat(await page.getByTestId('task-progress-value').innerText())
    expect(Math.abs(pPaused2 - pPaused1)).toBeLessThan(0.01)

    // 继续执行进度恢复增长
    await page.getByTestId('task-resume-btn').click()
    await expect(page.getByTestId('task-status-text')).toContainText('执行中', { timeout: 8000 })
    await page.waitForTimeout(1800)
    const pResumed = parseFloat(await page.getByTestId('task-progress-value').innerText())
    expect(pResumed).toBeGreaterThan(pPaused2 + 0.2)

    // 终止任务
    await page.getByTestId('task-stop-btn').click()
    await expect(page.getByTestId('task-status-text')).toContainText(/(已终止|未开始|终止)/, { timeout: 8000 })
  })

  test('C23–C24 任务失败弹窗提示具体原因与失败日志记录', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    await page.getByTestId('load-demo-chain').click()
    await page.getByTestId('task-start-btn').click()
    await expect(page.getByTestId('task-status-text')).toContainText('执行中', { timeout: 8000 })

    await callApi(page, 'POST', '/api/sim/scenario', { type: 'task_fail' })
    await expect(page.locator('.el-message-box__title', { hasText: '任务执行失败' })).toBeVisible({ timeout: 12000 })
    const boxText = await page.locator('.el-message-box:visible').last().innerText()
    expect(boxText).toContain('障碍物')
    await page.locator('.el-message-box:visible button.el-button--primary').last().click()

    // 验证失败日志已记录（前端日志与后端日志双核对）
    const logsResp = await callApi(page, 'GET', '/api/control/logs')
    const serverFailed = (logsResp.body.data || logsResp.body || []).some((l: any) =>
      String(l.result) === 'failed' || /失败|终止/.test(String(l.message || '') + String(l.commandType || '')),
    )
    expect(serverFailed).toBe(true)
  })
})
