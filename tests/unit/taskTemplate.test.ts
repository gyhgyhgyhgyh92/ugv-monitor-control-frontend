// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/api/request', () => ({ default: vi.fn() }))
vi.mock('@/pinia/navigation', () => ({
  useNavigationStore: () => ({ currentStatus: 'IDLE', onInspectionComplete: vi.fn(), addLog: vi.fn(), resetData: vi.fn() }),
}))
vi.mock('element-plus', async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
    ElMessageBox: { alert: vi.fn().mockResolvedValue(true), confirm: vi.fn().mockResolvedValue(true) },
  }
})

import { useTaskChainStore } from '@/pinia/taskChain'
import type { TaskNode } from '@/types'

function makeSteps(prefix: string, count: number): TaskNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}_${i}`,
    type: i % 2 === 0 ? 'nav' : 'avoid',
    params: i % 2 === 0 ? { x: i + 1, y: i + 2, pathType: 'single' } : { offset: i + 2 },
    expanded: true,
  }))
}

describe('taskChain 模板持久化与步骤应用（localStorage）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    let clock = 1_700_000_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => ++clock)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('applySteps 深拷贝载入节点、重置进度与状态，且不污染入参 params', () => {
    const store = useTaskChainStore()
    const input = makeSteps('step', 3)
    store.applySteps(input)
    expect(store.nodes).toHaveLength(3)
    expect(store.status).toBe('idle')
    expect(store.progress).toBe(0)
    expect(store.currentStep).toBe(0)

    store.updateParam(store.nodes[0].id, 'x', 999)
    expect(store.nodes[0].params.x).toBe(999)
    expect(input[0].params.x).toBe(1)
  })

  it('saveChain 持久化到 localStorage task_chain_saved；空名称或空链不保存', () => {
    const store = useTaskChainStore()
    store.applySteps(makeSteps('s', 2))

    store.saveChain('  园区巡检A  ')
    expect(store.savedChains).toHaveLength(1)
    expect(store.savedChains[0].name).toBe('园区巡检A')
    const raw = JSON.parse(localStorage.getItem('task_chain_saved') || '[]')
    expect(raw).toHaveLength(1)
    expect(raw[0].nodes).toHaveLength(2)

    store.saveChain('   ')
    expect(store.savedChains).toHaveLength(1)

    store.clearChain()
    store.saveChain('空链')
    expect(store.savedChains).toHaveLength(1)
  })

  it('updateSavedChain 按相同 id 覆盖名称与步骤且长度不增加，并同步 localStorage；未知 id 返回 false', () => {
    const store = useTaskChainStore()
    store.applySteps(makeSteps('first', 3))
    store.saveChain('原模板名')
    const id = store.savedChains[0].id

    const replacement = makeSteps('updated', 5)
    expect(store.updateSavedChain(id, '更新后的模板', replacement)).toBe(true)
    expect(store.savedChains).toHaveLength(1)
    expect(store.savedChains[0].name).toBe('更新后的模板')
    expect(store.savedChains[0].nodes).toHaveLength(5)
    expect(store.savedChains[0].nodes[0].params).toEqual(replacement[0].params)

    const persisted = JSON.parse(localStorage.getItem('task_chain_saved') || '[]')
    expect(persisted).toHaveLength(1)
    expect(persisted[0].id).toBe(id)
    expect(persisted[0].nodes).toHaveLength(5)

    expect(store.updateSavedChain('tc_not_exists', 'x', replacement)).toBe(false)
    expect(store.savedChains).toHaveLength(1)
  })

  it('deleteChain 按 id 删除并持久化，其余模板不受影响', () => {
    const store = useTaskChainStore()
    store.applySteps(makeSteps('a', 2))
    store.saveChain('模板1')
    store.applySteps(makeSteps('b', 3))
    store.saveChain('模板2')
    expect(store.savedChains).toHaveLength(2)

    const firstId = store.savedChains[0].id
    const secondId = store.savedChains[1].id
    store.deleteChain(firstId)
    expect(store.savedChains).toHaveLength(1)
    expect(store.savedChains[0].id).toBe(secondId)
    expect(JSON.parse(localStorage.getItem('task_chain_saved') || '[]')).toHaveLength(1)
  })
})
