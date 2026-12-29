import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

test.describe('Vite 开发模式运行与代理验证（T02）', () => {
  test('Vite dev server 页面加载、API 代理、HLS 视频流代理与 WebSocket 实时数据', async ({ page }) => {
    await loginAs(page, 'admin')
    await expect(page.getByTestId('card-gps')).toBeVisible()
    await expect(page.getByTestId('card-network')).toContainText('在线')

    // 告警接口经 Vite /api 代理可访问
    const resp = await page.request.get('/api/ops/monitor/alarms', {
      headers: { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token'))}` },
    })
    expect(resp.status()).toBe(200)

    // BUG-014：/history-photos 经 Vite 代理到后端返回图片而非 SPA HTML
    const photoResp = await page.request.get('/history-photos/probe_dev.jpg')
    expect(photoResp.status()).toBe(200)
    expect(photoResp.headers()['content-type'] || '').toContain('image/jpeg')
    const buf = Buffer.from(await photoResp.body())
    expect(buf[0]).toBe(0xff)
    expect(buf[1]).toBe(0xd8)

    // 多路 HLS 视频经 Vite /hls 代理播放
    await page.goto('/perception')
    const video = page.getByTestId('cam-front').locator('video[data-role="camera-video"]')
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20000 }).toBeGreaterThanOrEqual(2)
    const t1 = await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await page.waitForTimeout(1500)
    const t2 = await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    expect(t2).toBeGreaterThan(t1)
  })
})
