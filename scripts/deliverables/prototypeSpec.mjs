// 原型 12 画板统一图元定义（HTML / SVG / draw.io / Figma 插件四端共用）
const NAVY = '#0F172A', NAVY2 = '#1E293B', BG = '#F1F5F9', CARD = '#FFFFFF', BORDER = '#E2E8F0'
const BLUE = '#2563EB', EPBLUE = '#409EFF', TEAL = '#0D9488', GREEN = '#16A34A', RED = '#EF4444', AMBER = '#D97706'
const TEXT = '#1E293B', MUTED = '#64748B', LTEXT = '#CBD5E1'

function R(x, y, w, h, fill = CARD, text = '', o = {}) {
  return {
    t: 'rect', x, y, w, h, fill, text,
    tc: o.tc || TEXT, fs: o.fs || 14, bold: !!o.bold,
    radius: o.radius ?? 6, stroke: o.stroke !== undefined ? o.stroke : (fill === CARD || fill === BG || fill === '#F8FAFC' ? BORDER : null),
    sw: o.sw || 1, align: o.align || 'center', link: o.link || null, note: o.note || null, name: o.name || (text ? String(text).slice(0, 16) : 'block'),
  }
}
function T(x, y, w, h, text, fs = 14, tc = TEXT, bold = false, align = 'left') {
  return { t: 'rect', x, y, w, h, fill: 'transparent', stroke: null, text, tc, fs, bold, radius: 0, align, name: text.slice(0, 14) }
}
function C(cx, cy, r, fill, text = '', o = {}) {
  return { t: 'circle', cx, cy, r, fill, text, tc: o.tc || '#FFFFFF', fs: o.fs || 13, stroke: o.stroke || '#FFFFFF', sw: o.sw || 2, name: o.name || text || 'point', link: o.link || null, note: o.note || null }
}
const btn = (x, y, w, h, text, type = 'default', o = {}) => {
  const styles = {
    default: [CARD, TEXT, BORDER], primary: [BLUE, '#FFFFFF', BLUE], success: ['#DCFCE7', GREEN, '#BBF7D0'],
    danger: [RED, '#FFFFFF', RED], dangerPlain: ['#FEF2F2', RED, '#FECACA'], warning: ['#FFFBEB', AMBER, '#FDE68A'], info: [BG, MUTED, BORDER], teal: [TEAL, '#FFFFFF', TEAL],
  }
  const [fill, tc, stroke] = styles[type] || styles.default
  return R(x, y, w, h, fill, text, { tc, stroke, fs: o.fs || 12, bold: o.bold, link: o.link, note: o.note, radius: 5, align: o.align || 'center' })
}
const input = (x, y, w, h, text) => R(x, y, w, h, '#F8FAFC', text, { fs: 12, tc: MUTED, align: 'left', stroke: '#CBD5E1' })
const tag = (x, y, w, text, kind = 'green') => {
  const m = { green: ['#DCFCE7', GREEN], red: ['#FEE2E2', RED], amber: ['#FEF3C7', AMBER], blue: ['#DBEAFE', BLUE], gray: ['#F1F5F9', MUTED] }
  const [f, c] = m[kind] || m.green
  return R(x, y, w, 24, f, text, { tc: c, fs: 11, stroke: null, radius: 12 })
}

function shell(title, activeMenu, body, { rightNote = '角色：admin（全权限）', allowedMenus = [0, 1, 2, 3, 4, 5] } = {}) {
  const allMenu = [
    ['实时监控', 'monitor-geo'], ['感知与视频', 'perception'], ['任务与手动控制', 'control'],
    ['告警与日志', 'alarms'], ['历史与回放', 'history'], ['用户与权限', 'users'],
  ]
  const menu = allMenu.map((m, i) => ({ m, i })).filter((x) => allowedMenus.includes(x.i)).map((x) => x.m)
  const p = [R(0, 0, 1440, 810, BG, '', { stroke: null }), R(0, 0, 208, 810, NAVY, '', { stroke: null }),
    R(20, 16, 38, 30, BLUE, 'UGV', { tc: '#FFFFFF', fs: 12, bold: true, radius: 5 }), T(66, 20, 138, 24, '无人车监控控制', 16, '#FFFFFF', true)]
  menu.forEach(([label, target], k) => {
    const i = allMenu.findIndex((m) => m[0] === label)
    const y = 72 + k * 52
    const active = i === activeMenu
    p.push(R(12, y, 184, 42, active ? BLUE : 'transparent', label, {
      tc: active ? '#FFFFFF' : LTEXT, fs: 14, bold: active, align: 'left', radius: 6, link: target, stroke: null,
      note: active ? '' : `跳转至「${label}」画板（真实系统按角色权限动态注册路由）`,
    }))
  })
  p.push(R(208, 0, 1232, 58, CARD, '', { stroke: null }), R(208, 58, 1232, 1, BORDER, '', { stroke: null }))
  p.push(T(234, 17, 240, 26, title, 17, TEXT, true))
  p.push(tag(488, 16, 48, '在线', 'green'), T(544, 18, 54, 22, '16 ms', 12, MUTED))
  p.push(btn(880, 14, 112, 30, '移动端画板', 'info', { link: 'mobile-monitor', note: '查看手机 375px 响应式布局原型' }))
  p.push(R(1008, 16, 100, 28, '#DBEAFE', '自动重连 ●', { tc: BLUE, fs: 11, note: '断连后按指数退避自动重连并显示重连进度横幅' }))
  p.push(btn(1120, 12, 82, 34, '急停', 'danger', {
    bold: true, note: '全站急停：最高优先级，立即下发停止并锁定控制；后端将移动指令拒绝为 HTTP 423，需「确认解锁」后恢复',
  }))
  p.push(T(1214, 18, 106, 24, rightNote.includes('viewer') ? '查看员 viewer' : '管理员 admin', 12, TEXT, true, 'center'), btn(1324, 14, 98, 30, '退出登录', 'default', { link: 'login' }))
  return p.concat(body)
}

function statCard(x, y, w, title, value, sub, accent = BLUE) {
  return [
    R(x, y, w, 100, CARD, '', { stroke: BORDER }),
    R(x, y, 4, 100, accent, '', { stroke: null, radius: 0 }),
    T(x + 18, y + 10, w - 28, 22, title, 12, MUTED),
    T(x + 18, y + 34, w - 28, 34, value, value.length > 16 ? 16 : value.length > 11 ? 19 : 22, TEXT, true),
    T(x + 18, y + 72, w - 28, 20, sub, 11, MUTED),
  ]
}

function buildBoards() {
  const boards = []

  // 0 登录页
  boards.push({
    id: 'login', title: '01 用户登录与三级角色说明', width: 1440, height: 810,
    desc: '登录页居中卡片展示账号、密码（掩码+显隐切换）、记住登录状态（仅保存访问令牌）与三类演示账号一键填入；点击登录或一键填入进入系统。',
    interactions: [
      ['一键填入 admin', '点击', '填入管理员账号密码', 'login'],
      ['登录按钮', '点击 / 密码框回车', '鉴权成功跳转「02 实时监控（地理地图）」，写入 Token', 'monitor-geo'],
      ['忘记勾选记住状态', '状态联动', '仅会话内保存 Token，刷新不保持；勾选则存 localStorage', 'login'],
    ],
    p: [
      R(0, 0, 1440, 810, '#0B1730', '', { stroke: null }),
      R(0, 0, 860, 810, NAVY, '', { stroke: null }),
      R(0, 780, 860, 6, TEAL, '', { stroke: null }),
      R(96, 128, 74, 46, BLUE, 'UGV', { tc: '#FFFFFF', fs: 20, bold: true }),
      T(96, 204, 680, 52, '无人车实时监控与任务控制前端系统', 32, '#FFFFFF', true),
      T(96, 272, 660, 34, 'Vue3 + TypeScript ｜ ROS2 Humble + Gazebo 物理仿真闭环', 18, '#7DD3FC'),
      T(96, 336, 660, 60, '融合 GNSS/IMU 定位、激光 SLAM 栅格、多传感器可视化与\nAI 任务编排，全部数据来自真实话题与物理执行器（零 Mock）。', 15, LTEXT),
      R(96, 440, 200, 46, NAVY2, '三级 RBAC 权限', { tc: '#5EEAD4', fs: 14, radius: 23, stroke: '#334155' }),
      R(312, 440, 200, 46, NAVY2, '六类物理告警', { tc: '#FCD34D', fs: 14, radius: 23, stroke: '#334155' }),
      R(528, 440, 210, 46, NAVY2, '毫秒级实时遥测', { tc: '#93C5FD', fs: 14, radius: 23, stroke: '#334155' }),
      T(96, 660, 660, 26, '32 学时本科课程设计 · 支持 PC / 平板 / 手机多端响应式访问', 14, '#94A3B8'),
      R(900, 78, 468, 654, CARD, '', { radius: 12, stroke: BORDER }),
      T(936, 106, 260, 32, '账号登录', 22, TEXT, true), tag(1252, 110, 96, '三级权限角色', 'blue'),
      T(936, 158, 200, 22, '登录账号', 13, TEXT, true), input(936, 184, 396, 42, 'admin'),
      T(936, 240, 200, 22, '登录密码', 13, TEXT, true), input(936, 266, 396, 42, '••••••••'),
      R(936, 324, 18, 18, BLUE, '✓', { tc: '#FFFFFF', fs: 12, radius: 3, stroke: BLUE }), T(962, 322, 140, 22, '记住登录状态', 13, TEXT), T(1100, 323, 232, 20, '仅保存访问令牌，不保存密码', 11, MUTED, false, 'right'),
      btn(936, 362, 396, 48, '登  录', 'primary', { fs: 16, bold: true, link: 'monitor-geo', note: '提交 /api/auth/login 获取 Token，路由守卫拉取 getInfo 后动态注册角色可访问路由' }),
      R(936, 432, 396, 1, BORDER, '', { stroke: null }),
      T(936, 446, 280, 22, '演示账号与权限说明（一键填入）', 13, TEXT, true),
      R(936, 480, 396, 66, '#F8FAFC', '', { radius: 6 }), T(950, 486, 240, 22, 'admin / admin123', 13, TEXT, true), tag(1250, 484, 70, '管理员', 'blue'), btn(1226, 514, 94, 26, '一键填入', 'default', { fs: 11, link: 'monitor-geo', note: '填入管理员账号并可直接登录，拥有全部 6 个菜单与用户管理权限' }),
      R(936, 556, 396, 66, '#F8FAFC', '', { radius: 6 }), T(950, 562, 260, 22, 'operator / operator123', 13, TEXT, true), tag(1250, 560, 70, '操作员', 'green'), btn(1226, 590, 94, 26, '一键填入', 'default', { fs: 11, link: 'monitor-geo', note: '操作员有监控/控制/任务/告警/历史权限，无「用户与权限」菜单，访问 /users 跳 403' }),
      R(936, 632, 396, 66, '#F8FAFC', '', { radius: 6 }), T(950, 638, 260, 22, 'viewer / viewer123', 13, TEXT, true), tag(1250, 636, 70, '查看员', 'gray'), btn(1226, 666, 94, 26, '一键填入', 'default', { fs: 11, link: 'forbidden-viewer', note: '查看员仅能监控/感知/告警/历史；直接访问 /control 将被路由守卫拦截进入 403 无权限页（演示页）' }),
    ],
  })

  // 0.5 无权限 403 画板（演示 RBAC 拦截，放画板末尾但这里先在中间定义对象引用顺序无关，按 id 查找）
  boards.push({
    id: 'forbidden-viewer', title: '01B 无权限拦截页（403）', width: 1440, height: 810,
    desc: '查看员（viewer）直接访问 /control 或 /users 时，由动态路由兜底守卫重定向到 /403；操作员访问 /users 同样进入此页。侧边栏仅显示该角色被授权菜单。',
    interactions: [['返回实时监控', '点击', '跳回查看员可访问的监控首页', 'monitor-geo'], ['退出登录', '点击', '清除 Token 与动态路由回登录页', 'login']],
    p: shell('无权限访问（403）', -1, [
      R(400, 170, 848, 500, CARD, '', { radius: 10 }),
      C(824, 290, 54, '#FEF3C7', '403', { tc: AMBER, fs: 24, stroke: '#FDE68A' }),
      T(480, 366, 688, 38, '抱歉，当前角色无权访问该功能页面', 24, TEXT, true, 'center'),
      T(480, 418, 688, 28, '权限来自登录角色与路由 meta.roles 双重校验，后端接口同样做 403 权限拦截。', 14, MUTED, false, 'center'),
      btn(694, 480, 260, 44, '返回实时监控', 'primary', { fs: 14, link: 'monitor-geo' }),
      btn(700, 548, 248, 36, '退出重新登录', 'default', { link: 'login' }),
    ], { rightNote: 'viewer', allowedMenus: [0, 1, 3, 4] }),
  })

  // 1 地理地图监控
  const mapBody = [
    ...statCard(228, 76, 284, 'GPS 定位（WGS-84）', '31.230353, 121.473690', '海拔 12.83 m · 卫星定位正常'),
    ...statCard(530, 76, 284, '实时车速', '0.00 km/h', '目标限速 ≤ 5.0 km/h', TEAL),
    ...statCard(832, 76, 284, '剩余电量', '57 %', '23.4 V ｜ <20% 标红告警', GREEN),
    ...statCard(1134, 76, 284, '运行模式', 'SIM 仿真', '可切换 手动 / 自动 / 仿真', BLUE),
    ...statCard(228, 188, 284, '网络状态与延迟', '在线 · 16 ms', 'rosbridge WS 已连接', GREEN),
    ...statCard(530, 188, 284, '系统负载（VM）', 'CPU 18%  内存 42%', '读取真实 /proc 与 meminfo', TEAL),
    ...statCard(832, 188, 284, '航向与坐标来源', '航向 87.0°', 'GNSS+IMU 融合 · SLAM 辅助'),
    ...statCard(1134, 188, 284, '当前任务摘要', '已完成 100%', '低电回充补能流程已完成', GREEN),
    R(228, 306, 864, 486, CARD), T(246, 318, 240, 24, '地图定位与轨迹监控', 15, TEXT, true),
    btn(594, 314, 86, 28, '地理地图', 'primary', { fs: 11 }), btn(684, 314, 206, 28, 'SLAM 工作台（主体原生）', 'default', { fs: 11, link: 'monitor-slam' }),
    input(246, 354, 236, 30, '轨迹开始时间  至  结束时间'), btn(490, 354, 74, 30, '筛选轨迹', 'default', { note: '按起止时间查询 /api/history/trajectory?from&to，仅渲染筛选区间轨迹' }), btn(572, 354, 74, 30, '实时轨迹', 'default', { note: '恢复实时轨迹流绘制' }),
    T(660, 360, 410, 20, '点数 8870 ｜ 绿:正常  红:告警  蓝:手动', 11, MUTED, false, 'right'),
    R(246, 394, 828, 376, '#E6F2EB', '', { radius: 4, stroke: '#D1E7DA' }),
    R(246, 516, 828, 46, '#FEF3C7', '', { stroke: null }), R(246, 536, 828, 2, '#F59E0B', '', { stroke: null }),
    R(410, 394, 34, 376, '#FFFFFF', '', { stroke: null }), R(690, 394, 42, 376, '#FFFFFF', '', { stroke: null }), R(246, 662, 828, 24, '#FFFFFF', '', { stroke: null }),
    R(500, 428, 92, 44, '#D1FAE5', '园区绿地', { fs: 11, tc: GREEN, stroke: null }), R(770, 610, 130, 36, '#D1FAE5', '世纪公园方向', { fs: 11, tc: GREEN, stroke: null }),
  ]
  // 轨迹点串
  const trackPts = []
  for (let i = 0; i <= 34; i++) {
    const t = i / 34
    const x = 330 + 490 * t
    const y = 600 - 180 * Math.sin(t * Math.PI) + 40 * t
    trackPts.push(C(x, y, 4.5, i > 12 && i < 20 ? RED : i > 26 ? BLUE : GREEN, '', { stroke: null, r: 4 }))
  }
  mapBody.push(...trackPts, C(820, 448, 13, BLUE, '', { stroke: '#FFFFFF', sw: 3, name: '车辆当前位置' }), tag(794, 414, 52, '车辆', 'blue'),
    T(250, 778, 600, 18, '高德在线瓦片（离线 WGS-84 ↔ GCJ-02 纠偏；无 Key 自动回退离线 Leaflet）', 11, MUTED))
  mapBody.push(
    R(1110, 306, 310, 236, CARD), T(1128, 320, 260, 24, '快捷任务下发', 15, TEXT, true),
    input(1128, 354, 274, 32, '模板：A点→避障→B点→停车→拍照 ▾'),
    btn(1128, 396, 132, 32, '一键下发任务', 'primary', { link: 'control', note: '将所选模板 steps 载入任务链并调用 /api/tasks/dispatch' }), btn(1270, 396, 132, 32, '模板库管理', 'info', { link: 'tpl' }),
    btn(1128, 440, 84, 30, '暂停', 'warning'), btn(1223, 440, 84, 30, '继续', 'success'), btn(1318, 440, 84, 30, '终止', 'dangerPlain'),
    T(1128, 486, 274, 44, '下发前校验任务权限、急停锁定状态与 rosbridge 连接；进度由车端回报。', 11, MUTED),
    R(1110, 556, 310, 236, CARD), T(1128, 570, 260, 24, '感知与连接摘要', 15, TEXT, true),
    T(1128, 608, 274, 24, '● 激光雷达点云 264 点（9.9 Hz）', 12, TEXT), T(1128, 640, 274, 24, '● 前视物理相机 MJPEG 在线', 12, TEXT),
    T(1128, 672, 274, 24, '● 后/左/右相机：未接入如实提示', 12, MUTED),
    btn(1128, 736, 274, 34, '进入感知与视频 →', 'primary', { link: 'perception' }),
  )
  boards.push({
    id: 'monitor-geo', title: '02 实时监控（地理地图与轨迹）', width: 1440, height: 810,
    desc: '实时监控首页展示 8 项核心状态卡（GPS、车速、电量、模式、网络、负载、航向、任务摘要）与高德/Leaflet 地图轨迹；支持轨迹时间筛选与模板快捷下发。',
    interactions: [
      ['SLAM 工作台（主体原生）', '点击 radio', '切换至 SLAM 栅格、激光点云与地图画笔视图（02→03）', 'monitor-slam'],
      ['侧边栏菜单', '点击', '按角色跳转对应模块画板', 'perception'],
      ['顶部「急停」', '点击', '二次确认或立即锁存急停，全站横幅提示并锁定移动指令（后端 423）', 'control'],
    ],
    p: shell('实时监控', 0, mapBody),
  })

  // 2 SLAM 工作台
  const slamBody = [
    R(228, 74, 864, 44, CARD, '电池 57%  24.2V   |   速度 0.0 km/h   |   延迟 16ms   |   模式 SIM', { fs: 12, align: 'left' }),
    btn(964, 80, 112, 32, '智能跟随', 'primary', { note: '打开框选跟随弹窗：基于前视相机蓝色目标像素分割 ROI 框选锁定，支持尾随/平行/环绕三模式闭环' }),
    R(228, 126, 864, 666, CARD), T(244, 136, 300, 24, 'SLAM 实时栅格地图与点云画布', 15, TEXT, true),
    btn(800, 132, 128, 30, '画笔修补地图', 'default', { note: '画笔修补结果写入独立 .pgm/.yaml 快照并发布 /map_edited 回显，绝不抢占 SLAM 实时 /map 话题' }), btn(936, 132, 140, 30, '保存栅格地图', 'primary', { note: '真实异步调用官方 /slam_toolbox/save_map 服务落盘 PGM/YAML（非假 done）' }),
    R(246, 176, 828, 594, '#F8FAFC', '', { stroke: '#CBD5E1' }),
  ]
  // 栅格墙框与障碍示意
  for (let i = 0; i < 12; i++) {
    slamBody.push(R(330 + i * 54, 236, 50, 22, '#475569', '', { stroke: null }), R(330 + i * 54, 680, 50, 22, '#475569', '', { stroke: null }))
  }
  for (let j = 0; j < 7; j++) {
    slamBody.push(R(330, 258 + j * 60, 22, 56, '#475569', '', { stroke: null }), R(934, 258 + j * 60, 22, 56, '#475569', '', { stroke: null }))
  }
  slamBody.push(
    R(560, 360, 44, 44, '#334155', '', { radius: 2 }), R(508, 590, 44, 44, '#334155', '', { radius: 2 }), R(828, 448, 44, 44, '#334155', '', { radius: 2 }),
    R(520, 470, 26, 26, '#1D4ED8', '', { radius: 2, note: '蓝色视觉目标块' }),
    C(520, 530, 12, BLUE, '', { sw: 3 }),
  )
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2
    slamBody.push(C(520 + Math.cos(a) * 92, 530 + Math.sin(a) * 70, 2.2, '#0EA5E9', '', { stroke: null }))
  }
  slamBody.push(
    T(262, 748, 420, 20, 'Canvas 绘制栅格 + 实时激光点云（点击画布发布导航点）', 11, MUTED),
    R(1110, 74, 310, 300, CARD), T(1128, 88, 260, 24, '建图与定位状态', 15, TEXT, true),
    T(1128, 126, 274, 26, '栅格分辨率：0.05 m', 13, TEXT), T(1128, 160, 274, 26, '实时激光：9.9 Hz（264 点）', 13, TEXT), T(1128, 194, 274, 26, '地图话题：/map 在线', 13, GREEN),
    T(1128, 232, 274, 70, '说明：控制、规划与轨迹统一采用 GNSS+IMU 场地世界坐标系，避免 SLAM map→odom 匹配偏移影响导航目标。', 11, MUTED),
    R(1110, 390, 310, 402, CARD), T(1128, 404, 260, 24, '障碍物实时标注', 15, TEXT, true),
    ...[0, 1, 2, 3].map((i) => R(1128, 444 + i * 62, 274, 50, '#F8FAFC', `#${i + 1} 障碍目标 · 距车 ${(1.2 + i * 0.9).toFixed(2)} m\n方位 ${(i * 62 + 12)}°`, { fs: 11, align: 'left' })),
    btn(1128, 718, 274, 34, '查看视觉跟随与视频 →', 'teal', { link: 'perception' }),
  )
  boards.push({
    id: 'monitor-slam', title: '03 实时监控（SLAM 工作台与点云）', width: 1440, height: 810,
    desc: 'SLAM 工作台保留主体原生栅格/点云 Canvas 渲染、画笔修补与官方保存地图服务入口；内嵌顶栏可打开智能跟随弹窗。',
    interactions: [
      ['地理地图 radio', '在 02 画板点击', '切回地理地图视图', 'monitor-geo'],
      ['智能跟随', '点击打开弹窗', '弹出 FollowCameraPopup：拖拽框选 ROI / 锁定目标，切换尾随/平行/环绕并下发车端速度闭环', 'perception'],
    ],
    p: shell('实时监控 · SLAM 工作台', 0, slamBody),
  })

  // 3 感知与视频
  const perBody = [
    R(228, 76, 360, 268, CARD), T(246, 88, 260, 24, '点云渲染参数', 15, TEXT, true),
    T(246, 124, 120, 20, '点大小', 12, MUTED), R(330, 132, 200, 4, BLUE, '', { stroke: null }), C(460, 134, 7, BLUE),
    T(246, 158, 120, 20, '最大点数 5000', 12, MUTED), R(366, 166, 164, 4, BLUE, '', { stroke: null }), C(500, 168, 7, BLUE),
    btn(246, 200, 90, 28, '稀疏', 'default'), btn(346, 200, 90, 28, '标准', 'primary'), btn(446, 200, 90, 28, '高密度', 'default'),
    R(606, 76, 480, 268, CARD), T(624, 88, 440, 24, '点云 ECharts 散点可视化（当前 264 点）', 14, TEXT, true), R(626, 122, 440, 200, '#0B1224', '', { radius: 4, stroke: null }),
  ]
  for (let i = 0; i < 70; i++) {
    const a = (i * 2.399) % (Math.PI * 2)
    const rr = 30 + ((i * 37) % 80)
    perBody.push(C(846 + Math.cos(a) * rr * 1.6, 222 + Math.sin(a) * rr * 0.78, 2.5, i % 3 ? '#22D3EE' : '#FBBF24', '', { stroke: null }))
  }
  perBody.push(
    R(1104, 76, 316, 268, CARD), T(1122, 88, 280, 24, '2D 障碍物实时标注', 15, TEXT, true),
    ...[0, 1, 2, 3].map((i) => T(1122, 126 + i * 42, 280, 24, `障碍物 #${i + 1}  距离 ${(0.85 + i * 1.4).toFixed(2)} m  角度 ${(i * 48 - 30)}°`, 12, i === 0 ? RED : TEXT)),
    T(1122, 306, 280, 22, '数据全部来自真实 /scan 极坐标变换', 11, MUTED),
    R(228, 356, 1192, 210, CARD), T(246, 366, 500, 24, '多路摄像头实时监控（MJPEG / 物理相机）', 15, TEXT, true),
  )
  const cams = [
    ['前视摄像头', true, '640×360 · 实时物理帧'],
    ['后视摄像头', false, '后视物理相机未接入'],
    ['左视摄像头', false, '左视物理相机未接入'],
    ['右视摄像头', false, '右视物理相机未接入'],
  ]
  cams.forEach(([label, live, txt], i) => {
    const x = 246 + i * 292
    perBody.push(T(x, 398, 200, 22, label, 13, TEXT, true), tag(x + 190, 396, 62, live ? '在线' : '未接入', live ? 'green' : 'gray'))
    perBody.push(R(x, 426, 272, 94, live ? '#475569' : '#E2E8F0', '', { radius: 4, stroke: '#CBD5E1' }))
    if (live) {
      perBody.push(R(x + 90, 438, 92, 44, '#60A5FA', '', { radius: 3 }), R(x, 482, 272, 38, '#334155', '', { stroke: null }), T(x + 10, 432, 120, 20, 'MJPEG LIVE', 10, '#FFFFFF', true))
    } else perBody.push(T(x + 10, 462, 252, 24, txt, 12, MUTED, false, 'center'))
    perBody.push(btn(x, 526, 78, 26, 'MJPEG ▾', 'default', { fs: 11 }), btn(x + 84, 526, 56, 26, '暂停', 'default', { fs: 11, note: '暂停/恢复 MJPEG 流拉取' }), btn(x + 146, 526, 56, 26, '全屏', 'default', { fs: 11 }), btn(x + 208, 526, 64, 26, '重试', 'info', { fs: 11 }))
  })
  perBody.push(
    R(228, 580, 388, 212, CARD), T(246, 592, 340, 22, 'IMU 加速度与角速度曲线', 14, TEXT, true), R(246, 624, 352, 140, '#F8FAFC', '', { stroke: BORDER }),
    T(262, 644, 320, 100, 'ax  0.02   ay -0.01   az  9.81 m/s²\n────────────────────────\n（ECharts 实时折线 · 异常帧以上一帧有效值兜底）', 11, MUTED),
    R(630, 580, 388, 212, CARD), T(648, 592, 340, 22, '毫米波 / 超声波测距曲线（阈值标注）', 14, TEXT, true), R(648, 624, 352, 140, '#F8FAFC', '', { stroke: BORDER }),
    T(664, 644, 320, 100, '毫米波 4.13 m   超声波 3.86 m\n───────────（阈值 0.8m 标线）──────────\n低于阈值触发障碍物距离过近告警', 11, MUTED),
    R(1032, 580, 388, 212, CARD), T(1050, 592, 340, 22, '环境仪表盘与阈值高亮', 14, TEXT, true),
    C(1110, 706, 44, '#ECFDF5', '24℃', { tc: GREEN, fs: 16, stroke: '#6EE7B7' }), C(1226, 706, 44, '#EFF6FF', '52%', { tc: BLUE, fs: 16, stroke: '#93C5FD' }), C(1342, 706, 44, '#F8FAFC', '1013', { tc: TEXT, fs: 15, stroke: '#CBD5E1' }),
    T(1074, 758, 72, 20, '温度', 11, MUTED, false, 'center'), T(1190, 758, 72, 20, '湿度', 11, MUTED, false, 'center'), T(1304, 758, 76, 20, '气压 hPa', 11, MUTED, false, 'center'),
  )
  boards.push({
    id: 'perception', title: '04 感知与视频（点云、相机与传感器）', width: 1440, height: 810,
    desc: '感知页包含点云参数调节与 ECharts 散点（无数据 0 点诚实空态）、障碍物列表、四路 MJPEG/RTMP/HLS 视频播放器与 IMU/雷达/环境曲线仪表。零 Mock 仅前视物理相机接入，其余三路如实显示未接入。',
    interactions: [
      ['点云预设/滑块', '拖动或点击', '实时调整 ECharts 散点大小、透明度与点数上限（≤5000）', 'perception'],
      ['协议切换', '下拉 HLS/RTMP/MJPEG', '切换视频流解码方式（HLS 使用 hls.js 或原生 video，MJPEG 使用流式 img）', 'perception'],
      ['视频暂停/全屏', '点击按钮', '控制播放器播放状态与元素全屏', 'perception'],
    ],
    p: shell('感知与视频', 1, perBody),
  })

  // 4 任务与手动控制
  const ctrlBody = [
    R(228, 76, 1192, 286, CARD), T(246, 88, 300, 24, '手动控制与安全急停', 15, TEXT, true), tag(1326, 88, 68, '可操作', 'green'),
    T(1190, 90, 128, 22, '当前角色：admin', 11, MUTED, false, 'right'),
    btn(246, 124, 176, 38, '紧急停止（急停锁定）', 'danger', {
      fs: 13, note: '点击立即发布急停并锁存：横幅变红、摇杆与方向键禁用、移动指令返回 423；点击「确认安全并解锁」弹出二次确认框「确认解锁」后恢复可操作',
    }),
    T(246, 176, 360, 22, '速度上限：5.0 km/h（1.39 m/s）  ≤ 5 km/h', 12, TEXT), R(246, 208, 320, 6, EPBLUE, '', { stroke: null, radius: 3 }),
    T(640, 176, 340, 22, '当前转向角设置 20°（-35° ~ +35°）', 12, TEXT), R(640, 208, 280, 6, EPBLUE, '', { stroke: null, radius: 3 }),
    R(246, 228, 1148, 32, '#F8FAFC', '目标线速度：0.000 m/s   目标速度：0.00 km/h   目标角速度：0.000 rad/s   转向角：0.0°   实际车速：0.00 km/h', { fs: 11, align: 'left' }),
    C(340, 322, 28, '#38BDF8', '', { stroke: '#0284C7' }), C(340, 322, 12, NAVY, '', { stroke: null }),
    btn(480, 286, 72, 30, '前进', 'default', { note: '点按发送前进速度，松手/页面失焦立即发送零速停止（车端另有 500ms 看门狗兜底）' }),
    btn(398, 322, 72, 30, '左转', 'default'), btn(480, 322, 72, 30, '刹车', 'dangerPlain', { note: '立即发送零速制动' }), btn(562, 322, 72, 30, '右转', 'default'),
    btn(480, 350, 72, 24, '后退', 'default'), T(650, 300, 120, 22, '虚拟摇杆（Canvas）', 11, MUTED),
    T(760, 286, 620, 24, '键盘控制 (W/A/S/D)  [关闭]    Space 空格：立即刹车归零', 12, TEXT),
    T(760, 318, 620, 24, '最近手动与急停日志：所有指令记录时间 / 类型 / 参数 / 结果到 SQLite 操作日志表', 12, MUTED),
    R(228, 376, 1192, 196, CARD), T(246, 386, 380, 24, 'AI 路径规划与途经点调整', 15, TEXT, true), tag(1264, 386, 138, 'A* 实时栅格避障规划', 'blue'),
    btn(246, 420, 88, 28, '设置起点', 'primary'), btn(340, 420, 88, 28, '设置终点', 'default'), btn(434, 420, 96, 28, '添加途经点', 'default'),
    btn(540, 420, 146, 28, '以当前车位置为起点', 'default'), btn(694, 420, 146, 28, '示例起终点自动规划', 'primary', { note: '零 Mock 下自动选场内对角开阔点（当前车优先作起点），在真实 SLAM/雷达膨胀栅格上 A* 绕障' }), btn(848, 420, 90, 28, '路径规划', 'success'),
    btn(946, 420, 118, 28, '生成导航任务', 'warning', { note: '把后端返回的碰撞自由拉绳折线展开为连续单目标导航步骤写入下方任务编排（本页下方任务序列区联动更新，截图见任务链实测 16.16s completed）', link: 'control' }),
    R(246, 458, 840, 96, '#F8FAFC', '', { stroke: '#CBD5E1' }),
    R(258, 494, 180, 4, '#7C3AED', '', { stroke: null }), R(434, 472, 4, 26, '#7C3AED', '', { stroke: null }), R(434, 472, 180, 4, '#7C3AED', '', { stroke: null }),
    C(268, 496, 7, GREEN, '', { stroke: '#fff' }), tag(282, 484, 40, '起点', 'green'), C(606, 474, 7, RED, '', { stroke: '#fff' }), tag(618, 462, 40, '终点', 'red'),
    T(1104, 458, 300, 22, '起点：121.473690, 31.230353', 11, TEXT), T(1104, 482, 300, 22, '终点：121.473747, 31.230422', 11, TEXT),
    R(1104, 512, 300, 40, '#DCFCE7', '规划成功：里程 9.5m · 预计 8s', { fs: 11, tc: GREEN, stroke: null, align: 'left' }),
    R(228, 584, 1192, 210, CARD), T(246, 594, 340, 24, 'AI 任务序列与执行状态', 15, TEXT, true), tag(1326, 594, 68, '已完成', 'green'),
    T(246, 626, 200, 22, '任务状态：已完成', 13, TEXT), R(246, 654, 300, 8, EPBLUE, '', { stroke: null, radius: 4 }), T(556, 646, 60, 22, '100%', 13, BLUE, true),
    btn(660, 626, 88, 32, '下发任务', 'primary', { note: 'POST /api/tasks/dispatch 将 steps 发布至 ROS /task_chain/command；进度与步骤由车端 /task_chain/status 回报' }), btn(758, 626, 76, 32, '暂停', 'warning', { note: 'POST /api/tasks/control {action:"pause"}' }), btn(844, 626, 76, 32, '继续', 'success', { note: 'POST /api/tasks/control {action:"resume"}' }), btn(930, 626, 76, 32, '终止', 'dangerPlain', { note: 'POST /api/tasks/control {action:"stop"}' }),
    R(246, 676, 116, 28, '#EFF6FF', '步骤快速编排', { fs: 12, tc: BLUE, stroke: null }), btn(370, 676, 116, 28, '任务模板管理', 'default', { link: 'tpl' }), btn(494, 676, 168, 28, '主体拖拽编排工作台', 'default', { note: '切换至主体原生拖拽式任务链画布（导航/避障/停车/拍照/充电/巡检节点库）' }),
    R(246, 712, 1158, 68, '#F8FAFC', '', { stroke: BORDER }), T(260, 720, 1100, 22, '序号1 [导航到点 X=-0.97 Y=-5.2]   序号2 [导航到点 X=4.54 Y=2.45]   序号3 [导航到点 X=4.50 Y=2.50]   序号4 [停车 2s]', 12, TEXT),
    T(260, 750, 1100, 22, '支持 添加导航点 / 避障 / 停车 / 拍照 / 等待、上移下移删除、保存为任务模板；失败时弹窗提示具体原因并记失败日志', 11, MUTED),
  ]
  boards.push({
    id: 'control', title: '05 任务与手动控制（摇杆、急停、规划与序列）', width: 1440, height: 810,
    desc: '任务与手动控制页包含速度/转向约束的摇杆与方向键、最高优先级急停锁定与二次确认解锁、A* 路径规划可视化与一键生成导航任务、AI 任务序列下发/暂停/继续/终止与进度展示。',
    interactions: [
      ['紧急停止 → 确认解锁', '两次点击 + 确认弹窗', '状态在「急停锁定中」与「可操作」间流转，指令与后端日志同步记录', 'control'],
      ['任务模板管理 Tab', '点击', '切换至出厂 3 模板管理画板（05→06）', 'tpl'],
      ['任务与手动控制菜单（viewer 角色）', 'viewer 越权访问', 'viewer 侧边栏无此菜单；直接访问 /control 进 403 画板', 'forbidden-viewer'],
    ],
    p: shell('任务与手动控制', 2, ctrlBody),
  })

  // 5 任务模板管理
  const tplRows = [
    ['1', 'TPL_DEMO_001', 'A点→避障→B点→停车→拍照', '5 步', '29.11s', '已启用'],
    ['2', 'TPL_PATROL_002', '日常定点巡检', '4 步', '14.81s', '已启用'],
    ['3', 'TPL_CHARGE_003', '低电回充补能流程', '3 步', '20.39s', '已启用'],
  ]
  const tplBody = [
    R(228, 76, 1192, 106, CARD), input(246, 94, 260, 34, '模板号或名称'), R(520, 94, 150, 34, '#F8FAFC', '全部状态 ▾', { fs: 12, tc: MUTED }),
    btn(684, 94, 80, 34, '查询', 'primary'), btn(772, 94, 80, 34, '重置', 'default'),
    btn(246, 138, 110, 32, '新增模板', 'primary', { note: '弹窗配置名称、优先级、起终点、步骤 JSON 并保存至 SQLite templates 表' }), btn(366, 138, 186, 32, '保存当前编排为新模板', 'success', { note: '把当前 taskChainStore.nodes 序列保存为新的任务模板（localStorage + SQLite）' }),
    btn(562, 138, 76, 32, '修改', 'default'), btn(646, 138, 76, 32, '删除', 'dangerPlain'),
    R(228, 196, 1192, 330, CARD),
    R(246, 212, 1156, 38, '#E6F4F1', '  ID       模板编码             模板名称                        步骤数     零 Mock 实测     状态       行内操作', { fs: 12, bold: true, align: 'left', stroke: null }),
    ...tplRows.flatMap((r, i) => {
      const y = 258 + i * 84
      return [
        R(246, y, 1156, 74, i % 2 ? '#F8FAFC' : CARD, '', { stroke: BORDER }),
        T(258, y + 10, 40, 22, r[0], 13, TEXT, true), T(310, y + 10, 150, 22, r[1], 12, TEXT), T(468, y + 8, 250, 24, r[2], 13, TEXT, true), T(468, y + 38, 250, 20, `实测物理完成耗时 ${r[4]}`, 11, MUTED),
        T(742, y + 12, 70, 22, r[3], 12, TEXT), tag(842, y + 10, 66, r[5], 'green'),
        btn(930, y + 12, 88, 30, '加载到编排', 'default', { link: 'control', note: '把该模板 steps 载入步骤快速编排列表，不立即执行' }),
        btn(1026, y + 12, 88, 30, '下发任务', 'primary', { link: 'control', note: '应用模板步骤并立即调用 /api/tasks/dispatch 下发至车端执行' }),
        btn(1122, y + 12, 68, 30, '编辑', 'warning'), btn(1198, y + 12, 68, 30, '删除', 'dangerPlain', { note: 'DELETE /api/task/template/:id 从 SQLite 持久删除（弹确认框）' }),
        T(258, y + 48, 600, 20, `最近一次零 Mock 实测：${r[2]} → completed 100%（见课程设计报告测试章节）`, 11, MUTED),
      ]
    }),
    R(228, 542, 1192, 250, CARD), T(246, 556, 360, 24, '模板使用与状态流转说明', 15, TEXT, true),
    R(250, 596, 330, 64, '#EFF6FF', '① 下发：POST /api/tasks/dispatch\n后端发布 /task_chain/command', { fs: 12, tc: BLUE, align: 'left' }),
    R(610, 596, 330, 64, '#EFF6FF', '② 车端闭环执行：按航点速度环驱动\n进度经 /task_chain/status 4Hz 回报', { fs: 12, tc: BLUE, align: 'left' }),
    R(970, 596, 430, 64, '#DCFCE7', '③ 完成：状态 completed 100%\nphoto 步骤抓真实前视 JPEG 落盘', { fs: 12, tc: GREEN, align: 'left' }),
    T(250, 680, 1150, 26, '异常分支：导航单目标超过 45s 未完成 → status=error，前端弹出「任务执行失败」框显示剩余距离原因并记录失败日志（新打开页面不重弹旧 error）。', 12, RED),
    T(250, 720, 1150, 26, '补能特性：charge 步骤在对接工位期间向物理电池模型发布真实充电请求，使 SoC 库仑积分真实上升直至高于低电阈值（上限 18s 保护）。', 12, MUTED),
  ]
  boards.push({
    id: 'tpl', title: '06 任务模板管理（CRUD 与一键下发）', width: 1440, height: 810,
    desc: '模板管理 Tab 对接 /api/task/template/* REST 接口并持久化于 SQLite；出厂包含 3 个经过零 Mock 逐个全程实测的任务模板，支持加载编排或直接下发执行。',
    interactions: [
      ['返回步骤快速编排', '点击 Tab', '回到 05 任务与手动控制编排视图', 'control'],
      ['下发任务', '点击行按钮', '执行模板步骤链并在 05 画板展示进度', 'control'],
    ],
    p: shell('任务与手动控制 · 模板管理', 2, tplBody),
  })

  // 6 告警与日志
  const alBody = [
    R(228, 76, 1192, 44, '#FEF2F2', '⚠ 活跃告警提醒：设备离线（3278 ms > 3000 ms） · 传感器数据异常（57.72℃ > 50℃）   [查看告警]   [声音：开]', { tc: RED, fs: 12, bold: true, align: 'left' }),
    R(228, 132, 1192, 230, CARD), T(246, 142, 700, 26, '真实物理工况测试（零 Mock：由规则引擎评估真实遥测触发）', 14, TEXT, true),
  ]
  const conds = [
    ['真实超速驱动测试', '超速 >12 km/h：车端沿真实空旷走廊加速至 18 km/h 触发；松开油门或点恢复正常后速度回落自动恢复', RED],
    ['真实靠近障碍测试', '近障 <0.8 m：转向最近障碍真实逼近至 <0.38m 停车触发；点「恢复正常物理工况」倒车至 ≥1.3m 恢复', RED],
    ['电池快速放电测试', '低电 <20%：物理电池积分模型 320 倍放电倍率降至约 18.5% 触发；恢复或模板 3 充电回升后恢复', AMBER],
    ['高温环境参数测试', '温度 >50℃：一阶热惯性模型升至约 57.7℃ 触发，12s 后自然回落至 24℃ 自动恢复（约 13s）', AMBER],
    ['遥测真实断流测试', '离线 >3000ms：后端对真实 mission_runner 进程 SIGSTOP 暂停 5s（500ms 看门狗停车），3.4s 触发离线，SIGCONT 后约 6s 自动恢复', RED],
    ['定位源中断测试', '定位丢失：遥测 localizationLost 标志置真持续 10s 触发 loc_lost 告警，10s 后自动清零恢复', RED],
  ]
  conds.forEach(([label, note], i) => {
    const x = 246 + (i % 3) * 388
    const y = 180 + Math.floor(i / 3) * 56
    alBody.push(btn(x, y, 368, 44, label, i === 4 ? 'danger' : 'dangerPlain', { fs: 13, note: '触发原理与恢复方式：' + note + '\n注：「恢复正常物理工况」会停止正在运行的任务链。' }))
  })
  alBody.push(
    btn(1246, 232, 156, 56, '恢复正常物理工况', 'success', { fs: 12, note: '清除超速/近障测试、近障时倒车、温度回基准、电池回充、定位标志清零；同时停止运行中的任务' }),
    T(1246, 184, 160, 24, '一键复位所有工况', 12, GREEN, true),
    R(228, 376, 1192, 416, CARD),
    btn(246, 390, 104, 30, '告警记录', 'primary'), btn(358, 390, 128, 30, '操作与任务日志', 'default', { note: '切换至操作日志 Tab：展示登录、手动、任务下发、急停与抓拍记录，支持关键词筛选、同步车端日志与导出 CSV/Excel' }),
    input(246, 434, 150, 30, '告警类型 ▾'), input(406, 434, 130, 30, '级别 ▾'), input(546, 434, 130, 30, '确认状态 ▾'), input(686, 434, 180, 30, '关键词'), btn(876, 434, 70, 30, '查询', 'primary'),
    btn(962, 434, 126, 30, '告警规则配置', 'default', { note: '打开抽屉编辑 6 类告警启用开关、阈值与级别并持久化（仅 admin 可见）' }), btn(1098, 434, 102, 30, '导出 CSV', 'default'), btn(1210, 434, 108, 30, '导出 Excel', 'default'),
    R(246, 478, 1156, 34, '#E6F4F1', '类型            触发值 / 阈值            级别         发生时间               状态            操作', { fs: 12, bold: true, align: 'left', stroke: null }),
  )
  const arows = [
    ['设备离线', '3278 ms / >3000 ms', 'ERROR', '已恢复', '确认', true],
    ['车速超限', '18.0 km/h / >12 km/h', 'WARN', '已恢复', '确认', false],
    ['障碍物距离过近', '0.654 m / <0.8 m', 'ERROR', '活跃', '确认', true],
    ['电量低', '15.9 % / <20 %', 'WARN', '已恢复', '确认', false],
    ['传感器数据异常', '57.72 ℃ / >50 ℃', 'WARN', '已恢复', '确认', true],
    ['定位丢失', '1 / 0', 'ERROR', '已恢复', '确认', false],
  ]
  arows.forEach((r, i) => {
    const y = 518 + i * 44
    alBody.push(
      R(246, y, 1156, 40, i % 2 ? '#F8FAFC' : CARD, '', { stroke: BORDER }),
      T(262, y + 9, 160, 22, r[0], 12, TEXT, true), T(434, y + 9, 210, 22, r[1], 12, TEXT),
      tag(652, y + 8, 56, r[2], r[2] === 'ERROR' ? 'red' : 'amber'), tag(860, y + 8, 68, r[3], r[3] === '活跃' ? 'red' : 'green'),
      btn(1110, y + 6, 78, 28, r[4], r[5] ? 'info' : 'default', { fs: 11, note: r[5] ? '点击调用确认接口标记 acked=true，行状态更新且按钮置灰' : '已确认或无需确认的告警记录状态展示' }),
    )
  })
  boards.push({
    id: 'alarms', title: '07 告警与日志（真实工况触发与规则引擎）', width: 1440, height: 810,
    desc: '告警页包含顶部红色警示框（可开关提示音）、6 类真实物理工况触发面板、告警筛选/确认/规则阈值配置/CSV/Excel 导出与操作任务日志 Tab。',
    interactions: [
      ['工况测试按钮', '点击', '下发真实工况（速度/雷达/电池积分/热惯性/SIGSTOP），由后端规则引擎按真实遥测评估产生告警，绝不直写告警表', 'alarms'],
      ['操作与任务日志 Tab', '点击', '查看持久化的操作与任务日志并可导出', 'alarms'],
    ],
    p: shell('告警与日志', 3, alBody),
  })

  // 7 历史与回放
  const hisBody = [
    R(228, 76, 1192, 96, CARD), T(246, 90, 500, 24, '历史轨迹查询与回放    当前加载轨迹点数：270', 14, TEXT, true),
    R(246, 126, 380, 32, '#F8FAFC', '2026-12-28 19:09:55   至   2026-12-28 19:12:12', { fs: 12, tc: TEXT, align: 'left' }), btn(640, 126, 130, 32, '查询历史数据', 'primary', { note: '按时间范围拉取 /api/history/trajectory、/api/history/sensors 与 /api/history/photos，查询后游标重置到第 1 点' }),
    T(800, 132, 600, 22, '提示：抓拍匹配窗口为游标前后 ±5 秒，建议查询贴近拍照时刻的小时间窗并拖动游标或点击播放。', 11, MUTED),
    R(228, 184, 680, 320, CARD), T(246, 196, 300, 24, '历史轨迹回放地图', 14, TEXT, true), R(246, 230, 644, 252, '#E6F2EB', '', { radius: 4 }),
    ...Array.from({ length: 26 }, (_, i) => C(320 + i * 20, 420 - Math.sin(i * 0.25) * 80 - i * 2, 3.5, i < 15 ? BLUE : '#94A3B8', '', { stroke: null })),
    C(600, 342, 10, BLUE, '', { sw: 2 }), tag(616, 320, 62, '回放位置', 'blue'),
    R(920, 184, 500, 320, CARD), T(938, 196, 260, 24, '轨迹回放', 14, TEXT, true),
    btn(938, 232, 84, 30, '播放', 'primary', { note: '按倍速推进游标索引，同步刷新地图位置、传感器数值与匹配抓拍图片；播放中按钮变为「暂停」' }), R(1032, 232, 130, 30, '#F8FAFC', '倍速：1x ▾', { fs: 12, tc: TEXT }), T(1190, 236, 200, 22, '第 79 / 270 点', 12, MUTED, false, 'right'),
    R(944, 284, 440, 6, BLUE, '', { stroke: null, radius: 3 }), C(1082, 287, 11, CARD, '', { stroke: BLUE, sw: 3 }),
    R(944, 308, 448, 76, '#F8FAFC', '回放轨迹缩略图（灰色全程 + 蓝色已走段 + 箭头姿态）', { fs: 11, tc: MUTED }),
    T(944, 396, 448, 22, '经度 121.473667，纬度 31.230436 · 时间 19:10:34', 12, TEXT),
    R(944, 430, 448, 60, '#F8FAFC', '同步传感器（±时间戳对齐）\nIMU ax: -0.000 m/s²   温度: 24.00 ℃\n雷达距离: 4.13 m      湿度: 52.0 %', { fs: 11, align: 'left' }),
    R(228, 516, 680, 276, CARD), T(246, 528, 600, 24, '对应时刻真实相机抓拍（来自物理相机落盘照片）', 14, TEXT, true),
    R(246, 560, 644, 200, '#475569', '', { radius: 4, stroke: null }), R(330, 572, 480, 120, '#93C5FD', '', { stroke: null }), R(330, 660, 480, 88, '#64748B', '', { stroke: null }),
    T(250, 766, 636, 20, '匹配策略：在最新 100 张真实抓拍中选取与当前游标时间差最小且 ≤5s 的照片；无匹配则如实显示空态提示。', 11, MUTED),
    R(920, 516, 500, 276, CARD), T(938, 528, 440, 24, '数据导出（动态加载 exceljs / jszip）', 14, TEXT, true),
    btn(938, 570, 136, 38, '传感器 CSV', 'default'), btn(1084, 570, 136, 38, '传感器 Excel', 'success'), btn(1230, 570, 168, 38, '轨迹 CSV', 'default'),
    btn(938, 620, 136, 38, '轨迹 Excel', 'success'), btn(1084, 620, 160, 38, '告警/日志导出', 'default'), btn(1254, 620, 144, 38, '打包导出 ZIP', 'primary', { note: 'JSZip 打包传感器、轨迹、告警三类 CSV 为一个 ZIP 下载' }),
    T(938, 676, 448, 80, '权限说明：导出按钮需 history:export 权限（admin/operator 可用，viewer 隐藏）；CSV 带 UTF-8 BOM 防中文 Excel 乱码。', 11, MUTED),
  ]
  boards.push({
    id: 'history', title: '08 历史与回放（轨迹、传感器同步与真实抓拍）', width: 1440, height: 810,
    desc: '按时间范围回放历史轨迹并同步推进传感器数值与对应时刻真实相机抓拍照片；支持 CSV/Excel/ZIP 导出（按需动态加载大库，优化主 chunk 体积）。',
    interactions: [
      ['查询历史数据', '点击', '加载所选时间范围轨迹与传感器数据，游标重置为第 1 点', 'history'],
      ['播放 / 拖动游标', '点击或拖动', '同步更新蓝色轨迹段、传感器读数与 ±5s 内最近真实照片', 'history'],
    ],
    p: shell('历史与回放', 4, hisBody),
  })

  // 8 用户与权限
  const usrBody = [
    R(228, 76, 1192, 250, CARD), T(246, 90, 300, 24, '角色权限矩阵说明', 15, TEXT, true),
    R(246, 126, 1156, 34, '#E6F4F1', '角色            权限范围概述                                具体权限项', { fs: 12, bold: true, align: 'left', stroke: null }),
    R(246, 164, 1156, 48, CARD, '管理员 admin        全部系统权限（全菜单、用户角色修改、告警规则配置）      *:*:*', { fs: 12, align: 'left' }),
    R(246, 214, 1156, 48, '#F8FAFC', '操作员 operator     监控查看 + 手动控制/急停 + 任务管理 + 告警确认 + 历史查看与导出   monitor:view, control:manual, task:manage…', { fs: 12, align: 'left' }),
    R(246, 264, 1156, 48, CARD, '查看员 viewer       仅实时监控、感知查看与历史查看（无控制/导出/用户权限）       monitor:view, history:view', { fs: 12, align: 'left' }),
    R(228, 342, 1192, 440, CARD), T(246, 358, 320, 24, '用户与角色权限管理', 15, TEXT, true), btn(1260, 354, 140, 32, '刷新列表', 'default'),
    R(246, 404, 1156, 36, '#E6F4F1', '用户 ID     账号           昵称            当前角色       修改角色             状态', { fs: 12, bold: true, align: 'left', stroke: null }),
  ]
  ;[['1', 'admin', '系统管理员', 'admin', '管理员', 0], ['2', 'operator', '操作员', 'operator', '操作员', 1], ['3', 'viewer', '查看员', 'viewer', '查看员', 2]].forEach((r) => {
    const y = 448 + r[5] * 68
    usrBody.push(
      R(246, y, 1156, 60, r[5] % 2 ? '#F8FAFC' : CARD, '', { stroke: BORDER }),
      T(266, y + 18, 80, 24, r[0], 13, TEXT), T(380, y + 18, 160, 24, r[1], 13, TEXT, true), T(580, y + 18, 160, 24, r[2], 13, TEXT),
      tag(770, y + 18, 74, r[3], r[3] === 'admin' ? 'blue' : r[3] === 'operator' ? 'green' : 'gray'),
      R(900, y + 12, 180, 36, '#F8FAFC', `${r[4]} ▾`, { fs: 12, tc: TEXT, note: '修改下拉选项立即调用 PUT /api/system/users/:userId/role 持久化到 SQLite；若接口失败则回滚 UI 选择' }),
      tag(1150, y + 18, 60, '启用', 'green'),
    )
  })
  usrBody.push(T(246, 672, 1150, 70, '安全与权限说明：密码在 SQLite 中以 scrypt 加盐哈希存储，接口不返回密码字段；前端动态路由按角色过滤注册 + 后端每个受保护接口鉴权双重拦截；viewer 菜单中不显示「任务与手动控制」和「用户与权限」。', 12, MUTED))
  boards.push({
    id: 'users', title: '08B 用户与权限（角色矩阵与账号管理）', width: 1440, height: 810,
    desc: '仅 admin 可见的用户管理页：展示三级角色权限矩阵与账号列表，支持在线修改用户角色并实时持久化。',
    interactions: [
      ['角色下拉框', '选择新角色', '调用后端更新接口持久化角色，失败自动回滚', 'users'],
      ['查看员菜单对比', '切换 viewer 登录', 'viewer 登录后侧边栏仅 4 个菜单，用户与权限不可见且 /users 返回 403', 'forbidden-viewer'],
    ],
    p: shell('用户与权限', 5, usrBody),
  })

  // 移动端通用壳
  const mobileShell = (title, activeTab, body, note = 'admin（移动端保留核心监控/急停/简单任务控制）') => {
    const p = [R(0, 0, 375, 812, BG, '', { stroke: null }),
      R(0, 0, 375, 44, NAVY, title, { tc: '#FFFFFF', fs: 16, bold: true, stroke: null }),
      R(0, 44, 375, 30, '#DBEAFE', note.slice(0, 30), { tc: BLUE, fs: 11, stroke: null, align: 'center' })]
    p.push(...body)
    // 底部 Tabbar 高 56
    p.push(R(0, 756, 375, 56, CARD, '', { stroke: null }), R(0, 756, 375, 1, BORDER, '', { stroke: null }))
    const tabs = [['监控', 'mobile-monitor'], ['控制', 'mobile-control'], ['告警', 'mobile-alarms'], ['历史回放', 'history']]
    tabs.forEach(([label, target], i) => {
      const x = 8 + i * 90
      p.push(R(x, 762, 82, 44, i === activeTab ? '#EFF6FF' : 'transparent', label, { tc: i === activeTab ? BLUE : MUTED, fs: 12, bold: i === activeTab, stroke: null, link: target }))
    })
    return p
  }

  // 9 移动端监控
  boards.push({
    id: 'mobile-monitor', title: '09 移动端 · 实时监控（375px）', width: 375, height: 812,
    desc: '移动端采用 Vant NavBar + TabBar + 移动状态条，保留核心状态卡、轨迹地图、放大急停按钮与简单任务控制入口。',
    interactions: [['底部 Tabbar', '点击 Tab', '切换移动端监控 / 控制 / 告警 / 历史视图', 'mobile-control'], ['紧急停止', '点击大红按钮', '移动端最高优先级急停锁定，解锁需二次确认', 'mobile-control']],
    p: mobileShell('实时监控', 0, [
      R(12, 84, 351, 48, RED, '紧急停止（急停）', { tc: '#FFFFFF', fs: 15, bold: true, note: '移动端放大急停触控热区，点击立即锁存并下发停止' }),
      ...[
        ['实时车速', '0.00 km/h', BLUE], ['剩余电量', '57 %', GREEN], ['运行模式', 'SIM 仿真', TEAL], ['网络延迟', '在线 16ms', GREEN],
      ].map(([t, v, c], i) => {
        const x = 12 + (i % 2) * 180, y = 144 + Math.floor(i / 2) * 104
        return [R(x, y, 171, 94, CARD, '', { stroke: BORDER }), T(x + 12, y + 12, 150, 20, t, 12, MUTED), T(x + 12, y + 40, 150, 32, v, 20, c, true)]
      }),
      R(12, 358, 351, 272, CARD), T(24, 368, 240, 22, '车辆位置与实时轨迹', 14, TEXT, true), R(24, 396, 327, 220, '#E6F2EB', '', { radius: 4 }),
      C(180, 490, 13, BLUE), T(30, 618, 300, 18, 'WGS-84 ↔ GCJ-02 纠偏轨迹展示', 11, MUTED),
      R(12, 640, 351, 104, CARD), T(24, 650, 320, 22, 'GNSS 31.230353, 121.473690', 12, TEXT, true), T(24, 680, 320, 22, '航向 87° · 激光点云 264 点 · 前视视频在线', 11, MUTED),
    ]),
  })

  // 10 移动端控制
  boards.push({
    id: 'mobile-control', title: '10 移动端 · 任务与手动控制（375px）', width: 375, height: 812,
    desc: '移动端控制页优化大触控摇杆尺寸，支持速度上限调节、当前指令回显、急停锁定/解锁与简单任务下发/终止。',
    interactions: [['摇杆拖动', '触控滑动松手', '实时计算线速度/角速度并限速，松手立即发零速停止', 'mobile-control'], ['底部 Tabbar', '切换 Tab', '切回移动监控或移动告警', 'mobile-monitor']],
    p: mobileShell('任务与手动控制', 1, [
      R(12, 84, 110, 26, '#DCFCE7', '可操作', { tc: GREEN, fs: 12, stroke: null }), R(250, 84, 113, 34, RED, '急停', { tc: '#FFFFFF', fs: 13, bold: true }),
      R(12, 128, 351, 250, CARD), T(24, 138, 200, 22, '虚拟摇杆（触控放大）', 14, TEXT, true),
      C(150, 262, 88, '#7DD3FC', '', { stroke: '#0284C7', sw: 3 }), C(150, 262, 36, NAVY, '', { stroke: '#FFFFFF', sw: 3 }),
      btn(274, 176, 72, 40, '前进', 'default'), btn(242, 226, 58, 40, '左转', 'default'), btn(308, 226, 58, 40, '刹车', 'dangerPlain'), btn(274, 276, 72, 40, '后退', 'default'),
      T(24, 356, 320, 20, '速度上限：5.0 km/h  |  线速度 0.00 m/s', 11, MUTED),
      R(12, 390, 351, 150, CARD), T(24, 400, 320, 22, 'AI 任务控制（当前模板快捷下发）', 14, TEXT, true),
      R(24, 432, 327, 32, '#F8FAFC', '日常定点巡检 ▾', { fs: 12, tc: TEXT, align: 'left' }),
      R(24, 474, 327, 6, BLUE, '', { stroke: null }), T(24, 488, 200, 20, '进度 100% · 已完成', 11, TEXT),
      btn(24, 508, 100, 26, '下发', 'primary', { fs: 11 }), btn(134, 508, 100, 26, '暂停', 'warning', { fs: 11 }), btn(244, 508, 100, 26, '终止', 'dangerPlain', { fs: 11 }),
      R(12, 552, 351, 192, CARD), T(24, 562, 320, 22, '最近控制日志', 14, TEXT, true),
      T(24, 594, 327, 130, '19:12:10  mode_switch  成功\n19:12:02  velocity 0.80m/s  成功\n19:11:55  estop_release  成功\n19:11:48  estop 急停触发  成功', 11, MUTED),
    ]),
  })

  // 11 移动端告警
  boards.push({
    id: 'mobile-alarms', title: '11 移动端 · 告警中心（375px）', width: 375, height: 812,
    desc: '移动端告警中心以卡片流呈现活跃与历史告警，支持筛选、一键确认与顶部告警横幅联动。',
    interactions: [['确认按钮', '点击卡片按钮', '确认该条告警，卡片标签更新为「已确认」', 'mobile-alarms'], ['底部 Tabbar', '点击其他 Tab', '切回移动监控或移动控制', 'mobile-monitor']],
    p: mobileShell('告警与日志', 2, [
      R(12, 84, 170, 56, '#FEE2E2', '活跃告警 2', { tc: RED, fs: 15, bold: true }), R(193, 84, 170, 56, '#FEF3C7', '今日累计 12', { tc: AMBER, fs: 15, bold: true }),
      ...[
        ['障碍物距离过近', '0.654 m（阈值 0.8m）', '19:14:02', true],
        ['车速超限', '18.0 km/h（阈值 12）', '19:13:56', false],
        ['设备离线', '3436 ms（阈值 3000ms）', '19:13:40', false],
      ].map(([t, v, tm, active], i) => {
        const y = 154 + i * 188
        return [
          R(12, y, 351, 176, CARD, '', { stroke: active ? RED : BORDER, sw: active ? 2 : 1 }),
          T(24, y + 12, 210, 24, t, 15, TEXT, true), tag(272, y + 12, 78, active ? '活跃' : '已恢复', active ? 'red' : 'green'),
          T(24, y + 46, 327, 22, `触发值：${v}`, 12, RED, true), T(24, y + 74, 327, 20, `时间：2026-12-28 ${tm}`, 11, MUTED),
          btn(24, y + 112, 110, 40, '确认告警', active ? 'primary' : 'default', { fs: 12, note: '点击调用 POST 确认接口持久化 acked 状态' }),
          btn(144, y + 112, 205, 40, '查看告警规则阈值', 'info', { fs: 11, link: 'alarms' }),
        ]
      }),
    ]),
  })

  // 统一按数组顺序编号 01..13，标题干净可读
  const cleanTitles = [
    '用户登录与三级角色说明', '无权限拦截页（403）', '实时监控（地理地图与轨迹）', '实时监控（SLAM 工作台与点云）',
    '感知与视频（点云、相机与传感器）', '任务与手动控制（摇杆、急停、规划与序列）', '任务模板管理（CRUD 与一键下发）',
    '告警与日志（真实工况触发与规则引擎）', '历史与回放（轨迹、传感器同步与真实抓拍）', '用户与权限（角色矩阵与账号管理）',
    '移动端 · 实时监控（375px）', '移动端 · 任务与手动控制（375px）', '移动端 · 告警中心（375px）',
  ]
  boards.forEach((b, i) => { b.index = i; b.title = `${String(i + 1).padStart(2, '0')} ${cleanTitles[i] || b.title}` })
  return boards
}

export const ARTBOARDS = buildBoards()
export const ARTBOARD_BY_ID = Object.fromEntries(ARTBOARDS.map((b) => [b.id, b]))
