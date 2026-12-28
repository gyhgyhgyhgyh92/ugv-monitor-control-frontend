#!/usr/bin/env python3
"""按 ROS2 Humble 官方长格式生成 parameter_bridge YAML 配置。

官方格式（gazebosim/ros_gz humble 分支 README）：
  - ros_topic_name: "/ros_topic"
    gz_topic_name: "/gz_topic"
    ros_type_name: "pkg/msg/Type"
    gz_type_name: "ignition.msgs.Type"
    direction: "GZ_TO_ROS" | "ROS_TO_GZ"
"""
import glob
import os
import sys

import ament_index_python.packages as pkgs
import yaml


def detect_bridge_pkg():
    for name in ('ros_gz_bridge', 'ros_ign_bridge'):
        try:
            share = pkgs.get_package_share_directory(name)
            prefix = os.path.dirname(os.path.dirname(share))
            exe = os.path.join(prefix, 'lib', name, 'parameter_bridge')
            if os.path.exists(exe):
                return name
        except Exception:
            continue
    raise RuntimeError('未找到已安装的 ros_gz_bridge 或 ros_ign_bridge 可执行文件')


def detect_gz_msg_ns(pkg):
    # Fortress (Ignition Gazebo 6) 链接 libignition-msgs8 -> ignition.msgs；若环境为 Harmonic 则 gz.msgs
    libs = glob.glob('/usr/lib/x86_64-linux-gnu/libignition-msgs*.so*') + glob.glob('/usr/lib/x86_64-linux-gnu/libignition-gazebo*.so*')
    if libs:
        return 'ignition.msgs'
    return 'gz.msgs'


def build_rules(ns):
    rows = [
        # (ros_topic, gz_topic, ros_type, gz_short, direction)
        ('/ugv/gz_cmd_vel', '/ugv/cmd_vel', 'geometry_msgs/msg/Twist', 'Twist', 'ROS_TO_GZ'),
        ('/odom', '/ugv/odom', 'nav_msgs/msg/Odometry', 'Odometry', 'GZ_TO_ROS'),
        ('/tf', '/ugv/tf', 'tf2_msgs/msg/TFMessage', 'Pose_V', 'GZ_TO_ROS'),
        ('/scan', '/ugv/scan', 'sensor_msgs/msg/LaserScan', 'LaserScan', 'GZ_TO_ROS'),
        ('/imu/data', '/ugv/imu', 'sensor_msgs/msg/Imu', 'IMU', 'GZ_TO_ROS'),
        ('/camera/image_raw', '/ugv/camera', 'sensor_msgs/msg/Image', 'Image', 'GZ_TO_ROS'),
        ('/radar/scan_raw', '/ugv/radar_raw', 'sensor_msgs/msg/LaserScan', 'LaserScan', 'GZ_TO_ROS'),
        ('/ultrasonic/scan_raw', '/ugv/ultra_raw', 'sensor_msgs/msg/LaserScan', 'LaserScan', 'GZ_TO_ROS'),
        ('/gps/fix', '/ugv/navsat', 'sensor_msgs/msg/NavSatFix', 'NavSat', 'GZ_TO_ROS'),
        ('/clock', '/clock', 'rosgraph_msgs/msg/Clock', 'Clock', 'GZ_TO_ROS'),
    ]
    return [
        {
            'ros_topic_name': rt,
            'gz_topic_name': gt,
            'ros_type_name': rty,
            'gz_type_name': f'{ns}.{gs}',
            'direction': direction,
            'subscriber_queue': 10,
            'publisher_queue': 10,
        }
        for (rt, gt, rty, gs, direction) in rows
    ]


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/ugv_sim/bridge_runtime.yaml')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    pkg = detect_bridge_pkg()
    ns = detect_gz_msg_ns(pkg)
    rules = build_rules(ns)
    with open(out, 'w', encoding='utf-8') as f:
        yaml.safe_dump(rules, f, sort_keys=False, allow_unicode=True)
    with open(out + '.pkg', 'w', encoding='utf-8') as f:
        f.write(pkg)
    print(f'生成桥接配置 {out}: bridge_pkg={pkg}, gz_type_ns={ns}, rules={len(rules)}')


if __name__ == '__main__':
    main()
