#!/usr/bin/env bash
# VM 内一键安装 N01 环境依赖脚本（用户在 VM 终端执行一次，sudo 密码仅在终端由本人输入）
# 兼容已存在的环境：不覆盖已有备份、不删除用户文件、关键版本与自检结果写入 ~/ugv_env_install_summary.txt
set -euo pipefail

SUMMARY="$HOME/ugv_env_install_summary.txt"
PROBE="$HOME/ugv_env_apt_probe.txt"
exec > >(tee -a "$SUMMARY") 2>&1

echo "=================================================================="
echo "UGV N01 环境安装开始: $(date -Is)  用户: $(whoami)  系统: $(lsb_release -ds 2>/dev/null || cat /etc/os-release | head -1)"
uname -r

if [ "${1:-}" != "--already-sudo" ]; then
  echo ">>> 提示：后续 apt 操作需要 sudo，系统可能会提示输入当前用户密码（仅在您本机终端输入）。"
fi

export DEBIAN_FRONTEND=noninteractive

# 1. 备份并切换 Ubuntu 国内镜像（先备份，不覆盖已有备份文件）
if [ ! -f /etc/apt/sources.list.bak-ugv ]; then
  echo ">>> 备份原 /etc/apt/sources.list 到 /etc/apt/sources.list.bak-ugv"
  sudo cp -a /etc/apt/sources.list /etc/apt/sources.list.bak-ugv
else
  echo ">>> 检测到已有备份 /etc/apt/sources.list.bak-ugv，保持不动"
fi

if [ -f /etc/apt/sources.list ] && ! sudo grep -q 'mirrors.tuna.tsinghua.edu.cn' /etc/apt/sources.list; then
  echo ">>> 替换 Ubuntu apt 源为清华镜像"
  sudo sed -i -E 's#https?://([a-z0-9-]+\.)?archive\.ubuntu\.com/ubuntu#https://mirrors.tuna.tsinghua.edu.cn/ubuntu#g; s#https?://security\.ubuntu\.com/ubuntu#https://mirrors.tuna.tsinghua.edu.cn/ubuntu#g' /etc/apt/sources.list
fi

# Ubuntu 22.04 基础工具
echo ">>> apt update（Ubuntu 主源）"
sudo apt update

echo ">>> 安装基础工具（curl/gnupg/lsb-release 等）"
sudo apt install -y curl gnupg2 lsb-release ca-certificates software-properties-common apt-transport-https

# 2. 配置 ROS2 Humble apt 仓库（清华 ROS2 镜像 + ROS 官方 GPG 密钥多源回退）
if [ ! -f /usr/share/keyrings/ros-archive-keyring.gpg ]; then
  echo ">>> 下载 ROS apt GPG 公钥"
  TMPKEY="$(mktemp /tmp/roskey.XXXXXX)"
  OK=0
  for url in \
    "https://raw.githubusercontent.com/ros/rosdistro/master/ros.key" \
    "https://repo.ros2.org/ros.key" \
    "https://mirrors.tuna.tsinghua.edu.cn/rosdistro/ros.key"; do
    echo "    尝试下载: $url"
    if curl -fsSL --connect-timeout 15 --max-time 60 "$url" -o "$TMPKEY"; then
      if gpg --dearmor < "$TMPKEY" | sudo tee /usr/share/keyrings/ros-archive-keyring.gpg >/dev/null; then
        OK=1
        break
      fi
    fi
  done
  rm -f "$TMPKEY"
  if [ "$OK" -ne 1 ]; then
    echo "!!! 所有源下载 ROS GPG 公钥均失败，请把终端输出反馈给助手排查网络"
    exit 11
  fi
fi

echo ">>> 写入清华 ROS2 apt 源（jammy main）"
echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/ros-archive-keyring.gpg] https://mirrors.tuna.tsinghua.edu.cn/ros2/ubuntu jammy main" | sudo tee /etc/apt/sources.list.d/ros2.list >/dev/null

echo ">>> apt update（含 ROS2 源）"
sudo apt update

# 3. 探测 Humble 源里 Gazebo 与桥接包的真实可用名称并保存探测报告
{
  echo "=== apt-cache policy probe ($(date -Is)) ==="
  for p in ros-humble-ros-base ros-humble-ros-ign ros-humble-ros-ign-gazebo ros-humble-ros-ign-bridge \
           ros-humble-ros-gz ros-humble-ros-gz-sim ros-humble-ros-gz-bridge ignition-fortress gz-fortress; do
    echo "--- $p ---"
    apt-cache policy "$p" || true
  done
} > "$PROBE" 2>&1
cat "$PROBE"

# 4. 安装 ROS2 Humble 基础、SLAM、rosbridge、web_video_server、工具与无头渲染依赖
echo ">>> 安装 ROS2 Humble 核心包与仿真辅助包"
sudo apt install -y --no-install-recommends \
  ros-humble-ros-base \
  ros-humble-slam-toolbox \
  ros-humble-tf2-ros \
  ros-humble-rosbridge-suite \
  ros-humble-web-video-server \
  ros-humble-topic-tools \
  python3-numpy \
  python3-yaml \
  xvfb \
  xauth \
  mesa-utils \
  libgl1-mesa-dri

# 5. 安装现代 Gazebo（Fortress）与匹配的桥接包（按 apt-cache 实测候选安装）
pick_candidate() {
  for pkg in "$@"; do
    cand="$(apt-cache policy "$pkg" 2>/dev/null | awk '/Candidate:/ {print $2}' | head -1)"
    if [ -n "$cand" ] && [ "$cand" != "(none)" ]; then
      echo "$pkg"
      return 0
    fi
  done
  return 1
}

SIM_PKG="$(pick_candidate ros-humble-ros-ign-gazebo ros-humble-ros-ign ros-humble-ros-gz-sim ros-humble-ros-gz || true)"
if [ -z "$SIM_PKG" ]; then
  # 若 ROS 集成包都没有候选，尝试 OSRF 官方 ignition-fortress 并记录（桥接包随后单独探测）
  SIM_PKG="$(pick_candidate ignition-fortress || true)"
fi
BRIDGE_PKG="$(pick_candidate ros-humble-ros-gz-bridge ros-humble-ros-ign-bridge || true)"

echo ">>> 选定仿真包: ${SIM_PKG:-NONE}  桥接包: ${BRIDGE_PKG:-NONE}"
if [ -z "$SIM_PKG" ] || [ -z "$BRIDGE_PKG" ]; then
  echo "!!! 仿真包或桥接包在当前 apt 源中无候选版本（SIM=$SIM_PKG BRIDGE=$BRIDGE_PKG）。"
  echo "!!! 详细信息已保存在 $PROBE，请把该文件内容或本终端输出发给助手，不要强行混装。"
  exit 12
fi

sudo apt install -y "$SIM_PKG" "$BRIDGE_PKG"

# 6. 安装 Node.js 22 LTS 到独立目录 /opt/node-v22（不动系统 /usr/bin/node）
NODE_VER="v22.22.2"
if [ ! -x /opt/node-v22/bin/node ]; then
  echo ">>> 安装 Node.js ${NODE_VER} 到 /opt/node-v22"
  TMPD="$(mktemp -d)"
  TARBALL="node-${NODE_VER}-linux-x64.tar.xz"
  NURL="https://registry.npmmirror.com/-/binary/node/${NODE_VER}/${TARBALL}"
  curl -fL --connect-timeout 15 --max-time 300 "$NURL" -o "$TMPD/${TARBALL}"
  curl -fL --connect-timeout 15 --max-time 60 "https://registry.npmmirror.com/-/binary/node/${NODE_VER}/SHASUMS256.txt" -o "$TMPD/SHASUMS256.txt"
  (cd "$TMPD" && grep " ${TARBALL}\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$TMPD/${TARBALL}" -C "$TMPD"
  sudo mkdir -p /opt
  sudo mv "$TMPD/node-${NODE_VER}-linux-x64" /opt/node-v22
  rm -rf "$TMPD"
else
  echo ">>> /opt/node-v22 已存在，不覆盖"
fi

# 自检汇总
{
  echo "=== 环境自检结果 ($(date -Is)) ==="
  echo "node: $(/opt/node-v22/bin/node --version 2>&1)"
  /opt/node-v22/bin/node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(':memory:');console.log('node:sqlite OK:',d.prepare('SELECT 1 AS ok').get().ok);d.close();" 2>&1
  # shellcheck disable=SC1091
  set +u
  source /opt/ros/humble/setup.bash
  set -u
  echo "ROS_DISTRO: $ROS_DISTRO"
  for p in rosbridge_server rosapi web_video_server slam_toolbox; do
    echo "pkg $p prefix: $(ros2 pkg prefix "$p" 2>&1)"
  done
  echo "rosbridge launch files:"
  ls -la /opt/ros/humble/share/rosbridge_server/launch/ 2>&1 || true
  echo "sim version:"
  if command -v ign >/dev/null 2>&1; then ign gazebo --version 2>&1 || true; fi
  if command -v gz >/dev/null 2>&1; then gz sim --version 2>&1 || true; fi
  echo "installed bridge packages:"
  ros2 pkg list 2>/dev/null | grep -E 'ros_(gz|ign)' || true
  echo "parameter_bridge path:"
  for bp in ros_gz_bridge ros_ign_bridge; do
    ros2 run "$bp" parameter_bridge --help 2>&1 | head -25 || true
  done
  echo "ign-gazebo plugins dir:"
  ls /usr/lib/x86_64-linux-gnu/ign-gazebo-6/plugins/ 2>&1 | head -60 || ls /usr/lib/x86_64-linux-gnu/gz-sim*/plugins/ 2>&1 | head -60 || true
} | tee -a "$SUMMARY"

echo "=================================================================="
echo "UGV N01 环境安装全部完成！汇总报告已写入: $SUMMARY"
