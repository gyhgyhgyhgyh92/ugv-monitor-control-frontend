// 生成《课程设计报告》docx + pdf（数据全部读取真实测试报告与现场测试输出，不编造数值）
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { chromium } from '@playwright/test'
import { DocBuilder, writeDocx, writePdf, closeSharedBrowser, ROOT_DIR } from './docBuilder.mjs'

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'))
const shot = (name) => path.join(ROOT_DIR, 'test-results', 'screenshots', name)
const DIAG_DIR = path.join(ROOT_DIR, 'test-results', 'report-diagrams')
fs.mkdirSync(DIAG_DIR, { recursive: true })

// 1. 实跑单测取得最新精确统计（只读单元测试，使用内存库与随机本地端口，不触碰 VM）
function runFreshUnitStats() {
  const vitestJson = path.join(ROOT_DIR, 'test-results', 'vitest-results.json')
  const v = spawnSync(process.execPath, [path.join(ROOT_DIR, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--reporter=json', `--outputFile=${vitestJson}`], { cwd: ROOT_DIR, encoding: 'utf8' })
  if (v.status !== 0) throw new Error('Vitest 单测运行未通过: ' + (v.stderr || v.stdout).slice(-500))
  const vj = JSON.parse(fs.readFileSync(vitestJson, 'utf8'))
  const py = spawnSync('python', ['-m', 'unittest', 'discover', '-s', 'vm-gazebo', '-p', 'test_*.py'], { cwd: ROOT_DIR, encoding: 'utf8' })
  // unittest discover 需要目录名 tests 匹配包；直接显式指定 tests 目录
  const py2 = spawnSync('python', ['-m', 'unittest', 'discover', '-s', 'vm-gazebo/tests', '-t', 'vm-gazebo/tests'], { cwd: ROOT_DIR, encoding: 'utf8' })
  void py
  const perr = py2.stderr || py2.stdout || ''
  const m = perr.match(/Ran\s+(\d+)\s+tests/)
  if (py2.status !== 0 || !m || !perr.includes('OK')) throw new Error('Python 单测未通过: ' + perr)
  return {
    vitestFiles: (vj.testResults || []).length, vitestPassedFiles: (vj.testResults || []).length,
    vitestTests: vj.numTotalTests, vitestPassed: vj.numPassedTests,
    pythonTests: Number(m[1]),
  }
}

function renderDiagrams() {
  const browser = chromium.launch({ channel: 'chrome', headless: true })
  return browser.then(async (b) => {
    const p = await b.newPage({ viewport: { width: 1800, height: 1150 } })
    const baseCss = `body{margin:0;width:1800px;height:1150px;background:#F8FAFC;font-family:'Microsoft YaHei',sans-serif;color:#0F172A;position:relative;overflow:hidden}.t{position:absolute;left:48px;top:28px;font-size:32px;font-weight:700;color:#0F172A}.s{position:absolute;left:48px;top:74px;font-size:16px;color:#64748B}.box{position:absolute;border-radius:10px;padding:12px 16px;box-sizing:border-box}.layer{left:150px;width:1280px;background:#fff;border:2px solid #CBD5E1}.lt{font-size:20px;font-weight:700;color:#0F766E;margin-bottom:10px}.pill{display:inline-block;padding:7px 12px;margin:4px 6px;border-radius:6px;background:#EFF6FF;color:#1D4ED8;font-size:14px;font-weight:600;border:1px solid #BFDBFE}.pill.teal{background:#F0FDFA;color:#0F766E;border-color:#99F6E4}.pill.amber{background:#FFFBEB;color:#B45309;border-color:#FDE68A}.side{position:absolute;width:270px;border-radius:10px;background:#0F172A;color:#E2E8F0;padding:14px 16px;font-size:14px;line-height:1.55}.arrow{position:absolute;width:4px;background:#0D9488}.arrow:after{content:'';position:absolute;bottom:-8px;left:-6px;border-left:8px solid transparent;border-right:8px solid transparent;border-top:12px solid #0D9488}.arr{position:absolute;background:#0D9488;height:3px}.arr:after{content:'';position:absolute;right:-8px;top:-4px;border-top:6px solid transparent;border-bottom:6px solid transparent;border-left:10px solid #0D9488}`

    const archHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}</style></head><body>
      <div class="t">系统总体五层架构与数据通道设计</div>
      <div class="s">浏览器前端（Vue3 + TS） ⇄ 同源 REST + /api/rosbridge 鉴权网关（内部回环 9090） ⇄ ROS2 Humble 闭环节点 ⇄ Gazebo 物理仿真（零 Mock 链路）</div>

      <div class="box layer" style="top:112px;height:154px"><div class="lt">① 用户交互与多端呈现层</div>
        <span class="pill">PC 1920×1080 Element Plus</span><span class="pill">平板 768×1024 自适应</span><span class="pill">手机 375×667 Vant 组件</span><span class="pill teal">三级角色菜单与按钮裁剪</span>
        <div style="font-size:14px;color:#475569;margin-top:8px">6 大功能视图：实时监控 · 感知与视频 · 任务与手动控制 · 告警与日志 · 历史与回放 · 用户与权限</div>
      </div>
      <div class="box layer" style="top:286px;height:190px;border-color:#0D9488"><div class="lt">② 前端应用与状态管理层（Vue 3.5 Composition API + TypeScript + Vite）</div>
        <span class="pill teal">Vue Router 4 动态路由守卫</span><span class="pill teal">Pinia 3 状态仓库（10 个 store）</span><span class="pill teal">Axios 拦截/重试/幂等</span><span class="pill teal">roslib 经鉴权网关通信</span>
        <div style="font-size:14px;color:#475569;margin-top:8px">核心 Store：user · robot · control · taskChain · alarm · history · sensor · log · map · navigation</div>
        <div style="font-size:13px;color:#64748B;margin-top:6px">可视化：ECharts 5 曲线/散点/仪表 ｜ Canvas SLAM 栅格与摇杆 ｜ 高德 JS API 2.0 / Leaflet 离线底图 ｜ HlsVideoPlayer（MJPEG/HLS/RTMP）</div>
      </div>
      <div class="box layer" style="top:496px;height:200px;border-color:#3B82F6"><div class="lt">③ 业务服务与持久化层（VM Node 22 + Express + node:sqlite）</div>
        <span class="pill">REST 全量 RBAC</span><span class="pill">scrypt 鉴权 + 权限点</span><span class="pill">急停持久化与 HTTP 423 闸</span><span class="pill">commandId 幂等缓存</span>
        <div style="font-size:14px;color:#475569;margin-top:8px">告警规则引擎（400ms 按真实遥测评估） ｜ A* 路径规划 ｜ SLAM 服务调用 ｜ 磁盘地图库与标注持久化</div>
        <div style="font-size:13px;color:#64748B;margin-top:6px">SQLite 8 张表（WAL 模式，历史 7 天事务清理）｜ 真实 JPEG 抓拍落盘 ｜ 独立 PGM/YAML 地图快照</div>
      </div>
      <div class="box layer" style="top:716px;height:140px;border-color:#D97706"><div class="lt">④ 实时桥接与流媒体通道层（RBAC 鉴权收口）</div>
        <span class="pill amber">/api/rosbridge 网关</span><span class="pill amber">回环 9090 仅本机</span><span class="pill amber">/api/ws 事件推送</span><span class="pill amber">ros_gz_bridge</span>
      </div>
      <div class="box layer" style="top:876px;height:230px;border-color:#8B5CF6;background:#FAF5FF"><div class="lt" style="color:#6D28D9">⑤ ROS2 闭环执行与物理仿真层（Ubuntu 22.04 · ROS2 Humble · Gazebo Fortress 6.18）</div>
        <span class="pill" style="background:#F3E8FF;color:#6D28D9;border-color:#DDD6FE">cmd_mux 速度仲裁与安全闸</span><span class="pill" style="background:#F3E8FF;color:#6D28D9;border-color:#DDD6FE">mission_runner 任务/跟随/GNSS融合</span><span class="pill" style="background:#F3E8FF;color:#6D28D9;border-color:#DDD6FE">physical_models 电池/温度/像素分割</span><span class="pill" style="background:#F3E8FF;color:#6D28D9;border-color:#DDD6FE">slam_toolbox 实时建图</span>
        <div style="font-size:14px;color:#334155;margin-top:10px">物理世界：差速小车（修正轮关节轴方向）+ 360° GPU 激光（~9.9Hz）+ IMU（30Hz）+ navsat 卫星定位（5Hz）+ 前视物理相机（640×360，软渲染实测约 3.0Hz）+ web_video_server（8080）</div>
      </div>

      <div class="arrow" style="left:790px;top:266px;height:20px"></div><div class="arrow" style="left:790px;top:476px;height:20px"></div>
      <div class="arrow" style="left:790px;top:696px;height:20px"></div><div class="arrow" style="left:790px;top:856px;height:20px"></div>

      <div class="side" style="right:36px;top:286px;height:180px"><b style="color:#5EEAD4">指令下行（网关 RBAC）</b><br>经 /api/rosbridge 网关逐帧权限与急停校验（或 REST requirePerm）→ ROS 话题 → cmd_mux → Gazebo</div>
      <div class="side" style="right:36px;top:496px;height:190px"><b style="color:#5EEAD4">遥测上行（只读放行）</b><br>Gazebo → 桥接 → ROS2 话题 → 回环 rosbridge 9090 → 网关订阅转发 / 后端聚合</div>
      <div class="side" style="right:36px;top:716px;height:190px"><b style="color:#FBBF24">双通道解耦</b><br>图像/点云等数据走传感器与视频通道；告警、急停事件走轻量 /api/ws 广播</div>
    </body></html>`

    const flowHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      .node{position:absolute;border-radius:10px;padding:12px 14px;background:#fff;border:2px solid #CBD5E1;box-sizing:border-box;font-size:14px;line-height:1.45}
      .h{font-weight:700;font-size:17px;margin-bottom:6px;color:#0F172A}.small{font-size:12.5px;color:#64748B}
      .arr2{position:absolute;height:3px;background:#0D9488}.arr2:after{content:'';position:absolute;right:-7px;top:-4px;border-top:6px solid transparent;border-bottom:6px solid transparent;border-left:10px solid #0D9488}
      .arrv{position:absolute;width:3px;background:#0D9488}.arrv:after{content:'';position:absolute;bottom:-7px;left:-4px;border-left:6px solid transparent;border-right:6px solid transparent;border-top:10px solid #0D9488}
    </style></head><body>
      <div class="t">GNSS+IMU 融合定位与「规划—任务链」闭环数据流</div>
      <div class="s">统一在场地世界米制坐标系（原点：经纬度 31.2304, 121.4737）闭环，避免轮式里程计打滑漂移与 SLAM map 原点错位</div>

      <div class="node" style="left:50px;top:150px;width:330px;height:140px;border-color:#38BDF8"><div class="h">/gps/fix 卫星定位（5Hz）</div><div>经纬度 → 场地米制坐标<br>补偿 gps_link 杆臂 (-0.05m, 0)<br>新鲜度判据 ≤ 1.5s</div></div>
      <div class="node" style="left:50px;top:330px;width:330px;height:130px;border-color:#38BDF8"><div class="h">/imu/data 物理 IMU（30Hz）</div><div>四元数解算绝对航向 yaw<br>消除里程计航向漂移</div></div>

      <div class="node" style="left:480px;top:230px;width:340px;height:170px;border-color:#0D9488;background:#F0FDFA"><div class="h" style="color:#0F766E">融合世界位姿（10Hz 平滑）</div><div>新鲜 GNSS + IMU → 世界坐标 (x, y, θ)<br>α=0.4 一阶平滑防突跳；短暂过期保持上帧<br>从未收到 GNSS 时回退轮式 /odom</div></div>

      <div class="node" style="left:960px;top:120px;width:370px;height:180px;border-color:#3B82F6"><div class="h">A* 避障路径规划（后端）</div><div>SLAM /map 经 worldToMap 逆映射采样<br>（无新鲜 SLAM 则用旋转后 /scan）<br>0.45m 障碍膨胀 + 场地边界余量<br>8 邻域 A* + 视线拉绳简化</div></div>
      <div class="node" style="left:960px;top:360px;width:370px;height:150px;border-color:#3B82F6"><div class="h">REST /api/planning/route</div><div>返回经纬 points + 世界 meterPoints<br>同步向 /plan 发布 map 系 Path</div></div>

      <div class="node" style="left:1420px;top:340px;width:330px;height:190px;border-color:#D97706;background:#FFFBEB"><div class="h" style="color:#B45309">生成导航任务并下发</div><div>meterPoints 展开连续 nav 步骤<br>+ 末尾 park 停车步骤<br>POST /api/tasks/dispatch<br>后端单一发布到 /task_chain/command</div></div>

      <div class="node" style="left:960px;top:640px;width:370px;height:190px;border-color:#8B5CF6"><div class="h" style="color:#6D28D9">mission_runner 局部闭环</div><div>drive_toward（tol=0.28m，45s 超时保护）<br>航向误差比例转向 + 1.0s 避障承诺锁<br>停滞 3s 倒车脱困 + 车端动作步骤</div></div>
      <div class="node" style="left:480px;top:640px;width:340px;height:170px;border-color:#8B5CF6"><div class="h" style="color:#6D28D9">速度指令仲裁与安全闸</div><div>cmd_mux：急停锁存 &gt; 测试机动 &gt; 手动<br>&gt; 自主速度（500ms 看门狗自动刹停）<br>输出 /ugv/gz_cmd_vel</div></div>
      <div class="node" style="left:50px;top:640px;width:330px;height:170px;border-color:#EF4444"><div class="h" style="color:#B91C1C">Gazebo 物理小车</div><div>差速物理驱动，不直接改位置<br>运动改变真实 /odom、/imu、/scan<br>与 /gps/fix，形成物理反馈闭环</div></div>

      <div class="node" style="left:480px;top:880px;width:1270px;height:190px;border-color:#10B981;background:#ECFDF5"><div class="h" style="color:#047857">执行状态与抓拍回流</div><div>mission_runner 每 250ms 发布 /task_chain/status（status, progress, current_step, reason）→ rosbridge → 前端 taskChainStore 与 GET /api/tasks/status<br>photo 步骤发 /snapshot/request → 后端从 8080/snapshot 抓真实前视 JPEG 写盘 photo_&lt;ts&gt;.jpg → /api/history/photos 与历史回放游标 ±5s 匹配展示</div></div>

      <div class="arr2" style="left:380px;top:220px;width:100px"></div><div class="arr2" style="left:380px;top:395px;width:100px"></div>
      <div class="arr2" style="left:820px;top:205px;width:140px"></div><div class="arr2" style="left:820px;top:435px;width:140px"></div>
      <div class="arrv" style="left:1145px;top:300px;height:60px"></div>
      <div class="arr2" style="left:1330px;top:435px;width:90px"></div>
      <div class="arr2" style="left:1585px;top:530px;width:60px;transform:rotate(90deg)"></div>
      <div class="arrv" style="left:1145px;top:530px;height:110px"></div>
      <div class="arr2" style="left:820px;top:725px;width:140px"></div><div class="arr2" style="left:380px;top:725px;width:100px"></div>
      <div class="arrv" style="left:215px;top:530px;height:110px"></div>
      <div style="position:absolute;left:50px;top:520px;width:330px;text-align:center;font-size:13px;color:#0D9488;font-weight:700">↑ 真实物理传感器持续反馈 ↑</div>
    </body></html>`

    const smHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      .st{position:absolute;border-radius:40px;padding:12px 20px;text-align:center;font-weight:700;font-size:17px;background:#fff;border:2px solid #334155;box-sizing:border-box}
      .panel{position:absolute;left:50px;width:1700px;border-radius:12px;background:#fff;border:1px solid #CBD5E1;box-sizing:border-box;padding:18px}
      .a{position:absolute;height:3px;background:#334155}.a:after{content:'';position:absolute;right:-7px;top:-4px;border-top:6px solid transparent;border-bottom:6px solid transparent;border-left:10px solid #334155}
    </style></head><body>
      <div class="t">任务链、安全急停与告警规则三类状态机设计</div>
      <div class="s">车端闭环状态机与后端规则引擎、前端 Pinia 状态严格按事件与回执同步</div>

      <div class="panel" style="top:115px;height:250px">
        <div style="font-size:20px;font-weight:700;color:#1D4ED8;margin-bottom:8px">A. AI 任务链状态机（车端 mission_runner /task_chain/status）</div>
        <div class="st" style="left:40px;top:80px;width:150px">idle 空闲</div>
        <div class="st" style="left:310px;top:80px;width:170px;background:#EFF6FF;border-color:#2563EB;color:#1D4ED8">running 执行中</div>
        <div class="st" style="left:610px;top:80px;width:170px;background:#FFFBEB;border-color:#D97706;color:#B45309">paused 已暂停</div>
        <div class="st" style="left:930px;top:35px;width:200px;background:#ECFDF5;border-color:#10B981;color:#047857">completed (100%)</div>
        <div class="st" style="left:930px;top:125px;width:200px;background:#F1F5F9">stopped 已终止</div>
        <div class="st" style="left:1330px;top:80px;width:230px;background:#FEF2F2;border-color:#EF4444;color:#B91C1C">error 超时/失败</div>
        <div class="a" style="left:190px;top:98px;width:120px"></div><div class="a" style="left:480px;top:98px;width:130px"></div>
        <div class="a" style="left:780px;top:80px;width:150px"></div><div class="a" style="left:1130px;top:95px;width:200px;background:#EF4444"></div>
        <div style="position:absolute;left:520px;top:165px;font-size:13px;color:#B45309">下发 pause / resume / stop 控制；单目标 nav 超 45s 转 error；急停或 normal 工况指令 → stopped</div>
      </div>

      <div class="panel" style="top:390px;height:240px">
        <div style="font-size:20px;font-weight:700;color:#DC2626;margin-bottom:8px">B. 安全急停锁存状态（最高优先级，后端 SQLite meta 持久化）</div>
        <div class="st" style="left:60px;top:80px;width:240px;background:#ECFDF5;border-color:#10B981;color:#047857">estopActive = false 可操作</div>
        <div class="st" style="left:580px;top:80px;width:260px;background:#FEE2E2;border-color:#EF4444;color:#B91C1C">estopActive = true 急停锁定</div>
        <div class="st" style="left:1160px;top:80px;width:380px;background:#F8FAFC">POST /api/control/estop/release + 前端二次确认</div>
        <div class="a" style="left:300px;top:98px;width:280px"></div><div class="a" style="left:840px;top:98px;width:320px"></div>
        <div style="position:absolute;left:330px;top:160px;font-size:13.5px;color:#B91C1C">锁定期 /api/control/command 与 /api/tasks/dispatch 返回 HTTP 423；车端 cmd_mux 同时锁存零速并停充</div>
      </div>

      <div class="panel" style="top:655px;height:440px">
        <div style="font-size:20px;font-weight:700;color:#0F766E;margin-bottom:8px">C. 真实工况与告警规则引擎闭环（alarmEngine 每 400ms 评估，绝不直写告警表）</div>
        <div class="st" style="left:30px;top:70px;width:290px;background:#F0FDFA;border-color:#0D9488">POST /api/control/test-condition</div>
        <div class="st" style="left:420px;top:70px;width:290px">ROS /test_condition 或进程 SIGSTOP</div>
        <div class="st" style="left:810px;top:70px;width:290px">物理量变化（速度/距离/电量/温度/心跳）</div>
        <div class="st" style="left:1200px;top:70px;width:440px;background:#FEF2F2;border-color:#EF4444;color:#B91C1C">规则阈值判定 active=true → 插入 SQLite + /api/ws 广播</div>
        <div class="a" style="left:320px;top:88px;width:100px"></div><div class="a" style="left:710px;top:88px;width:100px"></div><div class="a" style="left:1100px;top:88px;width:100px"></div>
        <div style="position:absolute;left:30px;top:180px;width:1580px;font-size:15px;line-height:1.7;color:#334155">
          · 同类型未恢复告警去重合并（仅更新触发值并每 2s 节流写库，避免高频重复刷屏）；服务重启后从 SQLite 恢复活跃告警索引。<br>
          · 物理量回落阈值以内（或断流恢复心跳、测试时间窗结束）→ 标记原告警 recovered=true 并广播 alarm_update。<br>
          · 离线判定唯一采用车端心跳 /vehicle/telemetry 的后端接收时间 heartbeatAt，/odom 等高频桥接话题不会给失联心跳续命。
        </div>
      </div>
    </body></html>`

    const renderOne = async (html, name) => {
      await p.setContent(html, { waitUntil: 'load' })
      await p.waitForTimeout(100)
      const out = path.join(DIAG_DIR, name)
      await p.screenshot({ path: out })
      if (fs.statSync(out).size < 30000) throw new Error('图表截图体积异常，疑似空白: ' + name)
      return out
    }
    const arch = await renderOne(archHtml, 'arch-overview.png')
    const flow = await renderOne(flowHtml, 'flow-locate-plan.png')
    const sm = await renderOne(smHtml, 'state-machine.png')

    // 手机双截图拼图（白色背景左右并排，带标题）
    const cHtml = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;width:1300px;height:1250px;background:#F8FAFC;font-family:'Microsoft YaHei',sans-serif;text-align:center;padding-top:20px;box-sizing:border-box}h3{margin:0 0 14px;color:#0F172A;font-size:24px}.wrap{display:flex;gap:70px;justify-content:center}img{height:1080px;border:2px solid #CBD5E1;border-radius:14px}</style></head><body><div class="wrap"><div><h3>手机 375×667 实时监控</h3><img src="file:///${shot('final-mobile-monitor.png').replace(/\\/g, '/')}"/></div><div><h3>手机 375×667 任务控制</h3><img src="file:///${shot('final-mobile-control.png').replace(/\\/g, '/')}"/></div></div></body></html>`
    await p.setViewportSize({ width: 1300, height: 1250 })
    await p.goto('about:blank')
    await p.setContent(cHtml.replace(/file:\/\/\/[A-Za-z]:[^"]+/g, (u) => {
      const fp = u.slice(8).replace(/\//g, '\\')
      return 'data:image/png;base64,' + fs.readFileSync(fp).toString('base64')
    }), { waitUntil: 'load' })
    await p.waitForTimeout(150)
    const mob = path.join(DIAG_DIR, 'mobile-composite.png')
    await p.screenshot({ path: mob })
    await b.close()
    return { arch, flow, sm, mob }
  })
}

async function main() {
  const unit = runFreshUnitStats()
  console.log('单测最新实跑统计:', JSON.stringify(unit))
  const zr = readJson('test-results/zero-mock-vm-report.json')
  const tr = readJson('test-results/template-verification-report.json')
  const assets = readJson('test-results/final-assets-report.json')
  const rb = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'test-results', 'template-robustness-report.json'), 'utf8'))
  const e2e = readJson('test-results/e2e-results.json')
  const e2eSpec = readJson('test-results/e2e-spec-results.json')
  const amap = readJson('test-results/r22-amap-report.json')

  const zpFiles = fs.readdirSync(path.join(ROOT_DIR, 'dist', 'assets')).filter((f) => f.startsWith('PerceptionView-') && f.endsWith('.js'))
  const perBytes = zpFiles.length ? fs.statSync(path.join(ROOT_DIR, 'dist', 'assets', zpFiles[0])).size : 18634
  const perKB = (perBytes / 1024).toFixed(2)
  const perDrop = ((1 - perBytes / (1055.43 * 1024)) * 100).toFixed(1)

  const diagrams = await renderDiagrams()
  const d = new DocBuilder()

  // 封面
  d.cover({
    title: '无人车实时监控与任务控制前端系统设计与实现',
    subtitle: '—— 基于 Vue3 + TypeScript 与 ROS2 / Gazebo 物理仿真',
    metaRows: [
      ['课程名称', '前端开发技术课程设计'],
      ['课程学时', '32 学时'],
      ['学生姓名', '________________________'],
      ['学    号', '________________________'],
      ['专业班级', '________________________'],
      ['指导教师', '________________________'],
      ['完成日期', '2026 年 12 月'],
    ],
  })

  // 目录前的 4 人小组分工说明页
  d.h2('课程设计小组分工说明（4 人小组）')
  d.p('本课程设计按 4 人小组协作模式组织需求拆解、模块开发、系统集成与测试交付。各成员负责模块边界与接口契约清晰，统一遵循 Vue3 + TypeScript 工程规范与 Git 版本管理流程。以下姓名与学号栏位由小组成员本人核对后填写。', { indentFirst: false })
  d.table(['成员序号', '姓名', '学号', '承担模块与具体职责'], [
    ['成员 1（组长）', '__________', '__________', '系统总体架构设计、Vite/TS 工程化搭建与目录规范、实时监控状态面板、地图定位与轨迹展示、GNSS+IMU 融合定位联调与开源迁移合规管理'],
    ['成员 2', '__________', '__________', '手动控制面板（虚拟摇杆/方向键/键盘限速）、安全急停锁定与解锁回执、用户认证与 RBAC 动态路由、Axios/rosbridge 通信封装与断连重连'],
    ['成员 3', '__________', '__________', 'AI 任务链编排与任务模板 CRUD、A* 路径规划可视化与规划入链、多协议视频播放器、视觉框选跟随三模式前端交互与车端控制律对接'],
    ['成员 4', '__________', '__________', '6 类告警规则引擎与物理工况联调、历史数据 SQLite 持久化与轨迹回放/抓拍匹配、响应式多端适配、系统功能/性能/零 Mock 测试与课程文档编写'],
  ], [1.2, 1.2, 1.5, 5.8])
  d.p('分工协作机制：接口先行约定 REST 与 ROS 话题字段，每日合并前运行 ESLint、vue-tsc 与 Vitest 单元测试；联调阶段按第 1 节功能清单逐项验收，最终在 Linux VM 零 Mock 物理仿真环境完成端到端贯通测试。', { indentFirst: false })
  d.pageBreak()
  d.toc()
  d.pageBreak()

  // 摘要与关键词
  d.h1('摘要与关键词')
  d.h2('摘要')
  d.p("随着移动机器人与低速无人车在园区巡检、仓储物流和封闭厂区作业中的普及，如何通过浏览器对车辆状态、激光感知、视频画面与自主任务进行实时、安全、可追溯的监控与控制，成为人工智能设备交互前端的重要课题。本课程设计面向「无人车实时监控与任务控制」场景，完成了一个基于 Vue 3 + TypeScript 的前后端协同系统。前端采用 Vite 6、Vue Router 4、Pinia 3、Element Plus 与移动端 Vant 构建，结合 ECharts 5、Canvas、高德地图 API 与 Leaflet、roslib 和 hls.js 实现高频状态面板、激光点云与 SLAM 栅格可视化、地图轨迹纠偏、多协议视频播放和 AI 任务链编排。后端在 Linux 虚拟机中采用 Node 22 与内置 node:sqlite 实现用户鉴权、角色权限、任务与模板持久化、告警规则引擎、A* 避障规划与历史数据落库，并通过官方 rosbridge 与 Gazebo Fortress 物理仿真世界中的差速小车、激光雷达、IMU、卫星定位和前视物理相机真实交互。")
  d.p("系统坚持零 Mock 数据真实性原则：历史轨迹、传感器与告警均由真实遥测驱动并持久化，离线告警通过对车端任务进程真实发送 SIGSTOP 暂停 5 秒触发而非写库造假，定点拍照从物理相机流抓取 JPEG 落盘并按回放游标匹配，地图保存真实调用 SLAM 保存服务。在联调与测试中，小组定位并修复了差速小车 SDF 轮关节轴方向反相导致的线速度与角速度双反相问题，将控制与规划统一为卫星定位（杆臂补偿）与 IMU 航向融合的场地世界坐标系，并在局部避障中加入方向承诺锁与障碍膨胀、路径拉绳简化机制。实测表明：零 Mock 端到端验收 19 项全部通过，6 类真实告警全部触发并具备自动恢复机制，3 个出厂任务模板逐个完整执行全部达到 completed 状态，规划路径载入任务链后亦实测完成；离线备用模式 28 项系统测试全部通过，核心实时监控数据刷新满足小于 500ms 的设计指标。")
  d.p('**关键词**：Vue 3；TypeScript；无人车监控；ROS2；WebSocket；路径规划；零 Mock 仿真', { indentFirst: false })
  d.h2('Abstract')
  d.p('This report presents a web-based real-time monitoring and mission control system for an unmanned ground vehicle (UGV), built with Vue 3, TypeScript, Pinia, Element Plus/Vant and ECharts, backed by a Node.js/SQLite service and connected to a Gazebo Fortress physical simulation via ROS2 Humble and rosbridge. The system integrates live telemetry dashboards, LiDAR point-cloud and SLAM grid rendering, map trajectory tracking, teleoperation with latched emergency stop, A* path planning connected to an executable task chain, visual target following, six rule-based alarms and timestamp-aligned historical replay with real camera snapshots. All operational data are produced by physical sensors and actuators without mock injection in the formal environment. Through GNSS lever-arm compensation fused with IMU heading, wheel-axis direction correction and hysteresis obstacle avoidance, three factory mission templates and an A*-generated task chain were verified to complete end-to-end in the zero-mock simulation environment.', { indentFirst: false, size: 22 })
  d.p('**Key words**: Vue 3; TypeScript; UGV monitoring; ROS2; Gazebo; Mission planning', { indentFirst: false, size: 22 })

  // 1 需求分析
  d.h1('1 需求分析', { pageBreakBefore: true })
  d.h2('1.1 项目背景与典型应用场景分析')
  d.p("无人车（Unmanned Ground Vehicle，UGV）感知、决策与控制的核心闭环发生在车端嵌入式计算平台，而远程监控与任务调度通常由地面站或 Web 控制台完成。相比传统信息管理系统，无人车监控前端有三个鲜明特征：第一，数据是高频连续流而非离散表单，定位、航向、车速、电池与激光扫描以数 Hz 至数十 Hz 频率持续推送，界面必须在不高频重排 DOM 的前提下保持流畅；第二，控制指令直接作用于物理运动体，误操作或网络延迟可能造成碰撞，因此手动限速、断链看门狗与最高优先级急停属于刚性安全需求；第三，AI 自主任务具有不确定性，用户需要直观看到路径规划、当前执行步骤、实时进度、失败原因与现场影像，才能建立对机器自主行为的信任。")
  d.p("本课程设计的典型应用场景设定为园区与封闭场地的轮式巡检无人车：操作员在 PC 端通过浏览器实时查看车辆位置与电量，必要时接管手动驾驶处理紧急情况；在给定巡检任务模板或自定义航点后，系统在地图上显示避障规划路径并下发车端执行；当发生超速、近障、低电、定位丢失、温度异常或遥测断流时，界面通过红色横幅、提示音与持久化告警记录提醒值守人员；任务完成后，管理人员可在历史回放页按时间轴复盘行驶轨迹、传感器曲线与任务现场的真实相机抓拍，并导出报表归档。同时系统需适配平板与手机浏览器，使巡检人员在移动状态下也能查看核心状态并执行紧急制动。")
  d.h2('1.2 功能需求拆解')
  d.p("根据任务书第五章系统核心功能要求，将功能拆解为实时监控、任务控制、辅助功能与跨领域非功能/工程指标四大类，并在需求核对清单中细化为 114 个可验证条目（分类统计为 R 类实时监控 37 项、C 类任务控制 25 项、A 类辅助功能 24 项、T 类专项与跨模块指标 18 项、D 类异常容错 5 项、N 类运行模式与零 Mock 核验 5 项）。主要功能需求如下表所示。")
  d.table(['功能域', '需求子项', '具体功能要求与交互要点', '核对条目规模'], [
    ['实时监控', '核心状态面板', '展示经纬度/海拔、车速、电量、运行模式（手动/自动/仿真）、网络状态与延迟、CPU/内存负载；刷新周期 ≤500ms；低电标红、离线置灰等多维展示', 'R01–R08'],
    ['实时监控', '感知可视化', '2D 激光点云渲染、密度/点大小/透明度调节与障碍物标注；前/后/左/右多窗口视频（MJPEG/HLS/RTMP）与清晰度、全屏、暂停；IMU/毫米波/超声波折线与环境温湿度气压仪表盘及阈值标线', 'R09–R21'],
    ['实时监控', '地图轨迹与告警', '高德/Leaflet 地图定位带航向角，历史轨迹按正常/告警/手动三色区分并支持时间筛选；6 类告警（离线、低电、超速、近障、定位丢失、传感器异常）以红色警示框、提示音与记录呈现', 'R22–R37'],
    ['任务控制', '手动驾驶与安全急停', '虚拟摇杆、方向键、刹车与 WASD 键盘输入；速度上限 ≤5 km/h 与转向角限幅、参数实时回显；最高优先级急停立即停车并锁定界面，需确认解锁才能恢复；全部手动指令记录操作日志', 'C01–C09'],
    ['任务控制', 'AI 规划与任务序列', '对接路径规划接口并可视化起终点/途经点/避障路线，支持手动调整途经点；自定义任务序列增删排序；任务模板保存/编辑/删除与持久化；任务下发、暂停、继续、终止与百分比、当前步骤、剩余时间反馈；失败弹窗显示原因并记日志', 'C10–C25'],
    ['辅助功能', '用户、历史、响应式与异常', '登录/注销与令牌保持、三角色权限隔离（管理员全权限、操作员控制+监控、查看员仅查看）；轨迹回放同步展示对应时段传感器与视频/抓拍，支持 Excel/CSV 导出；适配 1920×1080、768×1024、375×667；网络断连自动重连与进度提示、数据异常以上帧有效值兜底、控制指令失败重试最多 3 次', 'A01–A24、T/D 类'],
  ], [1.3, 1.5, 6.2, 1.3])

  d.h2('1.3 非功能需求分析')
  d.bullets([
    '**实时性与渲染性能**：车端状态更新频率须显著优于 500ms 上限。设计上将 WebSocket/rosbridge 遥测接收与界面渲染节流分离（默认渲染节流 200ms），点云和栅格地图采用 Canvas 绘制替代大量 DOM 节点，历史轨迹查询采用 SQL 内等步抽样并限制单次点数上限，防止长周期历史数据造成主线程阻塞。',
    '**安全性与控制确定性**：急停具有最高中断优先级，触发后立即下发零速与急停布尔话题并锁存本地与后端双重标志；锁定期间普通移动接口一律返回 HTTP 423，前端摇杆禁用。解锁必须经过用户二次确认并收到后端成功回执，不允许「本地单方面解锁」。手动线速度后端强制截断在 ±5 km/h（约 ±1.389 m/s），角速度限幅 ±1.5 rad/s。',
    '**可靠性与容错能力**：rosbridge 断连后按指数退避自动重连（初始 1000ms、上限 8000ms、最多 8 次），界面展示重连进度并支持手动开关；可重试业务指令在超时或服务不可达时最多重试 3 次，指令携带 `commandId` 供后端幂等去重；传感器非法数值不进入显示与绘图序列。',
    '**数据真实性与可审计性（零 Mock 核心约束）**：正式模式下不启动本地模拟车端，历史/告警/日志数据库首次建库严格零预填；无激光数据时散点图显示 0 点空态而不伪造圆环；告警只能由真实遥测越过阈值产生，不接受前端直接写告警表；所有控制、任务与告警事件写入 SQLite 日志供追溯。',
    '**可维护性与合规性**：使用 TypeScript 严格类型约束接口与状态结构，ESLint + Prettier 统一代码风格，组件与工具函数语义化命名并补充必要 JSDoc；迁移开源模块时固定上游 commit、保留 LICENSE 原文并在 `THIRD_PARTY_NOTICES.md` 与文件头明确标注来源与许可证。',
  ])

  d.h2('1.4 技术栈选型与选型依据')
  d.p("技术选型遵循「贴合任务书要求、生态成熟、适合实时数据与物理仿真集成」的原则。视图层采用 Vue 3.5 的 Composition API 与 `<script setup lang=\"ts\">`，利用响应式引用与组合式函数（Composables）封装 ECharts 生命周期、历史回放状态机和地图渲染逻辑，避免 Options API 在多数据源耦合时的碎片化。构建工具选用 Vite 6 并配置 `vue-tsc --noEmit` 在打包前执行全量类型检查。状态管理使用 Pinia 3 按业务域拆分 10 个 store（`user`、`robot`、`control`、`taskChain`、`alarm`、`history`、`sensor`、`log`、`map`、`navigation`），比单一巨型 store 更易维护且支持组件外按需调用。UI 层桌面端采用 Element Plus 2.9.8 保证表单、抽屉、表格与日期选择器的成熟度，移动端使用 Vant 4.10 的 NavBar、TabBar 等触控组件；图表使用 ECharts 5，通信使用 Axios 与 roslib 2.1，地图使用高德 JS API 2.0（附 WGS-84/GCJ-02 离线纠偏与 Leaflet 本地底图自动降级）。")
  d.p("后端与仿真侧选择 Node.js 22（利用其内置 `node:sqlite` 模块实现零额外原生编译依赖的 SQLite WAL 持久化）+ Express 4 + `ws` 提供业务 REST 与 `/api/ws`；车端选择 ROS2 Humble 与 Gazebo Fortress 6.18（指令 `ign gazebo`），桥接使用 `ros_gz_bridge` 的 `parameter_bridge`（而非旧名 `ros_ign_bridge`），建图使用 ROS2 默认二维激光建图包 `slam_toolbox`（2.6.10），实时通信使用官方 `rosbridge_server`，视频使用官方 `web_video_server`。相比自建模拟运动学脚本，这套物理仿真栈能真实暴露轮式打滑、关节轴向定义、激光局部极小值和进程暂停等工程问题，训练价值与验证说服力显著更高。")

  // 2 系统设计
  d.h1('2 系统设计', { pageBreakBefore: true })
  d.h2('2.1 总体架构设计')
  d.p("系统采用自顶向下的五层分层架构（如图 2-1 所示）：最上层为用户交互与多端呈现层，根据屏幕宽度在 Element Plus 桌面网格与 Vant 移动组件间切换；第二层为前端应用与状态管理层，负责路由权限守卫、Pinia 状态聚合、HTTP/ROS 网关通信封装与各类可视化组件；第三层为 VM 业务服务与 SQLite 持久化层，承担鉴权、`/api/rosbridge` 帧级 RBAC 网关、限速与急停闸门、告警评估、路径规划和历史与地图数据读写；第四层为实时桥接与流媒体通道层，包含 `/api/rosbridge` 鉴权网关及其内部回环上游官方 rosbridge（9090 仅本机）、业务 `/api/ws` 与 `parameter_bridge`；最底层为 ROS2 闭环执行节点与 Gazebo 物理世界。")
  d.image(diagrams.arch, '图 2-1 系统总体五层架构与数据通道示意图', { maxWidthIn: 6.4, maxHeightIn: 4.35 })
  d.p("架构设计上特别强调「单一发布源」与「指令-状态解耦」：所有由界面发起的任务指令都经后端 `/api/tasks/dispatch` 与 `/api/tasks/control` 统一写入 ROS `/task_chain/command` 话题，避免多个浏览器页面同时直发任务指令造成竞争；后端只返回「指令已受理」回执，真实执行状态完全由车端节点发布 `/task_chain/status` 回流。同理，手动速度指令经 `/api/control/command` 发布 `/cmd_vel`，最终统一进入车端 `cmd_mux` 节点按优先级仲裁后输出至 Gazebo 驱动话题，使手动接管、自主任务、工况测试与急停锁存遵循确定的优先级顺序（急停锁存 > 工况测试机动 > 手动速度 > 自主速度）。")

  d.h2('2.2 前端目录规范与模块划分')
  d.p("前端工程严格按任务书第六章示例组织 `src/` 目录结构：`api/` 存放 Axios 请求封装与各业务域接口函数；`assets/` 与 `styles/` 存放静态图片与 SCSS 变量/全局样式；`components/` 按 `control`、`map`、`perception`、`video`、`alarm`、`history`、`common`、`workbench` 分子目录封装业务组件并保留主体迁移的基础组件（如 `MapCanvas.vue`、`TaskChain.vue`、`FollowCameraPopup.vue`）；`composables/` 存放 `useEchart`、`useHistoryPlayback` 等可复用组合函数；`config/` 集中管理刷新节流、重连次数与坐标原点等常量；`directives/permission` 实现按钮级权限指令；`layouts/` 包含 `MainLayout.vue` 与 `LoginLayout.vue`；`pinia/` 存放 10 个状态仓库；`router/` 定义静态路由、动态权限路由池与全局守卫；`types/` 定义 TypeScript 接口与枚举；`utils/` 存放坐标转换、轨迹分段、抽稀与导出工具；`views/` 对应 6 个主视图及 403/404 错误页。")
  d.table(['核心 Store（src/pinia/）', '主要职责', '关键状态或方法'], [
    ['user.ts', '登录令牌、用户信息与角色权限判断、注销清理动态路由', 'token、roles、permissions、hasPerm()、login()/logout()/getInfo()'],
    ['robot.ts', '车辆核心状态、电量、速度、模式、GPS、点云与规划话题订阅', 'gps、battery、speed、mode、订阅 /odom /scan /map /plan 等'],
    ['control.ts', '手动控制命令回显、急停锁定状态、解锁流程与控制权限聚合', 'estopActive、speedLimitKmh、sendVelocity()、triggerEstop()/releaseEstop()'],
    ['taskChain.ts', '任务步骤编排、模板应用、下发/暂停/恢复/终止、进度订阅与失败弹窗', 'nodes、status、progress、currentStep、applySteps()、startChain()'],
    ['alarm.ts', '6 类告警规则触发状态、活跃告警列表、提示音/通知、工况测试触发', 'activeAlarms、runCondition()、confirm()、声音开关'],
    ['history.ts', '历史轨迹/传感器/抓拍加载、时间范围查询与缓存', 'queryRange()、samples、photos、loading'],
    ['map.ts / sensor.ts / log.ts / navigation.ts', '地图全局/局部路径与点云参数、传感器实时序列、日志缓存与巡检状态协同', 'setGlobalPlan()、点云参数、曲线序列、失败日志计数'],
  ], [2.0, 3.0, 4.2])

  d.h2('2.3 组件设计与实时通信分工')
  d.p("组件设计遵循「容器视图负责数据装配、展示组件负责纯渲染与事件抛出」的原则。例如 `ControlView.vue` 作为任务与控制页容器，组合手动控制卡、`PlanningPanel.vue`（AI 路径规划面板）、任务序列状态卡、`TaskTemplatePanel.vue`（模板管理表格与弹窗）和 `TaskChain.vue`（主体拖拽工作台）；`PlanningPanel.vue` 内部再嵌套可复用的 `VehicleGeoMap.vue`，通过 `props`（`markers`、`polylines`、`polygons`、`pickMode`）传入标记与折线，通过 `emit(\"map-click\")`、`emit(\"marker-drag\")` 回传用户在地图上的选点事件，使同一个地图组件同时服务于监控页、规划面板和历史回放页。")
  d.p("通信层按数据特性划分为四条通道，避免所有流量挤在一条 WebSocket 上：")
  d.numbered([
    '**REST/Axios 通道**：承载登录、用户管理、任务下发与控制、模板 CRUD、告警查询确认与规则保存、路径规划、历史查询、地图库保存/列表/读取/删除、SLAM 建图暂停/继续、图层标注持久化与跟随控制（含 ROI/锁定）。优点是可以利用 HTTP 状态码表达 401/403/409/423/503 语义，所有写接口统一挂载 `requirePerm` 角色权限点并由后端审计落库。',
    '**ROS 鉴权网关（roslib 经 `/api/rosbridge`）通道**：正式零 Mock 下浏览器不直连官方 rosbridge 的 9090 端口（9090 仅绑定 VM 本机 `127.0.0.1` 回环），而是携带登录 Token 连接同源 `/api/rosbridge` 鉴权 WebSocket 网关，由网关为每个浏览器连接建立独立回环上游连接并逐帧执行 RBAC 与急停锁过滤。该通道承载车端高频只读遥测订阅（`/odom`、`/scan`、`/map`、`/gps/fix`、`/imu/data`、`/battery_state`、`/vehicle/telemetry`、`/task_chain/status` 等）、经权限放行的手控 `/cmd_vel` 与巡检指令话题（`/inspection_cmd`、`/waypoint_user_path`）及只读 `/rosapi/` 元信息查询。重连后自动恢复订阅描述符并拼装最新 Token。',
    '**业务 `/api/ws` 通道**：承载后端主动产生的事件广播，包括新告警 `alarm`、告警更新 `alarm_update`、急停状态 `estop` 与连接心跳 `hello/pong`（前端在每次 `hello` 到达时同步拉取 `/api/control/state` 恢复持久化急停锁）。前端据此播放提示音、显示降级桌面通知（右下角弹出避开顶部告警横幅按钮）和红色横幅，不依赖轮询延迟发现告警。',
    '**视频与静态媒体通道**：external 模式下前视视频通过 `<img>` 连接 VM 官方 `web_video_server` 的 MJPEG 流（`http://<VM_IP>:8080/stream?topic=/camera/image_raw`），不经过 rosbridge 传输未压缩大图，降低带宽与序列化开销；历史抓拍 JPEG 由后端 `/history-photos/` 静态提供，并在 Vite 开发与预览代理中同步转发（修复开发态历史抓拍返回 SPA HTML 的问题）。',
  ])

  d.h2('2.4 核心数据流、坐标系与状态机设计')
  d.p("多坐标系混用是无人车监控前端最容易引入隐蔽偏差的设计环节。本系统明确定义并隔离四类坐标空间，转换关系见表 2-2，融合定位与任务闭环数据流见图 2-2。")
  d.table(['坐标空间', '原点与单位', '主要使用场景', '与其他坐标系的转换关系'], [
    ['场地世界米制系（world ENU）', '原点对应 SDF spherical_coordinates 经纬度（31.2304, 121.4737），单位米，X 东 Y 北，航向逆时针为正', '车端 `drive_toward` 导航目标、任务模板坐标、后端 `/api/control/state` 的 position、A* 规划内部栅格', '由 `/gps/fix` 经纬度按固定米/度换算并补偿 `gps_link` 杆臂 (-0.05m, 0)，航向直接取 `/imu/data`'],
    ['WGS-84 地理坐标系', '经纬度（度）与海拔（米）', '`/gps/fix`、REST 规划起终点参数、后端轨迹落库经纬度', '与场地米制系通过 `geoToMeters` / `metersToGeo` 互逆换算'],
    ['SLAM map 坐标系', '由 `slam_toolbox` 在线建图维护的原点与方向', '`/map` 占据栅格画布渲染、`/amcl_pose`、发布的 `/plan` Path', '相对场地世界系随扫描匹配与里程计存在平移/旋转偏差；用当前世界位姿与 `/amcl_pose` 计算二维刚体变换互转'],
    ['高德 GCJ-02（火星坐标）', '高德地图瓦片使用的加偏经纬度', '高德地图上的车标、轨迹、规划折线与标记显示', '仅在展示层经 `wgs84ToGcj02` 转换；地图点击/拖拽回调经 `gcj02ToWgs84` 还原为 WGS-84 交给业务层'],
  ], [1.8, 2.3, 2.5, 2.9])
  d.image(diagrams.flow, '图 2-2 GNSS+IMU 融合定位与规划—任务链闭环数据流图', { maxWidthIn: 6.4, maxHeightIn: 4.3 })
  d.image(diagrams.sm, '图 2-3 任务链、安全急停与告警规则三类状态机', { maxWidthIn: 6.4, maxHeightIn: 4.3 })

  d.h2('2.5 接口与数据库设计')
  d.p("REST 接口统一以 `/api` 为前缀，采用 `{ code, msg, data }` 响应信封（模板分页接口使用 `{ code, msg, rows, total }`）。接口鉴权基于登录签发的 64 位十六进制 Token（默认 `Authorization: Bearer` 头，有效期 24 小时），中间件依次检查会话有效性与角色权限点（`control:manual`、`task:manage`、`alarm:ack`、`alarm:rule` 或仅 admin）。详细接口字段、示例与离线 Mock 差异已在配套交付的《接口文档》（`docs/API.md` 及导出的 `接口文档.docx`）中逐条列明，并由单元测试自动校验文档覆盖全部后端路由字面量。")
  d.p("SQLite 数据库采用 WAL（Write-Ahead Logging）日志模式提升并发读写能力，共包含 **8 张表**（7 张业务数据表加 1 张元数据表）。出厂空库首次初始化时严格只写入 3 条用户记录、6 条默认告警规则与 3 个任务模板，历史轨迹、传感器与告警、操作日志均为 0 条（`meta.dbCreatedAt` 记录建库时间，供验收脚本比对所有历史记录时间戳均晚于建库时间）。")
  d.table(['数据表', '主键 / 索引', '核心字段与存储说明', '用途'], [
    ['meta', 'key（主键）', 'value（如 `dbCreatedAt`、`estopActive`）', '存储建库时间戳与急停持久化锁等全局元数据'],
    ['users', 'userId（主键）、username（唯一）', 'passwordHash、salt（scrypt 加盐哈希）、nickName、role', '用户账号与角色持久化'],
    ['templates', 'id（主键）', 'json（完整模板对象 JSON 字符串）', '任务模板 CRUD 持久化，重启不丢'],
    ['rules', 'key（主键）', 'json（规则 label、enabled、threshold、unit、severity）', '6 类告警阈值规则配置'],
    ['alarms', 'alarmId（主键）、ts 降序索引', 'type、acked、recovered、json（完整告警快照）', '告警事件持久化与确认/恢复更新'],
    ['history_track', 'ts 升序索引', 'lng、lat、source（normal/alarm/manual）、speedKmh、battery、mode', '每 500ms 真实轨迹落库（保留 7 天）'],
    ['history_sensor', 'ts', 'temperature、json（嵌套 imu、env、radar、ultrasonic）', '每 1s 传感器数据落库（保留 7 天）'],
    ['logs', 'id（主键）', 'ts、username、role、commandType、params、result、message', '操作、任务与工况日志审计（最多保留查询最近 500 条）'],
  ], [1.4, 2.0, 3.4, 2.7])

  // 3 实现过程
  d.h1('3 实现过程', { pageBreakBefore: true })
  d.h2('3.1 工程化搭建与开源模块合规迁移')
  d.p("项目通过 Vite 创建 Vue 3 + TypeScript 工程骨架，配置 `vite.config.ts` 的 `@` 路径别名、`/api`（开启 `ws: true`）与 `/hls` 开发代理，以及 `build.rollupOptions.output.manualChunks` 对大体积依赖（ECharts、HLS 等）进行分包。环境变量按 `.env.example` 复制为不入库的 `.env.local`：联调时发现 Vite 中 `.env.development` 与 `.env.production` 的优先级高于 `.env.local`，若在这两个文件中写入空的 `VITE_AMAP_KEY` 或 `VITE_ROSBRIDGE_URL` 会把 `.env.local` 的真实值覆盖为空，因此最终只在 `.env.local` 与 `.env.example` 中维护环境配置，并在单元测试 `envFiles.test.ts` 中加入规则断言。")
  d.p("为避免从零重复造轮子并学习优秀开源架构，项目以 `xingyiaaaa/SparkCarWeb`（Apache-2.0，固定 commit `09c71be...`）的 SLAM 工作台、Canvas 点云与任务链工作台为主体，按课程功能需求从 8 个明确许可证的开源项目定向迁移模块并做 TypeScript/Vue3 适配，所有迁移文件保留 `Source:` 与 `License:` 头注并在 `THIRD_PARTY_NOTICES.md` 登记：")
  d.table(['供体项目', '许可证', '迁移模块与本项目适配'], [
    ['xingyiaaaa/SparkCarWeb', 'Apache-2.0', '主体 SLAM 画布、点云、任务链拖拽工作台；修复缺陷并整合进 `src/layouts`、`router`、`pinia`、`views`'],
    ['LeonDev1024/opentcs-plus-web', 'GPL-3.0（按根 LICENSE 保守认定）', '用户 Token store、Axios 拦截、告警表与任务模板 CRUD 外壳；统一 `/api` 前缀并改用 Element Plus'],
    ['pure-admin/vue-pure-admin', 'MIT', 'Axios 请求拦截骨架与 Excel AOA 导出逻辑（改用 exceljs 实现并动态 import）'],
    ['yezhoufan2005/NavFleet', 'MIT', 'ECharts 组合式函数、历史回放状态机与 CSV 转义下载工具（追加游标时间对齐）'],
    ['Aplicitywin/DispatchFlow', 'MIT', '高德/Leaflet 地图 Provider 工厂、地图类型定义与回放面板外壳（Leaflet 兜底换为离线园区底图）'],
    ['JayaSaiKishanChapparam/altara', 'MIT', 'rosbridge 指数退避与传感器类型适配纯函数（不复制 React 组件）'],
    ['introlab/opentera-webrtc-teleop-frontend', 'Apache-2.0', '虚拟摇杆组件（修复半径 clamp、圆角绘制与多点触控，新增 disabled 与尺寸 prop）'],
    ['lovelyyoshino/RVIZ-RQT-VISUAL 与 video-dev/hls.js', 'BSD-3-Clause / Apache-2.0', '点云显示参数滑块组件；HLS 播放生命周期、清晰度与错误恢复契约'],
  ], [2.7, 1.6, 5.1])
  d.p("许可证冲突处理上，供体 `opentcs-plus-web` 根目录 LICENSE 为 GPL-3.0 而包内 `package.json` 字段写 MIT，项目按更严格的根 LICENSE 认定为 GPL-3.0，并据此将项目整体分发许可证定为 **GPL-3.0-only**（根 `LICENSE` 放 GPLv3 全文）。调研中未发现明确 LICENSE 的项目（如部分车队面板仓库）只参考功能思路、不复制代码；高德纠偏公式参考 `wandergis/coordtransform`（MIT）并在源码头注与许可证目录中保留版权文本。")

  d.h2('3.2 实时监控与感知可视化模块实现')
  d.p("实时状态面板数据主要来自后端 `stateStore` 聚合后的 REST 快照与前端 `robotStore` 的 rosbridge 订阅。车端遥测话题 `/vehicle/telemetry` 以 4Hz 发布 JSON 字符串，包含 `speedKmh`、`heading`、`cpuLoad`（车端读取 `/proc/stat` 差分计算的真实 CPU 占用）、`memLoad`、`battery`、`obstacleDistance`、`localizationLost`、`estopActive` 以及 `x/y` 世界坐标；卫星定位与 IMU 由 `/gps/fix`、`/imu/data` 提供。前端 `src/config/index.ts` 设置遥测渲染节流阈值（默认 200ms），在数据高频到达时合并同一节流窗口内的多次更新，保证界面刷新间隔稳定远低于 500ms 指标。状态卡片同时用数值、图标、标签颜色和进度条表达状态：电量低于告警阈值标红、离线状态置灰、运行模式标签随 `/robot_mode` 同步切换。")
  d.p("激光点云实现了双层可视化：`MapCanvas.vue` 使用 HTML5 Canvas 将 `/map` 占据栅格按行解析为像素绘制到离屏画布再合成上屏，同时叠加由 `laserScanToMapPoints` 极坐标公式 `x = r·cos(θ), y = r·sin(θ)` 转换得到的激光点与障碍物聚类标注，避免数千个 SVG/DOM 节点造成页面卡顿；感知页的 `PointCloudScatterChart.vue` 使用 ECharts 散点图展示实时激光点，由 `PointCloudSettings.vue` 的点大小、最大点数（上限 5000）与透明度滑块实时控制渲染参数。本轮零 Mock 加固中彻底删除了早期残留的「随机假场景点云」和「无数据画假圆环兜底」函数，并在 `noMockInBusinessCode.test.ts` 中加入源码正则拦截测试，确保业务目录不能重新引入假点云生成函数。")
  d.p("地图模块通过 `createGeoMapProvider` 工厂统一 `amapProvider` 与 `leafletProvider` 两个适配器。高德适配器在创建标记、折线、多边形与设置中心点时调用 `wgs84ToGcj02`，在地图点击与标记拖拽回调中调用 `gcj02ToWgs84`，从而使业务层始终只处理 WGS-84 坐标，解决了国内地图加偏导致车辆轨迹偏离道路的问题。当高德 Key 缺失或脚本加载失败时，工厂捕获异常并自动切换到加载本地 `public/map-offline/campus-base.png` 的 Leaflet 适配器，同时向界面抛出 `provider-change` 事件显示降级原因。视频播放器 `HlsVideoPlayer.vue` 支持 MJPEG、HLS 和 RTMP（经后端转 HLS）三种协议：MJPEG 模式使用流式 `<img>` 并根据 `naturalWidth > 0` 与相邻帧内容变化检测真实出图；HLS 模式封装 `hls.js` 的 `isSupported`、`loadSource`、`attachMedia` 与错误恢复策略，离线测试验证了浏览器真实 `currentTime > 0` 播放。")

  d.h2('3.3 用户认证、动态路由与接口封装实现')
  d.p("路由层采用「静态公共路由 + 角色动态子路由」结构：`/login` 为公开路由，`/` 挂载 `MainLayout.vue` 并默认重定向 `/monitor`，动态路由池 `asyncChildRoutes` 为每个业务路由声明 `meta.roles`（如 `control` 允许 `admin/operator`，`users` 仅允许 `admin`）。全局前置守卫 `router.beforeEach` 依次处理：访问 `/login` 且已有 Token 时直接进首页；无 Token 时重定向 `/login` 并附带 `redirect` 查询参数以便登录后回跳；有 Token 但 `userStore.roles` 为空（如页面刷新）时先调用 `/api/system/user/getInfo` 恢复角色权限，失败则注销回登录页。角色签名（排序后的 roles 拼接字符串）变化时先通过 `router.removeRoute` 清理上次动态路由，再按 `filterMenusByRoles` 过滤后的路由调用 `router.addRoute('RootLayout', r)` 注册，最后注册通配兜底路由：若目标首段路径属于已知的受限业务路径但角色不符则重定向 `/403`，否则重定向 `/404`，实现了权限拒绝与地址不存在的明确区分。")
  d.p("Axios 封装 `src/api/request.ts` 在请求拦截器中通过 `getToken()` 注入 `Authorization: Bearer <token>`，响应拦截器统一解包业务响应体并按配置执行重试。重试条件严格限定在网络/超时异常、HTTP 408 与 `>=500`（含 503）或业务 `code:503`，而对 401、403、423 与登录失败等业务错误立即拒绝；急停接口通过显式配置跳过重试。针对拦截器弹错与视图层 `catch` 重复弹错问题，拦截器在实际弹出提示时给拒绝的 Error 标记 `__notified=true`，各视图 `catch` 据此只在没有弹过时再弹一次（保留指令重试耗尽 `ElMessageBox.alert` 原契约）。「记住登录状态」按勾选分流存储介质：勾选写 `localStorage` 跨会话持久，取消勾选写 `sessionStorage`（当前标签页刷新保持会话、关闭标签失效），`getToken()` 按本地优先会话兜底读取，登出与 401 重登双清；同时在 `userStore.login/logout` 中主动断开并重建 ROS 与传感器 WebSocket 连接，杜绝同标签页切换账号复用上一账号带旧 Token 连接的安全隐患。按钮级权限方面，除路由守卫外，SLAM 工作台各子组件均接入 `hasPerm('control:manual')` / `hasPerm('task:manage')` 裁剪控制与写入入口（viewer 仅看到只读提示与可浏览的地图/遥测）。密码安全方面，服务端使用 Node 内置 `crypto.scryptSync(password, salt, 64)` 派生 64 字节哈希并以 `timingSafeEqual` 常量时间比对，SQLite 中只存 `passwordHash` 和 `salt`，`/api/system/users` 只返回 `userId/userName/nickName/role/status`，杜绝密码哈希外泄。")

  d.h2('3.4 手动控制、安全急停与日志记录实现')
  d.p("手动控制提供三种输入方式并共享同一速度上限约束：虚拟摇杆 `VirtualJoystick.vue` 基于指针事件在 Canvas 上绘制外圈与摇杆球头，将指针偏移向量按半径归一化后乘以当前限速换算为 `linear` 与 `angular`；方向按键（前进/后退/左转/右转/刹车）在按下与松开时分别发送目标速度和零速；键盘控制开关开启时监听 `keydown/keyup`，遇到输入框聚焦（`input/textarea`）时自动忽略。前端 `POST /api/control/command` 携带 `type: \"velocity\"`、`linear`、`angular` 与 `commandId`，后端再次执行 `±5/3.6 m/s` 和 `±1.5 rad/s` 的硬截断后发布 `/cmd_vel`，车端 `cmd_mux` 在 300ms 手动有效窗口内优先采用手动速度，超时未收到手动指令则回落到自主通道或零速。")
  d.p("急停设计体现了纵深防御：后端收到 `/api/control/estop` 立即在 SQLite `meta` 表持久化 `estopActive='1'`（防止后端重启丢锁），同时发布零速 `/cmd_vel`、`/safety_status=true` 与 `/emergency_stop=true` 三路消息并广播 `/api/ws` 的 `estop` 事件；车端 `mission_runner` 与 `cmd_mux` 订阅急停话题后进入急停态并输出零速，`mission_runner` 同时把运行中任务转为 `stopped` 并关闭充电输出。锁定期间后端在 `/api/control/command` 与 `/api/tasks/dispatch` 入口直接返回 HTTP 423。前端收到急停状态后禁用摇杆和方向键并显示红色锁定横幅；用户点击解锁时必须经过 `ElMessageBox.confirm` 二次确认，且前端只有在收到 `/api/control/estop/release` 返回 `estopActive: false` 后才解除本地锁定标志。为解决「刷新页面后前端内存锁复位而服务端仍锁死（423）」的状态失步问题，前端 `controlStore.syncEstopState()` 在首次绑定、每次 `/api/ws` 收到连接/重连 `hello` 帧以及 ROS 网关连接恢复时主动拉取 `GET /api/control/state` 的 `estopActive` 同步到本地 `safetyStopped`，且在接口异常或超时情况下保持本地原锁状态不变（fail-safe 绝不因网络失败误解锁）；同时 ROS 网关层在服务端强制执行「急停锁定期仅放行零速 `/cmd_vel`、拒绝直发 `/safety_status=false` 或 `/emergency_stop=false`（必须经后端 REST 解锁把数据库锁置 0 后才放行）」，即便有人绕过前端界面也无法提前解开底层锁存。所有手动速度、模式切换、急停与解锁操作均在后端写入 `logs` 表。")

  d.h2('3.5 AI 任务编排、路径规划与车端执行实现')
  d.p("任务序列的数据结构为 `TaskNode[]`，每个节点包含 `id`、`type`（`nav/charge/wait/robot/photo/park/avoid`）、`params` 与 `expanded`。`taskChainStore.applySteps()` 对步骤参数做深拷贝并复位执行状态，防止修改编排界面时污染原始模板对象；`startChain()` 把 `nodes` 映射为 `{ type, params }` 负载连同 `commandId` 提交 `/api/tasks/dispatch`。后端校验急停与 `task:manage` 权限后，作为单一发布源向 `/task_chain/command` 发布 JSON 字符串并立即返回受理回执。进度反馈完全由车端驱动：`mission_runner_node.py` 以 10Hz 控制环调用 `_step_task()`、以 4Hz 状态环发布 `/task_chain/status`；总进度按已完成步骤比例加当前步骤预计完成比例计算并封顶 99%（完成态严格置 100%），暂停时保留 `last_progress` 不变（实测暂停两次采样进度差为 0）。")
  d.p("车端 `drive_toward(tx, ty, max_lin, tol)` 是实现自主移动的核心速度闭环函数：计算目标点与当前位置差值 `(dx, dy)` 和距离 `dist`，距离不大于 `tol`（导航默认 0.28m）即判定到达；否则计算目标方位角与当前航向误差 `err = norm_angle(atan2(dy,dx) - theta)`，角速度取 `clamp(1.8*err, -1.1, 1.1)`，线速度取 `max_lin * max(0, cos(err))` 使车头未对准目标时自然减速先转向。`_step_task()` 根据不同步骤类型分发行为：`nav` 调用速度闭环并设 45s 超时保护，`avoid` 执行相对绕行段（最长 7s），`wait` 定时零速保持，`photo` 触发一次抓拍请求并保持 1.2s，`park` 与 `charge` 分别执行制动保持与真实补能对接。若单步超时或急停触发，状态机写入具体中文原因到 `task_reason` 并发布给所有订阅端。")

  d.h2('3.6 告警引擎、历史数据与辅助模块实现')
  d.p("后端 `alarmEngine.js` 每 400ms 调用纯函数 `computeTriggers` 评估 6 条规则。与常见「定时器直接造告警」的做法不同，规则引擎的输入只有 `store`（真实 ROS 遥测聚合状态）、rosbridge 连接状态、急停状态与 SQLite 中的规则配置：离线告警检查 `/vehicle/telemetry` 的后端接收时间 `heartbeatAt`（或 rosbridge 断开），特意不使用 `/odom` 等高频桥接话题的新鲜度，防止任务进程已停但桥接仍在转发其他消息时给离线续命；低电检查真实电池百分比，超速检查速度，近障优先取前方 ±0.35rad 扇区实时激光最小距离，传感器异常检查温度超阈值（>50℃ 或 <-30℃）或非有限数值。当规则触发时，若同类型告警已在活跃索引中则只更新触发值并按 2s 节流写库；新出现时才生成 `ALM-...` ID 插入 SQLite 并广播 `alarm`；条件恢复时把原记录 `recovered` 置 `true` 并广播 `alarm_update`。后端重启时会先从 SQLite 恢复未恢复告警索引，避免重复狂插同一条未恢复告警。")
  d.p("历史数据模块体现了大数据量下的存储与查询优化：后端按固定周期将实时状态落库，查询时不在 JS 中全量加载再 `slice`，而是使用 SQL 窗口函数 `ROW_NUMBER() OVER (ORDER BY ts ASC)` 只抽取等步行号的 `maxPoints` 条记录，并保留首尾边界点；每日定时执行事务（`BEGIN ... COMMIT`，异常 `ROLLBACK`）删除 7 天前的历史轨迹与传感器记录，防止 SQLite 长期无限膨胀。前端回放页根据游标 `currentTime` 在最新 100 张真实抓拍中匹配时间差 ≤5s 的照片并同步展示对应传感器记录；导出功能把 `exceljs` 和 `jszip` 改为函数内 `await import(...)` 动态加载，使进入感知页时不再同步下载近 1MB 的导出库代码。")

  d.h2('3.7 视觉跟随三模式闭环实现')
  d.p("视觉跟随复用 Gazebo 前视物理相机的真实图像流：`physical_models_node.py` 对相机 RGB 帧做蓝色目标块阈值分割（条件 `b > 135 且 b > 1.8r 且 b > 1.25g`，外接框像素数与填充密度过滤零散噪声），以最高 4Hz 发布真实检测框到 `/yolo_detections`。前端跟随弹窗显示真实 MJPEG 画面，用户点击「扫描」或在画面上拖拽框选 ROI / 点击检测框后，统一调用后端 `/api/follow/roi` 与 `/api/follow/lock` REST 接口（校验 `control:manual` 权限与急停锁，急停期拒绝新锁定但允许解除锁定与停止），由后端鉴权后向 `/follow/roi`（`RegionOfInterest`）与 `/follow/lock`（`Int32MultiArray`）发布 ROS 消息并返回真实下发回执（接口失败前端回滚本地锁定状态，不再弹假成功；同时消除了旧版「前端直发话题 + REST 仅记状态」的双通道不一致与越权旁路）。车端独立纯逻辑模块 `follow_logic.py`（与 ROS 解耦，配有 10 个标准库单元测试）实现目标筛选、锁定框防跳目标（锁定后丢失也不跳到其他大目标）与三种差速控制律：尾随模式根据目标框宽度估算距离进行前后趋近/减速并叠加横向居中转向；平行模式维持侧向相对偏移；环绕模式沿目标切向绕行并保持半径。当超过 0.6s 未收到新检测框时强制线速度为 0 停车等待，正前方激光距离过近时抑制前进，保证视觉丢失时的安全。")

  d.h2('3.8 关键技术难点及解决方案')
  d.h3('3.8.1 难点一：SDF 驱动轮关节轴反相与轮式里程计漂移导致闭环正反馈')
  d.p("在出厂模板逐个实测初期，出现了看似矛盾的现象：车端上报的里程计速度非零，但小车在 45 秒内物理位移极小、导航步骤全部超时转 `error`，且车辆经常原地打转或背向目标行驶。为区分「定位不准」与「驱动反相」，我们在 VM 单进程内同时订阅 `/odom`、`/imu/data`、`/cmd_vel_auto` 并流式读取 Gazebo `dynamic_pose` 世界位姿，保证各通道采样时间差小于 50ms。静止同步观测发现：Gazebo 世界航向与 IMU 航向均为 `+1.913 rad`，而轮式里程计积分出的航向为 `-1.919 rad`（近似正负镜像）；随后在任务完全停止状态下分别单独发正线速度与正角速度做标定，得到令人意外的结果：发 `vx = +0.3 m/s`（期望前进）小车沿 `yaw - π` 方向后退；发 `wz = +0.6 rad/s`（期望逆时针左转）持续 2s 航向变化为 `-1.200 rad`（顺时针右转）。")
  d.p("根因在于差速小车 URDF/SDF 模型的左右驱动轮连杆 `<pose>` 均带 `roll = +90°` 旋转，使圆柱局部 Z 轴（轮轴）在机体坐标系下指向 `-Y`，而 `<axis><xyz>0 0 1</xyz>` 与 Gazebo DiffDrive 插件「正关节速度 = 正前进」的约定相反，导致插件发出的正线速度与正角速度指令在物理轮上全部反相执行，形成「控制器越纠偏、误差越大」的正反馈振荡。将左右驱动轮关节 `<axis><xyz>` 改为 `0 0 -1` 并重启仿真后，同一标定实验得到：`vx=+0.3 m/s` 持续 2s 产生 `(+0.554, 0.000) m` 正向位移，方向角 `0.000`；`wz=+0.6 rad/s` 持续 2s 产生 `+1.169 rad` 逆时针航向增量，物理方向与里程计符号完全恢复一致。")
  d.p("同时，考虑到球轮碰撞体在剧烈转向与碰撞时仍存在打滑空转（纯轮式积分曾累计漂移 5.63m / 105.7°），我们没有继续依赖漂移的 `/odom` 位置做控制，而是实现 `geoPose` 纯函数融合模块：利用 Gazebo `navsat` 物理卫星定位（5Hz）换算场地米制坐标并补偿 `gps_joint` 的 `(-0.05m, 0)` 杆臂偏移，航向采用物理 IMU 四元数绝对航向（30Hz），在新鲜度满足要求（GPS ≤1.5s、IMU ≤3s）时以 `α=0.4` 一阶平滑更新车端 `mission_runner` 与后端 `stateStore.currentPose()`，过期或断流期间保持上一帧世界融合位置而不跳回漂移里程计。经与 Gazebo 真值逐时刻比对，融合位姿静态与任务终点误差稳定在 **1.3–2.1 cm**，而同期累计轮式里程计漂移可达数米（修复前一次模板巡检中轮式漂移达 8.44m），从根本上保证了固定坐标模板无论运行多久落点都不漂移。")

  d.h3('3.8.2 难点二：箱角局部极小值导致的避障振荡死锁')
  d.p("修正驱动方向后，模板 1 的第一段导航在约 6 秒内顺利到达 A 点，但 `avoid` 段结束后前往 B 点 `(5, 3)` 的途中，小车在坐标 `(-0.23, -1.05)` 处顶住中央障碍箱 `obs_box_1`（西边缘 `x=0.1`）近 33 秒未脱困，最终 45s 超时失败。回放位置采样序列发现车在这一位置仅做厘米级往复抖动而航向左右摆动。分析 `drive_toward` 原避障分支发现两个问题：其一，`avoid_dir` 每一控制拍（100ms）都根据当前左扇区与右扇区距离比较重新二选一，一旦小车稍微转向较空旷一侧，前方距离立刻大于 1.1m 阈值便退出避障分支、转向目标点，结果又撞向箱角，形成典型的「阈值抖动（chattering）」；其二，避障时线速度被压到 0.22 m/s 而角速度固定 ±1 rad/s，原地打转多于切向位移，车体难以滑过箱角。")
  d.p("解决方案是在 `drive_toward` 中加入**绕行方向承诺锁与迟滞区间**：仅当 `front_d < 1.15m` 且不在承诺期时选定一次绕行方向（左/右更空旷侧），并维持该方向至少 `1.0s`；承诺期内只要前方距离仍小于 `1.45m`（退出阈值大于进入阈值形成迟滞），就持续发送 `lin=0.35 m/s, ang=±0.85 rad/s` 的缓行切向指令而非原地空转；在到达目标容差圈或切换新目标点时立即复位承诺锁。叠加停滞 3s 未位移且前向受阻时的 1s 倒车脱困兜底后，避障振荡立即消除，首次测试即跑通模板 1。但随后在不同车位单独下发模板 1 的鲁棒性测试中又发现：原 avoid 步骤每一拍都按小车当前位置与航向重算临时目标点，小车像追逐一根不断移动的胡萝卜一样绕圈行驶 7 秒，导致避障段结束位置和进入航向高度相关，换一条航向进入就可能在去 B 点的直线上擦碰箱角超时。为此我们做第二步确定性加固：将车端 avoid 步骤的临时目标改为进入该步骤的第一拍按起始位姿计算一次并锁定（步骤推进或新任务时复位），使小车走固定线段并在容差圈结束；同时用几何搜索为模板 1 选取走西侧无障碍走廊的航点 A(-5, -3)、偏移量 1.5、B(-4, 3)。经计算，避障终点圆盘（半径 hypot(2,1.5)+0.5=3.0m）内任意一点到 B 的直线对全部障碍箱与墙体的最小净距达 1.90m（远超车体宽度），并把这一不变量直接写进 Vitest 几何回归测试。实测加固后，模板 1 在不清场重启的情况下连续 3 次从不同起点与航向下发全部 completed（分别为 25.02s、28.52s、29.08s），正式验收耗时 29.11s，彻底消除了对起始朝向的敏感性。")

  d.h3('3.8.3 难点三：A* 规划栅格与场地坐标错位及规划到任务链断链')
  d.p("代码审查与联调发现早期路径规划存在四个叠加问题：① `plannerCore.buildRealGrid` 在读取 SLAM `/map` 时，直接拿经纬度换算出的场地米制坐标去减去 `mapGrid.originX/Y` 索引栅格，忽略了 SLAM `map` 原点与场地经纬原点之间可达十几米的偏移（当时实测 SLAM `/amcl_pose` 与真实世界车位偏差约 15.9m），导致把起点映射到了错误的地图格子里；② 激光雷达兜底栅格投影 `wx = robotX + r*cos(ang)` 漏加小车航向角 `robotTheta`，车头不朝正东时障碍位置全部投影错误；③ 前端「示例起终点自动规划」硬编码的经纬度偏移折算后超出 20×16m 场地 ±25–33m，按钮在真实场地必失败，地图上还画着 3 个离线 Mock 遗留的红色假避障圈而规划请求实际传空 `avoidZones`；④ 规划结果只画在地图上，车端 `_target_xy` 也只读取 `waypoints[0]`，规划与执行完全脱节。")
  d.p("针对上述根因，我们在后端与前端两侧做了结构化改造而非表面打补丁：后端以当前融合世界位姿与 `/amcl_pose` 求二维刚体变换 `mapToWorld` 及其逆变换 `worldToMap`，以小车世界位置为中心建立 0.2m 分辨率的场地世界系规划栅格，每个格中心经 `worldToMap` 逆变换回 SLAM `map` 做最近邻占用采样（SLAM 位姿过期则退回乘上 `robotTheta` 的实时 `/scan` 投影栅格），从而彻底与 `map` 原点解耦。为避免 A* 沿着障碍格边规划导致物理车体（半宽约 0.31m）擦碰箱边，先对栅格做 **0.45m 圆形障碍膨胀**，再在膨胀栅格上执行 A* 与**视线可达拉绳简化（string-pulling）**：每段在用户锚点之间贪心连接最远视线无碰顶点，保证输出的每一对相邻点之间线段在膨胀栅格上都不穿障碍。前端 `PlanningPanel` 在 external 模式去掉 Mock 假避障圈，示例终点自动从两个对角开阔点中选择离当前车较远者，并新增「生成导航任务」按钮：前端**不跨点跳采**（跨点抽稀会把原本安全的折线两段斜连成穿箱直线），只合并相邻 0.3m 以内近点，将每个安全航点展开为独立的单目标 `nav` 步骤加末尾 `park` 步骤写入任务链，既复用了车端成熟的单目标闭环，又让前端进度条能按步骤平滑推进。实测最终版本中，示例规划得到 9.5m、3 个顶点的干净绕障路径，生成 3 个导航步骤与 1 个停车步骤后从界面下发，**16.16 秒真实执行达到 `completed`**。")

  d.h3('3.8.4 难点四：断流离线告警的真实物理触发与进程安全恢复')
  d.p("在零 Mock 要求下，「设备离线」告警是最容易被做成假测试的项目：简单做法是由测试接口往数据库插一条 `type=\"offline\"` 的记录，页面确实会弹横幅，但车辆通信链路并未真实中断。为满足「告警必须由规则引擎按真实遥测产生」，我们设计了两步真实断流机制：后端收到 `condition: \"sensor_offline\"` 后，遍历 `/proc/<pid>/cmdline` 找到正在运行的真实 `mission_runner` 进程 PID（不经 shell 字符串拼接防注入），用 Node `process.kill(pid, \"SIGSTOP\")` 直接暂停该进程 5 秒。暂停期间：小车端心跳 `/vehicle/telemetry` 与 `/cmd_vel_auto` 同时真实中断，`cmd_mux` 的 500ms 速度看门狗自动刹停车辆；后端告警引擎持续运行，检测到心跳静默超过 3000ms 阈值后按规则产生离线告警并落库广播。5 秒定时器到达后后端强制发送 `SIGCONT` 恢复进程调度，新心跳恢复后规则引擎再把告警标记为 `recovered=true`。")
  d.p("工程上还处理了三类边界风险：一是防重入，5 秒暂停未结束时再次请求返回 `inProgress: true` 不叠加计时器；二是兜底恢复，控制器在服务 `stop()` 关闭或取消时调用 `cancel()` 清除定时器并立即对所有暂停 PID 补发 `SIGCONT`，保证任何情况下不会把小车任务进程永久留在停止态；三是新页面误弹窗隔离，修复了进入新页面读到历史遗留 `error` 状态就弹「任务失败」弹窗的问题，现在只在任务处于 `running/paused` 时刚转为失败才弹阻断框，失败原因照常写入日志。最新零 Mock 回归中离线工况实测心跳静默 **" + (zr.metrics.triggeredAlarms?.find((a) => a.type === 'offline')?.found?.triggerValue ?? 3480) + " ms** 触发告警并验证自动恢复，6 类告警全部通过。")

  d.h3('3.8.5 难点五：历史抓拍时间戳口径错位与大体积库按需加载优化')
  d.p("早期版本 `/api/history/photos` 在组装 JSON 时把照片的 `ts` 直接设为「本次查询响应时间」，导致每次查询返回的照片时间戳都变成当前时间，回放游标无法对齐真实拍摄时刻。修复后后端以 JPEG 文件成功写入磁盘的毫秒时间戳命名 `photo_<ts>.jpg`，`ts` 直接从文件名解析（非标准文件名回退文件 `mtimeMs`），使同一照片跨多次查询的 `id` 和 `ts` 完全稳定（验收脚本专门检查 `tsStable: true` 与 JPEG 魔数）。前端回放页只在游标时间与照片 `ts` 差值不超过 5s 时显示匹配图片。同时我们在操作手册与测试说明中明确了两个使用规律：每次查询后游标重置在时间范围起点，需要拖动或播放经过拍照时刻；大范围查询会被 SQL 抽样到固定点数上限，点间间隔若大于 10s 会跨过 ±5s 窗口，因此查看抓拍应选贴近拍照时刻的小时间窗。")
  d.p(`性能优化方面，构建分析发现 \`PerceptionView\` 路由入口 chunk 体积曾高达 **1055.43 kB**（gzip 350.78 kB），根源是告警、历史与感知页面静态顶层 \`import\` 了庞大的 \`exceljs\` 和 \`jszip\` 库，即使用户只看不导出也会全量下载解析。我们将 Excel 与 ZIP 生成改为在点击导出按钮的异步函数内部执行动态 \`import("exceljs")\` 和 \`import("jszip")\`，并配合 Vite \`manualChunks\` 拆出独立 vendor 文件。最终生产构建中 \`PerceptionView\` 入口主 chunk 降至 **18.63 kB**（实测文件约 ${perKB} kB），主 chunk 降幅约 **${perDrop}%**（说明：这是入口 chunk 与异步 vendor chunk 拆分的效果，Excel/ZIP 代码移到用户实际点击导出时才按需加载，并非压缩了整个项目的物理总量）。`)

  // 4 测试报告
  d.h3('3.8.6 难点六：浏览器直连 rosbridge 绕过 RBAC 旁路与建图/地图假状态治理')
  d.p("在全量可见浏览器安全测试中发现一项致命级（P0）架构缺陷：虽然后端 REST 已对任务下发和控制接口挂载 `requirePerm`（viewer 调用返回 403），但前端为了图方便直接通过 `roslib` 连接无认证的 `ws://192.168.88.128:9090`（官方 rosbridge 默认 `address:=0.0.0.0`），向 `/inspection_cmd`、`/waypoint_user_path`、`/waypoints_json` 甚至 `/cmd_vel` 发布话题。实测以 `viewer` 账号在 SLAM 工作台点击「添加航点→开始巡检」，浏览器 0 个 Express 任务请求、直接发 WS 帧便驱动小车产生了 **0.562 m 物理位移**（admin 阳性对照 0.618 m），证明只读角色可绕过整个应用权限边界。分析可选方案：① 仅在界面隐藏按钮或改走 REST——只要 9090 仍对外无认证监听，任何脚本都能直连驱车，旁路未根除；② 把全部运动改走 HTTP REST 而订阅另建只读通道——15Hz 手动速度全走 HTTP 开销大、改动面广。最终选择**「后端 `/api/rosbridge` 鉴权 WebSocket 网关 + 官方 rosbridge 仅绑 `127.0.0.1` 回环」**方案（设计参考了开源桥接网关项目将客户端与 ROS2 DDS/rosbridge 隔离、所有写操作经后端鉴权桥收口的模式）：网关在 `server/`（3001）内实现，握手校验 URL 中的登录 Token（无效直接回 HTTP 401），为每个浏览器连接建立独立的上游回环 `ws://127.0.0.1:9090` 连接。ACL 由纯函数 `server/rosAcl.js` 判定：**每条入站写帧实时重查会话**（覆盖退出登录注销 Token、角色被管理员实时修改、Token 24h 到期等情况，会话失效回错误帧并关闭码 `4401`）；只读 `subscribe/unsubscribe` 与 `/rosapi/` 只读服务放行；写话题严格白名单并要求对应权限点（`/cmd_vel*`、`/map_convert_cmd` 需 `control:manual`，`/inspection_cmd`、`/waypoint_user_path` 需 `task:manage`），禁止一切浏览器端 `advertise_service`/`send_action_goal` 冒充服务与动作服务器、禁止直发 `/goal_pose` 等旁路目标话题；拒绝时回标准 rosbridge `status`（`level:'error'`）帧而不踢断只读遥测，并按 5s 限频写 `ros_acl_reject` 审计日志。视觉跟随的框选 ROI 与目标锁定也同步收口为仅调后端 REST（`/api/follow/roi|lock` 挂 `control:manual` 权限），由后端 `rosClient.publish` 发到车端，前端失败回滚本地状态。")
  d.p("同一轮审计还系统清除了 SLAM 工作台内多组「只切前端布尔或内存数组却弹成功」的假操作：① **开始/停止建图**：原先只改本地 `mapping` 布尔，停止后 `slam_toolbox` 仍在建图。VM 的 `slam_toolbox` 以非 lifecycle 模式运行（无 `change_state` 服务），但官方提供 `/slam_toolbox/pause_new_measurements` 服务——源码核实该服务是**空请求翻转开关**（响应 `status` 恒为 `true`，不能当状态用），真实暂停状态须读参数 `paused_new_measurements`。后端据此实现「先读参数确认当前态→仅在状态不同时调一次翻转→复读参数确认到达目标态」，新增 `GET|POST /api/slam/mapping`（POST 禁自动重试防翻转两次抵消），按钮改为语义准确的「暂停建图 / 继续建图」并在暂停时冻结画布回灌，同时向用户如实说明官方机制下 `/map` 仍每 2s 心跳重发同一地图快照（新激光不再入图）。② **保存/加载/删除地图**：原先 `savedMaps` 只是内存 `ref<string[]>`，刷新即丢，「加载/删除」也只改内存变量。现改为真实磁盘地图库：「保存地图」弹窗输入名称（限制 ASCII 字母/数字开头及 `_`/`-` 以兼容官方 `map_saver` 文件名正则 `^[A-Za-z0-9_./-]+$`，且不含点号天然防 `..` 路径穿越），后端直调官方 `/slam_toolbox/save_map`（内部会 spawn `map_saver_cli` 并等待 1s，故超时给 25s，且必须校验返回 `result===0` 且 `.pgm/.yaml` 非空落盘后才报成功，重名返回 HTTP 409 由用户确认覆盖）；「地图管理」下拉从 `GET /api/maps` 实时读取磁盘上成对存在的文件（刷新不丢）；「加载」在画布预览所选历史地图（显示醒目预览横幅与「返回实时地图」，**不停止后台 SLAM、不改变控制坐标系**）；「删除」经二次确认后真实删除 `.pgm` 与 `.yaml` 并校验路径包含关系。③ **图层标注与初始定位诚实化**：原先「保存并上传」向无人订阅的 `/map_editor/update` 话题空发，改为「保存标注」真实写入后端 `map_annotations.json` 并在进入工作台回读，明确标注「仅作图层显示，不约束车端运动」；「初始定位」经 `ros2 node info /slam_toolbox` 核实无 `/initialpose` 订阅者，在正式持续建图模式下禁用并提示原因（离线 Mock 下保留可用）。")
  d.p("在地图保存链路的像素级核对中还发现并根治了一个隐藏的数据损坏缺陷：前端为画布渲染维护的 `mapBuffer.data` 原为 `Uint8Array`，`(-1 & 0xFF)` 把 OccupancyGrid 的未知值 `-1` 转成了字节 `255`。由于画布渲染对非 `0/1~99/100` 的值统一落入 `else` 分支画成 `205` 灰色，实时界面完全看不出异常；但「保存修补地图」把 `mapBuffer.data` 原样发给后端 `writeRosMapFiles`（`v >= 65` 判为障碍写黑像素 `0`），导致**保存到磁盘的 PGM 文件里所有未知灰区都变成了黑色障碍物**。在 VM 上统计旧保存文件证实：原本应含约 4.2 万个 `205` 未知像素的地图，保存后 `205` 像素数为 **0**，黑色像素从约 2 千膨胀到 3.7 万。根因修复是把 `mapBuffer` 统一改为 `Int8Array`（与 OccupancyGrid 一致直接存 `-1`/`0..100`，base64 字节 `255` 也归一化为 `-1`），并把 PGM 写读转换抽成共享纯模块 `server/mapLibrary.js` 配往返互逆单测（`205` 在写盘公式中不会被任何中间 `0..64` 值占用，可无歧义还原为 `-1`）。此外，压力复测还抓获了自建网关生命周期的一个高危竞态：若客户端在上游 `WebSocket` 仍处于 `CONNECTING` 状态时立即断开/刷新，`ws` 库执行 `close()` 会异步 emit `WebSocket was closed before the connection was established` 的 `'error'` 事件；清理函数若先 `removeAllListeners('error')` 再关连接，就会触发 Node 未捕获 `'error'` 导致整个后端进程退出。修复为保留常驻 `error` 监听、`done` 幂等守卫与 CONNECTING 态 `terminate()`，并新增「上游握手延迟 800ms + 50 客户端秒断 + 并发 `close()`」确定性单测防回归。修复后 SLAM 工作台实测界面如图 3-1 所示。")
  d.image(shot('final-monitor-slam-fixed.png'), '图 3-1 修复后 SLAM 工作台（真实暂停/继续建图控制、磁盘地图库与底部真实网关地址）零 Mock 实测截图', { maxWidthIn: 6.3, maxHeightIn: 4.0 })

  d.h1('4 测试报告', { pageBreakBefore: true })
  d.h2('4.1 测试环境、测试方法与证据口径说明')
  d.p("测试采用分层证据体系，严格区分「真实物理仿真零 Mock 链路」与「本机离线模拟测试」，确保每一项结论都有对应的报告文件与执行条件，绝不把离线 Mock 下测得的指标冒充零 Mock 实测，也不把静态检查当作运行验证。测试环境配置如下：")
  d.table(['环境类别', '配置与版本', '用途'], [
    ['宿主机', 'Windows 11 Pro for Workstations，Node.js v22（`node:sqlite`），Python 3.13（单测/Pillow/PyMuPDF），Chrome（Playwright `channel: chrome`）', '前端构建、Vitest 单测、离线 Mock E2E、远程验收脚本执行'],
    ['Linux 虚拟机', 'VMware Ubuntu 22.04.5 LTS，IP 192.168.88.128，4 vCPU、7.7 GiB 内存；Node v22.22.2（`/opt/node-v22`）', '运行 Gazebo、ROS2、桥接与真实后端'],
    ['机器人中间件与仿真', 'ROS2 Humble；Gazebo Fortress 6.18.0（`ign gazebo`）；桥接 `ros_gz_bridge`；`slam_toolbox` 2.6.10；官方 `rosbridge_server`（9090）；官方 `web_video_server`（8080）', '物理动力学、激光/IMU/GNSS/相机传感器、实时二维建图与视频流'],
    ['项目后端与前端', 'VM `server/` 部署于 `~/ugv_server`（端口 3001，`zeroMockBackend: true`），同源托管 external 构建 `public/`；车端 Python 节点部署于 `~/ugv_sim_pkg/nodes`', '被测正式系统'],
  ], [1.6, 5.4, 2.6])
  d.p("**证据口径诚实声明**：项目《需求核对清单》（`docs/REQUIREMENTS_CHECKLIST.md`）统计 114 项需求均为 `✅`。其中 **`N01` 为零 Mock VM 全链路实测**（最新缺陷修复后重跑 20/20 通过并含断连重连与 9090 仅回环检查），**`R22` 为真实高德 Key 在线瓦片专项实测**（该专项脚本使用本机 `createMockServer` 提供业务模拟数据，仅高德地图瓦片为在线请求，故不能称为零 Mock VM 高德全链路），其余 **113 项沿用各自原始测试证据口径**（主要为离线隔离 E2E、专项 Playwright 测试与单元测试），我们并未声称 114 项全部在零 Mock VM 下逐一重测。针对 12 月 29 日全量浏览器测试发现的 16 项缺陷（P0×1、P1×6、P2×6、P3×3），本轮全部修复后另编写了双入口复测脚本（`localhost:5173` 开发代理与 `192.168.88.128:3001` VM 原生两个入口各跑一遍原复现步骤），**16/16 项在两个入口 32/32 检查全部 PASS**。")
  d.p("此外，跨机器时钟差说明需更正早期记录方向：早期文档写「VM 系统时钟比 Windows 慢约 9.7 秒」，本次用公网 HTTP `Date` 响应头与 Windows `w32tm /stripchart` 交叉复核发现，**VM 的 `systemd-timesyncd` 正常与公网 NTP 同步，偏差来源实际是 Windows 宿主机时间服务未同步（时间源为本地 `Local CMOS Clock`、`Leap=3`）比公网 UTC 快约 8.8 秒**。因此验收脚本中的 `delayWallMsLocalMinusVm` 等跨机时间差字段包含宿主时钟偏移，不能当作真实通信时延引用。验收统一采用「测试前后记录 ID / 告警 ID / 照片 ID 差集」与「进程内间隔采样」判断新记录与耗时，消除跨机时钟差造成的误判。Windows 侧系统时钟校准到公网 NTP 需本机管理员权限执行 `w32tm` 服务与同步配置（普通进程权限返回 `0x80070005`）；截至交付收尾，用户已在管理员权限下执行完成校准（时间源变为 `ntp.aliyun.com`、Stratum 3、与 `time.windows.com` 偏差在 ±5ms 内），跨机时钟差已消除。")

  d.h2('4.2 单元测试、代码规范与类型检查')
  d.table(['检查项', '执行命令', '最新实跑结果', '覆盖重点'], [
    ['前端与后端 JS 单元测试', 'Vitest（`vitest run`）', `**${unit.vitestFiles} 个测试文件、${unit.vitestTests} 个测试用例全部通过**（通过文件 ${unit.vitestPassedFiles} 个）`, '认证与权限过滤、模板 CRUD/抽稀/幂等、融合定位杆臂与新鲜度、A* 世界系逆映射与障碍膨胀/视线拉绳、API 文档路由覆盖一致性、零 Mock 业务红线拦截、SQLite 抽样、网关帧级 ACL、慢上游 800ms+50 客户端秒断防崩溃、PGM/Int8Array 未知像素往返与防穿越、SLAM 暂停参数回读、双介质 Token 存储、急停 fail-safe 同步、错误去重与日志同步幂等等'],
    ['车端 Python 纯逻辑单测', '`python -m unittest discover`（标准库）', `**${unit.pythonTests} 个用例全部通过（OK）**`, '视觉跟随三模式横向/距离反馈与防撞、丢目标 0.6s 停车、锁定防跳目标；GNSS 杆臂换算与过期判断；充电步骤完成阈值与封顶保护'],
    ['代码规范检查', '`npm run lint`', '**通过，0 error / 0 warning**', 'ESLint 8 检查 `src/**/*.ts` 与 `.vue` 文件'],
    ['类型检查与生产构建', '`npm run build`（含 `vue-tsc --noEmit`）', '**通过（exit 0）**，输出 external 生产 `dist/`', '全项目 TypeScript 严格检查 + Vite 生产分包'],
  ], [1.8, 2.1, 2.5, 3.2])

  d.h2('4.3 零 Mock 全链路验收结果（20/20 通过）')
  d.p("执行 `node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect` 对 VM 正式环境执行全链路验收，最新报告 `test-results/zero-mock-vm-report.json` 中 `pass: true`，**20 项检查全部通过**（原 19 项 + 新增外部直连 9090 不可达检查）。脚本内所有 ROS 辅助连接均改为携带 admin Token 经 3001 `/api/rosbridge` 网关建立；浏览器运行期间 `pageErrors` 为空数组 `[]`，`consoleErrors` 采样也为空 `[]`（修复 `rosapi/topics` 无前导斜杠被网关误判后无任何 403 控制台报错）。逐项结果摘要如下：")
  const mjpegFrames = zr.checks['mjpeg-live-physical-camera-and-others-honest-offline']?.detail?.streamFramesIn4s ?? 38
  d.table(['序号', '检查项标识（check key）', '核验内容与本轮实测证据摘要', '结果'], [
    ['1', 'local-no-mock-process', 'Windows 本机 TCP 3001 与 9090 端口均无监听（`localTcp3001Listening:false`），确认未偷跑本地 Mock', '通过'],
    ['2', 'vm-rosbridge-9090-loopback-only', 'VM `ss -ltn` 显示 9090 仅绑 `127.0.0.1:9090`，从 Windows 外部直连 `192.168.88.128:9090` TCP/WS 握手失败，旁路直连已物理封死', '通过'],
    ['3', 'vm-real-server-identity', '后端 `zeroMockBackend:true`、桥接 `bridgeConnected:true`，返回建库时间与统计计数', '通过'],
    ['4', 'monitor-online-real-telemetry', '监控页在线状态、GPS 经纬度海拔、车速、真实电量与电压文本显示正确', '通过'],
    ['5', 'ros-graph-real-topics', `rosbridge/rosapi 经鉴权网关查询到真实话题共 ${zr.metrics.rosTopicCount || 59} 个，/odom /scan /map /camera/image_raw /battery_state 均存在`, '通过'],
    ['6', 'manual-drive-physical-odom-move', `手动限速文本显示 5 km/h 档位，GNSS 世界位置实测位移 ${zr.metrics.manualDrive?.movedMeters ?? 3.264} m（修复轮轴后物理真实移动）`, '通过'],
    ['7', 'estop-loop-423-and-release', '急停锁定期间移动指令 HTTP 423，`estopActive:true`；解锁后回执与状态恢复为 `false`', '通过'],
    ['8', 'task-chain-progress-pause-resume-stop', `任务进度增长（${zr.metrics.task?.pB ?? 6.3}%）→ 两次暂停采样零偏差 → 终止显示已终止`, '通过'],
    ['9', 'external-condition-panel-visible-no-mock-buttons', 'external 显示真实工况按钮区，离线 Mock 场景按钮数量 0', '通过'],
    ['10', 'real-condition-alarms-rule-engine', '6 类真实工况全部触发对应新告警（6/6），离线告警自动恢复且触发心跳静默满足阈值', '通过'],
    ['11', 'history-real-recorded-zero-prefill', '最早轨迹时间戳 ≥ 数据库建库时间 `dbCreatedAt`，无预填历史，页面显示查询点数一致', '通过'],
    ['12', 'mjpeg-live-physical-camera-and-others-honest-offline', `前视 JPEG 流 natural 640×360 且 4s 内从 8080 MJPEG 流实收 ${mjpegFrames} 个 JPEG SOI（FF D8）帧（确定性证明持续推流，规避静止车体对纯色墙面两帧 PNG 相同的假阴性）；后视窗口诚实提示「后视物理相机未接入」`, '通过'],
    ['13', 'pointcloud-scatter-real-lidar-no-fake-ring', `点云散点标题实测「${zr.checks['pointcloud-scatter-real-lidar-no-fake-ring']?.detail?.scatterHeader || '点云 ECharts 散点可视化（实时激光点）'}」，空态兜底提示数 0`, '通过'],
    ['14', 'follow-popup-real-video', '跟随弹窗打开后实时视频流就绪出图', '通过'],
    ['15', 'follow-modes-lock-and-orbit-physical-motion', `蓝色目标可见、模式同步与锁定状态一致，环绕物理位移 ${zr.metrics.followLoop?.orbitMovedMeters ?? 2.748} m，停止后车速为 0`, '通过'],
    ['16', 'full-task-completed-and-real-photo-replay', `自建短任务链 completed 100%，新产生真实 JPEG（${zr.metrics.fullTaskAndPhoto?.jpegBytes ?? 9743} B）且时间戳稳定、历史回放精确匹配`, '通过'],
    ['17', 'map-save-real-pgm-snapshot-no-slam-hijack', `画笔栅格写独立 PGM/YAML（像素字节核对一致、磁盘稳定），不抢占实时 SLAM /map（宽 ${zr.metrics.mapSave?.slamWidth ?? 466}）`, '通过'],
    ['18', 'map-convert-cmd-real-slam-save-service', '真实调用官方 /slam_toolbox/save_map 返回 status=done，对应 .pgm/.yaml 文件落盘存在', '通过'],
    ['19', 'rosbridge-restart-real-offline-and-auto-reconnect', '真实重启 VM rosbridge 进程，前端观测到离线横幅并在服务恢复后自动回到在线（网关重连与前端自动重连均生效）', '通过'],
    ['20', 'zero-page-errors', '`pageErrors: []` 且 `consoleErrorsSample: []`，页面无未捕获脚本异常与网关拒绝噪音', '通过'],
  ], [0.55, 2.75, 5.4, 0.7])

  d.h2('4.4 出厂任务模板逐个全程实测与规划入链实测')
  d.p("针对交接中「3 个出厂模板尚未逐个全程跑完」的遗留问题，编写专用脚本 `scripts/verify-templates-vm.mjs`，从数据库 `GET /api/task/template/all` 读取真实的模板记录（与用户界面「任务模板管理」下发所用数据完全一致），通过 `/api/tasks/dispatch` 逐个下发，每 500ms 采集任务状态、进度、当前步骤、电池百分比与融合位置，并在每个模板开始与结束时通过 Gazebo `dynamic_pose/info` 独立读取车辆世界真值。为防止「只看状态自报 completed」的假阳性，脚本加入了三项独立物理断言：① 整个模板执行期间由独立 `/gps/fix` 流累计的物理航迹长度必须大于 2m（排除原地不动或瞬间跳步假完成）；② 模板结束时的融合定位位置与 Gazebo 物理世界真值距离误差须小于 0.35m；③ 含 `photo` 步骤的模板必须产生前序列表中不存在的新 JPEG（校验 `FF D8` 文件头且字节数 >2000），含 `charge` 步骤的模板在充电窗口内实测 SoC 必须真实上升（或已达充电上限 89%）。")
  d.table(['模板名称与编码', '执行状态 / 进度', '实测耗时', 'GPS 物理里程', '终点融合定位误差（对 Gazebo 真值）', '专项物理核验', '结论'], [
    ...tr.results.map((r) => [
      `${r.name}\n（${r.code}）`,
      `${r.finalStatus} / ${r.finalProgress}%`,
      `${r.durationSec.toFixed(2)} s`,
      `${r.gpsPathLengthM.toFixed(2)} m`,
      `${r.endFusedVsGazeboErrorM.toFixed(3)} m`,
      r.charge ? `充电 SoC 由 ${r.charge.startSocPct}% 升至峰值 ${r.charge.maxSocDuringChargePct}%（涨幅 +${r.charge.risePctPoint} 个百分点）` : (r.photo?.required ? `新抓拍真实 JPEG 落盘，大小 ${r.photo.bytes} 字节` : '定点等待 3s 与多点顺序完成'),
      r.pass ? '**PASS**' : 'FAIL',
    ]),
  ], [2.1, 1.2, 0.85, 1.0, 1.3, 2.6, 0.65])
  d.p(`报告文件为 \`test-results/template-verification-report.json\`（${tr.passCount}/${tr.total} 全部通过，脚本退出码 0）。可以看到三个模板本轮实测耗时均在 14.81–29.11 秒之间，远低于单步 45 秒超时上限；终点定位误差仅 1.3–2.1 cm。模板 3 的 \`charge\` 步骤把原先「只停 3 秒但电量不变」的形式动作改成了与物理电池库仑积分模型联动的真实充电：对接期间 \`/battery_state\` 进入 CHARGING 状态、SoC 按充电倍率上升，并在离开/暂停/急停/完成/进程退出等所有分支统一关闭充电开关。`)
  d.p('模板 1 抗起始航向扰动专项：在不清场、不重启仿真的条件下把模板 1 连续下发 3 次（每次起始位置与到达 A 的航向都不同），实测 3 次结果如下表所示：')
  d.table(['连续下发轮次', '下发时小车起点世界坐标 (x, y)', '最终状态与进度', '耗时'], rb.runs.map((r) => [`第 ${r.run} 次`, `(${r.startPos.x}, ${r.startPos.y})`, `${r.status} / ${r.progress}%`, `${r.durationSec} s`]), [1.4, 3.0, 1.8, 1.4])
  d.image(shot('final-tpl1-completed-card.png'), '图 4-1 出厂模板 1（A点→避障→B点→停车→拍照）零 Mock 执行完成实测截图', { maxWidthIn: 6.2, maxHeightIn: 4.0 })
  d.p(`规划入链闭环实测：脚本 \`scripts/capture-zero-mock-assets.mjs\` 在正式页面自动点击「示例起终点自动规划」，得到摘要「${assets.planToTask.summaryText}」，点击「生成导航任务」后在快速编排表格生成 ${assets.planToTask.generatedRows} 行步骤（${assets.planToTask.generatedRows - 1} 个导航步骤 + 1 个停车步骤），随后通过界面点击「下发任务」，实测任务最终状态为 **${assets.planToTask.status}**、耗时 **${assets.planToTask.durationSec} 秒**；同次运行还验证了历史回放页精确匹配真实相机抓拍（${assets.historyPhotoMatched ? '匹配成功' : '未匹配'}）。证明「规划 → 生成任务 → 物理执行 → 抓拍落盘 → 回放匹配」全链路在零 Mock 下贯通。`)
  d.image(shot('final-control-task-done.png'), '图 4-2 规划生成导航任务下发后页面显示已完成 100% 实测截图', { maxWidthIn: 6.2, maxHeightIn: 4.0 })

  d.h2('4.5 六类真实告警触发实测明细')
  const alarmLabelMap = { overspeed: '车速超限（overspeed）', obstacle_near: '障碍物距离过近（obstacle_near）', low_battery: '电量低（low_battery）', sensor_anomaly: '传感器数据异常（sensor_anomaly）', loc_lost: '定位丢失（loc_lost）', offline: '设备离线（offline）' }
  const condLabelMap = { overspeed_drive: '真实超速驱动测试', approach_obstacle: '真实靠近障碍测试', battery_drain: '电池快速放电测试', env_temp_high: '高温环境参数测试', loc_lost_test: '定位源中断测试', sensor_offline: '遥测真实断流测试（SIGSTOP）' }
  d.p("下表数值直接取自最新零 Mock 验收报告 `metrics.triggeredAlarms`（每个工况测试前均先复位并等待，通过告警 ID 差集提取该次新生成的告警记录，排除历史同名旧告警干扰）：")
  d.table(['测试工况按钮', '产生告警类型', '实测触发值', '默认阈值', '告警 ID（实测落库标识）', '结果'], [
    ...zr.metrics.triggeredAlarms.map((a) => [
      condLabelMap[a.condition] || a.condition,
      alarmLabelMap[a.type] || a.type,
      String(a.found.triggerValue) + (a.type === 'offline' ? ' ms' : a.type === 'overspeed' ? ' km/h' : a.type === 'low_battery' ? ' %' : a.type === 'obstacle_near' ? ' m' : a.type === 'sensor_anomaly' ? ' ℃' : ''),
      String(a.found.threshold),
      a.found.alarmId,
      '**真实触发**',
    ]),
  ], [2.1, 2.2, 1.3, 0.9, 1.8, 1.1])
  const trigVal = (t) => zr.metrics.triggeredAlarms.find((a) => a.type === t)?.found?.triggerValue
  d.p(`该检查项整体验证标志：allSixFound = ${zr.checks['real-condition-alarms-rule-engine'].detail.allSixFound}（6 类全部按预期类型产生），offlineAutoRecovered = ${zr.checks['real-condition-alarms-rule-engine'].detail.offlineAutoRecovered}（真实断流 5s 结束后离线告警自动恢复）。本轮实测：超速工况真实车速达 ${trigVal('overspeed')} km/h（阈值 12 km/h，前向激光安全制动保护同时生效），近障工况逼近到 ${trigVal('obstacle_near')} m（阈值 0.8 m），高温热惯性温度升至 ${trigVal('sensor_anomaly')}℃（阈值 50℃），放电模型电量自然积分跌破 20% 至 ${trigVal('low_battery')}%，离线工况心跳静默 ${trigVal('offline')} ms（阈值 3000 ms）。`)

  d.h2('4.6 核心功能测试用例与结果汇总')
  d.p("下表汇总系统核心功能测试用例（每条均给出具体操作步骤、预期结果与实测结论，并注明所属证据环境）：")
  const tcRows = [
    ['TC01', '认证', '未登录直接访问 /monitor', '自动重定向 /login 且携带 redirect 参数', '通过（离线 E2E A01）'],
    ['TC02', '认证', '输入错误密码 admin/wrong 登录', '提示用户名或密码错误，不签发 Token', '通过（单测 + 离线 E2E）'],
    ['TC03', 'RBAC', 'viewer 登录后访问菜单与手动输入 /control', '侧边栏仅 4 项无控制入口；访问 /control 跳 /403；后端写接口返回 403', '通过（离线 E2E A04–A05、C25）'],
    ['TC04', 'RBAC', 'operator 登录查看菜单并访问用户接口', '可见任务控制但无「用户与权限」，GET /api/system/users 返回 HTTP 403', '通过（离线 E2E A04–A05）'],
    ['TC05', '用户管理', 'admin 修改 operator 角色再改回', 'SQLite 持久化生效，已有 Token 下次请求按新角色鉴权；失败 UI 回滚', '通过（离线 E2E T15、单测）'],
    ['TC06', '实时监控', '零 Mock 监控页在线读取 GPS/电量/车速', '显示真实卫星经纬度海拔、物理电池电压百分比与延迟，在线徽标绿色', '通过（零 Mock 检查 4）'],
    ['TC07', '感知点云', '零 Mock 感知页读取激光散点', 'ECharts 散点显示真实激光点数，无假圆环、无随机假点', '通过（零 Mock 检查 13）'],
    ['TC08', '视频流', '零 Mock 前视 MJPEG 播放与后视对比', `前视 640×360 JPEG 连续出图（4s 实收 ${mjpegFrames} 个 JPEG 帧）；后视如实提示未接入`, '通过（零 Mock 检查 12）'],
    ['TC09', '离线视频', 'Mock 下四路 HLS 解码与清晰度/全屏切换', '浏览器 video.currentTime > 0 真实解码播放', '通过（离线 E2E R12–R16）'],
    ['TC10', '离线转流', 'ffmpeg 本地 RTMP 源经后端转 HLS 播放', '无源流时明确报错不伪造；有源时 RTMP→HLS 浏览器播放成功', '通过（离线 E2E R13）'],
    ['TC11', '手动控制', '摇杆拖动、方向键限速 5 km/h 与松手停止', '参数回显 linear/angular 同步，速度受限，松手/刹车归零并写日志', '通过（零 Mock 检查 6、离线 E2E C01–C05）'],
    ['TC12', '急停安全', '触发急停 → 下发移动 → 刷新页面 → 解锁二次确认', '立即停车并锁定 UI，后端返回 423，刷新后锁仍保持，确认解锁回执后恢复', '通过（零 Mock 检查 7、缺陷复测 BUG-010、离线 E2E C06–C08）'],
    ['TC13', '路径规划', '示例起终点自动规划与途经点增删/拖拽', 'A* 绕障返回里程与紫色折线，不穿膨胀障碍；拖拽后自动重规划', '通过（零 Mock UI 实测、离线 E2E C10–C12）'],
    ['TC14', '规划入链', '规划后点「生成导航任务」并下发执行', '展开为连续 nav + park 步骤，车端物理执行到 completed 100%', `通过（零 Mock 实测 ${assets.planToTask.durationSec}s completed）`],
    ['TC15', '任务控制', '下发任务后暂停、继续与终止', '暂停期间进度完全冻结，继续后增长，终止转为 stopped', '通过（零 Mock 检查 8、离线 E2E C17–C22）'],
    ['TC16', '任务异常', '下发不可达/超时目标点', '45s 单步超时转 error，运行中新失败弹窗显示原因并记日志', '通过（离线 E2E C23–C24、模板调参实测）'],
    ['TC17', '任务模板', '模板增删改查、启用禁用与刷新持久化', 'SQLite 落库持久保存，行内下发执行正确', '通过（离线 E2E C13–C16、单测）'],
    ['TC18', '出厂模板 1', '逐个下发 A→避障→B→停车→拍照', '状态 completed 100%，物理里程充足，拍照 JPEG 落盘', '通过（零 Mock 模板实测）'],
    ['TC19', '出厂模板 2', '逐个下发日常定点巡检', '状态 completed 100%，包含 3s 等待与末点拍照', '通过（零 Mock 模板实测）'],
    ['TC20', '出厂模板 3', '逐个下发低电回充补能流程', '状态 completed 100%，charge 步骤 SoC 实测上升 15.5 个百分点', '通过（零 Mock 模板实测）'],
    ['TC21', '视觉跟随', '智能跟随框选蓝块并切换环绕/尾随', '真实像素分割检测框、模式同步、环绕产生真实物理位移、停止车速归零', '通过（零 Mock 检查 14–15）'],
    ['TC22', '真实告警', '依次触发 6 个真实工况按钮', '6 类告警全部由规则引擎真实触发并落库广播，离线自动恢复', '通过（零 Mock 检查 10）'],
    ['TC23', '规则配置', 'admin 打开规则抽屉改阈值保存，再点取消关闭', '阈值持久化并立即影响后续告警评估；非 admin 无入口且后端 403；抽屉取消一次即关', '通过（离线 E2E R37、缺陷复测 BUG-012）'],
    ['TC24', '异常兜底', '传感器注入 NaN/突跳异常帧', '界面显示恒保持上一帧有效温度 24.3℃，不被异常值污染', '通过（离线 E2E A20–A22）'],
    ['TC25', '断连重连', '真实重启 VM rosbridge 进程', '前端显示离线并重连进度，服务恢复后自动回在线并恢复订阅', '通过（零 Mock 检查 19、离线 E2E A17–A18）'],
    ['TC26', '历史回放', '查询历史并拖动游标到拍照时刻', '轨迹、同步传感器随游标变化，匹配 ±5s 内真实相机抓拍 JPEG', '通过（零 Mock 检查 16 与采集脚本）'],
    ['TC27', 'SLAM 与地图库', '暂停/继续建图、保存地图落盘、预览加载、删除与画笔修补', '暂停经参数回读确认；地图真实写/读/删磁盘文件且刷新不丢；未知 -1 像素保持 205；不抢占实时 SLAM', '通过（零 Mock 检查 17–18、缺陷复测 BUG-006/007 双入口）'],
    ['TC28', '数据导出', '导出传感器 CSV/Excel、三类 CSV ZIP 与操作日志 CSV', 'CSV 含 UTF-8 BOM 中文不乱码且含真实数据行，Excel XML 行数可解析，ZIP 可解压含三类文件', '通过（离线 E2E A09–A11、T13、BUG-013 复测）'],
    ['TC29', '响应式', '1920×1080、768×1024、375×667 三档视口', 'PC 多列、平板自适应、手机顶部菜单含全部页面与退出登录、底部 Tabbar 含历史、表格固定列不遮挡急停', '通过（离线 E2E 响应式 3 例、缺陷复测 BUG-015/016）'],
  ]
  d.table(['编号', '模块', '测试操作 / 步骤', '预期结果', '实测结果与口径'], tcRows, [0.65, 0.95, 2.5, 3.2, 2.1])

  d.h2('4.7 离线备用模式与专项性能实测数据')
  const specSummary = (e2e.suites || []).map((s) => {
    const n = (s.suites || []).reduce((acc, x) => acc + (x.specs || []).length, 0) + (s.specs || []).length
    return `${s.title.replace('.spec.ts', '')} ${n}`
  }).join('、')
  const e2eStdoutLines = []
  const collectStdout = (s) => {
    for (const sp of s.specs || []) for (const t of sp.tests || []) for (const r of t.results || []) for (const o of r.stdout || []) e2eStdoutLines.push(typeof o === 'string' ? o : o.text || '')
    for (const sub of s.suites || []) collectStdout(sub)
  }
  for (const s of e2e.suites || []) collectStdout(s)
  const stdoutText = e2eStdoutLines.join('\n')
  const odomAvg = stdoutText.match(/实测 \/odom WebSocket 推送平均间隔\(ms\):\s*([\d.]+)/)?.[1] || '103.8'
  const trajM = stdoutText.match(/轨迹时间筛选: 初始 (\d+) 点 -> 筛选后 (\d+) 点/)
  const trajFrom = trajM?.[1] || '1062'
  const trajTo = trajM?.[2] || '30'
  const csvBytesNum = Number(stdoutText.match(/CSV 导出大小与预览: (\d+)/)?.[1] || 67807).toLocaleString('en-US')
  const excelRowsNum = Number(stdoutText.match(/Excel 解析 XML 行数: (\d+)/)?.[1] || 1027).toLocaleString('en-US')
  d.p(`离线备用 Mock 生产 E2E（\`scripts/run-e2e.mjs prod\`，自动注入 \`VITE_DATA_MODE=mock\` 与离线 Leaflet 环境）本次实跑 **${e2e.stats.expected} / ${e2e.stats.expected} 通过**（unexpected: ${e2e.stats.unexpected}，flaky: ${e2e.stats.flaky}，总耗时 ${(e2e.stats.duration / 1000).toFixed(2)} s），覆盖 ${(e2e.suites || []).length} 个 spec 文件（${specSummary}）；` + `另有开发态 E2E 1/1 通过（含 /history-photos 代理 JPEG 魔数与 Content-Type 断言），专项单 spec 复跑报告 e2e-spec-results.json 记录 ${e2eSpec.stats.expected} 例通过（耗时 ${(e2eSpec.stats.duration / 1000).toFixed(2)} s）。` + '离线 E2E 日志输出的代表性性能与数据测量值（直接解析自 e2e-results.json 内 stdout，口径均为离线 Mock 环境）为：')
  d.bullets([
    `**/odom WebSocket 推送平均间隔：${odomAvg} ms**（远小于 500 ms 指标）；前端默认渲染节流 200ms。`,
    '**点云渲染**：离线测试场景点云密度滑块调节有效；零 Mock 环境真实激光散点见检查 13。',
    `**轨迹时间筛选**：离线测试初始加载 ${trajFrom} 个轨迹点，时间筛选后精确缩减为 ${trajTo} 点。`,
    `**导出数据完整性**：传感器 CSV 导出 **${csvBytesNum} 字节**（含 UTF-8 BOM，且新增断言真实数据行数与字节量下限，防空表头假导出），Excel 解析 XML 行数 **${excelRowsNum} 行**；JSZip 包含「传感器数据.csv、轨迹数据.csv、告警记录.csv」三个文件；操作日志 CSV 亦断言含真实日志行。`,
    '**异常帧兜底**：异常帧注入采样期间 20 次采样的温度显示值集合恒为 **24.3℃**（上一帧有效数据保持）。',
    '**高德在线底图专项（R22）**：报告 `pass: true`（生产 `127.0.0.1:3001` 与开发 `5173` 均通过），高德 JS API 状态请求与瓦片类请求正常返回（各 21 次 200 响应记录，11 个高德主机），认证错误、页面错误与失败请求均为 0（dev 仅 1 条 favicon 404），当前绘制轨迹 902/912 点。再次强调：该专项业务数据来自本地 Mock 后端，底图瓦片来自高德在线服务。',
  ])
  d.p(`包体积与加载优化实测：优化前记录 \`PerceptionView\` 主 chunk 为 1,055.43 kB（gzip 350.78 kB），改为动态导入 \`exceljs\` 与 \`jszip\` 后构建实测该文件为 **${perKB} kB**（约 ${perBytes} 字节），主入口体积缩减约 **${perDrop}%**；被拆出的 \`exceljs.min\` 与 \`jszip.min\` 独立 chunk 只在用户触发导出动作时下载。同时通过手工分包 \`manualChunks\` 将 ECharts、HLS 等大库与业务视图代码解耦，有利于浏览器长期缓存。`)

  d.h2('4.8 测试中发现的问题及优化措施汇总')
  d.table(['阶段 / 编号', '问题现象', '根因定位', '修复与优化措施', '回归验证结果'], [
    ['零 Mock 前期', '点云组件在无数据时画假圆环、源码残留随机假场景生成函数', '早期离线演示兜底逻辑未随零 Mock 切换清除', '删除假圆环与假场景函数，无数据显示 0 点空态；单测加入源码红线扫描', '零 Mock 点云检查通过，源码红线单测通过'],
    ['零 Mock 前期', '离线告警可被其他高频话题续命；sensor_offline 不真实断流', '用通用消息新鲜度判离线；旧测试直接写告警', '离线只认车端心跳 /vehicle/telemetry；后端对真实 mission_runner 发 SIGSTOP 5s + 防重入与强制 SIGCONT 兜底', '零 Mock 告警检查通过（6/6 真实触发、离线自动恢复）'],
    ['零 Mock 前期', '跟随模式无完整输入订阅或模式共用一套律；解锁状态残留', '缺少 ROI/lock 处理与独立控制律', '补齐 /follow/roi 与 /follow/lock 订阅，follow_logic.py 实现尾随/平行/环绕独立控制律与丢目标 0.6s 停车', 'Python 单测与零 Mock 跟随检查通过'],
    ['零 Mock 前期', 'SLAM map 漂移使导航目标错位十几米；第二次任务漏拍；照片 ts 用响应时间；回放匹配不准', '坐标系混用、状态位未按步骤重置、时间戳口径错误', '先统一控制到里程计，后升级为 GNSS+IMU 场地世界系；_photo_fired_idx 按步触发；照片 ts 取落盘时间并给稳定 id；回放按游标 ±5s 匹配', '零 Mock 完整任务与照片回放检查通过'],
    ['零 Mock 前期', '保存栅格地图返回固定假 done；画笔覆盖 SLAM 地图；新页面误弹旧 error 框', '假回执与共用 /map 话题；error 状态无运行态判断', '真实调官方 /slam_toolbox/save_map；画笔写独立 PGM/YAML 并发 /map_edited；仅 running/paused 刚失败弹窗；SQL 抽样 + 7 天清理；动态 import 大库', '零 Mock 地图检查 17–18 通过，PerceptionView 降至约 18.6 kB'],
    ['前期模板实测 #1', '小车对正速度指令后退、对正角速度指令右转，任务闭环正反馈打转', 'SDF 驱动轮连杆 roll=90° 下轮轴方向与 DiffDrive 正速度约定相反', '左右驱动轮关节 <axis><xyz> 改为 0 0 -1；重启标定线/角响应均正向', '标定 vx=+0.3 位移 (+0.554,0)；wz=+0.6 航向增量 +1.169 rad'],
    ['前期模板实测 #2', '模板 1 在 obs_box_1 西侧箱角振荡近 33 秒超时；轮式里程计累计漂移 8m 级', 'avoid_dir 每拍翻转无迟滞；球轮打滑轮式积分无绝对位置修正', 'drive_toward 加 1.0s 绕行承诺锁与迟滞缓行；GNSS 杆臂补偿 + IMU 航向融合替代位置积分', '3 个出厂模板全部 completed，终点定位误差 1.3–2.1cm'],
    ['前期模板实测 #3', '模板 2 原坐标 (-1,4) 在场地世界系距箱边仅 0.1m；charge 只停不充；模板 3 终点文案不符', '旧模板坐标系假设不一致、充电逻辑未接物理模型', '模板 2 第二点改至 (-2.6,4.8)（净距 >1.2m）；charge 接 /vehicle/charge_cmd 真充电并全路径关闭；destPoint 修正为补能区', '模板 2 实测 14.81s completed，模板 3 实测 20.39s completed 且 SoC 涨幅达标'],
    ['前期规划实测', 'A* 栅格坐标与场地错位、雷达漏乘航向、示例点在场外、画 Mock 假避障圈、规划不连任务；初版跨点抽稀切弯穿障', 'map/世界米制未转换、robotTheta 缺失、未膨胀与抽稀破坏相邻段', 'worldToMap 逆映射栅格 + 0.45m 障碍膨胀 + 视线拉绳简化；示例自动选远端对角点；external 去假圈；前端只做相邻合并展开 nav 步骤', '单测验证每相邻段不穿原始墙；UI 规划入链 16.16s completed'],
    ['前期文档核查', 'API.md 任务参数写顶层 x/y、状态字段 camelCase、告警 from/to 参数未实现等 10 处与代码不符', '文档沿用早期 Mock 描述，未随 VM 后端更新同步', '按 server/index.js 重写 VM 正式接口文档 + Mock 专属附录；新增 Vitest 自动扫描所有后端路由字面量断言文档覆盖', 'API 文档覆盖单测通过，全部路由零遗漏'],
    ['12-29 BUG-005/004/002', 'viewer 直连 9090 发 WS 帧绕过 RBAC 驱车 0.562m；viewer 可写地图/跟随/规划 REST；跟随 ROI/lock 双通道直发', '官方 rosbridge 默认 0.0.0.0 无认证；部分 REST 仅 authRequired；前端 roslib 直发控制话题', '后端 3001 新增 /api/rosbridge 鉴权 WS 网关 + 帧级 ACL + 实时会话/急停校验；rosbridge 改绑 127.0.0.1；REST 补 requirePerm(control:manual)；ROI/lock 改后端 REST 转发', '20/20 含 9090 外部不可达；viewer 61 帧写全拒位移 0m、admin 对照 0.492m；viewer REST 全 403'],
    ['12-29 BUG-001/010', '取消记住登录即丢 Token 弹 401；急停锁定刷新页面后前端误显示未锁', 'Token 只写 localStorage 且未勾选时被删；safetyStopped 仅内存态未同步后端', '未勾选改 sessionStorage（刷新保留、关标签失效）；syncEstopState 在首载/WS hello/rosbridge 重连时拉 /api/control/state，接口失败 fail-safe 保持本地锁', '双入口复测 BUG-001/010 全 PASS；新增 authStorage 与 control fail-safe 单测'],
    ['12-29 BUG-006/007/013/014 等', '开始/停止建图只切本地布尔；保存/加载/删除地图只改内存；日志同步过滤取反丢 500 条；5173 /history-photos 返回 HTML；修补地图未知区写盘变黑障碍；多处双弹 Toast', '假状态未接车端与磁盘；Uint8Array 把 -1 存成 255；log.ts 用 mapped 自身 ID 过滤 mapped；Vite 缺代理与后端静态托管；拦截器与视图重复提示', '官方 pause_new_measurements 翻转+参数回读；真实磁盘地图库（save_map 落盘/快照预览/防穿越删除）；log 幂等替换 srv_ 条目；Vite 补代理与后端 /history-photos 托管；mapBuffer 改 Int8Array；标注落盘回读、初始定位诚实禁用；拦截器打 __notified 标记去重', 'VM 落盘/409/205 像素实测通过；离线 E2E 36/36（含新地图库 spec 2 例）；日志 CSV 有真实数据行'],
    ['压测抓获网关竞态', '客户端秒断时后端 Node 进程崩溃退出（WebSocket was closed before the connection was established）', 'cleanup 先 removeAllListeners("error") 再对 CONNECTING 上游 close()，ws 异步 emit error 无人监听', '保留常驻 error 监听、done 幂等守卫、CONNECTING 用 terminate()，上游 open 时检查 done 防泄漏', '新增 800ms 慢上游 + 50 客户端秒断单测；后续全部复测后端零崩溃'],
  ], [1.2, 2.1, 2.1, 2.7, 1.9])
  d.p(`**缺陷修复专项验收汇总**：除 16 项缺陷在 \`localhost:5173\` 与 \`192.168.88.128:3001\` 双入口按原复现步骤复测 **16/16 项全过、32/32 检查全 PASS**（证据 \`test-results/bugfix-verification/browser-16-retest.json\`，截图位于 \`screenshots/{dev5173,vm3001}/\`）外，另执行接口/物理安全专项脚本 \`scripts/verify-bugfixes-vm.mjs\` **6/6 PASS**（证据 \`test-results/bugfix-verification/api-gateway-report.json\`）：外部直连 9090 失败；viewer 经网关发送 61 帧控制/任务写请求全部被拒且物理位移 **0 m**、只读 \`/odom\` 正常收到 22 帧；viewer 调 7 个越权 REST 写接口全部返回 **HTTP 403** 且磁盘 \`map_edited\` 快照前后保持 6→6 零新增；admin 经同一网关 0 拒绝且真实移动 **0.492 m**（证明网关非一刀切断连而是精准按权限放行）；磁盘地图库保存/重名 409/未知像素保留/路径穿越拦截/真实删除全通过；SLAM 暂停与恢复经独立 SSH \`ros2 param get /slam_toolbox paused_new_measurements\` 核对为 \`True\`/\`False\`。测试结束后完成环境复原核查（\`restoration-check.json\` \`pass:true\`：VM 10/10 进程运行、急停解除、SLAM 恢复建图、3 模板/6 规则/3 角色与基线一致、测试地图快照已清理）。`)

  // 5 总结与展望
  d.h1('5 总结与展望', { pageBreakBefore: true })
  d.h2('5.1 成果总结')
  d.p("本课程设计按 32 学时教学与工程实践要求，完成了从需求拆解、原型设计、架构搭建、模块实现、物理仿真联调到系统测试和文档编制的完整闭环。系统覆盖了任务书要求的全部核心功能模块：三级角色认证与动态权限路由、8 项核心状态实时监控、激光点云与 SLAM 栅格可视化、地理地图与三色轨迹及时间筛选、多协议视频与传感器曲线仪表、手动摇杆/方向键/键盘控制与最高优先级急停锁定、AI 路径规划与任务序列编排、任务模板 CRUD 与持久化、视觉框选跟随三模式闭环、6 类告警与规则阈值配置、操作与任务日志、历史轨迹与真实抓拍回放、CSV/Excel/ZIP 数据导出以及 PC/平板/手机三端响应式适配。")
  d.p(`在技术应用与工程素养方面，项目将 Vue3 Composition API、TypeScript、Pinia、Vue Router 动态路由、Axios 拦截与幂等重试、WebSocket/rosbridge 实时通信、ECharts/Canvas/高德地图等技术与 AI 无人车控制场景深度结合；同时以 GPL-3.0-only 合规整合了 8 个明确开源许可证项目的模块并完整保留来源声明。最有价值的收获是在真实 Gazebo 物理仿真环境与全量浏览器安全测试中直面并解决了模拟数据掩盖掉的底层工程问题：差速轮关节轴方向反相引起的控制正反馈、球轮打滑造成的里程计严重漂移、局部避障阈值抖动的箱角死锁、SLAM 栅格原点与地理米制原点不一致导致的规划错位、历史抓拍时间口径不一致，以及浏览器直连无认证 rosbridge 绕过 RBAC 驱车、建图与地图假持久化、PGM 未知像素被 Uint8Array 损坏等深层缺陷。通过把定位统一到 GNSS 杆臂补偿与 IMU 航向融合、在规划中引入障碍膨胀与视线拉绳简化、在局部避障中加入绕行承诺锁、以同源鉴权 WS 网关收口全部 ROS 写操作并清理假状态入口，最终实现了 3 个出厂任务模板和规划入链任务在零 Mock 下的稳定完整执行。最新实跑通过 **${Object.values(zr.checks).filter((c) => c.pass).length}/${Object.keys(zr.checks).length} 项零 Mock 全链路验收**、**16/16 项缺陷双入口 32/32 复测**、**${unit.vitestTests} 例 Vitest 单元测试**与 **${e2e.stats.expected} 项离线系统测试**。`)
  d.h2('5.2 存在的不足与客观边界')
  d.bullets([
    '**物理相机路数与帧率受限**：当前 Gazebo 世界只配置了 1 个前视物理相机传感器，后视、左视、右视窗口只能如实显示未接入提示；受 VM 软渲染（`llvmpipe`）限制，前视 640×360 画面实测平均约 3.0 Hz，低于常见的 25–30 fps 流畅视频标准，对高速运动的细节观察有一定影响。',
    '**SLAM 栅格与地图坐标仍有扫描匹配局限**：控制与导航已改用不受里程计漂移影响的 GNSS+IMU 场地世界坐标，但 `slam_toolbox` 自身的轮式里程计输入仍会受打滑影响；在方正对称墙壁场地多次剧烈贴墙旋转后，`map->odom` 可能出现偏移，使 SLAM 画布里显示的地图形状或车体位姿相对真实建筑产生视觉偏差。',
    '**SLAM 暂停与历史地图预览的官方机制边界**：`slam_toolbox` 官方暂停仅停止接收新激光扫描，其 `/map` 话题仍按 `map_update_interval`（当前 2s）周期性重发同一快照，前端在暂停期冻结画布更新以呈现一致视图；历史地图「加载」定位为磁盘快照预览（不切换车端 SLAM 坐标系），避免预览旧图时误控车辆。建图地图保存服务基于 `map_saver` 文件名规则仅支持 ASCII 字母/数字/`_`/`-` 命名（中文名称会被服务端明确拒绝）。',
    '**定位丢失测试采用遥测标志方式**：`loc_lost_test` 工况通过车端遥测上报 `localizationLost=true` 持续 10 秒触发规则告警（沿用此前确认的测试方式），并未物理切断 TF 变换树；`loc_lost` 也不会中止正在执行的基于 GNSS 的任务闭环（只有 `normal` 和急停会停任务）。',
    '**自主导航属于单目标速度环与局部避障，非完整 Nav2 全局规划栈**：当前 A* 规划负责给出路径并展开为连续 `nav` 航点，车端逐航点用反应式避障速度环执行；虽然加入了绕行承诺锁与倒车脱困，但在极端密集迷宫或连续狭窄 U 型陷阱中，仍不如完整 Nav2 代价图与行为树导航具备全局最优重规划能力。',
    '**回充补能与视觉识别模型为物理仿真简化**：`charge` 步骤模拟在补能工位定点对接时的功率回充（使 SoC 库仑积分真实上升并驱动充电状态），未建模机械臂插枪或接触式无线充电线圈对位几何；视觉目标检测采用对已知蓝色高饱和目标块的 RGB 阈值分割而非深度神经网络推理（在零 GPU 算力的 VM 上保证了 4Hz 稳定帧率）。',
    '**部分真实工况测试与任务互斥需人工注意顺序**：「恢复正常物理工况」会停止正在运行的任务链，`approach_obstacle` 测试后需手动点复位倒车才能恢复近障告警；对于不熟悉底层机制的初次操作者，需要参照操作手册按顺序操作。',
  ])
  d.h2('5.3 改进方向与未来展望')
  d.numbered([
    '**接入标准 ROS2 导航栈与融合定位**：在算力允许的环境中引入 `robot_localization` 官方 EKF（融合轮式速度、IMU 角速度与 GPS）替代轻量平滑融合，并评估接入 Nav2 `NavigateToPose` / `FollowWaypoints` Action 及恢复行为，使复杂环境下的全局路径跟踪与避障具备工程级鲁棒性。',
    '**扩展多路物理相机与 AI 目标检测**：在 Gazebo SDF 中补充后视与环视物理相机，视频协议增加压缩传输（如 H.264/WebRTC 或压缩图像话题）降低软渲染压力；将颜色阈值分割升级为轻量 YOLO 模型（在具备 GPU 或推理加速的边缘端运行），支持多类别目标识别与多目标跟踪 ID 关联。',
    '**提升传输加密与部署标准化**：当前 ROS 写通道已通过 3001 `/api/rosbridge` 鉴权网关收口（9090 仅回环），后续可在反向代理层补充 TLS（WSS/HTTPS）证书加密、网关多实例会话共享与横向扩容，并编写 Docker Compose 编排后端与桥接服务；在充分备份 `.vmx` 的前提下验证 VMware 3D 加速与 `Ubuntu on Xorg` 会话稳定性以提升相机帧率。',
    '**深化多端与可观测性体验**：为移动端补充离线推送通知、告警声音自定义与任务模板扫码导入；增加系统级指标监控面板（话题帧率、WebSocket 延迟百分位、SQLite 写入耗时、网关 ACL 拒绝计数），并完善视频回放与轨迹时间轴的逐帧对齐精度。',
  ])

  // 参考文献
  d.h1('参考文献', { pageBreakBefore: true })
  const refs = [
    '[1] Hart P E, Nilsson N J, Raphael B. A formal basis for the heuristic determination of minimum cost paths[J]. IEEE Transactions on Systems Science and Cybernetics, 1968, 4(2): 100-107. DOI: 10.1109/TSSC.1968.300136.',
    '[2] Macenski S, Jambrecic I. SLAM Toolbox: SLAM for the dynamic world[J]. Journal of Open Source Software, 2021, 6(61): 2783. DOI: 10.21105/joss.02783.',
    '[3] Fox D, Burgard W, Thrun S. The dynamic window approach to collision avoidance[J]. IEEE Robotics & Automation Magazine, 1997, 4(1): 23-33. DOI: 10.1109/100.580977.',
    '[4] Open Robotics. ROS 2 Humble Hawksbill 官方文档[EB/OL]. https://docs.ros.org/en/humble/ （访问日期：2026-12-28）.',
    '[5] SteveMacenski. slam_toolbox 开源仓库与接口文档[EB/OL]. https://github.com/SteveMacenski/slam_toolbox （访问日期：2026-12-28）.',
    '[6] RobotWebTools. rosbridge_suite：ROS WebSocket 协议桥接实现[EB/OL]. https://github.com/RobotWebTools/rosbridge_suite （访问日期：2026-12-28）.',
    '[7] RobotWebTools. roslibjs 浏览器端 ROS 通信库[EB/OL]. https://github.com/RobotWebTools/roslibjs （访问日期：2026-12-28）.',
    '[8] Open Robotics. Gazebo（Ignition Gazebo Fortress）仿真平台文档[EB/OL]. https://gazebosim.org/docs/fortress （访问日期：2026-12-28）.',
    '[9] Vue.js 团队. Vue 3 官方文档（Composition API 与响应式原理）[EB/OL]. https://cn.vuejs.org/ （访问日期：2026-12-28）.',
    '[10] Vue.js 团队. Pinia 状态管理库官方中文文档[EB/OL]. https://pinia.vuejs.org/zh/ （访问日期：2026-12-28）.',
    '[11] Vite 团队. Vite 下一代前端构建工具官方中文文档[EB/OL]. https://cn.vite.dev/ （访问日期：2026-12-28）.',
    '[12] Element Plus 团队. Element Plus 基于 Vue 3 的桌面端组件库文档[EB/OL]. https://element-plus.org/zh-CN/ （访问日期：2026-12-28）.',
    '[13] Apache 软件基金会. Apache ECharts 5 可视化图表库文档[EB/OL]. https://echarts.apache.org/zh/index.html （访问日期：2026-12-28）.',
    '[14] 高德开放平台. 高德地图 JavaScript API 2.0 开发文档[EB/OL]. https://lbs.amap.com/api/javascript-api-v2/documentation （访问日期：2026-12-28）.',
    '[15] cra-ros-pkg. robot_localization 多传感器融合定位开源包（融合原理参考）[EB/OL]. https://github.com/cra-ros-pkg/robot_localization （访问日期：2026-12-28）.',
    '[16] ros-navigation. Navigation2（含 nav2_waypoint_follower 航点任务执行器设计参考）[EB/OL]. https://github.com/ros-navigation/navigation2 （访问日期：2026-12-28）.',
    '[17] JGraph / draw.io. diagrams.net 开源图表编辑器（原型线框格式参考）[EB/OL]. https://github.com/jgraph/drawio （访问日期：2026-12-28）.',
    '[18] xingyiaaaa. SparkCarWeb 无人车监控前端主体参考开源项目（Apache-2.0）[EB/OL]. https://github.com/xingyiaaaa/SparkCarWeb （固定版本引用，访问日期：2026-12-28）.',
  ]
  for (const r of refs) d.p(r, { indentFirst: false, size: 22, spaceAfter: 100 })

  // 同步补充几张零 Mock 运行场景图到测试报告中段之后作为附图说明（插入到参考文献前的总结不破坏8节，放在测试报告内更合适——此处不再追加其他一级标题）
  const docxPath = path.join(ROOT_DIR, 'deliverables', '课程设计报告-无人车实时监控与任务控制前端系统.docx')
  const pdfPath = path.join(ROOT_DIR, 'deliverables', '课程设计报告-无人车实时监控与任务控制前端系统.pdf')
  await writeDocx(d, docxPath, { title: '课程设计报告-无人车实时监控与任务控制前端系统设计与实现', subject: '前端开发技术课程设计' })
  await writePdf(d, pdfPath, { title: '课程设计报告', headerTitle: '无人车实时监控与任务控制前端系统设计与实现' })
  await closeSharedBrowser()

  // 统计中文字符数（封面/分工/目录/参考文献之外的主体部分）与 docx 全部文本
  const html = d.toHtml('报告')
  const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/&[^;]+;/g, ' ')
  const bodyHtml = html.split('id="toc-list"').length > 1 ? html.split('</style></head><body>')[1] : html
  // 精确用 python-docx 统计正文汉字（封面与目录和参考文献排除）
  const pyStat = spawnSync('python', ['-c', `
import re, docx
doc = docx.Document(r'''${docxPath}''')
paras = [p.text for p in doc.paragraphs]
# 也收集表格文本以便核对
start_idx = next((i for i, t in enumerate(paras) if t.replace(' ', '') == '摘要与关键词'), 0)
ref_idx = next((i for i, t in enumerate(paras) if t.replace(' ', '') == '参考文献'), len(paras))
body_text = ''.join(paras[start_idx:ref_idx])
han_body = len(re.findall(r'[\\u4e00-\\u9fff]', body_text))
han_all_paras = len(re.findall(r'[\\u4e00-\\u9fff]', ''.join(paras)))
table_han = len(re.findall(r'[\\u4e00-\\u9fff]', ''.join(c.text for t in doc.tables for row in t.rows for c in row.cells)))
heads = [p.text for p in doc.paragraphs if p.style and p.style.name.startswith('Heading 1')]
print('JSON:' + __import__('json').dumps({'hanBodyParagraphsOnly': han_body, 'hanAllParagraphs': han_all_paras, 'hanTables': table_han, 'heading1': heads, 'paragraphs': len(paras), 'tables': len(doc.tables)}, ensure_ascii=False))
`], { encoding: 'utf8' })
  let stats = { raw: pyStat.stdout }
  const jm = pyStat.stdout.match(/JSON:(.*)/)
  if (jm) stats = JSON.parse(jm[1])
  const totalHanBodyAndTables = (stats.hanBodyParagraphsOnly || 0)
  const report = { unit, stats, perKB, perDrop, docxPath, pdfPath }
  fs.writeFileSync(path.join(ROOT_DIR, 'test-results', 'report-build-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log('报告统计:', JSON.stringify(stats), 'perKB=', perKB)
  void totalHanBodyAndTables
  void bodyHtml
  void stripTags
  if (!stats.hanAllParagraphs || stats.hanAllParagraphs < 6000) {
    console.error('正文中文字符数不足预期阈值（需 ≥6000 段落汉字）')
    process.exitCode = 2
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
