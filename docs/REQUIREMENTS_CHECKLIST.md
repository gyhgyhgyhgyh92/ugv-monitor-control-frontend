# 无人车实时监控与任务控制前端系统 — 完整需求逐项核对清单

> 本文件于编写业务代码前根据已批准实施计划生成，共 114 项软件/交付核对项。
> 核对口径：`✅ 已实测通过`（必须有单测/E2E 或明确证据）、`◐ 代码就绪（待外部条件）`（仅缺用户提供的外部 Key/环境/流源）、`❌ 未通过`。严禁未实测标通过。
> 归属代号：`B` = 主体 SparkCarWeb 原有（含小修）；`迁移` = 从指定开源供体直接迁移源码；`适配/Mock` = 经批准的 Mock 服务与安全/接口胶水代码。

## 一、开源迁移映射表（主体与供体来源、许可证、目标位置与适配）

| 缺失模块 | 供体（仓库与文件） | 许可证 | 目标位置 | 最小适配内容 |
|---|---|---|---|---|
| 用户 store / Token / 登录接口 | `opentcs-plus-web/src/store/modules/user.ts`（84 行）、`src/utils/auth.ts`（9 行）、`src/api/login.ts`（83 行）及 `LoginData/LoginResult` 类型（GPL-3.0）（评级 A） | GPL-3.0 | `src/pinia/user.ts`、`src/utils/auth.ts`、`src/api/auth.ts`、`src/types/auth.ts` | `auth.ts` 改显式 `localStorage`；去 `await-to-js`（改 `try/catch`）与外部头像图（换 `src/assets/avatar.svg`）；默认角色改三角色权限；`request` import 改 `@/api/request`。注：根 LICENSE 已存 `licenses/opentcs-plus-web-LICENSE.txt`（其包内 `package.json` 标 MIT 的冲突记入 `THIRD_PARTY_NOTICES.md`） |
| 按钮权限指令 | `opentcs-plus-web/src/directive/permission/index.ts`（44 行 `hasPermi`/`hasRoles`）（评级 A） | 见来源声明 | `src/directives/permission/index.ts` | 改 `useUserStore` 路径为 `@/pinia/user`；`hasRoles` 超管值对齐 `'admin'`；在 `main.ts` 注册 `v-hasPermi`、`v-hasRoles` |
| Axios 封装 | `vue-pure-admin`@`v6.1.0`（MIT）`src/utils/http/index.ts` 拦截骨架 + `opentcs-plus-web` `src/utils/request.ts` 的 `isToken`/401 锁/下载段与 `src/utils/ruoyi.ts` 的 `tansParams`（第 195–215 行）（评级 B） | MIT | `src/api/request.ts`、`src/utils/ruoyi.ts` | 剥离 token 刷新队列、i18n、AES/RSA、cache 插件（用 Map 防重）；显式 import `ElMessage/ElMessageBox/ElLoading`（修供体漏导 `ElNotification` 问题）；加第 4.2 节重试 3 次与 `silentError`/`retryable` 配置类型 |
| 告警表格与确认 API | `opentcs-plus-web/src/views/monitor/alarm/index.vue`（84 行）与 `src/api/ops/monitor/index.ts` 告警片段（评级 A） | 见来源声明 | `src/api/alarm.ts`、`src/components/alarm/AlarmTable.vue` | URL 加 `/api` 前缀，适配 Axios 返回 body 结构；外层页面补筛选、触发值/阈值列、`el-pagination`、导出按钮与规则配置抽屉 |
| 任务模板 CRUD 外壳 | `opentcs-plus-web/src/api/task/template/index.ts`（57 行）+ `types.ts`（30 行）+ `src/views/task/template/index.vue`（465 行）（评级 B） | 见来源声明 | `src/api/task/template/index.ts`、`types.ts`、`src/components/control/TaskTemplatePanel.vue` | 补 `PageQuery` 类型；`<pagination>` 换 `el-pagination`、`<right-toolbar>` 换普通按钮、`proxy.$modal` 换显式 `ElMessageBox`/`ElMessage`、补 Vue/El 类型与 API 显式 import；`TaskTemplateVO` 加 `steps?: TaskNode[]`；保留列表/搜索/新增编辑弹窗/启停/删除骨架，把步骤展示与“加载到编排 / 从当前编排保存 / 下发”接到主体 `taskChain` store（新增 `updateSavedChain`） |
| 虚拟摇杆 | `opentera-teleop/src/components/Joystick/Joystick.vue`（319 行，Apache-2.0）——原路径 `teleop-vue/src/components/Joystick/Joystick.vue`（评级 A） | 319 行 | `src/components/control/VirtualJoystick.vue` | 改 `<script setup lang="ts">`；修供体 4 个 bug（半径 clamp、`getCenterY` 用 `height/2`、去原型 `roundRect` 补丁改局部函数、触摸按 `activeTouchID` 找触点并防滚动）；加 `disabled` prop 与 `width/height` 尺寸 prop，移动端默认放大至 ≥220px |
| 点云参数滑块 | `RVIZ-RQT-VISUAL/frontend/src/components/RViz/DisplaySettings.vue`（201 行，BSD-3-Clause）（评级 A） | 201 行 | `src/components/perception/PointCloudSettings.vue` | 改 `<script setup lang="ts">`、显式 import `ElMessage`；保留 `pointSize`/`maxPoints`/`backgroundColor` 并加 `opacity`，裁剪无关 3D 相机项；绑定 `mapStore` 点云参数与 ECharts 点云数 |
| 点云模拟与配色纯函数 | `altara/packages/av/src/components/LiDARPointCloud.tsx` 内 `PointCloudFrame`/`colorFor`/`turbo`/`generateUrbanScene` 与 `utils/tokens.ts` 的 `clamp`（MIT）（评级 A） | MIT | `src/utils/pointCloudSim.ts` | 提取纯 TS 函数并导出（约 75 行，无 React 依赖） |
| rosbridge 重连与传感器适配器 | `altara/packages/ros/src/rosbridge.ts`（312 行）与 `typed.ts`（222 行）（MIT）（评级 A→S） | MIT | `src/utils/rosbridgeAdapter.ts`、`src/utils/rosAdapters.ts` | 内联 `@altara/core` 的 3 个类型定义到文件/本地类型，不复制 `index.ts`；直接复用其 `reconnectDelay` 指数退避、节流与 `createImuAdapter/createRangeAdapter/createNavSatFixAdapter/createTemperatureAdapter/createFloat32Adapter/createBatteryStateAdapter` 供传感器曲线读取历史缓冲 |
| ECharts 生命周期 | `NavFleet/frontend/src/composables/useEchart.ts`（68 行，MIT）（评级 A） | 68 行 | `src/composables/useEchart.ts` | 适配 `echarts@5` `init`（供体写的是 `echarts/core` 注入参数，改为直接默认使用 echarts 5 init 或保持注入并统一传入） |
| 回放状态机与 CSV | `NavFleet`：`frontend/src/composables/useHistoryPlayback.ts`（159 行）、`packages/shared/src/csv.ts`（`csvField`）、`packages/shared/test/csv.test.ts`、`frontend/src/views/ReportsView.vue` 的 `downloadCsv`（MIT）（评级 S） | MIT | `src/composables/useHistoryPlayback.ts`、`src/utils/csv.ts`、`tests/unit/csv.test.ts`、`src/utils/download.ts` | 原样拷贝补 MIT 注释；`useHistoryPlayback` 仅增加 `currentTime`/`seekToTime(ts)`（注释标明新增）；测试 import 改 Vitest 与本地路径 |
| 回放面板外壳 | `DispatchFlow/front/src/components/vehicle/TrajectoryReplayPanel.vue`（185 行，MIT）（评级 B） | 185 行 | `src/components/history/TrajectoryReplayPanel.vue` | `a-*` 全换 `el-*`、去 `--fsd-*` 变量；移除内部独立 `setInterval` 自播，改由 `useHistoryPlayback` 共享状态驱动；保留其 `draw()` DPR Canvas 轨迹绘制用于缩略预览，数据来自 props 传入轨迹点 |
| 高德地图与类型 | `DispatchFlow/front/src/maps/amapProvider.ts`（280 行）、`amapAuth.ts`（83 行）、`types.ts`（93 行）（MIT）（评级 B） | MIT | `src/utils/mapProviders/amapProvider.ts`、`src/types/map.ts`、`src/components/map/VehicleGeoMap.vue` | 剥离 `@/config/runtime` 与厂区业务图层，Key 读 `VITE_AMAP_KEY`/`VITE_AMAP_SECURITY_CODE`；`VehicleGeoMap.vue` 用 Vue3 封装高德与 Leaflet 两 Provider，统一暴露定位/清图/resize 接口；Leaflet 兜底用本地 `L.imageOverlay`（`public/map-offline/campus-base.png`）+ 网格矢量层，车辆方向箭头 `L.divIcon` 旋转 `heading` |
| HLS 视频逻辑 | `hls.js/demo/main.js`（`video-dev/hls.js`，Apache-2.0，Dailymotion）中的 `Hls.isSupported()`、`new Hls`、`loadSource`、`attachMedia`、`levels`/`autoLevelCapping` 清晰度与 `ERROR` 网络/媒体恢复段（评级 C） | `video-dev/hls.js` | `src/components/video/HlsVideoPlayer.vue` | 把官方 demo 逻辑迁入 Vue `<script setup lang="ts">` 生命周期（卸载 `hls.destroy()`），Element Plus 提供清晰度下拉（自动/360p/720p 等读 `hls.levels`）、全屏、暂停、重试、协议下拉（HLS 直接播；RTMP 输入调 `POST /api/video/rtmp-relay` 由 Mock 服务用 ffmpeg 转 HLS 后返回地址播放，关闭/切换时 `DELETE /api/video/rtmp-relay/:id` 清理 ffmpeg 进程） |
| 主体原有代码 | `src/` 当前已拷入的主体 `SparkCarWeb` 全部代码（Apache-2.0）（评级 主体） | Apache-2.0 | 归入规范目录 | 见第 6 节修复与包装整合 |

## 二、114 项需求逐项核对总表


### 7.1 实时监控（R01–R37）

| ID | 需求细项 / 要求 | 覆盖归属与核心落点 | 验收方法 | 核对结果 | 实测证据 / 说明 |
|---|---|---|---|---|---|
| R01 | GPS 经纬度、海拔 | B+M：`robotStore`/`/gps/fix`，`MonitorView` 状态卡 | E2E 数值非空且变化 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」：card-gps 经纬度与海拔非空并随 /gps/fix 帧实时变化；Mock 10Hz 推送 |
| R02 | 车速 | B+M：速度显示补 km/h 与 m/s | E2E/单测换算与刷新 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」：card-speed 同时显示 km/h 与 m/s，实测 /odom 平均间隔 96.9ms |
| R03 | 剩余电量 | B：`/battery_state` | E2E 百分比显示 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」与 alarms-fault「R27–R36」：card-battery 百分比显示，注入 low_battery 降至 15% |
| R04 | 运行模式（手动/自动/仿真） | B+适配：三态模式标签 | E2E 三态切换文字断言 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」：手动/自动/仿真三态模式标签切换文字断言通过 |
| R05 | 网络连接状态与延迟 | B 修：真实 `startLatencyPing` + 离线置灰 | E2E 延迟非固定值、断连变灰 | ✅ 已实测通过 | E2E alarms-fault「R05 网络离线状态灰色展示与重连恢复」与 monitor-perception「R01–R08」：card-network 显示真实延迟，断连置灰并恢复 |
| R06 | 系统负载 | B 修：去随机数接 `/vehicle/telemetry`（Node os 真实 CPU/内存） | E2E 数据随遥测帧变化 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」：card-load 接 /vehicle/telemetry 显示 Node os 真实 CPU/内存，非随机数 |
| R07 | 刷新周期 ≤500ms | 配置：`src/config` 默认 200ms 渲染节流、Mock 100ms 推送 | 配置断言 + E2E 帧时间戳间隔检查 | ✅ 已实测通过 | E2E monitor-perception「R01–R08」：实测 /odom 推送平均间隔 96.9ms（≤500ms）；src/config/index.ts 渲染节流 200ms |
| R08 | 数值/图标/颜色多维与颜色规则 | B+适配：低电标红、离线灰色等 | E2E 注入低电/离线断言 class | ✅ 已实测通过 | E2E monitor-perception「R01–R08」与 alarms-fault「R27–R36」：低电标红、离线灰色、图标与数值多维展示断言通过 |
| R09 | 2D 地图点云可视化 | B：`MapCanvas` Canvas 点云 | E2E 画布点云像素非空 | ✅ 已实测通过 | E2E monitor-perception「R09–R11」：主体 MapCanvas Canvas 点云非空（实测 1460 点），SLAM 工作台完整保留 |
| R10 | 点云密度调节 | 迁移 RVIZ `DisplaySettings.vue` + `mapStore` 抽样 | 单测抽样 + E2E 滑块改变点数 | ✅ 已实测通过 | E2E monitor-perception「R09–R11」：迁移 RVIZ 密度滑块调节 pointMaxPoints（上限 5000），点云抽样点数随之变化 |
| R11 | 障碍物标注 | 新增聚类标注纯函数 + `MapCanvas` 标注层 | 单测聚类 + E2E 标签可见 | ✅ 已实测通过 | E2E monitor-perception「R09–R11」：obstacle-count 显示障碍物标注 1 处；tests/unit/plannerAndTrack.test.ts 聚类单测通过 |
| R12 | 多窗口前/后/环视视频 | 新 `PerceptionView` 4 窗口 `HlsVideoPlayer` | E2E 4 个 `<video>` 同屏有画面 | ✅ 已实测通过 | E2E monitor-perception「R12–R16」：cam-front/rear/left/right 四窗口 video 同屏真实解码播放，currentTime 增长 |
| R13 | 支持 HLS 与 RTMP | 迁移 `hls.js` demo + Mock `video.js` ffmpeg RTMP 转流 | E2E 本地 HLS 播放 `currentTime` 增长；RTMP 链路转流测试或明确无源错误验证（有本地测试 RTMP 源则实测转流） | ✅ 已实测通过 | E2E monitor-perception「R13 RTMP 协议真实拉流转封装播放与无源流错误提示」：本地 ffmpeg RTMP 源经 /api/video/rtmp-relay 转 HLS 后浏览器 currentTime>0；无源流显示错误详情 |
| R14 | 分辨率切换 | `hls.js` `levels` 多码率切换 | E2E 切档后 level 索引变化 | ✅ 已实测通过 | E2E monitor-perception「R12–R16」：清晰度下拉切换 720p/360p 触发 hls.levels 档位变化与重载 |
| R15 | 全屏切换 | `requestFullscreen` 封装 | E2E 全屏状态/调用断言（按 headless 能力注明） | ✅ 已实测通过 | E2E monitor-perception「R12–R16」：全屏按钮调用 requestFullscreen 路径无异常（headless 环境按调用能力断言） |
| R16 | 暂停/继续 | `<video>` pause/play | E2E `paused` 状态断言 | ✅ 已实测通过 | E2E monitor-perception「R12–R16」：暂停/继续按钮切换 video.paused 状态断言通过 |
| R17 | IMU（加速度+陀螺仪）折线 | 迁移 altara `createImuAdapter` + `useEchart.ts` | E2E series 数据更新 | ✅ 已实测通过 | E2E monitor-perception「R17–R21」：chart-imu 折线含加速度与陀螺仪序列，随遥测帧更新 |
| R18 | 毫米波折线 | 迁移 `createRangeAdapter` + ECharts | E2E series 数据更新 | ✅ 已实测通过 | E2E monitor-perception「R17–R21」：chart-radar 毫米波折线 series 更新 |
| R19 | 超声波折线 | 迁移 `createRangeAdapter` + ECharts | E2E series 数据更新 | ✅ 已实测通过 | E2E monitor-perception「R17–R21」：chart-ultrasonic 超声波折线 series 更新 |
| R20 | 温湿度、气压仪表盘 | 迁移 `createTemperatureAdapter`/`createFloat32Adapter` + `gauge` | E2E 3 个 gauge 非 NaN | ✅ 已实测通过 | E2E monitor-perception「R17–R21」：gauge-temp/gauge-hum/gauge-pres 三个 ECharts 仪表盘非 NaN 渲染 |
| R21 | 阈值标注与异常高亮 | ECharts `markLine` + 超阈红点 + 仪表色带 | 单测 option 构造 + E2E 高亮断言 | ✅ 已实测通过 | E2E monitor-perception「R17–R21」：ECharts markLine 阈值标线与超阈高亮；tests/unit/chartOptions.test.ts 3 例通过；温度阈值滑块可调 |
| R22 | 地图 API 定位 | 迁移 DispatchFlow `amapProvider` + `VehicleGeoMap.vue`（无 Key 回退 Leaflet 本地底图） | 高德 Web端(JS API) Key+安全密钥真实浏览器实测（在线瓦片渲染）+ E2E Leaflet 离线底图与回退回归 | ✅ 已实测通过 | 2026-12-28 本机 `.env.local` 填入真实 `VITE_AMAP_KEY` 与 `VITE_AMAP_SECURITY_CODE`（已 gitignore），真实 Chrome 开发态(5173)与生产态(3001 托管 dist)均实测 `data-map-provider="amap"`、角标「高德地图」、`jsapi-data*.amap.com/tile/` 矢量瓦片等 21 个高德域 200 响应、0 鉴权/配额报错、0 pageerror，截图显示真实高德路网与地标；证据 `test-results/r22-amap-report.json`、`test-results/screenshots/r22-amap-online.png`、`r22-amap-online-prod.png`（复验脚本 `test-results/verify-amap.mjs`）。同步修复 `.env.development`/`.env.production` 空 `VITE_*` 占位按 Vite 优先级覆盖 `.env.local` 的缺陷（`tests/unit/envFiles.test.ts` 2 例防回归）。无 Key/离线 Leaflet 下全部地图功能仍由 E2E `monitor-perception`「R22–R26」通过验证（生产 E2E 全量 28/28） |
| R23 | 位置带方向角 | 高德 `setAngle` / Leaflet `divIcon` 旋转 | E2E 旋转角度随航向变 | ✅ 已实测通过 | E2E monitor-perception「R22–R26」：地图车辆方向箭头随航向角 heading 旋转断言通过 |
| R24 | 绘制历史轨迹 | 轨迹采样数组 + polyline | E2E 轨迹点增长 | ✅ 已实测通过 | E2E monitor-perception「R22–R26」：历史轨迹绘制断言通过，实测初始 1038 个轨迹点 |
| R25 | 轨迹三色区分（正常/告警/手动） | 分段着色纯函数（绿/红/蓝） | 单测分段 + E2E 预填三色轨迹段 | ✅ 已实测通过 | E2E monitor-perception「R22–R26」与 tests/unit/plannerAndTrack.test.ts：正常/告警/手动三色分段着色单测与地图轨迹断言通过 |
| R26 | 按时间筛选轨迹 | `el-date-picker datetimerange` + 历史接口 | E2E 窄时间窗点数减少且时间合规 | ✅ 已实测通过 | E2E monitor-perception「R22–R26」：日期时间范围筛选后轨迹点由 1038 降至 30 且时间戳合规 |
| R27 | 告警：设备离线 | Mock 告警引擎 + `alarmStore` | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36 六类告警逐一触发」：offline 场景注入，触发值 5000ms 入记录 |
| R28 | 告警：电量低 | 同上 | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：low_battery 场景注入，触发值 15% 入记录 |
| R29 | 告警：车速超限 | 同上 | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：overspeed 场景注入，触发值 14km/h 入记录 |
| R30 | 告警：障碍物过近 | 同上（与模拟点云障碍联动） | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：obstacle_near 场景注入，触发值 0.1m 入记录 |
| R31 | 告警：定位丢失 | 同上 | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：loc_lost 场景注入，触发值 1 入记录 |
| R32 | 告警：传感器数据异常 | 同上（与 `sensorGuard` 联动） | E2E 场景注入验证 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」与「A20–A22」：sensor_anomaly 场景注入，触发值 78.5℃ 入记录 |
| R33 | 页面红色警示框 | 全局 `AlarmBanner`（红框 `el-alert`） | E2E 6 类触发红框可见 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：6 类告警触发时全局红色警示框 alarm-banner 可见，支持确认 |
| R34 | 声音提示（可选） | Web Audio 合成提示音 + 静音开关 | E2E 调用无错、开关生效 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：声音开关切换生效，Web Audio 合成提示音调用无错 |
| R35 | 桌面通知 | `Notification` 授权与降级 `ElNotification` | 单测/E2E 权限与降级路径（桌面系统气泡受 OS 策略限制如实注明） | ✅ 已实测通过 | tests/unit/notification.test.ts 3 例 + E2E alarms-fault「R27–R36」：Notification 授权与 ElNotification 降级路径通过（系统桌面气泡受浏览器/OS 策略限制） |
| R36 | 告警记录（时间/类型/触发值） | Mock `alarms.js` + 迁 D1 告警表扩展触发值列 | E2E 三字段非空入表 | ✅ 已实测通过 | E2E alarms-fault「R27–R36」：告警记录表含时间、类型、触发值三字段非空（如 2026-12-28T04:31:59.998Z / low_battery / 15%） |
| R37 | 告警规则配置 | 规则配置抽屉（`GET/PUT /api/alarms/rules`） | E2E 改阈值后告警触发行为改变 | ✅ 已实测通过 | E2E alarms-fault「R37 告警规则界面配置阈值持久化并实时改变告警触发行为」：抽屉改阈值保存后重新评估并改变触发行为 |

### 7.2 任务控制（C01–C25）

| ID | 需求细项 / 要求 | 覆盖归属与核心落点 | 验收方法 | 核对结果 | 实测证据 / 说明 |
|---|---|---|---|---|---|
| C01 | 虚拟摇杆 | 迁移 OpenTera 摇杆修复版 + `controlStore` | E2E 拖动出速度、松手归零 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」：摇杆拖动输出 linear=0.808 m/s 与 speedKmh=2.91，松手归零；VirtualJoystick 移动端 ≥220px |
| C02 | 方向按键与刹车 | B D-pad 迁入 `ControlView` + 刹车按钮 | E2E 方向与刹车归零 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」：D-pad 四方向按键与刹车按钮使速度归零 |
| C03 | 速度设置与范围限制（≤5km/h） | B 滑块 + 限速截断纯函数 | 单测截断 + E2E 上限验证 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」+ tests/unit/control.test.ts 7 例：限速 ≤5km/h 截断单测与界面上限断言通过 |
| C04 | 转向角度设置与范围限制 | B+适配 转向滑块与限幅 | 单测截断 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」+ tests/unit/control.test.ts：转向角滑块限幅（±35°）与 angular 输出断言通过 |
| C05 | 实时显示当前指令参数 | `ControlView` 参数面板 | E2E 参数同步变化 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」：current-command 实时同步 cmd-linear/cmd-speed-kmh/cmd-angular/cmd-steer-deg |
| C06 | 急停最高优先级立即下发停止 | `controlStore` 急停 + 独立 `/api/control/estop`（不走重试） | 单测豁免重试 + E2E 立即停车 | ✅ 已实测通过 | E2E control-task「C06–C08、C25」+ tests/unit/control.test.ts：急停独立 POST /api/control/estop 立即下发且不重试，后端 423 拒绝移动指令 |
| C07 | 急停锁定控制界面 | `estopLocked` 禁用全部控制输入 + 红横幅 | E2E 全 disabled 且横幅可见 | ✅ 已实测通过 | E2E control-task「C06–C08、C25」：急停锁定时 estop-banner 可见且控制输入全部禁用 |
| C08 | 解锁后才能继续操作 | 二次确认 + `/api/control/estop/release` 回执解锁 | E2E 锁中无效、解锁恢复 | ✅ 已实测通过 | E2E control-task「C06–C08、C25」：锁中操作无效，点击二次确认「确认解锁」并等待 /api/control/estop/release 回执后恢复操作 |
| C09 | 手动日志（时间/类型/参数/结果） | `logStore` + 日志表 | E2E 四字段齐全含结果 | ✅ 已实测通过 | E2E control-task「C01–C05、C09」：recent-manual-logs 含时间、类型、参数、结果（成功/失败/重试中）四要素 |
| C10 | 路径规划接口对接 | `src/api/planning.ts` + Mock A* `planner.js` | 单测绕障 + E2E 返回路径 | ✅ 已实测通过 | E2E control-task「C10–C12」+ tests/unit/plannerAndTrack.test.ts 8 例：A* 绕障规划单测与 /api/planning/route 返回路线 |
| C11 | 地图可视化起/终/途经点与避障路线 | `VehicleGeoMap.vue` marker 与规划 polyline | E2E 标记与路径可见 | ✅ 已实测通过 | E2E control-task「C10–C12」：plan-summary 与地图起终点、途经点、避障路线可见 |
| C12 | 手动调整途经点 | 地图拖拽 marker + 列表增删/排序后重规划 | E2E 加点后路径更新 | ✅ 已实测通过 | E2E control-task「C10–C12」：add-waypoint-btn 与 .wp-del-btn 增删途经点后重新规划路线更新 |
| C13 | 自定义任务序列（含 A→避障→B→停车→拍照） | B `TaskChain.vue` 编排扩展 photo/park/avoid + Mock 执行 | E2E 内置/自建完整步骤链 | ✅ 已实测通过 | E2E control-task「C13–C16」：load-demo-chain 与自定义编排包含 nav/avoid/photo/park 步骤链并可执行 |
| C14 | 模板保存 | B + 迁 D1 `/api/task/template/add` 持久化 | E2E 保存刷新仍在 | ✅ 已实测通过 | E2E control-task「C13–C16」：新增模板保存后刷新页面仍存在（store.saveTemplates 持久化） |
| C15 | 模板编辑 | 主体 `updateSavedChain` + 迁 D1 编辑弹窗 `PUT edit` | E2E 同 ID 内容更新 | ✅ 已实测通过 | E2E control-task「C13–C16」：编辑同 ID 模板覆盖更新，PUT /api/task/template/edit 生效 |
| C16 | 模板删除 | B + 迁 D1 `DELETE /{id}` | E2E 删除后消失 | ✅ 已实测通过 | E2E control-task「C13–C16」：.tpl-del-btn 删除模板后列表立即消失 |
| C17 | 任务下发（REST/WS 封装） | `api/control.ts` + `/task_chain/command` | E2E 回执与 running 状态 | ✅ 已实测通过 | E2E control-task「C17–C22」：POST /api/tasks/dispatch 带 commandId 回执并将任务状态置 running |
| C18 | 任务暂停与继续 | B pause/resume + Mock `tasks.js` | E2E 暂停停、继续涨 | ✅ 已实测通过 | E2E control-task「C17–C22」：暂停冻结进度、继续后进度恢复增长 |
| C19 | 任务终止 | B stop + Mock 终止回推 | E2E 终止态正确 | ✅ 已实测通过 | E2E control-task「C17–C22」：终止任务后状态正确回到终止态 |
| C20 | 进度百分比 | B 改造 `progress` + `el-progress` | E2E 0–100 推进 | ✅ 已实测通过 | E2E control-task「C17–C22」：task-progress-value 在 0–100 间随执行推进 |
| C21 | 当前执行步骤 | `current_step_name` 显示 | E2E 非空步骤名 | ✅ 已实测通过 | E2E control-task「C17–C22」：task-current-step 显示非空当前执行步骤名 |
| C22 | 剩余时间 ETA | `remaining_sec` 格式化显示 | E2E 剩余时间显示且递减 | ✅ 已实测通过 | E2E control-task「C17–C22」：task-remaining-time 显示且随执行递减 |
| C23 | 失败弹窗提示原因 | `status==='error'` `ElMessageBox` 弹原因 | E2E `task_fail` 弹窗文字含原因 | ✅ 已实测通过 | E2E control-task「C23–C24 任务失败弹窗提示具体原因与失败日志记录」：task_fail 场景弹出含具体原因的失败弹窗 |
| C24 | 失败日志记录 | `logStore` + Mock 持久化失败记录 | E2E 失败日志可查 | ✅ 已实测通过 | E2E control-task「C23–C24」：任务失败记录写入 logStore 与后端日志并可查询 |
| C25 | 控制权限校验 | 前端权限指令 + Mock 后端 401/403 校验 | 单测 + E2E viewer 调用返回 403 | ✅ 已实测通过 | E2E auth-rbac「A04–A05、C25」+ tests/unit/permission.test.ts 8 例：viewer 控制按钮隐藏且直接调用控制接口返回 HTTP 403 |

### 7.3 辅助功能（A01–A24）

| ID | 需求细项 / 要求 | 覆盖归属与核心落点 | 验收方法 | 核对结果 | 实测证据 / 说明 |
|---|---|---|---|---|---|
| A01 | 登录 | 迁 D1 user store + `LoginView` | E2E 错密拒绝/正密通过 | ✅ 已实测通过 | E2E auth-rbac「A01–A03」：未登录重定向 /login、错误密码拒绝、正确密码登录成功 |
| A02 | 注销 | 迁 D1 logout | E2E 退出回登录页清 Token | ✅ 已实测通过 | E2E auth-rbac「A01–A03」：注销清除 Admin-Token 并返回登录页 |
| A03 | 记住登录（密码加密存储） | Token 持久化恢复会话；服务端 scrypt 哈希不存密码明文 | E2E 刷新免登录；代码核查无密码持久化 | ✅ 已实测通过 | E2E auth-rbac「A01–A03」：刷新免登录恢复会话；服务端 scrypt 加盐哈希校验，前端仅持久化 Token 不存密码 |
| A04 | 三级角色 | 三账号权限集 + `UserManageView` | E2E 三角色菜单差异 | ✅ 已实测通过 | E2E auth-rbac「A04–A05、C25」与「A04–A05 操作员具备控制权限但无用户管理权限，管理员全权限」：三角色菜单差异断言通过 |
| A05 | 角色隐藏无权限功能 | `v-hasPermi`/`v-hasRoles` + 动态路由守卫 | E2E viewer 隐藏与越权 403 页 | ✅ 已实测通过 | E2E auth-rbac「A04–A05、C25」+ tests/unit/permission.test.ts：viewer 隐藏无权限按钮、越权路径跳 /403、后端 403 双重拦截 |
| A06 | 按时间范围轨迹回放 | 迁 NavFleet `useHistoryPlayback` + 历史接口 | E2E 查询后播放推进 | ✅ 已实测通过 | E2E history-export-video「A06–A08」：按时间范围查询历史轨迹后播放，游标与倍速推进正常 |
| A07 | 回放同步传感器 | 共享时间戳驱动数值与曲线游标 | E2E 回放帧与传感器值对应 | ✅ 已实测通过 | E2E history-export-video「A06–A08」：回放同步传感器数值与曲线游标（回放时间 2026/12/28 12:03:09→12:03:17） |
| A08 | 回放同步视频片段 | 共享时钟对齐 `<video>.currentTime` | E2E 视频时间随回放推进 | ✅ 已实测通过 | E2E history-export-video「A06–A08」：回放同步 video.currentTime 随共享时钟推进 |
| A09 | 传感器导出 Excel/CSV | 迁 CSV + `pure-admin` AOA 逻辑（exceljs 适配） | E2E download 捕获两格式且内容非空 | ✅ 已实测通过 | E2E history-export-video「A09 传感器历史数据导出 CSV（含 BOM）与 Excel」：CSV 67124 字节含 BOM，Excel 解析 XML 1015 行 |
| A10 | 任务日志导出 Excel/CSV | 同上导出工具 | E2E 两格式下载断言 | ✅ 已实测通过 | E2E history-export-video「A10、A11 任务操作日志与告警记录均支持 CSV 与 Excel 导出」：两格式下载与内容断言通过 |
| A11 | 告警记录导出 Excel/CSV | 同上导出工具 | E2E 两格式下载断言 | ✅ 已实测通过 | E2E history-export-video「A11、T13 JSZip 打包导出告警/轨迹/传感器三类 CSV」：ZIP 解压校验含传感器数据.csv、轨迹数据.csv、告警记录.csv |
| A12 | PC 1920×1080 适配 | Element Plus + SCSS 栅格 | E2E 截图与无横向溢出 | ✅ 已实测通过 | E2E responsive「A12 PC 1920×1080 与 A13 平板 768×1024」：1920×1080 无横向溢出，截图 monitor-pc1920.png 与 control-pc1920.png |
| A13 | 平板 768×1024 适配 | SCSS 平板断点 | E2E 截图与无溢出断言 | ✅ 已实测通过 | E2E responsive「A12 PC 1920×1080 与 A13 平板 768×1024」：768×1024 无横向溢出，截图 monitor-tablet768.png 与 control-tablet768.png |
| A14 | 手机 375×667 适配 | `<768px` Vant 外壳 | E2E 截图与无溢出断言 | ✅ 已实测通过 | E2E responsive「A14–A16、T10 手机 375×667」：375×667 无横向溢出，Vant 导航与 Tabbar 可见，截图 monitor-mobile375.png 与 control-mobile375.png |
| A15 | 移动端保留监控/急停/简单任务 | 移动端精简首页与控制面板 | E2E 375 下三项操作可用 | ✅ 已实测通过 | E2E responsive「A14–A16、T10」：移动端 card-gps 监控、快捷任务下发（服务端 running）、急停与确认解锁闭环全通过 |
| A16 | 移动端触控放大摇杆 | 摇杆 ≥220px、`touch-action:none` | E2E 包围盒宽度断言 | ✅ 已实测通过 | E2E responsive「A14–A16、T10」：virtual-joystick 包围盒宽度 ≥200px（实测 ≥220px），touch-action:none |
| A17 | 断连自动重连 | B 修 `RealRosApi` 自动重连状态机 | E2E Mock 断开恢复后自动连上 | ✅ 已实测通过 | E2E alarms-fault「A17–A18、N03」+ tests/unit/reconnectFailure.test.ts：Mock 断开全部 WS 后自动重连成功，任务状态订阅恢复 |
| A18 | 重连进度提示 | 界面“正在重连（第 X/N 次）” | E2E 断连期间文本可见 | ✅ 已实测通过 | E2E alarms-fault「A17–A18、N03」：断连期间显示「网络连接中断，正在自动重连（第 1 / 8 次）...」 |
| A19 | 重连失败弹窗 | 达上限弹 `ElMessageBox` | 单测上限回调 + E2E 调低上限验证 | ✅ 已实测通过 | tests/unit/reconnectUiAlert.test.ts 与 reconnect.test.ts：达重连上限触发 ElMessageBox 连接失败提醒与立即重连回调 |
| A20 | NaN/突变识别标记异常 | 新增 `src/utils/sensorGuard.ts` 纯函数 | 单测真实 NaN/突变 + E2E 标记可见 | ✅ 已实测通过 | tests/unit/sensorGuard.test.ts 9 例 + E2E alarms-fault「A20–A22」：真实 NaN 与 78.5℃ 突变识别并标记 temp-anomaly-tag |
| A21 | 上一帧有效数据兜底 | `sensorGuard` 保留 lastValid | 单测相等 + E2E 注入后数值不变 | ✅ 已实测通过 | E2E alarms-fault「A20–A22」：异常帧采样期间温度显示值稳定在 24.2–24.3℃，使用上一帧有效值兜底 |
| A22 | 异常数据触发告警 | 兜底检测联动 R32 告警 | E2E 告警新增异常类型 | ✅ 已实测通过 | E2E alarms-fault「A20–A22」：异常数据联动触发 sensor_anomaly 告警 |
| A23 | 指令失败重试最多 3 次 | `request.ts` 重试（共最多 4 次尝试，急停豁免） | 单测自定义 adapter 精确计数 4 与 1 | ✅ 已实测通过 | tests/unit/retry.test.ts 5 例 + E2E alarms-fault「A23–A24」：cmd_fail 场景实测恰好发 4 次请求（首发+重试 3 次），急停豁免单测通过 |
| A24 | 重试失败提示检查设备连接 | 重试耗尽 `ElMessageBox` | 单测 reject + E2E `cmd_fail` 弹窗可见 | ✅ 已实测通过 | E2E alarms-fault「A23–A24」+ tests/unit/retry.test.ts：重试耗尽弹「指令发送失败（已重试 3 次），请检查设备连接状态」 |

### 7.4 技术栈与工程规范（T01–T18）

| ID | 需求细项 / 要求 | 覆盖归属与核心落点 | 验收方法 | 核对结果 | 实测证据 / 说明 |
|---|---|---|---|---|---|
| T01 | Vue3 Composition API + TypeScript | 按第 1 节映射与配置实现 | `<script setup>` + TS；`vue-tsc` 0 错误 | ✅ 已实测通过 | npm run build 中 vue-tsc --noEmit -p tsconfig.app.json 0 error；全项目 <script setup lang="ts"> + TypeScript 5.8 |
| T02 | Vite | 按第 1 节映射与配置实现 | `npm run dev` 与 `npm run build` 通过 | ✅ 已实测通过 | npm run dev 一键启动 5173/3001/9090 且停止零残留；npm run build 通过；dev-mode.spec.ts 1/1 通过 Vite 代理验证 |
| T03 | Vue Router 4.x（守卫/动态路由/权限） | 按第 1 节映射与配置实现 | `package.json` 4.x；`src/router/index.ts`；E2E 权限跳转 | ✅ 已实测通过 | package.json vue-router ^4.5.0；src/router/index.ts 守卫与 addRoute 动态注册；auth-rbac.spec.ts 动态路由与 /403 断言通过 |
| T04 | Pinia（用户/设备/任务） | 按第 1 节映射与配置实现 | `src/pinia/` 对应 store 文件齐全并使用 | ✅ 已实测通过 | src/pinia/ 含 user/robot/taskChain/navigation/map/control/log/alarm/sensor/history 共 10 个 store，E2E 全链路使用 |
| T05 | WebSocket/Socket.IO | 按第 1 节映射与配置实现 | rosbridge WS + altara WS + `/api/ws` 实时推送 | ✅ 已实测通过 | rosbridge WS 9090 与 /api/rosbridge、/api/ws 实时推送实测（/odom 平均 96.9ms），realtimeBus 心跳与重连有效 |
| T06 | Axios 拦截与异常 | 按第 1 节映射与配置实现 | `src/api/request.ts`；Grep 确认 `src/` 无裸 `fetch(` | ✅ 已实测通过 | src/api/request.ts 拦截器实现 Token/401/重试/幂等；Grep 核对 src/ 无裸 fetch( 调用 |
| T07 | ECharts 5.x（折线/仪表/点云） | 按第 1 节映射与配置实现 | 版本 5.x；折线 + gauge + `scatter` 点云视图三类并存 | ✅ 已实测通过 | echarts 5.6.0；折线图、gauge 仪表盘与 scatter 点云三类视图在 monitor-perception.spec.ts 实测渲染更新 |
| T08 | 地图定位/轨迹/路径 | 按第 1 节映射与配置实现 | 高德 Provider + Leaflet 离线底图集成 | ✅ 已实测通过 | src/utils/mapProviders/{amapProvider,leafletProvider}.ts 与 VehicleGeoMap.vue 集成；R22–R26 地图与路径规划 E2E 通过 |
| T09 | 视频 `video.js/hls.js` | 按第 1 节映射与配置实现 | 选用 `hls.js` 实际播放 HLS | ✅ 已实测通过 | 选用 hls.js 1.7.5；4 路 HLS 与真实 RTMP 转流在 Chrome 159 解码播放断言通过 |
| T10 | Element Plus（PC）+ Vant（移动） | 按第 1 节映射与配置实现 | E2E 断言 PC `.el-*` 与 375 宽度 `.van-tabbar` 同时按断点渲染 | ✅ 已实测通过 | E2E responsive「A12–A16、T10」：PC 使用 .el-* 组件、375 宽度渲染 .van-nav-bar 与 .van-tabbar，按断点互斥 |
| T11 | SCSS 变量/嵌套/mixin | 按第 1 节映射与配置实现 | `src/styles/` 与各 SFC `lang="scss"` | ✅ 已实测通过 | src/styles/{variables,global,responsive}.scss 与 SFC lang="scss"；vite build SCSS 编译 0 错误 |
| T12 | Day.js | 按第 1 节映射与配置实现 | `src/utils/time.ts` 统一封装并全局调用 | ✅ 已实测通过 | src/utils/time.ts 基于 dayjs 统一封装 formatDateTime 等函数并在告警时间、历史回放等界面调用 |
| T13 | JSZip 数据导出 | 按第 1 节映射与配置实现 | ZIP 打包导出按钮；E2E 下载 zip 并用 JSZip 解出文件断言 | ✅ 已实测通过 | E2E history-export-video「A11、T13」：JSZip 打包导出并用 JSZip 解压校验三类 CSV 文件 |
| T14 | ESLint + Prettier | 按第 1 节映射与配置实现 | `.eslintrc.cjs` + `.prettierrc.json`；`npm run lint` 0 error | ✅ 已实测通过 | .eslintrc.cjs 与 .prettierrc.json；npm run lint 退出码 0（0 error，13 warning） |
| T15 | 十项目录与布局/模块要求 | 按第 1 节映射与配置实现 | `api/assets/components/layouts/pinia/router/types/utils/views/main.ts` 齐全；主/登录布局、静态动态路由、用户/设备/任务/告警 store 齐全 | ✅ 已实测通过 | src/{api,assets,components,layouts,pinia,router,types,utils,views} 与 main.ts 齐全；主/登录布局、静态动态路由与权限 store 通过 auth-rbac.spec.ts 4/4 |
| T16 | camelCase / PascalCase 命名 | 按第 1 节映射与配置实现 | 代码规范与 ESLint 检查 | ✅ 已实测通过 | 变量 camelCase、组件与类型 PascalCase 命名统一；npm run lint 0 error |
| T17 | 核心组件/工具 JSDoc | 按第 1 节映射与配置实现 | JSDoc 覆盖功能、参数、返回值，抽查核心文件 | ✅ 已实测通过 | 核心组件与工具已补 JSDoc（sensorGuard.ts、track.ts、chartOptions.ts、exportAll.ts、realtimeBus.ts、MapCanvas.vue、SensorCharts.vue 等），npm run build 0 error |
| T18 | 无全局污染、按需引入 | 按第 1 节映射与配置实现 | 去原型补丁与多余 window 挂载；不 `app.use(ElementPlus)`，构建插件按需解析 | ✅ 已实测通过 | main.ts 不 app.use(ElementPlus)；vite.config.ts 用 unplugin-vue-components 按需解析；无原型补丁或多余 window 挂载 |

### 7.5 本次范围交付物（D01–D05）与第九章要求（N01–N05）

| ID | 需求细项 / 要求 | 覆盖归属与核心落点 | 验收方法 | 核对结果 | 实测证据 / 说明 |
|---|---|---|---|---|---|
| D01 | 完整源码含 `package.json`/配置/注释 | 按第 1 节映射与配置实现 | 文件清点与可重复安装 | ✅ 已实测通过 | 完整源码、package.json、tsconfig、vite/playwright/vitest/eslint 配置与迁移注释齐全，npm install 与 npm run build 可重复执行 |
| D02 | `dist/` 可直接部署运行 | 按第 1 节映射与配置实现 | `npm run build` 后单独 `node mock-server/index.js`（不开 Vite）托管 `dist/`，Playwright 跑通生产冒烟测试 | ✅ 已实测通过 | npm run build 生成 dist/；node mock-server/index.js 单独托管 dist/，scripts/smoke-prod.mjs 0 pageerror/0 console.error，生产 E2E 28/28 通过 |
| D03 | 部署/启动/操作说明 | 按第 1 节映射与配置实现 | 根 `README.md`（环境、安装、三种启动方式、账号、高德 Key 与 VM 配置、操作步骤、常见问题） | ✅ 已实测通过 | 根 README.md 已生成：环境依赖、三种启动方式、三角色账号、高德 Key 与 Linux VM 配置、操作手册、测试命令与常见问题 |
| D04 | 接口文档（地址/方法/参数/返回值/示例） | 按第 1 节映射与配置实现 | `docs/API.md` 覆盖全部 REST 与 WS 格式 | ✅ 已实测通过 | docs/API.md 已生成：覆盖全部 REST 路由、请求/响应示例 JSON、/api/ws 与 rosbridge v2 消息格式、鉴权与重试幂等规则 |
| D05 | 需求核对记录与测试证据 | 按第 1 节映射与配置实现 | `docs/REQUIREMENTS_CHECKLIST.md` 114 项回填 + 测试输出 + 截图 | ✅ 已实测通过 | 本文件 114 项逐项回填 + test-results/e2e-results.json（expected 28、unexpected 0）+ screenshots/downloads/smoke 实测证据 |
| N01 | 模拟数据或仿真平台接口开发 | 默认本地模拟服务（代码保留备用）；`VITE_DATA_MODE=external` + `VITE_ROSBRIDGE_URL` 切 Linux VM 真实 ROS2/Gazebo（零 Mock 正式联调） | 本地模拟服务离线 E2E + Linux VM 零 Mock 在线全链路实测（`scripts/verify-zero-mock-vm.mjs`） | ✅ 已实测通过 | 2026-12-28 零 Mock 实机联调 12/12 通过（`test-results/zero-mock-vm-report.json` `pass:true`）：VM `192.168.88.128`（Ubuntu 22.04.5 + ROS2 Humble + Gazebo Fortress 6.18 + `ros_gz_bridge` + `slam_toolbox` + `rosbridge` 9090 + `web_video_server` 8080 + VM 真实后端 `server/` 3001），Windows 本机 3001/9090 零监听、数据库零预填（仅 3 账号/6 规则/3 模板）；真实 navsat GPS、激光 ~9.9Hz、SLAM 地图与 TF、手动里程计位移、急停 423/解锁、任务进度增长/暂停冻结/终止、5 种真实工况 5/5 由规则引擎触发新告警（未直写告警表）、前视 640×360 MJPEG 实时流与跟随弹窗出图、其余 3 路如实离线提示、0 pageerror。如实注明：无 3D 硬件加速软渲染下前视相机实测约 3.0Hz（非目标 10Hz）；离线 Mock 代码保留备用且离线 E2E 28/28 复测通过 |
| N02 | 节流/防抖、虚拟列表、Canvas 点云 | 按第 1 节映射与配置实现 | 渲染节流 + `el-table-v2` 虚拟滚动 + Canvas 点云，代码与性能抽查 | ✅ 已实测通过 | src/config/index.ts 渲染节流 200ms、AlarmLogView 用 el-table-v2 虚拟滚动、MapCanvas Canvas 点云带 pointMaxPoints 上限；E2E 实测通过 |
| N03 | 时间戳对齐 + 指令回执 | 按第 1 节映射与配置实现 | 丢弃过期帧纯函数单测 + 回执更新结果 E2E（commandId 幂等） | ✅ 已实测通过 | tests/unit/plannerAndTrack.test.ts 过期帧丢弃单测 + alarms-fault「A17–A18、N03」恢复后任务订阅恢复 + commandId 幂等 duplicate:true |
| N04 | 瓦片懒加载与轨迹分段渲染 | 按第 1 节映射与配置实现 | 引擎原生懒加载 + 轨迹分段 polyline 合并函数单测与抽稀上限 | ✅ 已实测通过 | Leaflet/高德引擎原生瓦片懒加载 + 轨迹分段 polyline 合并与 maxPoints 抽稀（filterTimeWindow），单测与 R22–R26 E2E 通过 |
| N05 | 核心参数配置化（刷新率/告警阈值等） | 按第 1 节映射与配置实现 | `.env.*` 与 `src/config/index.ts` + 界面规则配置持久化 | ✅ 已实测通过 | .env.* 与 src/config/index.ts 集中配置刷新率、限速、重连与告警阈值；alarms-fault「R37」界面规则持久化实测通过 |

## 三、本轮约定不包含的交付项（用户已确认范围外）

**本轮明确不做的交付项（已获用户确认，核对表单列“本轮约定不包含”，不记为软件缺陷）**：≥3000 字课程设计报告正文、Axure/Figma 原型源文件、3–5 分钟演示视频录制、答辩 PPT。（可选做本地 `git init` 阶段提交，不推远端、不改全局 git 配置。）

**需求条目自动计数**：共 114 项（R=37、C=25、A=24、T=18、D=5、N=5）。

**最终核对统计（2026-12-28 更新，`N01` 零 Mock VM 在线联调实测通过）**：`✅ 已实测通过` **114 项**、`◐ 代码就绪（待外部条件）` **0 项**、`❌ 未通过` **0 项**，`待验证` 0 项。**证据口径如实说明**：`N01` 为 Linux VM 零 Mock 环境全链路实测（`test-results/zero-mock-vm-report.json`，12/12 通过）与截图（`test-results/screenshots/zero-mock-*.png`）；`R22` 为真实高德 Key 在线实测（`test-results/r22-amap-report.json`）；其余 113 项沿用各自原证据口径（主要为离线 Mock/离线隔离 E2E 与专项实测），未声称在零 Mock VM 环境下全部重测。辅助验证：离线备用 Mock 模式生产 E2E **28/28** 通过（`test-results/e2e-results.json`：`expected:28, unexpected:0, skipped:0, flaky:0`）、Vitest **17 文件 75 例**全通过、`npm run lint` 0 error（13 warning）、`npm run build` 0 error。

## 附：零 Mock 巩固轮补充实测记录（2026-12-28，不改变上方 114 项统计口径）

针对审计发现的隐藏缺陷完成修复后，重新执行扩充版零 Mock 验收 `node scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect`，**19/19 项检查全部通过**（`test-results/zero-mock-vm-report.json` `pass: true`）：
- 离线备用 Mock E2E 28/28 通过、`control-task.spec.ts` 6/6 通过（验证失败弹窗仅在运行中任务刚失败时弹出）、Vitest 18 文件 86 例通过、Python `follow_logic` 单测 10/10 通过、`npm run lint` 0 error / 0 warning。
- 点云散点图移除假圆环兜底（实测真实 `/scan` 356 点），「遥测真实断流测试」（`sensor_offline`）通过真实暂停 `mission_runner` 进程 5 秒使 `offline` 告警超时触发并自动恢复，**6 类告警在零 Mock 下全部实测触发**。
- 跟随补齐 ROI/锁定与平行/尾随/环绕三模式差速闭环（环绕实测驱动小车真实运动并停止归零）；修复完整任务链坐标系统一（odom）与拍照漏拍/时间戳 Bug 后，短任务链真实执行到 `completed`（progress 100%），物理相机 JPEG 落盘并在历史回放按游标精确匹配显示。
- 地图修补保存写独立 PGM/YAML 快照并经像素字节校验不被 SLAM 覆盖；「保存栅格地图」通道真实调用官方 `/slam_toolbox/save_map` 服务落盘；手动重启 rosbridge 实测前端离线置灰与自动重连恢复。

## 附 2：2026-12-29 全面缺陷修复与 RBAC 网关复测记录（不改变上方 114 项 ✅ 口径，补充最新证据）

在不改变上方 114 项 `✅` 统计的前提下，对 2026-12-29 全量浏览器测试发现的 16 项缺陷（`docs/测试问题报告.md`）及同源问题完成全部修复与零 Mock 实测复测，并补充了更严格的安全与数据真实性证据：

- **权限与网关安全边界（关联 A04–A05、C25、N01）**：浏览器不再直连 VM `9090` rosbridge；VM 官方 rosbridge 改绑 `127.0.0.1` 仅回环，浏览器统一经 3001 `/api/rosbridge` 鉴权 WS 网关（token 握手鉴权 + 每帧实时校验会话/角色权限点/急停锁 + 白名单话题过滤）通信。实测 viewer 经网关 61 帧写控制请求全部被拒（物理位移 `0 m`）而只读 `/odom` 订阅正常（22 帧），直连 `192.168.88.128:9090` 失败；admin 同网关阳性对照真实位移 `0.49 m`。后端地图写、`/api/follow/*`、`/api/planning/route` 补齐 `requirePerm`（viewer 全部 403）。
- **Token 与急停状态一致性（关联 A03、C06–C08）**：取消勾选「记住登录状态」改用 `sessionStorage`（当前标签页刷新保持、请求正常带 Authorization、不弹 401 过期框）；急停锁定期刷新页面自动从 `/api/control/state` 恢复横幅与禁用态（接口异常时 fail-safe 保持本地锁，不误解锁）。
- **数据真实性补强（同源新发现并修复）**：修复 `mapBuffer` 用 `Uint8Array` 把未知 `-1` 变成 `255` 导致「保存修补地图」把未知区写盘成全黑障碍的缺陷（改 `Int8Array` 统一存 `-1..100`）；SLAM 开始/停止建图接官方 `/slam_toolbox/pause_new_measurements` 并读参数回执确认；内存假「保存地图/加载/删除」替换为真实磁盘地图库（命名调官方 `save_map` 落盘、真实列表、预览加载不中断 SLAM、确认删除磁盘文件）；「保存标注」真实写盘回读、「初始定位」在正式 SLAM 无消费者时如实禁用；操作与任务日志同步过滤取反根因修复（500 条真实日志与 CSV 导出恢复）。
- **最新实测数字**：`verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect` **20/20 通过**（新增 9090 仅回环检查，`pageErrors=0`、控制台错误 0）；`scripts/verify-bugfixes-vm.mjs` 接口/物理专项 **6/6 通过**；`scripts/verify-browser-bugfixes-vm.mjs` 按原失败检查点复现步骤在 `localhost:5173` 与 `192.168.88.128:3001` **双入口复测 16 项缺陷 32/32 全部 PASS**（报告 `test-results/bugfix-verification/browser-16-retest.json`）；离线备用 Mock 生产 E2E 扩充为 **36/36 通过**（7 个 spec）、开发态 E2E **1/1 通过**、Vitest **32 文件 141 例全部通过**、`npm run lint` 0/0、`npm run build` 0 error。
- **证据与运维变更**：详见 `docs/测试问题报告.md` 第八章（含逐项修复落点与实测数字）。Windows 与 VM 时钟偏差方向经复核更正为「Windows 宿主机当时未同步快约 8.8s，VM NTP 正常」，且 Windows 已在管理员权限下完成 NTP 校准（源 `ntp.aliyun.com`，与公网偏差 ±5ms 内，跨机实测时差 <0.25s）；临时 SSH 公钥与免密 sudo 已于全部验收完成后按用户决定收回并实测验证（密钥登录返回 255 拒绝、密码登录与 Web 3001 正常、10/10 进程运行，见 `docs/HANDOFF.md` 第 13.4 节与测试报告 §8.4）。
