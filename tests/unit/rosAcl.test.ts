import { describe, expect, it } from 'vitest'
import { isAllowedRosFrame } from '../../server/rosAcl.js'

const viewer = { role: 'viewer', permissions: ['monitor:view', 'history:view'] }
const operator = { role: 'operator', permissions: ['monitor:view', 'control:manual', 'task:manage'] }
const admin = { role: 'admin', permissions: ['*:*:*'] }

const pub = (topic: string, msg: any) => ({ op: 'publish', topic, msg })

describe('ROS 网关帧级 RBAC 与急停安全策略', () => {
  it('未登录会话一律拒绝所有帧', () => {
    expect(isAllowedRosFrame(null, { op: 'subscribe', topic: '/odom' }, {}).allow).toBe(false)
  })

  it('viewer 允许只读订阅与 /rosapi 查询，拒绝一切写话题与绕过服务', () => {
    expect(isAllowedRosFrame(viewer, { op: 'subscribe', topic: '/map' }, {}).allow).toBe(true)
    expect(isAllowedRosFrame(viewer, { op: 'unsubscribe', topic: '/map' }, {}).allow).toBe(true)
    expect(isAllowedRosFrame(viewer, { op: 'call_service', service: '/rosapi/topics' }, {}).allow).toBe(true)
    // roslib 的 getTopics 内部服务名不带前导斜杠（'rosapi/topics'），同样放行
    expect(isAllowedRosFrame(viewer, { op: 'call_service', service: 'rosapi/topics' }, {}).allow).toBe(true)
    expect(isAllowedRosFrame(viewer, { op: 'call_service', service: 'rosapi/get_time' }, {}).allow).toBe(true)
    expect(isAllowedRosFrame(viewer, pub('/cmd_vel', { linear: { x: 0.5 }, angular: { z: 0 } }), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/inspection_cmd', { data: '{"cmd":"start"}' }), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, { op: 'advertise', topic: '/cmd_vel' }, {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/waypoint_user_path', { poses: [] }), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/goal_pose', {}), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/ugv/gz_cmd_vel', {}), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/follow/lock', { data: [1, 2] }), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/map_convert_cmd', { data: '{"cmd":"save_map"}' }), {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, { op: 'call_service', service: '/slam_toolbox/save_map' }, {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, { op: 'advertise_service', service: '/fake' }, {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, { op: 'send_action_goal', action: '/navigate_to_pose' }, {}).allow).toBe(false)
    expect(isAllowedRosFrame(viewer, pub('/odom', {}), {}).allow).toBe(false)
  })

  it('手控速度在非急停放行、急停时只放行零速度；非标准速度别名同样受权限约束', () => {
    const cmd = pub('/cmd_vel', { linear: { x: 0.6, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.2 } })
    const zero = pub('/cmd_vel', { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } })
    expect(isAllowedRosFrame(operator, cmd, { isEstopActive: () => false }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, cmd, { isEstopActive: () => true }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, zero, { isEstopActive: () => true }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/cmd_vel_teleop', { linear: { x: 0.5 }, angular: { z: 0 } }), { isEstopActive: () => false }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/twist_mux/input/teleop', { linear: { x: 0.5 } }), { isEstopActive: () => true }).allow).toBe(false)
    expect(isAllowedRosFrame(admin, cmd, { isEstopActive: () => false }).allow).toBe(true)
  })

  it('急停触发允许，但急停锁未在后端解除前禁止经 WS 直发 false 解锁', () => {
    expect(isAllowedRosFrame(operator, pub('/safety_status', { data: true }), { isEstopActive: () => false }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/safety_status', { data: true }), { isEstopActive: () => true }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/safety_status', { data: false }), { isEstopActive: () => true }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, pub('/safety_status', { data: false }), { isEstopActive: () => false }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/emergency_stop', { data: false }), { isEstopActive: () => true }).allow).toBe(false)
  })

  it('巡检启动需要 task:manage 且非急停；保存栅格地图需要 control:manual', () => {
    expect(isAllowedRosFrame(operator, pub('/inspection_cmd', { data: '{"cmd":"start"}' }), { isEstopActive: () => true }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, pub('/inspection_cmd', { data: '{"cmd":"start"}' }), { isEstopActive: () => false }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/inspection_cmd', { data: '{"cmd":"stop"}' }), { isEstopActive: () => true }).allow).toBe(true)
    const opNoTask = { role: 'x', permissions: ['control:manual'] }
    expect(isAllowedRosFrame(opNoTask, pub('/inspection_cmd', { data: '{"cmd":"start"}' }), { isEstopActive: () => false }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, pub('/map_convert_cmd', { data: '{"cmd":"save_map"}' }), { isEstopActive: () => false }).allow).toBe(true)
  })

  it('初始定位与旧地图编辑话题仅在显式开启的上下文放行', () => {
    expect(isAllowedRosFrame(operator, pub('/initialpose', {}), { allowInitialPoseTopic: false }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, pub('/initialpose', {}), { allowInitialPoseTopic: true }).allow).toBe(true)
    expect(isAllowedRosFrame(operator, pub('/map_editor/update', { data: '{}' }), { allowLegacyMapEditorTopic: false }).allow).toBe(false)
    expect(isAllowedRosFrame(operator, pub('/map_editor/update', { data: '{}' }), { allowLegacyMapEditorTopic: true }).allow).toBe(true)
  })
})
