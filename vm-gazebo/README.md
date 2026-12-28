# VM 零 Mock 联调包（vm-gazebo/ 与 server/）

本目录与仓库根目录的 `server/` 共同构成 `N01` 的 **零 Mock 真实运行链路**：

- **车辆与传感器**：Ubuntu 22.04 + ROS2 Humble + Gazebo Fortress（现代维护版）物理仿真，世界与模型见 `worlds/ugv_world.sdf`（差速物理小车、360 线物理射线激光雷达、物理 IMU、1 路 640×360 前视物理相机、窄波束毫米波/超声波物理射线、彩色障碍箱与蓝色视觉目标块）。
- **Gazebo ↔ ROS2 桥**：`make_bridge_config.py` 自动探测本机实际安装的桥接包（`ros_gz_bridge` 或 `ros_ign_bridge`）并生成官方长格式 YAML（`bridge_runtime.yaml`），启动 `parameter_bridge`。
- **SLAM 与定位**：`slam_toolbox` 使用真实激光扫描在线建图发布 `/map`，`tf_pose_bridge_node.py` 把 TF（`map→base_link` 优先、回退 `odom→base_link`）转换为 `/amcl_pose`。
- **物理闭环控制与机理模型节点**（`nodes/`）：
  - `cmd_mux_node.py`：唯一速度出口仲裁器。优先级为 急停锁存零速 > 工况测试速度（带前向雷达防撞保护）> 手动摇杆 `/cmd_vel` > 自主任务 `/cmd_vel_auto`。输出 `/ugv/gz_cmd_vel` 经桥接进 Gazebo 驱动。
  - `mission_runner_node.py`：订阅 `/task_chain/command`、`/inspection_cmd`、`/goal_pose` 等，只通过发布速度并读取真实 `/odom` 闭环驱动物理小车，绝不直接修改位置；发布 `/task_chain/status`、`/inspection_status`、`/vehicle/telemetry`（CPU/内存占用读取 VM 真实 `/proc`）。
  - `physical_models_node.py`：电池库仑积分物理模型（功率由速度与放电参数计算）、世界环境温湿度气压参数模型（热惯性平滑）、测距射线转 `Range`，以及对相机真实 RGB 像素做阈值分割计算目标框的 `/yolo_detections`（真实图像处理）。
- **真实后端 `server/`**：Node 22（`node:sqlite`）+ Express。初始数据库只有 3 个账号、6 条默认告警阈值规则、3 个出厂任务模板；历史轨迹、历史告警、操作日志全部从 0 开始由真实采集产生。后端订阅官方 `rosbridge_server` 的真实话题，评估告警规则并写 SQLite、广播 `/api/ws`；REST 任务下发/控制、路径规划结果、急停指令由后端作为单一发布源转发到 ROS。部署到 VM 后以 `0.0.0.0:3001` 同源托管前端 `dist/`。

## VM 内部署路径与启停

- 仿真包目录：`~/ugv_sim_pkg/`（本目录内容），运行日志与 PID：`~/ugv_sim/logs/`、`~/ugv_sim/pids/`、电池状态：`~/ugv_sim/state/`。
- 真实后端目录：`~/ugv_server/`（`index.js` 等 JS 与 `node_modules`、前端 `public/`、数据库 `data/ugv.sqlite`）。
- 一键启停（先加载 ROS 环境由脚本内部完成）：
  ```bash
  cd ~/ugv_sim_pkg
  bash sim_bringup.sh start     # 启动 Gazebo(无头 xvfb) → 桥接 → SLAM → 闭环节点 → rosbridge(9090) → web_video_server(8080) → ugv-server(3001)
  bash sim_bringup.sh status    # 查看各进程运行状态
  bash sim_bringup.sh logs      # 查看各服务日志尾部
  bash sim_bringup.sh stop      # 停止由脚本启动的进程
  ```

## Windows 侧操作（零 Mock 模式）

1. 前端打包配置 `.env.local`：`VITE_DATA_MODE=external`、`VITE_ROSBRIDGE_URL=ws://<VM_IP>:9090`、`VITE_API_BASE_URL=`（留空走同源 VM 后端），保留高德 Key。
2. 在 Windows 执行 `npm run build` 生成 `dist/`，将 `dist/` 内容部署到 VM 的 `~/ugv_server/public/`。
3. Windows 浏览器直接访问 `http://<VM_IP>:3001/`——此时 Windows 本机**没有**任何本地 `mock-server` 进程运行（Windows 3001/9090 端口均无监听）。
4. 在 VM 内查询真实话题验证：`source /opt/ros/humble/setup.bash && ros2 topic list`、`ros2 topic hz /odom`。
5. Windows 本机跑全链路零 Mock 自动验收（要求本机 3001/9090 无监听）：`node scripts/verify-zero-mock-vm.mjs 192.168.88.128`，报告写入 `test-results/zero-mock-vm-report.json`。

## 实测结论（2026-12-28，VM `192.168.88.128`）

- 零 Mock 验收 **12/12 通过**（`pass: true`），5 种真实工况 5/5 由规则引擎产生新告警，历史零预填，前视 MJPEG 与跟随弹窗真实出图，0 页面报错；详见根目录 `docs/HANDOFF.md` 第 7 节与 `docs/API.md` 第 9 节。
- 实际安装包：桥接包为 `ros_gz_bridge`（`parameter_bridge`），Gazebo 版本 Fortress `6.18.0`（`ign gazebo`），官方 rosbridge 启动文件 `rosbridge_websocket_launch.xml`。
- 世界模型关键适配：`gpu_lidar` 类型 + `<lidar>` 内层标签；`atmosphere type="adiabatic"`；传感器作用域 `frame_id` 由 `tf_pose_bridge_node.py` 发布真实外参静态 TF；`base_link` 质心偏置 `-0.06m` 保持三点支撑稳定；`cmd_mux` 超速/近障测试先根据 360° 激光做跑道对齐/最近障碍转向，并以制动距离限速防碰撞。
- 前视相机 640×360 在无硬件 3D 加速（llvmpipe 软渲染）下实测平均约 **3.0 Hz**（`update_rate` 设为 10），激光实测约 **9.9 Hz**（目标 10Hz），帧率未虚标。
