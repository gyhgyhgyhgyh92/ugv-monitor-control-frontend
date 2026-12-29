# 无人车实时监控与任务控制系统 — 接口文档（零 Mock 正式版）

本文档以当前正式运行的 **VM 零 Mock 真实后端 `server/index.js`**（部署于 VM `~/ugv_server/index.js`，Node 22 + Express + `node:sqlite` + `ws`）为主体逐接口编写，覆盖其注册的全部 REST 与 WebSocket 接口，并给出地址、方法、权限、参数、返回值与真实结构 JSON 示例。离线备用 `mock-server/index.js` 与正式后端存在差异的接口集中列在 **附录 A（离线 Mock 专属接口与差异对照）**。

- **正式访问基址**：`http://192.168.88.128:3001`（前端打包产物 `dist/` 由该服务同源托管）。
- **本机开发代理**：在 `.env.local` 设置 `VITE_DATA_MODE=external`、`VITE_ROSBRIDGE_URL=ws://192.168.88.128:9090`、`VITE_API_BASE_URL=`（留空走同源/代理）后运行 `npm run dev`，Vite 把 `/api` 代理到 VM 的 `3001`，前端通过 `roslib` 直连 VM 的 `ws://192.168.88.128:9090`。
- **车端物理仿真**：VM 内 Gazebo Fortress 6.18 + `ros_gz_bridge` + `slam_toolbox` + `cmd_mux` / `physical_models` / `mission_runner` / `tf_pose_bridge` 四个闭环节点 + 官方 rosbridge（9090）+ 官方 `web_video_server`（8080）。**`server/` 后端不含任何车辆物理模拟、场景假注入或历史/告警/日志预填逻辑**。

---

## 1. 通用约定

### 1.1 响应信封

- 普通接口统一返回 JSON：`{ "code": 200, "msg": "操作成功", "data": ... }`；部分接口在 `code/msg` 外附带扩展键（如地图保存的 `success`、跟随接口的 `ok/detail` 及平铺状态）。
- 模板分页查询 `/api/task/template/list` 使用分页信封：`{ "code": 200, "msg": "查询成功", "rows": [...], "total": 3 }`。
- 前端 `src/api/request.ts` 的 Axios 响应拦截器返回**完整响应体**（即 `{ code, msg, data, ... }`，业务代码读取 `res.data.xxx` 时 `res` 为响应体对象）。

### 1.2 认证与密码存储

- 登录成功返回 `data.access_token`（32 字节随机数的 64 位小写十六进制），服务端保存在内存 `Map` 中，**有效期 24 小时**；用户角色每次请求从 SQLite 实时读取（管理员在「用户与权限」改角色后，已有 Token 的权限立即按新角色计算）。
- 请求头支持三种等价写法：`Authorization: Bearer <token>`（推荐）、`Admin-Token: <token>`、`X-Token: <token>`。前端默认携带 `Authorization: Bearer`。
- 密码在 SQLite `users` 表中以 **scrypt 加盐哈希**存储（`crypto.scryptSync(password, salt, 64)`，`salt` 为 16 字节随机十六进制），校验使用 `crypto.timingSafeEqual` 常量时间比较，绝不保存明文，用户列表接口也不返回密码哈希。
- 急停状态 `estopActive` 持久化在 SQLite `meta` 表，后端重启后若急停处于锁定仍保持锁定，需显式调用解锁接口。

### 1.3 角色与权限点

| 角色 | 权限点 | 说明 | 演示账号 |
|---|---|---|---|
| `admin` | `*:*:*` | 全部接口与用户管理、告警规则配置 | `admin / admin123` |
| `operator` | `monitor:view`、`control:manual`、`task:manage`、`alarm:ack`、`history:view`、`history:export` | 监控、手动控制、任务与模板、告警确认、历史查看与导出；无用户管理与告警规则修改权限 | `operator / operator123` |
| `viewer` | `monitor:view`、`history:view` | 仅监控/感知查看与历史查看（不含 `history:export`） | `viewer / viewer123` |

权限点与路由对应规则：
- `authRequired`：只需有效 Token（任意角色）。`requirePerm(p)`：需 `p` 权限点（`admin` 的 `*:*:*` 通配放行）。`requireAdmin`：要求 `role === 'admin'`。

### 1.4 HTTP 状态码与业务 `code`

| 场景 | HTTP 状态码 | 响应体示例 | 是否触发前端重试 |
|---|---|---|---|
| 成功 | `200` | `{ "code": 200, ... }` | 否 |
| 登录失败（用户名或密码错误） | `200` | `{ "code": 500, "msg": "用户名或密码错误" }` | 否 |
| 业务参数/业务状态错误（如空 steps、非法 action、模板不存在、越界规划） | 多为 `200` | `{ "code": 400, "msg": "..." }` 或 `{ "code": 404, "msg": "模板不存在" }` | 否 |
| 未登录 / Token 失效 / Token 过期 | `401` | `{ "code": 401, "msg": "未登录或登录已过期" }` | 否（前端弹重新登录提示） |
| 已登录但角色权限不足 | `403` | `{ "code": 403, "msg": "无操作权限" }` | 否 |
| 急停锁定中（移动/任务下发/任务恢复） | `423` | `{ "code": 423, "msg": "急停锁定中" }` 或 `"急停锁定中，指令被拒绝"` | 否 |
| rosbridge 不可达 / 未找到 mission_runner 进程 | `503` | `{ "code": 503, "msg": "VM 仿真控制通道未连接（rosbridge 不可达）" }` | 是（`/api/control/`、`/api/tasks/` 下指令，急停除外） |
| 未注册的 `/api/*` 路径 | `404` | `{ "code": 404, "msg": "接口不存在" }` | 否 |

注意：未注册的 `/api/*` 一律返回 JSON 404，**不会回退到前端 `index.html`**；非 `/api` 的未知前端路由路径才会走 SPA fallback 返回 `index.html`。

### 1.5 前端重试与幂等规则（`src/api/request.ts`、`src/pinia/taskChain.ts`）

- 前端对 `/api/control/` 与 `/api/tasks/` 下可重试指令默认 `retryTimes: 3`、`retryDelayMs: 500`（最多首发 1 次 + 重试 3 次），仅对网络错误/超时、HTTP `408`、HTTP `>=500`（含 `503`）或业务 `code:503` 重试；`401/403/423` 与业务 `code:500` 不重试。
- 急停 `/api/control/estop` 与 `/api/control/estop/release` **永不重试**，保证最高优先级即时下发；测试工况接口 `POST /api/control/test-condition` 前端配置 `silentError: true` 且不自动重试（避免重复启动物理测试）。
- 重试全部耗尽时前端弹窗「指令发送失败（已重试 3 次），请检查设备连接状态」并派发 `ugv-command-retry-exhausted` 事件记入失败日志。
- 后端幂等：`POST /api/control/command` 与 `POST /api/tasks/dispatch` 支持 `commandId` 幂等键（后端缓存上限各 500 条，先进先出淘汰）。重复 `commandId` 直接返回首次缓存结果并带 `duplicate: true`，不会重复向 ROS 发布指令。不传 `commandId` 时后端自动生成（`/command` 用 `crypto.randomUUID()`，`/dispatch` 用 `task_<时间戳>`）。

---

## 2. VM 真实后端接口速查总表

下表为 `server/index.js` 实际注册的**全部** HTTP 路由（含全部兼容别名）：

| 方法 | 路径 | 权限 | 功能摘要 |
|---|---|---|---|
| POST | `/api/auth/login` | 公开 | 账号密码登录，返回 `access_token` |
| POST | `/api/auth/logout` | 携带 Token 删除 | 注销并删除服务端 Token |
| GET | `/api/system/user/getInfo` | `authRequired` | 返回当前用户、角色与权限点列表 |
| GET | `/api/system/users` | `requireAdmin` | 用户列表（不含密码字段） |
| PUT | `/api/system/users/:userId/role` | `requireAdmin` | 修改指定用户角色并持久化到 SQLite |
| POST | `/api/control/estop` | `control:manual` | 触发急停锁定并发布停止/急停话题 |
| POST | `/api/control/estop/release` | `control:manual` | 解除急停锁定 |
| POST | `/api/control/command` | `control:manual` | 手动速度（≤5 km/h）或模式切换指令 |
| POST | `/api/control/test-condition` | `control:manual` | 7 种真实物理工况测试指令（零 Mock 专用） |
| GET | `/api/control/logs` | `authRequired` | 最近 500 条操作与任务日志 |
| GET | `/api/control/state` | 公开 | 当前控制状态与融合定位位姿快照 |
| POST | `/api/tasks/dispatch` | `task:manage` | 下发 AI 任务步骤链到车端物理执行 |
| POST | `/api/tasks/control` | `task:manage` | 任务暂停 / 继续 / 终止 |
| GET | `/api/tasks/status` | 公开 | 查询车端最新任务状态快照 |
| GET | `/api/task/template/list` | `authRequired` | 分页/关键词/启用状态查询任务模板 |
| GET | `/api/task/template/all` | `authRequired` | 返回全部任务模板数组 |
| GET | `/api/task/template/:id` | `authRequired` | 按 ID 查询单个模板（不存在 `data:null`） |
| POST | `/api/task/template/add` | `task:manage` | 新增任务模板（SQLite 持久化） |
| PUT | `/api/task/template/edit` | `task:manage` | 编辑合并任务模板字段 |
| DELETE | `/api/task/template/:id` | `task:manage` | 删除模板（支持逗号分隔多个 ID） |
| PUT | `/api/task/template/changeStatus` | `task:manage` | 启用/禁用单个模板 |
| GET | `/api/ops/monitor/alarms` | `authRequired` | 按类型/类别/级别/确认状态/关键词查询告警 |
| POST | `/api/ops/monitor/alarms/:alarmId/ack` | `alarm:ack` | 确认指定告警 |
| GET | `/api/alarms/rules` | `authRequired` | 获取 6 类告警阈值规则 |
| PUT | `/api/alarms/rules` | `alarm:rule`（仅 admin） | 保存并热加载告警规则 |
| POST | `/api/planning/route` | `authRequired` | 世界系膨胀栅格 A* 避障路径规划 |
| GET | `/api/history/trajectory` | `authRequired` | 历史轨迹时间范围查询（SQL 等步抽样） |
| GET | `/api/history/sensors` | `authRequired` | 历史传感器时间范围查询（SQL 等步抽样） |
| GET | `/api/history/photos` | `authRequired` | 最新 100 张真实相机抓拍列表 |
| GET | `/history-photos/<file>` | 公开（Express 静态目录） | 直接读取物理相机 JPEG 图片文件 |
| POST | `/api/map/save_edited`（及别名见 §8.2） | `authRequired` | 保存画笔修补栅格为独立 PGM/YAML 快照 |
| GET | `/api/map/save_edited/health` | 公开 | 地图保存接口健康检查 |
| POST | `/api/follow/start` | `authRequired` | 启动视觉跟随（下发 `/follow/mode_cmd`） |
| POST | `/api/follow/stop` | `authRequired` | 停止视觉跟随并清空锁定状态 |
| POST | `/api/follow/config` | `authRequired` | 设置跟随模式 `trace/parallel/orbit` 并下发车端 |
| POST | `/api/follow/roi` | `authRequired` | 同步记录框选 ROI 状态（前端同时直发 ROS） |
| POST | `/api/follow/lock` | `authRequired` | 同步记录目标锁定状态（前端同时直发 ROS） |
| GET | `/api/follow/status` | `authRequired` | 查询跟随运行/模式/锁定状态 |
| GET | `/api/video/hls-info` | 公开 | 返回视频模式元信息（external 为 `mjpeg`） |
| GET | `/api/server/info` | 公开 | 零 Mock 后端身份、建库时间与表统计核验 |

---

## 3. 认证与用户接口

### 3.1 `POST /api/auth/login`（公开）

- **参数**：Body JSON `{ "username": string, "password": string }`。
- **返回字段**：`data.access_token`（64 位十六进制字符串）。
- **请求与响应示例**：

```json
{ "username": "admin", "password": "admin123" }
```

```json
{ "code": 200, "msg": "操作成功", "data": { "access_token": "9f2c8e41a07b4d3e8c6f1029384756ab0123456789abcdef0123456789abcd" } }
```

- 密码错误返回 HTTP 200：`{ "code": 500, "msg": "用户名或密码错误" }`。成功登录会写入一条 `commandType: "login"` 操作日志。

### 3.2 `POST /api/auth/logout`

- **权限**：读取请求头 Token（不强制有效会话，无 Token 也返回成功）。
- **参数**：无 Body（或 `{}`）。
- **返回示例**：`{ "code": 200, "msg": "操作成功", "data": null }`。

### 3.3 `GET /api/system/user/getInfo`

- **权限**：`authRequired`。
- **参数**：无。
- **返回示例**：

```json
{
  "code": 200, "msg": "操作成功",
  "data": {
    "user": { "userId": 1, "userName": "admin", "nickName": "系统管理员", "avatar": "" },
    "roles": ["admin"],
    "permissions": ["*:*:*"]
  }
}
```

### 3.4 `GET /api/system/users`

- **权限**：`requireAdmin`（非 admin 返回 HTTP 403）。
- **返回示例**：

```json
{
  "code": 200,
  "data": [
    { "userId": 1, "userName": "admin", "nickName": "系统管理员", "role": "admin", "status": "启用" },
    { "userId": 2, "userName": "operator", "nickName": "操作员", "role": "operator", "status": "启用" },
    { "userId": 3, "userName": "viewer", "nickName": "查看员", "role": "viewer", "status": "启用" }
  ]
}
```

### 3.5 `PUT /api/system/users/:userId/role`

- **权限**：`requireAdmin`。
- **路径参数**：`userId`（整数）。
- **Body 参数**：`{ "role": "admin" | "operator" | "viewer" }`。
- **返回示例**：`{ "code": 200, "msg": "角色已更新" }`。
- **异常**：非法角色 HTTP 200 + `code:400`；用户不存在 HTTP 200 + `code:404`（`msg: "用户不存在"`）。角色直接更新到 SQLite `users` 表，已有 Token 的后续请求立即生效。

---

## 4. 手动控制、急停与真实工况测试

### 4.1 `POST /api/control/estop`

- **权限**：`control:manual`；前端不重试。
- **行为**：SQLite `meta.estopActive` 置 `'1'`；向 ROS 发布 `/cmd_vel`（零速 Twist）、`/safety_status`（`true`）、`/emergency_stop`（`true`）；`/api/ws` 广播 `estop`；写 `estop` 日志。`mission_runner` 收到急停后终止运行中任务并停发跟随/充电。
- **Body 参数**：可选 `{ "commandId": "estop_custom_1" }`（不传自动生成 `estop_<12hex>`）。
- **返回示例**：

```json
{ "code": 200, "msg": "急停已触发", "data": { "estopActive": true, "commandId": "estop_custom_1", "executedAt": 1798455436000 } }
```

### 4.2 `POST /api/control/estop/release`

- **权限**：`control:manual`；前端二次确认后调用且不重试。
- **行为**：清除 `meta.estopActive`（持久化 `'0'`），发布 `/safety_status: false` 与 `/emergency_stop: false`，广播 `estop` 并记录日志。
- **返回示例**：

```json
{ "code": 200, "msg": "急停已解除", "data": { "estopActive": false, "commandId": "release_a1b2c3d4e5f6", "executedAt": 1798455442000 } }
```

### 4.3 `POST /api/control/command`

- **权限**：`control:manual`；急停锁定期除 `body.type === 'mode_query'` 外均返回 **HTTP 423**。
- **Body 参数**：

| 字段 | 类型 | 说明 |
|---|---|---|
| `type` | string | `"velocity"`（速度）或 `"mode"`（模式切换）；其他类型不发布 ROS 但仍返回 `accepted: true` |
| `linear` | number | `velocity` 线速度 m/s，后端安全闸门硬截断到 `[-5/3.6, +5/3.6]`（即 **≤ 5 km/h**，正负表示前进/后退） |
| `angular` | number | `velocity` 角速度 rad/s，后端截断到 `[-1.5, 1.5]`（正为逆时针左转） |
| `speedLimitKmh` | number | 可选透传字段（后端限速仍固定按 5 km/h 上限截断） |
| `mode` | string | `mode` 类型必填：`"MANUAL" / "AUTO" / "SIM" / "手动" / "自动" / "仿真"`，映射为英文 `MANUAL / AUTO / SIM` |
| `commandId` | string | 可选幂等键 |

- **ROS 行为**：`velocity` 发布 `/cmd_vel`（`geometry_msgs/msg/Twist`，经车端 `cmd_mux` 仲裁后驱动物理小车）；`mode` 发布 `/control/mode_request`（`std_msgs/msg/String`）。rosbridge 发布失败返回 **HTTP 503**。
- **成功返回示例**：

```json
{ "code": 200, "msg": "指令已执行", "data": { "accepted": true, "commandId": "cmd_1001", "executedAt": 1798455437000, "duplicate": false } }
```

重复 `commandId` 返回相同内容但 `duplicate: true`（顶层与 `data` 内均带 `duplicate: true`）。

### 4.4 `POST /api/control/test-condition`（零 Mock 真实工况测试）

- **权限**：`control:manual`；前端不自动重试。
- **核心原则**：**后端绝不直接写 `alarms` 表**，只向物理/仿真节点下发真实控制参数或真实进程信号，由车辆真实速度/距离/电量/温度/心跳变化后，后端 `alarmEngine`（每 **400 ms** 评估一次）按阈值规则产生告警并落库。
- **Body 参数**：`{ "condition": "<白名单工况>" }`。

| `condition` 值 | 真实物理/系统动作 | 触发告警类型与默认阈值 | 持续时间与恢复机制 |
|---|---|---|---|
| `overspeed_drive` | `cmd_mux` 先对齐真实空旷跑道（最多 6s），再真实加速至目标 5.0 m/s，受前方激光安全制动距离约束 | `overspeed`（车速超限，默认 `>12 km/h`，WARN） | 加速测试最长 4.5s 或前方 `<0.52m` 停止；实际车速回落至 ≤12 km/h 后自动 `recovered=true`（本轮实测触发值 **18 km/h**） |
| `approach_obstacle` | `cmd_mux` 转向最近真实激光障碍并低速逼近，至前方距离 `<0.38m` 刹停 | `obstacle_near`（障碍物距离过近，默认 `<0.8 m`，ERROR） | 最长 14s；停在近障处后需调用 `normal` 倒车恢复（距离回到 `≥1.3m` 后告警自动恢复；本轮实测 **0.654 m**） |
| `battery_drain` | `physical_models` 电池模型设放电倍率 `320`（功率积分） | `low_battery`（电量低，默认 `<20 %`，WARN） | 电量降至 ≤13% 或满 25s 后保持低电 5s，随后按 0.08/s 自然回充至初始基准电量（85%），回充越过 20% 自动恢复 |
| `env_temp_high` | `physical_models` 环境模型目标温度设为 `72℃`，按一阶热惯性 `temp += (target-temp)*dt*0.9` 过渡 | `sensor_anomaly`（传感器数据异常，默认 `>50℃` 或非有限值或 `<-30℃`，WARN） | 12s 后目标温度回到 24℃，约 1s 内回落到阈值以下自动恢复 |
| `sensor_offline` | **后端直接对 VM 真实 `mission_runner` 进程发 `SIGSTOP` 暂停 5s**，定时器强制 `SIGCONT` 恢复；暂停期间车端 `cmd_mux` 500ms 速度看门狗刹停小车 | `offline`（设备离线，默认心跳静默 `>3000 ms` 或 rosbridge 断开，ERROR） | 约 3.2–3.5s 触发离线，5s 恢复心跳后约 6s 自动恢复。5s 内重复请求返回 `accepted:false, inProgress:true` |
| `loc_lost_test` | `mission_runner` 遥测 `localizationLost` 置 `true` 持续 10s | `loc_lost`（定位丢失，触发值 1，ERROR） | 10s 后标志自动清零并恢复（本课设按用户确认的遥测标志方式，非物理断开 TF） |
| `normal` | 恢复所有测试参数并清定位丢失标志；近障时触发倒车脱困（最多 3.5s） | 不直接产生告警 | **注意：若当前有 `running/paused` 任务，`mission_runner` 收到 `normal` 会将其终止为 `stopped`**，故请在无任务运行时复位工况 |

- **普通工况成功返回示例**：

```json
{ "code": 200, "msg": "真实工况指令已下发（告警由规则引擎按真实遥测触发）", "data": { "accepted": true, "condition": "overspeed_drive", "sentToRos": true } }
```

- **`sensor_offline` 成功返回示例**：

```json
{ "code": 200, "msg": "已暂停真实遥测节点 5 秒（告警由规则引擎按真实心跳超时触发）", "data": { "accepted": true, "condition": "sensor_offline", "sentToRos": false, "mechanism": "process_sigstop", "durationMs": 5000 } }
```

- **`sensor_offline` 防重入返回（HTTP 200）**：

```json
{ "code": 200, "msg": "断流测试进行中，请等待自动恢复", "data": { "accepted": false, "inProgress": true, "condition": "sensor_offline" } }
```

- 非白名单 `condition` 返回 HTTP 200 + `{ "code": 400, "msg": "不支持的测试工况类型" }`；进程找不到时 HTTP 503。进程暂停控制器同时保证后端 `stop()` 时调用 `cancel()` 强制 `SIGCONT`，防止异常退出遗留暂停进程。

### 4.5 `GET /api/control/logs`

- **权限**：`authRequired`。
- **返回**：`data` 为最近 500 条日志数组（按 `ts` 倒序），每条含 `id, ts, timestamp, username, role, commandType, params, result, message`（注意 `params` 从 SQLite 字符串字段读取，可能为 JSON 字符串或对象，前端展示时兼容处理）。

```json
{
  "code": 200,
  "data": [
    {
      "id": "LOG-1798455437000-a1b2c3", "ts": 1798455437000, "timestamp": 1798455437000,
      "username": "admin", "role": "admin", "commandType": "velocity",
      "params": "{\"linear\":1.3889,\"angular\":0,\"commandId\":\"cmd_1001\"}",
      "result": "success", "message": "速度指令已发布"
    }
  ]
}
```

### 4.6 `GET /api/control/state`（公开）

- **参数**：无。
- **返回字段**：`estopActive`、`speedKmh`、`battery`（百分比数值如 `57.2`）、`mode`（`SIM/MANUAL/AUTO/EMERGENCY`）、`localizationLost`、`bridgeConnected`、`online`、`position`。
- `position` 由 `stateStore.currentPose()` 给出：新鲜 `/gps/fix`（1.5s 内）与 `/imu/data`（3s 内）可用时返回 **GNSS 杆臂补偿后的场地世界坐标 + IMU 航向**（`source: "gnss_imu"`，`x/y` 为场地世界系米制坐标，原点对应 SDF `spherical_coordinates` 经纬度 `31.2304, 121.4737`）；GNSS 过期或无数据时回退 `/odom`（`source: "odom"`）。

```json
{
  "code": 200,
  "data": {
    "estopActive": false, "speedKmh": 0, "battery": 57.4, "mode": "SIM",
    "localizationLost": false, "bridgeConnected": true, "online": true,
    "position": { "x": -3.9964, "y": 0.0001, "theta": 0.0012, "source": "gnss_imu", "vx": 0, "vy": 0, "wz": 0, "at": 1798455437000 }
  }
}
```

---

## 5. AI 任务链与任务模板

### 5.1 坐标系与车端执行语义（重要）

前端「任务与手动控制」页 `taskChainStore.startChain()` 与「任务模板管理」下发按钮均调用 `POST /api/tasks/dispatch`，将步骤映射为 `{ type, params }` 数组（去掉 `id` 与 `expanded`）提交。后端原样发布到 ROS `/task_chain/command`，车端 `mission_runner_node.py` 在**场地世界坐标系（米制，GNSS+IMU 融合优先）**闭环驱动物理小车（`/cmd_vel_auto` → `cmd_mux` → Gazebo），不直接修改车辆位置。

| `type` | `params` 参数 | 车端实际执行逻辑与超时 | 备注 |
|---|---|---|---|
| `nav` | `x`, `y`（米），可选 `waypoints: [{x,y,yaw}]`（非空数组时**只取第一个 `waypoints[0]`**），可选 `label` | 驱动到目标点容差 `tol=0.28m`，最大线速度 `0.85 m/s`；带障碍膨胀感知的安全反应式避障（0.35 m/s 绕行承诺锁防振荡）与停滞倒车脱困；**单目标超过 45s 未完成转 `status: "error"`** | `pathType`、`yaw`、`waypoints[1..]` 车端不逐个执行；前端多航点规划通过「生成导航任务」展开为多个连续 `nav` 步骤下发 |
| `avoid` | `offset`（横向偏移米数，默认 2） | 按小车当前位置与朝向计算 `前向 2m + 横向 offset` 的目标点，最长执行 7s 或提前到达容差 0.35m | `params.x/y` 不被读取；与 UI 快速编排表单一致只需传 `offset` |
| `wait` | `duration`（秒，默认 3） | 原地发送零速保持 `duration` 秒 | |
| `charge` | `{}` | 原地停稳并向物理电池模型发布 `/vehicle/charge_cmd=true` 真实充电：至少保持 3s；若电量 `<21%` 持续充电直至 `≥21%` 或满 `18s`；离开/暂停/停止/急停/完成/退出均强制发 `false` 关闭充电 | 充电时 `/battery_state` 的 `power_supply_status` 为 `CHARGING`，SoC 真实上升（本轮实测单步骤涨幅 **+15.6 个百分点**） |
| `photo` | `camera`（如 `"front"`） | 发布一次 `/snapshot/request`（`std_msgs/msg/String` JSON）并停稳保持 `1.2s` | 后端监听后从 `http://127.0.0.1:8080/snapshot?topic=/camera/image_raw` 抓真实 JPEG 存盘 |
| `park` | `duration`（秒，默认 2） | 停稳保持 `duration` 秒 | |
| `robot` | `{}` | 其他未特化类型按停稳保持处理（默认 2.5s） | |

### 5.2 `POST /api/tasks/dispatch`

- **权限**：`task:manage`；急停锁定返回 **HTTP 423**；支持 `commandId` 幂等。
- **Body 参数**：`steps`（数组，必填；也兼容字段名 `nodes`）与可选 `commandId`。

```json
{
  "commandId": "task_demo_20261228_01",
  "steps": [
    { "type": "nav", "params": { "pathType": "single", "x": -3, "y": -3, "yaw": 0, "waypoints": [{ "x": -3, "y": -3, "yaw": 0 }] } },
    { "type": "avoid", "params": { "offset": 2.5 } },
    { "type": "nav", "params": { "pathType": "single", "x": 5, "y": 3, "yaw": 0, "waypoints": [{ "x": 5, "y": 3, "yaw": 0 }] } },
    { "type": "park", "params": { "duration": 2 } },
    { "type": "photo", "params": { "camera": "front" } }
  ]
}
```

- **成功返回**（HTTP 200）：

```json
{ "code": 200, "msg": "任务已下发", "data": { "accepted": true, "status": "running" } }
```

- **说明**：该 REST 仅返回指令受理回执；**任务实时进度不通过 `/api/ws` 推送，也不写入这个返回值**，而是由车端每 250 ms（4Hz）发布 `/task_chain/status`，前端 `taskChainStore` 通过 `roslib` 订阅该话题更新进度条与状态，也可通过下节 `GET /api/tasks/status` 轮询。

### 5.3 `POST /api/tasks/control`

- **权限**：`task:manage`；`resume` 在急停锁定期返回 HTTP 423。
- **Body 参数**：`{ "action": "pause" | "resume" | "stop", "commandId": "可选" }`。
- **返回映射**：`pause → status:"paused"`、`resume → status:"running"`、`stop → status:"stopped"`（注意终止状态是 `"stopped"`）。

```json
{ "action": "pause" }
```

```json
{ "code": 200, "msg": "操作成功", "data": { "accepted": true, "status": "paused" } }
```

非法 `action` 返回 HTTP 200 + `{ "code": 400, "msg": "action 仅支持 pause / resume / stop" }`。

### 5.4 `GET /api/tasks/status`（公开）

- **参数**：无。
- **返回字段（snake_case，来自车端 `/task_chain/status` 原样缓存）**：

| 字段 | 类型 | 说明 |
|---|---|---|
| `status` | string | `idle` / `running` / `paused` / `completed` / `stopped` / `error` |
| `current_step` | number | 当前步骤序号（`running` 时为 1 起始的 `step_idx+1`；`completed` 时为 `total`） |
| `total` | number | 步骤总数 |
| `progress` | number | 百分比 0–100（`completed` 时严格为 `100`） |
| `current_step_name` | string | 当前步骤 `type` 名（如 `"nav"`、`"charge"`、`"photo"`） |
| `remaining_sec` | number | 按预计总时长估算的剩余秒数（非运行态为 0） |
| `reason` | string | 失败/终止原因（如超时原因、急停终止原因；正常完成为空字符串） |
| `note` | string | 运行中实时说明（如「前往目标点 (-3.0, -3.0)（距当前 2.31m）」；非运行态为空字符串） |

```json
{
  "code": 200,
  "data": {
    "status": "running", "current_step": 1, "total": 5, "progress": 32.5,
    "current_step_name": "nav", "remaining_sec": 18,
    "reason": "", "note": "前往目标点 (-3.0, -3.0)（距当前 1.12m）"
  }
}
```

### 5.5 任务模板 CRUD（持久化在 SQLite `templates` 表）

出厂数据库只在空库时写入 3 个账号、6 条告警规则与 **3 个出厂模板**（历史/告警/日志严格 0 预填）；后续启动不会覆盖用户在数据库里的修改。

| 方法 | 路径 | 权限 | 参数 | 返回说明与示例 |
|---|---|---|---|---|
| GET | `/api/task/template/list` | `authRequired` | Query：`pageNum`（默认 1）、`pageSize`（默认 20）、`keyword`（匹配名称/编码/起终点/备注，不区分大小写）、`enabled`（`"true"`/`"false"`） | `{ "code": 200, "msg": "查询成功", "rows": [ ... ], "total": 3 }` |
| GET | `/api/task/template/all` | `authRequired` | 无 | `{ "code": 200, "data": [ ...模板对象 ] }`（按 `priority` 升序排列） |
| GET | `/api/task/template/:id` | `authRequired` | 路径参数 `id` | `{ "code": 200, "data": { ... } }`；不存在时 `data: null`（HTTP 200） |
| POST | `/api/task/template/add` | `task:manage` | 模板字段（`id` 可省略自动生成；`code/name/sourcePoint/destPoint/priority/enabled/remark/steps`） | `{ "code": 200, "msg": "新增成功", "data": { "id": 1798455500000 } }` |
| PUT | `/api/task/template/edit` | `task:manage` | Body 必带 `id`，其余字段与旧值浅合并（`...prev, ...body`）并自动更新 `updateTime` | `{ "code": 200, "msg": "修改成功", "data": { ...合并后完整模板 } }`；不存在 HTTP 200 + `code:404` |
| DELETE | `/api/task/template/:id` | `task:manage` | 路径参数 `id` 支持英文逗号分隔多个 ID（如 `3,4`） | `{ "code": 200, "msg": "删除成功" }` |
| PUT | `/api/task/template/changeStatus` | `task:manage` | `{ "id": 1, "enabled": false }` | `{ "code": 200, "data": { ...更新后模板 } }`；模板不存在 HTTP 200 + `code:404` |

- **单个模板对象示例**（坐标均为场地世界系米制坐标）：

```json
{
  "id": 1, "code": "TPL_DEMO_001", "name": "A点→避障→B点→停车→拍照",
  "navigationMapId": 1, "sourcePoint": "A(出发区)", "destPoint": "B(北侧巡检点)",
  "priority": 1, "enabled": true, "remark": "出厂模板：A点出发、避障绕行、B点到达、停车制动并定点拍照",
  "steps": [
    { "id": "tn_seed_1", "type": "nav", "params": { "pathType": "single", "x": -3, "y": -3, "yaw": 0, "waypoints": [{ "x": -3, "y": -3, "yaw": 0 }], "label": "A(出发区)" }, "expanded": true },
    { "id": "tn_seed_2", "type": "avoid", "params": { "offset": 2.5 }, "expanded": true },
    { "id": "tn_seed_3", "type": "nav", "params": { "pathType": "single", "x": 5, "y": 3, "yaw": 0, "waypoints": [{ "x": 5, "y": 3, "yaw": 0 }], "label": "B(北侧巡检点)" }, "expanded": true },
    { "id": "tn_seed_4", "type": "park", "params": {}, "expanded": true },
    { "id": "tn_seed_5", "type": "photo", "params": { "camera": "front" }, "expanded": true }
  ],
  "createTime": "2026-12-28 19:00:00", "updateTime": "2026-12-28 19:00:00"
}
```

- 另外 2 个出厂模板：
  - `id: 2, code: "TPL_PATROL_002", name: "日常定点巡检"`：nav `(-4, 2)` → wait `3s` → nav `(-2.6, 4.8)`（避开 `obs_box_2`）→ photo `front`。
  - `id: 3, code: "TPL_CHARGE_003", name: "低电回充补能流程"`：nav `(-1, -5)`（`destPoint: "充电补能区(-1,-5)"`）→ charge → park。

---

## 6. 告警与规则接口

### 6.1 告警对象字段结构（来自 `server/alarmEngine.js`）

| 字段 | 类型 | 说明 |
|---|---|---|
| `alarmId` | string | 唯一 ID，格式 `ALM-<base36时间戳>-<序号>`，如 `ALM-MY75XJWA-5` |
| `type` | string | 英文类型键：`offline` / `low_battery` / `overspeed` / `obstacle_near` / `loc_lost` / `sensor_anomaly` |
| `category` | string | **规则中文标签**（如 `"设备离线"`、`"车速超限"`、`"电量低"`，取自规则的 `label` 字段） |
| `severity` | string | `"ERROR"` 或 `"WARN"`（由规则配置决定） |
| `title` | string | 告警标题（`<label>告警`，如 `"设备离线告警"`） |
| `message` | string | 包含真实触发值与阈值的描述文本 |
| `triggerValue` | number \| string | 真实触发值（数值型为主；温度非数值异常时为 `"null(NaN)"` 等字符串） |
| `threshold` | number | 触发时规则阈值 |
| `unit` | string | 单位（`ms`、`%`、`km/h`、`m`、空串、`℃`） |
| `vehicleName` | string | 固定 `"UGV-01 巡检无人车"` |
| `acked` | boolean | 是否已人工确认（初始 `false`） |
| `recovered` | boolean | 是否已自动恢复（触发条件消失或规则禁用后置 `true`） |
| `createdAt` | string | ISO 格式首次触发时间 |
| `timestamp` | number | 首次触发毫秒时间戳（记录入库时间） |

### 6.2 `GET /api/ops/monitor/alarms`

- **权限**：`authRequired`。
- **Query 参数（后端实际支持的全部参数）**：`type`（精确匹配 `type`）、`category`（精确匹配 `category` 中文标签）、`severity`（不区分大小写匹配 `ERROR/WARN`）、`acked`（`"true"` 或 `"false"`）、`keyword`（在 `title`、`message`、`category`、`alarmId` 中不区分大小写包含匹配）。后端固定先取最新 2000 条再过滤，**按 `ts` 倒序返回数组 `data`**。
- **注意**：VM 后端告警查询**不解析 `from/to` 时间范围参数**（历史时间范围请用 `/api/history/trajectory` 或在前端对返回列表自行过滤；离线 Mock 同样以实际代码为准）。
- **返回示例**：

```json
{
  "code": 200,
  "data": [
    {
      "alarmId": "ALM-MY75XJWA-5", "type": "overspeed", "category": "车速超限",
      "severity": "WARN", "title": "车速超限告警", "message": "真实车速 18.00 km/h 超过阈值 12 km/h",
      "triggerValue": 18, "threshold": 12, "unit": "km/h", "vehicleName": "UGV-01 巡检无人车",
      "acked": false, "createdAt": "2026-12-28T10:57:16.282Z", "timestamp": 1798455436282, "recovered": true
    }
  ]
}
```

### 6.3 `POST /api/ops/monitor/alarms/:alarmId/ack`

- **权限**：`alarm:ack`（`admin`、`operator` 可调用，`viewer` 返回 HTTP 403）。
- **参数**：路径参数 `alarmId`。
- **返回示例**：`{ "code": 200, "data": true }`；若告警 ID 不存在，HTTP 200 返回 `{ "code": 200, "data": false, "msg": "告警记录不存在" }`。确认后更新 SQLite 并向 `/api/ws` 广播 `alarm_update`。

### 6.4 `GET /api/alarms/rules` 与 `PUT /api/alarms/rules`

- **GET**：`authRequired`，返回 `{ "code": 200, "data": [规则对象] }`。
- **PUT**：`alarm:rule`（仅 `admin`），Body 可以是规则数组，也可以是 `{ "rules": [...] }`。保存到 SQLite `rules` 表并立即替换内存规则重新评估告警。空数组或非数组返回 HTTP 200 + `{ "code": 400, "msg": "规则数组不能为空" }`。
- **规则对象与默认值**：

```json
[
  { "key": "offline", "type": "offline", "label": "设备离线", "enabled": true, "threshold": 3000, "unit": "ms", "severity": "ERROR" },
  { "key": "low_battery", "type": "low_battery", "label": "电量低", "enabled": true, "threshold": 20, "unit": "%", "severity": "WARN" },
  { "key": "overspeed", "type": "overspeed", "label": "车速超限", "enabled": true, "threshold": 12, "unit": "km/h", "severity": "WARN" },
  { "key": "obstacle_near", "type": "obstacle_near", "label": "障碍物距离过近", "enabled": true, "threshold": 0.8, "unit": "m", "severity": "ERROR" },
  { "key": "loc_lost", "type": "loc_lost", "label": "定位丢失", "enabled": true, "threshold": 0, "unit": "", "severity": "ERROR" },
  { "key": "sensor_anomaly", "type": "sensor_anomaly", "label": "传感器数据异常", "enabled": true, "threshold": 50, "unit": "℃", "severity": "WARN" }
]
```

---

## 7. AI 路径规划接口

### `POST /api/planning/route`

- **权限**：`authRequired`。
- **Body 参数**：

| 字段 | 必填 | 类型与说明 |
|---|---|---|
| `origin` | 可选 | `{ "lat": number, "lng": number }`（WGS-84）；不传时自动取当前 `/gps/fix` 经纬度 |
| `destination` | 必填 | `{ "lat": number, "lng": number }`（WGS-84，须在场地 20×16m 可通行区域内） |
| `waypoints` | 可选 | 途经点数组 `[{ "lat": number, "lng": number }, ...]`，按顺序分段规划 |
| `avoidZones` | 可选 | 自定义额外避障圆 `[{ "lat": number, "lng": number, "radius": 2 }]`（半径单位米，默认 3m） |

- **规划实现说明（`server/plannerCore.js`）**：
  1. 坐标统一在场地世界米制系（`ORIGIN_LAT=31.2304`、`ORIGIN_LNG=121.4737`，与 SDF 经纬原点一致）。SLAM `/map` 栅格通过当前 `/amcl_pose` 与融合世界位姿求得的刚体变换 `worldToMap` 做**逐格逆映射采样**（避免 SLAM `map` 原点漂移导致的错位），规划栅格分辨率 0.2m；若 SLAM 位姿过期（>3s）则回退实时 `/scan` 激光投影栅格（乘上真实航向 `robotTheta`）。
  2. 对障碍栅格按 **0.45m 车体安全半径膨胀**，场地边界外留 0.5m 安全余量，防止规划路径贴箱边导致物理擦碰。
  3. 对每段起终点/途经点之间运行 8 邻域 A*（禁斜穿墙角）；**不可达直接返回错误，绝不退化为穿墙直线**。在膨胀栅格上做**视线可达拉绳简化（string-pulling）**，保留精确起终点与用户途经点，输出顶点更少、相邻段无碰撞的折线 `meterPoints`。
  4. 后端将 `meterPoints` 转换回 SLAM `map` 坐标并以 `frame_id: "map"` 发布 `nav_msgs/msg/Path` 到 `/plan` 与 `/local_plan`（供前端 SLAM 画布正确叠加显示）；REST 响应返回场地世界系结果。

- **请求示例**：

```json
{
  "origin": { "lat": 31.230355, "lng": 121.473689 },
  "destination": { "lat": 31.230422, "lng": 121.473747 },
  "waypoints": [],
  "avoidZones": []
}
```

- **成功返回示例**（字段名为真实的 `distanceMeters / estimatedSeconds / waypointsCount / meterPoints`）：

```json
{
  "code": 200,
  "data": {
    "points": [
      { "lat": 31.2303551, "lng": 121.4736894 },
      { "lat": 31.2303772, "lng": 121.4737251 },
      { "lat": 31.2304224, "lng": 121.4737472 }
    ],
    "meterPoints": [
      { "x": -1.0, "y": -5.0 },
      { "x": 1.4, "y": -3.8 },
      { "x": 4.5, "y": 2.5 }
    ],
    "distanceMeters": 9.5,
    "estimatedSeconds": 8,
    "waypointsCount": 0,
    "frame": "world"
  }
}
```

- **失败返回**：参数缺失/无效或栅格不可达时返回 HTTP 200 + `{ "code": 400, "msg": "origin 与 destination 必须包含有效经纬度" }` 或 `"起点或终点被障碍物阻挡，在真实地图栅格上无可达路径"`。
- **与任务下发的关系**：规划接口本身只计算并广播路径，不会自动启动任务。前端 `PlanningPanel` 提供「生成导航任务」按钮，将 `data.meterPoints` 仅做相邻近点合并（保持相邻线段不变、不跨点跳采），展开为连续的 `{ type: 'nav', params: { x, y, pathType: 'single', waypoints: [{x, y}] } }` 步骤加末尾 `{ type: 'park' }` 步骤写入任务链编排，再由用户点击「下发任务」调用 `/api/tasks/dispatch` 执行（该闭环已在零 Mock 环境实测 `completed`）。

---

## 8. 历史数据、抓拍、地图、跟随与视频接口

### 8.1 历史轨迹与传感器查询

- `GET /api/history/trajectory`、`GET /api/history/sensors`
- **权限**：`authRequired`。
- **Query 参数**：`from`、`to`（可选，毫秒时间戳数字或 `Date.parse` 可解析的日期字符串）、`maxPoints`（可选，默认 3000，服务端截断在 `[2, 10000]`）。
- **抽样方式**：SQLite `ROW_NUMBER() OVER (ORDER BY ts ASC)` 在 SQL 内按等步行号抽取 `maxPoints` 个点（包含首尾行），不将全表拉入 Node 内存。
- **写入周期与保留策略**：后端在线且有新鲜定位（`/odom` 或 `/amcl_pose` 在 3s 内）时每 **500 ms** 写一条轨迹（经纬度优先取新鲜 `/gps/fix`，保证地图位置为真实世界位置；`source` 字段为 `manual` / `alarm` / `normal`）；每 **1 s** 写一条传感器数据；历史数据保留最近 **7 天**，每 24 小时事务清理一次过期记录。

- **轨迹返回示例**（字段为 `ts, lng, lat, source, speedKmh, battery, mode`）：

```json
{
  "code": 200,
  "data": [
    { "ts": 1798455436000, "lng": 121.47369, "lat": 31.230355, "source": "normal", "speedKmh": 0, "battery": 57.2, "mode": "SIM" },
    { "ts": 1798455436500, "lng": 121.473691, "lat": 31.230356, "source": "manual", "speedKmh": 3.24, "battery": 57.2, "mode": "SIM" }
  ]
}
```

- **传感器返回示例**（嵌套结构 `imu` 与 `env`，顶层 `temperature/radar/ultrasonic`）：

```json
{
  "code": 200,
  "data": [
    {
      "ts": 1798455437000, "temperature": 24.0,
      "imu": { "ax": 0.01, "ay": -0.02, "az": 9.81 },
      "env": { "temperature": 24.0, "humidity": 52.0, "pressure": 1013.25 },
      "radar": 4.13, "ultrasonic": 3.86
    }
  ]
}
```

### 8.2 真实相机抓拍列表与静态图片

- `GET /api/history/photos`（`authRequired`）
  - 数据来源：任务执行到 `photo` 步骤时车端发布 `/snapshot/request`，后端异步请求 `http://127.0.0.1:8080/snapshot?topic=/camera/image_raw` 把真实 JPEG 写入 `data/photos/photo_<落盘毫秒时间戳>.jpg`（同时写 `photo_capture` 日志）。
  - 返回最新 **100** 张（按 `ts` 倒序），每项字段：`id`（文件名去扩展名，如 `photo_1798455518484`，**跨查询稳定不变**）、`url` 与 `path`（均为 `/history-photos/<文件名>`）、`name`（文件名）、`ts`（JPEG 落盘毫秒时间戳，从文件名解析，**不是查询响应时间**）。

```json
{
  "code": 200,
  "data": [
    { "id": "photo_1798455518484", "url": "/history-photos/photo_1798455518484.jpg", "path": "/history-photos/photo_1798455518484.jpg", "name": "photo_1798455518484.jpg", "ts": 1798455518484 }
  ]
}
```

- `GET /history-photos/<file>`（公开静态访问）：返回 JPEG 二进制内容。前端历史回放页在回放游标 `currentTime` 与某张照片 `ts` 差值绝对值 `≤ 5000 ms` 时展示最近的一张，否则显示「该时段暂无真实相机抓拍存档」。

### 8.3 地图保存与健康检查

- **保存画笔修补栅格**：以下 **5 个路径等价**（均为 `POST`、`authRequired`）：`/api/map/save_edited`、`/api/map/editor`、`/map/save_edited`、`/api/map/save`、`/map/save`。
  - Body 参数：`width`、`height`、`resolution`（默认 0.05）、`origin`（`{x,y}`）、`data`（长度须 ≥ `width*height` 的占用栅格整数数组，-1 未知、0~100 占用率）。
  - 行为：在 `data/maps/` 写入独立快照文件 `map_edited_<ts>.pgm` 与 `map_edited_<ts>.yaml`（PGM 行序按 ROS 惯例翻转，未知像素 205、障碍像素 0、自由像素最高 254），发布 `/map_edited`（`nav_msgs/msg/OccupancyGrid`）与 `/map_convert_status` 状态，**不抢占 SLAM 实时 `/map` 话题**。
  - 成功返回：

```json
{
  "code": 200, "success": true, "message": "地图保存成功",
  "data": { "ok": true, "message": "地图已保存到 VM 磁盘", "path": "/home/ugv/ugv_server/data/maps/map_edited_1798455532367.yaml" }
}
```

  - 尺寸与数据长度不符时返回 HTTP 200 + `{ "code": 400, "msg": "地图尺寸与数据长度不匹配" }`。

- **健康检查**：`GET /api/map/save_edited/health`（公开）→ `{ "code": 200, "ok": true, "status": "ok" }`。**VM 后端只注册带 `/api` 前缀的这个 health 路径**（`/map/save_edited/health` 未注册，返回 404）。
- **官方 SLAM 地图保存**：通过 rosbridge 向 `/map_convert_cmd`（`std_msgs/msg/String`）发布 `{"data":"{\"cmd\":\"save_map\"}"}`，车端 `mission_runner` 真实异步调用 `/slam_toolbox/save_map` 服务写盘，再把结果发布到 `/map_convert_status`（`{"status":"done","detail":"SLAM 地图已保存至 ...","path":"...","timestamp":...}`），而不是写死返回 `done`。

### 8.4 视觉跟随接口（均需 `authRequired`）

跟随闭环的车端实时控制由 `mission_runner` 内 `follow_logic.py` 完成（订阅 `/follow/roi` `RegionOfInterest`、`/follow/lock` `Int32MultiArray`、`/follow/mode_cmd` 与 `/yolo_detections` 像素分割框，实现尾随 `trace`、平行 `parallel`、环绕 `orbit` 三种差速控制律；前向障碍小于安全距离限速/停障，丢目标超 0.6s 停车）。REST 接口用于下发运行开关/模式并同步记录后端状态；前端同时通过 `roslib` 直发 `/follow/roi` 与 `/follow/lock` 消息给车端。

| 方法 | 路径 | Body 参数 | 行为与返回说明 |
|---|---|---|---|
| POST | `/api/follow/start` | `{}` | 置 `running=true` 并发布 `/follow/mode_cmd` `{running:true, mode}`；若 rosbridge 不可达回滚 `running=false` 且返回 `ok:false`（HTTP 200） |
| POST | `/api/follow/stop` | `{}` | 置 `running=false` 并清空 `roi/locked/targetId`，下发 `/follow/mode_cmd` |
| POST | `/api/follow/config` | `{ "mode": "trace" \| "parallel" \| "orbit", ...可选参数 }` | 校验模式合法性（非法返回 HTTP 200 + `code:400`），更新 `mode` 与 `config` 并发布 `/follow/mode_cmd`（携带真实 `running` 标志，未运行不会误启动） |
| POST | `/api/follow/roi` | `{ "x": 100, "y": 60, "width": 120, "height": 90 }`（框选像素坐标对象） | 后端记录 `roi` 字段（实际控制消息由前端直发 ROS `/follow/roi`） |
| POST | `/api/follow/lock` | `{ "locked": true, "target_id": 0 }`（或 `{ "locked": false }`） | 后端记录 `locked` 与 `targetId`（若未传 `locked` 则按 `target_id !== -1` 推导） |
| GET | `/api/follow/status` | 无 | 返回当前跟随状态快照 |

统一返回结构示例：

```json
{
  "code": 200, "ok": true, "detail": "跟随模式已下发至车端控制节点",
  "running": true, "mode": "orbit", "roi": null, "locked": true, "targetId": 0, "config": { "mode": "orbit" },
  "data": { "running": true, "mode": "orbit", "roi": null, "locked": true, "targetId": 0, "config": { "mode": "orbit" } }
}
```

### 8.5 视频与诊断接口

- `GET /api/video/hls-info`（**公开无鉴权**）：

```json
{ "code": 200, "data": { "mode": "mjpeg", "durationSec": 0, "sources": { "front": "", "rear": "", "left": "", "right": "" } } }
```

  说明：external 零 Mock 模式下前端直接使用 VM 官方 `web_video_server`（端口 8080）播放 MJPEG：
  - 视频流：`http://192.168.88.128:8080/stream?topic=/camera/image_raw`（也支持 `?topic=...&quality=85` 画质参数）。
  - 单帧快照：`http://192.168.88.128:8080/snapshot?topic=/camera/image_raw`。
  - **重要**：URL 查询参数 `topic` 值里的斜杠 `/` **不能编码成 `%2F`**，否则 `web_video_server` 的话题名匹配失败返回错误。

- `GET /api/server/info`（公开，用于核验零 Mock 后端身份与零预填）：

```json
{
  "code": 200,
  "data": {
    "service": "ugv-real-server", "zeroMockBackend": true,
    "serverStartAt": 1798455237484, "dbCreatedAt": 1798447158392,
    "stats": { "dbCreatedAt": 1798447158392, "users": 3, "rules": 6, "templates": 3, "alarms": 66, "track": 16187, "sensor": 8097, "logs": 119 },
    "bridgeConnected": true, "rosbridgeUrl": "ws://127.0.0.1:9090"
  }
}
```

  `dbCreatedAt` 为 SQLite 首次建库时间戳（存于 `meta` 表），用于核验所有历史轨迹与传感器记录的时间均晚于建库时间（零预填）。

---

## 9. WebSocket 与 rosbridge 协议

### 9.1 业务实时总线 `ws://192.168.88.128:3001/api/ws`

- **连接与心跳**：连接成功后服务端立即发送 `{ "type": "hello", "data": { "ts": ... } }`；客户端可发送文本帧 `{"type":"ping","timestamp":123456}`，服务端回复 `{"type":"pong","timestamp":123456}`。
- **服务端主动广播消息类型（VM 真实后端全部就以下 4 类业务消息 + 连接帧）**：

| `type` | `data` 结构 | 触发时机 |
|---|---|---|
| `hello` | `{ "ts": 1798455436000 }` | WebSocket 建立连接时 |
| `pong` | `{ "timestamp": ... }`（平铺于消息顶层：`{"type":"pong","timestamp":...}`） | 收到 `ping` 时 |
| `alarm` | 单条告警对象（结构见 §6.1） | 新告警触发时 |
| `alarm_update` | 更新后的完整告警对象（`recovered=true` 或 `acked=true`） | 告警恢复或人工确认时 |
| `estop` | `{ "active": true, "timestamp": 1798455436000 }` | 急停触发或解除时 |

> **与离线 Mock 的重要差异**：VM 真实后端的 `/api/ws` **不广播 `task_status`**。AI 任务进度由前端 `taskChainStore` 通过 `roslib` 订阅官方 rosbridge（9090）的 **`/task_chain/status`** 话题实时获取（4Hz）；因此不打开业务 `/api/ws` 也不影响任务进度显示（业务 `/api/ws` 主要负责告警与急停的即时广播与通知提示音）。

### 9.2 浏览器 ROS 鉴权网关 `ws://192.168.88.128:3001/api/rosbridge`（内部上游官方 rosbridge `ws://127.0.0.1:9090`）

- **正式零 Mock 架构（安全收口，修复 P0 旁路）**：VM 官方 `rosbridge_server` 绑定 **`address:=127.0.0.1`（仅本机回环，外部网络无法直连 9090）**。浏览器前端（`roslib` 与 `sensor` store 的 altara 适配器）统一连接 VM 后端 3001 上的鉴权网关 **`/api/rosbridge?token=<Admin-Token>`**；开发态 5173 通过 Vite `/api` 代理（`ws:true`）同源访问网关。离线 Mock 也在 3001 提供同名 `/api/rosbridge` 并执行同等 ACL；Mock 独立 9090 端口仅供本机离线测试只读订阅探针。
- **握手与逐帧鉴权**：
  - 握手缺少有效 `token`、Token 过期或已被注销 → 返回 HTTP `401` 拒绝升级。连接期间若用户退出登录/被删除 Token/角色被修改，下一条帧实时重查会话并拒绝或断开连接（关闭码 `4401`）。
  - 每个浏览器网关连接对应一条独立的网关→回环上游 `ws://127.0.0.1:9090` 连接，转发上游 `publish` 消息给订阅者。
  - 被拒绝的操作不转发到车端、不中断只读遥测订阅：返回标准 rosbridge `{ "op": "status", "level": "error", "msg": "403 ...", "id": "<原帧id>" }`（被拒绝的 `call_service` 另回 `{ "op": "service_response", "result": false, ... }`），并按每连接 5 秒限频写入 `ros_acl_reject` 审计日志。
- **网关 ACL 白名单（`server/rosAcl.js` 纯函数判定）**：

| 操作（`op`） | 允许范围 | 权限与约束 |
|---|---|---|
| `subscribe` / `unsubscribe` | 所有话题 | 有效登录会话即可（只读遥测） |
| `call_service` | `/rosapi/` 前缀（如 `/rosapi/topics`、`/rosapi/get_time`） | 其余一切服务调用拒绝（改走后端 REST） |
| `advertise` / `unadvertise` / `publish` | `/cmd_vel`、`/cmd_vel_*`、`/twist_mux/input/teleop` | `control:manual`；急停锁存期间仅放行零速度（非零拒绝） |
| 同上 | `/safety_status`、`/emergency_stop` | `control:manual`；`data:true` 随时允许；`data:false` **仅当后端 `estopActive=false` 时**允许（解锁必须走 `/api/control/estop/release`） |
| 同上 | `/inspection_cmd`、`/waypoint_user_path` | `task:manage`；`inspection_cmd` 的 `start`/`resume` 在急停锁存时拒绝 |
| 同上 | `/map_convert_cmd` | `control:manual`（保存栅格地图） |
| 同上 | `/initialpose`、`/map_editor/update` | 正式零 Mock 网关**拒绝**（仅离线 Mock 网关允许 `control:manual` 使用） |
| 其他全部发布话题（如 `/goal_pose`、`/follow/*`、`/task_chain/command`、`/ugv/gz_cmd_vel`、`/odom` 等） | 拒绝浏览器直发 | 防止绕过 RBAC 驱动物理车（BUG-005） |
| `advertise_service` / `service_response` / `send_action_goal` / `advertise_action` 等 | 一律拒绝 | 禁止浏览器冒充 ROS 服务/动作服务器 |

- 以下为后端自身（`server/` 内 `rosClient` 直连回环 `127.0.0.1:9090`）或经网关允许转发的话题总表。VM 官方 rosbridge 启动文件为 `rosbridge_websocket_launch.xml`（`address:=127.0.0.1`）。
- 断线重连参数（`src/config/index.ts`）：初始退避 `1000 ms`、最大退避 `8000 ms`、最多重连 `8` 次、单次连接超时 `4500 ms`，重连成功后自动恢复全部订阅描述符；用户可在顶部栏「自动重连」开关控制。本次零 Mock 实测真实重启 VM 上 rosbridge 进程后，前端自动检测离线并在 rosbridge 恢复后自动回在线（19/19 验收项之一）。

- **主要订阅话题（VM 真实存在，ROS2 Humble 消息类型）**：

| 话题 | 消息类型 | 频率/来源 | 用途 |
|---|---|---|---|
| `/odom` | `nav_msgs/msg/Odometry` | 30Hz（DiffDrive 轮式里程计，经桥接） | 速度参考与里程计备用（位置长期控制以 GNSS+IMU 融合为准） |
| `/amcl_pose` | `geometry_msgs/msg/PoseWithCovarianceStamped` | `tf_pose_bridge` 由真实 TF `map->base_link` 转换 | SLAM 位姿显示与 `map↔world` 对齐参考 |
| `/gps/fix` | `sensor_msgs/msg/NavSatFix` | 5Hz，Gazebo `navsat` 物理传感器 | 经纬度、海拔、GNSS 世界定位融合 |
| `/imu/data` | `sensor_msgs/msg/Imu` | 30Hz，Gazebo 物理 IMU | 加速度/陀螺仪曲线与绝对航向融合 |
| `/scan` | `sensor_msgs/msg/LaserScan` | 约 9.9Hz（SDF 目标 10Hz），360 线 | 激光点云散点、障碍物标注、SLAM、局部避障 |
| `/map` | `nav_msgs/msg/OccupancyGrid` | `slam_toolbox` 实时建图 | SLAM 栅格地图显示与 A* 规划栅格 |
| `/battery_state` | `sensor_msgs/msg/BatteryState` | 2Hz，库仑积分物理电池模型 | 剩余电量与充电状态 |
| `/robot_mode` | `std_msgs/msg/String` | 4Hz | 当前运行模式标签 |
| `/vehicle/telemetry` | `std_msgs/msg/String`（JSON 字符串 `data`） | 4Hz，`mission_runner` 汇总 | 车端心跳（离线判定唯一心跳源）、速度、CPU/内存负载、电量、航向、障碍距离、`localizationLost`、`estopActive` |
| `/task_chain/status` | `std_msgs/msg/String`（JSON 字符串 `data`） | 4Hz，`mission_runner` | 任务状态、进度、当前步骤、`reason` 与 `note`（字段同 §5.4） |
| `/plan` `/local_plan` | `nav_msgs/msg/Path` | 规划接口发布 | 地图上的全局/局部规划折线绘制 |
| `/map_convert_status` | `std_msgs/msg/String`（JSON 字符串 `data`） | 地图保存完成/失败时 | 官方 SLAM 保存与快照保存结果回执 |
| `/yolo_detections` | `std_msgs/msg/String`（JSON 字符串 `data`） | 最高 4Hz，真实相机 RGB 蓝色块阈值分割 | 跟随目标检测框 `{detections:[{x_min,y_min,x_max,y_max}],...}` |

- **`/vehicle/telemetry` JSON 内嵌结构示例**（`msg.data` 解析后的对象）：

```json
{
  "speedKmh": 2.52, "heading": 87.4, "cpuLoad": 19.3, "memLoad": 41.8, "gpuLoad": 0.0,
  "battery": 57.2, "obstacleDistance": 3.84, "localizationLost": false,
  "estopActive": false, "x": -2.45, "y": 1.36, "mode": "SIM", "timestamp": 1798455437000
}
```

- **主要发布/指令话题**：

| 话题 | 消息类型 | 发布方与说明 |
|---|---|---|
| `/cmd_vel` | `geometry_msgs/msg/Twist` | 手动控制速度指令（后端 `/api/control/command` 或前端 roslib），进 `cmd_mux` 仲裁 |
| `/cmd_vel_auto` | `geometry_msgs/msg/Twist` | 车端自主任务/跟随闭环输出（10Hz），进 `cmd_mux` 仲裁 |
| `/safety_status` `/emergency_stop` | `std_msgs/msg/Bool` | 急停 `true` 锁定、解锁 `false`（`cmd_mux` 立即刹停） |
| `/task_chain/command` | `std_msgs/msg/String` | JSON：`{"steps":[...],"commandId":"..."}` 下发新任务，或 `{"cmd":"pause"|"resume"|"stop"}` 控制任务 |
| `/test_condition` | `std_msgs/msg/String` | JSON：`{"condition":"overspeed_drive","ts":...}`，供 `cmd_mux` 与 `physical_models` 调整物理测试参数 |
| `/follow/mode_cmd` | `std_msgs/msg/String` | JSON：`{"running":true,"mode":"trace"}` |
| `/follow/roi` | `sensor_msgs/msg/RegionOfInterest` | 框选区域 `{x_offset, y_offset, width, height, do_rectify:false}` |
| `/follow/lock` | `std_msgs/msg/Int32MultiArray` | 锁定框 `[flag, 0, x, y, w, h]` 或解锁 `[-1, -1]` |
| `/map_convert_cmd` | `std_msgs/msg/String` | JSON 字符串 `{"cmd":"save_map"}` 触发官方 SLAM 保存服务 |

- **rosbridge 原始 JSON 消息示例**：

订阅里程计（含 100ms 节流）：

```json
{ "op": "subscribe", "id": "sub_odom_1", "topic": "/odom", "type": "nav_msgs/msg/Odometry", "throttle_rate": 100 }
```

发布手动速度指令（前进 0.8 m/s）：

```json
{ "op": "advertise", "topic": "/cmd_vel", "type": "geometry_msgs/msg/Twist" }
{ "op": "publish", "topic": "/cmd_vel", "msg": { "linear": { "x": 0.8, "y": 0, "z": 0 }, "angular": { "x": 0, "y": 0, "z": 0 } } }
```

服务调用示例（查询全部话题）：

```json
{ "op": "call_service", "id": "svc_1", "service": "/rosapi/topics", "args": {} }
```

---

## 10. 前端 REST → 后端 → ROS2 / 物理执行链路对照表

| 业务功能 | 前端调用 | VM 后端动作 | ROS2 / 仿真链路 | 状态与结果回流 |
|---|---|---|---|---|
| 手动速度控制 | `POST /api/control/command` (`velocity`) | 限速 ≤5 km/h、急停 423 闸、幂等缓存、写日志 | 发布 `/cmd_vel` → `cmd_mux`（手动优先，300ms 有效）→ `/ugv/gz_cmd_vel` → Gazebo `/ugv/cmd_vel` | `/odom` 与 `/vehicle/telemetry` 4Hz 回流更新车速与融合位置 |
| 急停与解锁 | `POST /api/control/estop` / `/release` | 持久化 `estopActive`、广播 `estop`、写日志 | `/safety_status` `/emergency_stop` + 零速 `/cmd_vel` → `cmd_mux` 锁存零速 | 锁定中控制接口 HTTP 423；解锁后恢复 |
| AI 任务下发与控制 | `POST /api/tasks/dispatch`、`/control` | 单一发布源写 `/task_chain/command`、幂等、写日志 | `mission_runner` 按 `drive_toward`（GNSS+IMU 融合位姿）与避障/补能/拍照逻辑驱动 `/cmd_vel_auto` | `/task_chain/status`（4Hz）→ rosbridge → `taskChainStore` 与 `GET /api/tasks/status` |
| 真实工况告警 | `POST /api/control/test-condition` | 转发 `/test_condition` 或对 `mission_runner` SIGSTOP 5s（绝不直写告警表） | 改变小车速度/障碍距离/电池放电倍率/热惯性目标温度/心跳静默 | `alarmEngine` 每 400ms 按阈值计算 → 写 `alarms` 表 → `/api/ws` 广播 `alarm`/`alarm_update` |
| AI 路径规划 | `POST /api/planning/route` | 世界系逆映射栅格 + 0.45m 膨胀 + A* + 拉绳简化 | 发布 `/plan`、`/local_plan`（`map` 系 Path）供 SLAM 画布显示 | REST 返回 `meterPoints`/`points` → 前端「生成导航任务」展开为 `nav` 步骤链 → `/api/tasks/dispatch` |
| 定点拍照与回放 | 任务内 `photo` 步骤（或订阅 `/snapshot/request`） | 订阅 `/snapshot/request` → HTTP 抓 `8080/snapshot` → 写 `photo_<ts>.jpg` | Gazebo 前视相机 → `parameter_bridge` → `/camera/image_raw` → `web_video_server`（8080） | `/api/history/photos` 列表 + `/history-photos/*.jpg`；前端按游标 ±5s 匹配 |
| 保存修补地图 | `POST /api/map/save_edited`（`control:manual`） | 写独立 `map_edited_<ts>.pgm/.yaml` 快照（未知保持 `205`），发 `/map_edited` | `/map_edited` 独立于 SLAM `/map` | REST 返回 yaml 路径并写日志，画布继续显示实时 SLAM 图 |
| 官方 SLAM 建图保存 | 前端 roslib 经网关发 `/map_convert_cmd`（`control:manual`）或 `POST /api/maps/save` | 网关校验 `control:manual`；`POST /api/maps/save` 直接调 `callService` | `/map_convert_cmd` 由 `mission_runner` 调 `/slam_toolbox/save_map`；或后端直调该服务 | `/map_convert_status` `done`/`error`；`POST /api/maps/save` 同步返回落盘路径 |
| 视觉跟随 | `POST /api/follow/start|stop|config|roi|lock`（均 `control:manual`） | 后端校验权限与急停 423 后发布 `/follow/mode_cmd`、`/follow/roi`、`/follow/lock` | `mission_runner` 按 `follow_logic.py` 三模式控制律发 `/cmd_vel_auto` | `/yolo_detections`、REST 回执 `ok` 与车辆物理运动反馈 |

### 10.1 新增 REST 接口明细（地图库、SLAM 建图控制与图层标注）

以下路由在 VM 真实后端 `server/` 与离线 Mock `mock-server/` 均注册（Mock 离线落盘到测试临时 `dataDir/maps`）：

| 方法 | 路径 | 权限 | 请求体 / 参数 | 响应与说明 |
|---|---|---|---|---|
| GET | `/api/maps` | 登录即可（`authRequired`） | 无 | 返回磁盘上 `.pgm` 与 `.yaml` **成对存在**的地图数组 `{ name, mtime, pgmBytes }`（含 `slam_map_*`、命名地图与成对快照），按时间倒序 |
| POST | `/api/maps/save` | `control:manual` | `{ "name": "map_01", "overwrite": false }` | 名称须匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`（英文/数字开头，可含字母、数字、下划线、短横线；兼容官方 `map_saver` 字符限制且天然防路径穿越）。后端调官方 `/slam_toolbox/save_map`（`slam_toolbox/srv/SaveMap`）写入 `data/maps/<name>.pgm/.yaml`，并核实返回码 `result===0` 与文件非空后才返回 `200`；非法名 `400`；同名未 `overwrite:true` 返回 `409`；保存失败/服务异常返回 `500`/`503` |
| GET | `/api/maps/:name` | 登录即可（`authRequired`） | 路径参数 `:name` | 读取 `<name>.pgm/.yaml` 解析为 `{ name, width, height, resolution, origin:{x,y,theta}, data:number[] }`（`data` 为行 0 在底部的 `-1` 未知 / `0` 空闲 / `100` 占用，供前端画布预览，不修改 SLAM 状态）；不存在 `404` |
| DELETE | `/api/maps/:name` | `control:manual` | 路径参数 `:name` | 校验名称与目录包含关系后真实删除 `<name>.pgm` 和 `.yaml` 并写日志；不存在 `404`；绝不触碰实时 SLAM `/map` |
| GET | `/api/slam/mapping` | 登录即可（`authRequired`） | 无 | 通过 `/slam_toolbox/get_parameters` 读取 `paused_new_measurements` 返回 `{ paused, mapping: !paused, available: true }`；查询失败 `503` |
| POST | `/api/slam/mapping` | `control:manual`（`retryable:false`） | `{ "action": "start" | "resume" | "stop" | "pause" }` | `stop`/`pause` 暂停接收新扫描，`start`/`resume` 恢复。先读参数确认当前态，仅当与目标不同时调一次 `/slam_toolbox/pause_new_measurements`（该官方服务为空请求翻转开关），再复读参数确认一致后才返回 `{ paused, mapping, available:true }`；不一致/超时返回 `503` 不谎报成功。**注**：官方实现暂停后 `/map` 仍每 2s 心跳重发同一地图快照，但新激光不再入图且前端暂停画布回灌 |
| GET | `/api/map/annotations` | 登录即可（`authRequired`） | 无 | 返回已保存的画布标注 `{ virtual_walls, custom_paths, pois }`（默认空数组） |
| POST | `/api/map/annotations` | `control:manual` | `{ virtual_walls, custom_paths, pois }` | 校验数组数量与坐标有限性后原子写入 `data/map_annotations.json` 并写日志；仅作图层显示与存档，**不约束车端运动** |

其他权限收紧说明：
- `POST /api/map/save_edited`（及 `/api/map/editor`、`/map/save_edited`、`/api/map/save`、`/map/save`）：由 `authRequired` 收紧为 `requirePerm('control:manual')`，viewer 返回 `403`。
- `POST /api/planning/route`：由 `authRequired` 收紧为 `requirePerm('control:manual')`。
- `POST /api/follow/start|stop|config|roi|lock`：均要求 `control:manual`；急停锁定期 `start`/`roi`/锁定目标返回 HTTP `423`（解锁/停止始终允许有权限者执行）；`/roi` 与 `/lock` 由后端真实发布到 ROS 话题而非仅记录内存。

---

## 附录 A：离线 Mock 专属接口与模式差异（VM 零 Mock 后端**未注册**这些路由）

以下接口只在仓库备用的 `mock-server/index.js` 中注册（`VITE_DATA_MODE=mock` 或本机 `npm run mock` / `npm start` 时可用）。**在 VM 零 Mock 正式后端 `server/index.js` 上请求这些路径会返回 HTTP 404 `{ "code": 404, "msg": "接口不存在" }`**：

| 方法 | 路径（仅离线 Mock 提供） | Mock 功能说明 | VM 零 Mock 正式替代方式 |
|---|---|---|---|
| GET | `/api/config/geo` | 返回经纬度原点 `{originLat, originLng}` | 经纬原点固定为场地 SDF 原点 `31.2304, 121.4737`（见 `server/plannerCore.js` 常量），前端用 `robotStore.gps` 与配置常量 |
| POST | `/api/sim/scenario` | Mock 场景注入（`low_battery/overspeed/...` 直接改模拟物理量或注入告警） | 严禁在零 Mock 下使用；改用 `POST /api/control/test-condition` 驱动真实物理工况 |
| GET | `/api/camera/mjpeg`、`/stream` | Mock 本地 HLS 视频转 MJPEG 流 | 使用 VM `http://192.168.88.128:8080/stream?topic=/camera/image_raw` |
| GET | `/api/camera/snapshot.jpg` | Mock 快照 JPEG | 使用 VM `http://192.168.88.128:8080/snapshot?topic=/camera/image_raw` |
| POST | `/api/video/rtmp-relay`、`DELETE /api/video/rtmp-relay/:id` | ffmpeg RTMP→HLS 实时转流 | 仅 Mock 视频功能测试使用；正式环境前视物理相机直接 MJPEG |
| POST | `/api/video/rtmp-demo` | 启停本地 ffmpeg 演示 RTMP 源 | 仅 Mock 环境使用 |
| GET | `/api/health` | Mock 健康检查 `{code:200,status:"ok",data:{ok:true}}` | 使用 `GET /api/server/info`（检查 `zeroMockBackend:true`、`bridgeConnected:true`）或 `GET /api/map/save_edited/health` |
| GET | `/map/save_edited/health`（无 `/api` 前缀） | Mock 注册的健康检查别名 | VM 仅注册 `/api/map/save_edited/health` |

其他行为差异对照：

| 差异点 | VM 零 Mock 真实后端（`server/`） | 离线 Mock 后端（`mock-server/`） |
|---|---|---|
| 持久化介质 | Node 22 内置 `node:sqlite`（`data/ugv.sqlite`，WAL 模式，7 表 + meta） | JSON 文件（`mock-server/data/*.json`） |
| 初始种子数据 | 严格只有 3 账号 + 6 规则 + 3 模板；历史/告警/日志 0 预填 | 包含本地演示预置历史轨迹/告警等数据 |
| 视频来源 | 仅前视真实 Gazebo 物理相机 MJPEG（约 3.0 Hz 软渲染）；其余 3 路诚实报未接入 | 本地 ffmpeg 生成 4 路 HLS 循环素材，支持 RTMP 转流 |
| 告警来源 | 真实遥测 + 真实工况 + `alarmEngine`（400ms 周期） | `/api/sim/scenario` 模拟注入或模拟故障场景 |
| `/api/ws` 推送类型 | `hello/pong/alarm/alarm_update/estop` | 额外包含 `task_status` 定时推进广播 |
| rosbridge 地址 | 直连 VM 官方 `ws://<VM_IP>:9090`（`/api` 内未注册 `/api/rosbridge` WS 升级路径） | 本机 `9090` 或 `3001/api/rosbridge` 本地模拟桥 |
| 手动控制转向 `type:"steer"` | 忽略不单独发布（转向通过 `velocity.angular` 限速 ±1.5 rad/s 与摇杆合成） | 支持 Mock `steer` 参数处理 |
| 任务控制 `stop` 返回 `data.status` | `"stopped"` | Mock 状态机按自身实现返回 |
| 保存地图文件内容 | 真实 PGM/YAML 写入 VM 磁盘并发 `/map_edited` 与官方 `/slam_toolbox/save_map` | 不写真实 PGM/YAML 文件，模拟返回 `mock://maps/campus_map` 路径并广播 `/map_convert_status` |
