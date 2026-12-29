import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { getMappingStatus, setMappingPaused, saveMapViaService } from '../../server/slamControl.js'

function makeFakeSlam(initialPaused: boolean, flipWorks = true) {
  let paused = initialPaused
  const calls: string[] = []
  const rosClient = {
    callService: vi.fn(async (service: string) => {
      calls.push(service)
      if (service === '/slam_toolbox/get_parameters') {
        return { values: [{ type: 1, bool_value: paused }] }
      }
      if (service === '/slam_toolbox/pause_new_measurements') {
        if (flipWorks) paused = !paused
        return { status: true }
      }
      if (service === '/slam_toolbox/save_map') return { result: 0 }
      throw new Error('unexpected service ' + service)
    }),
  }
  return { rosClient, calls, getPaused: () => paused }
}

describe('SLAM 建图暂停/恢复与官方保存服务封装', () => {
  it('目标状态与当前相同时不发送翻转请求，仅回读参数确认', async () => {
    const { rosClient, calls } = makeFakeSlam(true)
    const r = await setMappingPaused(rosClient, true)
    expect(r).toEqual({ paused: true, mapping: false })
    expect(calls).toEqual(['/slam_toolbox/get_parameters', '/slam_toolbox/get_parameters'])
    expect(calls).not.toContain('/slam_toolbox/pause_new_measurements')
  })

  it('状态不一致时恰好翻转一次并复读确认新状态', async () => {
    const { rosClient, calls } = makeFakeSlam(false)
    const r = await setMappingPaused(rosClient, true)
    expect(r).toEqual({ paused: true, mapping: false })
    expect(calls).toEqual([
      '/slam_toolbox/get_parameters',
      '/slam_toolbox/pause_new_measurements',
      '/slam_toolbox/get_parameters',
    ])
    expect(await getMappingStatus(rosClient)).toEqual({ paused: true, mapping: false })
  })

  it('翻转后参数未达预期时抛错而非谎报成功', async () => {
    const { rosClient } = makeFakeSlam(false, false)
    await expect(setMappingPaused(rosClient, true)).rejects.toThrow()
  })

  it('SaveMap result 非 0 或落盘文件缺失均判失败，文件存在且 result=0 才成功', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugv-slamsave-'))
    try {
      const base = path.join(dir, 'm1')
      fs.writeFileSync(base + '.pgm', 'P5\n1 1\n255\n\x00', 'latin1')
      fs.writeFileSync(base + '.yaml', 'image: m1.pgm\n', 'utf8')
      const good = makeFakeSlam(false)
      expect((await saveMapViaService(good.rosClient, base)).ok).toBe(true)

      const badResult = {
        callService: vi.fn(async () => ({ result: 255 })),
      }
      expect((await saveMapViaService(badResult as any, base)).ok).toBe(false)

      const missingFile = makeFakeSlam(false)
      expect((await saveMapViaService(missingFile.rosClient, path.join(dir, 'nonexist'))).ok).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
