// 分章实录：Playwright 驱动真实 Chrome（channel: chrome）连接 VM 零 Mock 系统
// 每章独立 context 独立 webm；mark('ready') 裁切锚点；记录每一步真实墙钟时间戳供音画精确对齐
// 用法:
//   node scripts/demo-video/record.mjs --dry-run            # 不录像空跑四章，验证全部选择器与真实结果
//   node scripts/demo-video/record.mjs                      # 正式录制全部实录章
//   node scripts/demo-video/record.mjs --only=c3_control    # 只重录指定章节（其余章节已有素材保留）
// 框架迁移自：https://github.com/wetlink/demo-video-skill (templates/record.mjs)
// Commit: 0f5c16b7e2d99d2c615acea1ac64a689bf9f3dc5
// License: MIT (见 licenses/demo-video-skill-LICENSE.txt) — 适配零 Mock RBAC 登录、逐句时间轴驱动与失败快速终止
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chapters } from './narration.mjs'
import { actions, prepares } from './actions.mjs'
import { ROOT, BASE, sleep, installCursor, attachCursorLifecycle, resetCursor, moveTo, apiGet, apiPost, loginToken } from './helpers.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
void __dirname
const BUILD_DIR = path.join(ROOT, 'test-results', 'video-build')
const RAW_DIR = path.join(BUILD_DIR, 'raw')
fs.mkdirSync(RAW_DIR, { recursive: true })

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const onlyArg = args.find((a) => a.startsWith('--only='))
const onlySet = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean)) : null

const durationsPath = path.join(BUILD_DIR, 'durations.json')
if (!fs.existsSync(durationsPath)) throw new Error('缺少 durations.json，请先运行 node scripts/demo-video/tts.mjs')
const durations = JSON.parse(fs.readFileSync(durationsPath, 'utf8'))

const recordChapters = chapters.filter((c) => c.type === 'record')
const startUrls = {
  c1_auth: `${BASE}/login`,
  c2_monitor: `${BASE}/monitor`,
  c3_control: `${BASE}/control`,
  c4_alarm: `${BASE}/alarms`,
}

// 结构自检：动作数量必须与旁白步数严格一致
for (const ch of recordChapters) {
  if (!Array.isArray(actions[ch.id]) || actions[ch.id].length !== ch.steps.length) {
    throw new Error(`章节 ${ch.id} 动作数 (${actions[ch.id]?.length}) 与旁白步数 (${ch.steps.length}) 不一致`)
  }
  if (!Array.isArray(durations[ch.id]) || durations[ch.id].length !== ch.steps.length) {
    throw new Error(`章节 ${ch.id} 旁白时长数与步数不一致，请重跑 tts.mjs`)
  }
}

function probeDuration(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return parseFloat(out.trim())
}

function probeCreationEpochMs(file) {
  const iso = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=creation_time', '-of', 'default=noprint_wrappers=1:nokey=1', file], { encoding: 'utf8' }).trim()
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) throw new Error('webm 缺少有效 creation_time 标签: ' + iso)
  return ms
}

// Playwright 录屏只查找 registry 下的 ffmpeg-<rev>/ffmpeg-win64.exe；
// 指向工作区目录并复用本机 ffmpeg（零联网下载、不写用户系统目录），须在动态导入 playwright 前设置环境变量
const browsersJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8'))
const ffRev = browsersJson.browsers.find((b) => b.name === 'ffmpeg').revision
const pwBrowsersDir = path.join(ROOT, 'test-results', 'tools', 'pw-browsers')
const ffTargetDir = path.join(pwBrowsersDir, `ffmpeg-${ffRev}`)
fs.mkdirSync(ffTargetDir, { recursive: true })
const ffDst = path.join(ffTargetDir, 'ffmpeg-win64.exe')
if (!fs.existsSync(ffDst)) {
  let ffSrc = process.env.FFMPEG_BIN || 'D:/ffmpeg_/bin/ffmpeg.exe'
  if (!fs.existsSync(ffSrc)) ffSrc = execFileSync('where', ['ffmpeg.exe'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]
  fs.copyFileSync(ffSrc, ffDst)
}
process.env.PLAYWRIGHT_BROWSERS_PATH = pwBrowsersDir
const { chromium } = await import('@playwright/test')

async function createAdminStorage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('demo-fill-admin').waitFor({ state: 'visible', timeout: 15000 })
  await page.getByTestId('demo-fill-admin').click()
  await sleep(300)
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/monitor', { timeout: 20000 })
  await sleep(1500)
  const storage = await ctx.storageState()
  await ctx.close()
  return storage
}

async function safetyCleanup(adminToken) {
  try {
    const st = (await apiGet('/api/control/state', adminToken)).body?.data
    if (st?.estopActive) await apiPost('/api/control/estop/release', {}, adminToken)
    await apiPost('/api/follow/stop', {}, adminToken)
    const task = (await apiGet('/api/tasks/status', adminToken)).body?.data
    if (task?.status === 'running') await apiPost('/api/tasks/control', { action: 'stop' }, adminToken)
  } catch (e) {
    console.error('[cleanup] 清理异常:', e?.message || e)
  }
}

async function main() {
  // 确认入口健康且零 Mock
  const info = (await apiGet('/api/server/info')).body?.data
  if (!info?.zeroMockBackend || !info?.bridgeConnected) {
    throw new Error('VM 正式后端未就绪或非零 Mock: ' + JSON.stringify(info))
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const adminToken = await loginToken('admin', 'admin123')
  const adminStorage = await createAdminStorage(browser)
  console.log('预登录管理员存储态已就绪，后端 bridgeConnected=true，zeroMockBackend=true')

  const marksPath = path.join(BUILD_DIR, 'marks.json')
  const allMarks = fs.existsSync(marksPath) ? JSON.parse(fs.readFileSync(marksPath, 'utf8')) : {}
  const selected = recordChapters.filter((c) => (!onlySet || onlySet.has(c.id)) && (dryRun || true))

  let failed = null
  try {
    for (const ch of selected) {
      console.log(`\n===== ${dryRun ? '[DRY-RUN] ' : ''}开始章节 ${ch.id}：${ch.chapterTag} =====`)
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        acceptDownloads: true,
        storageState: ch.id === 'c1_auth' ? undefined : adminStorage,
        ...(dryRun ? {} : { recordVideo: { dir: RAW_DIR, size: { width: 1920, height: 1080 } } }),
      })
      const page = await context.newPage()
      const t0 = Date.now()
      attachCursorLifecycle(page)
      const chMarks = { steps: [], stats: {}, pageErrors: [] }
      page.on('pageerror', (e) => chMarks.pageErrors.push(String(e?.message || e).slice(0, 200)))
      const ctx = {
        adminToken,
        dryRun,
        state: {},
        mark: (key) => { chMarks[key] = +((Date.now() - t0) / 1000).toFixed(3) },
      }

      // 后台防阻塞守护：自动关闭非预期的「登录状态已过期」等模态弹窗（保留急停「确认解锁」确认框由脚本显式点击）
      let guardBusy = false
      const modalGuard = setInterval(async () => {
        if (guardBusy) return
        guardBusy = true
        try {
          const boxes = page.locator('.el-message-box:visible, .el-overlay-message-box:visible')
          const n = await boxes.count().catch(() => 0)
          for (let j = 0; j < n; j++) {
            const box = boxes.nth(j)
            const txt = await box.innerText().catch(() => '')
            if (txt.includes('确认解锁')) continue
            const cancelBtn = box.locator('.el-message-box__btns button, .el-message-box__headerbtn').filter({ hasText: /^取消$/ }).first()
            const headerX = box.locator('.el-message-box__headerbtn').first()
            const target = (await cancelBtn.count())
              ? cancelBtn
              : (await headerX.count()) ? headerX : box.locator('.el-message-box__btns button').first()
            if (await target.isVisible().catch(() => false)) await target.click().catch(() => {})
          }
        } catch { /* ignore transient navigation */ } finally {
          guardBusy = false
        }
      }, 700)

      let chapterErr = null
      try {
        await page.goto(startUrls[ch.id], { waitUntil: 'domcontentloaded', timeout: 30000 })
        await sleep(1600)
        await installCursor(page)
        resetCursor(page, 960, 540)

        if (prepares[ch.id]) await prepares[ch.id](page, ctx)
        await installCursor(page)
        await moveTo(page, 960, 480, 350)

        const readyWallMs = Date.now()
        chMarks.readyEpochMs = readyWallMs
        chMarks.readyWallFromT0 = +((readyWallMs - t0) / 1000).toFixed(3)
        chMarks.ready = chMarks.readyWallFromT0

        for (let i = 0; i < ch.steps.length; i++) {
          const stepStartMs = Date.now()
          const tStartRelReady = +((stepStartMs - readyWallMs) / 1000).toFixed(3)
          const dur = durations[ch.id][i]
          try {
            await actions[ch.id][i](page, ctx)
          } catch (e) {
            throw new Error(`步骤 #${i} 执行失败（旁白：${ch.steps[i].say}） -> ${e?.message || e}`)
          }
          const minHoldMs = dryRun ? Math.min(dur + 0.3, 1.6) * 1000 : (dur + 0.25) * 1000
          const remainMs = minHoldMs - (Date.now() - stepStartMs)
          if (remainMs > 0) await sleep(remainMs)
          const tEndRelReady = +((Date.now() - readyWallMs) / 1000).toFixed(3)
          chMarks.steps.push({
            index: i,
            say: ch.steps[i].say,
            audioDur: dur,
            tStartRelReady,
            tEndRelReady,
          })
          console.log(`  [${ch.id} #${i}] 画面 ${(tEndRelReady - tStartRelReady).toFixed(2)}s / 旁白 ${dur.toFixed(2)}s`)
        }
        await sleep(dryRun ? 500 : 1500)
      } catch (e) {
        chapterErr = e
        chMarks.error = String(e?.message || e)
        console.error(`[${ch.id}] 章节录制出错:`, chMarks.error)
      } finally {
        clearInterval(modalGuard)
      }

      const wallEndMs = Date.now()
      chMarks.wallSpanSec = +((wallEndMs - t0) / 1000).toFixed(3)
      chMarks.stats = ctx.state
      chMarks.lastStepEndRelReady = chMarks.steps.length ? chMarks.steps[chMarks.steps.length - 1].tEndRelReady : 0
      const video = page.video()
      await context.close().catch(() => {})
      if (!dryRun) {
        const src = await video.path()
        const dst = path.join(RAW_DIR, `${ch.id}.webm`)
        fs.copyFileSync(src, dst)
        chMarks.rawFile = `raw/${ch.id}.webm`
        chMarks.rawDurationSec = +probeDuration(dst).toFixed(3)
        chMarks.videoCreationEpochMs = probeCreationEpochMs(dst)
      }

      allMarks[ch.id] = chMarks
      fs.writeFileSync(marksPath, JSON.stringify(allMarks, null, 2))
      if (chapterErr) { failed = chapterErr; break }
      console.log(`===== 章节 ${ch.id} 完成（页面 JS 异常 ${chMarks.pageErrors.length} 个） =====`)
    }
  } finally {
    await safetyCleanup(adminToken)
    await browser.close().catch(() => {})
  }

  if (failed) {
    console.error('录制失败已终止（已自动释放急停与跟随安全态），请修复后通过 --only 重录对应章节')
    throw failed
  }

  // 干跑成功后做一次汇总自检断言输出
  const stats = Object.fromEntries(selected.map((c) => [c.id, allMarks[c.id]?.stats || {}]))
  console.log('\n四章关键实测指标汇总:', JSON.stringify(stats, null, 2))
  console.log(dryRun ? 'DRY-RUN 全部四章空跑通过！' : '全部选定章节录制完成。')
}

main().catch((e) => {
  console.error('record fatal:', e?.stack || e)
  process.exit(1)
})
