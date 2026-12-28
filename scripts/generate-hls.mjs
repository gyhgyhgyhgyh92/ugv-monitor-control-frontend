import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

/** 解析本机 ffmpeg 可执行文件路径。 */
export function resolveFfmpeg() {
  const candidates = [
    process.env.FFMPEG_BIN,
    'ffmpeg',
    'D:\\ffmpeg_\\bin\\ffmpeg.exe',
    'D:/ffmpeg_/bin/ffmpeg.exe',
  ].filter(Boolean)
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['-version'], { stdio: 'pipe', encoding: 'utf8', shell: false })
    if (!probe.error && probe.status === 0) return bin
  }
  throw new Error('未找到可用的 ffmpeg，请确认 PATH 或设置环境变量 FFMPEG_BIN')
}

/**
 * 使用 ffmpeg 离线生成单路多码率（720p/360p）HLS 流。
 * @param {string} ffmpegBin ffmpeg 路径
 * @param {string} outDir 输出目录
 * @param {string} sourceFilter lavfi 输入源与色彩滤镜
 * @param {number} durationSec 视频时长（秒）
 */
export function generateCameraHls(ffmpegBin, outDir, sourceFilter, durationSec = 60) {
  fs.mkdirSync(outDir, { recursive: true })
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'lavfi',
    '-i', `testsrc2=size=1280x720:rate=25:duration=${durationSec}`,
    '-filter_complex',
    `[0:v]${sourceFilter},split=2[s0][s1];[s0]scale=1280:720[v0];[s1]scale=640:360[v1]`,
    '-map', '[v0]',
    '-map', '[v1]',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-profile:v', 'main',
    '-pix_fmt', 'yuv420p',
    '-crf', '24',
    '-g', '50',
    '-keyint_min', '50',
    '-sc_threshold', '0',
    '-b:v:0', '1200k',
    '-maxrate:v:0', '1500k',
    '-b:v:1', '400k',
    '-maxrate:v:1', '500k',
    '-f', 'hls',
    '-hls_time', '2',
    '-hls_list_size', '0',
    '-hls_flags', 'independent_segments',
    '-hls_segment_filename', 'seg_%v_%03d.ts',
    '-master_pl_name', 'index.m3u8',
    '-var_stream_map', 'v:0 v:1',
    'variant_%v.m3u8',
  ]
  const res = spawnSync(ffmpegBin, args, { cwd: outDir, encoding: 'utf8', timeout: 180000, shell: false })
  if (res.status !== 0) {
    throw new Error(`ffmpeg HLS 生成失败 (${outDir}): ${res.stderr || res.error?.message}`)
  }
  return path.join(outDir, 'index.m3u8')
}

export function generateAllHls() {
  const ffmpegBin = resolveFfmpeg()
  const base = path.join(rootDir, 'mock-server', 'media', 'hls')
  const cameras = [
    ['front', 'hue=h=0:s=1.5', '前视'],
    ['rear', 'hue=h=65:s=1.6', '后视'],
    ['left', 'hue=h=155:s=1.5', '左环视'],
    ['right', 'hue=h=245:s=1.6', '右环视'],
  ]
  const result = {}
  for (const [key, filter] of cameras) {
    generateCameraHls(ffmpegBin, path.join(base, key), filter, 60)
    result[key] = `/hls/${key}/index.m3u8`
    console.log(`[generate-hls] 已生成 ${key} 多码率 HLS: ${result[key]}`)
  }
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateAllHls()
}
