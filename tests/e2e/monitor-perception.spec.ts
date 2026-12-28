import { test, expect } from '@playwright/test'
import { loginAs, callApi, resetBackendState } from './helpers'

test.describe('实时监控、点云地图、多路视频与传感器可视化（R01–R26、T07–T09）', () => {
  test.afterEach(async ({ page }) => {
    await resetBackendState(page)
  })

  test('R01–R08 核心状态多维展示、实时刷新 ≤500ms、模式切换与颜色规则', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await expect(page.getByTestId('card-gps')).toContainText('纬度')
    await expect(page.getByTestId('card-gps')).toContainText('经度')
    await expect(page.getByTestId('card-gps')).toContainText('海拔')
    await expect(page.getByTestId('card-speed')).toContainText('km/h')
    await expect(page.getByTestId('card-battery')).toContainText('%')
    await expect(page.getByTestId('card-mode')).toContainText(/(手动|自动|仿真)/)
    await expect(page.getByTestId('card-network')).toContainText('在线')
    await expect(page.getByTestId('card-load')).not.toContainText('NaN')
    await expect(page.getByTestId('card-heading')).toContainText('°')

    // R07 实测 rosbridge WebSocket 推送间隔 ≤500ms（直接在页面内开原生 WS 测量消息到达间隔）
    const intervals = await page.evaluate(async () => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const url = `${proto}//${location.hostname}:9090`
      return await new Promise<number[]>((resolve) => {
        const ws = new WebSocket(url)
        const times: number[] = []
        const result: number[] = []
        const timer = setTimeout(() => { ws.close(); resolve(result) }, 3500)
        ws.onopen = () => ws.send(JSON.stringify({ op: 'subscribe', topic: '/odom', type: 'nav_msgs/Odometry' }))
        ws.onmessage = () => {
          times.push(performance.now())
          if (times.length >= 2) result.push(times[times.length - 1] - times[times.length - 2])
          if (times.length >= 10) {
            clearTimeout(timer)
            ws.close()
            resolve(result)
          }
        }
      })
    })
    expect(intervals.length).toBeGreaterThanOrEqual(4)
    const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length
    expect(avg).toBeLessThanOrEqual(500)
    console.log('实测 /odom WebSocket 推送平均间隔(ms):', avg.toFixed(1))

    // 模式切换（带回执接口）
    const modeCard = page.getByTestId('card-mode')
    const manualBtn = modeCard.getByText('手动', { exact: true }).last()
    if (await manualBtn.count()) {
      await manualBtn.click()
      await expect(modeCard).toContainText('手动', { timeout: 8000 })
      const simBtn = modeCard.getByText('仿真', { exact: true }).last()
      if (await simBtn.count()) {
        await simBtn.click()
        await expect(modeCard).toContainText('仿真', { timeout: 8000 })
      }
    }

    // R08 低电量标红，恢复后取消标红
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'low_battery' })
    await expect(page.getByTestId('card-battery')).toHaveClass(/low-battery|is-low/, { timeout: 8000 })
    await callApi(page, 'POST', '/api/sim/scenario', { type: 'normal' })
    await expect(page.getByTestId('card-battery')).not.toHaveClass(/low-battery/, { timeout: 10000 })
  })

  test('R09–R11 点云渲染、密度滑块调节与障碍物标注、主体 SLAM 工作台完整保留', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/perception')
    await page.waitForTimeout(2500)

    const settingsCard = page.getByTestId('pointcloud-settings-card')
    await expect(settingsCard).toBeVisible()
    const textBefore = await settingsCard.innerText()
    const limitBefore = Number((textBefore.match(/当前上限\s*(\d+)\s*点/) || [])[1] || 5000)

    const runway = settingsCard.locator('.max-points-slider .el-slider__runway').first()
    await expect(runway).toBeVisible()
    const box = await runway.boundingBox()
    expect(box).toBeTruthy()
    // 点击滑轨右侧提高最大点数上限，再点击左侧降低
    await page.mouse.click(box!.x + box!.width * 0.9, box!.y + box!.height / 2)
    await page.waitForTimeout(500)
    const limitHigh = Number(((await settingsCard.innerText()).match(/当前上限\s*(\d+)\s*点/) || [])[1] || limitBefore)
    expect(limitHigh).not.toBe(limitBefore)

    await page.mouse.click(box!.x + box!.width * 0.05, box!.y + box!.height / 2)
    await page.waitForTimeout(500)
    const limitLow = Number(((await settingsCard.innerText()).match(/当前上限\s*(\d+)\s*点/) || [])[1] || limitBefore)
    expect(limitLow).toBeLessThan(limitHigh)

    // 障碍物标注列表与点云计数存在
    await expect(page.getByTestId('obstacle-list')).toContainText('障碍物')
    await expect(page.locator('.pointcloud-scatter-card')).toContainText('点云 ECharts 散点可视化')
    const scatterCanvasLen = await page.getByTestId('pointcloud-scatter').locator('canvas').first().evaluate((c: HTMLCanvasElement) => c.toDataURL().length)
    expect(scatterCanvasLen).toBeGreaterThan(2000)

    // 监控页主体 SLAM 工作台完整保留：画布渲染、底栏真实负载、话题/编辑工具可见
    await page.goto('/monitor')
    await page.waitForTimeout(1500)
    await page.getByText('SLAM 工作台（主体原生）', { exact: true }).click()
    await page.waitForTimeout(2000)
    await expect(page.locator('main.map-canvas-container canvas').first()).toBeVisible()
    const countBadge = page.getByTestId('obstacle-count').first()
    await expect(countBadge).toBeVisible()
    const badgeText = await countBadge.innerText()
    console.log('SLAM 点云与障碍物标注状态:', badgeText)
    expect(badgeText).toMatch(/点云\s*\d+\s*点/)
    const pointCount = Number((badgeText.match(/点云\s*(\d+)\s*点/) || [])[1] || 0)
    expect(pointCount).toBeGreaterThan(100)
    await expect(page.locator('footer.bottom-bar')).toContainText('CPU')
  })

  test('R22–R26 地图方向角、三色轨迹、时间筛选与刷新后动态路由', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/monitor')
    await expect(page.getByTestId('card-gps')).toBeVisible()

    const mapRoot = page.locator('.vehicle-geo-map').first()
    await expect(mapRoot).toHaveAttribute('data-map-provider', 'leaflet', { timeout: 15000 })
    await page.waitForTimeout(1500)
    const svgRotated = await page.locator('.leaflet-marker-pane svg[style*="rotate"]').count()
    expect(svgRotated).toBeGreaterThan(0)

    // 预填三色轨迹数据源包含 normal/alarm/manual 三种类型
    const apiTraj = await callApi(page, 'GET', '/api/history/trajectory')
    const sources = new Set((apiTraj.body.data || []).map((r: any) => r.source))
    expect(sources.has('normal')).toBe(true)
    expect(sources.has('alarm')).toBe(true)
    expect(sources.has('manual')).toBe(true)

    // 初始加载最近 30 分钟轨迹点数
    const initialText = await page.getByTestId('track-point-count').innerText()
    const initialCount = Number((initialText.match(/当前绘制\s*(\d+)/) || [])[1] || 0)
    expect(initialCount).toBeGreaterThan(50)

    // 选择很窄的时间窗（15 分钟前起 1 分钟），验证筛选后点数减少且轨迹点在当前时段内
    const end = new Date(Date.now() - 14 * 60 * 1000)
    const start = new Date(end.getTime() - 60 * 1000)
    const inputStart = page.locator('input[placeholder="轨迹开始时间"]').first()
    const inputEnd = page.locator('input[placeholder="轨迹结束时间"]').first()
    await inputStart.fill(formatLocal(start))
    await inputEnd.fill(formatLocal(end))
    await inputEnd.press('Enter')
    await page.keyboard.press('Escape')
    await page.getByTestId('filter-track-btn').click()
    await page.waitForTimeout(1500)
    const filteredText = await page.getByTestId('track-point-count').innerText()
    const filteredCount = Number((filteredText.match(/当前绘制\s*(\d+)/) || [])[1] || 0)
    console.log(`轨迹时间筛选: 初始 ${initialCount} 点 -> 筛选后 ${filteredCount} 点`)
    expect(filteredCount).toBeLessThan(initialCount)
    expect(filteredCount).toBeGreaterThan(0)
  })

  test('R12–R16 四路多窗口 HLS 视频真实解码播放、清晰度切换、暂停与全屏', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/perception')
    const cams = ['cam-front', 'cam-rear', 'cam-left', 'cam-right']
    for (const id of cams) {
      const wrap = page.getByTestId(id)
      await expect(wrap).toBeVisible()
      const video = wrap.locator('video[data-role="camera-video"]')
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20000 }).toBeGreaterThanOrEqual(2)
    }

    const frontVideo = page.getByTestId('cam-front').locator('video[data-role="camera-video"]')
    const t1 = await frontVideo.evaluate((v: HTMLVideoElement) => v.currentTime)
    await page.waitForTimeout(1500)
    const t2 = await frontVideo.evaluate((v: HTMLVideoElement) => v.currentTime)
    expect(t2).toBeGreaterThan(t1)

    // 清晰度切换为 360p 再切回 720p
    const front = page.getByTestId('cam-front')
    const qualitySelect = front.locator('.el-select').nth(1)
    await qualitySelect.click()
    await page.locator('.el-select-dropdown__item:visible', { hasText: '360p' }).first().click()
    await expect(qualitySelect).toContainText('360p', { timeout: 8000 })
    await qualitySelect.click()
    await page.locator('.el-select-dropdown__item:visible', { hasText: '720p' }).first().click()
    await expect(qualitySelect).toContainText('720p', { timeout: 8000 })

    // 暂停 / 播放
    await front.getByRole('button', { name: '暂停', exact: true }).click()
    await expect.poll(() => frontVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true)
    await front.getByRole('button', { name: '播放', exact: true }).click()
    await expect.poll(() => frontVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false)

    // 全屏切换（浏览器支持 requestFullscreen 时断言 fullscreenElement）
    await front.getByRole('button', { name: '全屏', exact: true }).click()
    await page.waitForTimeout(800)
    const fsState = await page.evaluate(() => ({
      full: !!document.fullscreenElement,
      btnText: Array.from(document.querySelectorAll('button')).map((b) => b.textContent).filter((t) => t && t.includes('全屏')),
    }))
    expect(fsState.full || fsState.btnText.some((t) => t.includes('退出全屏'))).toBe(true)
    if (fsState.full) await page.keyboard.press('Escape')
  })

  test('R13 RTMP 协议真实拉流转封装播放与无源流错误提示（不伪造播放成功）', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/perception')
    const front = page.getByTestId('cam-front')
    const frontVideo = front.locator('video[data-role="camera-video"]')
    await expect.poll(() => frontVideo.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20000 }).toBeGreaterThanOrEqual(2)

    // 启动本地纯 ffmpeg RTMP 测试流服务器
    const demo = await callApi(page, 'POST', '/api/video/rtmp-demo', { action: 'start' })
    expect(demo.body.code).toBe(200)
    const rtmpUrl: string = demo.body.data.rtmpUrl
    expect(rtmpUrl.startsWith('rtmp://')).toBe(true)

    try {
      // 选择 RTMP 协议，输入真实 rtmp:// 地址并点击加载
      await front.locator('.protocol-select').click()
      await page.locator('.el-select-dropdown__item:visible', { hasText: 'RTMP' }).first().click()
      await front.locator('.url-input input').fill(rtmpUrl)
      await front.getByRole('button', { name: '加载', exact: true }).click()

      // RTMP 源起播 + ffmpeg 转 HLS + hls.js 解码完整链路最长约 20 秒
      await expect.poll(
        () => frontVideo.evaluate((v: HTMLVideoElement) => (v.readyState >= 2 && !v.paused ? v.currentTime : 0)),
        { timeout: 35000, intervals: [500, 1000] },
      ).toBeGreaterThan(0)
      console.log('真实 RTMP 流转 HLS 浏览器播放成功，currentTime > 0')
    } finally {
      await callApi(page, 'POST', '/api/video/rtmp-demo', { action: 'stop' })
    }

    // 无源流地址验证：必须给出失败提示，绝不伪造播放成功
    await front.locator('.url-input input').fill('rtmp://127.0.0.1:59993/no-source-live')
    await front.getByRole('button', { name: '加载', exact: true }).click()
    await expect(front.locator('.status-detail').first()).toBeVisible({ timeout: 25000 })
    const errDetail = await front.locator('.status-detail').innerText()
    expect(errDetail.length).toBeGreaterThan(3)
  })

  test('R17–R21 IMU/毫米波/超声波曲线与环境仪表盘渲染与阈值调节', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/perception')
    await page.waitForTimeout(2500)

    for (const id of ['chart-imu', 'chart-radar', 'chart-ultrasonic', 'gauge-temp', 'gauge-hum', 'gauge-pres']) {
      const el = page.getByTestId(id).first()
      await expect(el).toBeVisible()
      const canvasInfo = await el.evaluate((root) => {
        const c = root.querySelector('canvas')
        return c ? { w: c.width, h: c.height, len: c.toDataURL().length } : null
      })
      expect(canvasInfo, `图表 ${id} 内应有 ECharts canvas 绘制`).not.toBeNull()
      expect(canvasInfo!.w).toBeGreaterThan(50)
      expect(canvasInfo!.len).toBeGreaterThan(1500)
    }

    const tempControl = page.getByTestId('threshold-temp-control')
    const labelBefore = await tempControl.locator('.threshold-label').innerText()
    const knob = tempControl.locator('[role="slider"]').first()
    await knob.focus()
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(500)
    const labelAfter = await tempControl.locator('.threshold-label').innerText()
    expect(labelAfter).not.toBe(labelBefore)
  })
})

function formatLocal(d: Date): string {
  const p = (n: number) => (n < 10 ? `0${n}` : `${n}`)
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
