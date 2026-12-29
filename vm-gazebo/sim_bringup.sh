#!/usr/bin/env bash
# VM 侧一键启停脚本（启动真实 Gazebo Fortress 物理仿真、桥接、SLAM、闭环节点、rosbridge、web_video_server 与真实后端）
# 用法: ./sim_bringup.sh start|stop|restart|status|logs
set -u

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SIM_DIR="${SIM_DIR:-$HOME/ugv_sim}"
LOG_DIR="$SIM_DIR/logs"
PID_DIR="$SIM_DIR/pids"
STATE_DIR="$SIM_DIR/state"
ROS_DISTRO_ENV="${ROS_DISTRO_ENV:-humble}"

export ROS_DOMAIN_ID="${ROS_DOMAIN_ID:-0}"
export LIBGL_ALWAYS_SOFTWARE=1
export QT_XCB_GL_INTEGRATION=xcb_glx
export UGV_LAYOUT_JSON="$BASE_DIR/world_layout.json"
export UGV_STATE_DIR="$STATE_DIR"

mkdir -p "$LOG_DIR" "$PID_DIR" "$STATE_DIR"

source_ros() {
  set +u
  # shellcheck disable=SC1090
  source "/opt/ros/${ROS_DISTRO_ENV}/setup.bash"
  set -u
  export ROS_DOMAIN_ID="${ROS_DOMAIN_ID:-0}"
  export LIBGL_ALWAYS_SOFTWARE=1
  export QT_XCB_GL_INTEGRATION=xcb_glx
  export UGV_LAYOUT_JSON="$BASE_DIR/world_layout.json"
  export UGV_STATE_DIR="$STATE_DIR"
}

is_pid_running() {
  local f="$PID_DIR/$1.pid"
  if [ -f "$f" ]; then
    local pid
    pid="$(cat "$f" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

start_bg() {
  local name="$1"
  shift
  if is_pid_running "$name"; then
    echo "[bringup] $name 已在运行，跳过重复启动"
    return 0
  fi
  nohup setsid "$@" >"$LOG_DIR/$name.log" 2>&1 &
  local pid=$!
  echo "$pid" >"$PID_DIR/$name.pid"
  echo "[bringup] 启动 $name (pid=$pid)，日志 $LOG_DIR/$name.log"
}

detect_sim_cmd() {
  if command -v ign >/dev/null 2>&1; then
    echo "ign gazebo"
  elif command -v gz >/dev/null 2>&1; then
    echo "gz sim"
  else
    echo ""
  fi
}

cmd_start() {
  source_ros
  local sim_cmd
  sim_cmd="$(detect_sim_cmd)"
  if [ -z "$sim_cmd" ]; then
    echo "[bringup][ERROR] 未找到 ign gazebo 或 gz sim 命令" >&2
    return 1
  fi

  # 1. 无头启动 Gazebo 物理服务端（xvfb 虚拟显示提供相机 OpenGL 渲染上下文）
  if ! is_pid_running gazebo; then
    echo "[bringup] 使用无头虚拟显示启动 Gazebo: $sim_cmd -s -r ugv_world.sdf"
    nohup setsid xvfb-run -a -s "-screen 0 1280x720x24" env LIBGL_ALWAYS_SOFTWARE=1 QT_XCB_GL_INTEGRATION=xcb_glx \
      $sim_cmd -s -r "$BASE_DIR/worlds/ugv_world.sdf" >"$LOG_DIR/gazebo.log" 2>&1 &
    echo "$!" >"$PID_DIR/gazebo.pid"
  fi

  # 等待 Gazebo Transport 侧里程计话题
  echo "[bringup] 等待 Gazebo 物理仿真服务端就绪..."
  local gz_topic_cli="ign topic"
  if ! command -v ign >/dev/null 2>&1 && command -v gz >/dev/null 2>&1; then
    gz_topic_cli="gz topic"
  fi
  local w=0
  while [ "$w" -lt 30 ]; do
    if timeout 4 $gz_topic_cli -l 2>/dev/null | grep -q "/ugv/odom"; then
      break
    fi
    if ! pgrep -f "ign gazebo" >/dev/null 2>&1 && ! pgrep -f "gz sim" >/dev/null 2>&1; then
      echo "[bringup][ERROR] Gazebo 进程已提前退出，请检查 $LOG_DIR/gazebo.log" >&2
      tail -n 20 "$LOG_DIR/gazebo.log" >&2 || true
      return 1
    fi
    sleep 1
    w=$((w + 1))
  done
  if ! timeout 4 $gz_topic_cli -l 2>/dev/null | grep -q "/ugv/odom"; then
    echo "[bringup][WARN] Gazebo Transport 暂未列出 /ugv/odom，继续启动桥接并检查日志 $LOG_DIR/gazebo.log"
  fi

  # 2. 按官方长格式生成并启动 Gazebo <-> ROS2 参数桥接
  python3 "$BASE_DIR/make_bridge_config.py" "$SIM_DIR/bridge_runtime.yaml"
  local bridge_pkg
  bridge_pkg="$(cat "$SIM_DIR/bridge_runtime.yaml.pkg")"
  echo "[bringup] 使用桥接包: $bridge_pkg"
  if ! is_pid_running bridge; then
    start_bg bridge ros2 run "$bridge_pkg" parameter_bridge --ros-args -p "config_file:=$SIM_DIR/bridge_runtime.yaml"
  fi
  sleep 5

  if ! ros2 topic list 2>/dev/null | grep -qx '/scan'; then
    echo "[bringup][WARN] 启动 5 秒后 /scan 尚未出现，桥接日志最后 25 行如下："
    tail -n 25 "$LOG_DIR/bridge.log" || true
    echo "[bringup][WARN] Gazebo 日志最后 15 行如下："
    tail -n 15 "$LOG_DIR/gazebo.log" || true
  fi

  # 3. SLAM 激光实时建图（use_sim_time 与 /clock 一致，base_frame=base_link；该版本节点启动即自激活）
  start_bg slam bash -c "set +u; source /opt/ros/${ROS_DISTRO_ENV}/setup.bash; set -u; export ROS_DOMAIN_ID=${ROS_DOMAIN_ID}; exec ros2 launch slam_toolbox online_async_launch.py use_sim_time:=true slam_params_file:=$BASE_DIR/slam_params.yaml"

  # 4. 业务与物理模型闭环节点（均统一 use_sim_time 与 TF 时间戳对齐）
  local sim_t="true"
  for pair in "cmd_mux:$BASE_DIR/nodes/cmd_mux_node.py" "physical_models:$BASE_DIR/nodes/physical_models_node.py" "mission_runner:$BASE_DIR/nodes/mission_runner_node.py" "tf_pose_bridge:$BASE_DIR/nodes/tf_pose_bridge_node.py"; do
    local nm="${pair%%:*}"
    local py="${pair#*:}"
    start_bg "$nm" bash -c "set +u; source /opt/ros/${ROS_DISTRO_ENV}/setup.bash; set -u; export ROS_DOMAIN_ID=${ROS_DOMAIN_ID} UGV_LAYOUT_JSON='$BASE_DIR/world_layout.json' UGV_STATE_DIR='$STATE_DIR'; exec python3 '$py' --ros-args -p use_sim_time:=$sim_t"
  done

  # 5. 官方 rosbridge（含 rosapi，9090 端口仅绑 127.0.0.1 回环；浏览器必须经 3001 /api/rosbridge 鉴权网关访问）
  start_bg rosbridge bash -c "set +u; source /opt/ros/${ROS_DISTRO_ENV}/setup.bash; set -u; export ROS_DOMAIN_ID=${ROS_DOMAIN_ID}; exec ros2 launch rosbridge_server rosbridge_websocket_launch.xml port:=9090 address:=127.0.0.1 call_services_in_new_thread:=true default_call_service_timeout:=5.0 send_action_goals_in_new_thread:=true"

  # 6. 官方 web_video_server（8080 端口 MJPEG）
  start_bg web_video bash -c "set +u; source /opt/ros/${ROS_DISTRO_ENV}/setup.bash; set -u; export ROS_DOMAIN_ID=${ROS_DOMAIN_ID}; exec ros2 run web_video_server web_video_server --ros-args -p port:=8080 -p address:=0.0.0.0 -p server_threads:=4"

  # 7. VM 真实后端 ugv-server（Node 22 + SQLite，3001 端口）
  if [ -d "$HOME/ugv_server" ] && [ -f "$HOME/ugv_server/index.js" ]; then
    local node_bin="/opt/node-v22/bin/node"
    [ -x "$node_bin" ] || node_bin="$(command -v node)"
    start_bg ugv_server bash -c "set +u; source /opt/ros/${ROS_DISTRO_ENV}/setup.bash; set -u; cd '$HOME/ugv_server' && PORT=3001 HOST=0.0.0.0 ROSBRIDGE_URL=ws://127.0.0.1:9090 PUBLIC_DIR='$HOME/ugv_server/public' DATA_DIR='$HOME/ugv_server/data' exec '$node_bin' --no-warnings index.js"
  else
    echo "[bringup][WARN] 尚未发现 $HOME/ugv_server/index.js，跳过真实后端启动（稍后部署 ugv-server 后重新运行 start）"
  fi

  sleep 3
  echo "[bringup] 当前 ROS 话题："
  ros2 topic list 2>/dev/null | sort | head -60
  cmd_status
}

cmd_stop() {
  # 只停本脚本记录的 PID 所属进程组（start_bg 使用 setsid 独立会话），不误杀系统无关进程
  for name in ugv_server web_video rosbridge tf_pose_bridge mission_runner physical_models cmd_mux slam bridge gazebo; do
    local f="$PID_DIR/$name.pid"
    if [ -f "$f" ]; then
      local pid
      pid="$(cat "$f" 2>/dev/null || true)"
      if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        echo "[bringup] 停止 $name (pid=$pid)"
        kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
      fi
      rm -f "$f"
    fi
  done
  sleep 3
  # 清理脱离原进程组的本项目残留进程（严格按本项目绝对路径/命令特征匹配，不影响无关进程）
  pkill -TERM -f "$BASE_DIR/worlds/ugv_world.sdf" 2>/dev/null || true
  pkill -TERM -f "$BASE_DIR/nodes/" 2>/dev/null || true
  pkill -TERM -f "$SIM_DIR/bridge_runtime.yaml" 2>/dev/null || true
  pkill -TERM -f "slam_params_file=$BASE_DIR/slam_params.yaml" 2>/dev/null || true
  pkill -TERM -f "rosbridge_websocket_launch.xml" 2>/dev/null || true
  pkill -TERM -f "rosbridge_server/rosbridge_websocket" 2>/dev/null || true
  pkill -TERM -f "/slam_toolbox/async_slam_toolbox_node" 2>/dev/null || true
  pkill -TERM -f "web_video_server.*port:=8080" 2>/dev/null || true
  pkill -TERM -f -- "--no-warnings index.js" 2>/dev/null || true
  sleep 2
  pkill -KILL -f "$BASE_DIR/worlds/ugv_world.sdf" 2>/dev/null || true
  # 仅清理 xvfb-run 拉起的 Xvfb 进程（其 -auth 参数含 xvfb-run. 路径）
  pkill -TERM -f "Xvfb .*xvfb-run\." 2>/dev/null || true
}

cmd_status() {
  for name in gazebo bridge slam cmd_mux physical_models mission_runner tf_pose_bridge rosbridge web_video ugv_server; do
    if is_pid_running "$name"; then
      echo "  [运行中] $name (pid=$(cat "$PID_DIR/$name.pid"))"
    else
      echo "  [未运行] $name"
    fi
  done
}

case "${1:-status}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) cmd_stop; sleep 1; cmd_start ;;
  status) cmd_status ;;
  logs) ls -la "$LOG_DIR"; for f in gazebo bridge rosbridge ugv_server; do echo "=== $f.log (tail 20) ==="; tail -n 20 "$LOG_DIR/$f.log" 2>/dev/null || true; done ;;
  *) echo "用法: $0 start|stop|restart|status|logs"; exit 1 ;;
esac
