// 四章实录的具体操作脚本：全部连接 VM 零 Mock 正式后端与 Gazebo 物理仿真，不使用任何 Mock 开关
// 每一步函数与 narration.mjs 中对应章节 steps[i] 严格一一对应（record.mjs 会断言长度一致）
import {
  BASE, sleep, clickLoc, hoverLoc, holdLoc, moveTo, scrollTop, dismissMessageBoxes, apiGet, apiPost, fmtLocal, pollUntil,
  rosPublishFor, rosReadOnce, sectorMinRange,
} from './helpers.mjs'

const getIds = async (adminToken) => {
  const r = await apiGet('/api/ops/monitor/alarms', adminToken)
  const list = Array.isArray(r.body?.data) ? r.body.data : []
  return new Set(list.map((a) => String(a.alarmId)))
}

async function ensureNoEstopAndIdle(adminToken) {
  const st = (await apiGet('/api/control/state', adminToken)).body?.data
  if (st?.estopActive) {
    await apiPost('/api/control/estop/release', {}, adminToken)
    await sleep(1000)
  }
  const task = (await apiGet('/api/tasks/status', adminToken)).body?.data
  if (task?.status === 'running') {
    await apiPost('/api/tasks/control', { action: 'stop' }, adminToken)
    await sleep(2000)
  }
  const fol = (await apiGet('/api/follow/status', adminToken)).body?.data
  if (fol?.running) {
    await apiPost('/api/follow/stop', {}, adminToken)
    await sleep(800)
  }
}

export const prepares = {
  async c1_auth(page) {
    if (!page.url().includes('/login')) await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.getByTestId('login-card').waitFor({ state: 'visible', timeout: 15000 })
    await dismissMessageBoxes(page)
  },

  async c2_monitor(page, ctx) {
    await dismissMessageBoxes(page)
    await scrollTop(page)
    // 确保起始位于地理地图标签
    const slamActive = await page.locator('[data-testid="map-tab-switch"] .el-radio-button.is-active', { hasText: 'SLAM' }).count()
    if (slamActive) await clickLoc(page, page.locator('[data-testid="map-tab-switch"] .el-radio-button', { hasText: '地理地图' }), { ms: 400 })
    await sleep(1000)
  },

  async c3_control(page, ctx) {
    await ensureNoEstopAndIdle(ctx.adminToken)
    await dismissMessageBoxes(page)
    // 录制前激光净空自检（不录入正片）：确保正前方有 >=2.5m 开阔跑道，防止多次重录后贴箱无法演示前进
    for (let iter = 0; iter < 5; iter++) {
      const scan = await rosReadOnce('/scan')
      const front = sectorMinRange(scan, 0)
      const rear = sectorMinRange(scan, Math.PI, 0.4)
      ctx.state.prepareFrontClearance = +front.toFixed(2)
      if (front >= 2.5) break
      if (rear > 2.2) {
        await rosPublishFor('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: -0.35, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } }, 2200)
      } else {
        await rosPublishFor('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.75 } }, 1600)
      }
      await sleep(500)
    }
    await scrollTop(page)
    await sleep(800)
  },

  async c4_alarm(page, ctx) {
    await ensureNoEstopAndIdle(ctx.adminToken)
    // 录制前在未运行任务的安全时机复位基线工况（录制开始后不再点 cond-normal）
    await apiPost('/api/control/test-condition', { condition: 'normal' }, ctx.adminToken)
    await sleep(3000)
    await dismissMessageBoxes(page)
  },
}

export const actions = {
  c1_auth: [
    // 0 三级角色与演示账号
    async (page) => {
      await hoverLoc(page, page.getByTestId('login-card'), 500)
      for (let i = 0; i < 3; i++) {
        await hoverLoc(page, page.locator('.demo-row').nth(i), 600)
        await sleep(450)
      }
      await hoverLoc(page, page.getByTestId('login-username'), 500)
    },

    // 1 查看员登录 + 4 菜单
    async (page, ctx) => {
      await clickLoc(page, page.getByTestId('demo-fill-viewer'), { ms: 600 })
      await sleep(450)
      await clickLoc(page, page.getByTestId('login-submit'), { ms: 550 })
      await page.waitForURL('**/monitor', { timeout: 20000 })
      await sleep(1400)
      const items = page.locator('.layout-menu .el-menu-item')
      const n = await items.count()
      ctx.state.viewerMenuCount = n
      if (n !== 4) throw new Error(`查看员菜单数应为 4，实际 ${n}`)
      await hoverLoc(page, page.locator('.layout-menu'), 500)
      for (let i = 0; i < n; i++) await hoverLoc(page, items.nth(i), 420)
    },

    // 2 越权访问 /control 被守卫重定向到 /403
    async (page, ctx) => {
      await page.goto(`${BASE}/control`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('forbidden-page').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(600)
      ctx.state.forbiddenUrl = page.url()
      if (!page.url().includes('/403')) throw new Error('越权访问未跳转到 /403: ' + page.url())
      await hoverLoc(page, page.locator('.error-card .code').first(), 550)
      await sleep(700)
      await hoverLoc(page, page.locator('[data-testid="forbidden-page"]').getByRole('button', { name: '返回实时监控' }), 550)
    },

    // 3 返回监控 -> 退出 -> 管理员登录 -> 6 菜单
    async (page, ctx) => {
      await clickLoc(page, page.locator('[data-testid="forbidden-page"]').getByRole('button', { name: '返回实时监控' }), { ms: 550 })
      await page.waitForURL('**/monitor', { timeout: 15000 })
      await sleep(500)
      await clickLoc(page, page.getByTestId('logout-btn'), { ms: 500 })
      await page.waitForURL('**/login', { timeout: 15000 })
      await sleep(900)
      await dismissMessageBoxes(page, '确认解锁')
      await sleep(300)
      await dismissMessageBoxes(page, '确认解锁')
      await clickLoc(page, page.getByTestId('demo-fill-admin'), { ms: 500 })
      await sleep(300)
      await clickLoc(page, page.getByTestId('login-submit'), { ms: 450 })
      await page.waitForURL('**/monitor', { timeout: 20000 })
      await sleep(1200)
      const items = page.locator('.layout-menu .el-menu-item')
      const n = await items.count()
      ctx.state.adminMenuCount = n
      if (n !== 6) throw new Error(`管理员菜单数应为 6，实际 ${n}`)
      await hoverLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '任务与手动控制' }), 500)
      await hoverLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '用户与权限' }), 500)
    },

    // 4 用户与权限页
    async (page) => {
      await clickLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '用户与权限' }), { ms: 600 })
      await page.getByTestId('user-table').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(1200)
      const rows = page.locator('[data-testid="user-table"] .el-table__body tr')
      for (let i = 0; i < 3; i++) {
        if ((await rows.count()) > i) await hoverLoc(page, rows.nth(i), 500)
      }
      await hoverLoc(page, page.getByTestId('user-table'), 500, 'start')
    },
  ],

  c2_monitor: [
    // 0 八张状态卡
    async (page) => {
      const ids = ['card-gps', 'card-speed', 'card-battery', 'card-mode', 'card-network', 'card-load', 'card-heading', 'card-task']
      for (const id of ids) await hoverLoc(page, page.getByTestId(id), 420)
    },

    // 1 融合定位与在线状态
    async (page) => {
      await hoverLoc(page, page.getByTestId('card-gps'), 600)
      await sleep(500)
      await hoverLoc(page, page.getByTestId('card-heading'), 550)
      await sleep(500)
      await hoverLoc(page, page.getByTestId('card-network'), 550)
      await sleep(600)
    },

    // 2 地理底图与三色轨迹筛选
    async (page) => {
      await clickLoc(page, page.locator('[data-testid="map-tab-switch"] .el-radio-button', { hasText: '地理地图' }), { ms: 500 })
      await sleep(900)
      await hoverLoc(page, page.locator('.track-date-picker').first(), 500)
      await hoverLoc(page, page.getByTestId('filter-track-btn'), 500)
      await hoverLoc(page, page.getByTestId('live-track-btn'), 500)
      await hoverLoc(page, page.getByTestId('track-point-count'), 600)
      await sleep(800)
    },

    // 3 SLAM 工作台
    async (page) => {
      await clickLoc(page, page.getByTestId('map-tab-switch').getByText('SLAM 工作台'), { ms: 600 })
      await sleep(2500)
      await hoverLoc(page, page.locator('.follow-btn').first(), 550)
      await sleep(1000)
    },

    // 4 感知页：真实激光散点 + 障碍物列表
    async (page) => {
      await clickLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '感知与视频' }), { ms: 600 })
      await page.locator('.pointcloud-scatter-card').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(2000)
      await hoverLoc(page, page.locator('.pointcloud-scatter-card .scatter-header strong').first(), 550)
      await hoverLoc(page, page.locator('.pointcloud-scatter-card').first(), 650)
      await hoverLoc(page, page.getByTestId('obstacle-list'), 600)
      await sleep(500)
    },

    // 5 前视真实 MJPEG 与未接入诚实提示
    async (page, ctx) => {
      await hoverLoc(page, page.getByTestId('cam-front'), 550)
      const ok = await pollUntil(async () => {
        const loc = page.locator('[data-testid="cam-front"] [data-role="camera-mjpeg"]').first()
        if (!(await loc.count())) return null
        const v = await loc.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false)
        return v ? true : null
      }, 20000, 1000)
      ctx.state.frontCamLive = !!ok
      if (!ok) throw new Error('前视物理相机 MJPEG 未就绪')
      await hoverLoc(page, page.getByTestId('cam-front'), 700)
      await sleep(700)
      await hoverLoc(page, page.getByTestId('cam-rear'), 650)
      await sleep(700)
    },

    // 6 智能跟随弹窗（只展示画面与模式按钮，不启动跟随以免干扰下一章初始车位）
    async (page, ctx) => {
      await clickLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '实时监控' }), { ms: 600 })
      await page.getByTestId('map-tab-switch').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(800)
      await clickLoc(page, page.getByTestId('map-tab-switch').getByText('SLAM 工作台'), { ms: 500 })
      await page.locator('.follow-btn').first().waitFor({ state: 'visible', timeout: 15000 })
      await sleep(1200)
      await clickLoc(page, page.locator('.follow-btn').first(), { ms: 550 })
      await page.locator('.follow-panel').first().waitFor({ state: 'visible', timeout: 15000 })
      const imgOk = await pollUntil(async () => {
        const loc = page.locator('img.stream-img').first()
        if (!(await loc.count())) return null
        const v = await loc.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false)
        return v ? true : null
      }, 18000, 800)
      ctx.state.followStreamReady = !!imgOk
      await sleep(1200)
      for (const name of ['尾随', '平行', '环绕']) {
        await hoverLoc(page, page.locator('.follow-panel .mode-btn', { hasText: name }).first(), 500).catch(() => {})
        await sleep(350)
      }
      await page.keyboard.press('Escape')
      await sleep(700)
      // 兜底关闭仍未关闭的弹窗，保证离开本章时界面干净
      if (await page.locator('.el-dialog:visible').count()) {
        const closeBtn = page.locator('.el-dialog__headerbtn:visible').first()
        if (await closeBtn.count()) await clickLoc(page, closeBtn, { ms: 400 }).catch(() => {})
      }
    },
  ],

  c3_control: [
    // 0 手动控制界面与限速
    async (page) => {
      await scrollTop(page, 500)
      await hoverLoc(page, page.getByTestId('virtual-joystick'), 550)
      await hoverLoc(page, page.getByTestId('speed-limit-slider'), 550)
      await hoverLoc(page, page.getByTestId('dpad-up'), 500)
      await hoverLoc(page, page.getByTestId('control-ready-tag'), 500)
    },

    // 1 按住前进物理位移 + 松手刹停
    async (page, ctx) => {
      const p0 = (await apiGet('/api/control/state', ctx.adminToken)).body?.data?.position || { x: 0, y: 0 }
      await holdLoc(page, page.getByTestId('dpad-up'), 1500, 500)
      await sleep(900)
      const p1 = (await apiGet('/api/control/state', ctx.adminToken)).body?.data?.position || { x: 0, y: 0 }
      const moved = Math.hypot(Number(p1.x) - Number(p0.x), Number(p1.y) - Number(p0.y))
      ctx.state.manualMovedMeters = +moved.toFixed(3)
      await hoverLoc(page, page.getByTestId('actual-speed-kmh'), 500)
      await hoverLoc(page, page.getByTestId('current-command'), 500)
      if (moved <= 0.06) throw new Error(`手动前进物理位移过小 (${moved}m)，前方可能受阻`)
    },

    // 2 急停锁定：横幅 + 方向键禁用 + 真实后端返回 423
    async (page, ctx) => {
      await clickLoc(page, page.getByTestId('estop-control-btn'), { ms: 550 })
      await page.getByTestId('estop-banner').first().waitFor({ state: 'visible', timeout: 8000 })
      await sleep(500)
      const httpStatus = await page.evaluate(async (tok) => {
        const r = await fetch('/api/control/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ type: 'velocity', linear: 0.5 }),
        })
        return r.status
      }, ctx.adminToken)
      ctx.state.estopHttpStatus = httpStatus
      if (httpStatus !== 423) throw new Error(`急停锁定期间运动指令应返回 423，实际 ${httpStatus}`)
      await hoverLoc(page, page.getByTestId('estop-banner'), 550)
      const upDisabled = await page.getByTestId('dpad-up').isDisabled()
      ctx.state.dpadDisabledInEstop = upDisabled
      await hoverLoc(page, page.getByTestId('dpad-up'), 500)
    },

    // 3 二次确认解锁 + 后端回执恢复
    async (page) => {
      await clickLoc(page, page.locator('[data-testid="estop-release-btn"]:visible').first(), { ms: 550 })
      const confirmBtn = page.getByRole('button', { name: '确认解锁' })
      await confirmBtn.waitFor({ state: 'visible', timeout: 8000 })
      await sleep(400)
      await clickLoc(page, confirmBtn, { ms: 500 })
      await page.waitForFunction(() => !document.querySelector('[data-testid="estop-banner"]'), null, { timeout: 10000 })
      await sleep(500)
      await hoverLoc(page, page.getByTestId('control-ready-tag'), 550)
      await sleep(500)
    },

    // 4 A* 示例自动规划
    async (page, ctx) => {
      await page.locator('.planning-panel').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'smooth' }))
      await sleep(800)
      await clickLoc(page, page.getByTestId('plan-demo-btn'), { ms: 600 })
      await page.getByTestId('plan-summary').waitFor({ state: 'visible', timeout: 20000 })
      await sleep(1000)
      ctx.state.planSummary = (await page.getByTestId('plan-summary').innerText()).replace(/\s+/g, ' ')
      await hoverLoc(page, page.getByTestId('plan-summary'), 550)
      await sleep(800)
    },

    // 5 一键生成导航任务到编排
    async (page, ctx) => {
      await clickLoc(page, page.getByTestId('apply-plan-to-chain'), { ms: 600 })
      await sleep(1600)
      const rows = page.locator('.task-card .el-table__body tr')
      const n = await rows.count()
      ctx.state.planGeneratedRows = n
      if (n < 1) throw new Error('规划生成导航任务后编排表为空')
      await hoverLoc(page, rows.nth(0), 500)
      if (n > 1) await hoverLoc(page, rows.nth(1), 500)
      await hoverLoc(page, page.getByTestId('task-status-text'), 500)
    },

    // 6 切到模板页展示 3 个出厂模板，行内下发「日常定点巡检」并切回步骤编排看实时进度
    async (page, ctx) => {
      await clickLoc(page, page.getByRole('tab', { name: '任务模板管理' }), { ms: 550 })
      await page.getByTestId('task-template-panel').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(1200)
      const rows = page.locator('[data-testid="task-template-panel"] .el-table__body tr')
      const n = await rows.count()
      for (let i = 0; i < Math.min(3, n); i++) {
        await hoverLoc(page, rows.nth(i), 450)
      }
      const row = page.locator('[data-testid="task-template-panel"] .el-table__body tr', { hasText: '日常定点巡检' }).first()
      const btn = row.locator('.tpl-dispatch-btn')
      await btn.waitFor({ state: 'visible', timeout: 10000 })
      if (!(await btn.isEnabled())) throw new Error('日常定点巡检模板下发按钮不可用')
      await clickLoc(page, btn, { ms: 550 })
      ctx.state.tplStartMs = Date.now()
      await sleep(500)
      await clickLoc(page, page.getByRole('tab', { name: '步骤快速编排' }), { ms: 500 })
      await page.getByTestId('task-progress-bar').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }))
      await sleep(700)
      await page.waitForFunction(() => document.querySelector('[data-testid="task-status-text"]')?.textContent?.includes('执行中'), null, { timeout: 10000 })
      await hoverLoc(page, page.getByTestId('task-status-text'), 450)
      await hoverLoc(page, page.getByTestId('task-current-step'), 450)
    },

    // 7 等待真实执行到 completed（轮询期间光标在进度组件间平滑游移，不死板定格）
    async (page, ctx) => {
      const spots = [page.getByTestId('task-progress-value'), page.getByTestId('task-current-step'), page.getByTestId('task-progress-bar'), page.getByTestId('task-remaining-time')]
      let k = 0
      const deadline = Date.now() + 45000
      let final = null
      while (Date.now() < deadline) {
        const r = await apiGet('/api/tasks/status', ctx.adminToken)
        const d = r.body?.data
        if (d?.status === 'completed') { final = d; break }
        if (['error', 'stopped'].includes(d?.status)) throw new Error('巡检模板执行异常终止: ' + JSON.stringify(d))
        await hoverLoc(page, spots[k++ % spots.length], 600).catch(() => {})
        await sleep(1300)
      }
      if (!final) throw new Error('日常定点巡检模板 45s 内未完成')
      ctx.state.tpl2Result = { status: final.status, progress: final.progress, durationSec: +((Date.now() - ctx.state.tplStartMs) / 1000).toFixed(2) }
      await hoverLoc(page, page.getByTestId('task-status-text'), 550)
      await hoverLoc(page, page.getByTestId('task-progress-value'), 550)
      await hoverLoc(page, page.getByTestId('task-current-step'), 500)
      await sleep(500)
    },
  ],

  c4_alarm: [
    // 0 告警页总览与规则引擎说明
    async (page) => {
      await hoverLoc(page, page.getByTestId('alarm-filter-type'), 500)
      await hoverLoc(page, page.getByTestId('search-alarm-btn'), 500)
      await hoverLoc(page, page.getByTestId('open-rules-btn'), 500)
      await hoverLoc(page, page.locator('.alarm-summary-line').first(), 550)
      await hoverLoc(page, page.locator('.table-scroll-wrap .el-table__body tr').first(), 500)
    },

    // 1 真实 SIGSTOP 断流触发设备离线告警（点击前快照 ID，严格按差集认定新告警）
    async (page, ctx) => {
      const beforeIds = await getIds(ctx.adminToken)
      await clickLoc(page, page.getByTestId('cond-sensor_offline'), { ms: 550 })
      const found = await pollUntil(async () => {
        const r = await apiGet('/api/ops/monitor/alarms', ctx.adminToken)
        const list = Array.isArray(r.body?.data) ? r.body.data : []
        return list.find((a) => a.type === 'offline' && !beforeIds.has(String(a.alarmId))) || null
      }, 20000, 1000)
      if (!found) throw new Error('断流测试后 20s 内未产生新 offline 告警')
      ctx.state.offlineAlarmId = String(found.alarmId)
      ctx.state.offlineTriggerValue = found.triggerValue
      await clickLoc(page, page.getByTestId('search-alarm-btn'), { ms: 450 }).catch(() => {})
      await sleep(700)
      const rows = page.locator('.table-scroll-wrap .el-table__body tr')
      if (await rows.count()) await hoverLoc(page, rows.first(), 500)
      await hoverLoc(page, page.locator('.alarm-summary-line').first(), 500)
    },

    // 2 等待 SIGCONT 恢复心跳后离线告警自动 recovered=true
    async (page, ctx) => {
      const spots = [page.locator('.alarm-summary-line').first(), page.locator('.table-scroll-wrap .el-table__body tr').first()]
      const deadline = Date.now() + 18000
      let recovered = false
      let k = 0
      while (Date.now() < deadline) {
        const r = await apiGet('/api/ops/monitor/alarms', ctx.adminToken)
        const list = Array.isArray(r.body?.data) ? r.body.data : []
        const a = list.find((x) => String(x.alarmId) === ctx.state.offlineAlarmId)
        if (a && a.recovered === true) { recovered = true; break }
        await hoverLoc(page, spots[k++ % spots.length], 550).catch(() => {})
        await sleep(1200)
      }
      ctx.state.offlineAutoRecovered = recovered
      await clickLoc(page, page.getByTestId('search-alarm-btn'), { ms: 450 }).catch(() => {})
      await sleep(800)
      if (!recovered) throw new Error('离线告警在预期时间内未自动恢复')
      await hoverLoc(page, page.locator('.table-scroll-wrap .el-table__body tr').first(), 500)
    },

    // 3 高温工况触发传感器异常告警
    async (page, ctx) => {
      const beforeIds = await getIds(ctx.adminToken)
      await clickLoc(page, page.getByTestId('cond-env_temp_high'), { ms: 550 })
      const found = await pollUntil(async () => {
        const r = await apiGet('/api/ops/monitor/alarms', ctx.adminToken)
        const list = Array.isArray(r.body?.data) ? r.body.data : []
        return list.find((a) => a.type === 'sensor_anomaly' && !beforeIds.has(String(a.alarmId))) || null
      }, 25000, 1000)
      if (!found) throw new Error('高温工况后 25s 内未产生新 sensor_anomaly 告警')
      ctx.state.envAlarmId = String(found.alarmId)
      ctx.state.envTriggerValue = found.triggerValue
      await clickLoc(page, page.getByTestId('search-alarm-btn'), { ms: 450 }).catch(() => {})
      await sleep(800)
      const rows = page.locator('.table-scroll-wrap .el-table__body tr')
      if (await rows.count()) {
        await hoverLoc(page, rows.nth(0), 500)
        if ((await rows.count()) > 1) await hoverLoc(page, rows.nth(1), 450)
      }
    },

    // 4 确认一条未确认告警并验证按钮状态变为已确认禁用
    async (page, ctx) => {
      const btns = page.locator('[data-testid="alarm-ack-btn"]:not([disabled])')
      await btns.first().waitFor({ state: 'visible', timeout: 10000 })
      const cBefore = await btns.count()
      await clickLoc(page, btns.first(), { ms: 550, settleMs: 700 })
      const dis = await pollUntil(async () => ((await btns.count()) < cBefore ? true : null), 6000, 300)
      ctx.state.ackVerified = !!dis
      ctx.state.ackEnabledBefore = cBefore
      ctx.state.ackEnabledAfter = await btns.count()
      if (!dis) throw new Error(`点击确认后未确认按钮数未减少（前 ${cBefore} 后 ${ctx.state.ackEnabledAfter}）`)
      await hoverLoc(page, page.locator('[data-testid="alarm-ack-btn"][disabled]').first(), 500)
      await hoverLoc(page, page.locator('.alarm-summary-line').first(), 500)
    },

    // 5 规则抽屉 + 操作与任务日志 Tab
    async (page) => {
      await clickLoc(page, page.getByTestId('open-rules-btn'), { ms: 500 })
      await page.locator('.el-drawer').waitFor({ state: 'visible', timeout: 10000 })
      await sleep(600)
      const ruleRows = page.locator('.el-drawer .rule-row')
      const n = await ruleRows.count()
      for (let i = 0; i < Math.min(2, n); i++) await hoverLoc(page, ruleRows.nth(i), 420)
      await clickLoc(page, page.locator('.el-drawer').getByRole('button', { name: '取消' }), { ms: 450 })
      await pollUntil(async () => ((await page.locator('.el-drawer:visible').count()) === 0 ? true : null), 5000, 200)
      await clickLoc(page, page.getByRole('tab', { name: '操作与任务日志' }), { ms: 500 })
      await page.getByTestId('log-keyword-input').waitFor({ state: 'visible', timeout: 10000 })
      await sleep(600)
      const syncBtn = page.locator('.logs-toolbar').getByRole('button', { name: '同步车端日志' })
      if (await syncBtn.count()) await clickLoc(page, syncBtn, { ms: 420 })
      await sleep(600)
      await hoverLoc(page, page.getByTestId('failure-log-count'), 420)
      await hoverLoc(page, page.locator('.virtual-table-wrap').first(), 450)
    },

    // 6 历史页时间窗查询
    async (page, ctx) => {
      await clickLoc(page, page.locator('.layout-menu .el-menu-item', { hasText: '历史与回放' }), { ms: 550 })
      await page.getByTestId('history-query-btn').waitFor({ state: 'visible', timeout: 15000 })
      await sleep(1400)
      const photosRes = await apiGet('/api/history/photos', ctx.adminToken)
      const photo = (Array.isArray(photosRes.body?.data) ? photosRes.body.data : [])[0]
      if (!photo) throw new Error('历史照片列表为空，无法演示真实抓拍匹配')
      const fromMs = Number(photo.ts) - 90000
      const toMs = Math.max(Date.now(), Number(photo.ts)) + 30000
      ctx.state.replayPhoto = photo
      ctx.state.replayRange = { fromMs, toMs }

      const sIn = page.getByPlaceholder('开始时间').first()
      const eIn = page.getByPlaceholder('结束时间').first()
      await sIn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await sleep(200)
      const sb = await sIn.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
      await moveTo(page, sb.x, sb.y, 500)
      await sIn.click()
      await sIn.fill(fmtLocal(fromMs))
      await sleep(250)
      await eIn.fill(fmtLocal(toMs))
      await eIn.press('Enter')
      await page.keyboard.press('Escape')
      await sleep(400)
      await clickLoc(page, page.getByTestId('history-query-btn'), { ms: 550 })
      await sleep(2800)
      await hoverLoc(page, page.getByTestId('history-count'), 600)
    },

    // 7 游标定位到真实照片落盘时刻并验证 replay-real-photo 命中
    async (page, ctx) => {
      const { photo, fromMs, toMs } = ctx.state.replayRange
        ? { photo: ctx.state.replayPhoto, ...ctx.state.replayRange }
        : {}
      const trkRes = await apiGet(`/api/history/trajectory?from=${fromMs}&to=${toMs}&maxPoints=2000`, ctx.adminToken)
      const rows = Array.isArray(trkRes.body?.data) ? trkRes.body.data : []
      if (rows.length < 2) throw new Error('查询时间窗内轨迹点不足 2 个')
      let bestIdx = 0, bestDiff = Infinity
      rows.forEach((r, i) => { const d = Math.abs(Number(r.ts) - Number(photo.ts)); if (d < bestDiff) { bestDiff = d; bestIdx = i } })
      const ratio = bestIdx / (rows.length - 1)

      const runway = page.getByTestId('trajectory-replay-panel').locator('.el-slider__runway').first()
      await runway.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await sleep(250)
      const rb = await runway.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })
      await moveTo(page, rb.x + Math.max(0.02, ratio - 0.12) * rb.width, rb.y + rb.height / 2, 450)
      const tryRatios = [ratio, ratio + 0.012, ratio - 0.012]
      let matched = false
      for (const rt of tryRatios) {
        const rClamped = Math.min(0.995, Math.max(0.005, rt))
        const x = rb.x + rClamped * rb.width, y = rb.y + rb.height / 2
        await moveTo(page, x, y, 420)
        await page.evaluate(([a, b]) => window.__vcRipple && window.__vcRipple(a, b), [x, y]).catch(() => {})
        await page.mouse.click(x, y)
        const ok = await pollUntil(async () => {
          const loc = page.getByTestId('replay-real-photo')
          if (!(await loc.count())) return null
          const v = await loc.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false)
          return v ? true : null
        }, 3500, 400)
        if (ok) { matched = true; break }
      }
      ctx.state.replayPhotoMatched = matched
      if (!matched) throw new Error('移动游标后未匹配到真实相机照片 replay-real-photo')
      await hoverLoc(page, page.getByTestId('replay-real-photo'), 600)
      await sleep(700)
      await hoverLoc(page, page.getByTestId('replay-current-time'), 500)
      await hoverLoc(page, page.getByTestId('replay-sensors'), 500)
    },

    // 8 同步传感器读数与导出归档
    async (page) => {
      await hoverLoc(page, page.getByTestId('sensor-temperature'), 450)
      await hoverLoc(page, page.getByTestId('sensor-ax'), 450)
      await hoverLoc(page, page.getByTestId('sensor-radar'), 450)
      await clickLoc(page, page.getByTestId('export-sensor-csv'), { ms: 500 })
      await sleep(900)
      await hoverLoc(page, page.getByTestId('export-bundle-zip'), 550)
      await sleep(600)
    },
  ],
}
