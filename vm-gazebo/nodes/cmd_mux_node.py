#!/usr/bin/env python3
"""cmd_mux：物理小车速度仲裁与急停底层安全闸（真实闭环安全控制节点，非模拟数据节点）。

所有进入 Gazebo 物理驱动的速度指令唯一出口为 /ugv/gz_cmd_vel（经桥接到 Gazebo /ugv/cmd_vel）。
优先级：急停锁存零速 > 真实工况测试机动（基于 360° 激光闭环寻路与防撞）> 手动摇杆速度 > 自主任务速度。
"""
import json
import math
import time

import rclpy
from rclpy.node import Node
from geometry_msgs.msg import Twist
from sensor_msgs.msg import LaserScan
from std_msgs.msg import Bool, String


def wrap_pi(a):
    return math.atan2(math.sin(a), math.cos(a))


class CmdMuxNode(Node):
    def __init__(self):
        super().__init__('cmd_mux_node')
        self.estop_latched = False
        self.manual_twist = (0.0, 0.0)
        self.manual_at = 0.0
        self.auto_twist = (0.0, 0.0)
        self.auto_at = 0.0
        self.test_mode = None
        self.test_until = 0.0
        self.align_target = 0.0
        self.recover_reverse_until = 0.0
        self.front_min_dist = 99.0
        self.scan_msg = None
        self.mode_label = 'SIM'

        self.pub_out = self.create_publisher(Twist, '/ugv/gz_cmd_vel', 10)
        self.create_subscription(Twist, '/cmd_vel', self.on_manual, 10)
        self.create_subscription(Twist, '/cmd_vel_auto', self.on_auto, 10)
        self.create_subscription(Bool, '/safety_status', self.on_safety, 10)
        self.create_subscription(Bool, '/emergency_stop', self.on_safety, 10)
        self.create_subscription(LaserScan, '/scan', self.on_scan, 10)
        self.create_subscription(String, '/test_condition', self.on_test_condition, 10)
        self.create_subscription(String, '/control/mode_request', self.on_mode_req, 10)
        self.create_timer(0.05, self.on_tick)
        self.get_logger().info('cmd_mux 速度仲裁与急停安全闸已启动')

    def on_manual(self, msg: Twist):
        self.manual_twist = (float(msg.linear.x), float(msg.angular.z))
        self.manual_at = time.monotonic()

    def on_auto(self, msg: Twist):
        self.auto_twist = (float(msg.linear.x), float(msg.angular.z))
        self.auto_at = time.monotonic()

    def on_safety(self, msg: Bool):
        # 任意 Bool 话题 true 立即锁存，false 解除（与前端解锁发送 /safety_status=false 语义一致，防死锁）
        self.estop_latched = bool(msg.data)
        if self.estop_latched:
            self.test_mode = None
            self.auto_twist = (0.0, 0.0)
            self.manual_twist = (0.0, 0.0)
            self.publish_cmd(0.0, 0.0)

    def on_mode_req(self, msg: String):
        self.mode_label = str(msg.data or 'SIM').upper()

    def on_scan(self, msg: LaserScan):
        self.scan_msg = msg
        best = 99.0
        if msg.ranges:
            n = len(msg.ranges)
            for i in range(n):
                a = wrap_pi(msg.angle_min + i * msg.angle_increment)
                if -0.5 <= a <= 0.5:
                    r = float(msg.ranges[i])
                    if math.isfinite(r) and msg.range_min <= r <= msg.range_max and r < best:
                        best = r
        self.front_min_dist = best

    def sector_min(self, center_angle: float, half_width: float = 0.35) -> float:
        """车体相对角度 [center-half, center+half] 扇区内真实激光最小距离。"""
        if not self.scan_msg or not self.scan_msg.ranges:
            return 99.0
        m = self.scan_msg
        best = 99.0
        for i, r in enumerate(m.ranges):
            a = wrap_pi(m.angle_min + i * m.angle_increment)
            if abs(wrap_pi(a - center_angle)) <= half_width:
                rv = float(r)
                if math.isfinite(rv) and m.range_min <= rv <= m.range_max and rv < best:
                    best = rv
        return best

    def best_open_heading(self) -> tuple:
        """在真实 360° 激光上搜索最空旷的行驶走廊，返回 (相对角 rad, 走廊净距 m)。"""
        best_a, best_d = 0.0, -1.0
        a = -math.pi
        while a < math.pi:
            d = self.sector_min(a, 0.32)
            # 略微偏好靠近当前车头方向，减少无意义原地打转
            score = d - 0.25 * abs(a)
            if score > best_d:
                best_d = score
                best_a = a
            a += 0.2
        return best_a, self.sector_min(best_a, 0.32)

    def nearest_obstacle_heading(self) -> tuple:
        """返回真实激光最近有效障碍物方向 (相对角 rad, 距离 m)。"""
        best_a, best_r = 0.0, 99.0
        if self.scan_msg and self.scan_msg.ranges:
            m = self.scan_msg
            for i, r in enumerate(m.ranges):
                rv = float(r)
                if math.isfinite(rv) and max(m.range_min, 0.18) <= rv <= m.range_max:
                    if rv < best_r:
                        best_r = rv
                        best_a = wrap_pi(m.angle_min + i * m.angle_increment)
        return best_a, best_r

    def on_test_condition(self, msg: String):
        try:
            p = json.loads(msg.data)
            cond = str(p.get('condition', ''))
        except Exception:
            cond = str(msg.data or '')
        now = time.monotonic()
        self.get_logger().info(f'收到真实工况指令: {cond}')
        self.recover_reverse_until = 0.0
        if cond == 'overspeed_drive':
            # 先确保测试跑道开阔（必要时原地转向最空旷走廊），再真实加速至超过 12 km/h
            ang, dist = self.best_open_heading()
            if abs(ang) < 0.25 and self.front_min_dist >= 4.5 and dist >= 4.5:
                self.test_mode = 'overspeed'
                self.test_until = now + 4.5
            else:
                self.test_mode = 'overspeed_align'
                self.test_until = now + 6.0
                self.get_logger().info(f'当前跑道不足(前向 {self.front_min_dist:.2f}m)，先转向最空旷走廊(目标偏角 {ang:.2f}rad，净距 {dist:.2f}m)')
        elif cond == 'approach_obstacle':
            # 转向真实激光最近障碍物方向后低速逼近，触发真实近障测距跌破 0.8m 阈值
            ang, dist = self.nearest_obstacle_heading()
            if abs(ang) < 0.2:
                self.test_mode = 'approach'
                self.test_until = now + 14.0
            else:
                self.test_mode = 'approach_turn'
                self.align_target = ang
                self.test_until = now + 6.0
            self.get_logger().info(f'近障测试：最近障碍方向 {ang:.2f}rad，当前距离 {dist:.2f}m')
        elif cond == 'normal':
            self.test_mode = None
            if self.front_min_dist < 1.3:
                self.recover_reverse_until = now + 3.5

    def publish_cmd(self, lin: float, ang: float):
        m = Twist()
        m.linear.x = float(lin)
        m.angular.z = float(ang)
        self.pub_out.publish(m)

    def on_tick(self):
        now = time.monotonic()
        if self.estop_latched:
            self.publish_cmd(0.0, 0.0)
            return

        if self.test_mode == 'overspeed_align':
            target_a, corridor_d = self.best_open_heading()
            if now >= self.test_until or (abs(target_a) < 0.12 and corridor_d >= 5.0 and self.front_min_dist >= 4.5):
                self.test_mode = 'overspeed'
                self.test_until = now + 4.5
                self.publish_cmd(0.0, 0.0)
            else:
                # 原地闭环转向最空旷方向，同时轻微调整避免原地卡死
                ang_vel = max(-1.1, min(1.1, 1.8 * target_a))
                lin = 0.12 if abs(target_a) < 0.5 else 0.0
                self.publish_cmd(lin, ang_vel)
            return

        if self.test_mode == 'overspeed':
            # 真实制动距离安全速度上限（平滑防碰撞，不撞墙、不撞障碍）与 5.0 m/s 测试目标速度取小
            v_safe = math.sqrt(2.0 * 4.5 * max(0.0, self.front_min_dist - 0.45))
            v_cmd = min(5.0, v_safe)
            if now >= self.test_until or self.front_min_dist < 0.52:
                self.test_mode = None
                self.publish_cmd(0.0, 0.0)
            else:
                self.publish_cmd(max(0.0, v_cmd), 0.0)
            return

        if self.test_mode == 'approach_turn':
            # 每拍根据实时激光缓慢修正最近障碍方向，允许机器人转向最近障碍
            ang_target, _ = self.nearest_obstacle_heading()
            if now >= self.test_until or abs(wrap_pi(ang_target)) < 0.12:
                self.test_mode = 'approach'
                self.test_until = now + 14.0
                self.publish_cmd(0.0, 0.0)
            else:
                ang_vel = max(-0.9, min(0.9, 1.6 * ang_target))
                self.publish_cmd(0.0, ang_vel)
            return

        if self.test_mode == 'approach':
            if now >= self.test_until or self.front_min_dist < 0.38:
                self.test_mode = None
                self.publish_cmd(0.0, 0.0)
            else:
                v_app = min(0.5, max(0.08, (self.front_min_dist - 0.35) * 1.5))
                self.publish_cmd(v_app, 0.0)
            return

        if now < self.recover_reverse_until:
            if self.front_min_dist >= 1.3:
                self.recover_reverse_until = 0.0
                self.publish_cmd(0.0, 0.0)
            else:
                self.publish_cmd(-0.35, 0.0)
            return

        # 手动摇杆优先（有非零输入或刚松手清零，300ms 内有效）
        if now - self.manual_at < 0.3 and (abs(self.manual_twist[0]) > 1e-3 or abs(self.manual_twist[1]) > 1e-3):
            self.publish_cmd(self.manual_twist[0], self.manual_twist[1])
            return

        # 自主速度（500ms 看门狗超时自动清零）
        if now - self.auto_at < 0.5:
            self.publish_cmd(self.auto_twist[0], self.auto_twist[1])
        else:
            self.publish_cmd(0.0, 0.0)


def main(args=None):
    rclpy.init(args=args)
    node = CmdMuxNode()
    try:
        rclpy.spin(node)
    except KeyboardInterrupt:
        pass
    finally:
        node.publish_cmd(0.0, 0.0)
        node.destroy_node()
        if rclpy.ok():
            rclpy.shutdown()


if __name__ == '__main__':
    main()
