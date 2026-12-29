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
  }
})

import request from '@/api/request'
import { rosApi } from '@/api/ros'
import { useControlStore } from '@/pinia/control'
import { useRobotStore } from '@/pinia/robot'
import { useUserStore } from '@/pinia/user'

const mockRequest = vi.mocked(request)

describe('control store：限速、权限/急停拦截与急停解锁回执', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    mockRequest.mockReset()
    vi.spyOn(rosApi, 'sendVelocity').mockImplementation(() => {})
    vi.spyOn(rosApi, 'publishTopic').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function setupOperator() {
    const userStore = useUserStore()
    userStore.roles = ['operator']
    userStore.permissions = ['monitor:view', 'control:manual', 'task:manage']
    return userStore
  }

  it('clampSpeedMps 默认按 5 km/h 上限截断正负速度与非法值', () => {
    setupOperator()
    const controlStore = useControlStore()
    expect(controlStore.speedLimitKmh).toBe(5)
    expect(controlStore.clampSpeedMps(10)).toBeCloseTo(5 / 3.6, 6)
    expect(controlStore.clampSpeedMps(-10)).toBeCloseTo(-5 / 3.6, 6)
    expect(controlStore.clampSpeedMps(1.2)).toBe(1.2)
    expect(controlStore.clampSpeedMps(NaN)).toBe(0)
    expect(controlStore.clampSpeedMps(Infinity)).toBe(0)
  })

  it('setSpeedLimitKmh 下调后截断同步生效，超硬上限仍被钳制到 maxAllowedSpeedKmh', () => {
    setupOperator()
    const controlStore = useControlStore()
    controlStore.setSpeedLimitKmh(3)
    expect(controlStore.speedLimitKmh).toBe(3)
    expect(controlStore.clampSpeedMps(10)).toBeCloseTo(3 / 3.6, 6)
    expect(controlStore.clampSpeedMps(-10)).toBeCloseTo(-3 / 3.6, 6)

    controlStore.setSpeedLimitKmh(99)
    expect(controlStore.speedLimitKmh).toBe(controlStore.maxAllowedSpeedKmh)
  })

  it('sendVelocity 在拥有 control:manual 权限时下发并更新 currentCommand，且角速度/速度被限幅', () => {
    setupOperator()
    const controlStore = useControlStore()
    const spy = vi.mocked(rosApi.sendVelocity)
    expect(controlStore.canControl).toBe(true)
    expect(controlStore.sendVelocity(1, 0.5)).toBe(true)
    expect(spy).toHaveBeenCalledWith(1, 0.5)
    expect(controlStore.currentCommand.linear).toBe(1)
    expect(controlStore.currentCommand.speedKmh).toBeCloseTo(3.6, 2)

    expect(controlStore.sendVelocity(50, 50)).toBe(true)
    expect(spy).toHaveBeenLastCalledWith(closeTo(5 / 3.6), closeTo(controlStore.maxAngularRad))
  })

  it('sendVelocity 在无手动权限（viewer）或急停锁定时返回 false 且不调用 rosApi.sendVelocity', () => {
    const userStore = setupOperator()
    const controlStore = useControlStore()
    const spy = vi.mocked(rosApi.sendVelocity)

    userStore.permissions = ['monitor:view', 'history:view']
    spy.mockClear()
    expect(controlStore.canControl).toBe(false)
    expect(controlStore.sendVelocity(1, 0)).toBe(false)
    expect(spy).not.toHaveBeenCalled()

    userStore.permissions = ['control:manual']
    controlStore.setSpeedLimitKmh(5)
    const robotStore = useRobotStore()
    robotStore.safetyStopped = true
    spy.mockClear()
    expect(controlStore.sendVelocity(1, 0)).toBe(false)
    expect(spy).not.toHaveBeenCalled()
    expect(controlStore.currentCommand.linear).toBe(0)
  })

  it('triggerEmergencyStop 立即本地锁定并下发独立急停接口（retryable:false）', async () => {
    setupOperator()
    const controlStore = useControlStore()
    const robotStore = useRobotStore()
    mockRequest.mockResolvedValueOnce({ code: 200 } as any)

    const ok = await controlStore.triggerEmergencyStop()
    expect(ok).toBe(true)
    expect(robotStore.safetyStopped).toBe(true)
    expect(controlStore.estopLocked).toBe(true)
    expect(controlStore.canControl).toBe(false)
    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/control/estop',
      retryable: false,
    }))
  })

  it('triggerEmergencyStop 即使 REST 回执失败也保持本地锁定', async () => {
    setupOperator()
    const controlStore = useControlStore()
    mockRequest.mockRejectedValueOnce(new Error('network timeout'))

    expect(await controlStore.triggerEmergencyStop()).toBe(true)
    expect(controlStore.estopLocked).toBe(true)
    expect(controlStore.canControl).toBe(false)
  })

  it('releaseEmergencyStop 仅在收到 estopActive:false 成功回执时解锁；500/异常/未确认均保持锁定', async () => {
    setupOperator()
    const controlStore = useControlStore()
    const robotStore = useRobotStore()

    // 1. 失败 code:500
    robotStore.safetyStopped = true
    mockRequest.mockResolvedValueOnce({ code: 500, msg: '设备拒绝' } as any)
    expect(await controlStore.releaseEmergencyStop()).toBe(false)
    expect(controlStore.estopLocked).toBe(true)

    // 2. code 200 但 estopActive 仍为 true
    mockRequest.mockResolvedValueOnce({ code: 200, data: { estopActive: true } } as any)
    expect(await controlStore.releaseEmergencyStop()).toBe(false)
    expect(controlStore.estopLocked).toBe(true)

    // 3. 网络 reject
    mockRequest.mockRejectedValueOnce(new Error('offline'))
    expect(await controlStore.releaseEmergencyStop()).toBe(false)
    expect(controlStore.estopLocked).toBe(true)

    // 4. 正确回执解锁
    mockRequest.mockResolvedValueOnce({ code: 200, data: { estopActive: false } } as any)
    expect(await controlStore.releaseEmergencyStop()).toBe(true)
    expect(robotStore.safetyStopped).toBe(false)
    expect(controlStore.estopLocked).toBe(false)
    expect(controlStore.canControl).toBe(true)
    expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({
      url: '/api/control/estop/release',
      retryable: false,
    }))
  })

  it('syncEstopState 从 /api/control/state 恢复持久化急停锁，接口失败时保持当前锁定状态（BUG-010）', async () => {
    const robotStore = useRobotStore()
    const controlStore = useControlStore()
    robotStore.safetyStopped = false
    mockRequest.mockResolvedValueOnce({ code: 200, data: { estopActive: true } } as any)
    await controlStore.syncEstopState()
    expect(robotStore.safetyStopped).toBe(true)
    expect(controlStore.estopLocked).toBe(true)
    expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ url: '/api/control/state', method: 'get' }))

    mockRequest.mockRejectedValueOnce(new Error('network down'))
    await controlStore.syncEstopState()
    expect(robotStore.safetyStopped).toBe(true)

    mockRequest.mockResolvedValueOnce({ code: 200, data: { estopActive: false } } as any)
    await controlStore.syncEstopState()
    expect(robotStore.safetyStopped).toBe(false)
  })
})

/** 数值近似匹配器（供 toHaveBeenLastCalledWith 内嵌断言浮点）。 */
function closeTo(expected: number, precision = 6) {
  return expect.closeTo(expected, precision)
}
