#!/usr/bin/env python3
"""将真实 TF（map->base_link 优先，回退 odom->base_link）转换为前端订阅的 /amcl_pose 话题。

数据来源完全为 TF2 树真实坐标变换（由 Gazebo DiffDrive 里程计与 slam_toolbox 激光建图产生）。
"""
import math

import rclpy
from rclpy.node import Node
from rclpy.time import Time
from geometry_msgs.msg import PoseWithCovarianceStamped, TransformStamped
from tf2_ros import Buffer, TransformListener, StaticTransformBroadcaster, LookupException, ConnectivityException, ExtrapolationException


class TfPoseBridgeNode(Node):
    def __init__(self):
        super().__init__('tf_pose_bridge_node')
        # Gazebo 传感器 header.frame_id 默认使用作用域全名，发布其与 base_link 之间真实安装外参的静态 TF
        self.static_broadcaster = StaticTransformBroadcaster(self)
        mounts = [
            ('ugv_car/lidar_link/lidar', (0.05, 0.0, 0.13)),
            ('ugv_car/radar_link/radar_ray', (0.26, 0.0, 0.04)),
            ('ugv_car/ultra_link/ultra_ray', (0.26, 0.1, 0.02)),
            ('ugv_car/camera_link/front_camera', (0.25, 0.0, 0.14)),
            ('ugv_car/imu_link/imu', (0.0, 0.0, 0.05)),
            ('ugv_car/gps_link/navsat', (-0.05, 0.0, 0.15)),
        ]
        stamp = self.get_clock().now().to_msg()
        tfs = []
        for child, (x, y, z) in mounts:
            ts = TransformStamped()
            ts.header.stamp = stamp
            ts.header.frame_id = 'base_link'
            ts.child_frame_id = child
            ts.transform.translation.x = x
            ts.transform.translation.y = y
            ts.transform.translation.z = z
            ts.transform.rotation.w = 1.0
            tfs.append(ts)
        self.static_broadcaster.sendTransform(tfs)
        self.buf = Buffer()
        self.listener = TransformListener(self.buf, self)
        self.pub = self.create_publisher(PoseWithCovarianceStamped, '/amcl_pose', 10)
        self.create_timer(0.1, self.on_tick)
        self.get_logger().info('tf_pose_bridge 节点已启动（map->base_link 优先，回退 odom->base_link）')

    def on_tick(self):
        t = Time()
        tf = None
        for src, dst in (('map', 'base_link'), ('odom', 'base_link')):
            try:
                tf = self.buf.lookup_transform(src, dst, t)
                break
            except (LookupException, ConnectivityException, ExtrapolationException):
                continue
        if tf is None:
            return
        m = PoseWithCovarianceStamped()
        m.header.stamp = tf.header.stamp
        m.header.frame_id = tf.header.frame_id
        m.pose.pose.position.x = float(tf.transform.translation.x)
        m.pose.pose.position.y = float(tf.transform.translation.y)
        m.pose.pose.position.z = float(tf.transform.translation.z)
        q = tf.transform.rotation
        m.pose.pose.orientation = q
        m.pose.covariance = [0.0] * 36
        self.pub.publish(m)


def main(args=None):
    rclpy.init(args=args)
    node = TfPoseBridgeNode()
    try:
        rclpy.spin(node)
    except KeyboardInterrupt:
        pass
    finally:
        node.destroy_node()
        if rclpy.ok():
            rclpy.shutdown()


if __name__ == '__main__':
    main()
