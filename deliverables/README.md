# 课程设计交付物总说明与验收索引

项目题目：**无人车实时监控与任务控制前端系统设计与实现**  
正式运行入口（Linux VM 零 Mock 真实后端）：**http://192.168.88.128:3001**  
演示账号：管理员 `admin / admin123`、操作员 `operator / operator123`、查看员 `viewer / viewer123`  
前端技术栈：Vue 3.5 + TypeScript 5.8 + Vite 6 + Pinia 3 + Vue Router 4（动态路由守卫）+ Element Plus / Vant + ECharts 5 + 高德/Leaflet 地图 + roslib/WebSocket；后端 Node 22 + Express 4 + 内置 `node:sqlite`（WAL，8 张表）+ `ws`；仿真环境 Ubuntu 22.04 + ROS2 Humble + Gazebo Fortress 6.18 + `slam_toolbox` + 官方 `rosbridge`（9090）+ `web_video_server`（8080）。

---

## 一、提交前仅剩的两项人工动作（其余均已完成并落盘）

1. **填写个人信息（按你的选择全部用下划线留空）**：
   - 打开 `课程设计报告-无人车实时监控与任务控制前端系统.docx`：在封面填写姓名/学号/专业班级/指导教师，在目录前的「4 人小组分工表」填入 4 位成员姓名与学号（分工内容已按 4 个模块写好）。
   - 打开 `答辩PPT-无人车实时监控与任务控制前端系统.pptx`：在第 1 页封面横线处填写 4 位成员姓名、汇报人、学号、专业班级与指导教师。
   - 说明：任务书第九章写「建议 2–3 人一组」（建议性表述），本套报告分工表按你在需求确认时明确选择的 **4 人分工** 编写；学时填 **32 学时**。
2. **若老师严格只收 `.fig` 后缀的原型文件**（可选，视老师口径而定）：
   - 按 `prototype/figma-plugin/README-如何生成原生fig.md` 中的 4 步（Figma 内 `Plugins → Development → Import plugin from manifest…` 选 `manifest.json` → 运行插件生成 13 个原生 Frame 与跳转连线 → `File → Save local copy…` 导出 `.fig`），30 秒即可得到 Figma 原生可编辑 `.fig` 文件。
   - 若不要求 `.fig` 后缀，`prototype/原型设计.drawio`、`prototype/index.html`（可点击跳转）、`prototype/svg/*.svg`（13 张矢量图，可直接拖入 Figma 变分层可编辑图形）与 `原型设计图集.docx/.pdf` 已可直接提交。

---

## 二、任务书第七章「交付成果要求」逐项对照

### （一）代码成果

| 任务书要求 | 对应位置 | 状态与说明 |
|---|---|---|
| 完整 Vue3 + TypeScript 项目源码 | 仓库根 `src/`、`server/`、`mock-server/`、`vm-gazebo/`、`package.json`、`tsconfig*.json` | 已完成；`eslint src` 0 error / 0 warning，`vue-tsc --noEmit` 通过；Pinia 目录为 `src/pinia/` |
| 打包后的 `dist/` 目录（可直接部署） | 根 `dist/` | 已用 `.env.local`（`VITE_DATA_MODE=external`）执行 `npm run build` 生成正式零 Mock 包，并已同步部署到 VM `~/ugv_server/public/` 实测可访问 |
| Git 提交记录（可选） | 根 `.git` 仓库 | 已有基线、零 Mock 修复、本轮交付多次提交记录（MP4 视频因体积大按 `.gitignore` 保留磁盘交付，不进 Git） |
| 部署脚本 / 说明文档 | 根 `README.md`（1–3 节双模式启动与部署）、`docs/USER_MANUAL.md`、VM `~/ugv_sim_pkg/sim_bringup.sh` | 已完成，含本地离线 Mock 与 VM 正式零 Mock 两种模式切换步骤 |

### （二）文档成果

| 任务书要求 | 交付文件 | 内容与实测指标 |
|---|---|---|
| 课程设计报告（≥3000 字） | `课程设计报告-无人车实时监控与任务控制前端系统.docx`（附同名 `.pdf`） | 共 20 页，正文段落汉字 **12,401**（不含表格与标题，远超 3000 字要求）；封面（名称/信息留空/32 学时/指导教师留空）、摘要与关键词、1 需求分析、2 系统设计、3 实现过程、4 测试报告、5 总结与展望、参考文献齐全，外加 4 人分工表；内嵌真实零 Mock 截图、架构图、3 模板与 6 告警实测数据表 |
| 原型设计图（Axure/Figma） | `原型设计图集.docx/.pdf` + `prototype/`（Figma 插件包、`原型设计.drawio`、`index.html`、`svg/` 13 张） | 13 个画板（10 个桌面 1440×810 + 3 个移动端 375×812），含页面布局、组件交互说明与点击跳转连线；Figma 插件可生成原生可编辑 Frame 与 Prototype Reactions 并另存 `.fig` |
| 接口文档 | `接口文档.docx`（附 `.pdf`）与源 `docs/API.md` | 以 VM `server/` 零 Mock 正式接口为主体逐接口给出地址、方法、参数、返回值与示例；Mock 专属路由与字段差异单列附录 A；配 `tests/unit/apiDocCoverage.test.ts` 自动断言代码路由被文档全覆盖 |
| 操作手册 | `操作手册.docx`（附 `.pdf`）与源 `docs/USER_MANUAL.md` | 分步操作截图说明、3 个出厂模板最新实测耗时表、6 类工况触发与自恢复时间表、18 条零 Mock FAQ、5 分钟演示提纲 |

### （三）演示成果

| 任务书要求 | 交付文件 | 验收实测结果 |
|---|---|---|
| 项目运行演示视频（3–5 分钟） | `无人车系统运行演示.mp4` | **时长 276.51 秒（4 分 36.5 秒）**，1920×1080、H.264 / yuv420p / 30fps + AAC 48kHz 立体声（约 25.45 MB）；**中文语音旁白（edge-tts `zh-CN-XiaoxiaoNeural`，35 句全部真实合成、0 静音降级）+ 烧录中文字幕 + 纯 ffmpeg 合成低音量 BGM（人声侧链闪避）**；在 VM 零 Mock 正式系统上实操录制，四段齐全（见下方时间码表） |
| 答辩 PPT | `答辩PPT-无人车实时监控与任务控制前端系统.pptx` | **17 页** 16:9，覆盖需求分析、技术架构、功能实现、测试结果、创新点与客观边界展望、致谢 Q&A；数据全部读取最新实测报告 JSON |

演示视频四段时间码（MP4 内章节边界精确到毫秒，转场卡已计入各段）：

| 段落 | 任务书对应展示点 | 时间码 | 片中真实实操内容 |
|---|---|---|---|
| 片头 | 标题与零 Mock 声明 | `0:00–0:11` | 标题卡 + 中文旁白说明全程连接真实后端与物理仿真 |
| 第 1 段：登录权限 | 登录、权限控制 | `0:11–0:53`（`11.01–53.34s`） | 三级角色与一键填入；viewer 登录见 4 个菜单；直接访问 `/control` 被路由守卫重定向至 `/403`；退出切换 admin 登录恢复 6 个菜单并进入用户权限页 |
| 第 2 段：实时监控与感知地图 | 状态、感知数据、地图轨迹 | `0:53–1:52`（`53.34–111.69s`） | 8 张实时状态卡、GNSS+IMU 融合定位说明、地理地图与轨迹筛选、SLAM 工作台、真实激光散点与障碍物列表、前视 MJPEG 与后/左/右诚实未接入提示、智能跟随真实视频弹窗 |
| 第 3 段：手动控制与 AI 任务 | 手动控制、AI 任务下发与执行 | `1:52–3:10`（`111.69–189.60s`） | 限速说明、按住方向键真实移动（本轮实测物理位移 **1.666 m**）松手停止、急停锁定（后端真实返回 **HTTP 423**、方向键禁用）与二次确认解锁、A* 规划（**7.1 m** 路线）→ 一键生成 4 行导航步骤、模板「日常定点巡检」下发执行至 **`completed`（100%，4/4 步，含真实拍照落盘）** |
| 第 4 段：告警与历史回放 | 告警触发、历史数据回放等 | `3:10–4:26`（`189.60–266.06s`） | 断流测试真实 `SIGSTOP` 暂停任务进程 5s 触发 `offline` 告警（本轮触发值 **3603 ms > 3000 ms**，自动 `SIGCONT` 恢复后自动转 `已恢复`）；高温工况触发 `sensor_anomaly`（本轮触发值 **60.56 ℃ > 50 ℃**）；点击确认告警（未确认按钮数 **110 → 109**）；规则抽屉与操作日志虚拟表；历史时间窗查询并移动游标匹配到**刚才模板任务新拍的真实照片**（`replay-real-photo` 像素匹配成功）；传感器同步读数与 CSV 导出 |
| 结尾 | 总结 | `4:26–4:36`（`266.06–276.51s`） | 零 Mock 真实性总结标题卡 + 中文致谢旁白 |

---

## 三、任务书第八章「考核评价标准（总分 100 分）」对应证据索引

| 考核维度（分值） | 本项目对应证据 | 证据位置 |
|---|---|---|
| 功能完整性（30 分） | 监控、手动控制、急停、A* 规划、AI 任务、3 模板、跟随、告警、历史回放、导出、三角色 RBAC 全部实现并在 VM 零 Mock 环境实测；3 个出厂模板逐个独立下发 **3/3 `completed`**（终点对 Gazebo 真值误差 1.3–2.1 cm），模板 1 加固不重启连续 3 次换起点/航向全 `completed` | `docs/REQUIREMENTS_CHECKLIST.md`（114 项）、`test-results/zero-mock-vm-report.json`（19/19 PASS）、`test-results/template-verification-report.json`、`test-results/template-robustness-report.json` |
| 技术应用（25 分） | Vue3 `<script setup>` + TS、动态 `addRoute` 路由守卫、Pinia 分域、WebSocket + rosbridge 双通道分工、高德在线瓦片/离线 Leaflet、ECharts 5、Canvas 点云与摇杆、目录规范 | `src/`、`README.md`、`docs/API.md` |
| 性能与稳定性（15 分） | 200ms 渲染节流、激光/状态降频聚合、`el-table-v2` 虚拟滚动、点云 Canvas 绘制、`exceljs/jszip` 动态 `import`（`PerceptionView` 入口 chunk 从 1055.43 kB 降至约 18.2 KiB，降幅 **-98.2%**）；rosbridge 指数退避重连 ≤8 次、上帧有效值兜底、commandId 幂等 | `docs/REQUIREMENTS_CHECKLIST.md`、Vitest 单测 |
| 文档质量（15 分） | 报告 1.24 万汉字 20 页、原型图集 + 4 种原型格式、接口文档路由覆盖单测防漂移、操作手册 18 条 FAQ | `deliverables/` 各文档 |
| 答辩展示（10 分） | 276.51s（4.6 分钟）高清带中文语音旁白与字幕演示视频、17 页逻辑递进 PPT | `无人车系统运行演示.mp4`、`答辩PPT-*.pptx` |
| 创新点（可选 5 分） | 零 Mock 真实性工程（真实进程 `SIGSTOP/SIGCONT` 断流、相机 JPEG 落盘时间戳稳定对齐、官方 `slam_toolbox` 保存 + 独立 PGM 修补快照、物理库仑/热惯性模型）；定位避障根因治理（SDF 轮轴反相诊断、GNSS 杆臂 + IMU 航向融合、绕行承诺锁、`avoid` 固定目标与圆盘通视几何证明、A* 世界系逆映射 + 0.45m 膨胀 + 视线拉绳）；多端 375/768/1920 适配 | 报告第 3、5 章与 PPT 第 14–15 页 |

---

## 四、测试证据口径诚实说明（不混用口径）

- **零 Mock VM 物理全链路实测（正式证据）**：`scripts/verify-zero-mock-vm.mjs` 连接 `http://192.168.88.128:3001` 实跑，结果 **19/19 PASS**；`test-results/zero-mock-vm-report.json` 保存逐项指标（含 6 类告警全部触发与离线自恢复、前视 MJPEG 帧变化、未接入 3 路诚实提示、跟随模式切换与环绕物理位移、短任务 `completed` 与真实照片回放匹配、PGM 保存不抢占实时 `/map`、0 页面脚本异常）。
- **出厂 3 模板实测**：`test-results/template-verification-report.json`（3/3 `completed`，含 GNSS 独立航迹里程 >2m、Gazebo 真值终点误差、JPEG `FF D8` 头与字节数、`charge` SoC 上升 ≥2 个百分点核验）；`template-robustness-report.json` 为模板 1 连续 3 次换初始航向鲁棒性验证。
- **单元测试**：Vitest **23 个测试文件 / 99 例全部通过**；Python 纯逻辑测试 **14 例通过**（`vm-gazebo/tests/`）。
- **离线 Mock E2E（备用隔离口径）**：`scripts/run-e2e.mjs` 在显式离线 Mock 环境注入下跑出 **28/28 PASS**（`test-results/e2e-results.json`），用于回归前端交互逻辑，**不声称其车端数据来自物理仿真**。
- **114 项需求核对清单口径**：`N01` 为零 Mock 全链路实测项，`R22` 为高德在线瓦片专项（业务数据为本地数据），其余 112 项沿用原离线 Mock/专项证据口径，清单内逐项如实标注，不谎称全部在零 Mock 下重测。

---

## 五、交付物质量验证口径与已知边界（如实说明）

1. **文档与 PPT 离线校验**：
   - `.docx` 与 `.pptx` 均通过官方 OOXML XSD 离线 schema 校验（`scripts/deliverables/validate_offline.py`，`no_network=True` 纯本地解析，0 网络请求、0 系统临时目录写入）。
   - 因沙箱拦截 COM 与运行时编译，**未使用 Word/PowerPoint COM 自动化**：PDF 为同一内容源经 Chromium 打印生成（非 Word 另存 PDF），PPT 视觉检查采用 Pillow 真实微软雅黑字宽渲染（2000×1125）+ 自动几何检查（17 页 **0 文字溢出 / 0 重叠 / 0 越界**）+ 独立视觉审图两轮修复复检（必须修复项 **0**）。建议你打开 PowerPoint 时顺手看一眼第 1 页填写个人信息后的效果。
2. **Figma 插件验证边界**：插件 `code.js` 已在 Node `vm` 中用模拟 Figma API 实测通过（13 个顶层 Frame、101 条合法 Prototype Reactions、缺失中文字体回退路径均通过），但**尚未在真实 Figma 客户端里运行过**。因此若老师必须要 `.fig` 文件，请按第一节第 2 条在 Figma 里跑一次插件导出（若遇字体或权限限制，`README-如何生成原生fig.md` 内附免插件的 SVG 导入与 draw.io 替代路径）。
3. **视频质量验证口径**：已通过 `ffprobe` 核验编码/分辨率/帧率/时长/双音轨参数、`volumedetect` 核验非静音（全片平均 `-20.5 dB`，六个章节段平均 `-19.2 ~ -20.8 dB`，35 句旁白全部 edge-tts 合成成功、0 静音降级）、对全部 **59 条字幕 cue** 的中点抽帧做了文字笔画亮度像素级核验（59/59 全部在计划时间窗内真实上屏）、每 8 秒全片抽帧接触图与 14 个关键动作原分辨率抽帧目检。**未做人工完整听片试听**，建议你播放前几分钟确认语速音色合意（如需换男声云扬，可设 `DEMO_VOICE=zh-CN-YunyangNeural` 后重跑 `node scripts/demo-video/tts.mjs && node scripts/demo-video/record.mjs && node scripts/demo-video/build.mjs`）。
4. **物理与仿真已知边界（系统界面均如实提示）**：前视物理相机在 VM 软渲染下约 3.0 Hz；后/左/右三路未配置物理相机（界面显示「未接入」而非假画面）；`loc_lost` 使用遥测定位丢失标志法；SLAM `map` 在剧烈旋转后存在扫描匹配偏移（任务控制已使用世界系融合位姿规避）；VM 与 Windows 时钟差约 9.7s（告警与历史验收统一用告警 ID 差集判定，不用跨机绝对时钟差）。

---

## 六、演示视频与文档生成脚本复现方式

所有生成脚本均在仓库内，中间产物统一写入 `test-results/`（已 gitignore）：

- 演示视频（需本机 `ffmpeg`/`ffprobe` 在 PATH，以及 `test-results/tools/pydeps` 中的隔离 `edge-tts`）：
  ```bash
  node scripts/demo-video/tts.mjs      # 逐句 TTS + 本地 atempo 后处理 + ffprobe 测时长（带缓存）
  node scripts/demo-video/record.mjs   # 可先加 --dry-run 空跑验证选择器；支持 --only=c3_control 单章重录
  node scripts/demo-video/build.mjs    # 渲染转场卡与字幕、分批烧录、混 BGM 并输出到 deliverables/
  ```
  `record.mjs` 会自动把 `PLAYWRIGHT_BROWSERS_PATH` 指向工作区 `test-results/tools/pw-browsers` 并链接本机 `ffmpeg` 作为 Playwright 录屏编码后端（不联网下载、不写系统目录）。
- 报告 / PPT / 原型 / 接口文档 / 操作手册生成脚本位于 `scripts/deliverables/`，均为纯本地离线生成，不依赖 Office COM。
