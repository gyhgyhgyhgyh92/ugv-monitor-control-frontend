import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|vue)$/.test(name)) out.push(p)
  }
  return out
}

describe('零 Mock 运行代码红线', () => {
  it('src/pinia、src/views、src/components、src/api 中没有任何文件 import 内置假数据模块', () => {
    const root = process.cwd()
    const offenders: string[] = []
    for (const sub of ['src/pinia', 'src/views', 'src/components', 'src/api']) {
      for (const file of walk(path.join(root, sub))) {
        const text = fs.readFileSync(file, 'utf8')
        if (/from\s+['"]@\/mock(\/[^'"]*)?['"]/.test(text) || /from\s+['"][^'"]*mock\/data['"]/.test(text)) {
          offenders.push(path.relative(root, file))
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('业务 pinia/views/components 不引用任何假点云生成函数', () => {
    const root = process.cwd()
    const offenders: string[] = []
    for (const sub of ['src/pinia', 'src/views', 'src/components']) {
      for (const file of walk(path.join(root, sub))) {
        const text = fs.readFileSync(file, 'utf8')
        if (/generateRingLidarPoints|generateUrbanScene/.test(text)) offenders.push(path.relative(root, file))
      }
    }
    expect(offenders).toEqual([])
  })

  it('真实工况接口不指向 /api/sim/scenario 假注入地址', () => {
    const apiText = fs.readFileSync(path.join(process.cwd(), 'src/api/alarm.ts'), 'utf8')
    const fnMatch = apiText.match(/export function runTestCondition[\s\S]*?\n\}/)
    expect(fnMatch).not.toBeNull()
    expect(fnMatch![0]).toContain('/api/control/test-condition')
    expect(fnMatch![0]).not.toContain('/api/sim/scenario')
  })
})
