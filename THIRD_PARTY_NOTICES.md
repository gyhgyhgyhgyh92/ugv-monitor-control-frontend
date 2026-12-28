# 第三方开源许可证与迁移来源声明

本项目以 `xingyiaaaa/SparkCarWeb`（Apache-2.0，固定 commit `09c71be5842ed98e12df0a1268dc201fe19cf791`，许可证原文见 `licenses/SparkCarWeb-LICENSE.txt`）为主体，直接迁移下列 8 个合规开源项目的对应模块并按课程设计需求做最小适配。

**最终分发许可证**：依据用户授权，本项目整体以 **GNU General Public License v3.0（GPL-3.0-only）** 分发；根 `LICENSE` 为 GPLv3 官方全文，`package.json` 中 `"license": "GPL-3.0-only"`。各上游 LICENSE 原文完整保留在 `licenses/`，迁移文件的 `Source:` / `License:` 头注释记录原仓库、固定 commit、原路径与许可证。

## 一、主体项目

| 项目 | 固定 Commit | 许可证 | 原文 | 本项目使用方式 |
|---|---|---|---|---|
| [xingyiaaaa/SparkCarWeb](https://github.com/xingyiaaaa/SparkCarWeb) | `09c71be5842ed98e12df0a1268dc201fe19cf791` | Apache-2.0 | `licenses/SparkCarWeb-LICENSE.txt` | 主体 SLAM 画布、点云、实时状态与任务链编排；修复缺陷并整合进 `src/layouts`、`src/router`、`src/pinia`、`src/views` 规范目录 |

## 二、直接迁移的供体项目

### LeonDev1024/opentcs-plus-web

- 仓库：https://github.com/LeonDev1024/opentcs-plus-web
- 固定 Commit：`3eb5e75d9805b64e63dec9f056b99933bc66e1ab`（引用 `master`）
- 上游许可证：GPL-3.0（保守按根 LICENSE 认定），原文：`licenses/opentcs-plus-web-LICENSE.txt`
- 迁移与适配：用户 store/Token、权限指令、Axios 拦截片段、告警表与任务模板 CRUD 外壳；URL 加 /api 前缀、改用 Element Plus 与显式 import、对接主体 taskChain。注意：其仓库根 LICENSE 为 GPL-3.0，而包内 package.json 的 license 字段写 MIT，按根 LICENSE 保守认定为 GPL-3.0。
- 本地对应文件（12 处来源注释）：
  - `src/api/alarm.ts` ← `src/api/ops/monitor/index.ts`
  - `src/api/auth.ts` ← `src/api/login.ts`
  - `src/api/request.ts` ← `src/utils/request.ts`
  - `src/api/task/template/index.ts` ← `src/api/task/template/index.ts`
  - `src/api/task/template/types.ts` ← `src/api/task/template/types.ts`
  - `src/components/alarm/AlarmTable.vue` ← `src/views/monitor/alarm/index.vue`
  - `src/components/control/TaskTemplatePanel.vue` ← `src/views/task/template/index.vue`
  - `src/directives/permission/index.ts` ← `src/directive/permission/index.ts`
  - `src/pinia/user.ts` ← `src/store/modules/user.ts`
  - `src/types/auth.ts` ← `src/api/types.ts`
  - `src/utils/auth.ts` ← `src/utils/auth.ts`
  - `src/utils/ruoyi.ts` ← `src/utils/ruoyi.ts`

### pure-admin/vue-pure-admin

- 仓库：https://github.com/pure-admin/vue-pure-admin
- 固定 Commit：`069131a9c82a717383aade6a7c8b3ea0686d61dd`（引用 `v6.1.0`）
- 上游许可证：MIT，原文：`licenses/vue-pure-admin-LICENSE.txt`
- 迁移与适配：Axios 请求拦截骨架与 Excel AOA 导出逻辑；剥离 token 刷新队列、i18n、加解密与缓存插件，改用 exceljs（MIT）实现导出。
- 本地对应文件（2 处来源注释）：
  - `src/api/request.ts` ← `src/utils/http/index.ts`
  - `src/utils/exportExcel.ts` ← `src/views/able/excel.vue`

### yezhoufan2005/NavFleet

- 仓库：https://github.com/yezhoufan2005/NavFleet
- 固定 Commit：`755c2ec4719a16aedf5417812fb388c76ac7326a`（引用 `main`）
- 上游许可证：MIT，原文：`licenses/NavFleet-LICENSE.txt`
- 迁移与适配：ECharts 5 生命周期组合式函数、历史回放状态机、CSV 转义与下载工具；仅追加 currentTime/seekToTime 以同步传感器与视频。
- 本地对应文件（4 处来源注释）：
  - `src/composables/useEchart.ts` ← `frontend/src/composables/useEchart.ts`
  - `src/composables/useHistoryPlayback.ts` ← `frontend/src/composables/useHistoryPlayback.ts`
  - `src/utils/csv.ts` ← `packages/shared/src/csv.ts`
  - `src/utils/download.ts` ← `frontend/src/views/ReportsView.vue`

### Aplicitywin/DispatchFlow

- 仓库：https://github.com/Aplicitywin/DispatchFlow
- 固定 Commit：`0e5074e20bec0db42cdc205f936ef506d4fdf2d1`（引用 `main`）
- 上游许可证：MIT，原文：`licenses/DispatchFlow-LICENSE.txt`
- 迁移与适配：高德/Leaflet 地图 Provider 工厂、类型定义与回放面板外壳；a-* 换 el-*、移除内部独立定时器，Leaflet 兜底改为本地离线园区底图，无外部瓦片请求。
- 本地对应文件（6 处来源注释）：
  - `src/components/history/TrajectoryReplayPanel.vue` ← `front/src/components/vehicle/TrajectoryReplayPanel.vue`
  - `src/components/map/VehicleGeoMap.vue` ← `front/src/maps/ (地图组件封装参考)`
  - `src/types/map.ts` ← `front/src/maps/types.ts`
  - `src/utils/mapProviders/amapProvider.ts` ← `front/src/maps/amapProvider.ts, front/src/maps/amapAuth.ts`
  - `src/utils/mapProviders/index.ts` ← `front/src/maps/providers/ (Provider 工厂结构参考)`
  - `src/utils/mapProviders/leafletProvider.ts` ← `front/src/maps/providers/LeafletProvider.ts`

### JayaSaiKishanChapparam/altara

- 仓库：https://github.com/JayaSaiKishanChapparam/altara
- 固定 Commit：`36ce675ccf12f839a0cb7f97eee0f7628741e247`（引用 `main`）
- 上游许可证：MIT，原文：`licenses/altara-LICENSE.txt`
- 迁移与适配：rosbridge 指数退避与传感器适配器纯函数、点云模拟与配色纯函数；内联极少量类型定义，不复制 React 组件。
- 本地对应文件（3 处来源注释）：
  - `src/utils/pointCloudSim.ts` ← `packages/av/src/components/LiDARPointCloud.tsx`
  - `src/utils/rosAdapters.ts` ← `packages/ros/src/typed.ts`
  - `src/utils/rosbridgeAdapter.ts` ← `packages/ros/src/rosbridge.ts`

### introlab/opentera-webrtc-teleop-frontend

- 仓库：https://github.com/introlab/opentera-webrtc-teleop-frontend
- 固定 Commit：`eef8bcd0133e080b4ce7ce0bd1dd386f0b1ed2ba`（引用 `main`）
- 上游许可证：Apache-2.0，原文：`licenses/opentera-teleop-LICENSE.txt`
- 迁移与适配：虚拟摇杆组件；改 TS <script setup>，修复半径 clamp、中心坐标、圆角绘制与多点触控，新增 disabled/尺寸 prop 与移动端放大。
- 本地对应文件（1 处来源注释）：
  - `src/components/control/VirtualJoystick.vue` ← `teleop-vue/src/components/Joystick/Joystick.vue`

### lovelyyoshino/RVIZ-RQT-VISUAL

- 仓库：https://github.com/lovelyyoshino/RVIZ-RQT-VISUAL
- 固定 Commit：`efbfc927c196bb4886eb463597a12f95ef51b9a5`（引用 `main`）
- 上游许可证：BSD-3-Clause，原文：`licenses/RVIZ-RQT-VISUAL-LICENSE.txt`
- 迁移与适配：点云参数滑块 DisplaySettings；改 TS <script setup>、裁剪无关 3D 相机项、增加透明度并绑定 mapStore 点云参数。
- 本地对应文件（1 处来源注释）：
  - `src/components/perception/PointCloudSettings.vue` ← `frontend/src/components/RViz/DisplaySettings.vue`

### video-dev/hls.js

- 仓库：https://github.com/video-dev/hls.js
- 固定 Commit：`7d51214f06e4b129cd0a4be8d063d8ab5ce5c722`（引用 `master`）
- 上游许可证：Apache-2.0，原文：`licenses/hls.js-LICENSE.txt`
- 迁移与适配：官方 demo/main.js 的 Hls.isSupported/loadSource/attachMedia/levels/错误恢复契约；迁入 Vue 生命周期并接入清晰度下拉、全屏、暂停、协议切换与 RTMP 转流接口。
- 本地对应文件（2 处来源注释）：
  - `src/api/video.ts` ← `demo/main.js（流媒体源接入契约改编）`
  - `src/components/video/HlsVideoPlayer.vue` ← `demo/main.js`

## 三、合规说明与未采用项

1. **许可证冲突的保守处理**：`LeonDev1024/opentcs-plus-web` 仓库根 `LICENSE` 为 GPL-3.0，其包内 `package.json` 却标注 `MIT`；本项目按更严格的根 LICENSE 认定为 GPL-3.0，并整体采用 GPL-3.0 分发（`licenses/opentcs-plus-web-LICENSE.txt` 保留原文）。
2. **无 LICENSE 项目零复制**：调研中出现的无明确开源许可证项目（如 `AGV_UI`、`wheeltec-panel` 等）未复制任何源码，仅作为需求功能参考。
3. **未采用 `node-media-server`**：曾尝试增量安装该 RTMP 服务依赖但失败；最终改用纯 `ffmpeg -listen 1` 原生 RTMP 输出服务端 + 转封装 HLS（`mock-server/video.js`），不增加新的运行时依赖，亦不将其列入第三方声明。
4. **运行时依赖许可证**：本项目 npm 依赖（Vue 3、TypeScript、Vite、Vue Router 4、Pinia、Element Plus、Vant、ECharts 5、roslib、Axios、hls.js、@amap/amap-jsapi-loader、Leaflet、dayjs、jszip、exceljs、express、ws 等）均为 MIT / Apache-2.0 / BSD 许可；完整依赖树与版本见 `package-lock.json`。

## 四、零 Mock 巩固轮思路与公式参考来源（2026-12-28）

本轮按用户要求先在 GitHub 调研开源方案，遵循「优先借鉴公式与参数思路自行实现、不整文件复制上游源码、不新增运行时依赖」原则：

- **`wandergis/coordtransform`**（MIT，https://github.com/wandergis/coordtransform）：
  - `src/utils/coordTransform.ts` 的 WGS-84 ↔ GCJ-02 数学常数（椭球长半轴与偏心率）与偏移多项式公式移植自该库；文件头保留来源与 MIT 版权说明，许可证原文见 `licenses/coordtransform-MIT-LICENSE.txt`。
- **以下仓库仅作算法思路与参数参考，未复制其源码文件**：
  - `Sara-Esm/ros2-visual-servoing-smc`（MIT，https://github.com/Sara-Esm/ros2-visual-servoing-smc）：归一化横向误差比例转向与感知看门狗丢目标停车的设计思路，对应自研 `vm-gazebo/nodes/follow_logic.py`。
  - `IDMX-017/ros2_coppeliasim_diffdrive`（MIT，https://github.com/IDMX-017/ros2_coppeliasim_diffdrive）：按目标框像素尺寸做纵向距离比例闭环的思路，对应自研 `follow_logic.py` 距离估算与速度控制律。
  - `RobotWebTools/ros3djs`（BSD-3-Clause，https://github.com/RobotWebTools/ros3djs）`src/sensors/LaserScan.js`：LaserScan 极坐标 `x=r*cos(a), y=r*sin(a)` 标准公式参考（角度范围与有效性过滤由本项目现有逻辑实现），对应 `src/utils/pointCloudParser.ts` 的 `laserScanToMapPoints`。
  - 进程心跳看门狗与超时检测思想参考 `ros/diagnostics`（BSD-3-Clause，`FrequencyStatus` 频率窗口超时思想），由本项目 `server/stateStore.js` 与 `server/alarmEngine.js` 自行实现；地图快照冲突处理参考官方 `slam_toolbox` `save_map` 服务与 Nav2 独立图层思路，未引入新进程或复制源码。

## 五、交付物制作管线与文档工具的第三方来源声明

本节所列工具仅用于课程交付物（演示视频、DOCX/PDF、PPTX、原型）的生成与制作，**不进入前端或后端运行时依赖**：

- **分章演示视频框架迁移：`wetlink/demo-video-skill`**（MIT，https://github.com/wetlink/demo-video-skill）
  - 固定 Commit：`0f5c16b7e2d99d2c615acea1ac64a689bf9f3dc5`；许可证原文：`licenses/demo-video-skill-LICENSE.txt`（MIT, Copyright (c) 2026 wetlink）。
  - 迁移与适配文件（文件头均保留来源、`Commit` 与 `License` 注释）：
    - `scripts/demo-video/record.mjs` ← `templates/record.mjs`（分章独立 context 录制 webm、视觉光标 `mark("ready")` 裁切锚点；适配 `channel:'chrome'`、零 Mock RBAC 登录存储态、逐步骤真实墙钟时间戳记录与失败快速终止 + 急停兜底释放）。
    - `scripts/demo-video/helpers.mjs` ← `templates/record.mjs` 中 `installCursor`/`__vcGlide`/`__vcRipple`（页面内 rAF 补间与点击波纹；增加按页面隔离坐标、按下态反馈、`getBoundingClientRect` 即时取值防无限动画死等、激光净空与 ROS 读取工具）。
    - `scripts/demo-video/build.mjs` ← `templates/build.mjs`（分段 ffmpeg 编码、`adelay` 混音、`-loop 1` 透明 PNG 字幕 overlay、纯 lavfi 合成 BGM 与 `sidechaincompress` 人声闪避参数；改为逐句时间戳混音、分段内一次烧字幕与终混 `-c:v copy` 免二次压画质）。
    - `scripts/demo-video/narration.mjs`、`scripts/demo-video/tts.mjs` ← `templates/narration.mjs`、`templates/tts.mjs` 的分镜与 TTS 结构参考（旁白文案按任务书四段全部重写，TTS 改为逐句合成 + 哈希缓存 + `atempo` 后处理与实测时长落盘）。
- **中文语音旁白合成工具：`edge-tts` 7.4.3**（rany2/edge-tts，https://github.com/rany2/edge-tts）
  - 上游许可证：`LGPL-3.0-only AND MIT`（包内 `LICENSE` 声明），原文：`licenses/edge-tts-LICENSE.txt`。
  - 使用方式：仅作为开发期外部命令行工具（`python -m edge_tts` 子进程）合成中文 MP3 旁白音频，安装隔离在本地 `test-results/tools/pydeps/`（已被 `.gitignore` 忽略）；不修改其源码、不打包进应用、不新增 npm/pip 运行时依赖。
- **离线文档与幻灯片生成工具（开发期生成工具，MIT）**：`docx`（docx-js，MIT）、`pptxgenjs`（MIT）用于离线生成课程设计报告与答辩 PPT 的 `.docx`/`.pptx` 文件；其许可证随各自 npm 包附带，不写入 `package.json` 生产依赖（安装于 `test-results/tools/docgen/`）。
- **思路参考（未复制源码）**：车端任务链恢复与航点导航设计参考官方 `Nav2`（Apache-2.0，`nav2_behaviortree` 恢复行为树思想，本仓库自研车端 `mission_runner_node.py` 未引入完整 Nav2）；多传感器融合定位演进路线参考 `robot_localization`（BSD-3-Clause，https://github.com/cra-ros-pkg/robot_localization，本仓库当前定位采用自研 GNSS 杆臂补偿 + IMU 航向融合 `server/geoPose.js` 与 `vm-gazebo/nodes/geo_pose.py`，未引入其代码）。
