import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { metersToGeo } from './planner.js'

export const ROLE_PERMISSIONS = {
  admin: ['*:*:*'],
  operator: ['monitor:view', 'control:manual', 'task:manage', 'alarm:ack', 'history:view', 'history:export'],
  viewer: ['monitor:view', 'history:view'],
}

export function readJson(file, fallback) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    console.warn(`[store] 读取 ${file} 失败，使用默认值:`, e.message)
  }
  return fallback
}

export function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  } catch (e) {
    console.warn(`[store] 写入 ${file} 失败:`, e.message)
  }
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, passwordHash: crypto.scryptSync(String(password), salt, 64).toString('hex') }
}

export function verifyPassword(password, user) {
  if (!user || !user.passwordHash || !user.salt) return false
  const actual = crypto.scryptSync(String(password), user.salt, 64)
  const expected = Buffer.from(user.passwordHash, 'hex')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

export function formatTime(ts) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const fileOf = (name) => path.join(dataDir, name)

  const usersFile = fileOf('users.json')
  let users = readJson(usersFile, null)
  if (!Array.isArray(users) || users.length === 0) {
    const seedAccounts = [
      { userId: 1, username: 'admin', password: 'admin123', nickName: '系统管理员', role: 'admin' },
      { userId: 2, username: 'operator', password: 'operator123', nickName: '操作员', role: 'operator' },
      { userId: 3, username: 'viewer', password: 'viewer123', nickName: '查看员', role: 'viewer' },
    ]
    users = seedAccounts.map(({ password, ...u }) => ({ ...u, ...hashPassword(password) }))
    writeJson(usersFile, users)
  }

  const seedNode = (id, type, params) => ({ id, type, params, expanded: true })
  const defaultTemplates = [
    {
      id: 1,
      code: 'TPL_DEMO_001',
      name: 'A点→避障→B点→停车→拍照',
      navigationMapId: 1,
      sourcePoint: 'A(充电/出发区)',
      destPoint: 'B(北侧巡检点)',
      priority: 1,
      enabled: true,
      remark: '内置演示模板：A点出发、避障绕行、B点到达、停车制动并定点拍照',
      steps: [
        seedNode('tn_seed_1', 'nav', { pathType: 'single', x: -3, y: -3, yaw: 0, waypoints: [{ x: -3, y: -3, yaw: 0 }], label: 'A(充电/出发区)' }),
        seedNode('tn_seed_2', 'avoid', { x: 3, y: 2, offset: 3 }),
        seedNode('tn_seed_3', 'nav', { pathType: 'single', x: 5, y: 3, yaw: 0, waypoints: [{ x: 5, y: 3, yaw: 0 }], label: 'B(北侧巡检点)' }),
        seedNode('tn_seed_4', 'park', {}),
        seedNode('tn_seed_5', 'photo', { camera: 'front' }),
      ],
    },
    {
      id: 2,
      code: 'TPL_PATROL_002',
      name: '园区日常定点巡检',
      navigationMapId: 1,
      sourcePoint: 'A(充电/出发区)',
      destPoint: 'C(西侧巡检点)',
      priority: 2,
      enabled: true,
      remark: '多点巡检并在中途定点等待观察',
      steps: [
        seedNode('tn_seed_6', 'nav', { pathType: 'single', x: -4, y: 2, yaw: 0, waypoints: [{ x: -4, y: 2, yaw: 0 }] }),
        seedNode('tn_seed_7', 'wait', { duration: 3 }),
        seedNode('tn_seed_8', 'nav', { pathType: 'single', x: -1, y: 4, yaw: 0, waypoints: [{ x: -1, y: 4, yaw: 0 }] }),
        seedNode('tn_seed_9', 'photo', { camera: 'left' }),
      ],
    },
    {
      id: 3,
      code: 'TPL_CHARGE_003',
      name: '低电回充补能流程',
      navigationMapId: 1,
      sourcePoint: 'B(北侧巡检点)',
      destPoint: 'A(充电/出发区)',
      priority: 3,
      enabled: true,
      remark: '自动返回充电区并对接补能',
      steps: [
        seedNode('tn_seed_10', 'nav', { pathType: 'single', x: -1, y: -5, yaw: 0, waypoints: [{ x: -1, y: -5, yaw: 0 }] }),
        seedNode('tn_seed_11', 'charge', {}),
        seedNode('tn_seed_12', 'park', {}),
      ],
    },
  ]
  const nowStr = formatTime(Date.now())
  for (const t of defaultTemplates) {
    t.createTime = nowStr
    t.updateTime = nowStr
  }
  const templatesFile = fileOf('templates.json')
  let templates = readJson(templatesFile, null)
  if (!Array.isArray(templates)) {
    templates = defaultTemplates
    writeJson(templatesFile, templates)
  }

  const defaultRules = [
    { key: 'offline', type: 'offline', label: '设备离线', enabled: true, threshold: 3000, unit: 'ms', severity: 'ERROR' },
    { key: 'low_battery', type: 'low_battery', label: '电量低', enabled: true, threshold: 20, unit: '%', severity: 'WARN' },
    { key: 'overspeed', type: 'overspeed', label: '车速超限', enabled: true, threshold: 12, unit: 'km/h', severity: 'WARN' },
    { key: 'obstacle_near', type: 'obstacle_near', label: '障碍物距离过近', enabled: true, threshold: 0.8, unit: 'm', severity: 'ERROR' },
    { key: 'loc_lost', type: 'loc_lost', label: '定位丢失', enabled: true, threshold: 0, unit: '', severity: 'ERROR' },
    { key: 'sensor_anomaly', type: 'sensor_anomaly', label: '传感器数据异常', enabled: true, threshold: 50, unit: '℃', severity: 'WARN' },
  ]
  const rulesFile = fileOf('rules.json')
  let rules = readJson(rulesFile, null)
  if (!Array.isArray(rules) || rules.length === 0) {
    rules = defaultRules
    writeJson(rulesFile, rules)
  }

  const alarmsFile = fileOf('alarms.json')
  let alarms = readJson(alarmsFile, null)
  if (!Array.isArray(alarms)) {
    const now = Date.now()
    const seedDefs = [
      ['low_battery', '电量低', 'WARN', 18.4, 20, '%', false, 12],
      ['obstacle_near', '障碍物距离过近', 'ERROR', 0.62, 0.8, 'm', false, 19],
      ['overspeed', '车速超限', 'WARN', 13.6, 12, 'km/h', true, 26],
      ['offline', '设备离线', 'ERROR', 4200, 3000, 'ms', true, 33],
      ['loc_lost', '定位丢失', 'ERROR', 1, 0, '', true, 41],
      ['sensor_anomaly', '传感器数据异常', 'WARN', 76.8, 50, '℃', true, 52],
    ]
    alarms = seedDefs.map(([type, label, severity, triggerValue, threshold, unit, acked, minAgo], i) => {
      const ts = now - minAgo * 60 * 1000
      return {
        alarmId: `ALM-SEED-${1001 + i}`,
        type,
        category: label,
        severity,
        title: `${label}告警`,
        message: `${label}：触发值 ${triggerValue}${unit}（阈值 ${threshold}${unit}）`,
        triggerValue,
        threshold,
        unit,
        vehicleName: 'UGV-01 巡检无人车',
        acked,
        createdAt: new Date(ts).toISOString(),
        timestamp: ts,
        recovered: true,
      }
    })
    writeJson(alarmsFile, alarms)
  }

  const logsFile = fileOf('logs.json')
  let logs = readJson(logsFile, null)
  if (!Array.isArray(logs)) {
    logs = [
      { id: 'LOG-SEED-1', time: nowStr, ts: Date.now() - 3600000, username: 'admin', role: 'admin', commandType: 'system_init', params: {}, result: 'success', message: '模拟车端与后端服务初始化完成' },
    ]
    writeJson(logsFile, logs)
  }

  return {
    dataDir,
    getUsers: () => users,
    saveUsers: () => writeJson(usersFile, users),
    getTemplates: () => templates,
    saveTemplates: () => writeJson(templatesFile, templates),
    getRules: () => rules,
    saveRules: (next) => {
      rules = next
      writeJson(rulesFile, rules)
    },
    getAlarms: () => alarms,
    saveAlarms: () => writeJson(alarmsFile, alarms.slice(0, 1000)),
    getLogs: () => logs,
    addLog: (entry) => {
      logs.unshift(entry)
      if (logs.length > 1000) logs.length = 1000
      writeJson(logsFile, logs)
    },
  }
}

export function buildPrefillHistory(now = Date.now()) {
  const count = 1350 // 45 分钟 * 每 2 秒一帧
  const stepMs = 2000
  const startTs = now - 45 * 60 * 1000
  const trajectory = []
  const sensors = []
  // 40m x 30m 矩形闭环，4 圈
  const corners = [
    [-20, -15],
    [20, -15],
    [20, 15],
    [-20, 15],
    [-20, -15],
  ]
  const segLens = [40, 30, 40, 30]
  const perimeter = 140
  const laps = 4
  let prevX = -20
  let prevY = -15

  for (let i = 0; i < count; i++) {
    const ts = startTs + i * stepMs
    const frac = i / count
    let s = (frac * perimeter * laps) % perimeter
    let seg = 0
    while (seg < 3 && s > segLens[seg]) {
      s -= segLens[seg]
      seg++
    }
    const tSeg = s / segLens[seg]
    const x0 = corners[seg][0] + (corners[seg + 1][0] - corners[seg][0]) * tSeg
    const y0 = corners[seg][1] + (corners[seg + 1][1] - corners[seg][1]) * tSeg

    const source = frac < 0.34 || (frac >= 0.58 && frac < 0.76) ? 'normal' : frac < 0.58 ? 'alarm' : 'manual'
    const wiggle = source === 'manual' ? Math.sin(i * 0.35) * 1.2 : Math.sin(i * 0.05) * 0.2
    const x = x0 + wiggle
    const y = y0 + wiggle * 0.6
    const dx = x - prevX
    const dy = y - prevY
    const theta = Math.hypot(dx, dy) > 0.005 ? Math.atan2(dy, dx) : 0
    prevX = x
    prevY = y
    const heading = ((90 - (theta * 180) / Math.PI) % 360 + 360) % 360
    const speedKmh = Math.round((2.4 + 1.2 * Math.sin(i * 0.11)) * 10) / 10
    const battery = Math.round((86 - 2.2 * frac + 0.3 * Math.sin(i * 0.07)) * 10) / 10
    const geo = metersToGeo(x, y)

    trajectory.push({
      ts,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      lat: geo.lat,
      lng: geo.lng,
      heading: Math.round(heading * 10) / 10,
      speedKmh,
      battery,
      mode: source === 'manual' ? 'MANUAL' : 'AUTO',
      source,
    })
    const obstacleDistance = Math.round((1.6 + Math.abs(Math.sin(i * 0.13)) * 6) * 100) / 100
    sensors.push({
      ts,
      imu: {
        ax: Number((0.08 * Math.sin(i * 0.2)).toFixed(3)),
        ay: Number((0.06 * Math.cos(i * 0.17)).toFixed(3)),
        az: 9.81,
        gx: 0,
        gy: 0,
        gz: Number((0.05 * Math.sin(i * 0.09)).toFixed(3)),
      },
      env: {
        temperature: Number((24.2 + 0.7 * Math.sin(i * 0.02)).toFixed(2)),
        humidity: Number((46 + 2 * Math.cos(i * 0.015)).toFixed(1)),
        pressure: Number((1013.2 + 0.6 * Math.sin(i * 0.01)).toFixed(2)),
      },
      radar: obstacleDistance,
      ultrasonic: Number(Math.max(0.3, obstacleDistance - 0.12).toFixed(2)),
      obstacleDistance,
    })
  }
  return { trajectory, sensors }
}
