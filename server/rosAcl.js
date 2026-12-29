// 浏览器 ROS 网关帧级访问控制（纯函数）：按会话权限与后端急停锁判定每条 rosbridge v2 帧是否放行
const CMD_VEL_TOPICS = new Set(['/cmd_vel', '/twist_mux/input/teleop'])
const INSPECTION_TOPICS = new Set(['/inspection_cmd', '/waypoint_user_path'])

function hasPerm(session, perm) {
  const perms = session?.permissions
  if (!Array.isArray(perms)) return false
  return perms.includes('*:*:*') || perms.includes(perm)
}

function isZeroTwist(msg) {
  const linear = Number(msg?.linear?.x ?? msg?.twist?.linear?.x ?? 0)
  const angular = Number(msg?.angular?.z ?? msg?.twist?.angular?.z ?? 0)
  return Number.isFinite(linear) && Number.isFinite(angular) && Math.abs(linear) < 1e-6 && Math.abs(angular) < 1e-6
}

function parseStringCmd(msg) {
  if (typeof msg?.data !== 'string') return null
  try { return JSON.parse(msg.data) } catch { return null }
}

function checkTopicFrame(session, topic, op, msg, estop, ctx) {
  if (typeof topic !== 'string' || !topic.startsWith('/')) return { allow: false, reason: '非法话题名' }

  const isCmdVel = CMD_VEL_TOPICS.has(topic) || topic.startsWith('/cmd_vel_')
  if (isCmdVel) {
    if (!hasPerm(session, 'control:manual')) return { allow: false, reason: '无手动控制权限 control:manual' }
    if (op === 'publish' && estop && !isZeroTwist(msg)) return { allow: false, reason: '急停锁定期间禁止非零速度指令' }
    return { allow: true, reason: '' }
  }

  if (topic === '/safety_status' || topic === '/emergency_stop') {
    if (!hasPerm(session, 'control:manual')) return { allow: false, reason: '无急停控制权限 control:manual' }
    if (op === 'publish' && msg?.data !== true && estop) {
      return { allow: false, reason: '急停锁定期间须先通过后端 /api/control/estop/release 解除锁定' }
    }
    return { allow: true, reason: '' }
  }

  if (INSPECTION_TOPICS.has(topic)) {
    if (!hasPerm(session, 'task:manage')) return { allow: false, reason: '无任务管理权限 task:manage' }
    if (op === 'publish' && topic === '/inspection_cmd') {
      const cmd = parseStringCmd(msg)?.cmd ?? String(msg?.data || '').trim().toLowerCase()
      if ((cmd === 'start' || cmd === 'resume') && estop) return { allow: false, reason: '急停锁定期间禁止启动巡检' }
    }
    return { allow: true, reason: '' }
  }

  if (topic === '/map_convert_cmd') {
    if (!hasPerm(session, 'control:manual')) return { allow: false, reason: '无地图保存权限 control:manual' }
    return { allow: true, reason: '' }
  }

  if (topic === '/initialpose') {
    if (!ctx.allowInitialPoseTopic) return { allow: false, reason: '当前模式不支持手动初始定位' }
    if (!hasPerm(session, 'control:manual')) return { allow: false, reason: '无控制权限 control:manual' }
    return { allow: true, reason: '' }
  }

  if (topic === '/map_editor/update') {
    if (!ctx.allowLegacyMapEditorTopic) return { allow: false, reason: '地图标注请通过后端接口保存' }
    if (!hasPerm(session, 'control:manual')) return { allow: false, reason: '无地图编辑权限 control:manual' }
    return { allow: true, reason: '' }
  }

  return { allow: false, reason: `禁止浏览器直接发布话题 ${topic}` }
}

export function isAllowedRosFrame(session, frame, ctx = {}) {
  if (!session) return { allow: false, reason: '未登录或登录状态已失效' }
  if (!frame || typeof frame !== 'object' || Array.isArray(frame) || typeof frame.op !== 'string') {
    return { allow: false, reason: '非法 rosbridge 帧格式' }
  }
  const estop = typeof ctx.isEstopActive === 'function' ? !!ctx.isEstopActive() : false

  switch (frame.op) {
    case 'subscribe':
    case 'unsubscribe':
      return { allow: true, reason: '' }
    case 'call_service': {
      const rawSvc = typeof frame.service === 'string' ? frame.service : ''
      const svc = rawSvc.startsWith('/') ? rawSvc : `/${rawSvc}`
      if (svc.startsWith('/rosapi/')) return { allow: true, reason: '' }
      return { allow: false, reason: `禁止浏览器直接调用服务 ${rawSvc}（仅放行 /rosapi 只读查询）` }
    }
    case 'publish':
    case 'advertise':
    case 'unadvertise':
      return checkTopicFrame(session, frame.topic, frame.op, frame.msg, estop, ctx)
    default:
      return { allow: false, reason: `禁止的操作类型 ${frame.op}` }
  }
}
