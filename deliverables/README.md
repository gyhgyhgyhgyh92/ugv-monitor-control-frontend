# 课程设计交付物总说明与验收索引

项目题目：**无人车实时监控与任务控制前端系统设计与实现**  
正式运行入口（Linux VM 零 Mock 真实后端）：**http://192.168.88.128:3001**  
演示账号：管理员 `admin / admin123`、操作员 `operator / operator123`、查看员 `viewer / viewer123`  
前端技术栈：Vue 3.5 + TypeScript 5.8 + Vite 6 + Pinia 3 + Vue Router 4（动态路由守卫）+ Element Plus / Vant + ECharts 5 + 高德/Leaflet 地图 + roslib/WebSocket；后端 Node 22 + Express 4 + 内置 `node:sqlite`（WAL，8 张表）+ `ws`（`/api/rosbridge` 鉴权网关与 `/api/ws` 业务推送）；仿真环境 Ubuntu 22.04 + ROS2 Humble + Gazebo Fortress 6.18 + `slam_toolbox` + 官方 `rosbridge`（9090 仅绑 `127.0.0.1` 回环，浏览器统一经 3001 `/api/rosbridge` 带 Token 与 ACL 访问）+ `web_video_server`（8080）。

---

## 一、提交前仍需本人完成的两项动作（第 1–2 条）与已闭环收尾记录（第 3–4 条）

1. **填写个人信息（按你的选择全部用下划线留空）**：
   - 打开 `课程设计报告-无人车实时监控与任务控制前端系统.docx`：在封面填写姓名/学号/专业班级/指导教师，在目录前的「4 人小组分工表」填入 4 位成员姓名与学号（分工内容已按 4 个模块写好）。
   - 打开 `答辩PPT-无人车实时监控与任务控制前端系统.pptx`：在第 1 页封面横线处填写 4 位成员姓名、汇报人、学号、专业班级与指导教师。
   - 说明：任务书第九章写「建议 2–3 人一组」（建议性表述），本套报告分工表按你在需求确认时明确选择的 **4 人分工** 编写；学时填 **32 学时**。
2. **若老师严格只收 `.fig` 后缀的原型文件**（可选，视老师口径而定）：
   - 按 `prototype/figma-plugin/README-如何生成原生fig.md` 中的 4 步（Figma 内 `Plugins → Development → Import plugin from manifest…` 选 `manifest.json` → 运行插件生成 13 个原生 Frame 与跳转连线 → `File → Save local copy…` 导出 `.fig`），30 秒即可得到 Figma 原生可编辑 `.fig` 文件。
   - 若不要求 `.fig` 后缀，`prototype/原型设计.drawio`、`prototype/index.html`（可点击跳转）、`prototype/svg/*.svg`（13 张矢量图，可直接拖入 Figma 变分层可编辑图形）与 `原型设计图集.docx/.pdf` 已可直接提交。
3. **Windows 宿主机时钟已校准完成（本项已闭环，无需再执行）**：
   - 此前 Windows 宿主机因未同步（源为 `Local CMOS Clock`、比 UTC 快约 8.8s）与 VM 存在时钟差；普通权限窗口执行 `w32tm` 会返回 `0x80070005 拒绝访问`。现已由你在管理员权限下通过脚本完成校准并实测通过：`W32Time` 服务 `Running`（启动类型 `Automatic`）、时间源为 `ntp.aliyun.com`、Stratum 3、`Leap=0`，与 `time.windows.com` 偏差在 **±5ms 内**，与 VM 的毫秒级实测时差约 **0.18–0.21s**（远小于 0.5s）。执行日志留存于 `test-results/w32time-sync-result.log`（不进 Git）。校准所用 3 行命令存档如下：
     ```powershell
     Set-Service W32Time -StartupType Automatic; Start-Service W32Time
     w32tm /config /manualpeerlist:"ntp.aliyun.com,0x8 time.windows.com,0x8" /syncfromflags:manual /update
     w32tm /resync /force
     ```
4. **VM 临时运维凭据已收回（安全收尾已完成）**：验收结束后已删除 VM `/etc/sudoers.d/99-ugv-setup` 免密 sudo 配置并从 `authorized_keys` 移除临时公钥 `ugv-n01-temp-key`（实测临时私钥 SSH 登录返回 `Permission denied`，密码登录与 Web 3001 全部正常）。本机私钥 `test-results/ssh/id_ed25519` 按你的选择保留在磁盘作失效备份（已被 `.gitignore` 忽略，不进 Git）。后续若需 SSH 登录 VM，请使用账号 `ugv` 的密码认证（`passwordauthentication yes` 已核实开启）。VM 当前 10/10 仿真与后端进程保持运行、急停未锁、SLAM 正常建图中、电量已补至约 89.7%。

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
| 课程设计报告（≥3000 字） | `课程设计报告-无人车实时监控与任务控制前端系统.docx`（附同名 `.pdf`） | 共 **29 页**，正文段落汉字 **15,258**（不含标题与表格，远超 3000 字要求）；封面（信息下划线留空/32 学时）、摘要与关键词、1 需求分析、2 系统设计、3 实现过程、4 测试报告、5 总结与展望、参考文献齐全，外加 4 人分工表；已按 2026-12-29 修复后最新状态重写 3.8.6（`/api/rosbridge` 网关 RBAC 与建图/地图假状态治理难点）、4.3（20/20 零 Mock 表含 9090 回环检查）、4.7/4.8（36/36 E2E、16 缺陷闭环与网关竞态根因）并内嵌修复后 SLAM 工作台实拍图 |
| 原型设计图（Axure/Figma） | `原型设计图集.docx/.pdf` + `prototype/`（Figma 插件包、`原型设计.drawio`、`index.html`、`svg/` 13 张） | 13 个画板（10 个桌面 1440×810 + 3 个移动端 375×812），含页面布局、组件交互说明与点击跳转连线；Figma 插件可生成原生可编辑 Frame 与 Prototype Reactions 并另存 `.fig` |
| 接口文档 | `接口文档.docx`（附 `.pdf`）与源 `docs/API.md` | 以 VM `server/` 零 Mock 正式接口为主体逐接口给出地址、方法、参数、返回值与示例（共 22 页 PDF）；已补齐 `/api/rosbridge` 网关与 ACL 表、`/api/maps*` 磁盘地图库、`/api/slam/mapping` 建图状态、`/api/map/annotations` 图层标注及 `/api/follow/*` 权限收紧说明；Mock 专属路由与字段差异单列附录 A；配 `tests/unit/apiDocCoverage.test.ts` 自动断言代码路由被文档全覆盖 |
| 操作手册 | `操作手册.docx`（附 `.pdf`）与源 `docs/USER_MANUAL.md` | 分步操作截图说明（共 16 页 PDF）、3 个出厂模板最新实测耗时表、6 类工况触发与自恢复时间表、18 条 FAQ、5 分钟演示提纲；已同步修复后真实操作口径（未勾选记住登录会话保持、viewer 按钮裁剪与只读提示、暂停/继续建图与磁盘地图库/快照预览、标注保存与初始定位说明、连接弹窗网关地址、移动端菜单抽屉与历史 Tab） |

### （三）演示成果

| 任务书要求 | 交付文件 | 验收实测结果 |
|---|---|---|
| 项目运行演示视频（3–5 分钟） | `无人车系统运行演示.mp4` | **时长 276.51 秒（4 分 36.5 秒）**，1920×1080、H.264 / yuv420p / 30fps + AAC 48kHz 立体声（约 25.45 MB）；**中文语音旁白（edge-tts `zh-CN-XiaoxiaoNeural`，35 句全部真实合成、0 静音降级）+ 烧录中文字幕 + 纯 ffmpeg 合成低音量 BGM（人声侧链闪避）**；在 VM 零 Mock 正式系统上实操录制，四段齐全（见下方时间码表）。**如实披露：本片录制于 2026-12-29 缺陷修复之前，本轮按约定未重录**，因此片中局部界面为修复前样式（如建图「开始/停止」按钮文案、内存保存地图列表、连接弹窗预填值等），核心物理链路（真实运动、急停 423、任务 completed、真实告警、照片回放）在修复后均保持不变并重新实测通过 |
| 答辩 PPT | `答辩PPT-无人车实时监控与任务控制前端系统.pptx` | **17 页** 16:9，覆盖需求分析、技术架构、功能实现、测试结果、创新点与客观边界展望、致谢 Q&A；数据读取最新实测报告 JSON（零 Mock **20/20**、Vitest **32 文件 141/141**、离线 E2E **36/36**、Python **14/14**，并注明 16 缺陷双入口复测 32/32、专项 6/6），架构图与手机端截图已更新为网关收口与修复后实拍 |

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
| 功能完整性（30 分） | 监控、手动控制、急停、A* 规划、AI 任务、3 模板、跟随、告警、历史回放、导出、三角色 RBAC 全部实现并在 VM 零 Mock 环境实测；3 个出厂模板逐个独立下发 **3/3 `completed`**（终点对 Gazebo 真值误差 1.3–2.1 cm），模板 1 加固不重启连续 3 次换起点/航向全 `completed`；16 项复测缺陷全部闭环 | `docs/REQUIREMENTS_CHECKLIST.md`（114 项）、`test-results/zero-mock-vm-report.json`（20/20 PASS）、`test-results/bugfix-verification/browser-16-retest.json`（32/32 PASS）、`test-results/template-verification-report.json`、`test-results/template-robustness-report.json` |
| 技术应用（25 分） | Vue3 `<script setup>` + TS、动态 `addRoute` 路由守卫、Pinia 分域、REST + `/api/rosbridge` 鉴权 WS 网关 + `/api/ws` 业务推送多通道分工、高德在线瓦片/离线 Leaflet、ECharts 5、Canvas 点云与摇杆、目录规范 | `src/`、`README.md`、`docs/API.md` |
| 性能与稳定性（15 分） | 200ms 渲染节流、激光/状态降频聚合、`el-table-v2` 虚拟滚动、点云 Canvas 绘制、`exceljs/jszip` 动态 `import`（`PerceptionView` 入口 chunk 从 1055.43 kB 降至约 18.20 kB，降幅 **-98.3%**）；rosbridge 指数退避重连、上帧有效值兜底、commandId 幂等、网关慢上游秒断竞态防护 | `docs/REQUIREMENTS_CHECKLIST.md`、Vitest 单测 |
| 文档质量（15 分） | 报告正文 1.53 万汉字 29 页、原型图集 + 4 种原型格式、接口文档路由覆盖单测防漂移、操作手册 18 条 FAQ | `deliverables/` 各文档 |
| 答辩展示（10 分） | 276.51s（4.6 分钟）高清带中文语音旁白与字幕演示视频（修复前录制）、17 页逻辑递进 PPT（已按最新修复口径更新） | `无人车系统运行演示.mp4`、`答辩PPT-*.pptx` |
| 创新点（可选 5 分） | 零 Mock 真实性工程（真实进程 `SIGSTOP/SIGCONT` 断流、相机 JPEG 落盘时间戳稳定对齐、官方 `slam_toolbox` 保存 + 磁盘地图库与 `Int8Array` 未知像素保护、物理库仑/热惯性模型）；定位避障根因治理（SDF 轮轴反相诊断、GNSS 杆臂 + IMU 航向融合、绕行承诺锁、A* 世界系逆映射 + 0.45m 膨胀 + 视线拉绳）；`/api/rosbridge` 帧级 ACL 网关收口全部浏览器 ROS 写操作；多端 375/768/1920 适配 | 报告第 3、4、5 章与 PPT 第 6、12、14–15 页 |

---

## 四、测试证据口径诚实说明（不混用口径）

- **零 Mock VM 物理全链路实测（正式证据）**：`scripts/verify-zero-mock-vm.mjs 192.168.88.128 --with-reconnect` 连接 `http://192.168.88.128:3001` 实跑，结果 **20/20 PASS**（`test-results/zero-mock-vm-report.json` `pass:true`）：原 19 项 + 新增 `vm-rosbridge-9090-loopback-only`（9090 仅绑 `127.0.0.1`、外部直连失败），`pageErrors:[]` 且 `consoleErrorsSample:[]`；前视 MJPEG 改为统计 4 秒内 MJPEG 流实收 **38 个 JPEG SOI 帧**确定性证明持续推流（消除静止车体对纯色墙时两张 PNG 字节相同的假阴性）。
- **16 项缺陷修复专项复测（正式证据）**：接口/物理专项 `scripts/verify-bugfixes-vm.mjs` **6/6 PASS**（`test-results/bugfix-verification/api-gateway-report.json`：viewer 网关 61 帧写全拒位移 0m 且 `/odom` 收 22 帧、viewer 7 个 REST 写口全 403 磁盘零写入、admin 对照真实位移 0.492m、地图库落盘/409/未知 205/防穿越/删除全过、SLAM 暂停独立 `ros2 param` 核对）；浏览器双入口脚本 `scripts/verify-browser-bugfixes-vm.mjs` 在 `http://localhost:5173`（dev external 代理）与 `http://192.168.88.128:3001`（VM 原生）各跑 16 项原复现步骤，**16/16 项、32/32 检查全部 PASS**（`browser-16-retest.json`）。环境复原核查 `restoration-check.json` `pass:true`。
- **出厂 3 模板实测**：`test-results/template-verification-report.json`（3/3 `completed`，含 GNSS 独立航迹里程 >2m、Gazebo 真值终点误差、JPEG `FF D8` 头与字节数、`charge` SoC 上升 ≥2 个百分点核验）；`template-robustness-report.json` 为模板 1 连续 3 次换初始航向鲁棒性验证。
- **单元测试**：Vitest **32 个测试文件 / 141 例全部通过**（新增网关 ACL、慢上游 800ms+50 秒断防崩溃、PGM/Int8Array 往返与防穿越、SLAM 参数回读、双介质 Token、急停 fail-safe 同步、错误去重、日志幂等与快照预览测试）；Python 纯逻辑测试 **14 例通过**（`vm-gazebo/tests/`）。
- **离线 Mock E2E（备用隔离口径）**：`scripts/run-e2e.mjs prod` 在显式离线 Mock 环境注入下跑出 **36/36 PASS**（7 个 spec 文件，`test-results/e2e-results.json`），开发态 E2E **1/1 PASS**（含 `/history-photos` 代理 JPEG 断言，`e2e-dev-results.json`），用于回归前端交互逻辑，**不声称其车端数据来自物理仿真**。
- **114 项需求核对清单口径**：`N01` 为零 Mock 全链路实测项，`R22` 为高德在线瓦片专项（业务数据为本地数据），其余 112 项沿用原离线 Mock/专项证据口径，清单内逐项如实标注，不谎称全部在零 Mock 下重测。

---

## 五、交付物质量验证口径与已知边界（如实说明）

1. **文档与 PPT 离线校验**：
   - 本轮重新生成的 3 份 `.docx`（报告、接口文档、操作手册）与 `.pptx` 均通过官方 OOXML XSD 离线 schema 校验（`scripts/deliverables/validate_offline.py`，`no_network=True` 纯本地解析，全部 **PASS**）。
   - 因沙箱拦截 COM 与运行时编译，**未使用 Word/PowerPoint COM 自动化**：PDF 为同一内容源经 Chromium 打印生成（非 Word 另存 PDF），已用 PyMuPDF 核对页数（报告 29 页、接口文档 22 页、操作手册 16 页）、抽检新增页面渲染图并全文扫描确认 0 未插值 `${}` 占位符残留；PPT 视觉检查采用 Pillow 真实微软雅黑字宽渲染（2000×1125）+ 自动几何检查（17 页 **0 文字溢出 / 0 重叠 / 0 越界**，报告 `test-results/pptx-qa-fixed`）并目检关键页。建议你打开 PowerPoint 时顺手看一眼第 1 页填写个人信息后的效果。
2. **Figma 插件验证边界**：插件 `code.js` 已在 Node `vm` 中用模拟 Figma API 实测通过（13 个顶层 Frame、101 条合法 Prototype Reactions、缺失中文字体回退路径均通过），但**尚未在真实 Figma 客户端里运行过**。因此若老师必须要 `.fig` 文件，请按第一节第 2 条在 Figma 里跑一次插件导出（若遇字体或权限限制，`README-如何生成原生fig.md` 内附免插件的 SVG 导入与 draw.io 替代路径）。
3. **视频质量验证口径**：已通过 `ffprobe` 核验编码/分辨率/帧率/时长/双音轨参数、`volumedetect` 核验非静音（全片平均 `-20.5 dB`，六个章节段平均 `-19.2 ~ -20.8 dB`，35 句旁白全部 edge-tts 合成成功、0 静音降级）、对全部 **59 条字幕 cue** 的中点抽帧做了文字笔画亮度像素级核验（59/59 全部在计划时间窗内真实上屏）、每 8 秒全片抽帧接触图与 14 个关键动作原分辨率抽帧目检。**未做人工完整听片试听**；且本片为 **2026-12-29 修复前 UI 录制**（本轮按约定不重录），答辩若老师对照当前系统操作，可说明 SLAM 建图、地图库与连接配置在修复后已升级为真实落盘与鉴权网关。若需重录，`scripts/demo-video/` 的 ROS 辅助连接已适配网关鉴权（`record.mjs` 页面操作脚本未在本轮重新验证，重录前建议先 `--dry-run`）。
4. **物理、SLAM 与时钟已知边界（系统界面均如实提示）**：前视物理相机在 VM 软渲染下约 3.0 Hz；后/左/右三路未配置物理相机（界面显示「未接入」而非假画面）；`loc_lost` 使用遥测定位丢失标志法；SLAM `map` 在剧烈旋转后存在扫描匹配偏移（任务控制已使用世界系融合位姿规避）。SLAM「暂停建图」走官方 `pause_new_measurements`（停止新激光入图），但官方 `/map` 仍按 2s 周期重发同一快照，前端暂停期冻结画布显示；磁盘地图「加载」为快照预览（不切换车端 SLAM、不中断建图，左下角可一键返回实时地图），地图命名限 ASCII 字母/数字开头加 `_`/`-` 以兼容官方 `map_saver` 文件名规则。跨机时钟方面已更正早期方向错误：**VM NTP 正常，Windows 宿主机 Local CMOS 时钟比公网 UTC 快约 8.8s**（已于收尾完成管理员校准，源 `ntp.aliyun.com`，见第一节第 3 条），跨机验收统一用 ID 差集判定。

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
