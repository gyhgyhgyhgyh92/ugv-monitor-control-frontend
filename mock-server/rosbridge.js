import { WebSocketServer, WebSocket } from 'ws'

export const TOPIC_TYPES = {
  '/robot_pose': 'geometry_msgs/msg/PoseStamped',
  '/odom': 'nav_msgs/msg/Odometry',
  '/amcl_pose': 'geometry_msgs/msg/PoseWithCovarianceStamped',
  '/battery_state': 'sensor_msgs/msg/BatteryState',
  '/robot_mode': 'std_msgs/msg/String',
  '/map': 'nav_msgs/msg/OccupancyGrid',
  '/map_bridge': 'nav_msgs/msg/OccupancyGrid',
  '/scan': 'sensor_msgs/msg/LaserScan',
  '/points2': 'sensor_msgs/msg/PointCloud2',
  '/plan': 'nav_msgs/msg/Path',
  '/global_plan': 'nav_msgs/msg/Path',
  '/local_plan': 'nav_msgs/msg/Path',
  '/rosout': 'rcl_interfaces/msg/Log',
  '/safety_status': 'std_msgs/msg/Bool',
  '/emergency_stop': 'std_msgs/msg/Bool',
  '/cmd_vel': 'geometry_msgs/msg/Twist',
  '/cmd_vel_teleop': 'geometry_msgs/msg/Twist',
  '/initialpose': 'geometry_msgs/msg/PoseWithCovarianceStamped',
  '/goal_pose': 'geometry_msgs/msg/PoseStamped',
  '/task_chain/command': 'std_msgs/msg/String',
  '/task_chain/status': 'std_msgs/msg/String',
  '/inspection_cmd': 'std_msgs/msg/String',
  '/inspection_status': 'std_msgs/msg/String',
  '/waypoint_user_path': 'geometry_msgs/msg/PoseArray',
  '/waypoints_json': 'std_msgs/msg/String',
  '/map_convert_cmd': 'std_msgs/msg/String',
  '/map_convert_status': 'std_msgs/msg/String',
  '/map_editor/update': 'std_msgs/msg/String',
  '/cruise_cmd': 'std_msgs/msg/Bool',
  '/gps/fix': 'sensor_msgs/msg/NavSatFix',
  '/imu/data': 'sensor_msgs/msg/Imu',
  '/radar/range': 'sensor_msgs/msg/Range',
  '/ultrasonic/range': 'sensor_msgs/msg/Range',
  '/env/temperature': 'sensor_msgs/msg/Temperature',
  '/env/humidity': 'std_msgs/msg/Float32',
  '/env/pressure': 'std_msgs/msg/Float32',
  '/vehicle/telemetry': 'std_msgs/msg/String',
  '/yolo_detections': 'std_msgs/msg/String',
  '/follow/roi': 'sensor_msgs/msg/RegionOfInterest',
  '/follow/lock': 'std_msgs/msg/Int32MultiArray',
  '/camera/image_raw': 'sensor_msgs/msg/Image',
  '/camera/image_raw/compressed': 'sensor_msgs/msg/CompressedImage',
}

function normalizeArgs(args) {
  if (typeof args === 'string') {
    try {
      return normalizeArgs(JSON.parse(args))
    } catch {
      return { topic: args, value: args }
    }
  }
  if (Array.isArray(args)) {
    if (args.length === 1 && typeof args[0] === 'object' && args[0] !== null) return args[0]
    return { args }
  }
  return args && typeof args === 'object' ? args : {}
}

export class RosbridgeHub {
  constructor() {
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false })
    this.clients = new Map() // ws -> { subs: Map<subKey, {topic, throttleRate, lastSent}> }
    this.lastMessages = new Map()
    this.advertisedTypes = new Map()
    this.onPublish = null // (topic, msg, ws) => void
    this.onSubscribe = null // (topic) => void
    this.authorize = null // 可选网关 ACL：(ws, msg) => { allow, reason }；仅对 /api/rosbridge 连接生效
    this.lastHeartbeatAt = Date.now()

    this.wss.on('connection', (ws) => {
      const client = { subs: new Map(), lastSeen: Date.now() }
      this.clients.set(ws, client)
      ws.on('message', (raw) => {
        client.lastSeen = Date.now()
        this.lastHeartbeatAt = Date.now()
        let msg
        try {
          msg = JSON.parse(raw.toString())
        } catch {
          return
        }
        this.handleMessage(ws, client, msg)
      })
      const cleanup = () => this.clients.delete(ws)
      ws.on('close', cleanup)
      ws.on('error', cleanup)
    })
  }

  handleUpgrade(req, socket, head, gatewayAuth = false) {
    const isGateway = gatewayAuth === true
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      ws._gatewayAuthEnabled = isGateway && typeof this.authorize === 'function'
      if (isGateway) {
        try { ws._authToken = new URL(req.url || '/', 'http://localhost').searchParams.get('token') || '' } catch { ws._authToken = '' }
      }
      this.wss.emit('connection', ws, req)
    })
  }

  handleMessage(ws, client, msg) {
    if (!msg || typeof msg.op !== 'string') return
    if (ws._gatewayAuthEnabled && typeof this.authorize === 'function' && msg.op !== 'ping') {
      const verdict = this.authorize(ws, msg)
      if (verdict && !verdict.allow) {
        if (ws.readyState === WebSocket.OPEN) {
          if (msg.op === 'call_service' && msg.id) {
            ws.send(JSON.stringify({ op: 'service_response', service: msg.service, id: msg.id, result: false, values: `403 ${verdict.reason || '无权限'}` }))
          }
          ws.send(JSON.stringify({ op: 'status', level: 'error', msg: `403 ${verdict.reason || '无权限'}`, ...(msg.id ? { id: msg.id } : {}) }))
        }
        return
      }
    }
    switch (msg.op) {
      case 'subscribe': {
        if (!msg.topic) return
        const subKey = msg.id ? String(msg.id) : String(msg.topic)
        client.subs.set(subKey, {
          topic: String(msg.topic),
          throttleRate: Math.max(0, Number(msg.throttle_rate) || 0),
          lastSent: 0,
        })
        this.lastHeartbeatAt = Date.now()
        this.onSubscribe?.(String(msg.topic))
        // latched 行为：新订阅立即补发最近一帧，保证页面立刻有地图/位姿/状态
        const cached = this.lastMessages.get(String(msg.topic))
        if (cached !== undefined && ws.readyState === WebSocket.OPEN) {
          const sub = client.subs.get(subKey)
          if (sub) sub.lastSent = Date.now()
          ws.send(JSON.stringify({ op: 'publish', topic: String(msg.topic), msg: cached }))
        }
        break
      }
      case 'unsubscribe': {
        for (const [key, sub] of client.subs) {
          if ((msg.id && key === String(msg.id)) || (msg.topic && sub.topic === msg.topic)) {
            client.subs.delete(key)
          }
        }
        break
      }
      case 'advertise':
        if (msg.topic) this.advertisedTypes.set(String(msg.topic), msg.type || 'std_msgs/msg/String')
        break
      case 'unadvertise':
        if (msg.topic) this.advertisedTypes.delete(String(msg.topic))
        break
      case 'publish': {
        if (!msg.topic) return
        const topic = String(msg.topic)
        this.onPublish?.(topic, msg.msg, ws)
        // 转发给所有订阅了该话题的客户端（含发送方自身订阅，幂等处理无副作用）
        this.sendToTopic(topic, msg.msg, true, false)
        break
      }
      case 'call_service': {
        const values = this.handleService(String(msg.service || ''), normalizeArgs(msg.args))
        const resp = {
          op: 'service_response',
          service: msg.service,
          values,
          result: true,
          id: msg.id,
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(resp))
        break
      }
      case 'ping':
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'pong', id: msg.id }))
        break
      default:
        break
    }
  }

  handleService(service, args) {
    const name = service.startsWith('/') ? service.slice(1) : service
    switch (name) {
      case 'rosapi/topics': {
        const types = { ...TOPIC_TYPES, ...Object.fromEntries(this.advertisedTypes) }
        const topics = Object.keys(types)
        return { topics, types: topics.map((t) => types[t]) }
      }
      case 'rosapi/topic_type': {
        const topic = String(args.topic || args.topic_name || (Array.isArray(args.args) ? args.args[0] : '') || '')
        const type = this.advertisedTypes.get(topic) || TOPIC_TYPES[topic] || ''
        return { type }
      }
      case 'rosapi/get_time': {
        const now = Date.now()
        return { time: { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1000000 } }
      }
      case 'rosapi/nodes':
        return { nodes: ['/ugv_sim', '/mock_controller'] }
      case 'rosapi/services':
        return { services: ['/rosapi/topics', '/rosapi/get_time', '/rosapi/topic_type', '/save_map', '/start_mapping'] }
      case 'rosapi/publishers':
        return { publishers: ['/ugv_sim'] }
      case 'rosapi/subscribers':
        return { subscribers: ['/ugv_sim'] }
      case 'rosapi/topics_for_type': {
        const type = String(args.type || '')
        const topics = Object.entries(TOPIC_TYPES).filter(([, t]) => t === type).map(([k]) => k)
        return { topics }
      }
      default:
        return { success: true, message: 'mock service executed', ok: true }
    }
  }

  sendToTopic(topic, msg, force = false, cache = true) {
    if (cache) this.lastMessages.set(topic, msg)
    const now = Date.now()
    const payload = JSON.stringify({ op: 'publish', topic, msg })
    for (const [ws, client] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue
      let shouldSend = false
      for (const sub of client.subs.values()) {
        if (sub.topic !== topic) continue
        if (!force && sub.throttleRate > 0 && now - sub.lastSent < sub.throttleRate) continue
        sub.lastSent = now
        shouldSend = true
      }
      if (shouldSend) ws.send(payload)
    }
  }

  publish(topic, msg, options = {}) {
    this.sendToTopic(topic, msg, !!options.force, true)
  }

  subscriberCount(topic) {
    let count = 0
    for (const [ws, client] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue
      for (const sub of client.subs.values()) {
        if (sub.topic === topic) count++
      }
    }
    return count
  }

  get clientCount() {
    let n = 0
    for (const ws of this.clients.keys()) if (ws.readyState === WebSocket.OPEN) n++
    return n
  }

  terminateAll() {
    for (const ws of this.clients.keys()) {
      try {
        ws.terminate()
      } catch {
        // ignore
      }
    }
  }

  close() {
    this.terminateAll()
    try {
      this.wss.close()
    } catch {
      // ignore
    }
  }
}
