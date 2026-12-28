# 无人车监控与任务控制系统 — 接口文档

本文档对应 `mock-server/index.js` 实际注册的全部 REST 与 WebSocket 接口。开发态由 Vite 将 `/api`、`/hls` 代理到 `http://localhost:3001`；生产态由 `node mock-server/index.js` 在 `http://localhost:3001` 同时托管 `dist/` 与全部接口。所有 JSON 响应均带 `code`（`200` 成功，非 200 为业务错误），Axios 层在 `src/api/request.ts` 统一解包完整响应体。

## 1. 通用约定

### 1.1 认证与权限

- 登录成功后返回 `data.access_token`，前端保存在 `localStorage['Admin-Token']`（有效期 24 小时）。
- 除 `POST /api/auth/login`、`GET /api/control/state`、`GET /api/config/geo`、`GET /api/tasks/status`、`GET /api/health` 及地图/跟随兼容接口外，其余写接口与查询接口均要求请求头 `Authorization: Bearer <access_token>`（同时兼容 `Admin-Token` / `X-Token` 头）。
- 角色权限（`mock-server/store.js`）：
  - `admin`：`*:*:*`
  - `operator`：`monitor:view`、`control:manual`、`task:manage`、`alarm:ack`、`history:view`、`history:export`
  - `viewer`：`monitor:view`、`history:view`
- 演示账号：`admin/admin123`、`operator/operator123`、`viewer/viewer123`（服务端使用 `scrypt` 加盐哈希，不存明文密码）。

### 1.2 状态码与错误语义

| 状态码 | 含义 | 前端处理 |
|---|---|---|
| `200` + `code:200` | 成功 | 返回完整 body |
| `200` + `code:500`（登录） | 用户名或密码错误 | 表单提示，不重试 |
| HTTP `401` | 未登录或 Token 过期 | 弹重新登录确认框，不重试 |
| HTTP `403` | 无该接口所需权限 | 提示无权限，不重试 |
| HTTP `423` | 急停锁定中拒绝移动/任务指令 | 提示急停锁定，不重试 |
| HTTP `503` / `code:503` | 模拟设备指令服务不可用（`cmd_fail` 场景） | 触发可重试条件 |
| HTTP `404` + `code:404` | `/api/*` 未命中的接口 | 提示接口不存在，不重试 |

### 1.3 重试与幂等（对应 A23、A24、C06）

- 默认对 `/api/control/` 与 `/api/tasks/` 下的指令请求启用重试：**失败后最多重试 3 次**（首发 1 次 + 重试 3 次 = 最坏共 4 次尝试），间隔 500ms。
- 可重试错误仅限：网络错误/超时、HTTP `408`、HTTP `>=500`、业务 `code:503`；`401`/`403`/`423` 与业务 `code:500` 不重试。
- **急停接口 `/api/control/estop` 与 `/api/control/estop/release` 永不重试**，保证最高优先级立即下发。
- 重试未耗尽时静默重放，不弹中间提示；耗尽时弹 `ElMessageBox.alert('指令发送失败（已重试 3 次），请检查设备连接状态', '控制指令发送失败', ...)` 并派发 `ugv-command-retry-exhausted` 事件供失败日志写入。
- `POST /api/control/command` 与 `POST /api/tasks/dispatch` 支持 `commandId` 幂等去重：重复 `commandId` 返回缓存结果并带 `duplicate: true`，不会重复执行。

---

## 2. 认证与用户

### `POST /api/auth/login`
- 参数：`{ "username": "admin", "password": "admin123" }`
- 返回：
```json
{ "code": 200, "msg": "操作成功", "data": { "access_token": "<64位十六进制Token>" } }
```
- 密码错误：`{ "code": 500, "msg": "用户名或密码错误" }`（HTTP 200）。

### `POST /api/auth/logout`
- 携带 Token，服务端删除该 Token。
- 返回：`{ "code": 200, "msg": "操作成功", "data": null }`。

### `GET /api/system/user/getInfo`
- 权限：已登录。
- 返回：
```json
{ "code": 200, "msg": "操作成功", "data": {
  "user": { "userId": 1, "userName": "admin", "nickName": "系统管理员", "avatar": "" },
  "roles": ["admin"], "permissions": ["*:*:*"]
} }
```

### `GET /api/system/users`
- 权限：`requireAdmin`。返回 `{ "code": 200, "data": [{ "userId": 1, "userName": "admin", "nickName": "系统管理员", "role": "admin", "status": "启用" }, ...] }`。

### `PUT /api/system/users/:userId/role`
- 权限：`requireAdmin`。参数：`{ "role": "operator" }`（枚举 `admin` / `operator` / `viewer`）。
- 返回：`{ "code": 200, "msg": "角色已更新" }`；非法角色 `code:400`，用户不存在 `code:404`。角色变更持久化到 `mock-server/data/users.json`。

---

## 3. 控制、限速与急停

### `POST /api/control/estop`
- 权限：`control:manual`；**不重试**。立即置急停锁、停止任务、发布 `/safety_status=true` 与 `/emergency_stop=true`，并推送 `/api/ws` 的 `estop` 消息。
- 参数：`{ "commandId": "可选幂等号" }`
- 返回：
```json
{ "code": 200, "msg": "急停已触发", "data": { "estopActive": true, "commandId": "estop_...", "executedAt": 1766920000000 } }
```

### `POST /api/control/estop/release`
- 权限：`control:manual`；**不重试**。前端需二次确认并等待本接口成功回执后才清除前端急停锁。
- 返回：`{ "code": 200, "msg": "急停已解除", "data": { "estopActive": false, "commandId": "release_...", "executedAt": 1766920000000 } }`。

### `POST /api/control/command`
- 权限：`control:manual`；急停锁期间返回 HTTP `423`；`cmd_fail` 场景 50ms 后返回 HTTP `503`。
- 参数（`type` 三选一）：
  - 速度：`{ "type": "velocity", "linear": 0.8, "angular": 0, "speedLimitKmh": 5, "commandId": "..." }`（限速后端截断至 ≤5km/h）
  - 模式：`{ "type": "mode", "mode": "MANUAL" | "AUTO" | "SIM" | "手动" | "自动" | "仿真" }`
  - 转向：`{ "type": "steer", "steerDeg": 15 }`
- 返回（60ms 异步 ACK）：
```json
{ "code": 200, "msg": "指令已执行", "data": { "accepted": true, "commandId": "...", "executedAt": 1766920000000 } }
```

### `GET /api/control/logs`
- 权限：已登录。返回 `{ "code": 200, "data": [ { "username": "admin", "role": "admin", "commandType": "velocity", "params": {...}, "result": "success", "message": "...", "timestamp": ... } ] }`。

### `GET /api/control/state`
- 只读，无鉴权。返回物理仿真状态快照：`{ "code": 200, "data": { ...physics.state, "speedKmh": 3.12, "headingDeg": 42.5, "obstacleDistance": 1.8 } }`。

### `GET /api/config/geo`
- 只读。返回 `{ "code": 200, "originLat": 31.2304, "originLng": 121.4737, "data": { "originLat": 31.2304, "originLng": 121.4737 } }`。

---

## 4. 任务下发与模板 CRUD

### `POST /api/tasks/dispatch`
- 权限：`task:manage`；急停锁期间 HTTP `423`；支持 `commandId` 幂等。
- 参数：`{ "commandId": "...", "steps": [ { "type": "nav", "label": "前往A点", "x": 10, "y": 5, "durationSec": 8 }, { "type": "avoid", ... }, { "type": "photo", ... }, { "type": "park", ... } ] }`（亦兼容 `nodes` 字段）。节点类型：`nav` / `charge` / `wait` / `robot` / `photo` / `park` / `avoid`。
- 返回：`{ "code": 200, "msg": "任务已下发", "data": { "accepted": true, "status": "running" } }`，并广播 `task_status`。

### `POST /api/tasks/control`
- 权限：`task:manage`。参数：`{ "action": "pause" | "resume" | "stop" }`（`resume` 在急停锁期间 HTTP `423`）。
- 返回：`{ "code": 200, "msg": "操作成功", "data": { "accepted": true, "status": "paused" | "running" | "idle" } }`，并广播 `task_status`。

### `GET /api/tasks/status`
- 只读。返回任务状态快照（含 `status`、`progress`、`currentStep`、`currentStepName`、`remainingSec`、`failureReason`、`steps` 等）。

### 任务模板接口
| 方法 | 路径 | 权限 | 参数 / 说明 | 返回示例 |
|---|---|---|---|---|
| GET | `/api/task/template/list` | 已登录 | Query：`pageNum`、`pageSize`、`keyword`、`enabled` | `{ "code": 200, "msg": "查询成功", "rows": [ { "id": "...", "code": "TPL_...", "name": "...", "steps": [...] } ], "total": 3 }` |
| GET | `/api/task/template/all` | 已登录 | 无 | `{ "code": 200, "data": [ ... ] }` |
| GET | `/api/task/template/:id` | 已登录 | 路径参数 `id` | `{ "code": 200, "data": { ... } }` |
| POST | `/api/task/template/add` | `task:manage` | `{ "code": "TPL_...", "name": "模板名称", "sourcePoint": "A", "destPoint": "B", "priority": 1, "enabled": true, "remark": "", "steps": [...] }` | `{ "code": 200, "msg": "新增成功", "data": { "id": "..." } }` |
| PUT | `/api/task/template/edit` | `task:manage` | 同上并带 `id`；按 `id` 覆盖合并 | `{ "code": 200, "msg": "修改成功", "data": { ... } }` |
| DELETE | `/api/task/template/:id` | `task:manage` | 路径参数 `id` | `{ "code": 200, "msg": "删除成功" }` |
| PUT | `/api/task/template/changeStatus` | `task:manage` | `{ "id": "...", "enabled": false }` | `{ "code": 200, "data": { ... } }` |

---

## 5. 告警、规则与故障场景

### `GET /api/ops/monitor/alarms`
- 权限：已登录。Query：`type`、`severity`、`acked`、`from`、`to`。
- 返回：
```json
{ "code": 200, "data": [ {
  "alarmId": "alm_...", "type": "low_battery", "category": "battery",
  "title": "电量低", "message": "电量低 | 触发值 15%", "severity": "ERROR",
  "triggerValue": "15%", "threshold": 20, "unit": "%",
  "createdAt": "2026-12-28T04:31:59.998Z", "acked": false, "recovered": false
} ] }
```

### `POST /api/ops/monitor/alarms/:alarmId/ack`
- 权限：`alarm:ack`。返回 `{ "code": 200, "data": true }`，并广播 `alarm_update`。

### `GET /api/alarms/rules` / `PUT /api/alarms/rules`
- GET 权限：已登录；PUT 权限：`alarm:rule`。
- 规则键：`offline`、`low_battery`、`overspeed`、`obstacle_near`、`loc_lost`、`sensor_anomaly`；字段 `{ key, type, label, enabled, threshold, unit, severity }`。
- PUT 参数：规则数组或 `{ "rules": [...] }`；返回 `{ "code": 200, "msg": "告警规则已保存", "data": [ ... ] }`，立即重新评估告警。

### `POST /api/sim/scenario`
- 权限：`control:manual`。参数：`{ "type": "<场景>", "durationMs": 可选自动恢复毫秒数 }`。
- 支持场景：`normal`（恢复正常并标记活跃告警已恢复）、`low_battery`、`overspeed`、`obstacle_near`、`offline`、`loc_lost`、`sensor_anomaly`、`task_fail`、`cmd_fail`、`reconnect_test`（默认断开全部 WS 3500ms 后自动恢复）。
- 返回：`{ "code": 200, "msg": "已注入 xxx 场景", "data": { "ok": true, "type": "xxx" } }`。

---

## 6. 路径规划、历史数据与视频

### `POST /api/planning/route`
- 权限：已登录。参数：`{ "origin": {"lat":31.2304,"lng":121.4737}, "destination": {"lat":...,"lng":...}, "waypoints": [ {"lat":...,"lng":...} ], "avoidZones": [ {"lat":...,"lng":...,"radius":3} ] }`。
- 返回：`{ "code": 200, "data": { "points": [ {"lat":...,"lng":...}, ... ], "distanceM": 128.4, "durationSec": 92.4, "avoided": true } }`，同时更新 `/plan` 地图路径。

### `GET /api/history/trajectory` / `/api/history/sensors` / `/api/history/photos`
- 权限：已登录。前两者支持 Query：`from`、`to`（毫秒时间戳或可解析日期字符串）、`maxPoints`（轨迹默认上限 3000，自动等间隔抽稀）。
- 轨迹点含 `ts`、`lat`、`lng`、`x`、`y`、`kind`（`normal` / `alarm` / `manual`）；传感器点含 `ts`、`ax`、`ay`、`az`、`gx`、`gy`、`gz`、`temperature`、`humidity`、`pressure`、`radar`、`ultrasonic`、`battery`。

### 视频与静态媒体
| 方法 | 路径 | 权限 | 说明 / 返回 |
|---|---|---|---|
| GET | `/api/video/hls-info` | 已登录 | `{ "code": 200, "data": { "durationSec": 60, "sources": { "front": "/hls/front/index.m3u8", "rear": "...", "left": "...", "right": "..." } } }` |
| POST | `/api/video/rtmp-relay` | `monitor:view` | 参数 `{ "url": "rtmp://127.0.0.1:19352/live/cam" }`；用 ffmpeg 转封装为 1s 切片 HLS，返回 `{ "code": 200, "data": { "relayId": "...", "hlsUrl": "/hls/rtmp/<id>/index.m3u8" } }`；失败返回 `{ "code": 500, "msg": "..." }` |
| DELETE | `/api/video/rtmp-relay/:id` | `monitor:view` | 停止对应 ffmpeg 转流进程并清理目录，返回 `{ "code": 200, "msg": "RTMP 转流已停止" }` |
| POST | `/api/video/rtmp-demo` | 已登录 | `{ "action": "start" }` 启动本地纯 ffmpeg RTMP 演示源（默认 `rtmp://127.0.0.1:19352/live/cam`，可用 `FFMPEG_BIN` 指定 ffmpeg 路径）；`{ "action": "stop" }` 停止 |
| GET | `/api/camera/mjpeg` 或 `/stream` | 无 | MJPEG 摄像头流（`multipart/x-mixed-replace`） |
| GET | `/api/camera/snapshot.jpg` | 无 | JPEG 单帧快照 |
| GET | `/hls/*` | 无 | 静态 HLS 目录 `mock-server/media/hls/`（4 路 720p/360p 多码率）与转流目录 `/hls/rtmp/*` |

---

## 7. 地图保存、跟随与兼容路由（主体原有接口）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/map/save_edited`（及 `/api/map/editor`、`/map/save_edited`、`/api/map/save`、`/map/save`） | 保存虚拟墙、自定义路径、POI 到 `dataDir/map_extra.json`，发布 `/map_convert_status`；返回 `{ "code": 200, "success": true, "message": "地图保存成功", "data": { "ok": true } }` |
| GET | `/api/map/save_edited/health`（及 `/map/save_edited/health`） | `{ "code": 200, "ok": true, "status": "ok" }` |
| POST | `/api/follow/start` / `/api/follow/stop` / `/api/follow/config` / `/api/follow/roi` / `/api/follow/lock` | 跟随模式状态机；返回 `{ "code": 200, "ok": true, "detail": "...", "running": ..., "mode": ..., "locked": ..., "data": {...} }` |
| GET | `/api/follow/status` | 返回当前跟随状态 |
| GET | `/api/health` | 健康检查：`{ "code": 200, "status": "ok", "data": { "ok": true } }` |

---

## 8. WebSocket 接口

### 8.1 业务实时总线 `/api/ws`

地址：开发态 `ws://localhost:5173/api/ws`（Vite 代理），生产态 `ws://localhost:3001/api/ws`。客户端每 5 秒发送心跳 `{"type":"ping","timestamp":...}`，服务端回 `{"type":"pong","timestamp":...}`。

服务端推送消息（`src/utils/realtimeBus.ts` 分发）：

| `type` | `data` | 触发时机 |
|---|---|---|
| `hello` | `{ "ts": 1766920000000 }` | 连接建立时 |
| `pong` | 无 / 回显 timestamp | 收到 `ping` |
| `alarm` | 单条告警对象（含 `alarmId,type,title,message,triggerValue,threshold,createdAt,severity`） | 新告警触发 |
| `alarm_update` | 更新后的告警对象 | 告警确认或恢复 |
| `estop` | `{ "active": true \| false, "timestamp": 1766920000000 }` | 急停触发或解除 |
| `task_status` | 任务状态快照（含 `status,progress,currentStep,currentStepName,remainingSec,failureReason`） | 任务下发/暂停/继续/终止及定时推进 |

### 8.2 rosbridge v2 协议（`/api/rosbridge` 与独立端口 `9090`）

地址：`ws://localhost:9090`（独立 Rosbridge WebSocket 服务）或 `ws://localhost:3001/api/rosbridge`。前端 `src/api/ros.ts` 使用 `roslib` 按标准 rosbridge v2 协议通信，支持 `subscribe`、`unsubscribe`、`advertise`、`unadvertise`、`publish`、`call_service` 与 `throttle_rate`；断线重连后自动恢复全部订阅描述符。

- 服务调用示例：
```json
{ "op": "call_service", "id": "svc_1", "service": "/rosapi/topics", "args": {} }
```
  应答：`{ "op": "service_response", "id": "svc_1", "service": "/rosapi/topics", "values": { "topics": [...], "types": [...] }, "result": true }`。
- 支持服务：`/rosapi/topics`、`/rosapi/topic_type`、`/rosapi/topics_for_type`、`/rosapi/get_time`、`/rosapi/services`、`/save_map`、`/start_mapping`。
- 订阅示例（含节流 100ms）：
```json
{ "op": "subscribe", "id": "sub_odom", "topic": "/odom", "type": "nav_msgs/msg/Odometry", "throttle_rate": 100 }
```
- 主要发布话题（完整清单见 `mock-server/rosbridge.js` 的 `TOPIC_TYPES`）：`/odom`（约 100ms/10Hz）、`/robot_pose`、`/amcl_pose`、`/gps/fix`、`/battery_state`、`/robot_mode`、`/map`、`/map_bridge`、`/scan`、`/points2`、`/plan`、`/global_plan`、`/local_plan`、`/safety_status`、`/emergency_stop`、`/task_chain/status`、`/inspection_status`、`/map_convert_status`、`/yolo_detections`、`/vehicle/telemetry`、`/cmd_vel`、`/cmd_vel_teleop`、`/goal_pose`、`/initialpose`、`/waypoints_json`、`/waypoint_user_path`、`/imu/data`、`/radar/range`、`/ultrasonic/range`、`/env/temperature`、`/env/humidity`、`/env/pressure`、`/camera/image_raw/compressed` 等。
- 重连配置（`src/config/index.ts`）：初始退避 1000ms、上限 8000ms、最多 8 次、连接超时 4500ms；耗尽后前端弹连接失败提醒并提供“立即重连”。

### 8.3 切换外部真实 rosbridge（Linux VM 零 Mock）

在 `.env.local` 设置 `VITE_DATA_MODE=external` 与 `VITE_ROSBRIDGE_URL=ws://<VM_IP>:9090`，或在界面连接弹窗填写 VM 地址；VM 上启动官方 `ros2 launch rosbridge_server rosbridge_websocket_launch.xml port:=9090 address:=0.0.0.0`（注意 Humble 实际文件名为 `rosbridge_websocket_launch.xml`，不是 `.launch`）。

本项目 N01 零 Mock 正式运行栈在 VM 内由 `~/ugv_sim_pkg/sim_bringup.sh start` 一键拉起：
- Gazebo Fortress 6.18 物理世界（`vm-gazebo/worlds/ugv_world.sdf`）：差速物理小车、360° GPU 激光 `/ugv/scan`、窄波束测距射线、IMU、`navsat` 卫星定位、前视物理相机（640×360）。
- `ros_gz_bridge`（`parameter_bridge`，YAML 长格式配置）桥接 `/odom`、`/tf`、`/scan`、`/imu/data`、`/camera/image_raw`、`/radar/scan_raw`、`/ultrasonic/scan_raw`、`/gps/fix`、`/clock`，并将 ROS `/ugv/gz_cmd_vel` 桥入 Gazebo `/ugv/cmd_vel`。
- `slam_toolbox` 实时建图（`base_frame: base_link`）发布 `/map` 与 `map->base_link` TF。
- 物理闭环 Python 节点（`vm-gazebo/nodes/`）：`cmd_mux`（速度仲裁与急停闸）、`physical_models`（电池库仑积分模型、热惯性温度模型、测距转发、蓝色目标真实像素分割发 `/yolo_detections`）、`mission_runner`（任务/巡检/跟随闭环与 `/task_chain/status`、`/vehicle/telemetry`）、`tf_pose_bridge`（静态传感器外参 TF 与 `/amcl_pose`）。
- 官方 `web_video_server`（8080）：MJPEG 地址 `http://<VM_IP>:8080/stream?topic=/camera/image_raw`（`topic` 中斜杠不能编码为 `%2F`）。后端从 `http://127.0.0.1:8080/snapshot?topic=/camera/image_raw` 抓取真实 JPEG 供历史回放抓拍存档。
- VM 真实后端 `server/`（Node 22 + `node:sqlite` + `express` + `ws`，端口 3001）：提供全部业务 REST、`/api/ws` 与 external 版 `dist/` 静态托管。**该后端不包含任何车辆运动模拟、场景注入或预填历史/告警/日志逻辑**，也不注册 `/api/sim/scenario`。

---

## 9. 零 Mock VM 真实后端（`server/`）补充接口与差异

以下接口由 VM 上的真实后端 `server/index.js` 提供（本地离线备用 `mock-server/` 的路由见前文第 1–8 节）。前端在 `VITE_DATA_MODE=external` 时使用本节后端与官方 rosbridge，**不启动也不请求本机 Mock 服务**。

### `POST /api/control/test-condition`（真实工况测试指令，N01 专用）

- 权限：`control:manual`（`Authorization: Bearer <token>`）；前端 `silentError: true`、不重试，超时 20s。
- 请求体：`{ "condition": "overspeed_drive" }`。
- `condition` 白名单：`overspeed_drive`（超速驾驶测试）、`approach_obstacle`（近障逼近测试）、`battery_drain`（高负载放电倍率测试）、`env_temp_high`（环境温度目标值调整）、`sensor_offline`、`loc_lost_test`（定位状态反馈丢失测试）、`normal`（恢复正常物理工况/停止测试机动）。
- 行为：**后端仅向 ROS 话题 `/test_condition`（`std_msgs/msg/String`，JSON `{"condition","ts"}`）发布控制指令并写入操作日志 `logs`，绝不直接写 `alarms` 表**。车辆物理速度、激光距离、电池 SoC、环境温度和定位状态变化后，由告警规则引擎按真实阈值判定并落库。
- 成功返回：
```json
{ "code": 200, "msg": "真实工况指令已下发（告警由规则引擎按真实遥测触发）", "data": { "accepted": true, "condition": "overspeed_drive", "sentToRos": true } }
```
- 非白名单：HTTP 200 + `{ "code": 400, "msg": "不支持的测试工况类型" }`；rosbridge 不可达：HTTP 503 + `{ "code": 503, "msg": "VM 仿真控制通道未连接（rosbridge 不可达）" }`。
- **`sensor_offline`（遥测真实断流测试）特殊通道**：后端不空转发，而是直接用 `process.kill(pid, 'SIGSTOP')` 暂停 VM 上真实的 `mission_runner` 进程 5 秒（读 `/proc/<pid>/cmdline` 匹配 PID，不经 shell 拼接），随后定时器强制发 `SIGCONT` 恢复（`server.stop()` 调用 `cancel()` 也会强制恢复，防进程卡停；5 秒内重复请求返回 `data.inProgress: true` 防抖）。暂停期间车端 `cmd_mux` 500ms 速度看门狗自动刹停小车，后端规则引擎按 `/vehicle/telemetry` 心跳超时真实触发 `offline` 告警，恢复心跳后自动 `recovered=true`。返回 `data` 示例：`{ "accepted": true, "condition": "sensor_offline", "sentToRos": false, "mechanism": "process_sigstop", "durationMs": 5000 }`。
- **离线告警判定口径**：`offline` 规则只以车端心跳 `/vehicle/telemetry` 的后端本地接收时间 `heartbeatAt` 新鲜度（首帧心跳到达后超 `threshold` 毫秒无心跳）或 rosbridge 连接断开（`bridgeConnected=false`）判定；`/odom` 等高频桥接消息不会给失联心跳续命，首帧心跳到达前不误报启动离线。

### `GET /api/server/info`（真实后端身份与零预填核验，无需 Token）

- 返回示例：
```json
{ "code": 200, "data": {
  "service": "ugv-real-server", "zeroMockBackend": true,
  "serverStartAt": 1798447158544, "dbCreatedAt": 1798447158392,
  "stats": { "dbCreatedAt": 1798447158392, "users": 3, "rules": 6, "templates": 3, "alarms": 0, "track": 30, "sensor": 15, "logs": 0 },
  "bridgeConnected": true, "rosbridgeUrl": "ws://127.0.0.1:9090"
} }
```
- `dbCreatedAt` 为 SQLite 首次建库时间戳（存于 `meta` 表），用于核验历史轨迹/传感器/告警时间均晚于建库时间（零预填）。

### 其他 external 差异说明

- **任务下发与路径规划**：`POST /api/tasks/dispatch`、`POST /api/tasks/control` 由后端作为单一发布源向 `/task_chain/command`（`std_msgs/String`）发指令，进度只来自 ROS `/task_chain/status`（snake_case 字段）；`POST /api/planning/route` 基于真实 `/map`（或 `/scan` 投影栅格）A* 计算，不可达时返回错误而不退化直线，并由后端发布 `/plan`、`/local_plan`。
- **急停锁定持久化**：急停状态持久化在 SQLite `meta` 表（`estopActive`），锁定期 `/api/control/command` 与 `/api/tasks/dispatch` 返回 HTTP `423`，`/api/control/estop/release` 返回 `data.estopActive === false`。
- **控制/导航/轨迹坐标系统一**：后端 `/api/control/state` 的 `position`、`recordTrackNow` 轨迹落库与 `/api/planning/route` 起点统一使用物理里程计 **`odom` 坐标系**（与 `mission_runner` 的 `drive_toward` 同源），避免 SLAM `map->odom` 扫描匹配修正漂移时把 SLAM 的 `map` 系坐标直接当成 `odom` 控制目标造成十几米错位；SLAM `/map` 仅用于建图可视化。
- **跟随接口（`/api/follow/*`）**：均要求 `Authorization: Bearer <token>`（`authRequired`）。`/start`、`/stop` 转发 `/follow/mode_cmd`（`{running, mode}`）；`/config` 校验 `mode ∈ {trace, parallel, orbit}` 并**无论当前是否运行都下发最新模式与真实 `running` 状态**到车端；`/roi`（前端同时直发 `RegionOfInterest` 到 `/follow/roi`）与 `/lock`（前端同时直发 `Int32MultiArray` 到 `/follow/lock`）由后端如实同步记录状态。车端 `mission_runner` 通过 `follow_logic.py` 实现 ROI 内选目标、锁定框防跳目标（丢失不跳变）、尾随/平行/环绕三种独立差速控制律及前向 0.55m 防撞，丢目标超 0.6s 停车。
- **保存栅格地图（`/map_convert_cmd`）**：车端收到 `{cmd:"save_map"}` 时真实异步调用官方 `/slam_toolbox/save_map` 服务把当前激光建图写为 PGM/YAML，再按真实 `result` 发 `done` 或 `error` 到 `/map_convert_status`（不再有固定假 `done`）。
- **地图修补保存（`mapSaveHandler`）**：external 后端将前端提交的画笔修补栅格写为 `dataDir/maps/map_edited_<ts>.pgm/.yaml` 独立快照文件，回执发布到 **`/map_edited`**（`nav_msgs/msg/OccupancyGrid`）而非实时 SLAM 的 `/map`，避免与 SLAM 2 秒一帧的实时图互相覆盖；保存画布继续显示 SLAM 实时建图属预期。
- **历史与抓拍照片**：后端每 500ms 从真实新鲜里程计（3s 内有 `/amcl_pose` 或 `/odom`）记录 `history_track`、每 1s 记录 `history_sensor`（无真实定位或不在线时不写，绝不回退 `(0,0)` 假坐标）。`/api/history/photos` 返回任务 `photo` 步骤触发的真实相机 JPEG 抓拍列表，每项含稳定 `id`（文件名去扩展名）、`ts`（**真实拍摄落盘时间戳**，从 `photo_<ms>.jpg` 解析或文件 `mtimeMs` 获取，两次查询保持不变）与 `url`；图片经 `/history-photos/<file>` 访问。前端历史回放页在 external 下按回放游标时间 `currentTime` 匹配前后 **5 秒**内的真实抓拍（超出窗口显示「该时段暂无真实相机抓拍存档」，不拿其他时段照片或预录视频冒充）。
