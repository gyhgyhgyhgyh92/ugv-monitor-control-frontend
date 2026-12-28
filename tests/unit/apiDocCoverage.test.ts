import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function extractRoutes(filePath: string): Set<string> {
  const src = fs.readFileSync(filePath, 'utf8')
  const out = new Set<string>()
  for (const m of src.matchAll(/app\.(?:get|post|put|delete)\(\s*['"]([^'"]+)['"]/g)) {
    if (m[1] !== '*' && m[1] !== '/api' && !m[1].endsWith('/*')) out.add(m[1])
  }
  for (const m of src.matchAll(/for\s*\(const\s+p\s+of\s+\[([^\]]+)\]\)\s*app\.(?:get|post|put|delete)/g)) {
    for (const s of m[1].matchAll(/['"]([^'"]+)['"]/g)) out.add(s[1])
  }
  return out
}

describe('接口文档覆盖一致性（防止 API.md 与真实后端路由漂移）', () => {
  const root = process.cwd()
  const apiMd = fs.readFileSync(path.join(root, 'docs', 'API.md'), 'utf8')
  const vmRoutes = extractRoutes(path.join(root, 'server', 'index.js'))
  const mockRoutes = extractRoutes(path.join(root, 'mock-server', 'index.js'))

  it('docs/API.md 正文/速查表覆盖 VM 真实后端全部注册 HTTP 路由字面量', () => {
    expect(vmRoutes.size).toBeGreaterThan(30)
    const missing = [...vmRoutes].filter((r) => !apiMd.includes(r))
    expect(missing).toEqual([])
  })

  it('所有仅在 Mock 中注册的接口都在附录 A 中明确标为 Mock 专属', () => {
    const appendixIdx = apiMd.indexOf('## 附录 A')
    expect(appendixIdx).toBeGreaterThan(0)
    const appendix = apiMd.slice(appendixIdx)
    const mockOnly = [...mockRoutes].filter((r) => !vmRoutes.has(r))
    const missing = mockOnly.filter((r) => !appendix.includes(r))
    expect(missing).toEqual([])
  })
})
