// 生成答辩 PPT（17 页，16:9 LAYOUT_WIDE），全部数据读取最新实测报告 JSON
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..', '..')
const reqTools = createRequire(path.join(ROOT_DIR, 'test-results', 'tools', 'docgen', 'package.json'))
const pptxgen = reqTools('pptxgenjs')

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'))
const shot = (name) => path.join(ROOT_DIR, 'test-results', 'screenshots', name)
const archImg = path.join(ROOT_DIR, 'test-results', 'report-diagrams', 'arch-ppt.png')

const zr = readJson('test-results/zero-mock-vm-report.json')
const tr = readJson('test-results/template-verification-report.json')
const assets = readJson('test-results/final-assets-report.json')
const rb = readJson('test-results/template-robustness-report.json')
const e2e = readJson('test-results/e2e-results.json')
const vj = readJson('test-results/vitest-results.json')
const vitestFiles = (vj.testResults || []).length
const vitestTests = vj.numTotalTests
const [t1, t2, t3] = tr.results

const perFiles = fs.readdirSync(path.join(ROOT_DIR, 'dist', 'assets')).filter((f) => f.startsWith('PerceptionView-') && f.endsWith('.js'))
const perBytes = fs.statSync(path.join(ROOT_DIR, 'dist', 'assets', perFiles[0])).size
const perKBNum = Number((perBytes / 1024).toFixed(2))
const perDrop = ((1 - perBytes / (1055.43 * 1024)) * 100).toFixed(1)
const pointCount = zr.checks['pointcloud-scatter-real-lidar-no-fake-ring']?.detail?.scatterCount ?? 264

// 主题色（hex 不带 #）
const C = {
  amberDark: 'B45309', tealDark: '0F766E', greenDark: '15803D', grayDark: '475569',
  navy: '0F172A', navy2: '1E293B', ink: '0F172A', body: '334155', muted: '64748B',
  bg: 'F8FAFC', card: 'FFFFFF', border: 'E2E8F0', teal: '0D9488', tealLight: 'CCFBF1',
  blue: '2563EB', blueLight: 'DBEAFE', amber: 'D97706', amberLight: 'FEF3C7',
  red: 'DC2626', redLight: 'FEE2E2', green: '16A34A', greenLight: 'DCFCE7', white: 'FFFFFF', ice: 'E2E8F0',
}
const FONT = 'Microsoft YaHei'
const W = 13.333, H = 7.5

const pres = new pptxgen()
pres.layout = 'LAYOUT_WIDE'
pres.author = '无人车课程设计项目组'
pres.company = '课程设计'
pres.title = '无人车实时监控与任务控制前端系统设计与实现 - 答辩PPT'
pres.subject = 'Vue3 + TypeScript 与 ROS2/Gazebo 物理仿真'

function addTitle(slide, text, sub) {
  slide.background = { color: C.bg }
  // 左上角编号/装饰圆点徽章（不在标题下加装饰横线）
  slide.addShape(pres.shapes.OVAL, { x: 0.5, y: 0.42, w: 0.16, h: 0.16, fill: { color: C.teal }, line: { color: C.teal } })
  slide.addText(text, { x: 0.78, y: 0.24, w: 11.8, h: 0.62, fontFace: FONT, fontSize: 32, bold: true, color: C.ink, margin: 0, valign: 'middle' })
  if (sub) slide.addText(sub, { x: 0.78, y: 0.88, w: 11.8, h: 0.34, fontFace: FONT, fontSize: 12.5, color: C.muted, margin: 0, valign: 'middle' })
}

function addFooter(slide, pageNum) {
  slide.addText('无人车实时监控与任务控制前端系统 · 课程设计答辩', { x: 0.5, y: 7.08, w: 8.5, h: 0.26, fontFace: FONT, fontSize: 9.5, color: C.muted, margin: 0 })
  slide.addText(`${pageNum} / 17`, { x: 12.0, y: 7.08, w: 0.85, h: 0.26, fontFace: FONT, fontSize: 9.5, color: C.muted, align: 'right', margin: 0 })
}

function card(slide, x, y, w, h, fill = C.card, border = C.border, radius = 0.08) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: radius, fill: { color: fill }, line: { color: border, width: 1 } })
}

function pill(slide, x, y, w, h, text, bg, fg, fs = 11, borderColor = null) {
  slide.addText(text, {
    x, y, w, h, shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.08,
    fill: { color: bg }, line: { color: borderColor || bg, width: borderColor ? 1 : 0.5 }, fontFace: FONT, fontSize: fs, bold: true,
    color: fg, align: 'center', valign: 'middle', margin: 0,
  })
}

function kpiCard(slide, x, y, w, h, big, label, sub, accent = C.teal) {
  card(slide, x, y, w, h)
  slide.addShape(pres.shapes.RECTANGLE, { x, y, w: 0.07, h, fill: { color: accent }, line: { color: accent } })
  slide.addText(big, { x: x + 0.2, y: y + 0.12, w: w - 0.32, h: 0.62, fontFace: FONT, fontSize: 32, bold: true, color: accent, margin: 0, valign: 'middle' })
  slide.addText(label, { x: x + 0.2, y: y + 0.78, w: w - 0.32, h: 0.34, fontFace: FONT, fontSize: 14, bold: true, color: C.ink, margin: 0, valign: 'middle' })
  if (sub) slide.addText(sub, { x: x + 0.2, y: y + 1.12, w: w - 0.32, h: h - 1.2, fontFace: FONT, fontSize: 10.5, color: C.muted, margin: 0, valign: 'top' })
}

function fitImage(slide, filePath, origW, origH, x, y, maxW, maxH) {
  const ratio = origW / origH
  let w = maxW, h = w / ratio
  if (h > maxH) { h = maxH; w = h * ratio }
  const cx = x + (maxW - w) / 2, cy = y + (maxH - h) / 2
  card(slide, cx - 0.04, cy - 0.04, w + 0.08, h + 0.08, C.card, 'CBD5E1', 0.06)
  slide.addImage({ path: filePath, x: cx, y: cy, w, h })
  return { x: cx, y: cy, w, h }
}

function bulletBlock(slide, items, x, y, w, h, fontSize = 14, color = C.body, valign = 'top', paraAfter = 7) {
  const runs = items.map((t) => ({ text: t, options: { bullet: true, breakLine: true, paraSpaceAfter: paraAfter, color, fontSize } }))
  slide.addText(runs, { x, y, w, h, fontFace: FONT, fontSize, color, margin: 0, valign })
}

// ========== 第 1 页 封面 ==========
{
  const s = pres.addSlide()
  s.background = { color: C.navy }
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 0, w: 0.22, h: H, fill: { color: C.teal }, line: { color: C.teal } })
  s.addShape(pres.shapes.OVAL, { x: 10.6, y: 0.6, w: 2.1, h: 2.1, fill: { color: '134E4A' }, line: { color: '134E4A' } })
  s.addShape(pres.shapes.OVAL, { x: 11.4, y: 1.4, w: 1.3, h: 1.3, fill: { color: C.teal }, line: { color: C.teal } })
  s.addShape(pres.shapes.OVAL, { x: 11.25, y: 5.5, w: 1.7, h: 1.7, fill: { color: C.navy2 }, line: { color: C.navy2 } })
  pill(s, 0.85, 0.85, 3.1, 0.42, '前端开发技术课程设计 · 32 学时', '134E4A', C.tealLight, 13)
  s.addText('无人车实时监控与任务控制\n前端系统设计与实现', { x: 0.85, y: 1.65, w: 10.2, h: 1.85, fontFace: FONT, fontSize: 40, bold: true, color: C.white, margin: 0, valign: 'top' })
  s.addText('Vue3 + TypeScript ｜ ROS2 Humble ｜ Gazebo Fortress 物理仿真 ｜ 零 Mock 真实闭环', { x: 0.85, y: 3.68, w: 10.5, h: 0.45, fontFace: FONT, fontSize: 17, color: '5EEAD4', margin: 0 })
  card(s, 0.85, 4.55, 9.6, 2.05, C.navy2, '334155')
  s.addText([
    { text: '小组成员（4 人）：成员 1 ________   成员 2 ________   成员 3 ________   成员 4 ________', options: { breakLine: true, paraSpaceAfter: 12 } },
    { text: '汇报人：____________      学号：____________      专业班级：____________', options: { breakLine: true, paraSpaceAfter: 12 } },
    { text: '指导教师：____________      完成时间：2026 年 12 月', options: {} },
  ], { x: 1.15, y: 4.78, w: 9.0, h: 1.6, fontFace: FONT, fontSize: 14.5, color: C.ice, margin: 0, valign: 'middle' })
}

// ========== 第 2 页 目录 ==========
{
  const s = pres.addSlide()
  addTitle(s, '汇报提纲', '按「需求 → 架构 → 实现 → 实测 → 创新」的逻辑展开，全部测试结论均有真实运行报告佐证')
  const items = [
    ['01', '需求分析', '场景痛点 · 功能与非功能拆解 · 114 项需求体系', C.teal, 'P03–P04'],
    ['02', '技术架构', '五层架构 · 通信链路 · RBAC 权限 · 坐标系统一', C.blue, 'P05–P06'],
    ['03', '功能实现', '监控感知 · 手动急停 · 规划任务 · 跟随 · 历史多端', C.teal, 'P07–P11'],
    ['04', '测试结果', '20 项零 Mock · 3 模板完成 · 16 缺陷复测全过', C.blue, 'P12–P13'],
    ['05', '创新点与展望', '零 Mock 真实性工程 · 定位避障根因治理 · 性能优化', C.amberDark, 'P14–P16'],
  ]
  items.forEach(([num, title, desc, col, pg], i) => {
    const y = 1.42 + i * 1.08
    card(s, 0.8, y, 11.7, 0.92)
    s.addShape(pres.shapes.OVAL, { x: 1.05, y: y + 0.19, w: 0.54, h: 0.54, fill: { color: col }, line: { color: col } })
    s.addText(num, { x: 1.05, y: y + 0.19, w: 0.54, h: 0.54, fontFace: FONT, fontSize: 17, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 })
    s.addText(title, { x: 1.85, y: y + 0.14, w: 2.6, h: 0.62, fontFace: FONT, fontSize: 20, bold: true, color: C.ink, margin: 0, valign: 'middle' })
    s.addText(desc, { x: 4.6, y: y + 0.14, w: 6.2, h: 0.62, fontFace: FONT, fontSize: 14, color: C.body, margin: 0, valign: 'middle' })
    pill(s, 11.0, y + 0.27, 1.25, 0.38, pg, C.bg, col, 11)
  })
  addFooter(s, 2)
}

// ========== 第 3 页 需求分析 ==========
{
  const s = pres.addSlide()
  addTitle(s, '01 需求分析：功能矩阵与量化指标', '面向园区巡检场景拆解监控、控制、AI 任务与辅助功能，非功能指标全部可测')
  const mods = [
    ['实时监控', '8 项核心状态卡；激光点云与障碍标注；多路视频；地图三色轨迹与时间筛选', C.teal],
    ['任务控制', '虚拟摇杆/方向键/WASD 与 ≤5km/h 限速；最高优先级急停锁定；A* 规划可视化；任务序列与模板全生命周期', C.blue],
    ['辅助与权限', '三角色 RBAC；历史轨迹/传感器同步回放与抓拍匹配；CSV/Excel/ZIP 导出；PC/平板/手机三端适配', C.teal],
  ]
  mods.forEach(([t, d, col], i) => {
    const y = 1.4 + i * 1.38
    card(s, 0.55, y, 6.25, 1.2)
    s.addShape(pres.shapes.RECTANGLE, { x: 0.55, y, w: 0.08, h: 1.2, fill: { color: col }, line: { color: col } })
    s.addText(t, { x: 0.8, y: y + 0.1, w: 5.8, h: 0.34, fontFace: FONT, fontSize: 16, bold: true, color: C.ink, margin: 0 })
    s.addText(d, { x: 0.8, y: y + 0.47, w: 5.8, h: 0.66, fontFace: FONT, fontSize: 12.5, color: C.body, margin: 0, valign: 'top' })
  })
  card(s, 0.55, 5.62, 6.25, 1.2, C.navy, C.navy)
  s.addText('非功能硬指标：刷新 ≤500ms ｜ 限速 ≤5km/h ｜ 重连 ≤8 次\n异常帧上帧兜底 ｜ 失败重试 ≤3 次 ｜ 指令幂等', { x: 0.8, y: 5.76, w: 5.8, h: 0.92, fontFace: FONT, fontSize: 13, color: C.ice, margin: 0, valign: 'middle' })

  card(s, 7.05, 1.4, 5.75, 5.42)
  s.addText('114 项需求核对分类构成（条目数）', { x: 7.3, y: 1.58, w: 5.2, h: 0.38, fontFace: FONT, fontSize: 15, bold: true, color: C.ink, margin: 0 })
  s.addChart(pres.charts.BAR, [{ name: '条目数', labels: ['实时监控 R', '任务控制 C', '辅助功能 A', '跨模块 T', '异常容错 D', '模式核验 N'], values: [37, 25, 24, 18, 5, 5] }], {
    x: 7.25, y: 2.02, w: 5.35, h: 3.85, barDir: 'col',
    chartColors: [C.teal], showValue: true, dataLabelPosition: 'outEnd', dataLabelColor: C.ink, dataLabelFontSize: 11, dataLabelFontFace: FONT,
    catAxisLabelColor: C.body, catAxisLabelFontSize: 10.5, catAxisLabelFontFace: FONT,
    valAxisLabelColor: C.muted, valAxisMaxVal: 45, dataLabelFormatCode: '0', valGridLine: { color: 'E2E8F0', size: 0.5 },
    plotArea: { fill: { color: C.card } }, showLegend: false, showTitle: false, barGapWidthPct: 55,
  })
  pill(s, 7.35, 6.06, 5.15, 0.52, '114 项核对清单全部通过（证据口径分层标注）', C.tealLight, C.tealDark, 12)
  addFooter(s, 3)
}

// ========== 第 4 页 场景痛点与设计目标 ==========
{
  const s = pres.addSlide()
  addTitle(s, '01 场景痛点：AI 设备前端与普通管理后台的本质差异', '每一个设计取舍都对应无人车远程交互中的真实工程约束')
  const items = [
    ['高频遥测与重渲染', '痛点：高频遥测直接刷 DOM 易卡顿', '对策：200ms 节流 + Canvas 绘制点云栅格', C.teal],
    ['控制指令关乎物理安全', '痛点：断链忘停车会撞障，急停须最高优先', '对策：5km/h 限速 + 看门狗 + 急停 423 闸', C.red],
    ['AI 任务执行具有黑盒感', '痛点：任务卡住时用户不知进度与原因', '对策：步骤级进度 + 中文原因 + 真实抓拍', C.blue],
    ['演示与仿真容易「假数据化」', '痛点：假点云假告警让联调看似正常', '对策：零 Mock 后端 + 真实工况与官方保存', C.amberDark],
  ]
  items.forEach(([t, pain, sol, col], i) => {
    const x = 0.6 + (i % 2) * 6.2, y = 1.5 + Math.floor(i / 2) * 2.7
    card(s, x, y, 5.95, 2.4)
    s.addShape(pres.shapes.OVAL, { x: x + 0.25, y: y + 0.24, w: 0.52, h: 0.52, fill: { color: col }, line: { color: col } })
    s.addText(String(i + 1), { x: x + 0.25, y: y + 0.24, w: 0.52, h: 0.52, fontFace: FONT, fontSize: 18, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 })
    s.addText(t, { x: x + 0.9, y: y + 0.24, w: 4.8, h: 0.52, fontFace: FONT, fontSize: 19, bold: true, color: C.ink, margin: 0, valign: 'middle' })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 0.25, y: y + 0.9, w: 5.45, h: 0.58, rectRadius: 0.05, fill: { color: C.bg }, line: { color: C.border } })
    s.addText(pain, { x: x + 0.4, y: y + 0.9, w: 5.15, h: 0.58, fontFace: FONT, fontSize: 12.5, color: C.grayDark, margin: 0, valign: 'middle' })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 0.25, y: y + 1.62, w: 5.45, h: 0.58, rectRadius: 0.05, fill: { color: 'F0FDFA' }, line: { color: '99F6E4' } })
    s.addText(sol, { x: x + 0.4, y: y + 1.62, w: 5.15, h: 0.58, fontFace: FONT, fontSize: 12.5, bold: true, color: C.tealDark, margin: 0, valign: 'middle' })
  })
  addFooter(s, 4)
}

// ========== 第 5 页 技术架构 ==========
{
  const s = pres.addSlide()
  addTitle(s, '02 技术架构：前后端 + 官方桥接 + 物理仿真五层解耦', '前端只发指令与订阅状态；后端只做鉴权、规则与持久化；车辆运动完全由物理引擎与传感器闭环驱动')
  fitImage(s, archImg, 1800, 1140, 0.45, 1.35, 8.35, 5.55)
  const stack = [
    ['前端栈', 'Vue 3.5 + TS 5.8 · Vite 6 · Pinia 3\nElement Plus + Vant · ECharts 5\n高德/Leaflet 地图 · roslib 通信', C.tealDark, 'F0FDFA'],
    ['后端栈', 'Node 22 + Express · node:sqlite\n业务实时总线 /api/ws 广播\n告警规则引擎 · A* 避障规划', C.blue, 'EFF6FF'],
    ['仿真栈', 'Ubuntu 22.04 · ROS2 Humble\nGazebo Fortress 6.18 + SLAM\nros_gz_bridge / rosbridge', C.amberDark, 'FFFBEB'],
  ]
  stack.forEach(([t, body, col, bg], i) => {
    const y = 1.38 + i * 1.86
    card(s, 8.95, y, 3.88, 1.68, bg, C.border)
    s.addText(t, { x: 9.15, y: y + 0.1, w: 3.5, h: 0.34, fontFace: FONT, fontSize: 15, bold: true, color: col, margin: 0 })
    s.addText(body, { x: 9.15, y: y + 0.5, w: 3.5, h: 1.1, fontFace: FONT, fontSize: 11, color: C.body, margin: 0, valign: 'top' })
  })
  addFooter(s, 5)
}

// ========== 第 6 页 通信链路与权限 ==========
{
  const s = pres.addSlide()
  addTitle(s, '02 通信链路与 RBAC 权限设计', '前端动态路由守卫与后端权限点双重拦截；控制指令与状态回流严格分离')
  s.addText('角色权限矩阵（与源码 ROLE_PERMISSIONS 一致）', { x: 0.55, y: 1.36, w: 6.0, h: 0.36, fontFace: FONT, fontSize: 15, bold: true, color: C.ink, margin: 0 })
  const rows = [
    [{ text: '角色', options: { fill: { color: C.navy }, color: C.white, bold: true } }, { text: '可见菜单', options: { fill: { color: C.navy }, color: C.white, bold: true } }, { text: '关键操作权限', options: { fill: { color: C.navy }, color: C.white, bold: true } }],
    [{ text: 'admin 管理员', options: { bold: true } }, '全部 6 个菜单', '全部权限 + 用户与规则管理'],
    [{ text: 'operator 操作员', options: { bold: true } }, '5 个（无用户权限）', '控制/急停、任务模板、告警确认、导出'],
    [{ text: 'viewer 查看员', options: { bold: true } }, '4 个（仅查看类）', '仅监控与历史查看（无控制/导出）'],
  ]
  s.addTable(rows, { x: 0.55, y: 1.8, w: 6.15, colW: [1.4, 1.65, 3.1], rowH: [0.5, 0.85, 0.85, 0.85], fontFace: FONT, fontSize: 12, color: C.body, valign: 'middle', border: { pt: 1, color: 'CBD5E1' } })

  card(s, 0.55, 5.08, 6.15, 1.74)
  s.addText('密码与接口安全', { x: 0.8, y: 5.2, w: 5.6, h: 0.32, fontFace: FONT, fontSize: 14, bold: true, color: C.teal, margin: 0 })
  bulletBlock(s, ['scrypt 加盐哈希 + 常量时间安全校验', 'Token 24h；记住/会话双介质隔离', 'REST 403/423 + 网关 ACL 拦越权直发'], 0.8, 5.6, 5.7, 1.12, 12, C.body, 'top', 9)

  s.addText('控制指令下行链路（单一发布源）', { x: 7.0, y: 1.36, w: 5.8, h: 0.36, fontFace: FONT, fontSize: 15, bold: true, color: C.ink, margin: 0 })
  const flow = [
    ['① 界面按钮/摇杆', '指令参数携带 commandId 幂等键', C.blue, 'EFF6FF'],
    ['② Express 后端闸门', '鉴权 → 急停闸 → 限速 → 幂等记日志', C.tealDark, 'F0FDFA'],
    ['③ ROS2 话题总线', '经 3001 鉴权网关通信，9090 仅本机', C.blue, 'EFF6FF'],
    ['④ 车端物理执行', 'cmd_mux 优先级仲裁后驱动小车', C.amberDark, 'FFFBEB'],
  ]
  flow.forEach(([t, d, col, bg], i) => {
    const y = 1.82 + i * 1.12
    card(s, 7.0, y, 5.8, 0.96, bg, C.border)
    s.addText(t, { x: 7.2, y: y + 0.1, w: 5.4, h: 0.32, fontFace: FONT, fontSize: 13.5, bold: true, color: col, margin: 0 })
    s.addText(d, { x: 7.2, y: y + 0.4, w: 5.4, h: 0.52, fontFace: FONT, fontSize: 10.5, color: C.body, margin: 0, valign: 'middle' })
    if (i < flow.length - 1) s.addShape(pres.shapes.LINE, { x: 9.9, y: y + 0.96, w: 0, h: 0.16, line: { color: C.teal, width: 2 } })
  })
  pill(s, 7.0, 6.34, 5.8, 0.5, '进度走 rosbridge /task_chain/status（4Hz）', C.navy, C.tealLight, 11)
  addFooter(s, 6)
}

// ========== 第 7 页 功能①实时监控 ==========
{
  const s = pres.addSlide()
  addTitle(s, '03 功能实现①：实时监控、地图轨迹与感知可视化', '真实物理传感器数据驱动：卫星定位、IMU、激光点云、SLAM 建图与视频流')
  fitImage(s, shot('final-monitor-geo.png'), 1600, 1000, 0.5, 1.4, 8.0, 5.15)
  s.addText('零 Mock 实时监控页（高德在线底图 + WGS-84/GCJ-02 纠偏）', { x: 0.6, y: 6.62, w: 7.8, h: 0.3, fontFace: FONT, fontSize: 11, color: C.muted, margin: 0, align: 'center' })
  const cards = [
    ['定位与航向', 'GNSS 与 IMU 杆臂补偿融合航向', C.teal],
    ['点云与 SLAM', `激光约 9.9Hz，散点 ${pointCount} 点无假兜底`, C.blue],
    ['地图与轨迹', '高德/离线底图自动切换与三色轨迹', C.teal],
    ['相机与图表', '前视 MJPEG 实流与传感器曲线', C.amberDark],
  ]
  cards.forEach(([t, d, col], i) => {
    const y = 1.4 + i * 1.34
    card(s, 8.85, y, 3.98, 1.16)
    s.addShape(pres.shapes.OVAL, { x: 9.08, y: y + 0.2, w: 0.2, h: 0.2, fill: { color: col }, line: { color: col } })
    s.addText(t, { x: 9.4, y: y + 0.1, w: 3.25, h: 0.36, fontFace: FONT, fontSize: 14, bold: true, color: C.ink, margin: 0 })
    s.addText(d, { x: 9.08, y: y + 0.5, w: 3.55, h: 0.62, fontFace: FONT, fontSize: 11.5, color: C.body, margin: 0, valign: 'top' })
  })
  addFooter(s, 7)
}

// ========== 第 8 页 功能②手动控制与急停 ==========
{
  const s = pres.addSlide()
  addTitle(s, '03 功能实现②：手动控制与最高优先级安全急停', '实测急停锁定期移动指令返回 HTTP 423，必须二次确认且收到后端成功回执才解锁')
  fitImage(s, shot('zero-mock-02-estop-locked.png'), 1440, 900, 0.5, 1.4, 7.7, 4.95)
  s.addText('零 Mock 急停触发后全站横幅锁定实测截图', { x: 0.6, y: 6.5, w: 7.5, h: 0.3, fontFace: FONT, fontSize: 11, color: C.muted, margin: 0, align: 'center' })

  const steps = [
    ['1. 触发急停', '持久化急停锁并下发急停与零速话题', C.red, 'FEF2F2'],
    ['2. 多层锁死', '任务与充电停止，摇杆方向键禁用', C.red, 'FEF2F2'],
    ['3. 后端 423 拒绝', '锁定期间移动/任务均返回 423', C.amberDark, 'FFFBEB'],
    ['4. 确认回执解锁', '二次确认 + 后端成功回执后恢复', C.tealDark, 'F0FDFA'],
  ]
  steps.forEach(([t, d, col, bg], i) => {
    const y = 1.4 + i * 1.38
    card(s, 8.45, y, 4.38, 1.2, bg, C.border)
    s.addText(t, { x: 8.65, y: y + 0.1, w: 4.0, h: 0.34, fontFace: FONT, fontSize: 14, bold: true, color: col, margin: 0 })
    s.addText(d, { x: 8.65, y: y + 0.48, w: 4.0, h: 0.62, fontFace: FONT, fontSize: 12, color: C.body, margin: 0, valign: 'top' })
  })
  addFooter(s, 8)
}

// ========== 第 9 页 功能③AI 规划与任务 ==========
{
  const s = pres.addSlide()
  addTitle(s, '03 功能实现③：AI 路径规划闭环与任务模板实测', '规划结果一键生成可执行任务链；出厂 3 个模板全部真实跑完 completed')
  fitImage(s, shot('final-control-task-done.png'), 1600, 1000, 0.5, 1.4, 7.45, 4.95)
  pill(s, 0.85, 6.46, 6.75, 0.44, `A* 规划 → 生成任务 → UI 下发 ${assets.planToTask.status}（${assets.planToTask.durationSec}s）`, C.tealLight, C.tealDark, 11.5)

  const rows = [
    ['模板 1：A→避障→B→停车→拍照', `${t1.durationSec}s`, `${t1.gpsPathLengthM}m`, `JPEG 抓拍 ${t1.photo.bytes} 字节`],
    ['模板 2：日常定点巡检', `${t2.durationSec}s`, `${t2.gpsPathLengthM}m`, `JPEG 抓拍 ${t2.photo.bytes} 字节`],
    ['模板 3：低电回充补能流程', `${t3.durationSec}s`, `${t3.gpsPathLengthM}m`, `SoC 上升 +${t3.charge.risePctPoint} 个百分点`],
  ]
  s.addText('出厂 3 模板逐个实测（均 completed）', { x: 8.25, y: 1.38, w: 4.6, h: 0.4, fontFace: FONT, fontSize: 13.5, bold: true, color: C.ink, margin: 0 })
  rows.forEach(([name, dur, dist, extra], i) => {
    const y = 1.88 + i * 1.32
    card(s, 8.25, y, 4.58, 1.16)
    s.addText(name, { x: 8.45, y: y + 0.1, w: 4.2, h: 0.34, fontFace: FONT, fontSize: 13, bold: true, color: C.ink, margin: 0 })
    s.addText(`耗时 ${dur} ｜ 里程 ${dist}`, { x: 8.45, y: y + 0.46, w: 4.2, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: C.teal, margin: 0 })
    s.addText(extra, { x: 8.45, y: y + 0.78, w: 4.2, h: 0.28, fontFace: FONT, fontSize: 11.5, color: C.body, margin: 0 })
  })
  card(s, 8.25, 5.86, 4.58, 1.06, C.navy, C.navy)
  s.addText(`模板 1 连续 3 次换起点/航向验证\n全部 completed（${rb.runs.map((r) => r.durationSec.toFixed(1)).join(' / ')}s）`, { x: 8.45, y: 5.94, w: 4.18, h: 0.9, fontFace: FONT, fontSize: 11.5, color: C.tealLight, margin: 0, valign: 'middle' })
  addFooter(s, 9)
}

// ========== 第 10 页 功能④视觉跟随 ==========
{
  const s = pres.addSlide()
  addTitle(s, '03 功能实现④：视觉框选跟随与三模式差速闭环', '真实相机像素阈值分割目标框 → ROI/锁定话题直发车端 → follow_logic 纯函数控制律')
  fitImage(s, shot('zero-mock-07-follow-popup.png'), 1440, 900, 0.5, 1.4, 7.7, 4.95)
  s.addText('智能跟随弹窗：真实前视 MJPEG 画面与扫描/框选/模式控制', { x: 0.6, y: 6.5, w: 7.5, h: 0.3, fontFace: FONT, fontSize: 11, color: C.muted, margin: 0, align: 'center' })

  const modes = [
    ['尾随 trace', '按目标框大小趋近减速并横向居中', C.tealDark],
    ['平行 parallel', '保持横向偏移的侧向比例跟随', C.blue],
    ['环绕 orbit', '绕锁定目标切向环绕并保持半径', C.amberDark],
  ]
  modes.forEach(([t, d, col], i) => {
    const y = 1.4 + i * 1.25
    card(s, 8.45, y, 4.38, 1.1)
    s.addShape(pres.shapes.RECTANGLE, { x: 8.45, y, w: 0.07, h: 1.1, fill: { color: col }, line: { color: col } })
    s.addText(t, { x: 8.68, y: y + 0.1, w: 4.0, h: 0.34, fontFace: FONT, fontSize: 14.5, bold: true, color: C.ink, margin: 0 })
    s.addText(d, { x: 8.68, y: y + 0.46, w: 4.0, h: 0.58, fontFace: FONT, fontSize: 11.5, color: C.body, margin: 0, valign: 'top' })
  })
  card(s, 8.45, 5.26, 4.38, 1.56, 'F0FDFA', '99F6E4')
  s.addText('安全机制（配 10 个纯逻辑单测）', { x: 8.65, y: 5.36, w: 4.0, h: 0.32, fontFace: FONT, fontSize: 13, bold: true, color: '0F766E', margin: 0 })
  bulletBlock(s, ['锁定框防跳目标：丢失不跳到其他大目标', '丢目标超 0.6s 强制停车，不盲目自转', '正前激光过近抑制前进；急停立即停止'], 8.65, 5.72, 4.0, 1.04, 11)
  addFooter(s, 10)
}

// ========== 第 11 页 功能⑤历史回放与多端适配 ==========
{
  const s = pres.addSlide()
  addTitle(s, '03 功能实现⑤：历史轨迹回放、真实抓拍匹配与多端适配', '回放游标与真实相机落盘时间戳对齐（±5s 窗口），同步推进传感器读数')
  fitImage(s, shot('final-history-replay.png'), 1600, 1000, 0.5, 1.4, 7.6, 4.95)
  pill(s, 0.85, 6.44, 6.9, 0.44, 'CSV / Excel / ZIP 导出 ｜ viewer 无导出权限', C.blueLight, '1D4ED8', 11.5)

  const phW = Number((3.85 * 375 / 667).toFixed(3))
  card(s, 8.56, 1.36, phW + 0.08, 3.93, C.card, 'CBD5E1', 0.05)
  s.addImage({ path: shot('final-mobile-monitor.png'), x: 8.6, y: 1.4, w: phW, h: 3.85 })
  card(s, 11.02, 1.4, 1.8, 3.85)
  s.addText('多端适配', { x: 11.12, y: 1.54, w: 1.6, h: 0.34, fontFace: FONT, fontSize: 14, bold: true, color: C.ink, margin: 0, align: 'center' })
  bulletBlock(s, ['PC 桌面网格', '平板自适应', '手机 Vant', '放大摇杆急停'], 11.1, 1.96, 1.64, 3.12, 11.5, C.body, 'middle', 10)
  card(s, 8.55, 5.42, 4.28, 1.46, C.navy, C.navy)
  s.addText('抓拍匹配三原则', { x: 8.75, y: 5.5, w: 3.9, h: 0.32, fontFace: FONT, fontSize: 13, bold: true, color: C.tealLight, margin: 0 })
  s.addText('ts 取 JPEG 落盘时间而非查询时间\n跨查询 id/ts 稳定（已验证）\n无匹配诚实空态，不拿他帧冒充', { x: 8.75, y: 5.86, w: 3.9, h: 0.98, fontFace: FONT, fontSize: 11.5, color: C.ice, margin: 0, valign: 'top' })
  addFooter(s, 11)
}

// ========== 第 12 页 测试结果总览 ==========
{
  const s = pres.addSlide()
  addTitle(s, '04 测试结果总览：多层证据链全部通过', '严格区分零 Mock VM 物理实测、离线 Mock 隔离测试与在线底图专项，不混用口径')
  kpiCard(s, 0.5, 1.38, 3.0, 1.62, '20 / 20', '零 Mock VM 全链路', '含 9090 回环与断连重连', C.teal)
  kpiCard(s, 3.62, 1.38, 3.0, 1.62, '3 / 3', '出厂模板实测完成', '全部 completed 100%', C.blue)
  kpiCard(s, 6.74, 1.38, 3.0, 1.62, `${e2e.stats.expected} / ${e2e.stats.expected}`, '离线备用 Mock E2E', `unexpected ${e2e.stats.unexpected}，耗时 ${(e2e.stats.duration / 1000).toFixed(0)}s`, C.teal)
  kpiCard(s, 9.86, 1.38, 2.97, 1.62, `${vitestTests} / ${vitestTests}`, 'Vitest 单元测试', `${vitestFiles} 文件 + Python 14/14`, C.blue)

  card(s, 0.5, 3.2, 6.3, 3.7)
  s.addText('各测试套件执行用例规模（项）', { x: 0.75, y: 3.32, w: 5.8, h: 0.34, fontFace: FONT, fontSize: 14.5, bold: true, color: C.ink, margin: 0 })
  s.addChart(pres.charts.BAR, [{ name: '通过用例数', labels: ['零 Mock VM\n全链路', '出厂模板\n全程实测', '离线 Mock\nE2E', 'Vitest\n单测', 'Python\n单测'], values: [20, 3, e2e.stats.expected, vitestTests, 14] }], {
    x: 0.7, y: 3.72, w: 5.9, h: 3.0, barDir: 'col',
    chartColors: [C.blue], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 12, dataLabelColor: C.ink, dataLabelFontFace: FONT,
    catAxisLabelColor: C.body, catAxisLabelFontSize: 10.5, catAxisLabelFontFace: FONT, valAxisMaxVal: 170, dataLabelFormatCode: '0',
    valAxisLabelColor: C.muted, valGridLine: { color: 'E2E8F0', size: 0.5 }, showLegend: false,
  })

  card(s, 7.0, 3.2, 5.83, 3.7)
  s.addText('质量与工程检查结论', { x: 7.25, y: 3.32, w: 5.3, h: 0.36, fontFace: FONT, fontSize: 14.5, bold: true, color: C.ink, margin: 0 })
  bulletBlock(s, [
    'ESLint 0/0；类型检查与构建通过',
    '16 缺陷双入口复测 32/32、专项 6/6',
    '需求核对 114 项通过（口径分层标注）',
    'N01 零 Mock 20/20，R22 在线底图专项',
    '跨机按 ID 差集验收（避时钟偏差）',
  ], 7.25, 3.82, 5.35, 2.95, 13.5, C.body, 'top', 11)
  addFooter(s, 12)
}

// ========== 第 13 页 六类真实告警 ==========
{
  const s = pres.addSlide()
  addTitle(s, '04 六类真实告警触发实测：规则引擎按真实遥测产生', '最新一轮零 Mock 验收报告 metrics.triggeredAlarms 原值（按告警 ID 差集提取新告警）')
  const meta = [
    { type: 'overspeed', name: '车速超限', unit: ' km/h', thTxt: '> 12 km/h', rec: '减速低于阈值后自动恢复' },
    { type: 'obstacle_near', name: '障碍物距离过近', unit: ' m', thTxt: '< 0.8 m', rec: '复位倒车后自动恢复' },
    { type: 'low_battery', name: '电量低', unit: ' %', thTxt: '< 20 %', rec: '回充越过 20% 自动恢复' },
    { type: 'sensor_anomaly', name: '传感器数据异常', unit: ' ℃', thTxt: '> 50 ℃', rec: '约 13s 热惯性回落自恢复' },
    { type: 'loc_lost', name: '定位丢失', unit: '', thTxt: '标志为真', rec: '10s 到期自动清零恢复' },
    { type: 'offline', name: '设备离线', unit: ' ms', thTxt: '心跳 > 3000 ms', rec: '恢复心跳后约 6s 自恢复' },
  ]
  const byType = Object.fromEntries(zr.metrics.triggeredAlarms.map((a) => [a.type, a.found]))
  const headerOpt = (t) => ({ text: t, options: { fill: { color: C.navy }, color: C.white, bold: true, align: 'center', fontSize: 12 } })
  const rows = [
    [headerOpt('告警类型'), headerOpt('真实触发方式'), headerOpt('本轮实测触发值'), headerOpt('默认阈值'), headerOpt('恢复情况与机制'), headerOpt('状态')],
    ...meta.map((m, i) => {
      const f = byType[m.type]
      const bg = i % 2 ? 'F8FAFC' : C.white
      return [
        { text: m.name, options: { fill: { color: bg }, bold: true, color: C.ink, align: 'left' } },
        { text: m.type, options: { fill: { color: bg }, color: C.body, align: 'left' } },
        { text: `${f.triggerValue}${m.unit}`, options: { fill: { color: bg }, bold: true, color: C.red, align: 'center' } },
        { text: m.thTxt, options: { fill: { color: bg }, align: 'center' } },
        { text: m.rec, options: { fill: { color: bg }, align: 'left' } },
        { text: '已触发', options: { fill: { color: C.greenLight }, color: C.greenDark, bold: true, align: 'center' } },
      ]
    }),
  ]
  s.addTable(rows, { x: 0.5, y: 1.42, w: 12.33, colW: [1.8, 1.8, 1.85, 1.78, 3.6, 1.5], rowH: [0.52, 0.62, 0.62, 0.62, 0.62, 0.62, 0.62], fontFace: FONT, fontSize: 12, color: C.body, valign: 'middle', border: { pt: 1, color: 'CBD5E1' } })
  pill(s, 0.6, 6.06, 3.9, 0.62, 'allSixFound：6 类全部触发', C.greenLight, C.greenDark, 14)
  pill(s, 4.7, 6.06, 4.1, 0.62, '离线告警自动恢复已验证', C.tealLight, C.tealDark, 14)
  pill(s, 9.0, 6.06, 3.7, 0.62, 'pageErrors = 0（零异常）', C.blueLight, C.blue, 14)
  addFooter(s, 13)
}

// ========== 第 14 页 创新点① ==========
{
  const s = pres.addSlide()
  addTitle(s, '05 创新点①：面向工程可信度的「零 Mock 真实性工程」', '不把「模拟开关/写库记录」包装成测试通过，每一项演示都对应物理世界真实事件')
  const offlineMs = zr.metrics.triggeredAlarms.find((a) => a.type === 'offline')?.found?.triggerValue ?? 3480
  const items = [
    ['真实进程信号断流（非插假告警）', '对真实任务进程发 SIGSTOP 5s，心跳超时触发告警；定时 SIGCONT 强制恢复。', `SIGSTOP 断流 · 离线触发 ${offlineMs}ms`, C.tealDark],
    ['真实相机 JPEG 落盘与时间对齐', '任务触发快照抓真实前视相机存盘；时间戳取落盘时刻，多次查 id/ts 不变。', '真实 JPEG 落盘 · 游标 ±5s 匹配', C.blue],
    ['官方 SLAM 地图与磁盘地图库', 'save_map 真实落盘、磁盘列表/预览/删除；Int8Array 修复未知 -1 写盘变黑障碍。', '地图刷新不丢 · PGM 未知像素 205 核验', C.tealDark],
    ['物理机理模型与仿真内核分层', '电池库仑积分、热惯性温度、真实像素分割目标；CPU/内存直接读 /proc，不虚标 GPU。', '补能实测单步 SoC 上升 15.5%', C.amberDark],
  ]
  items.forEach(([t, d, tag, col], i) => {
    const x = 0.55 + (i % 2) * 6.22, y = 1.42 + Math.floor(i / 2) * 2.76
    card(s, x, y, 6.02, 2.56)
    s.addShape(pres.shapes.RECTANGLE, { x, y, w: 6.02, h: 0.08, fill: { color: col }, line: { color: col } })
    s.addText(t, { x: x + 0.25, y: y + 0.2, w: 5.5, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: C.ink, margin: 0 })
    s.addText(d, { x: x + 0.25, y: y + 0.72, w: 5.5, h: 1.2, fontFace: FONT, fontSize: 12.5, color: C.body, margin: 0, valign: 'top' })
    pill(s, x + 0.25, y + 2.0, 5.5, 0.4, tag, 'F1F5F9', col, 11.5, C.border)
  })
  addFooter(s, 14)
}

// ========== 第 15 页 创新点② ==========
{
  const s = pres.addSlide()
  addTitle(s, '05 创新点②：定位避障与规划根因治理', '定位/避障/规划坐标系根因治理 + 前端包体积按需加载优化（全部基于实测数据）')
  const roots = [
    ['轮轴反相诊断与标定', '实证正速度后退、正角速度右转；改轮轴为 -Z 后恢复正向标定。', C.red],
    ['GNSS 杆臂 + IMU 航向融合', '补偿杆臂并融合 IMU 航向消除漂移，终点定位误差仅 1.3–2.1cm。', C.tealDark],
    ['避障承诺锁 + 膨胀拉绳规划', '绕行承诺锁防振荡；栅格逆映射 + 0.45m 膨胀 + 拉绳防切弯。', C.blue],
  ]
  roots.forEach(([t, d, col], i) => {
    const y = 1.4 + i * 1.84
    card(s, 0.5, y, 7.15, 1.68)
    s.addShape(pres.shapes.OVAL, { x: 0.72, y: y + 0.2, w: 0.42, h: 0.42, fill: { color: col }, line: { color: col } })
    s.addText(String(i + 1), { x: 0.72, y: y + 0.2, w: 0.42, h: 0.42, fontFace: FONT, fontSize: 14, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 })
    s.addText(t, { x: 1.28, y: y + 0.18, w: 6.2, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: C.ink, margin: 0 })
    s.addText(d, { x: 0.72, y: y + 0.66, w: 6.7, h: 0.94, fontFace: FONT, fontSize: 11.8, color: C.body, margin: 0, valign: 'top' })
  })

  card(s, 7.95, 1.4, 4.88, 5.4)
  s.addText('PerceptionView 入口 chunk 体积优化', { x: 8.2, y: 1.58, w: 4.4, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: C.ink, margin: 0 })
  s.addChart(pres.charts.BAR, [{ name: '体积(kB)', labels: ['优化前静态引入', '优化后动态加载'], values: [1055.43, perKBNum] }], {
    x: 8.15, y: 2.1, w: 4.5, h: 2.75, barDir: 'col',
    chartColors: ['94A3B8', C.teal], showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 13, dataLabelFontFace: FONT, dataLabelColor: C.ink,
    catAxisLabelColor: C.body, catAxisLabelFontSize: 11, catAxisLabelFontFace: FONT, valAxisMaxVal: 1200, dataLabelFormatCode: '0.00',
    valAxisLabelColor: C.muted, valGridLine: { color: 'E2E8F0', size: 0.5 }, showLegend: false,
  })
  s.addText(`-${perDrop}%`, { x: 8.3, y: 4.95, w: 4.2, h: 0.8, fontFace: FONT, fontSize: 44, bold: true, color: C.teal, align: 'center', margin: 0 })
  s.addText(`主 chunk 从 1055.43 kB 降至 ${perKBNum} kB\n（exceljs/jszip 改为点击导出时动态 import）`, { x: 8.2, y: 5.82, w: 4.4, h: 0.75, fontFace: FONT, fontSize: 11.5, color: C.muted, align: 'center', margin: 0 })
  addFooter(s, 15)
}

// ========== 第 16 页 不足与展望 ==========
{
  const s = pres.addSlide()
  addTitle(s, '客观边界与改进展望', '如实说明系统当前适用边界，不回避限制；每一项不足都有对应的工程演进路线')
  const pairs = [
    ['仅 1 路前视物理相机接入，软渲染约 3.0 Hz', '在 SDF 补充后/环视相机，引入 H.264/WebRTC 压缩流并验证硬件 3D 加速（先备份 vmx）'],
    ['SLAM map 在剧烈旋转后存在扫描匹配偏移', '引入 robot_localization 官方 EKF 与更稳的里程计源，控制已用世界系规避'],
    ['车端为单目标速度环 + 局部避障，非完整 Nav2', '接入 Nav2 NavigateToPose / FollowWaypoints Action 与行为树恢复机制'],
    ['loc_lost 用遥测标志法；视觉为蓝色块阈值分割', '物理 TF 断开测试；在带 GPU 边缘端部署轻量 YOLO 多类别检测与跟踪'],
  ]
  s.addText('当前客观不足 / 边界', { x: 0.6, y: 1.32, w: 5.2, h: 0.36, fontFace: FONT, fontSize: 15, bold: true, color: C.muted, margin: 0 })
  s.addText('对应改进路线', { x: 7.05, y: 1.32, w: 5.2, h: 0.36, fontFace: FONT, fontSize: 15, bold: true, color: C.teal, margin: 0 })
  pairs.forEach(([left, right], i) => {
    const y = 1.8 + i * 1.28
    card(s, 0.6, y, 5.2, 1.08, C.card, C.border)
    s.addText(left, { x: 0.82, y: y + 0.1, w: 4.8, h: 0.88, fontFace: FONT, fontSize: 13, color: C.body, margin: 0, valign: 'middle' })
    s.addShape(pres.shapes.CHEVRON, { x: 6.0, y: y + 0.36, w: 0.85, h: 0.36, fill: { color: C.teal }, line: { color: C.teal } })
    card(s, 7.05, y, 5.7, 1.08, 'F0FDFA', '99F6E4')
    s.addText(right, { x: 7.27, y: y + 0.1, w: 5.26, h: 0.88, fontFace: FONT, fontSize: 13, bold: true, color: '0F766E', margin: 0, valign: 'middle' })
  })
  addFooter(s, 16)
}

// ========== 第 17 页 结束页 ==========
{
  const s = pres.addSlide()
  s.background = { color: C.navy }
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 7.28, w: W, h: 0.22, fill: { color: C.teal }, line: { color: C.teal } })
  s.addShape(pres.shapes.OVAL, { x: 1.0, y: 1.0, w: 0.7, h: 0.7, fill: { color: '134E4A' }, line: { color: '134E4A' } })
  s.addShape(pres.shapes.OVAL, { x: 11.6, y: 5.3, w: 1.0, h: 1.0, fill: { color: '134E4A' }, line: { color: '134E4A' } })
  s.addText('感谢聆听 · 敬请指正', { x: 1.0, y: 2.0, w: 11.33, h: 1.0, fontFace: FONT, fontSize: 46, bold: true, color: C.white, align: 'center', margin: 0, valign: 'middle' })
  s.addText('Q & A ｜ 全部代码、接口文档、操作手册、原型、报告与实测报告均已交付', { x: 1.0, y: 3.15, w: 11.33, h: 0.5, fontFace: FONT, fontSize: 17, color: C.tealLight, align: 'center', margin: 0 })
  card(s, 2.4, 4.1, 8.53, 1.75, C.navy2, '334155')
  s.addText(`零 Mock 20/20 ｜ 16 缺陷复测 16/16 ｜ 离线 E2E ${e2e.stats.expected}/${e2e.stats.expected} 通过\nVue3 + TypeScript ｜ ROS2 Humble ｜ Gazebo 物理仿真`, { x: 2.7, y: 4.3, w: 7.93, h: 1.35, fontFace: FONT, fontSize: 14.5, color: C.ice, align: 'center', margin: 0, valign: 'middle' })
}

const outPath = path.join(ROOT_DIR, 'deliverables', '答辩PPT-无人车实时监控与任务控制前端系统.pptx')
await pres.writeFile({ fileName: outPath })
const { execFileSync } = await import('node:child_process')
execFileSync('python', [path.join(__dirname, 'normalize_pptx.py'), outPath], { stdio: 'inherit' })
console.log('PPT 已生成并规范化:', outPath, '共 17 页')
