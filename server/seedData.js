// 出厂初始化常量：仅包含登录账号、默认告警阈值规则与 3 个出厂任务模板；绝不包含任何历史、告警、日志预填数据。

export const ROLE_PERMISSIONS = {
  admin: ['*:*:*'],
  operator: ['monitor:view', 'control:manual', 'task:manage', 'alarm:ack', 'history:view', 'history:export'],
  viewer: ['monitor:view', 'history:view'],
}

export const DEFAULT_SEED_ACCOUNTS = [
  { userId: 1, username: 'admin', password: 'admin123', nickName: '系统管理员', role: 'admin' },
  { userId: 2, username: 'operator', password: 'operator123', nickName: '操作员', role: 'operator' },
  { userId: 3, username: 'viewer', password: 'viewer123', nickName: '查看员', role: 'viewer' },
]

export const DEFAULT_RULES = [
  { key: 'offline', type: 'offline', label: '设备离线', enabled: true, threshold: 3000, unit: 'ms', severity: 'ERROR' },
  { key: 'low_battery', type: 'low_battery', label: '电量低', enabled: true, threshold: 20, unit: '%', severity: 'WARN' },
  { key: 'overspeed', type: 'overspeed', label: '车速超限', enabled: true, threshold: 12, unit: 'km/h', severity: 'WARN' },
  { key: 'obstacle_near', type: 'obstacle_near', label: '障碍物距离过近', enabled: true, threshold: 0.8, unit: 'm', severity: 'ERROR' },
  { key: 'loc_lost', type: 'loc_lost', label: '定位丢失', enabled: true, threshold: 0, unit: '', severity: 'ERROR' },
  { key: 'sensor_anomaly', type: 'sensor_anomaly', label: '传感器数据异常', enabled: true, threshold: 50, unit: '℃', severity: 'WARN' },
]

export function formatTime(ts) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function buildDefaultTemplates(nowMs = Date.now()) {
  const seedNode = (id, type, params) => ({ id, type, params, expanded: true })
  const nowStr = formatTime(nowMs)
  return [
    {
      id: 1,
      code: 'TPL_DEMO_001',
      name: 'A点→避障→B点→停车→拍照',
      navigationMapId: 1,
      sourcePoint: 'A(出发区)',
      destPoint: 'B(西北侧巡检点)',
      priority: 1,
      enabled: true,
      remark: '出厂模板：A点出发、避障绕行、B点到达、停车制动并定点拍照',
      // 导航坐标均为场地世界系米制坐标；走西侧无障碍走廊，避障终点圆盘任意点到 B 直线净距均 >1.8m（不受进入 A 时航向影响）
      steps: [
        seedNode('tn_seed_1', 'nav', { pathType: 'single', x: -5, y: -3, yaw: 0, waypoints: [{ x: -5, y: -3, yaw: 0 }], label: 'A(出发区)' }),
        seedNode('tn_seed_2', 'avoid', { offset: 1.5 }),
        seedNode('tn_seed_3', 'nav', { pathType: 'single', x: -4, y: 3, yaw: 0, waypoints: [{ x: -4, y: 3, yaw: 0 }], label: 'B(西北侧巡检点)' }),
        seedNode('tn_seed_4', 'park', {}),
        seedNode('tn_seed_5', 'photo', { camera: 'front' }),
      ],
      createTime: nowStr,
      updateTime: nowStr,
    },
    {
      id: 2,
      code: 'TPL_PATROL_002',
      name: '日常定点巡检',
      navigationMapId: 1,
      sourcePoint: 'A(出发区)',
      destPoint: 'C(西侧巡检点)',
      priority: 2,
      enabled: true,
      remark: '多点巡检并在中途定点等待观察',
      steps: [
        seedNode('tn_seed_6', 'nav', { pathType: 'single', x: -4, y: 2, yaw: 0, waypoints: [{ x: -4, y: 2, yaw: 0 }] }),
        seedNode('tn_seed_7', 'wait', { duration: 3 }),
        seedNode('tn_seed_8', 'nav', { pathType: 'single', x: -2.6, y: 4.8, yaw: 0, waypoints: [{ x: -2.6, y: 4.8, yaw: 0 }] }),
        seedNode('tn_seed_9', 'photo', { camera: 'front' }),
      ],
      createTime: nowStr,
      updateTime: nowStr,
    },
    {
      id: 3,
      code: 'TPL_CHARGE_003',
      name: '低电回充补能流程',
      navigationMapId: 1,
      sourcePoint: 'B(北侧巡检点)',
      destPoint: '充电补能区(-1,-5)',
      priority: 3,
      enabled: true,
      remark: '自动返回充电区并对接补能',
      steps: [
        seedNode('tn_seed_10', 'nav', { pathType: 'single', x: -1, y: -5, yaw: 0, waypoints: [{ x: -1, y: -5, yaw: 0 }] }),
        seedNode('tn_seed_11', 'charge', {}),
        seedNode('tn_seed_12', 'park', {}),
      ],
      createTime: nowStr,
      updateTime: nowStr,
    },
  ]
}
