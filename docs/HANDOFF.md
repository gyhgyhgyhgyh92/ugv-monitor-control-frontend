# 项目交接文档（Handoff）

> 生成日期：2026-12-28（2026-12-29 更新：完成全量浏览器测试与 16 项缺陷报告、GitHub 公开仓库推送与忽略文件整理；此前 `R22` 高德实测通过、`N01` 零 Mock 联调通过并完成零 Mock 巩固轮 19/19 项扩充验收）
> 工程根目录：`d:\课设\前端`
> 面向接手人：后续开发者、下一段 AI 会话、课程设计答辩与部署人员

## 1. 交接状态一句话

以 `xingyiaaaa/SparkCarWeb`（Apache-2.0）为主体、从 8 个合规开源项目迁移补齐的「无人车实时监控与任务控制前端系统」MVP 已完成并全量实测通过：114 项需求核对为 **114 项 `✅ 已实测通过`、0 项 `◐`、0 项 `❌`**（口径说明：其余 113 项沿用各自原实测证据——主要为离线 Mock/E2E 与专项实测，`R22` 为高德在线实测，`N01` 为 Linux VM 零 Mock 实机联调实测，不谎称 113 项在零 Mock 下重测）。`R22` 已用用户真实高德 Key 实测通过；`N01` 已在 VMware Ubuntu 22.04.5（`192.168.88.128`）的 ROS2 Humble + Gazebo Fortress 6.18 + VM 真实后端（`server/`）零 Mock 环境全链路实测通过（12/12），同时本地离线 Mock 代码按要求保留备用。

## 2. 需求来源与交付边界

- 原始任务书：`前端开发技术课程设计——无人车实时监控与任务控制前端系统设计与实现.docx`（全程未修改）。
- 需求清单与迁移映射：`docs/REQUIREMENTS_CHECKLIST.md`（写业务代码前生成，共 114 项：R01–R37 实时监控、C01–C25 任务控制、A01–A24 辅助功能、T01–T18 技术栈与工程规范、D01–D05 交付物、N01–N05 第九章要求）。
- 按用户先前确认，**本轮不包含**：≥3000 字课程设计报告正文、Axure/Figma 原型源文件、3–5 分钟演示视频录制、答辩 PPT。这些属于后续课程材料整理，不属于软件缺陷。
- 用户已确认且不可擅改的决策：主体 SparkCarWeb；整体 GPL-3.0-only；**正式运行与联调零 Mock（VM Gazebo 物理小车 + VM 真实后端 `server/` + 真实 rosbridge），本机离线 Mock 代码保留备用**（仅用户显式切回 `VITE_DATA_MODE=mock` 或离线 E2E 隔离测试时使用；零 Mock 模式下车辆/相机为统一 Gazebo 物理小车与 1 路前视物理相机、其余 3 路如实离线提示；无物理插件的电池/温湿度用确定性物理机理模型；数据库只预置 3 账号+6 阈值规则+3 出厂模板、历史/告警/日志严格 0 预填；告警用真实工况测试由规则引擎触发，绝不直写告警表）；无高德 Key 自动回退 Leaflet 离线底图；ffmpeg 离线合成 HLS + 本地 RTMP→HLS 实时转封装（离线备用模式）；指令失败最多重试 3 次（急停不重试）；遇不清楚/需决策处必须向用户提问。

## 3. 目录结构与关键落点

```
d:\课设\前端\
├── README.md                    # 操作与部署手册（启动、账号、Key/VM、操作、FAQ）
├── THIRD_PARTY_NOTICES.md       # 9 个上游仓库/commit/许可证/迁移文件清单与合规说明
├── LICENSE                      # GPLv3 官方全文（35,823 字节）
├── package.json                 # 依赖与 scripts，type=module，license=GPL-3.0-only
├── .env.development / .env.production / .env.example  # 模式文件刻意不设 VITE_* 空占位（防覆盖 .env.local）；.env.local 已 gitignore 且已写入本机高德 Key
├── vite.config.ts               # @ -> src；/api(ws:true) 与 /hls 代理到 3001；unplugin-vue-components 按需解析
├── playwright.config.ts         # channel:'chrome' 复用系统 Chrome，workers:1，baseURL 默认 3001；E2E_REPORT_FILE 控制 JSON 报告路径
├── index.html / public/map-offline/campus-base.png    # 本地离线园区底图（无外部瓦片请求）
├── src/
│   ├── main.ts / App.vue        # Pinia + Router + setupPermissionDirectives；el-config-provider zhCn
│   ├── api/                     # request.ts(Axios 拦截/重试/幂等)、ros.ts(roslib 重连状态机)、auth/user/control/alarm/planning/history/video、task/template
│   ├── assets/                  # 本地头像等静态资源
│   ├── components/              # 主体 MapCanvas/Header/LeftToolbar/RightPanel/TaskChain/FollowCameraPopup + 迁移/新增组件
│   ├── composables/             # useEchart、useHistoryPlayback、useManualControl、useFollowMode
│   ├── config/index.ts          # 核心参数集中配置（刷新率/限速/重连/告警阈值/轨迹上限/默认摄像头）
│   ├── directives/permission/   # v-hasPermi / v-hasRoles（无权限直接移除 DOM）
│   ├── layouts/                 # MainLayout（桌面 Element Plus / 移动 Vant 互斥）、LoginLayout
│   ├── pinia/                   # user/robot/taskChain/navigation/map/control/log/alarm/sensor/history（严格此目录）
│   ├── router/index.ts          # 静态 403/404 + registerDynamicRoutes(roles) 的 addRoute + 守卫
│   ├── styles/                  # variables.scss / global.scss / responsive.scss
│   ├── types/                   # auth/map 等类型定义
│   ├── utils/                   # sensorGuard、track、csv、download、exportExcel、exportAll、chartOptions、reconnect、realtimeBus、rosbridgeAdapter、rosAdapters、pointCloudSim、mapProviders/{amapProvider,leafletProvider}、permission、auth、time、ruoyi
│   └── views/                   # LoginView、MonitorView、PerceptionView、ControlView、AlarmLogView、HistoryView、UserManageView、ForbiddenView、NotFoundView
├── mock-server/                 # Node ESM，直接运行，无需编译
│   ├── index.js                 # createMockServer(options) 工厂 + 全部 REST 路由 + /api/ws + /hls 静态 + dist 托管
│   ├── rosbridge.js             # rosbridge v2 协议与 TOPIC_TYPES（43 个话题）
│   ├── physics.js / planner.js  # 物理仿真遥测 10Hz / A* 与地理坐标换算纯函数
│   ├── tasks.js / alarms.js     # 任务状态机 / 6 类告警引擎与规则
│   ├── video.js                 # 纯 ffmpeg -listen 1 RTMP 服务端 + RTMP→HLS 转封装 + MJPEG/快照
│   ├── store.js                 # 用户 scrypt 哈希、角色权限、模板/日志/规则/告警持久化（dataDir）
│   ├── data/                    # 运行时持久化（.gitignore 忽略）
│   └── media/hls/               # 4 路 720p/360p 多码率 HLS（60s，由 scripts/generate-hls.mjs 生成）
├── server/                      # VM 零 Mock 真实后端（Node 22 + node:sqlite + express + ws；无运动模拟/场景注入/预填）
│   ├── index.js                 # createRealServer 工厂 + 全部业务 REST + /api/ws + 实时落库 + 托管 external dist
│   ├── db.js / seedData.js      # SQLite 9 表；空库仅种 3 账号/6 规则/3 模板，历史/告警/日志 0 预填
│   ├── stateStore.js / alarmEngine.js # 聚合真实 ROS 遥测、按新鲜度与阈值判 6 类告警（无 scenario 假开关）
│   ├── plannerCore.js / rosBridgeClient.js # 真实栅格 A*（不可达报错）/ 标准 rosbridge v2 客户端（重连重订阅）
├── vm-gazebo/                   # N01 Gazebo Fortress 物理世界、桥接配置与 ROS2 闭环节点（部署到 VM ~/ugv_sim_pkg/）
│   ├── worlds/ugv_world.sdf     # 自包含世界 ugv_world + 内嵌差速小车 ugv_car（GPU 激光/测距/IMU/navsat/前视相机）
│   ├── slam_params.yaml / world_layout.json # SLAM 参数（base_frame: base_link）与场地/电池/环境参数
│   ├── make_bridge_config.py    # 生成官方长格式 ros_gz_bridge YAML（探测桥包与 ignition.msgs 命名空间）
│   ├── sim_bringup.sh           # VM 一键启停 start|stop|restart|status|logs（setsid 进程组 + 项目路径兜底清理）
│   ├── install_ugv_env.sh       # VM 环境一键安装脚本（ROS Humble/Fortress/桥/Node22，幂等）
│   └── nodes/                   # cmd_mux、physical_models、mission_runner、tf_pose_bridge 四个闭环 Python 节点
├── scripts/                     # dev.mjs / run-e2e.mjs / smoke-prod.mjs / mock-selftest.mjs / verify-zero-mock-vm.mjs（零 Mock 验收）
├── tests/unit/                  # 17 个 Vitest 文件 / 75 例（含 noMockInBusinessCode、mjpegPlayer、serverZeroMock、envFiles 等）
├── tests/e2e/                   # 6 个生产 spec + dev-mode.spec.ts + helpers.ts
├── docs/                        # REQUIREMENTS_CHECKLIST.md、API.md、HANDOFF.md（本文件）
├── licenses/                    # 9 份上游 LICENSE 原文
├── dist/                        # 生产构建产物（当前为本机 external 正式构建：高德 Key + VITE_DATA_MODE=external）
└── test-results/                # e2e-results.json + r22-amap-report.json + zero-mock-vm-report.json + screenshots/ + ssh/（gitignore）
```

## 4. 启动、账号与配置

| 方式 | 命令 / 操作 | 访问地址 | 说明 |
|---|---|---|---|
| **VM 零 Mock 正式运行（推荐）** | VM 内执行 `cd ~/ugv_sim_pkg && ./sim_bringup.sh start`（Windows 本机不启动任何 Mock） | `http://192.168.88.128:3001` | VM 真实后端 `server/`（3001）托管 external `dist/` + 全部 `/api` + `/api/ws`；rosbridge 在 9090、MJPEG 在 8080；当前 VM 已按用户决定保持全部运行 |
| 本地离线开发（Mock 备用） | `.env.local` 切 `VITE_DATA_MODE=mock`、`VITE_ROSBRIDGE_URL=` 后 `npm run dev` | `http://localhost:5173` | `scripts/dev.mjs` 拉起本机 Mock(3001/9090) 与 Vite(5173)；仅离线演示/回归使用。external 模式下若用 Vite 调试需设 `VITE_DEV_PROXY_TARGET=http://192.168.88.128:3001` |
| 本地离线生产（Mock 备用） | 同上切 `mock` 后 `npm run build && npm start`（或 `npm run mock`） | `http://localhost:3001` | `node mock-server/index.js` 托管 `dist/` 并提供本地模拟 REST/WS/HLS；正式零 Mock 联调不要用此方式 |

演示账号：`admin/admin123`（`*:*:*`）、`operator/operator123`（监控/手动控制/任务/告警确认/历史导出）、`viewer/viewer123`（仅监控与历史查看）。登录默认记住状态写 `localStorage['Admin-Token']`；取消勾选「记住登录状态」写 `sessionStorage['Admin-Token']`（均 24h TTL、不存密码；登出双清）；两端服务端均 `scrypt` 加盐哈希。

环境变量（本机 `.env.local` 当前为 `VITE_DATA_MODE=external`、高德 Key 已配好，已被 `.gitignore` 忽略；浏览器 ROS 连接与 `VITE_ROSBRIDGE_URL` 最新口径以第 13 节为准）：
- `VITE_MAP_PROVIDER=amap`、`VITE_AMAP_KEY`、`VITE_AMAP_SECURITY_CODE`：填 Key 与安全密钥即切高德 JS API 2.0（两者都必填）；留空自动回退 Leaflet + `public/map-offline/campus-base.png` 本地离线底图。注意 `.env.development`/`.env.production` 已改为纯注释，切勿写入空 `VITE_*` 占位（会覆盖 `.env.local`）。
- `VITE_DATA_MODE`：`external`（零 Mock 正式联调：前端不接本机 Mock，ROS 数据经同源 **`/api/rosbridge` 鉴权网关**（开发态走 Vite 代理），REST/业务 WS 走同源后端，感知只放前视真实 MJPEG、其余 3 路离线提示，告警页用真实工况测试，历史回放用真实抓拍）；`mock`（离线备用模式，接本机 `mock-server/` 的 `/api/rosbridge` 网关）。`src/` 业务代码对 `@/mock` 引用已为 **0**（单测 `noMockInBusinessCode.test.ts` 强制防回归）。
- `VITE_ROSBRIDGE_URL`：本机已配 `ws://192.168.88.128:9090`，**现仅供 `vite.config.ts` 的 `resolveDevProxyTarget` 推导开发 `/api` 代理目标主机**，浏览器不再用它直连 9090。VM 上官方 rosbridge 启动命令（`sim_bringup.sh` 已内置）：`ros2 launch rosbridge_server rosbridge_websocket_launch.xml port:=9090 address:=127.0.0.1`（Humble 文件名为 `.xml`，只绑 VM 回环）。
- `VITE_API_BASE_URL`：留空走同源 `/api`（正式零 Mock 即 VM 的 3001；离线备用即本机托管地址）。`vite.config.ts` 代理目标支持 `VITE_DEV_PROXY_TARGET` 覆盖（默认 `http://localhost:3001`）。
- 可选 `MOCK_PORT`（默认 3001）、`ROSBRIDGE_PORT`（默认 9090）、`FFMPEG_BIN`（ffmpeg 路径）仅作用于本地离线 `mock-server`。
- 环境变量生效时机：修改 `.env.local` 后 `npm run dev` 必须重启才生效；托管的 `dist/` 读构建时值，切换模式必须先 `npm run build`。

## 5. 架构与关键设计决策（接手必读）

1. **Mock rosbridge 协议保真**：`mock-server/rosbridge.js` 实现标准 rosbridge v2（`subscribe/unsubscribe/advertise/publish/call_service`、`throttle_rate`、`/rosapi/topics`、`/rosapi/topic_type`、`/rosapi/get_time`、`/save_map` 等），因此前端 `src/api/ros.ts` 用 `roslib` 原协议通信，切 VM 时无需改业务代码；连接恢复时 `resubscribeAll()` 自动恢复全部订阅描述符。
2. **安全控制唯一闸门**：`src/pinia/control.ts` 是所有手动速度指令的唯一出口（主体 `RightPanel` 的 `/cmd_vel` 也改走此闸门），限速 ≤5km/h、转向 ±35°、权限 `control:manual`、急停锁拦截。急停立即本地锁定 + 并行独立 REST `/api/control/estop`（`retryable:false`）与零速 `/cmd_vel` + `/safety_status`；**解锁必须二次确认并等后端 `/api/control/estop/release` 成功回执**才清除 `safetyStopped`，后端在急停锁期间对 `/api/control/command` 返回 HTTP 423。
3. **重试与幂等**：`src/api/request.ts` 对 `/api/control/`、`/api/tasks/` 失败后最多重试 3 次（共 4 次尝试）、间隔 500ms；仅网络错误/超时/408/≥500/业务 `code:503` 重试；401/403/423、业务 500 与 `/estop` 永不重试；耗尽弹 `ElMessageBox.alert('指令发送失败（已重试 3 次），请检查设备连接状态', ...)` 并派发 `ugv-command-retry-exhausted`。后端 `commandId` 幂等去重返回 `duplicate:true`。
4. **异常兜底**：`src/utils/sensorGuard.ts` 按 `not-finite → out-of-range → spike → ok` 顺序判定（JSON 中 NaN 以 `null` 等价传输）；异常帧保留 `lastValid` 上帧有效值用于显示并触发 `sensor_anomaly` 告警，界面显示 `temp-anomaly-tag`。
5. **视频链路**：4 路离线 HLS（`mock-server/media/hls/front|rear|left|right/index.m3u8`，720p/360p）用 `hls.js` 播放；RTMP 输入走 `POST /api/video/rtmp-relay` 由 `mock-server/video.js` 调 ffmpeg 转 1s 切片 HLS，关闭或切换时 `DELETE /api/video/rtmp-relay/:id` 清理进程；`POST /api/video/rtmp-demo` 可启动纯 ffmpeg `-listen 1` 本地 RTMP 源 `rtmp://127.0.0.1:19352/live/cam`（无需 `node-media-server`）。
6. **地图与轨迹**：`src/utils/mapProviders/{amapProvider,leafletProvider}.ts` 统一接口；离线底图与 Mock 预填 40m×30m 园区环路坐标对齐（原点 `31.2304, 121.4737`，Leaflet 默认 zoom 18，零外部瓦片请求）；高德在线底图已实测通过，但前端直接把经纬度传给高德（未做 `convertFrom` WGS-84→GCJ-02 转换），高德展示层已通过 `src/utils/coordTransform.ts` 完成离线 WGS-84↔GCJ-02 转换（传入高德前转 GCJ-02、点击/拖拽回调反算 WGS-84），车标/轨迹贴合高德道路，Leaflet 与后端保持 WGS-84；轨迹分段着色（正常绿/告警红/手动蓝）支持日期时间筛选与 `maxPoints` 抽稀。
7. **权限与路由**：`router/index.ts` 登录后按角色 `addRoute('RootLayout', ...)` 动态注册监控/感知/控制/告警/历史/用户管理，守卫重解析 `{...to, replace:true}`；`v-hasPermi`/`v-hasRoles` 直接移除无权限 DOM，后端同步做 401/403 校验。
8. **组件按需引入**：未启用 `unplugin-auto-import`，也未 `app.use(ElementPlus)`；所有 Vue API 与 `ElMessage/ElMessageBox/ElNotification` 必须显式 import，组件由 `unplugin-vue-components`（ElementPlusResolver + VantResolver）按需解析。
9. **零 Mock VM 架构与运行边界（N01）**：前端零 Mock 模式下不引用 `@/mock`（生产包已剔除 `mock/data.ts`），初始离线状态 `connected:false, battery:0`，未连接显示 `--`。VM 真实后端 `server/`（`createRealServer` 支持注入 `rosClient`/`dbPath` 供单测）通过 `rosBridgeClient.js` 连本机官方 rosbridge（`ws://127.0.0.1:9090`），聚合 `/odom`、`/amcl_pose`、`/scan`、`/battery_state`、`/env/*` 等真实话题；电池 `percentage`（0–1）乘 100、速度优先取 `/vehicle/telemetry` 或 `/odom`；轨迹仅在有 3s 内新鲜定位且桥在线时落库（绝不写 `(0,0)` 假坐标）。任务进度 `progress`（0–100，snake_case）由 `mission_runner` 发布在 `/task_chain/status`，暂停/终止保持 `paused/stopped` 终态不跳 `idle`（规避 `taskChain.ts` 的 `idle` 分支边界）。后端时间戳统一用 Unix 墙钟 `Date.now()`；ROS 内部用 `use_sim_time:=true` 与 `/clock` 对齐，前端订阅默认墙钟不做 sim_time 过期丢弃。速度唯一物理出口 `cmd_mux` → `/ugv/gz_cmd_vel` → 桥 `/ugv/cmd_vel` → DiffDrive，急停锁存优先级最高。相机 MJPEG `topic` 参数须保留原始 `/`（不能经 `URL.searchParams` 编码为 `%2F`，否则 `web_video_server` 匹配不到话题）。

## 6. 验证命令与实测结果

```bash
npm run lint                                                      # 0 error / 0 warning
npx vitest run                                                    # 32 文件 / 141 例通过
npm run build                                                     # vue-tsc 0 error + vite build（按 .env.local 打 external 正式包）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs prod        # 离线备用 Mock E2E 36/36（7 个 spec，报告写 e2e-results.json）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs dev         # 离线开发态 E2E 1/1（报告写 e2e-dev-results.json）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs spec <file> # 单 spec 小批运行（离线 dist，报告写 e2e-spec-results.json）
node scripts/mock-selftest.mjs                                    # 本地离线 Mock 12 组自测（仅离线备用模式用）
# 零 Mock 正式联调与缺陷修复验收（要求 VM 已 sim_bringup.sh start 且 Windows 本机 3001/9090 无监听）：
node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect # 20/20 检查（含 9090 回环与断连重连）
node scripts/verify-bugfixes-vm.mjs 192.168.88.128                   # 接口/物理安全与持久化专项 6/6
node scripts/verify-browser-bugfixes-vm.mjs 192.168.88.128           # 16 缺陷原步骤双入口 32/32（自动启停 5173 external Vite）
```

> 下方「生产 E2E 汇总」与第 6 节末尾各段旧统计（`28/28`、`12/12` 等）为 2026-12-28 历史轮次记录；2026-12-29 缺陷修复后的最新数字以第 13.3 节为准（离线 E2E **36/36**、Vitest **32 文件 141 例**、零 Mock **20/20**、缺陷双入口复测 **32/32**）。

历史轮次生产 E2E 汇总（当时 `test-results/e2e-results.json`）：`expected:28, unexpected:0, skipped:0, flaky:0`，覆盖 `alarms-fault.spec.ts`(6)、`auth-rbac.spec.ts`(4)、`control-task.spec.ts`(6)、`history-export-video.spec.ts`(4)、`monitor-perception.spec.ts`(6)、`responsive.spec.ts`(2)。该轮关键实测数字：`/odom` 推送平均间隔 92.9ms；轨迹筛选 1032→30 点；传感器 Excel 解析 1,009 行、CSV 66,686 字节含 BOM；异常帧期间温度不跳变到 78.5℃；`cmd_fail` 场景恰好 4 次请求；真实 RTMP 转 HLS 浏览器 `currentTime>0`；1920/768/375 三档无横向溢出且移动端摇杆宽 ≥200px。开发态 E2E 1/1 通过（`test-results/e2e-dev-results.json`）。

高德在线底图 `R22` 实测（2026-12-28，`test-results/r22-amap-report.json`，`pass:true`）：
- 生产态（3001 托管正式 `npm run build` 产出的 `dist/`）与开发态（5173 Vite 代理到 3001）在真实 Chrome（`channel:'chrome'`）下全部通过：`data-map-provider="amap"`、角标「高德地图」（`title` 为「高德 JS API 底图」）、`.amap-layer` 存在、`window.AMap` 已加载。
- 网络证据：两种模式各 21 个高德域名 HTTP 200 响应（`webapi.amap.com` 脚本、`jsapi.amap.com` 初始化、`jsapi-data1~5.amap.com/tile/...pbf` 矢量瓦片、`custyle.amap.com` 样式等），无失败的高德请求，无任何 `INVALID_USER_KEY`/`INVALID_USER_SCODE`/`INVALID_USER_DOMAIN`/`USERKEY_PLAT_NOMATCH`/配额超限报错，`pageerror` 均为 0；生产态 `console.error` 为 0；开发态仅 1 条浏览器默认请求 `/favicon.ico` 的 404（`@http://127.0.0.1:5173/favicon.ico`，与高德无关）。
- 截图证据：`test-results/screenshots/r22-amap-online.png`（开发态）、`test-results/screenshots/r22-amap-online-prod.png`（生产态），均已人工目检确认高德真实道路与地标（人民广场、人民公园、上海大剧院等）及轨迹/车标叠加渲染正常。

证据产物：`test-results/e2e-results.json`（最新一轮离线备用 Mock 28/28：`expected:28, unexpected:0`）、`test-results/e2e-dev-results.json`、`test-results/r22-amap-report.json`、`test-results/zero-mock-vm-report.json`（N01 零 Mock 12/12 `pass:true`）、`test-results/screenshots/`（`zero-mock-00`～`zero-mock-07`、`r22-amap-online*` 等）、`test-results/downloads/`（CSV/XLSX/ZIP）、`test-results/smoke/`。注：第 6 节上方「生产 E2E 汇总」正文中的推送间隔等具体数字为较早轮次记录，最新一轮离线复测 28 项仍全部通过（如 `/odom` 平均间隔 104.3ms）。

## 7. 外部条件补齐记录（`R22` 与 `N01` 均已实测通过，当前无剩余 `◐` 项）

> `R22`（高德在线底图瓦片渲染）与 `N01`（模拟数据或仿真平台接口开发 / Linux VM 真实 ROS2 在线联调）均已实测通过并改为 `✅`。当前需求清单无剩余 `◐` / `❌` 项。

`N01` 零 Mock 实机联调实测（2026-12-28，`test-results/zero-mock-vm-report.json`，`pass: true`，12/12 通过，耗时约 94s）：
- **环境**：VMware 虚拟机 `192.168.88.128`（用户 `ugv`，Ubuntu 22.04.5，4 核 7.7G 内存），ROS2 Humble（`ros_base`）、Gazebo Fortress **6.18.0**（`ign gazebo`，无 `gz` 命令）、桥接包 **`ros_gz_bridge`**（`ros_ign_bridge` 不存在；`ros_ign_gazebo` 为兼容包，`ros_gz_bridge` 为真实桥包）、`slam_toolbox` 2.6.10、`rosbridge` 2.0.8（`rosbridge_websocket_launch.xml`）、`web_video_server` 3.1.0，Node **v22.22.2**（`/opt/node-v22/bin/node`，SHA256 校验通过，`node:sqlite` 可用）。
- **VM 上部署目录**：`~/ugv_sim_pkg/`（`sim_bringup.sh`、SDF、`slam_params.yaml`、`nodes/*.py`）、`~/ugv_server/`（真实后端 `server/` + 离线预装的 `node_modules` + `public/` external `dist/` + `data/ugv.sqlite`）、运行状态/日志在 `~/ugv_sim/{pids,logs,state}`，桥接运行时配置 `~/ugv_sim/bridge_runtime.yaml`。仓库源目录对应为 `vm-gazebo/` 与 `server/`。
- **关键实测数字**：
  - 本机 3001/9090 无监听；`server/info` 返回 `zeroMockBackend:true`；首次建库仅 3 账号/6 规则/3 模板，`alarms=0`。
  - 监控页真实数据：GPS 来自 Gazebo `navsat`（`31.2304xx, 121.4736xx`，海拔约 12.8m）、电量约 83–85%（电压约 24.5V，来自库仑积分模型）、模式 `仿真`、激光约 9.9Hz、CPU/内存读 `/proc`（约 40%/30%）；`/map` 持续发布真实 `OccupancyGrid`（0.05m），`map->base_link` TF 正常。
  - 手动物理位移：实测里程计位移 `1.07m`（首轮）/ `0.183m`（末轮近墙工况），均超过 `>0.12m` 判定线。
  - 急停：锁定期 `/api/control/command` 返回 HTTP 423，`estopActive:true`，解锁后 `estopActive:false`。
  - 任务链：进度 `0 → 19.6%`（末轮 `0 → 9.9%`），暂停两次采样差 `0`，终止显示 `已终止`。
  - 真实工况告警：5/5 全部触发新告警——超速 `12.83 km/h`（阈值 12）、近障 `0.769m`（阈值 0.8）、低电 `19.4%`（阈值 20）、温度 `58.03℃`（阈值 50）、定位丢失 `localizationLost=true`；后端只发 `/test_condition` 控制指令，告警全部由 `alarmEngine` 按真实遥测写入 SQLite 并经 `/api/ws` 实时推送。
  - 历史：轨迹点 949+ 条，`minTs >= dbCreatedAt`，无预填；前视 MJPEG `640×360 complete=true`、两帧截图不同、其余 3 路提示「物理相机未接入」；跟随弹窗 `img.stream-img` 正常出图；`pageErrors=0`、`consoleErrors` 采样 0。
  - **如实注明的偏差**：前视相机 SDF `update_rate` 为 10（用于避免调度跳拍），但无 3D 硬件加速（`llvmpipe` 软渲染 640×360）下实测 ROS 相机帧率平均约 **3.0 Hz**（最大间隔约 0.5–0.8s），未达目标 10Hz，已在计划允许的「低于 10Hz 调整并如实记录」范围内向用户说明。另外 VM 系统时钟比 Windows 慢约 **9.7s**（`timedatectl` 显示 NTP active）——**注：此方向记录有误，2026-12-29 复核更正为 Windows 未同步比 UTC 快约 8.8s，详见 §13.4**；跨机毫秒时间戳比较不可靠，验收脚本已改为「点击前后 `alarmId` 差集」判定新增告警。

**运维凭据与 VM 状态（2026-12-29 收尾后最新状态，覆盖历史「暂时保留」记录）**：
- 当前 VM 与全部仿真/后端 **10/10 进程保持全部运行**，可直接访问 `http://192.168.88.128:3001`（急停 `estopActive=false`、SLAM `mapping=true, paused:false`、电量已补至约 89.7%）。
- 临时免密 sudo 文件 `/etc/sudoers.d/99-ugv-setup` **已收回删除**（`sudo -k` 后 `sudo -n true` 实测失败）。后续需要 root 时在 VM 终端或密码 SSH 会话中使用密码 `sudo`（`ugv` 密码 `ugv123456`，`sshd` 已核实 `passwordauthentication yes`）。
- 临时 SSH 公钥 `ugv-n01-temp-key` **已从 VM `~/.ssh/authorized_keys` 移除**（原文件备份在 VM `~/.ssh/authorized_keys.bak_pre_revoke_20261229`），临时私钥 SSH 登录实测返回 **255 `Permission denied (publickey,password)`**；纯密码登录（`PubkeyAuthentication=no`）实测成功。本机私钥 `test-results/ssh/id_ed25519` 按用户决定**保留在磁盘作失效备份**（`.gitignore` 忽略，已不能再登录）。
- 后续 SSH 运维示例（密码登录，不再带 `-i`）：`ssh ugv@192.168.88.128`（密码 `ugv123456`）；脚本化可用本机 OpenSSH `SSH_ASKPASS` + `SSH_ASKPASS_REQUIRE=force`（用后删除明文 askpass 文件）或支持密码认证的 SSH 客户端。完整实测证据见 `docs/测试问题报告.md` §8.4.2 与 `test-results/bugfix-verification/credential-revocation.json`。

## 8. 环境与踩坑记录（Windows 本机）

- 本机 Node `v22.22.2`、npm `10.9.7`、ffmpeg 在 `D:\ffmpeg_\bin\ffmpeg.exe`、系统 Chrome 159；无 ROS2，C 盘空间紧张，项目 `.npmrc` 指向 `registry=https://registry.npmmirror.com` 与 `D:/caches/ugv-npm-cache`。
- **不要并发运行两个 npm 命令**（沙箱代理 `HTTP_PROXY=http://127.0.0.1:54524` 下元数据拉取慢，串行可稳定成功）。Node `fetch` 直连外网（如高德 `webapi.amap.com`）不受该代理变量影响，直连可通。
- **Vite 环境变量优先级踩坑（已根治）**：Vite 中 `.env.production` / `.env.development` 优先级**高于** `.env.local`，而 `process.env` 中同名 `VITE_*` 又高于所有 env 文件。原先 `.env.development` 和 `.env.production` 写了 `VITE_AMAP_KEY=`、`VITE_ROSBRIDGE_URL=` 等空占位，导致 `.env.local` 里填的高德 Key 和 VM 地址全被覆盖成空字符串。现已把这两个模式文件改为纯注释（代码本身对未定义变量有正确默认回退），并加 `tests/unit/envFiles.test.ts`（3 例纯只读断言，不写 `.env.local` 文件；沙箱保护 `.env.local` 文件名，写入会被 EPERM 拦截，改 `.env.local` 只能用专用 Edit 工具）防回归。切勿再往里加 `VITE_*` 空值。
- **`scripts/run-e2e.mjs` 隔离机制（2026-12-28 更新）**：为兼容 `.env.local` 配了高德 Key 或 external 模式，`run-e2e.mjs` 注入离线环境变量 `offlineMapEnv`（`VITE_MAP_PROVIDER:'leaflet'`、高德 Key 清空、`VITE_DATA_MODE:'mock'`、`VITE_ROSBRIDGE_URL:''`、`VITE_API_BASE_URL:''`）：对 `dev` 注入 Vite 子进程；对 `prod`/`spec` 先离线重建 `dist/` 再跑测试（不修改 `.env.local`）。副作用：跑完 `prod`/`spec` 后本机 `dist/` 是离线 Mock 版，若要正式 external 部署须重跑 `npm run build`。

**VM / Gazebo Fortress 联调踩坑（务必记住，避免重蹈覆辙）**：
- **孤儿 Gazebo 抢占 `/clock`**：`xvfb-run` 包装器先退出或被按单 PID 杀时，子进程 `ign gazebo`（进程名 `ruby`）会变成孤儿存活并继续广告 Gazebo Transport 的 `/clock` 等话题却不发数据；后续新 Gazebo 启动后，桥接订阅到旧进程的 `/clock` 会让 ROS `/clock` 冻结，进而导致所有 `use_sim_time:=true` 的 Python 节点 `create_timer` **全部停摆但订阅回调仍正常**（极难排查的表象）。`sim_bringup.sh stop` 已加按项目绝对路径 `pkill` 兜底；重跑前先确认无残留 `ign gazebo`。
- **远程脚本 `pkill -f` 自杀陷阱**：在 SSH 内联命令字符串里写 `pkill -f "ign gazebo"` 且同一字符串后文包含明文 `ign gazebo` 时，`pkill` 会匹配当前远程 shell 自己的完整命令行把它杀掉（SSH 退出码 255）。统一用 `ssh ... 'bash -s' <<'EOF'` 从标准输入传脚本（远程命令行只有 `bash -s`）。同理 `ros2 launch` 的孙进程默认新会话，不受父进程组 kill 影响，`cmd_stop` 已针对 `rosbridge_websocket` 等孙进程补路径清理。
- **Fortress 6.18 激光类型**：`<sensor type="lidar">` 被 `SdfEntityCreator` 直接跳过（日志 `Sensor type LIDAR not supported yet`），必须写 `<sensor type="gpu_lidar">` 且**内层参数标签仍是 `<lidar>`**（若内层误写成 `<gpu_lidar>`，C++ 读不到 `<range>`，近裁剪面得 0，两个渲染引擎都会在 `setNearClipDistance` 崩溃）。`ign sdf -k file.sdf` 可做离线 schema 校验，但不会检查运行时渲染异常。
- **SDF 标签细节**：`<atmosphere type="adiabatic">`（`type` 是属性且枚举为 `adiabatic/isothermal`，不是子标签也不是 `earth`）；所有 `<pose>` 必须 6 个数；`<sensor>` 没有 `<frame_id>` 子元素（写了也被忽略），传感器 `frame_id` 默认是作用域全名如 `ugv_car/lidar_link/lidar`，需 `tf_pose_bridge_node.py` 用 `StaticTransformBroadcaster` 发布 `base_link` 到这些作用域名的真实外参静态 TF，`slam_toolbox` 才不会丢扫描帧。
- **差速物理与自遮挡**：挂点连杆（`lidar_link`、`camera_link` 等）不要加装饰性 `<visual>`，否则 GPU 激光按视觉网格测距会打到小车自己（曾测到自家相机盒 0.174m 假近障）；整车质心必须落在「驱动轮+后球轮」支撑三角形内，本模型在 `base_link` `<inertial>` 加 `<pose>-0.06 0 0 0 0 0</pose>`（电池后置 6cm）防静力学前栽；这版 DiffDrive 参数键名是 `<odom_publish_frequency>` 和 `<max_linear_acceleration>/<min_linear_acceleration>/<max_linear_velocity>`，不是 `<odom_publisher_frequency>`/`<max_wheel_acceleration>`。
- **SLAM 生命周期**：Humble `slam_toolbox` 2.6.10 的 `async_slam_toolbox_node` 启动即自行激活（不对外提供 `/slam_toolbox/get_state` 服务），直接用 `slam_params_file` 指定 `base_frame: base_link` 启动即可，不要外加反复起 `ros2 lifecycle` CLI 的激活循环。`source /opt/ros/humble/setup.bash` 在 `set -u` 下会因 `AMENT_TRACE_SETUP_FILES` 未定义报错，脚本里统一 `set +u` 包住。
- **rosbridge / MJPEG / 跨机时钟**：官方 rosbridge launch 参数 `call_services_in_new_thread:=true default_call_service_timeout:=5.0` 避免阻塞；MJPEG URL 不要把 `topic=/camera/image_raw` 编码成 `%2F`；跨机时钟经复核为 Windows 宿主机未同步比 UTC 快约 8.8s（早期误记「VM 慢 9.7s」，见 §13.4），验收判定用告警 ID 差集。后端 SQLite 时间戳统一墙钟（与 sim_time 无关）。
- **E2E JSON 报告分离（2026-12-28 新增）**：原 `dev` 模式会把 28 例的 `test-results/e2e-results.json` 覆盖成 1 例。现 `playwright.config.ts` 支持 `E2E_REPORT_FILE` 环境变量，`run-e2e.mjs` 按模式分别写入 `e2e-results.json`(prod)、`e2e-dev-results.json`(dev)、`e2e-spec-results.json`(spec)。
- Git Bash 的 heredoc 会把 `\n` 等反斜杠序列转成 `/n`，写含正则/换行的脚本时优先用原生文件编辑工具或 `String.fromCharCode(10)`，避免用 Python/Node 拼带 `\n`、`\s` 的代码字符串。
- Playwright 使用 `channel:'chrome'` 复用系统 Chrome，不下载 Chromium；E2E 命令前加 `NO_PROXY=127.0.0.1,localhost` 避免代理拦截 localhost。
- `scripts/run-e2e.mjs` 的正确 Mock 启动方式是 `const mock = await createMockServer({dataDir}); await mock.start()`（工厂本身不自动 start）；它在父进程内运行 Mock 并使用独立临时 `dataDir`，不污染 `mock-server/data/`。
- `createMockServer` 创建的应用使用统一 `/api` 前缀，未命中 `/api/*` 返回 JSON 404；`app.use(express.static('dist'))` 与 SPA fallback 排除 `/api` 与 `/hls`。
- 任务书要求的 `Pinia` 目录为 `src/pinia/`（不是 `src/stores/`）；`vue-router` 严格 4.x（动态 `addRoute`）；ECharts 5.x；SCSS 通过 `vite.config.ts` 的 `additionalData` 自动注入 `@use "@/styles/variables" as *;`。
- E2E 测试脚本中遇到的 DOM 认知差异已修正并固化为 `tests/e2e/helpers.ts`：`expectLayoutOnline` 使用 `.layout-header, .mobile-status-bar` 联合选择器；Element Plus 2.9 的 `el-select` 选中文字在 span 中而非 input value；滑块键盘焦点在 `[role="slider"]`；模板弹窗第一个 input 是“模板号”，第二个才是必填“模板名称”。
- **高德 AMap 2.0 渲染方式**：在线地图用 `WebGLRender` 渲染矢量 PBF 瓦片，画布不在 `.amap-layer` 子节点内（`.amap-layer img/canvas` 计数为 0 不代表没渲染）。验证在线瓦片应检查 `jsapi-data*.amap.com/tile/` 请求 200 并配合截图目检。高德控制台鉴权失败或 8 秒超时会被 `src/utils/mapProviders/index.ts` 捕获并回退 Leaflet，鼠标悬停 `.map-provider-badge` 可看到 `fallbackReason` 具体原因。

## 9. 第三方合规

主体 `xingyiaaaa/SparkCarWeb`（Apache-2.0，`09c71be5842ed98e12df0a1268dc201fe19cf791`）；8 个供体及固定 commit、许可证、原路径与本地适配清单见 `THIRD_PARTY_NOTICES.md` 与 `D:\oss-ref-cache\commits.json`；9 份上游 LICENSE 原文在 `licenses/`。`opentcs-plus-web` 根 LICENSE 为 GPL-3.0 而包内 `package.json` 写 MIT，按根 LICENSE 保守 GPL-3.0 并整体 GPL-3.0-only 分发。无 LICENSE 项目零复制；`node-media-server` 安装失败后放弃，改用纯 ffmpeg。

## 10. 接手后的可执行动作

1. 零 Mock 正式演示（默认）：确认 VM 运行中（密码 SSH 登录后执行 `~/ugv_sim_pkg/sim_bringup.sh status`，未运行则 `start`；临时公钥与免密 sudo 已收回，见 §7 与 §13.4），浏览器直接打开 `http://192.168.88.128:3001`（`admin/admin123`）。本机 `.env.local` 已是 `external`，`.env.local` 若被改动后需重新 `npm run build` 并将 `dist/` 同步到 VM `~/ugv_server/public/` 才会作用于 VM 托管页。
2. 高德在线地图（`R22`）与 Linux VM 联调（`N01`）：均已实测通过 ✅，无需再补。若要演示无网络离线底图，可在切回离线 Mock 模式时把 `VITE_MAP_PROVIDER` 设为 `leaflet` 或留空 `VITE_AMAP_KEY`。
3. 本地离线 Mock 备用演示：把 `.env.local` 改为 `VITE_DATA_MODE=mock`、`VITE_ROSBRIDGE_URL=` 后执行 `npm run build && npm start`（或 `npm run dev`），访问 `http://localhost:3001`；用完后改回 `external` 并重新 `npm run build` 即恢复零 Mock 包。若需在本机 Vite 开发态直连 VM（避免本机 Mock），设 `VITE_DATA_MODE=external`、`VITE_DEV_PROXY_TARGET=http://192.168.88.128:3001` 再 `npm run dev`。
4. 课程材料已全部完成并位于 `deliverables/`（报告 docx/pdf、原型图集与 `prototype/` 全套、接口文档、操作手册、17 页 PPT、276.51s 带中文语音旁白演示视频 MP4）；逐项对照、证据口径与用户仅剩的手动填写项见 `deliverables/README.md`。
5. 本仓库已推送至 GitHub 公开仓库 `https://github.com/gyhgyhgyhgyh92/ugv-monitor-control-frontend`（`main` 与本地 HEAD 一致）；`.gitignore` 已排除 `.env.local`、`.env.*.local`、`node_modules/`、`mock-server/data/`、`mock-server/media/hls/`（91MB 可再生 HLS 分片已移出跟踪、本地保留）、`test-results/` 与 `deliverables/*.mp4`（MP4 保留磁盘文件交付）。

## 11. 交付收尾与运动/规划根因治理记录（2026-12-28 晚）

- **根因修复（均已部署 VM 并实测）**：
  - `vm-gazebo/worlds/ugv_world.sdf` 驱动轮 `<axis><xyz>0 0 -1</xyz>` 修复左右轮局部 Z 反相导致的「正速度后退、正角速度顺时针打转」。
  - `server/geoPose.js` 与 `vm-gazebo/nodes/geo_pose.py` 实现 GNSS `gps_joint` 杆臂补偿 + IMU 航向融合（`stateStore.currentPose()` 与 `mission_runner_node.py` 共用，消除球轮打滑轮式里程计累计漂移，终点对 Gazebo 真值误差 1.3–2.1 cm）。
  - `mission_runner_node.py` 加 1.0s 绕行方向承诺锁（迟滞 1.15/1.45m）、`avoid` 目标进入步骤锁定一次（`_avoid_target`）、`charge` 真实充电（`/vehicle/charge_cmd` → `physical_models` SoC 库仑积分上升，所有退出/急停路径关闭充电）。
  - `server/plannerCore.js` A* 改为当前 AMCL↔融合世界位姿刚体逆映射采样栅格 + 0.45m 障碍膨胀 + 锚点间视线拉绳，返回 `meterPoints` 并转回 `map` 系发布 `/plan`；前端 `src/utils/planSimplify.ts` 只合并相邻 0.3m 近点（不跨点切弯），`PlanningPanel` 新增 `apply-plan-to-chain` 一键生成导航任务。
  - 出厂 3 模板坐标几何加固（TPL1 `A(-5,-3)`/offset `1.5`/`B(-4,3)` 圆盘通视不变量已写入 `tests/unit/factoryTemplates.test.ts`）：3 模板逐个 `completed`、模板 1 连续 3 次换航向全 `completed`；零 Mock 19/19、离线 E2E 28/28 无回归；Vitest 23 文件 99 例通过。
- **课程交付物（`deliverables/`）**：课程设计报告 docx/pdf（正文汉字 12,401，20 页，4 人分工表 + 个人信息下划线留空）、原型图集 docx/pdf + `prototype/`（Figma 插件包 13 Frame/101 reactions、draw.io 13 页、交互 HTML 87 边、13 SVG）、接口文档 docx/pdf、操作手册 docx/pdf、17 页答辩 PPT（离线 schema PASS + 自动几何 0 溢出/0 重叠/0 越界 + 两轮视觉审图）、`无人车系统运行演示.mp4`（276.51s，1080p H.264/AAC，35 句 edge-tts 中文旁白 0 降级 + 59 条字幕像素级核验全中 + BGM 侧链闪避）。
- **演示视频录制踩坑（`scripts/demo-video/`）**：
  - Playwright `recordVideo` 强制要求 registry 下的 `ffmpeg-<rev>/ffmpeg-win64.exe`；`record.mjs` 自动将 `PLAYWRIGHT_BROWSERS_PATH` 指向 `test-results/tools/pw-browsers` 并复制本机 `D:/ffmpeg_/bin/ffmpeg.exe` 为该名称（须先设 env 再动态 `import('@playwright/test')`，因为 `registryDirectory` 在模块加载时求值）。
  - Playwright webm 每帧 PTS = 帧墙钟 `frameSwapWallTime` − 构造时刻 `_creationTimeMs`，而 `_creationTimeMs` 写入 `format_tags.creation_time`（用 `Date.parse` 还原毫秒零点做 `trim` 起点最准；容器 `format.duration` 受末帧 1s 补齐影响不能直接减墙钟跨度算偏移）。
  - `el-menu-item` 的 `index` 是 Vue prop 不落 DOM 属性，菜单定位用标题文本；`ElDatePicker` 不透传 `data-testid`（用类名 `.track-date-picker` 或 `placeholder`）；日志页用 `el-table-v2` 虚拟表（无 `.el-table__body tr`）；页面有 2 条同名 `data-testid="estop-banner"`（`getByTestId` 直接 `.waitFor` 会触发严格模式报错，需 `.first()`）；点击确认按钮后不要用 `:not([disabled])` 动态定位器查同一个按钮（会漂到下一个按钮），改查未确认按钮总数减 1。
  - 退出登录时若后台轮询撞上旧 Token 失效会弹模态框「登录状态已过期，请重新登录」挡住后续点击；`record.mjs` 已内置 700ms 模态守护自动点「取消」（严格跳过含「确认解锁」的急停二次确认框）。
  - ffmpeg 单命令塞 20 张以上 `-loop 1` PNG 进链式 `overlay` 会因帧队列堆积报 `Cannot allocate memory`；`build.mjs` 已改为先出无字幕母版再按每批 ≤4 张有限时长输入分批 overlay。字幕断句按 28 字分句 + ≤4 字短尾并入前句，避免「搜/索」跨屏断词。
- **未在真实客户端验证的项（已在 `deliverables/README.md` 如实披露）**：Figma 插件仅经 Node `vm` 模拟 API 测试（未在真实 Figma 桌面客户端运行，`.fig` 需用户在 Figma 跑插件另存）；PDF 为同源 Chromium 打印而非 Word 另存；PPT 用 Pillow 渲染 QA 而非 PowerPoint COM；视频经抽帧/像素/电平验证未人工完整听片。

## 12. 全面浏览器测试、缺陷台账与远程推送（2026-12-29）

### 12.1 测试结论与证据

- 使用 `@skill:playwright-browser-use`（可见 Chrome 守护进程）对 **正式零 Mock 环境**执行 T01–T10 全量浏览器测试：主入口 `http://localhost:5173`（`npm run dev` external，Vite 代理 VM）+ 对照入口 `http://192.168.88.128:3001`（VM 原生托管），覆盖 5 档视口（1920×1080、1440×900、1366×768、768×1024、375×667）与三角色。
- 共 **89 个检查点：73 PASS / 16 FAIL / 0 BLOCKED**（通过率 82.0%），确认 **16 个缺陷**（与 16 个 FAIL 一一对应）：致命 P0 **1**、严重 P1 **6**、一般 P2 **6**、轻微 P3 **3**。
- 完整问题报告：`docs/测试问题报告.md`（每条含涉及模块与路由、严重程度、问题描述、前置条件、复现步骤、预期/实际结果、复现验证记录、证据路径、根因线索与建议）；结构化原始数据 `test-results/browser-test/results.json`、`bugs.json`，截图 `screenshots/`、下载样本 `downloads/`、日志 `logs/`，报告生成脚本 `test-results/browser-test/build-md.mjs`。
- 按用户选择仅测正式零 Mock 环境，本地 Mock 专属分支（四路 HLS、RTMP 转流、`scene-*` 注入、Mock 双 HLS 历史回放）未覆盖。

### 12.2 16 项缺陷台账（优先修复顺序）

| 编号 | 严重度 | 模块 | 标题 | 检查点 |
|---|---|---|---|---|
| BUG-005 | 致命 P0 | 权限安全 / SLAM 导航 | viewer 经 rosbridge 直发 `/waypoints_json`、`/inspection_cmd` 绕过 RBAC 驱动物理车（admin 阳性对照 0.618m、viewer 0.562m） | T03-07 |
| BUG-001 | 严重 P1 | 登录认证 | 取消「记住登录状态」后登录即删 `Admin-Token`，Axios 缺 `Authorization` 返回 401 并弹过期框 | T01-08 |
| BUG-004 | 严重 P1 | 权限安全 / 地图写盘 | viewer 点击「保存修补地图」真实写 PGM/YAML 到 VM 磁盘（`/api/map/save_edited` 仅 `authRequired`） | T03-05 |
| BUG-007 | 严重 P1 | SLAM 地图保存 | 「保存地图」仅写浏览器内存数组并弹成功，0 写盘、刷新即丢 | T03-09 |
| BUG-010 | 严重 P1 | 急停状态同步 | 刷新页面后前端 `safetyStopped` 复位为 false，后端仍 `estopActive=true` 且 423 拒绝 | T05-06 |
| BUG-013 | 严重 P1 | 操作与任务日志 | `src/pinia/log.ts:71-72` 用 `mapped` 自身 ID 集合过滤 `mapped`，后端 500 条日志全丢、导出仅空表头 | T07-09 |
| BUG-014 | 严重 P1 | 开发代理 | `vite.config.ts:23-26` 未代理 `/history-photos`，开发入口历史抓拍返回 SPA HTML（`naturalWidth=0`；VM 原生 3001 正常） | T08-03 |
| BUG-002 | 一般 P2 | SLAM 权限入口 | viewer 在 SLAM 工作台仍可见并可点开始任务、保存修补地图、画笔、跟随、断开连接 | T02-05 |
| BUG-006 | 一般 P2 | SLAM 建图 | 开始/停止建图仅切本地布尔值，停止后 `/map` 仍持续更新 | T03-08 |
| BUG-009 | 一般 P2 | 连接配置弹窗 | 预填 IP 显示 `localhost`，用户改 IP/端口后被 `VITE_ROSBRIDGE_URL` 覆盖忽略 | T03-14B |
| BUG-012 | 一般 P2 | 告警规则抽屉 | 首次点击「取消」不关闭（等 4.5s 仍开），第二次才关闭 | T07-08 |
| BUG-015 | 一般 P2 | 移动端导航 | 375px 布局缺退出登录/用户管理入口，admin/operator 无历史回放入口 | T10-03 |
| BUG-016 | 一般 P2 | 移动端布局 | 告警表格固定右列溢出到底部急停栏与 Tabbar 并拦截点击 | T10-04 |
| BUG-003 | 轻微 P3 | 用户管理 | 角色修改失败时拦截器与视图层各弹一条相同 Toast | T02-10 |
| BUG-008 | 轻微 P3 | BottomBar | 状态栏 WebSocket 地址硬编码为字面量 `'ws://ok'` | T03-17 |
| BUG-011 | 轻微 P3 | 告警通知 | 新告警 `ElNotification` 短暂遮挡横幅声音开关/查看告警按钮 | T07-10 |

**接手优先建议**：先集中修 P0/P1 安全与数据链路（BUG-005 把一切运动控制收口至后端 RBAC、禁止浏览器直连生产 rosbridge 发布控制话题；BUG-004 给 `/api/map/save_edited` 加角色校验；BUG-001 改用 sessionStorage/内存令牌；BUG-010 初始化时从 `/api/control/state` 恢复 `estopActive`；BUG-013 修正 `log.ts` 取反过滤；BUG-014 补 `/history-photos` 代理；BUG-007 接官方保存服务）。

### 12.3 测试期操作、环境复原与踩坑

- **复原断言全部 PASS**（`test-results/browser-test/logs/restoration-check.json`）：VM 10/10 进程运行、`zeroMockBackend=true`、`bridgeConnected=true`、`estopActive=false`、任务 `completed`、出厂 3 模板 / 6 规则 / 3 用户与基线一致；本机 3001/9090 无 Mock 监听；BUG-004 生成的测试地图快照已精确删除，本轮无新增 `map_edited_*`。
- **VM 开机恢复**：会话网络中断期间 VM 收到正常关机（`vmware.log` `cleanShutdown=TRUE`），用官方 `vmrun start "D:/Ubuntu/Ubuntu_18.04.vmx" nogui` 开机（未改 `.vmx`），再 `~/ugv_sim_pkg/sim_bringup.sh start` 拉起 10 进程；持久化电量只剩 10.7%，用真实 `/vehicle/charge_cmd` 补至约 86% 后测试。
- **rosbridge 断连测试要点**：`~/ugv_sim/pids/rosbridge.pid` 存的是 `ros2 launch` 父进程 PID，直接杀父进程会留下孤儿 `rosbridge_websocket` 继续占 9090；必须先 `pgrep -P $LP -f rosbridge_websocket` 杀子进程，再杀旧父进程并 `sim_bringup.sh start` 恢复（T09-04 实测前端离线/重连横幅/离线告警与免刷新自愈全通过）。
- **`pw-browser` 环境与窗口遮挡**：`USERPROFILE` 覆盖会导致 Chrome channel 解析挂起，守护进程只重定向 `TEMP/TMP` 到工作区；可见 Chrome 失焦被遮挡时 Element Plus 折叠/popper/模态框动画滞留、首击被吞，`page.bringToFront()` 后全部恢复，属测试环境效应而非产品缺陷（详见报告第 5 节）。

### 12.4 远程推送与忽略管理

- 已创建并推送 GitHub 公开仓库 `https://github.com/gyhgyhgyhgyh92/ugv-monitor-control-frontend`，`main` 与本地 HEAD `42e825a` 一致（含 `docs/测试问题报告.md` 与忽略整理提交），远程 338 个文件与本地逐条一致，敏感/忽略文件泄漏 0。
- `.gitignore` 新增：`mock-server/media/hls/`（91MB 可再生 HLS 分片，252 个已跟踪文件经 `git rm --cached` 移出索引、本地保留，`scripts/generate-hls.mjs` 按需再生）、`.env.*.local`、`.DS_Store`、`Thumbs.db`。
- **GitHub 推送通道踩坑**：系统 hosts 把 `github.com`/`api.github.com` 指向 `127.0.0.1`，由 `Steam++.Accelerator` 在 443 端口代理，连接不稳定（超时/502）。工作区临时脚本 `test-results/browser-test/direct-proxy.mjs` 用公共 DNS（223.5.5.5 / 119.29.29.29）解析真实 IP 并提供 HTTP CONNECT 隧道，执行 `git -c http.proxy=http://127.0.0.1:18443 push` 即可稳定推送；未修改系统 hosts，代理用后已停止。

## 13. 全面缺陷修复与安全收口闭环（2026-12-29 晚，当前最新状态——接手优先读本节）

> 第 12.2 节中的 16 项缺陷台账为修复前快照；本节记录已全部修复并实测闭环的最新状态。本轮改动按用户要求**仅在本地做 git commit、不推送 GitHub**（本地 `origin/main` 跟踪引用仍停留在 `42e825a`，本轮修复前本地 HEAD 为 `770825b`，本轮本地提交记录以 `git log` 为准）。

### 13.1 网络与权限架构的重要变化（覆盖前文冲突描述）

1. **浏览器不再直连 `9090` rosbridge**：VM 官方 `rosbridge_websocket_launch.xml` 在 `vm-gazebo/sim_bringup.sh` 中已改为 **`address:=127.0.0.1`（仅 VM 本机回环，外网 TCP 9090 连接拒绝）**。浏览器 `rosApi`（`src/api/ros.ts`）与 `sensor` store 的 altara 适配器统一连接**同源 `/api/rosbridge`**（开发态 5173 由 Vite `/api` 代理 `ws:true` 转发到 VM 3001；生产同源即 VM 3001）。
2. **`/api/rosbridge` 鉴权网关（后端 3001）**：实现于 `server/rosGateway.js` 与纯函数 ACL `server/rosAcl.js`。握手 URL 需带 `?token=<Admin-Token>`（无 token 返回 HTTP 401 拒绝升级）；每个浏览器连接对应一条独立的上游 `ws://127.0.0.1:9090` 连接，**每条入站写帧实时重查会话与角色权限**（退出登录、角色变更、Token 过期立即生效；失效会话回错误帧并关闭码 `4401`）。
   - 允许：已登录 `subscribe`/`unsubscribe`（只读遥测）、`call_service` 仅限 `/rosapi/` 前缀（兼容 roslib 不带前导 `/` 的 `'rosapi/topics'`）；`control:manual` 话题（`/cmd_vel*`、`/twist_mux/input/teleop`、`/map_convert_cmd`、`/safety_status`、`/emergency_stop`）、`task:manage` 话题（`/inspection_cmd`、`/waypoint_user_path`）。
   - **急停锁服务端强制**：急停锁定期非零 `/cmd_vel` 拒绝（零速放行）、`/safety_status=false` 或 `/emergency_stop=false` 直发解锁拒绝（必须走 REST `/api/control/estop/release` 把 DB `estopActive` 置 0 后才允许）、巡检 `start`/`resume` 拒绝。
   - 拒绝时不踢断遥测订阅，回标准 `{op:'status', level:'error', msg:'403 ...', id}`（`call_service` 另回 `service_response result:false`），按每连接 5s 节流写 `ros_acl_reject` 审计日志。
   - `server/index.js` 只在**唯一一个** `httpServer.on('upgrade')` 监听器里分流 `/api/ws`、`/api/rosbridge` 与销毁其他连接；`stop()` 会 `await rosGateway.close()` 终止所有活动连接。
   - **`rosGateway` 生命周期铁律（血泪踩坑）**：对 `CONNECTING` 状态的 `ws` 客户端 socket 调 `close()`/`terminate()` 会异步 emit `'error'`（`WebSocket was closed before the connection was established`），**绝不能 `removeAllListeners('error')` 后再关闭**，否则未捕获 `'error'` 直接打挂 Node 进程！清理函数已保留常驻 `error` 监听并加 `done` 幂等守卫（单测含 800ms 慢上游 + 50 客户端秒断压力回归）。离线 Mock `mock-server` 的 `/api/rosbridge` 同样启用 `rosHub.authorize` 执行同一 ACL（独立 9090 端口仅供本机离线测试只读探针）。
3. **`VITE_ROSBRIDGE_URL` 新角色**：浏览器 `robot.ts`/`sensor.ts` 不再读它做直连；它仅保留给 `vite.config.ts` 的 `resolveDevProxyTarget` 在 `external` 模式下推导 `/api` 代理目标主机（`.env.local` 保持 `ws://192.168.88.128:9090` 不变，`envFiles.test.ts` 相关断言不动）。若只想改开发代理目标，用 `VITE_DEV_PROXY_TARGET=http://192.168.88.128:3001` 显式覆盖即可。
4. **REST 权限收紧**：`/api/map/save_edited` 等 5 个别名、`/api/follow/*`（start/roi/lock 急停期 423）、`/api/planning/route` 均改挂 `requirePerm('control:manual')`；`/api/maps/save`、`DELETE /api/maps/:name`、`POST /api/slam/mapping`、`POST /api/map/annotations` 同样 `control:manual`。跟随 ROI/锁定改为前端只调 REST、由后端 `rosClient.publish` 发 `/follow/roi`、`/follow/lock`，消除双通道。`server/index.js` 抽出了 `sessionByToken` 供 HTTP 与 WS 共用。

### 13.2 SLAM 建图与地图库、其他同源修复（接手 API 与状态口径）

- **建图暂停/继续**：后端 `server/slamControl.js` 用 `rosClient.callService` 读 `/slam_toolbox/get_parameters` 的 `paused_new_measurements`（官方 `pause_new_measurements` 是空请求翻转开关且 `resp.status` 恒为 `true`，**绝不能盲调或把 `resp.status` 当状态**），仅当前态与目标不同时调一次翻转并复读参数确认。新接口 `GET|POST /api/slam/mapping`（POST `action: start|resume|stop|pause`，前端配置 `retryable:false` 防非幂等重试把状态再翻回去）。按钮文案「继续建图 / 暂停建图」，暂停期间前端 `updateMapFromRos` 冻结画布；进入工作台 `refreshMappingState` 同步初始按钮态。**官方暂停时 `/map` 仍每 2s 重发同一快照（内容不变）**，已如实写入界面提示与文档。
- **磁盘地图库（不切换 SLAM）**：`server/mapLibrary.js` 提供名称校验（仅 ASCII 字母/数字开头 + `_`/`-`，最长 64 位——因官方 `map_saver` 路径正则 `^[A-Za-z0-9_./-]+$` 不接受中文，不含点号天然防 `..`）与 `readPgmToOccupancyGrid`（205 未知灰→`-1`，其余精确还原 `-1..100`，行序翻转）及成对列表。接口：`GET /api/maps`、`POST /api/maps/save`（调官方 `/slam_toolbox/save_map`，超时 25s——官方内部 `system(ros2 run map_saver_cli)` 会慢且 sleep 1s，必须验 `result===0` 和落盘非空，同名未 `overwrite:true` 返 409）、`GET /api/maps/:name`（预览快照数据）、`DELETE /api/maps/:name`（真实删 `.pgm/.yaml`）。Mock 同名路由落盘到测试临时 `dataDir`（保持 `apiDocCoverage` 两端路由一致且同步写入 `docs/API.md`）。前端 `map.ts` 的 `loadMap` 为历史快照预览（`viewingSnapshot` 置 true 防实时回灌，左下角横幅 + `returnToLiveMap` 返回实时），删除有二次确认。
- **修补地图未知区写盘损坏根因修复**：`MapBuffer.data` 类型与实现统一改为 `Int8Array`（存 `-1`/`0..100`），`normalizeGridCell` 把 base64 解码出的字节 `255` 也归一化为 `-1`；修复前 `Uint8Array` 把 `-1` 存成 `255` 导致保存 PGM 时未知灰区全部写成 `0` 黑障碍（已在 VM 旧文件像素分布实证）。`MapCanvas.isFreeSpace` 同步把 `<0` 未知区视为非可通行（保持原限制语义）。
- **登录与连接生命周期**：`auth.ts` `setToken(token, remember)` 勾选写 `localStorage`、未勾选写 `sessionStorage`，`getToken()` 本地优先会话兜底、`removeToken()` 双清；`user.ts` 在 `login` 成功后与 `logout`（先调后端 logout 再断连）中执行 `cleanupConnections()`（断开 `rosApi` + 动态导入 `sensorStore.stop()` + 清 `wsUrlOverride`，用 `getActivePinia()` 显式传 store 防跨 await 上下文丢失）——修复原先退出换账号复用旧 socket 的隐患。
- **急停刷新同步（fail-safe）**：`api/control.ts` 新增 `getControlState()`；`controlStore.syncEstopState()` 在 `bindRealtimeSync` 首调 + 监听 `onRealtimeMessage('hello')`（每次 `/api/ws` 连接/重连）+ `rosApi.onConnection` 时同步 `estopActive`，**接口异常时保留当前本地锁不修改**。网关 ACL 配合保证解锁必须先经后端 REST release。
- **其余前端修复速查**：`request.ts` 拦截器弹过提示打 `__notified=true`（8 处视图 catch 按 `!e?.__notified` 去重，重试耗尽 alert 与 `silentError` 契约不变）；`log.ts` 用 `[...mapped, ...非srv_本地条目]` 幂等替换；`alarm.ts` 降级 `ElNotification` 改 `bottom-right`；`BottomBar.vue` 显示 `sanitizeWsUrl(getWsUrl())`；连接弹窗（`Header.vue`）预填真实 `getWsUrl()` IP/端口并调 `connectWsUrl('ws://IP:port/api/rosbridge')`；`MainLayout` 移动端 `van-nav-bar` 右侧菜单弹窗遍历 `menuItems`（含退出登录）、`van-tabbar` `:fixed="false"` 且加「历史」Tab、`.mobile-action-bar` 改 `position:relative`、`.mobile-content` `isolation:isolate`、移动端 CSS 取消表格固定列 `position:static`；`AlarmLogView` 抽屉显式 `closeRulesDrawer`/`@click.stop`/`:before-close` + 打开前预取规则。
- **SLAM 其他假入口**：正式 `external` 下「初始定位」禁用并提示原因（Mock 可用且网关允许）；图层标注（禁行区/轨迹/POI）改「保存标注」走 `GET|POST /api/map/annotations` 落盘 `map_annotations.json` 并在进入工作台回读，不再发无人订阅的 `/map_editor/update`；右侧设置面板 IP/端口改本地 ref +「应用并重连」、自动重连接 `robotStore.autoReconnect`；左侧「地图设置」文案统一为「地图控制」。

### 13.3 验证命令与最新实测数字

```bash
npm run lint                                                       # 0 error / 0 warning
npx vitest run                                                     # 32 文件 / 141 例全部通过
npm run build                                                      # external 正式构建（0 error）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs prod         # 离线 Mock E2E 36/36（7 个 spec）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs dev          # dev E2E 1/1（含 /history-photos 代理断言）
node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect  # VM 零 Mock 20/20（内部辅助函数已改带 admin token 走 3001 网关）
node scripts/verify-bugfixes-vm.mjs 192.168.88.128                 # 接口/物理专项 6/6（viewer 旁路拦截+admin 阳性对照+地图库+SLAM 独立参数）
node scripts/verify-browser-bugfixes-vm.mjs 192.168.88.128         # 自动拉起 5173 external Vite（跑前需本机 5173 空闲），对 5173 与 VM 3001 各测 16 缺陷，共 32/32 PASS
```
- 验收脚本适配：`scripts/verify-zero-mock-vm.mjs`、`verify-templates-vm.mjs`、`scripts/demo-video/helpers.mjs` 的 ROS 连接已全部改走 `ws://<VM>:3001/api/rosbridge?token=...`（不再直连 9090）。`verify-zero-mock-vm` 前视 MJPEG 检查改为统计 4s 内 MJPEG 流到达的 JPEG SOI 帧数（实测 38 帧）+ 浏览器 640×360 解码，消除「静止车体对纯色墙面时两张截图字节相同」的假阴性。脚本内 Node `fetch` 直调已加 `Connection: close`（防止 `execFileSync` 同步 SSH 阻塞超 Express 5s keepAlive 后复用半关闭 socket 报 `fetch failed`）。

### 13.4 时钟口径更正与运维凭据状态

- **时钟方向更正与校准完成**：此前记录「VM 比 Windows 慢 9.7s」方向反了。经 `w32tm /stripchart` 和公网 HTTP `Date` 对比核实：VM 的 `systemd-timesyncd` 正常同步公网 NTP，原偏差来自 Windows 宿主机未同步（源 `Local CMOS Clock`）比 UTC 快约 8.8s。**Windows 时钟已于 2026-12-29 收尾由用户确认 UAC 提权后在管理员 PowerShell 完成校准**（脚本 `test-results/ugv-time-sync.ps1` 日志 `IS_ADMIN=True`，详见 `docs/测试问题报告.md` §8.4.1）：当前 `W32Time` 服务 `Running`/`Automatic`、时间源 `ntp.aliyun.com`、Stratum 3、`Leap=0`，与 `time.windows.com` 偏差在 **±5ms 内**，与 VM 毫秒级实测时差约 **0.18–0.21s**（含 SSH 采样开销，远小于 0.5s）。校准命令存档见 `README.md` 与测试报告 §8.4.1。
- **临时凭据已全部收回并实测（证据 `test-results/bugfix-verification/credential-revocation.json`）**：在全部 VM 部署/验收/截图取证与电池补电完成后，经密码 SSH 通道删除 `/etc/sudoers.d/99-ugv-setup` 并剔除 `authorized_keys` 中的 `ugv-n01-temp-key`（VM 原文件备份于 `~/.ssh/authorized_keys.bak_pre_revoke_20261229`）。收回后实测：① `sudo -k` 后 `sudo -n true` 失败（免密 sudo 失效）；② 带 `id_ed25519` 私钥 SSH 登录返回 **255 `Permission denied (publickey,password)`**；③ 纯密码登录（`PubkeyAuthentication=no`）成功且 `sshd -T` 为 `passwordauthentication yes`；④ VM **10/10 进程运行**，外部 `http://192.168.88.128:3001/` 与 admin 登录均 200，`estopActive=false`、SLAM `mapping=true`、外部 9090 TCP 不可达。本机私钥 `test-results/ssh/id_ed25519` 按用户决定**保留在磁盘作失效备份**（未删除，`.gitignore` 忽略）；验证用的临时明文 `askpass` 脚本已删除。
- **本机私钥保留与 VM 长时间静置提醒**：本机 `test-results/ssh/id_ed25519` 已失效仅作备份，**后续所有 `scripts/verify-*-vm.mjs` 中的 SSH 辅助调用若带 `-i test-results/ssh/id_ed25519` 将不再可用**——如需重跑远程脚本，请先改用密码 SSH（`sshpass`/askpass 或 Python SSH 客户端），或在用户本人知情下重新配置公钥。另外 VM 电池模型静置时也会缓慢放电（约每分钟 1%），若长时间闲置后演示出现低电告警，用 `/vehicle/charge_cmd`（`Bool true` 数秒后 `false`）真实补电即可（本次收尾已补至约 89.7%）。
