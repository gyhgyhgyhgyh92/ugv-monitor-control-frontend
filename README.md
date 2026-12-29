# 无人车实时监控与任务控制前端系统（MVP）

基于开源项目 `xingyiaaaa/SparkCarWeb`（Apache-2.0）为主体，按《前端开发技术课程设计——无人车实时监控与任务控制前端系统设计与实现》要求，从 8 个合规开源项目迁移对应模块补齐。支持双模式：**Linux VM 零 Mock 正式联调**（Gazebo Fortress 物理小车 + 真实 ROS2 + VM 真实后端 `server/` + **3001 `/api/rosbridge` 鉴权网关收口 ROS 访问**，N01 已实测 **20/20 通过**（含 9090 仅回环安全边界），3 个出厂任务模板已逐个全程实测 **3/3 completed**，16 项全面浏览器测试缺陷已全部修复并在 `5173`/`3001` 双入口复测 **16/16 通过**）与**本机离线 Mock 备用模式**（`mock-server/` 代码完整保留，无需 ROS2 即可一键演示与跑通离线回归）。114 项需求核对全部 `✅`（其中 N01 为零 Mock 全链路实测，R22 为高德在线底图专项实测，其余 113 项沿用各自原离线 Mock/专项证据口径）。

- 主体与供体迁移映射、许可证声明：[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)、`docs/REQUIREMENTS_CHECKLIST.md` 第一节
- 114 项需求逐项核对与实测证据：[`docs/REQUIREMENTS_CHECKLIST.md`](./docs/REQUIREMENTS_CHECKLIST.md)
- REST / WebSocket 接口文档：[`docs/API.md`](./docs/API.md)（以 VM 零 Mock 正式后端为主体，附离线 Mock 差异附录）
- 操作手册（分步操作与零 Mock 故障排查 FAQ）：[`docs/USER_MANUAL.md`](./docs/USER_MANUAL.md)
- 课程设计报告、原型、答辩 PPT 与演示视频交付物：`deliverables/`（索引见 `deliverables/README.md`）
- 最终分发许可证：GPL-3.0-only（根 `LICENSE` 为 GPLv3 官方全文，各上游 LICENSE 原文见 `licenses/`）

## 1. 环境依赖与技术栈

| 项目 | 版本 / 要求 |
|---|---|
| Node.js / npm | 本机 `v22.22.2` / `10.9.7` 已验证（建议 Node ≥22） |
| ffmpeg | 用于生成离线 HLS 与真实 RTMP→HLS 转流；默认取 PATH 中 `ffmpeg`，可用 `FFMPEG_BIN` 指定可执行文件 |
| 系统 Chrome | Playwright E2E 使用 `channel: 'chrome'` 复用本机 Chrome，不下载 Chromium |
| ROS2 / Linux VM | 零 Mock 正式联调使用（VM 已装 Ubuntu 22.04.5 + ROS2 Humble + Gazebo Fortress 6.18）；不连 VM 时可用本地 Mock 代码离线备用 |

前端技术栈：Vue `3.5`（Composition API + `<script setup lang="ts">`）、TypeScript `5.8`、Vite `6.4`、Vue Router `4.6`、Pinia `3.0`（`src/pinia/`）、Element Plus `2.9.8`（PC）+ Vant `4.10`（移动）、ECharts `5.6`、`roslib` `2.1`、Axios `1.23`、`hls.js` `1.7`、`@amap/amap-jsapi-loader` + Leaflet `1.9`、`dayjs`、`jszip`、`exceljs`、SCSS、ESLint 8 + Prettier、Vitest 3、Playwright 1.66。Mock 后端：Node ESM + `express` + `ws` + `ffmpeg`。

项目 `.npmrc` 使用 `registry=https://registry.npmmirror.com` 与 `D:/caches/ugv-npm-cache`，不修改用户全局配置。

## 2. 安装与启动

```bash
npm install
```

### 方式一：本地离线开发一键启动（Mock 备用）

```bash
npm run dev
```

自动同时拉起 Mock 车端服务（HTTP `3001`、rosbridge WS `9090`）与 Vite 开发服务器（`5173`），浏览器访问 **http://localhost:5173**。Vite 将 `/api`（含 `ws: true`）与 `/hls` 代理到 `3001`。按 `Ctrl+C` 退出时会完整回收两个子进程。

### 方式二：生产模式直接部署 `dist/`

```bash
npm run build
npm start
```

`npm run build` 先执行 `vue-tsc --noEmit -p tsconfig.app.json` 全项目类型检查，再输出 `dist/`；`npm start`（等同 `npm run mock`）运行 `node mock-server/index.js`，由 Express 直接托管 `dist/` 并提供 SPA fallback 与全部接口，访问 **http://localhost:3001**，**不依赖 Vite**。

### 方式三：仅启动 Mock 服务

```bash
npm run mock
```

若 `mock-server/media/hls/` 尚不存在，`npm run dev` 会自动调用 `scripts/generate-hls.mjs` 用 ffmpeg 生成 4 路 720p/360p 多码率 HLS（60 秒循环素材）。

> 方式一～三均为**本地离线 Mock 备用模式**（代码保留备用）。正式零 Mock 联调（N01 已实测通过）请用 VM 一键脚本启动 Gazebo/ROS2 与 VM 真实后端后直接访问 `http://192.168.88.128:3001`，详见下文第 3 节「方式 A（正式零 Mock 联调）」。

### 演示账号（三角色）

| 账号 | 密码 | 角色 | 权限 |
|---|---|---|---|
| `admin` | `admin123` | 系统管理员 | `*:*:*`（全部功能与用户管理） |
| `operator` | `operator123` | 操作员 | 监控、手动控制、任务编排、告警确认、历史查看与导出 |
| `viewer` | `viewer123` | 查看员 | 仅监控与历史查看；控制/任务/告警按钮隐藏且后端返回 403 |

登录页默认勾选“记住登录”，仅持久化 Token 恢复会话，**不存储密码明文**；服务端使用 `scrypt` 加盐哈希校验。勾选时 Token 写 `localStorage`（跨会话保持），取消勾选写 `sessionStorage`（当前标签页刷新保持、关闭标签失效），退出登录与切换账号时同步清理两处存储并断开旧 ROS 连接。

## 3. 配置：高德地图与 Linux VM 联调

复制 `.env.example` 为 `.env.local`（已被 `.gitignore` 忽略）：

```bash
cp .env.example .env.local
```

> 注意：`.env.development` 与 `.env.production` 刻意不放置空的 `VITE_*` 占位项——Vite 中这两个模式文件优先级高于 `.env.local`，若写入空值会把 `.env.local` 中的高德 Key 或虚拟机地址覆盖为空。修改 `.env.local` 后需重启 `npm run dev`；生产 `npm start` 使用打包后的 `dist/`，需先执行 `npm run build` 再启动。

### 高德地图（默认）与离线回退

- `VITE_MAP_PROVIDER=amap` 为默认。填入 `VITE_AMAP_KEY` 与 `VITE_AMAP_SECURITY_CODE` 后自动加载高德 JS API 2.0 在线地图。
- 高德展示层已内置离线确定性 **WGS-84 → GCJ-02 坐标转换**（车标/轨迹贴合高德道路，点击/拖拽回调反算回 WGS-84 供业务使用；Leaflet 与后端坐标保持原始 WGS-84 不变）。
- **未填 Key 时自动回退 Leaflet + 本地离线园区底图**（`public/map-offline/campus-base.png` + 网格矢量层），零外部瓦片请求，全部定位、航向角、三色轨迹、时间筛选、路径规划与途经点调整功能均可本地验收。

### 方式 A（正式零 Mock 联调，N01 已实测）：Linux VM 物理仿真 + VM 真实后端

本机当前 `.env.local` 已按零 Mock 联调配置：

```dotenv
VITE_DATA_MODE=external
VITE_ROSBRIDGE_URL=ws://192.168.88.128:9090
VITE_API_BASE_URL=
```

- **VM 环境（已部署完成）**：VMware Ubuntu 22.04.5（`192.168.88.128`，用户 `ugv`），ROS2 Humble + Gazebo Fortress 6.18（`ign gazebo`）+ `ros_gz_bridge` + `slam_toolbox` + 官方 rosbridge（`9090`）+ `web_video_server`（`8080`）+ 自研 VM 真实后端 `server/`（`3001`，Node 22 + SQLite，源码在仓库 `server/`）。
- **在 VM 一键启停整套仿真与后端**：
  ```bash
  cd ~/ugv_sim_pkg
  ./sim_bringup.sh start     # 启动 Gazebo/桥接/SLAM/闭环节点/rosbridge/web_video_server/真实后端
  ./sim_bringup.sh status    # 查看运行状态
  ./sim_bringup.sh stop      # 停止（含按项目路径兜底清理，避免残留孤儿进程）
  ./sim_bringup.sh restart   # 重启
  ```
- **正式零 Mock 访问入口**：在浏览器直接打开 VM 托管的前端 **http://192.168.88.128:3001**（`admin/admin123`）。前端静态包、全部 REST、`/api/ws`、`/api/rosbridge` 鉴权 WS 网关与 MJPEG 视频全部来自 VM；Windows 本机**不需要也不应该启动** `mock-server` 或 `npm start`。
- **ROS 访问安全收口（RBAC 网关）**：VM 官方 rosbridge 启动参数为 `ros2 launch rosbridge_server rosbridge_websocket_launch.xml port:=9090 address:=127.0.0.1 ...`（Humble 启动文件为 `.xml` 后缀），**9090 只监听 VM 回环 `127.0.0.1`**，外部电脑无法直连 `ws://192.168.88.128:9090`。浏览器 roslib 与传感器适配器统一连同源 `/api/rosbridge?token=<登录Token>` 网关：网关按角色权限与急停锁逐帧过滤 `publish/advertise/call_service`（viewer 直发控制话题会被拒并记审计日志，急停锁定期间非零速度与绕过 REST 的 `safety_status=false` 解锁均被拦截），只读订阅放行。`VITE_ROSBRIDGE_URL` 在 `.env.local` 中仅用于开发态 Vite 推导 `/api` 代理目标主机。
- **零 Mock 行为约定**：历史轨迹/传感器、告警与操作日志全部由 VM 后端实时采集落库（数据库首次初始化只有 3 个账号、6 条默认阈值规则、3 个出厂模板，历史/告警/日志严格 0 预填）；前视摄像头接真实 Gazebo 物理相机 MJPEG（`http://192.168.88.128:8080/stream?topic=/camera/image_raw`），后/左/右三路如实提示「物理相机未接入」；告警页的「场景注入」按钮替换为「真实工况测试」按钮（调 `POST /api/control/test-condition` 只下发控制指令，由规则引擎按真实遥测触发告警）；历史回放页展示任务过程真实相机抓拍照片或如实提示无抓拍（`/history-photos` 已在 Vite 代理中同步转发）。
- **相机帧率如实说明**：目标分辨率 640×360 已保持，但 VM 未启用硬件 3D 加速（VMware 3D 曾导致桌面死机），CPU `llvmpipe` 软渲染下前视相机实测平均约 **3.0 Hz**（SDF `update_rate` 为 10，激光实测约 9.9 Hz），未虚标帧率。
- **本机开发态连接 VM（可选）**：`external` 模式下运行 `npm run dev` 会**自动跳过本机 Mock 与本地 HLS 预生成**，只启动 Vite，并把 `/api`（含 WS）与 `/history-photos` 默认代理到 `VITE_ROSBRIDGE_URL` 所在 VM 的 `3001`（也可设 `VITE_DEV_PROXY_TARGET=http://192.168.88.128:3001` 显式覆盖）；`npm run preview` 同样带有代理。也可直接用 VM 托管地址 `http://192.168.88.128:3001`。
- **Windows 时钟对时说明（已于 2026-12-29 校准完成）**：实测 VM NTP 时钟与公网一致，此前偏差源是 Windows 宿主机未同步（Local CMOS 时钟比 UTC 快约 8.8s）。现已在管理员 PowerShell 中完成校准并实测验证：`W32Time` 服务 `Running`（启动类型 `Automatic`）、时间源 `ntp.aliyun.com`、Stratum 3、`Leap=0`（已同步），与 `time.windows.com` 的 `stripchart` 偏差在 **±5ms 内**，与 VM 的毫秒级时钟差约 **0.18–0.21s**（含 SSH 采样进程启动开销，远小于 0.5s）。校准所用命令如下（供换机复现）：
  ```powershell
  Set-Service W32Time -StartupType Automatic; Start-Service W32Time
  w32tm /config /manualpeerlist:"ntp.aliyun.com,0x8 time.windows.com,0x8" /syncfromflags:manual /update
  w32tm /resync /force
  ```

### 方式 B（离线演示/回归备用，代码保留）：切回本机 Mock 模式

用户已确认「运行与联调零 Mock，本地 Mock 代码保留备用」。`mock-server/` 代码完整保留，仅在需要脱离 VM 离线演示或跑离线回归测试时使用：

1. 将 `.env.local` 中改为 `VITE_DATA_MODE=mock`、`VITE_ROSBRIDGE_URL=`（留空），高德 Key 可保留（离线测试会自动覆盖为 Leaflet）。
2. 执行 `npm run build && npm start`（或 `npm run dev`）启动本机 `mock-server/`，本机访问 `http://localhost:3001`（或 `5173`）。此模式恢复 4 路本地 HLS/RTMP 视频、Mock 场景注入告警与本地预置演示数据。
3. 离线 E2E（`node scripts/run-e2e.mjs prod|dev|spec`）会自动注入 `VITE_DATA_MODE=mock`、空 rosbridge 与离线地图环境变量，不受 `.env.local` 的 external 配置影响；跑完 `prod`/`spec` 后本机 `dist/` 会变成离线测试版，若要把 `dist/` 部署到 VM 或切回 external，需按 `.env.local` 重新执行 `npm run build`。

## 4. 操作手册

> 完整逐动作操作步骤、3 个出厂模板实测耗时、6 类真实工况恢复时间对照与 18 条零 Mock 专项 FAQ 见独立手册 **[`docs/USER_MANUAL.md`](./docs/USER_MANUAL.md)**（随附导出版本 `deliverables/操作手册.docx/.pdf`）。以下为核心要点摘要。

1. **登录与权限**：输入账号密码登录；刷新页面通过 Token 恢复会话并动态注册对应路由；查看员尝试越权接口将被前端指令与后端 403 双重拦截；管理员可在“用户管理”中修改角色并持久化。
2. **实时监控（`/monitor`）**：查看 GPS 经纬度/海拔、车速（km/h 与 m/s）、剩余电量、运行模式（手动/自动/仿真）、网络延迟与系统真实 CPU/内存；遥测约 100ms/帧（刷新节流 200ms，≤500ms）；切换「地理地图」与「SLAM 工作台（主体原生）」；地图显示车辆航向角、正常/告警/手动三色轨迹，支持日期时间范围筛选；页面提供一键快捷任务下发/暂停/继续/终止。
3. **感知与视频（`/perception`）**：2D 点云画布可调节密度与障碍物标注、「点云 ECharts 散点可视化」支持点数上限滑块；**零 Mock（external）模式下**：前视窗口自动切为 `MJPEG` 协议播放 VM `web_video_server` 的真实物理相机流（`http://<VM_IP>:8080/stream?topic=/camera/image_raw`），支持 JPEG 画质（95/85/60）与暂停定格，后/左/右三窗口如实显示「xx物理相机未接入」；**本地 Mock 备用模式下**：前/后/左/右四路 HLS 多窗口同屏播放并支持 RTMP→HLS 转流（`POST /api/video/rtmp-relay`）。IMU 加速度/陀螺仪、毫米波、超声波折线与温湿度/气压仪表盘带阈值标线与异常高亮。
4. **任务控制（`/control`）**：虚拟摇杆（移动端 ≥220px）、方向键与刹车，速度上限 5km/h 与转向角限幅；急停最高优先级立即下发并锁定全部控制输入，必须二次确认并等待后端 `/api/control/estop/release` 回执才解锁；「步骤快速编排」支持 `nav/charge/wait/robot/photo/park/avoid` 节点与任务模板下发。零 Mock 模式下速度指令经 3001 `/api/rosbridge` 鉴权网关（校验 `control:manual` 与急停锁）发布 `/cmd_vel` 到 `cmd_mux` 再驱动物理小车，任务由 VM 后端单一发布到 `/task_chain/command`、物理闭环执行并通过 `/task_chain/status` 回报真实进度。
5. **告警与日志（`/alarms`）**：6 类告警（离线/低电量/超速/障碍物过近/定位丢失/传感器异常）触发页面红色警示框、可选提示音与桌面通知，告警记录含时间/类型/触发值；「告警规则配置」抽屉（仅 admin）可调整阈值并持久化。**零 Mock 模式下**场景注入按钮替换为「真实工况测试」卡片（6 个测试工况：`overspeed_drive`、`approach_obstacle`、`battery_drain`、`env_temp_high`、`sensor_offline`（真实 SIGSTOP 暂停 `mission_runner` 5s 并自动 SIGCONT 恢复）、`loc_lost_test`，外加 1 个复位按钮 `normal` 恢复正常物理工况），仅下发真实控制/物理参数调整或进程信号，由规则引擎按遥测触发告警（注意 `normal` 会同时停止正在运行的任务）；**本地 Mock 备用模式下**保留场景注入按钮。
6. **历史回放与导出（`/history`）**：按时间范围查询轨迹后播放，同步推进传感器数值与曲线游标；支持 1x/2x/4x 倍速与拖动定位；传感器、轨迹、告警、任务日志均可导出 CSV（含 BOM）与 Excel，另可 JSZip 一键打包三类 CSV。**零 Mock 模式下**数据全部来自 VM 后端实时采集的 SQLite 记录（无预填），视频区展示与当前时间最接近的任务真实相机抓拍照片（无抓拍时显示如实提示，不播放预录视频）；本地 Mock 模式保留原 HLS 时间轴回放。
7. **响应式**：1920×1080 PC 使用 Element Plus 桌面布局；768×1024 平板自适应；375×667 手机切换 Vant 导航与 Tabbar，保留监控、急停与简单任务控制，摇杆放大至 ≥220px。

## 5. 测试、验收与证据

```bash
npm run lint            # ESLint，0 error
npm run test:unit       # Vitest 单测
npm run build           # vue-tsc 类型检查 + vite build
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs prod   # 生产 dist 全量 E2E（7 spec / 36 用例）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs dev    # Vite 开发模式代理 E2E（1 用例，含 /history-photos 代理断言）
NO_PROXY=127.0.0.1,localhost node scripts/run-e2e.mjs spec responsive.spec.ts  # 单 spec 小批运行
node scripts/mock-selftest.mjs                                # Mock 服务 12 组自测
# 零 Mock VM 验收（要求 VM 已部署并启动，且本机 3001/9090 无监听）：
node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect  # 20 项零 Mock 验收（含 9090 回环与断连重连）
node scripts/verify-bugfixes-vm.mjs 192.168.88.128                    # 接口/物理专项 7 项（viewer 旁路拦截+admin 阳性对照+地图库+SLAM 参数）
node scripts/verify-browser-bugfixes-vm.mjs 192.168.88.128            # 16 缺陷原步骤在 5173 与 3001 双入口复测（跑前本机 5173 需空闲）
```

本机实测：`lint` **0 error / 0 warning**、Vitest **32 文件 141 例全通过**（含网关 ACL、慢上游秒断防崩溃、PGM 地图库往返、SLAM 暂停回读、双介质 Token、日志同步幂等与错误去重测试）、Python 标准库单测全通过、`npm run build`（`vue-tsc` + `vite build`）通过、离线备用 Mock 模式生产 E2E **36/36 全通过**（`test-results/e2e-results.json`：`expected:36, unexpected:0, flaky:0`）、开发态 E2E **1/1 通过**（`e2e-dev-results.json`）、高德在线底图实测通过（`R22` 已标 ✅，`test-results/r22-amap-report.json`）。

零 Mock VM 在线联调（`N01`）实测：执行 `node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect`，最新一轮 **20/20 项检查全部通过**（原 19 项 + 新增 `vm-rosbridge-9090-loopback-only` 外部 9090 不可达检查，`pageErrors:[]`、`consoleErrors:[]`；前视 MJPEG 以 4 秒内实测收到 38 个 JPEG SOI 帧确定性验证实时推流）。修复专项验收 `node scripts/verify-bugfixes-vm.mjs` **6/6 通过**（6 项检查：直连 9090 关闭、viewer 网关 61 帧写全拒且零位移、viewer REST 全 403 且磁盘零写入、admin 阳性对照位移 0.492m、地图库落盘与防路径穿越、SLAM 暂停 `ros2 param` 独立核对；报告 `test-results/bugfix-verification/api-gateway-report.json`）；`node scripts/verify-browser-bugfixes-vm.mjs` 对原 16 个失败检查点在 `http://localhost:5173` 与 `http://192.168.88.128:3001` **双入口复测 32/32 全部 PASS**（报告 `test-results/bugfix-verification/browser-16-retest.json`，截图与 CSV 证据在 `test-results/bugfix-verification/`）。环境复原断言（10/10 进程、急停未锁、SLAM 建图中、出厂 3 模板/6 规则/3 角色一致、测试地图清理）记录在 `test-results/bugfix-verification/restoration-check.json`（`pass:true`）。E2E 启动器 `scripts/run-e2e.mjs` 会自动以离线 Leaflet + Mock 环境运行测试，不受 `.env.local` 的 external/高德配置影响；跑完 `prod`/`spec` E2E 后本机 `dist/` 会被重建为离线版，需再执行 `npm run build` 恢复 external 正式构建。

出厂任务模板与规划入链实测：
- 执行 `node scripts/verify-templates-vm.mjs 192.168.88.128` 逐个下发数据库真实 3 个出厂模板，**3/3 全部 `completed` 100%**，并核验独立 GPS 航迹物理里程 >2m、Gazebo 世界真值定位误差（1.3–2.1cm）、拍照 JPEG 有效与充电 SoC 真实上升，报告在 `test-results/template-verification-report.json`。
- 执行 `node scripts/capture-zero-mock-assets.mjs 192.168.88.128` 在正式页面自动实测「示例起终点自动规划 → 生成导航任务 → UI 下发至 `completed`」并采集全套实测截图（报告 `test-results/final-assets-report.json`）。
- 本轮根因修正：修正了 SDF 驱动轮关节 `<axis>` 与差速插件正方向相反导致的线/角速度双反相缺陷，定位与规划控制由轮式里程计升级为 **GNSS（杆臂补偿）+ IMU 航向融合**场地世界坐标，并为局部避障增加绕行方向承诺锁与规划障碍膨胀/拉绳简化（详见课程设计报告）。

## 6. 常见问题

| 现象 | 处理 |
|---|---|
| 端口 `3001`/`5173`/`9090` 被占用 | 结束占用进程，或通过 `MOCK_PORT` / `ROSBRIDGE_PORT` 环境变量调整 Mock 端口 |
| ffmpeg 找不到或 RTMP 转流失败 | 将 ffmpeg 加入 PATH，或设置 `FFMPEG_BIN=D:\ffmpeg_\bin\ffmpeg.exe` |
| 浏览器未自动播放视频 | 浏览器自动播放策略要求用户交互；点击页面任意处或视频的播放按钮即可 |
| 地图显示离线园区底图 | 未配置 `VITE_AMAP_KEY` 属预期回退；若已填 Key 仍回退，鼠标悬停角标「Leaflet 本地离线底图」查看降级原因。改 `.env.local` 后需重启 `npm run dev`（生产模式需先 `npm run build` 再 `npm start`） |
| 高德车标/轨迹位置微调 | 已默认启用 WGS-84→GCJ-02 展示层纠偏；若换区域或看到细微偏差，检查当前定位源（Gazebo navsat 或真实 GPS）精度 |
| 急停后无法恢复控制 | 点击「确认解锁」，须收到后端 `/api/control/estop/release` 成功回执后才解除锁定 |
| 指令失败弹窗 | 连续失败并重发 3 次后提示检查设备连接；急停指令不重试以保证立即下发 |

## 7. 目录结构与本轮交付范围

```
src/{api,assets,components,composables,config,directives,layouts,pinia,router,styles,types,utils,views}/ + main.ts
server/             # VM 零 Mock 真实后端（Node 22 + node:sqlite + /api/rosbridge 鉴权网关 + 地图库/SLAM 服务封装 + 规则引擎 + 历史采集，部署于 VM ~/ugv_server）
vm-gazebo/          # Gazebo Fortress 世界/小车 SDF、桥接配置生成、SLAM 参数、4 个闭环 Python 节点、一键启停脚本（rosbridge 绑 127.0.0.1）
mock-server/        # 本地离线模拟车端与后端（代码保留备用，仅 mock 模式/离线回归用）
scripts/            # dev / run-e2e / verify-zero-mock-vm.mjs（20 项验收）/ verify-bugfixes-vm.mjs / verify-browser-bugfixes-vm.mjs（16 缺陷双入口复测）
tests/{unit,e2e}/   # Vitest 单测（32 文件 141 例）+ Playwright 系统 Chrome E2E（生产 36 例 + 开发 1 例）
docs/               # REQUIREMENTS_CHECKLIST.md（114 项核对）、API.md（接口文档）、USER_MANUAL.md（操作手册）
licenses/           # 上游与本轮复用开源组件 LICENSE 原文
dist/               # 可直接部署的生产构建产物（当前为 external 零 Mock 构建，已同步 VM public/）
deliverables/       # 课程交付文档与演示成果（报告、原型、接口文档、操作手册、答辩 PPT、演示视频）
```

## 8. 课程设计交付物清单（`deliverables/`）

| 任务书交付要求 | 对应文件位置 | 说明 |
|---|---|---|
| 代码成果与 `dist/` | 仓库源码、`vm-gazebo/`、`server/`、`dist/` | Vue3 + TypeScript 完整工程，含打包产物与 Git 提交记录 |
| 课程设计报告（≥3000 字） | `deliverables/课程设计报告-无人车实时监控与任务控制前端系统.docx`（附同名 `.pdf`） | 8 节齐全、封面个人信息下划线留空、4 人小组分工表、真实测试数据与零 Mock 截图 |
| 原型设计图 | `deliverables/prototype/`（Figma 插件包、`.drawio`、交互 `index.html`、SVG）与 `deliverables/原型设计图集.docx/.pdf` | Figma 插件运行一次可生成原生可编辑画板与跳转连线并另存为 `.fig`（4 步指引见插件目录 README）；其余格式可直接打开 |
| 接口文档 | `docs/API.md` 与 `deliverables/接口文档.docx/.pdf` | 按 VM 真实后端逐接口给地址/方法/参数/返回值/示例，附 Mock 专属接口附录，有路由覆盖单测防漂移 |
| 操作手册 | `docs/USER_MANUAL.md` 与 `deliverables/操作手册.docx/.pdf` | 分步操作、模板实测耗时、6 工况恢复时间与 18 条 FAQ |
| 项目运行演示视频（3–5 分钟） | `deliverables/无人车系统运行演示.mp4` | 按登录权限 → 实时监控感知地图 → 手动与 AI 任务 → 告警触发与历史回放四段录制，含中文语音旁白与字幕 |
| 答辩 PPT | `deliverables/答辩PPT-无人车实时监控与任务控制前端系统.pptx` | 含需求分析、技术架构、功能实现、测试结果与创新点/展望 |
| 部署与使用说明 | 本 `README.md`、`deliverables/README.md` | 环境依赖、双模式启动与交付物索引 |
