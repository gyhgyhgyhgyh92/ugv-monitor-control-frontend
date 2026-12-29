import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

test.describe('历史回放同步、CSV/Excel/JSZip 导出与日志导出（A06–A11、T13）', () => {
  test('A06–A08 按时间回放轨迹并同步推进传感器数值与视频时间轴', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/history')
    await expect(page.getByTestId('history-count')).toBeVisible()
    await expect.poll(async () => Number(await page.getByTestId('history-count').innerText()), { timeout: 10000 }).toBeGreaterThan(200)

    // 回放面板播放按钮：文本为 播放 / 暂停
    const panel = page.getByTestId('trajectory-replay-panel')
    await expect(panel).toBeVisible()
    const timeBefore = await page.getByTestId('replay-current-time').innerText()
    await panel.getByRole('button', { name: '播放', exact: true }).first().click()
    await page.waitForTimeout(2800)
    const timeAfter = await page.getByTestId('replay-current-time').innerText()
    console.log('回放时间推进:', timeBefore, '->', timeAfter)
    expect(timeAfter).not.toBe(timeBefore)

    // 点击进度滑轨 85% 位置执行 seek，验证回放游标立即跳到后部且视频时间被同步设置
    const runway = panel.locator('.el-slider__runway').first()
    const box = await runway.boundingBox()
    await page.mouse.click(box!.x + box!.width * 0.85, box!.y + box!.height / 2)
    await page.waitForTimeout(800)
    const timeAfterSeek = await page.getByTestId('replay-current-time').innerText()
    expect(timeAfterSeek).not.toBe(timeAfter)

    // 传感器数值容器与视频元素存在且视频时间非负有限
    await expect(page.getByTestId('replay-sensors')).toBeVisible()
    const video = page.getByTestId('replay-video-box').locator('video').first()
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20000 }).toBeGreaterThanOrEqual(1)
    const videoTime = await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    expect(Number.isFinite(videoTime)).toBe(true)

    // 倍速切换至 4x
    await panel.locator('.el-select').first().click()
    await page.locator('.el-select-dropdown__item:visible', { hasText: '4x' }).first().click()
    await expect(panel.locator('.el-select').first()).toContainText('4x')
  })

  test('A09 传感器历史数据导出 CSV（含 BOM）与 Excel（可解析行数正确）', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/history')
    await expect(page.getByTestId('history-count')).toBeVisible()

    const outDir = path.resolve('test-results', 'downloads')
    fs.mkdirSync(outDir, { recursive: true })

    const [csvDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }),
      page.getByTestId('export-sensor-csv').click(),
    ])
    const csvPath = path.join(outDir, csvDl.suggestedFilename())
    await csvDl.saveAs(csvPath)
    expect(csvDl.suggestedFilename().endsWith('.csv')).toBe(true)
    const csvBuf = fs.readFileSync(csvPath)
    expect(csvBuf[0]).toBe(0xef)
    expect(csvBuf[1]).toBe(0xbb)
    expect(csvBuf[2]).toBe(0xbf)
    const csvText = csvBuf.toString('utf8')
    expect(csvText.length).toBeGreaterThan(500)
    console.log('CSV 导出大小与预览:', csvBuf.byteLength, csvText.slice(0, 80))

    const [xlsxDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }),
      page.getByTestId('export-sensor-excel').click(),
    ])
    const xlsxPath = path.join(outDir, xlsxDl.suggestedFilename())
    await xlsxDl.saveAs(xlsxPath)
    expect(xlsxDl.suggestedFilename().endsWith('.xlsx')).toBe(true)
    // 用 JSZip 解压 xlsx 并解析 worksheet XML 验证真实数据行数
    const xlsxZip = await JSZip.loadAsync(fs.readFileSync(xlsxPath))
    const sheetFile = xlsxZip.file('xl/worksheets/sheet1.xml')
    expect(sheetFile).not.toBeNull()
    const sheetXml = await sheetFile!.async('string')
    const rowMatches = sheetXml.match(/<row[\s>]/g) || []
    expect(rowMatches.length).toBeGreaterThan(50)
    console.log('Excel 解析 XML 行数:', rowMatches.length)

    // 轨迹数据双格式导出
    const [trackCsv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-track-csv').click()])
    expect(trackCsv.suggestedFilename().endsWith('.csv')).toBe(true)
    const [trackXlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-track-excel').click()])
    expect(trackXlsx.suggestedFilename().endsWith('.xlsx')).toBe(true)
  })

  test('A11、T13 JSZip 打包导出告警/轨迹/传感器三类 CSV 且 ZIP 可解压校验', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/history')
    await expect(page.getByTestId('history-count')).toBeVisible()

    const [zipDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.getByTestId('export-bundle-zip').click(),
    ])
    expect(zipDl.suggestedFilename().endsWith('.zip')).toBe(true)
    const zipPath = path.resolve('test-results', 'downloads', zipDl.suggestedFilename())
    await zipDl.saveAs(zipPath)

    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath))
    const csvNames = Object.keys(zip.files).filter((n) => n.endsWith('.csv'))
    console.log('ZIP 内包含 CSV 文件:', csvNames)
    expect(csvNames.length).toBe(3)
    for (const name of csvNames) {
      const content = await zip.file(name)!.async('string')
      expect(content.length).toBeGreaterThan(20)
    }
  })

  test('A10、A11 任务操作日志与告警记录均支持 CSV 与 Excel 导出', async ({ page }) => {
    await loginAs(page, 'admin')
    // 先执行一次手动控制产生日志
    await page.goto('/control')
    await expect(page.locator('.layout-header').first()).toContainText('在线')
    await page.getByTestId('brake-btn').click()
    await page.waitForTimeout(500)

    await page.goto('/alarms')
    await expect(page.getByTestId('export-alarm-csv')).toBeVisible()
    const [alarmCsv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-alarm-csv').click()])
    expect(alarmCsv.suggestedFilename().endsWith('.csv')).toBe(true)
    const [alarmXlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-alarm-excel').click()])
    expect(alarmXlsx.suggestedFilename().endsWith('.xlsx')).toBe(true)

    await page.getByRole('tab', { name: '操作与任务日志' }).click()
    const tk = await page.evaluate(() => localStorage.getItem('Admin-Token') || sessionStorage.getItem('Admin-Token') || '')
    const srvLogsResp = await page.request.get('/api/control/logs', { headers: { Authorization: `Bearer ${tk}` } })
    const srvLogs = (await srvLogsResp.json()).data || []
    expect(srvLogs.length).toBeGreaterThan(0)

    await page.getByRole('button', { name: '同步车端日志' }).click()
    await page.waitForTimeout(800)
    const summaryText = await page.locator('.log-summary-line').innerText()
    const shownMatch = summaryText.match(/共\s*(\d+)\s*条/)
    expect(shownMatch).toBeTruthy()
    expect(Number(shownMatch![1])).toBeGreaterThanOrEqual(srvLogs.length)

    const [logCsv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-tasklog-csv').click()])
    expect(logCsv.suggestedFilename().endsWith('.csv')).toBe(true)
    const csvLines = fs.readFileSync(await logCsv.path(), 'utf-8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim().length > 0)
    expect(csvLines.length).toBeGreaterThan(1)
    expect(csvLines[0]).toContain('指令类型')

    const [logXlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-tasklog-excel').click()])
    expect(logXlsx.suggestedFilename().endsWith('.xlsx')).toBe(true)
  })
})
