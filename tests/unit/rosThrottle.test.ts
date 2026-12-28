import { afterEach, describe, expect, it, vi } from 'vitest'
import * as ROSLIB from 'roslib'
import { rosApi } from '@/api/ros'
import { resolveRosbridgeHost } from '@/utils/rosbridgeAdapter'

vi.mock('roslib', () => {
  const created: any[] = []
  class FakeTopic {
    options: any
    constructor(options: any) {
      this.options = options
      created.push(options)
    }
    subscribe() {}
    unsubscribe() {}
  }
  return {
    Topic: FakeTopic,
    Service: class {},
    Ros: class {},
    __topics: created,
  }
})

describe('ros.ts 桥端节流透传与主机解析', () => {
  afterEach(() => {
    try { rosApi.unsubscribeTopic('/unit_throttle_test') } catch { /* ignore */ }
    ;(rosApi as any).ros = null
  })

  it('throttle_rate 传入 ROSLIB.Topic 且后续订阅可更新参数', () => {
    ;(rosApi as any).ros = { isConnected: true }
    rosApi.subscribeTopic('/unit_throttle_test', 'std_msgs/msg/String', () => {}, { throttle_rate: 120 })
    const created = (ROSLIB as any).__topics as any[]
    expect(created.length).toBe(1)
    expect(created[0].throttle_rate).toBe(120)

    rosApi.subscribeTopic('/unit_throttle_test', 'std_msgs/msg/String', () => {}, { throttle_rate: 250 })
    expect(created.length).toBe(2)
    expect(created[1].throttle_rate).toBe(250)
  })

  it('resolveRosbridgeHost 从 WS URL 提取主机名并带兜底', () => {
    expect(resolveRosbridgeHost('ws://192.168.88.50:9090')).toBe('192.168.88.50')
    expect(resolveRosbridgeHost('wss://vm.example.com:9090/path')).toBe('vm.example.com')
    expect(resolveRosbridgeHost('')).toBe('localhost')
    expect(resolveRosbridgeHost(undefined, '192.168.1.5')).toBe('192.168.1.5')
  })
})
