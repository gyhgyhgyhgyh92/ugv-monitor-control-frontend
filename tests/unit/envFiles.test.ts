import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { resolveDevProxyTarget } from '../../vite.config'

function parseLines(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l || l.startsWith('#')) continue
    const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(l)
    if (m) out[m[1]] = m[2]
  }
  return out
}

describe('环境变量文件优先级（防 .env.local 被模式文件空占位覆盖）', () => {
  const root = process.cwd()

  it('.env.development 与 .env.production 不写 VITE_* 赋值，避免覆盖 .env.local', () => {
    for (const file of ['.env.development', '.env.production']) {
      const text = fs.readFileSync(path.join(root, file), 'utf8')
      const assignments = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && /^VITE_[A-Z0-9_]*\s*=/.test(l))
      expect(assignments, `${file} 不应定义 VITE_* 覆盖 .env.local`).toEqual([])
    }
  })

  it('基础模式文件中没有任何会覆盖 .env.local 同名键的 VITE_* 键（纯只读断言，零磁盘写入）', () => {
    for (const file of ['.env', '.env.development', '.env.production']) {
      const p = path.join(root, file)
      if (!fs.existsSync(p)) continue
      const entries = parseLines(fs.readFileSync(p, 'utf8'))
      expect(Object.keys(entries).filter((k) => k.startsWith('VITE_')), `${file} 含 VITE_* 赋值`).toEqual([])
    }
  })

  it('项目存在 .env.local 时，loadEnv 在 dev 与 prod 读到的值与 .env.local 完全一致', () => {
    const localFile = path.join(root, '.env.local')
    if (!fs.existsSync(localFile)) return
    const expected = parseLines(fs.readFileSync(localFile, 'utf8'))
    expect(Object.keys(expected).length).toBeGreaterThan(0)

    // 临时摘除 Vitest 注入 process.env 的同名键（loadEnv 中 process.env 优先级最高），断言后立即恢复
    const saved: Record<string, string | undefined> = {}
    for (const k of Object.keys(expected)) {
      saved[k] = process.env[k]
      delete process.env[k]
    }
    try {
      for (const mode of ['development', 'production']) {
        const env = loadEnv(mode, root)
        for (const [k, v] of Object.entries(expected)) {
          expect(env[k], `${mode} 下 ${k} 应来自 .env.local 而非被其他文件覆盖`).toBe(v)
        }
      }
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v !== undefined) process.env[k] = v
      }
    }
  })

  it('external 模式默认代理到 VM rosbridge 主机而非本机 Mock，显式 VITE_DEV_PROXY_TARGET 优先', () => {
    expect(resolveDevProxyTarget({ VITE_DATA_MODE: 'external', VITE_ROSBRIDGE_URL: 'ws://192.168.88.128:9090' })).toBe('http://192.168.88.128:3001')
    expect(resolveDevProxyTarget({ VITE_DATA_MODE: 'external', VITE_ROSBRIDGE_URL: 'ws://192.168.88.128:9090', VITE_DEV_PROXY_TARGET: 'http://127.0.0.1:3001' })).toBe('http://127.0.0.1:3001')
    expect(resolveDevProxyTarget({ VITE_DATA_MODE: 'mock' })).toBe('http://localhost:3001')
  })

  it('Vite 开发代理包含 /history-photos 指向后端 target（防历史抓拍返回 SPA HTML，BUG-014）', () => {
    const text = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8')
    expect(text).toMatch(/['"]\/history-photos['"]\s*:\s*\{\s*target:\s*proxyTarget/)
  })
})
