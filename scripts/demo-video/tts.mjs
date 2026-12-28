// 逐句 Edge-TTS 配音合成 + ffprobe 精确时长测量（带文本哈希缓存与失败降级）
// 执行顺序：node scripts/demo-video/tts.mjs && node scripts/demo-video/record.mjs && node scripts/demo-video/build.mjs
// 结构参考：https://github.com/wetlink/demo-video-skill (templates/tts.mjs)
// Commit: 0f5c16b7e2d99d2c615acea1ac64a689bf9f3dc5
// License: MIT (见 licenses/demo-video-skill-LICENSE.txt) — 改为逐句合成与哈希缓存以支持逐步骤音画同步
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chapters, VOICE, RATE, ATEMPO } from './narration.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const BUILD_DIR = path.join(ROOT, 'test-results', 'video-build')
const TTS_DIR = path.join(BUILD_DIR, 'tts')
const TMP_DIR = path.join(BUILD_DIR, 'tmp')
for (const d of [BUILD_DIR, TTS_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true })

const pyDeps = path.join(ROOT, 'test-results', 'tools', 'pydeps')
const env = { ...process.env, PYTHONPATH: pyDeps, TMP: TMP_DIR, TEMP: TMP_DIR, TMPDIR: TMP_DIR }
const manifestPath = path.join(BUILD_DIR, 'tts-cache.json')
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {}
const durations = {}
const meta = { voice: VOICE, rate: RATE, fallbackCount: 0, items: {} }

function probeDuration(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  const d = parseFloat(out.trim())
  if (!Number.isFinite(d) || d <= 0) throw new Error('无效音频时长: ' + file)
  return +d.toFixed(3)
}

function synthOne(text, rawMp3, spMp3, cacheKey) {
  const rawHash = crypto.createHash('sha256').update(`${VOICE}|${RATE}|${text}`).digest('hex')
  const spHash = rawHash + '@' + ATEMPO
  const cached = manifest[cacheKey]
  let rawDur = cached?.rawDur
  let fallback = !!cached?.fallback
  let rawCached = false

  if (!process.argv.includes('--force') && cached?.rawHash === rawHash && fs.existsSync(rawMp3) && rawDur > 0) {
    rawCached = true
  } else {
    let lastErr = null
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        execFileSync('python', ['-m', 'edge_tts', '--voice', VOICE, `--rate=${RATE}`, '--text', text, '--write-media', rawMp3], {
          env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000,
        })
        rawDur = probeDuration(rawMp3)
        fallback = false
        lastErr = null
        break
      } catch (e) {
        lastErr = e
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
      }
    }
    if (lastErr) {
      // 降级：生成估算时长的静音占位音，字幕照常完整显示，并在报告中显式标记
      const estDur = Math.max(3, Number((text.length * 0.23).toFixed(2)))
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono:d=${estDur}`, '-c:a', 'libmp3lame', rawMp3], { env })
      rawDur = probeDuration(rawMp3)
      fallback = true
      console.warn(`[TTS 降级] ${cacheKey} 使用估算时长静音音频 (${rawDur}s): ${String(lastErr?.message || '').slice(0, 120)}`)
    }
  }

  if (!process.argv.includes('--force') && cached?.spHash === spHash && fs.existsSync(spMp3) && cached?.duration > 0) {
    return { duration: cached.duration, fallback, cached: rawCached }
  }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', rawMp3, '-af', `atempo=${ATEMPO}`, '-ar', '48000', '-ac', '1', spMp3], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const duration = probeDuration(spMp3)
  manifest[cacheKey] = { rawHash, spHash, rawDur, duration, fallback }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  return { duration, fallback, cached: rawCached }
}

for (const ch of chapters) {
  durations[ch.id] = []
  meta.items[ch.id] = []
  let sum = 0
  ch.steps.forEach((step, i) => {
    const key = `${ch.id}-${i}`
    const rawMp3 = path.join(TTS_DIR, `${key}.mp3`)
    const spMp3 = path.join(TTS_DIR, `${key}-sp.mp3`)
    const r = synthOne(step.say, rawMp3, spMp3, key)
    const relMp3 = `tts/${key}-sp.mp3`
    durations[ch.id].push(r.duration)
    meta.items[ch.id].push({ index: i, text: step.say, duration: r.duration, fallback: r.fallback, mp3: relMp3 })
    sum += r.duration
    console.log(`${key}  ${r.duration.toFixed(2)}s ${r.fallback ? '[静音降级]' : '[就绪]'}  ${step.say}`)
  })
  console.log(`== ${ch.id} 旁白合计 ${sum.toFixed(1)}s ==`)
}

meta.fallbackCount = Object.values(meta.items).flat().filter((x) => x.fallback).length
fs.writeFileSync(path.join(BUILD_DIR, 'durations.json'), JSON.stringify(durations, null, 2))
fs.writeFileSync(path.join(BUILD_DIR, 'tts-report.json'), JSON.stringify(meta, null, 2))
if (meta.fallbackCount > 0) {
  console.warn(`注意：共有 ${meta.fallbackCount} 句走了静音降级，详见 tts-report.json`)
}
console.log('TTS 全部完成，时长清单已写入', path.join(BUILD_DIR, 'durations.json'))
