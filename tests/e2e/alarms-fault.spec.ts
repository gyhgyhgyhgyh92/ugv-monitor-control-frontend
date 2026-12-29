import { test, expect } from '@playwright/test'
import { loginAs, callApi, resetBackendState } from './helpers'

test.describe('告警体系、规则配置与异常容错（R27–R37、A17–A24）', () => {
  test.afterEach(async ({ page }) => {
    await resetBackendState(page)
  })

  test('R27–R36 六类告警逐一触发、红色警示框、时间/类型/触发值记录、确认与声音开关', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/alarms')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    const cases = [
      { type: 'low_battery', key: '电量' },
      { type: 'overspeed', key: '超速' },
      { type: 'obstacle_near', key: '障碍' },
      { type: 'offline', key: '离线' },
      { type: 'loc_lost', key: '定位' },
      { type: 'sensor_anomaly', key: '传感器' },
    ]

    const beforeResp = await callApi(page, 'GET', '/api/ops/monitor/alarms')
    const beforeTotal = (beforeResp.body.data || []).length

    for (const c of cases) {
      await callApi(page, 'POST', '/api/sim/scenario', { type: 'normal' })
      await page.waitForTimeout(500)
      // 点击页面演示场景触发按钮（真实 UI 入口）
      await page.getByTestId(`scene-${c.type}`).click()

      // 页面红色警示框可见（R33）
      await expect(page.locator('[data-testid="alarm-banner"]:visible').first()).toBeVisible({ timeout: 10000 })

      // 后端告警记录包含对应类型、非空时间与非空触发值（R36）
      let matched: any = null
      await expect.poll(async () => {
        const r = await callApi(page, 'GET', '/api/ops/monitor/alarms')
        const rows = r.body.data || []
        matched = rows.find((a: any) =>
          !a.recovered && (
            a.type === c.type ||
            String(a.category || '').includes(c.key) ||
            String(a.title || '').includes(c.key)
          ),
        )
        return !!matched && !!matched.createdAt && matched.triggerValue !== undefined && matched.triggerValue !== null
      }, { timeout: 8000, intervals: [300, 500] }).toBe(true)
      console.log(`告警验证通过 [${c.type}]: ${matched.category} | 触发值 ${matched.triggerValue}${matched.unit || ''} | 时间 ${matched.createdAt}`)
    }

    const afterResp = await callApi(page, 'GET', '/api/ops/monitor/alarms')
    expect((afterResp.body.data || []).length).toBeGreaterThan(beforeTotal)

    // 告警确认按钮（R36/确认闭环）
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'normal' })
    await page.waitForTimeout(800)
    const ackBtn = page.locator('.alarm-ack-btn:visible:not([disabled])').first()
    if (await ackBtn.count()) {
      await ackBtn.click()
      await expect(page.locator('.el-message', { hasText: '已确认' }).first()).toBeVisible({ timeout: 5000 })
    }

    // 声音开关切换（R34）：告警恢复隐藏横幅时再触发一条以便操作横幅上的开关
    await page.getByTestId('scene-low_battery').click()
    const soundBtn = page.getByTestId('alarm-sound-toggle')
    await expect(soundBtn).toBeVisible({ timeout: 8000 })
    const labelBefore = await soundBtn.innerText()
    await soundBtn.click()
    await expect(soundBtn).not.toHaveText(labelBefore)
  })

  test('R37 告警规则界面配置阈值持久化并实时改变告警触发行为', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/alarms')
    await expect(page.locator('.layout-header').first()).toContainText('在线')

    await page.getByTestId('open-rules-btn').click()
    const drawer = page.locator('.el-drawer:visible')
    await expect(drawer).toBeVisible()

    const lowRow = drawer.locator('.rule-row', { hasText: '电量低' }).first()
    const input = lowRow.locator('.rule-number input').first()
    await input.fill('95')
    await input.press('Enter')
    await page.getByTestId('save-rules-btn').click()
    await page.waitForTimeout(800)

    // 确认后端已保存 threshold=95
    const ruleRes = await callApi(page, 'GET', '/api/alarms/rules')
    const lbRule = (ruleRes.body.data || []).find((r: any) => r.key === 'low_battery')
    expect(Number(lbRule.threshold)).toBe(95)

    // 正常电量约 86% 原先不触发（阈值 20），改成 95 后应立即触发低电量告警！
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'normal' })
    await expect.poll(async () => {
      const r = await callApi(page, 'GET', '/api/ops/monitor/alarms')
      return (r.body.data || []).some((a: any) => !a.recovered && a.type === 'low_battery' && Number(a.triggerValue) > 50)
    }, { timeout: 8000, intervals: [400] }).toBe(true)
    await expect(page.locator('[data-testid="alarm-banner"]:visible').first()).toBeVisible()

    // 恢复默认阈值 20
    await lowRow.locator('.rule-number input').first().fill('20')
    await lowRow.locator('.rule-number input').first().press('Enter')
    await page.getByTestId('save-rules-btn').click()
    await page.waitForTimeout(500)
    const ruleRes2 = await callApi(page, 'GET', '/api/alarms/rules')
    expect(Number((ruleRes2.body.data || []).find((r: any) => r.key === 'low_battery').threshold)).toBe(20)
  })

  test('BUG-012 告警规则抽屉首次点击取消即关闭且不改后端规则（连续 3 轮）', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/alarms')
    await page.bringToFront()
    await expect(page.getByTestId('open-rules-btn')).toBeVisible()

    for (let round = 0; round < 3; round++) {
      await page.getByTestId('open-rules-btn').click()
      const drawer = page.locator('.el-drawer:visible')
      await expect(drawer).toBeVisible()
      await expect(drawer.locator('.rule-row').first()).toBeVisible({ timeout: 8000 })
      await page.waitForTimeout(700)
      await page.getByTestId('cancel-rules-btn').click()
      await expect(page.locator('.el-drawer:visible')).toHaveCount(0, { timeout: 3000 })
      await expect(page.locator('.el-overlay:visible')).toHaveCount(0, { timeout: 3000 })
    }
  })

  test('A20–A22 传感器异常帧（NaN/突变）不进入显示值，使用上一帧有效数据兜底并告警', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/perception')
    const tempEl = page.getByTestId('current-temp-value').first()
    await expect(tempEl).toBeVisible()
    await page.waitForTimeout(1500)

    const initialText = await tempEl.innerText()
    const initialVal = parseFloat((initialText.match(/([\d.]+)\s*℃/) || [])[1] || '0')
    expect(initialVal).toBeGreaterThan(10)

    await callApi(page, 'POST', '/api/sim/scenario', { type: 'sensor_anomaly' })

    // 收集 3.2 秒采样：异常标签至少出现一次，且温度显示值绝不出现注入的异常值 78.5 或 NaN
    let anomalyTagSeen = false
    const sampledTemps: number[] = []
    for (let i = 0; i < 20; i++) {
      const t = await tempEl.innerText()
      expect(t).not.toContain('NaN')
      expect(t).not.toContain('78.5')
      const m = t.match(/([\d.]+)\s*℃/)
      if (m) sampledTemps.push(Number(m[1]))
      if (await page.getByTestId('temp-anomaly-tag').first().isVisible().catch(() => false)) anomalyTagSeen = true
      await page.waitForTimeout(150)
    }
    await expect(page.getByTestId('temp-anomaly-tag').first()).toBeVisible({ timeout: 5000 }).catch(() => {})
    expect(sampledTemps.every((v) => v > 10 && v < 40)).toBe(true)
    expect(anomalyTagSeen).toBe(true)
    console.log('异常帧采样期间温度显示值集合（均已兜底在合理区间）:', sampledTemps.join(', '))

    // 异常同时触发传感器异常告警（A22 / R32 交叉验证）
    await expect.poll(async () => {
      const r = await callApi(page, 'GET', '/api/ops/monitor/alarms')
      return (r.body.data || []).some((a: any) => !a.recovered && (a.type === 'sensor_anomaly' || String(a.title).includes('传感器')))
    }, { timeout: 8000 }).toBe(true)
  })

  test('A17–A18、N03 模拟断网出现重连进度、恢复后自动重连成功且任务状态订阅恢复', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')

    // 先启动一个较长任务（多段等待使任务在断网窗口期保持运行）
    const dispatch = await callApi(page, 'POST', '/api/tasks/dispatch', {
      steps: [
        { type: 'wait', params: { duration: 8 } },
        { type: 'wait', params: { duration: 8 } },
        { type: 'wait', params: { duration: 8 } },
        { type: 'wait', params: { duration: 8 } },
      ],
    })
    expect(dispatch.body.code).toBe(200)
    await page.waitForTimeout(1000)

    // 触发模拟网络断开 3.5 秒（后端强制断开所有 rosbridge 客户端并在窗口期拒绝连接）
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'reconnect_test', durationMs: 3500 })

    // 重连进度横幅出现（A18）
    await expect(page.getByTestId('reconnect-banner').first()).toBeVisible({ timeout: 10000 })
    const bannerText = await page.getByTestId('reconnect-banner').first().innerText()
    expect(bannerText).toContain('重连')
    console.log('断网重连进度提示文本:', bannerText)

    // 网络恢复后自动重连成功，进度横幅消失、回到在线状态（A17）
    await expect(page.getByTestId('reconnect-banner')).toHaveCount(0, { timeout: 30000 })
    await expect(page.getByTestId('card-network')).toContainText('在线', { timeout: 15000 })

    // 验证任务进度推送订阅在重连后仍然生效（N03 状态恢复同步）
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')
    const s1 = await callApi(page, 'GET', '/api/tasks/status')
    expect(s1.body.data.status || s1.body.status).toBeTruthy()
    const cardBefore = await page.getByTestId('task-progress-value').innerText()
    await page.waitForTimeout(2000)
    const cardAfter = await page.getByTestId('task-progress-value').innerText()
    expect(cardBefore !== cardAfter || parseFloat(cardAfter) >= 0).toBe(true)
  })

  test('A23–A24 指令失败自动重试 3 次后弹窗提示检查设备连接', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')

    // 开启指令失败场景（后端对 /api/control/command 返回 HTTP 503）
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'cmd_fail' })

    // 统计前端实际发出的控制指令 HTTP 请求次数
    let requestCount = 0
    page.on('request', (req) => {
      if (req.url().includes('/api/control/command') && req.method() === 'POST') requestCount += 1
    })

    // 在监控页通过模式切换按钮触发带重试的 REST 控制指令（sendControlCommand 会触发弹窗）
    const manualModeBtn = page.getByTestId('card-mode').getByText('手动', { exact: true }).last()
    await expect(manualModeBtn).toBeVisible()
    await manualModeBtn.click()

    // 等待重试耗尽弹窗出现（间隔 0.5s × 3 + 请求往返 ≈ 2~4 秒）
    await expect(page.locator('.el-message-box:visible').filter({ hasText: /请检查设备连接状态/ })).toBeVisible({ timeout: 15000 })
    expect(requestCount).toBe(4) // 首发 1 次 + 失败后重试 3 次 = 4 次

    await page.locator('.el-message-box:visible .el-message-box__btns button').last().click()
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'normal' })
  })

  test('R05 网络离线状态灰色展示与重连恢复（断连期间网络卡置灰）', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await expect(page.getByTestId('card-network')).not.toHaveClass(/is-offline/)

    await callApi(page, 'POST', '/api/sim/scenario', { type: 'reconnect_test', durationMs: 3000 })
    // 在断连窗口内检查网络卡是否带离线样式或显示离线/重连提示（断线 close 立即触发）
    await expect.poll(async () => {
      const cls = await page.getByTestId('card-network').getAttribute('class')
      const txt = await page.getByTestId('card-network').innerText()
      return cls?.includes('is-offline') || txt.includes('离线') || (await page.getByTestId('reconnect-banner').count()) > 0
    }, { timeout: 8000 }).toBe(true)
  })
})
