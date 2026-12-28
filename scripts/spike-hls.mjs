import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

const html = `<!doctype html><html><body><video id="v" muted playsinline autoplay style="width:640px;height:360px"></video>
<script src="/hls.js"></script>
<script>
window.__result = { manifest: false, levels: [], currentTime: 0, readyState: 0, error: null, frags: 0, buffered: 0, events: [], mediaError: null, playError: null };
const video = document.getElementById('v');
for (const ev of ['loadstart','loadedmetadata','loadeddata','canplay','play','playing','error']) {
  video.addEventListener(ev, () => {
    window.__result.events.push(ev);
    window.__result.readyState = video.readyState;
    window.__result.currentTime = video.currentTime;
    if (video.error) window.__result.mediaError = video.error.code + ':' + (video.error.message || '');
  });
}
if (typeof Hls !== 'undefined' && Hls.isSupported()) {
  const hls = new Hls();
  window.__hls = hls;
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    window.__result.manifest = true;
    window.__result.levels = hls.levels.map(l => l.height);
    video.play().then(() => { window.__result.playCalled = true; }).catch(e => { window.__result.playError = String(e); });
  });
  hls.on(Hls.Events.FRAG_BUFFERED, () => {
    window.__result.frags++;
    window.__result.buffered = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
    window.__result.readyState = video.readyState;
    window.__result.currentTime = video.currentTime;
  });
  hls.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) window.__result.error = data.type + ':' + data.details + ':' + (data.reason || ''); });
  hls.loadSource('/hls/front/index.m3u8');
  hls.attachMedia(video);
}
</script></body></html>`

const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0])
  if (u === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
    return
  }
  if (u === '/hls.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' })
    fs.createReadStream(path.join(rootDir, 'node_modules', 'hls.js', 'dist', 'hls.min.js')).pipe(res)
    return
  }
  if (u.startsWith('/hls/')) {
    const file = path.join(rootDir, 'mock-server', 'media', 'hls', u.slice(5))
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t'
      res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes' })
      fs.createReadStream(file).pipe(res)
      return
    }
  }
  console.log('[spike-server] 404:', u)
  res.writeHead(404)
  res.end('not found')
})

await new Promise((resolve) => server.listen(18080, '127.0.0.1', resolve))
for (const channel of ['chrome', 'msedge']) {
  let browser
  try {
    browser = await chromium.launch({ channel, headless: true })
    const context = await browser.newContext({ bypassCSP: true })
    const page = await context.newPage()
    page.on('requestfailed', (req) => console.log(`[${channel}] requestfailed:`, req.url(), req.failure()?.errorText))
    await page.goto('http://127.0.0.1:18080/', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(5000)
    const result = await page.evaluate(() => {
      const v = document.getElementById('v')
      return { ...window.__result, currentTime: v.currentTime, readyState: v.readyState, paused: v.paused, buffered: v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0, width: v.videoWidth, height: v.videoHeight }
    })
    console.log(`SPIKE_RESULT[${channel}]=` + JSON.stringify(result))
    if (result.currentTime > 0 && result.readyState >= 2) {
      console.log(`HLS SPIKE PASSED on ${channel}: H.264 多码率 HLS 真实解码播放成功`)
      await browser.close()
      await new Promise((resolve) => server.close(resolve))
      process.exit(0)
    }
    await browser.close()
  } catch (e) {
    console.log(`[${channel}] launch/test error:`, String(e.message || e))
    if (browser) await browser.close().catch(() => {})
  }
}
await new Promise((resolve) => server.close(resolve))
throw new Error('chrome 与 msedge 均未能播放本地 HLS（见上方诊断信息）')
