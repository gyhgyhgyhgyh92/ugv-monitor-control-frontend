// 合成成片：渲染开场/结尾卡、四章转场卡与微软雅黑透明 PNG 字幕
// 按录制时每一步真实时间戳用 adelay+amix 混合旁白（音画严格对齐），再 concat 拼接、混低音量 BGM 人声闪避
// 所有中间产物均在 test-results/video-build/ 下以纯英文相对路径调用 ffmpeg，避免中文/盘符冒号滤镜转义问题
// 用法: node scripts/demo-video/build.mjs
// 合成框架与 BGM/人声闪避参数迁移自：https://github.com/wetlink/demo-video-skill (templates/build.mjs)
// Commit: 0f5c16b7e2d99d2c615acea1ac64a689bf9f3dc5
// License: MIT (见 licenses/demo-video-skill-LICENSE.txt) — 改为逐句时间戳混音、分段烧字幕与结尾无损 copy 封装
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { chapters } from './narration.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(ROOT, 'test-results', 'video-build')
const SUBS_DIR = path.join(BUILD_DIR, 'subs')
const SEG_DIR = path.join(BUILD_DIR, 'segs')
for (const d of [SUBS_DIR, SEG_DIR]) fs.mkdirSync(d, { recursive: true })

const BUMPER_DUR = 1.4 // 每个实录章前置 1.4s 分章标题转场卡（配合 BGM，随后切入实拍）
const CARD_LEAD = 0.45
const FPS = 30

const durations = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'durations.json'), 'utf8'))
const marks = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'marks.json'), 'utf8'))
const ttsReport = JSON.parse(fs.readFileSync(path.join(BUILD_DIR, 'tts-report.json'), 'utf8'))

function runFfmpeg(args) {
  try {
    execFileSync('ffmpeg', args, { cwd: BUILD_DIR, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  } catch (e) {
    const stderr = e.stderr ? e.stderr.toString('utf8') : ''
    throw new Error('ffmpeg 失败: ' + stderr.slice(-2000))
  }
}
function probeDuration(file) {
  return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(BUILD_DIR, file)], { encoding: 'utf8' }).trim())
}

// 把一句旁白按中文标点拆成适合屏幕阅读的短字幕（默认每段 ≤28 字整分句，行尾逗号去掉；≤4 字短尾碎片并入前句防断词）
function splitCues(text, maxLen = 28) {
  const parts = (text.match(/[^，。；！？]+[，。；！？]?/g) || [text]).map((s) => s.replace(/[，；]$/g, '').trim()).filter(Boolean)
  const lines = []
  let cur = ''
  for (const p of parts) {
    if (!cur) {
      cur = p
    } else if ((cur.length + p.length) <= maxLen) {
      cur += p
    } else {
      lines.push(cur)
      cur = p
    }
    while (cur.length > maxLen + 4) {
      lines.push(cur.slice(0, maxLen))
      cur = cur.slice(maxLen)
    }
  }
  if (cur) lines.push(cur)
  // 短尾碎片（如「示」「器读数」）并入前一句，避免单独一闪而过
  for (let i = lines.length - 1; i > 0; i--) {
    if (lines[i].length <= 4 && lines[i - 1].length + lines[i].length <= maxLen + 4) {
      lines[i - 1] += lines[i]
      lines.splice(i, 1)
    }
  }
  return lines.length ? lines : [text]
}

// 先计算每章结构与字幕时间事件（全局时间线），同时渲染卡片
const plan = []
let totalDur = 0
for (const ch of chapters) {
  if (ch.type === 'card') {
    const ad = durations[ch.id][0]
    const dur = +(CARD_LEAD + ad + 1.2).toFixed(2)
    const cues = splitCues(ch.steps[0].say)
    const s0 = CARD_LEAD, e0 = CARD_LEAD + ad + 0.2
    const totalChars = cues.reduce((s, c) => s + c.length, 0)
    let acc = s0
    const subEvents = cues.map((t, idx) => {
      const st = acc
      acc = idx === cues.length - 1 ? e0 : +(acc + ((e0 - s0) * t.length) / totalChars).toFixed(3)
      return { text: t, start: +st.toFixed(3), end: +acc.toFixed(3) }
    })
    plan.push({ ch, kind: 'card', dur, cardPng: `card-${ch.id}.png`, audios: [{ mp3: ttsReport.items[ch.id][0].mp3, delaySec: s0 }], subEvents })
    totalDur += dur
  } else {
    const m = marks[ch.id]
    if (!m || m.error || !m.steps || m.steps.length !== ch.steps.length || !m.rawFile) {
      throw new Error(`章节 ${ch.id} 缺少完整录制素材或录制失败标记，请重录该章`)
    }
    // Playwright 帧 PTS = 帧墙钟时间 - _creationTimeMs，而 _creationTimeMs 已写入 creation_time 标签（毫秒级精确对齐）
    const ctMs = m.videoCreationEpochMs
    if (!Number.isFinite(ctMs) || !Number.isFinite(m.readyEpochMs)) throw new Error(`章节 ${ch.id} 缺少视频零点标签，请用新版 record.mjs 录制`)
    const trimStartRaw = Math.max(0, +(((m.readyEpochMs - ctMs) / 1000).toFixed(3)))
    const lastEnd = m.steps[m.steps.length - 1].tEndRelReady
    const recordCutDur = +(lastEnd + 0.9).toFixed(2)
    const dur = +(BUMPER_DUR + recordCutDur).toFixed(2)

    const audios = m.steps.map((s, i) => ({
      mp3: ttsReport.items[ch.id][i].mp3,
      delaySec: +(BUMPER_DUR + 0.2 + s.tStartRelReady).toFixed(3),
    }))
    const subEvents = []
    m.steps.forEach((s, i) => {
      const s0 = BUMPER_DUR + 0.2 + s.tStartRelReady
      const nextS0 = i + 1 < m.steps.length ? BUMPER_DUR + 0.2 + m.steps[i + 1].tStartRelReady : dur
      const e0 = Math.max(s0 + 0.8, Math.min(nextS0 - 0.06, s0 + s.audioDur + 0.25, dur - 0.15))
      const cues = splitCues(s.say)
      const totalChars = cues.reduce((sum, c) => sum + c.length, 0)
      let acc = s0
      cues.forEach((t, idx) => {
        const st = acc
        acc = idx === cues.length - 1 ? e0 : +(acc + ((e0 - s0) * t.length) / totalChars).toFixed(3)
        subEvents.push({ text: t, start: +st.toFixed(3), end: +acc.toFixed(3) })
      })
    })
    plan.push({ ch, kind: 'record', dur, tagPng: `tag-${ch.id}.png`, trimStartRaw: Math.max(0, trimStartRaw), recordCutDur, rawFile: m.rawFile, audios, subEvents })
    totalDur += dur
  }
}
totalDur = +totalDur.toFixed(2)
console.log(`计划成片总时长: ${totalDur.toFixed(2)}s（${(totalDur / 60).toFixed(2)} 分钟），硬区间要求 180~300s`)
plan.forEach((p) => console.log(`  ${p.ch.id}: ${p.dur}s`))
if (totalDur < 180 || totalDur > 300) {
  throw new Error(`成片计划时长 ${totalDur}s 不在 180~300s 要求区间内，请调整旁白或转场时长后再合成`)
}

// 渲染开场卡、结尾卡、4 张分章转场卡
let subFileByText = {}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
{
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  for (const p of plan) {
    if (p.kind === 'card') {
      const [l1, l2] = p.ch.title.split('\n')
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        body{margin:0;width:1920px;height:1080px;display:grid;place-items:center;background:#0F172A;font-family:"Microsoft YaHei","微软雅黑",sans-serif;overflow:hidden;position:relative}
        .b{position:absolute;border-radius:50%;filter:blur(110px);opacity:.45}
        .b1{width:900px;height:900px;left:-220px;top:-320px;background:radial-gradient(circle,rgba(13,148,136,.65),transparent 65%)}
        .b2{width:820px;height:820px;right:-180px;bottom:-260px;background:radial-gradient(circle,rgba(37,99,235,.5),transparent 65%)}
        .wrap{text-align:center;position:relative;padding:0 100px}
        .logo{font-weight:700;font-size:28px;letter-spacing:.35em;color:#5EEAD4;margin-bottom:40px}
        h1{margin:0;font-size:92px;line-height:1.26;font-weight:800;letter-spacing:.02em;color:#F8FAFC}
        p{margin:40px auto 0;font-size:28px;color:#94A3B8;letter-spacing:.06em;line-height:1.6;max-width:1500px}
        .line{width:120px;height:6px;border-radius:3px;background:#14B8A6;margin:0 auto 40px}
      </style></head><body><i class="b b1"></i><i class="b b2"></i>
        <div class="wrap"><div class="logo">UGV · 前端课程设计</div><div class="line"></div><h1>${l1}${l2 ? '<br>' + l2 : ''}</h1><p>${p.ch.subtitle}</p></div>
      </body></html>`)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.join(BUILD_DIR, p.cardPng) })
    } else {
      const [num, ...rest] = p.ch.chapterTag.split(' ')
      const title = rest.join(' ')
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        body{margin:0;width:1920px;height:1080px;display:grid;place-items:center;background:#0F172A;font-family:"Microsoft YaHei","微软雅黑",sans-serif;overflow:hidden;position:relative}
        .glow{position:absolute;width:1200px;height:1200px;border-radius:50%;left:360px;top:-540px;background:radial-gradient(circle,rgba(13,148,136,.32),transparent 62%)}
        .wrap{position:relative;text-align:center}
        .num{font-size:120px;font-weight:800;color:#2DD4BF;letter-spacing:.08em;line-height:1}
        .bar{width:90px;height:5px;background:#2DD4BF;border-radius:3px;margin:34px auto}
        .title{font-size:66px;font-weight:700;color:#F8FAFC;letter-spacing:.04em}
        .sub{margin-top:28px;font-size:26px;color:#94A3B8;letter-spacing:.12em}
      </style></head><body><div class="glow"></div><div class="wrap"><div class="num">${num}</div><div class="bar"></div><div class="title">${title}</div><div class="sub">零 Mock 真实环境 · 物理仿真闭环演示</div></div></body></html>`)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.join(BUILD_DIR, p.tagPng) })
    }
  }

  // 渲染字幕透明 PNG（按文本去重）
  const unique = new Map()
  for (const p of plan) for (const e of p.subEvents) {
    if (!unique.has(e.text)) {
      const key = 'u-' + crypto.createHash('md5').update(e.text).digest('hex').slice(0, 10) + '.png'
      unique.set(e.text, key)
    }
  }
  const subPage = await browser.newPage({ viewport: { width: 1920, height: 118 } })
  for (const [text, file] of unique) {
    await subPage.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;width:1920px;height:118px;display:grid;place-items:center;background:transparent;overflow:hidden;font-family:"Microsoft YaHei","微软雅黑",sans-serif}
      .cap{font-weight:600;font-size:36px;color:#F8FAFC;letter-spacing:.03em;background:rgba(15,23,42,.82);border:1.5px solid rgba(45,212,191,.45);
        padding:14px 36px;border-radius:999px;text-shadow:0 2px 6px rgba(0,0,0,.6)}
    </style></head><body><div class="cap">${text}</div></body></html>`)
    await subPage.evaluate(() => document.fonts.ready)
    await subPage.screenshot({ path: path.join(SUBS_DIR, file), omitBackground: true })
  }
  await browser.close()
  subFileByText = Object.fromEntries(unique)
  console.log(`卡片渲染完成，字幕透明 PNG 共 ${unique.size} 张`)
}

// 逐段编码：先一次生成画面母版与精确混音旁白；字幕按每批最多 4 张有限时长流分批 overlay，避免几十路 -loop 1 图导致 ffmpeg 帧队列堆积 OOM
const BATCH = 4
const segFiles = []
for (const p of plan) {
  const outSeg = `segs/seg-${p.ch.id}.mp4`
  const baseRel = `segs/base-${p.ch.id}.mp4`
  const inputs = []
  const filters = []

  if (p.kind === 'card') {
    inputs.push('-framerate', String(FPS), '-loop', '1', '-t', String(p.dur), '-i', p.cardPng)
    filters.push(`[0:v]fps=${FPS},scale=1920:1080,setsar=1,trim=duration=${p.dur},setpts=PTS-STARTPTS[cv0]`)
  } else {
    inputs.push('-framerate', String(FPS), '-loop', '1', '-t', String(BUMPER_DUR), '-i', p.tagPng)
    inputs.push('-i', p.rawFile)
    filters.push(`[0:v]fps=${FPS},scale=1920:1080,setsar=1,trim=duration=${BUMPER_DUR},setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.3,fade=t=out:st=${(BUMPER_DUR - 0.3).toFixed(2)}:d=0.3[bv]`)
    filters.push(`[1:v]trim=start=${p.trimStartRaw.toFixed(3)}:duration=${(p.recordCutDur + 1.0).toFixed(3)},setpts=PTS-STARTPTS,fps=${FPS},scale=1920:1080,setsar=1,tpad=stop_mode=clone:stop_duration=5,trim=duration=${p.recordCutDur},fade=t=in:st=0:d=0.3,fade=t=out:st=${(p.recordCutDur - 0.4).toFixed(2)}:d=0.4[rv]`)
    filters.push(`[bv][rv]concat=n=2:v=1:a=0[cv0]`)
  }
  filters.push(`[cv0]format=yuv420p[vbase]`)

  // 旁白音轨：每条 MP3 resample -> stereo -> adelay(毫秒) -> amix 求和 -> apad/atrim 精确到章时长
  let nInputs = p.kind === 'card' ? 1 : 2
  const audioLabels = []
  p.audios.forEach((a) => {
    inputs.push('-i', a.mp3)
    const inIdx = nInputs++
    const ms = Math.round(a.delaySec * 1000)
    const lbl = `au${inIdx}`
    filters.push(`[${inIdx}:a]aresample=48000,pan=stereo|c0=c0|c1=c0,adelay=${ms}:all=1[${lbl}]`)
    audioLabels.push(`[${lbl}]`)
  })
  if (audioLabels.length === 1) {
    filters.push(`${audioLabels[0]}apad,atrim=duration=${p.dur},asetpts=PTS-STARTPTS[aout]`)
  } else {
    filters.push(`${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0,apad,atrim=duration=${p.dur},asetpts=PTS-STARTPTS[aout]`)
  }

  runFfmpeg([
    '-y', '-v', 'error',
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[vbase]', '-map', '[aout]',
    '-t', String(p.dur),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    baseRel,
  ])

  if (!p.subEvents.length) {
    fs.renameSync(path.join(BUILD_DIR, baseRel), path.join(BUILD_DIR, outSeg))
  } else {
    const batches = []
    for (let i = 0; i < p.subEvents.length; i += BATCH) batches.push(p.subEvents.slice(i, i + BATCH))
    let curRel = baseRel
    batches.forEach((batch, bi) => {
      const outRel = bi === batches.length - 1 ? outSeg : `segs/work-${p.ch.id}-${bi}.mp4`
      const subIn = ['-i', curRel]
      const subFilters = []
      let prev = '0:v'
      batch.forEach((e, j) => {
        subIn.push('-loop', '1', '-framerate', String(FPS), '-t', String(p.dur), '-i', `subs/${subFileByText[e.text]}`)
        const lbl = `b${bi}_${j}`
        subFilters.push(`[${prev}][${j + 1}:v]overlay=(W-w)/2:H-h-38:enable='between(t,${e.start.toFixed(3)},${e.end.toFixed(3)})':eof_action=pass[${lbl}]`)
        prev = lbl
      })
      subFilters.push(`[${prev}]format=yuv420p[vout]`)
      runFfmpeg([
        '-y', '-v', 'error',
        ...subIn,
        '-filter_complex', subFilters.join(';'),
        '-map', '[vout]', '-map', '0:a?',
        '-t', String(p.dur),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', bi === batches.length - 1 ? '19' : '17', '-pix_fmt', 'yuv420p', '-r', String(FPS),
        '-c:a', 'copy',
        outRel,
      ])
      // 清理上一批中间产物（母版或上一 work 文件）
      fs.rmSync(path.join(BUILD_DIR, curRel), { force: true })
      curRel = outRel
    })
  }
  const segProbe = probeDuration(outSeg)
  console.log(`分段完成 ${outSeg}  计划 ${p.dur}s / 实测 ${segProbe.toFixed(2)}s`)
  segFiles.push(outSeg)
}

// 无损拼接所有分段
fs.writeFileSync(path.join(SEG_DIR, 'concat.txt'), segFiles.map((s) => `file '${path.basename(s)}'`).join('\n'))
runFfmpeg(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'segs/concat.txt', '-c', 'copy', 'full.mp4'])
const fullDur = probeDuration('full.mp4')
console.log(`full.mp4 拼接完成，实测时长 ${fullDur.toFixed(2)}s`)

// BGM 纯 ffmpeg lavfi 合成（正弦和弦垫 + 柔和低频脉冲 + 气声 + 琶音，无外部版权风险）
const T = Math.ceil(fullDur + 2)
runFfmpeg([
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', `sine=f=110:d=${T}`,
  '-f', 'lavfi', '-i', `sine=f=164.81:d=${T}`,
  '-f', 'lavfi', '-i', `sine=f=220:d=${T}`,
  '-f', 'lavfi', '-i', `aevalsrc='0.85*exp(-16*mod(t,0.5))*sin(2*PI*(48+120*exp(-30*mod(t,0.5)))*mod(t,0.5))':s=48000:d=${T}`,
  '-f', 'lavfi', '-i', `aevalsrc='0.09*exp(-90*mod(t+0.25,0.5))*(random(0)*2-1)':s=48000:d=${T}`,
  '-f', 'lavfi', '-i', `aevalsrc='0.15*pow(0.5+0.5*sin(2*PI*4*t-PI/2),14)*sin(2*PI*880*t)':s=48000:d=${T}`,
  '-filter_complex',
  '[0]volume=0.5[d1];[1]volume=0.26[d2];[2]volume=0.3[d3];' +
  '[d1][d2][d3]amix=inputs=3:normalize=0,tremolo=f=0.12:d=0.4,lowpass=f=900[pad];' +
  '[3]lowpass=f=160,volume=0.7[kick];' +
  '[4]highpass=f=6000,volume=0.5[hat];' +
  '[5]aecho=0.6:0.45:250:0.35,highpass=f=500,volume=0.4[plk];' +
  '[pad][kick][hat][plk]amix=inputs=4:normalize=0,volume=0.4,' +
  `afade=t=in:d=2,afade=t=out:st=${Math.max(0, T - 4)}:d=${T >= 6 ? 4 : 1}[bgm]`,
  '-map', '[bgm]', 'bgm.wav',
])

// 终混：视频直接 copy（字幕已在分段内烧录），音频人声侧链压缩压低 BGM，不重编码画面
runFfmpeg([
  '-y', '-v', 'error',
  '-i', 'full.mp4', '-i', 'bgm.wav',
  '-filter_complex',
  '[1:a]volume=1.6[bgm];[bgm][0:a]sidechaincompress=threshold=0.02:ratio=8:attack=40:release=500:makeup=1[duck];' +
  '[0:a][duck]amix=inputs=2:duration=first:normalize=0:weights=\'1 0.85\',alimiter=limit=0.95[mix]',
  '-map', '0:v', '-map', '[mix]',
  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
  '-t', fullDur.toFixed(3), '-movflags', '+faststart',
  'final.mp4',
])

const deliverable = path.join(ROOT, 'deliverables', '无人车系统运行演示.mp4')
fs.copyFileSync(path.join(BUILD_DIR, 'final.mp4'), deliverable)

const finalDur = probeDuration('final.mp4')
const report = {
  file: deliverable,
  durationSec: +finalDur.toFixed(3),
  durationRangeOk: finalDur >= 180 && finalDur <= 300,
  segments: plan.map((p) => ({ id: p.ch.id, type: p.ch.type, durationSec: p.dur })),
  ttsFallbackCount: ttsReport.fallbackCount,
  subtitlePngCount: Object.keys(subFileByText).length,
  verifiedActionStats: Object.fromEntries(Object.entries(marks).map(([id, m]) => [id, m.stats])),
}
fs.writeFileSync(path.join(BUILD_DIR, 'video-build-report.json'), JSON.stringify(report, null, 2))
console.log('成片已输出:', deliverable, `时长 ${finalDur.toFixed(2)}s，区间内=${report.durationRangeOk}`)
