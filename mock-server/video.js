import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

// 1x1 红色 JPEG 兜底帧（ffmpeg 不可用或无头环境异常时保证 MJPEG/快照仍是合法 JPEG）
const FALLBACK_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64'
)

function killProcessTree(proc) {
  if (!proc || !proc.pid || proc.exitCode !== null || proc.signalCode) return
  try {
    if (process.platform === 'win32') {
      const tk = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      tk.on('error', () => {})
    } else {
      proc.kill('SIGKILL')
    }
  } catch {
    // ignore already exited
  }
}

export function resolveFfmpeg() {
  if (resolveFfmpeg.cached) return resolveFfmpeg.cached
  const candidates = [process.env.FFMPEG_BIN, 'ffmpeg', 'D:\\ffmpeg_\\bin\\ffmpeg.exe'].filter(Boolean)
  for (const bin of candidates) {
    try {
      const r = spawnSync(bin, ['-version'], { timeout: 5000, stdio: 'pipe' })
      if (r.status === 0) {
        resolveFfmpeg.cached = bin
        return bin
      }
    } catch {
      // try next candidate
    }
  }
  resolveFfmpeg.cached = null
  return null
}

export class VideoManager {
  constructor(mockDir) {
    this.mockDir = mockDir
    this.relayDir = path.join(mockDir, 'media', 'rtmp-relay')
    fs.mkdirSync(this.relayDir, { recursive: true })
    this.ffmpegBin = resolveFfmpeg()
    this.frames = []
    this.mjpegClients = new Set()
    this.mjpegTimer = null
    this.relays = new Map()
    this.timeouts = new Set()
    this.intervals = new Set()
    this.nms = null
    this.demoProc = null
    this.stopped = false

    this.prepareFrames().catch(() => {
      this.frames = [FALLBACK_JPEG]
    })
  }

  setTimeoutTracked(fn, ms) {
    const t = setTimeout(() => {
      this.timeouts.delete(t)
      fn()
    }, ms)
    this.timeouts.add(t)
    return t
  }

  async prepareFrames() {
    if (!this.ffmpegBin) {
      this.frames = [FALLBACK_JPEG]
      return
    }
    const buf = await new Promise((resolve) => {
      const proc = spawn(this.ffmpegBin, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10',
        '-frames:v', '10', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '4', '-',
      ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      const chunks = []
      proc.stdout.on('data', (c) => chunks.push(c))
      proc.on('error', () => resolve(Buffer.alloc(0)))
      proc.on('close', () => resolve(Buffer.concat(chunks)))
      this.trackProc(proc)
    })
    const frames = splitJpegs(buf)
    this.frames = frames.length ? frames : [FALLBACK_JPEG]
  }

  trackProc(proc) {
    if (!this.procs) this.procs = new Set()
    this.procs.add(proc)
    const remove = () => this.procs.delete(proc)
    proc.on('exit', remove)
    proc.on('error', remove)
  }

  ensureMjpegTimer() {
    if (this.mjpegTimer || this.stopped) return
    this.mjpegTimer = setInterval(() => {
      if (!this.frames.length) return
      const frame = this.frames[Math.floor(Date.now() / 100) % this.frames.length]
      const head = Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`)
      for (const res of this.mjpegClients) {
        try {
          if (res.writableEnded || res.destroyed) {
            this.mjpegClients.delete(res)
            continue
          }
          res.write(Buffer.concat([head, frame, Buffer.from('\r\n')]))
        } catch {
          this.mjpegClients.delete(res)
        }
      }
    }, 100)
  }

  handleMjpeg(req, res) {
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Connection': 'close',
      'Access-Control-Allow-Origin': '*',
    })
    this.mjpegClients.add(res)
    this.ensureMjpegTimer()
    const cleanup = () => this.mjpegClients.delete(res)
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  handleSnapshot(res) {
    const frame = this.frames[0] || FALLBACK_JPEG
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': frame.length,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    })
    res.end(frame)
  }

  async startRtmpRelay(rawUrl) {
    const url = String(rawUrl || '').trim()
    if (!url.startsWith('rtmp://')) {
      return { status: 200, body: { code: 400, msg: '请输入有效的 rtmp:// 地址' } }
    }
    const id = `relay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const dir = path.join(this.relayDir, id)
    fs.mkdirSync(dir, { recursive: true })

    if (!this.ffmpegBin) {
      return { status: 200, body: { code: 500, msg: 'RTMP 拉流转流失败：未找到可用的 ffmpeg 可执行文件' } }
    }

    const proc = spawn(this.ffmpegBin, [
      '-hide_banner', '-y', '-rtmp_live', 'live', '-i', url,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an',
      '-g', '25', '-keyint_min', '25', '-sc_threshold', '0',
      '-f', 'hls', '-hls_time', '1', '-hls_list_size', '6', '-hls_flags', 'delete_segments+append_list',
      '-hls_segment_filename', 'seg_%03d.ts',
      'index.m3u8',
    ], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    this.trackProc(proc)

    let stderrTail = ''
    let exited = false
    let spawnErr = ''
    proc.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d.toString()).slice(-1500)
    })
    proc.on('error', (err) => {
      exited = true
      spawnErr = err.message
    })
    proc.on('exit', () => {
      exited = true
    })
    this.relays.set(id, { proc, dir, url, startedAt: Date.now() })

    const playlist = path.join(dir, 'index.m3u8')
    const deadline = Date.now() + 12000
    return new Promise((resolve) => {
      const poll = () => {
        if (this.stopped) {
          killProcessTree(proc)
          this.relays.delete(id)
          resolve({ status: 200, body: { code: 500, msg: 'RTMP 拉流转流失败：服务正在关闭' } })
          return
        }
        let ok = false
        try {
          ok = fs.existsSync(playlist) && fs.statSync(playlist).size > 0
        } catch {
          ok = false
        }
        if (ok) {
          resolve({
            status: 200,
            body: { code: 200, msg: 'RTMP 转流已启动', data: { relayId: id, hlsUrl: `/hls/rtmp/${id}/index.m3u8` } },
          })
          return
        }
        if (exited || Date.now() > deadline) {
          killProcessTree(proc)
          this.relays.delete(id)
          const lines = (spawnErr || stderrTail).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          const lastLine = (lines[lines.length - 1] || '连接超时或未收到视频流').slice(0, 100)
          resolve({
            status: 200,
            body: { code: 500, msg: `RTMP 拉流转流失败：无法从该地址获取视频流，请检查地址与网络（${lastLine}）`.slice(0, 220) },
          })
          return
        }
        const timer = this.setTimeoutTracked(poll, 500)
      }
      poll()
    })
  }

  stopRtmpRelay(id) {
    const key = String(id || '')
    const relay = this.relays.get(key)
    if (!relay) return false
    killProcessTree(relay.proc)
    this.relays.delete(key)
    return true
  }

  /**
   * 使用纯 ffmpeg 原生 -listen 1 RTMP 服务端提供本地真实 RTMP 测试流（无需第三方 RTMP 服务包）。
   * 单个客户端（即转流 ffmpeg）通过标准 RTMP 协议连接拉流；客户端断开后自动重新监听。
   */
  async startDemo() {
    this.demoRtmpPort = Number(process.env.DEMO_RTMP_PORT || 19352)
    this.demoRtmpUrl = `rtmp://127.0.0.1:${this.demoRtmpPort}/live/cam`
    if (this.demoEnabled) {
      return { code: 200, data: { rtmpUrl: this.demoRtmpUrl } }
    }
    if (!this.ffmpegBin) {
      return { code: 500, msg: '本地 RTMP 演示源未启动：未找到 ffmpeg' }
    }
    this.demoEnabled = true
    const spawnListener = () => {
      if (!this.demoEnabled || this.stopped) return
      const startedAt = Date.now()
      const proc = spawn(this.ffmpegBin, [
        '-hide_banner', '-loglevel', 'error', '-re', '-stream_loop', '-1',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-g', '25', '-keyint_min', '25', '-sc_threshold', '0',
        '-t', '300', '-f', 'flv', '-listen', '1', this.demoRtmpUrl,
      ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      this.demoServerProc = proc
      this.trackProc(proc)
      proc.stderr.on('data', (d) => {
        this.lastDemoStderr = (d.toString() || '').trim().slice(-200)
      })
      proc.on('exit', () => {
        if (this.demoServerProc === proc) this.demoServerProc = null
        if (this.demoEnabled && !this.stopped) {
          // 端口瞬时占用时退避 1.5s，正常断流切换时 0.4s 后重新开放监听
          const delay = Date.now() - startedAt < 1000 ? 1500 : 400
          this.demoRespawnTimer = this.setTimeoutTracked(spawnListener, delay)
        }
      })
    }
    spawnListener()
    await new Promise((resolve) => this.setTimeoutTracked(resolve, 900))
    if (!this.demoEnabled || this.stopped) {
      return { code: 500, msg: '本地 RTMP 演示源启动被取消' }
    }
    return { code: 200, data: { rtmpUrl: this.demoRtmpUrl, transport: 'ffmpeg-rtmp-server' } }
  }

  stopDemo() {
    this.demoEnabled = false
    if (this.demoRespawnTimer) {
      clearTimeout(this.demoRespawnTimer)
      this.timeouts.delete(this.demoRespawnTimer)
      this.demoRespawnTimer = null
    }
    killProcessTree(this.demoServerProc)
    this.demoServerProc = null
    killProcessTree(this.demoProc)
    this.demoProc = null
  }

  async stop() {
    this.stopped = true
    if (this.mjpegTimer) clearInterval(this.mjpegTimer)
    this.mjpegTimer = null
    for (const t of this.timeouts) clearTimeout(t)
    this.timeouts.clear()
    for (const t of this.intervals) clearInterval(t)
    this.intervals.clear()
    for (const res of this.mjpegClients) {
      try {
        res.end()
      } catch {
        // ignore
      }
    }
    this.mjpegClients.clear()
    for (const id of [...this.relays.keys()]) this.stopRtmpRelay(id)
    if (this.procs) {
      for (const proc of [...this.procs]) killProcessTree(proc)
      this.procs.clear()
    }
    this.stopDemo()
    // 给 taskkill / 子进程退出留出短暂时间，确保 stop 返回后无残留
    await new Promise((r) => setTimeout(r, 300))
  }
}

function splitJpegs(buf) {
  const frames = []
  let i = 0
  while (i < buf.length - 3) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) {
      const start = i
      i += 3
      while (i < buf.length - 1 && !(buf[i] === 0xff && buf[i + 1] === 0xd9)) i++
      if (i < buf.length - 1) {
        frames.push(Buffer.from(buf.subarray(start, i + 2)))
        i += 2
      } else break
    } else {
      i++
    }
  }
  return frames
}
