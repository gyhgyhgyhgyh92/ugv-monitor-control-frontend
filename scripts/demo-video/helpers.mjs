// 演示录制共享工具：平滑视觉光标、波纹点击、无稳定性死等的元素定位、REST 辅助
// 光标补间与点击波纹思路迁移自：https://github.com/wetlink/demo-video-skill (templates/record.mjs)
// Commit: 0f5c16b7e2d99d2c615acea1ac64a689bf9f3dc5
// License: MIT (见 licenses/demo-video-skill-LICENSE.txt) — 增加按页面隔离光标坐标、按下态反馈与即时 rect 取值
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '..', '..')
export const VM_IP = process.env.VM_IP || '192.168.88.128'
export const BASE = process.env.ZERO_MOCK_BASE_URL || `http://${VM_IP}:3001`
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function sshBash(script, timeoutMs = 30000) {
  const sshKey = process.env.VM_SSH_KEY || path.join(ROOT, 'test-results', 'ssh', 'id_ed25519')
  const knownHosts = process.env.VM_SSH_KNOWN_HOSTS || path.join(ROOT, 'test-results', 'ssh', 'known_hosts')
  return execFileSync('ssh', ['-i', sshKey, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`, '-o', 'ConnectTimeout=10', `ugv@${VM_IP}`, 'bash', '-s'], {
    input: script, encoding: null, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024,
  }).toString('utf8')
}

export async function apiGet(pathname, token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  const r = await fetch(BASE + pathname, { headers, signal: AbortSignal.timeout(20000) })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}

export async function apiPost(pathname, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const r = await fetch(BASE + pathname, { method: 'POST', headers, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(20000) })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}

export async function loginToken(username = 'admin', password = 'admin123') {
  const res = await apiPost('/api/auth/login', { username, password })
  const token = res.body?.data?.access_token
  if (!token) throw new Error('登录获取 access_token 失败: ' + JSON.stringify(res.body))
  return token
}

export function fmtLocal(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export async function installCursor(page) {
  await page.evaluate(() => {
    const mount = () => {
      if (document.getElementById('vc') || !document.body) return
      const c = document.createElement('div')
      c.id = 'vc'
      c.style.cssText = `position:fixed;left:960px;top:540px;width:24px;height:24px;z-index:999999;
        pointer-events:none;border-radius:50%;border:2.5px solid rgba(255,255,255,.96);
        background:rgba(13,148,136,.32);box-shadow:0 0 16px rgba(45,212,191,.75),0 2px 6px rgba(0,0,0,.45);
        transform:translate(-50%,-50%) scale(1);transition:transform .12s ease,background .12s ease`
      const dot = document.createElement('div')
      dot.style.cssText = 'position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px 0 0 -2.5px;border-radius:50%;background:#fff'
      c.appendChild(dot)
      document.body.appendChild(c)

      window.__vcGlide = (x, y, ms) => new Promise((done) => {
        const sx = parseFloat(c.style.left) || 960
        const sy = parseFloat(c.style.top) || 540
        const t0 = performance.now()
        const step = (now) => {
          const t = Math.min(1, (now - t0) / Math.max(1, ms))
          const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
          c.style.left = (sx + (x - sx) * e) + 'px'
          c.style.top = (sy + (y - sy) * e) + 'px'
          if (t < 1) requestAnimationFrame(step)
          else done()
        }
        requestAnimationFrame(step)
      })
      window.__vcRipple = (x, y) => {
        const r = document.createElement('div')
        r.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:16px;height:16px;z-index:999998;
          pointer-events:none;border-radius:50%;border:2.5px solid rgba(45,212,191,.95);
          transform:translate(-50%,-50%);transition:all .5s ease-out`
        document.body.appendChild(r)
        requestAnimationFrame(() => {
          r.style.width = '78px'
          r.style.height = '78px'
          r.style.opacity = '0'
        })
        setTimeout(() => r.remove(), 560)
      }
      window.__vcPress = (on) => {
        c.style.transform = on ? 'translate(-50%,-50%) scale(0.78)' : 'translate(-50%,-50%) scale(1)'
        c.style.background = on ? 'rgba(13,148,136,.65)' : 'rgba(13,148,136,.32)'
      }
    }
    mount()
  }).catch(() => {})
}

export function attachCursorLifecycle(page) {
  page.on('domcontentloaded', () => { installCursor(page).catch(() => {}) })
}

const cursorPos = new WeakMap()
export function resetCursor(page, x = 960, y = 540) {
  cursorPos.set(page, { x, y })
}

export async function ensureCursor(page) {
  const has = await page.evaluate(() => !!document.getElementById('vc')).catch(() => false)
  if (!has) await installCursor(page)
  if (!cursorPos.has(page)) {
    const pos = await page.evaluate(() => {
      const el = document.getElementById('vc')
      return el ? { x: parseFloat(el.style.left) || 960, y: parseFloat(el.style.top) || 540 } : { x: 960, y: 540 }
    }).catch(() => ({ x: 960, y: 540 }))
    cursorPos.set(page, pos)
  }
}

export async function moveTo(page, x, y, ms = 600) {
  await ensureCursor(page)
  const cur = cursorPos.get(page) || { x: 960, y: 540 }
  x = Math.max(4, Math.min(1916, Math.round(x)))
  y = Math.max(4, Math.min(1076, Math.round(y)))
  const tween = page.evaluate(([a, b, d]) => window.__vcGlide(a, b, d), [x, y, ms]).catch(() => {})
  const steps = 5
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(cur.x + ((x - cur.x) * i) / steps, cur.y + ((y - cur.y) * i) / steps)
    await sleep(ms / steps)
  }
  await tween
  cursorPos.set(page, { x, y })
}

// 不用 locator.boundingBox()（无限动画页面会等稳定性超时）：即时 scrollIntoView + getBoundingClientRect
export async function rectOf(locator, block = 'center') {
  const loc = locator.first()
  await loc.waitFor({ state: 'attached', timeout: 15000 })
  await loc.evaluate((el, b) => el.scrollIntoView({ block: b, behavior: 'instant', inline: 'center' }), block)
  await sleep(200)
  const r = await loc.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { x: b.x, y: b.y, width: b.width, height: b.height, disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true' }
  })
  if (!r || r.width < 1 || r.height < 1) throw new Error('目标元素宽高为 0，不可见')
  return r
}

export async function hoverLoc(page, locator, ms = 550, block = 'center') {
  const r = await rectOf(locator, block)
  const x = r.x + r.width / 2, y = r.y + r.height / 2
  await moveTo(page, x, y, ms)
  return { x, y, rect: r }
}

export async function clickLoc(page, locator, { ms = 550, block = 'center', settleMs = 250 } = {}) {
  const r = await rectOf(locator, block)
  const x = r.x + r.width / 2, y = r.y + r.height / 2
  await moveTo(page, x, y, ms)
  await page.evaluate(([a, b]) => window.__vcRipple && window.__vcRipple(a, b), [x, y]).catch(() => {})
  await sleep(90)
  await page.mouse.click(x, y)
  await sleep(settleMs)
  return { x, y, rect: r }
}

export async function holdLoc(page, locator, holdMs = 1800, ms = 550) {
  const r = await rectOf(locator, 'center')
  const x = r.x + r.width / 2, y = r.y + r.height / 2
  await moveTo(page, x, y, ms)
  await page.evaluate(() => window.__vcPress && window.__vcPress(true)).catch(() => {})
  await page.mouse.down()
  await sleep(holdMs)
  await page.mouse.up()
  await page.evaluate(() => window.__vcPress && window.__vcPress(false)).catch(() => {})
  await sleep(300)
  return { x, y, rect: r }
}

export async function fillLoc(page, locator, value, ms = 450) {
  await clickLoc(page, locator, { ms, settleMs: 120 })
  await locator.first().fill(value)
  await sleep(220)
}

export async function scrollTop(page, ms = 650) {
  await page.evaluate(() => {
    const main = document.querySelector('.layout-main')
    if (main && main.scrollHeight > main.clientHeight + 20) main.scrollTo({ top: 0, behavior: 'smooth' })
    else window.scrollTo({ top: 0, behavior: 'smooth' })
  }).catch(() => {})
  await sleep(ms)
}

export async function dismissMessageBoxes(page, keepText = '') {
  for (let i = 0; i < 4; i++) {
    const boxes = page.locator('.el-message-box:visible, .el-overlay-message-box:visible')
    let closed = false
    const n = await boxes.count().catch(() => 0)
    for (let j = 0; j < n; j++) {
      const txt = await boxes.nth(j).innerText().catch(() => '')
      if (keepText && txt.includes(keepText)) continue
      const btn = boxes.nth(j).locator('.el-message-box__btns button').first()
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {})
        await sleep(250)
        closed = true
      }
    }
    if (!closed) break
  }
}

// 浏览器/外部脚本统一经 3001 鉴权网关访问 ROS（VM 9090 仅绑 127.0.0.1 回环）
let _cachedGatewayToken = process.env.UGV_ROS_TOKEN || ''
async function getGatewayRosUrl() {
  if (!_cachedGatewayToken) {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: process.env.UGV_ROS_USER || 'admin', password: process.env.UGV_ROS_PASSWORD || 'admin123' }),
      signal: AbortSignal.timeout(10000),
    })
    const body = await r.json()
    _cachedGatewayToken = body?.data?.access_token || ''
    if (!_cachedGatewayToken) throw new Error('获取网关访问 Token 失败')
  }
  const u = new URL(BASE)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  u.pathname = '/api/rosbridge'
  u.search = ''
  u.searchParams.set('token', _cachedGatewayToken)
  return u.toString()
}

export async function rosPublishFor(topic, type, msg, durationMs) {
  const wsUrl = await getGatewayRosUrl()
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl)
    const done = () => {
      try { ws.send(JSON.stringify({ op: 'publish', topic, msg: { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } })) } catch {}
      try { ws.close() } catch {}
      resolve()
    }
    const timer = setTimeout(done, durationMs)
    ws.on('open', () => {
      ws.send(JSON.stringify({ op: 'advertise', topic, type }))
      const iv = setInterval(() => { try { ws.send(JSON.stringify({ op: 'publish', topic, msg })) } catch {} }, 100)
      setTimeout(() => clearInterval(iv), Math.max(50, durationMs - 60))
    })
    ws.on('error', () => { clearTimeout(timer); resolve() })
  })
}

export async function rosPublishOnce(topic, type, msg) {
  const wsUrl = await getGatewayRosUrl()
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl)
    const timer = setTimeout(() => { try { ws.close() } catch {} resolve(false) }, 4000)
    ws.on('open', () => {
      ws.send(JSON.stringify({ op: 'advertise', topic, type }))
      setTimeout(() => {
        ws.send(JSON.stringify({ op: 'publish', topic, msg }))
        setTimeout(() => {
          clearTimeout(timer)
          try { ws.close() } catch {}
          resolve(true)
        }, 150)
      }, 120)
    })
    ws.on('error', () => { clearTimeout(timer); resolve(false) })
  })
}

export async function rosReadOnce(topic, timeoutMs = 8000) {
  const wsUrl = await getGatewayRosUrl()
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    const timer = setTimeout(() => { try { ws.close() } catch {} reject(new Error(`读 ${topic} 超时`)) }, timeoutMs)
    ws.on('open', () => ws.send(JSON.stringify({ op: 'subscribe', topic, throttle_rate: 200 })))
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(raw.toString())
        if (m.op === 'publish' && m.topic === topic) {
          clearTimeout(timer)
          try { ws.send(JSON.stringify({ op: 'unsubscribe', topic })); ws.close() } catch {}
          resolve(m.msg)
        }
      } catch {}
    })
    ws.on('error', (e) => { clearTimeout(timer); try { ws.close() } catch {} reject(e) })
  })
}

export function sectorMinRange(scan, relAngle, halfWidth = 0.35) {
  let best = 99
  for (let i = 0; i < (scan?.ranges || []).length; i++) {
    const a = Math.atan2(Math.sin((scan.angle_min || 0) + i * (scan.angle_increment || 0)), Math.cos((scan.angle_min || 0) + i * (scan.angle_increment || 0)))
    const diff = Math.abs(Math.atan2(Math.sin(a - relAngle), Math.cos(a - relAngle)))
    if (diff <= halfWidth) {
      const r = Number(scan.ranges[i])
      if (Number.isFinite(r) && r >= (scan.range_min || 0.1) && r <= (scan.range_max || 12) && r < best) best = r
    }
  }
  return best
}

export async function pollUntil(fn, timeoutMs, intervalMs = 800) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch { /* retry */ }
    await sleep(intervalMs)
  }
  return null
}
