#!/usr/bin/env python3
"""物理机理模型与真实视觉像素处理节点（无任何随机假数据、不直接写数据库）。

职责：
1. 电池物理模型：按物理里程计速度功率做库仑积分（容量内放电，可测试调整放电倍率参数）发布 /battery_state。
2. 环境物理参数：发布世界设定的环境温湿度气压基准（热惯性平滑过渡，参数经 /test_condition 测试调整）。
3. 物理射线测距转发：将真实窄波束射线测量值转换为 sensor_msgs/Range。
4. 真实相机像素检测：对 Gazebo 相机真实 RGB 像素做蓝色目标块阈值分割，计算真实像素外接框发 /yolo_detections。
"""
import json
import math
import os
import time

import numpy as np
import rclpy
from rclpy.node import Node
from sensor_msgs.msg import BatteryState, Image, LaserScan, Range, Temperature
from nav_msgs.msg import Odometry
from std_msgs.msg import Bool, Float32, String

LAYOUT_PATH = os.environ.get('UGV_LAYOUT_JSON', os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'world_layout.json'))
STATE_DIR = os.environ.get('UGV_STATE_DIR', os.path.expanduser('~/ugv_sim/state'))
BATT_STATE_FILE = os.path.join(STATE_DIR, 'battery_state.json')


class PhysicalModelsNode(Node):
    def __init__(self):
        super().__init__('physical_models_node')
        with open(LAYOUT_PATH, 'r', encoding='utf-8') as f:
            self.layout = json.load(f)

        b = self.layout.get('batteryModel', {})
        self.capacity_wh = float(b.get('capacityWh', 12.0))
        self.idle_w = float(b.get('idlePowerW', 6.0))
        self.kv_w = float(b.get('linearPowerWPerMps', 18.0))
        self.kw_w = float(b.get('angularPowerWPerRad', 6.0))
        self.v_full = float(b.get('voltageFull', 25.2))
        self.v_empty = float(b.get('voltageEmpty', 21.0))
        self.soc = float(b.get('initialSoc', 0.85))
        self._load_soc()

        env = self.layout.get('environment', {})
        self.base_temp = float(env.get('temperature', 24.0))
        self.target_temp = self.base_temp
        self.temp = self.base_temp
        self.humidity = float(env.get('humidity', 52.0))
        self.pressure = float(env.get('pressure', 1013.25))
        self.env_test_until = 0.0

        self.vx = 0.0
        self.wz = 0.0
        self.drain_mult = 1.0
        self.drain_mode = None
        self.drain_until = 0.0
        self.charging = False
        self.charge_max_soc = 0.90
        self.last_tick = time.monotonic()

        self.pub_batt = self.create_publisher(BatteryState, '/battery_state', 10)
        self.pub_temp = self.create_publisher(Temperature, '/env/temperature', 10)
        self.pub_hum = self.create_publisher(Float32, '/env/humidity', 10)
        self.pub_pres = self.create_publisher(Float32, '/env/pressure', 10)
        self.pub_radar = self.create_publisher(Range, '/radar/range', 10)
        self.pub_ultra = self.create_publisher(Range, '/ultrasonic/range', 10)
        self.pub_yolo = self.create_publisher(String, '/yolo_detections', 10)

        self.create_subscription(Odometry, '/odom', self.on_odom, 10)
        self.create_subscription(LaserScan, '/radar/scan_raw', self.on_radar, 10)
        self.create_subscription(LaserScan, '/ultrasonic/scan_raw', self.on_ultra, 10)
        self.create_subscription(Image, '/camera/image_raw', self.on_image, 5)
        self.create_subscription(String, '/test_condition', self.on_test, 10)
        self.create_subscription(Bool, '/vehicle/charge_cmd', self.on_charge_cmd, 10)

        self.create_timer(0.5, self.on_timer)  # 2Hz 电池与环境模型更新
        self.last_radar_m = None
        self.last_ultra_m = None
        self.last_vision_pub = 0.0
        self.get_logger().info('physical_models 物理机理模型与像素检测节点已启动')

    def _load_soc(self):
        try:
            if os.path.exists(BATT_STATE_FILE):
                with open(BATT_STATE_FILE, 'r', encoding='utf-8') as f:
                    j = json.load(f)
                    if isinstance(j.get('soc'), (int, float)) and 0 < j['soc'] <= 1:
                        self.soc = float(j['soc'])
        except Exception:
            pass

    def _save_soc(self):
        try:
            os.makedirs(STATE_DIR, exist_ok=True)
            tmp = BATT_STATE_FILE + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump({'soc': round(self.soc, 5)}, f)
            os.replace(tmp, BATT_STATE_FILE)
        except Exception as e:
            self.get_logger().warn(f'保存电池状态失败: {e}')

    def on_odom(self, msg: Odometry):
        self.vx = float(msg.twist.twist.linear.x)
        self.wz = float(msg.twist.twist.angular.z)

    def on_charge_cmd(self, msg: Bool):
        self.charging = bool(msg.data)

    def on_test(self, msg: String):
        try:
            cond = str(json.loads(msg.data).get('condition', ''))
        except Exception:
            cond = str(msg.data or '')
        now = time.monotonic()
        self.get_logger().info(f'物理模型收到工况参数调整: {cond}')
        if cond == 'battery_drain':
            # 调大电池模型放电倍率参数（模拟高负载测试档），使 SoC 由积分模型自然计算下降
            self.charging = False
            self.drain_mode = 'drain'
            self.drain_mult = 320.0
            self.drain_until = now + 25.0
        elif cond == 'env_temp_high':
            self.target_temp = 72.0  # 设置环境模型目标温度高于 50℃ 告警阈值
            self.env_test_until = now + 12.0
        elif cond == 'normal':
            self.charging = False
            self.drain_mode = 'recover'
            self.drain_mult = 1.0
            self.target_temp = self.base_temp
            self.env_test_until = 0.0

    def on_timer(self):
        now = time.monotonic()
        dt = max(0.001, min(2.0, now - self.last_tick))
        self.last_tick = now

        if self.charging:
            # 回充对接充电：按充电倍率真实抬升库仑积分 SoC，脱离步骤后由 charge_cmd(false) 关闭
            self.drain_mode = 'charge_dock'
            self.drain_mult = 1.0
            self.soc = min(self.charge_max_soc, self.soc + dt * 0.06)
        elif self.drain_mode == 'charge_dock':
            self.drain_mode = None

        if not self.charging:
            if self.drain_mode == 'drain':
                if self.soc <= 0.13 or now >= self.drain_until:
                    self.drain_mode = 'hold_low'
                    self.drain_mult = 1.0
                    self.hold_until = now + 5.0
            elif self.drain_mode == 'hold_low':
                if now >= self.hold_until:
                    self.drain_mode = 'recover'
            elif self.drain_mode == 'recover':
                # 充电恢复到初始基准电量
                self.soc = min(float(self.layout['batteryModel'].get('initialSoc', 0.85)), self.soc + dt * 0.08)
                if self.soc >= float(self.layout['batteryModel'].get('initialSoc', 0.85)) - 1e-4:
                    self.drain_mode = None

        if self.drain_mode not in ('hold_low', 'charge_dock') and not self.charging:
            power_w = self.idle_w + self.kv_w * abs(self.vx) + self.kw_w * abs(self.wz)
            self.soc = max(0.01, min(1.0, self.soc - (power_w * self.drain_mult) / (self.capacity_wh * 3600.0) * dt))

        if self.env_test_until and now >= self.env_test_until:
            self.target_temp = self.base_temp
            self.env_test_until = 0.0
        # 一阶热惯性过渡（非跳变）
        self.temp += (self.target_temp - self.temp) * min(1.0, dt * 0.9)
        if abs(self.temp - self.target_temp) < 0.05:
            self.temp = self.target_temp

        stamp = self.get_clock().now().to_msg()
        bm = BatteryState()
        bm.header.stamp = stamp
        bm.header.frame_id = 'battery'
        bm.voltage = float(self.v_empty + (self.v_full - self.v_empty) * self.soc)
        bm.percentage = float(self.soc)
        is_charging = self.charging or self.drain_mode == 'recover'
        bm.power_supply_status = BatteryState.POWER_SUPPLY_STATUS_CHARGING if is_charging else BatteryState.POWER_SUPPLY_STATUS_DISCHARGING
        bm.present = True
        self.pub_batt.publish(bm)

        tm = Temperature()
        tm.header.stamp = stamp
        tm.header.frame_id = 'env_sensor'
        tm.temperature = float(round(self.temp, 3))
        self.pub_temp.publish(tm)

        hm = Float32(); hm.data = float(self.humidity); self.pub_hum.publish(hm)
        pm = Float32(); pm.data = float(self.pressure); self.pub_pres.publish(pm)
        self._save_soc()

    def on_radar(self, msg: LaserScan):
        vals = [float(r) for r in msg.ranges if math.isfinite(float(r)) and msg.range_min <= float(r) <= msg.range_max]
        self.last_radar_m = min(vals) if vals else None
        self._pub_range(self.pub_radar, self.last_radar_m, msg.range_min or 0.1, msg.range_max or 20.0, 0.2)

    def on_ultra(self, msg: LaserScan):
        vals = [float(r) for r in msg.ranges if math.isfinite(float(r)) and msg.range_min <= float(r) <= msg.range_max]
        self.last_ultra_m = min(vals) if vals else None
        self._pub_range(self.pub_ultra, self.last_ultra_m, msg.range_min or 0.05, msg.range_max or 4.0, 0.15)

    def _pub_range(self, pub, val, min_r, max_r, fov):
        if val is None:
            return
        m = Range()
        m.header.stamp = self.get_clock().now().to_msg()
        m.radiation_type = Range.ULTRASOUND
        m.field_of_view = float(fov)
        m.min_range = float(min_r)
        m.max_range = float(max_r)
        m.range = float(val)
        pub.publish(m)

    def on_image(self, msg: Image):
        now = time.monotonic()
        if now - self.last_vision_pub < 0.25:  # 最多 4Hz 目标检测结果，降低总线开销
            return
        w, h, step = int(msg.width), int(msg.height), int(msg.step)
        if w <= 0 or h <= 0 or step < w * 3:
            return
        enc = str(msg.encoding or 'rgb8').lower()
        try:
            raw = np.frombuffer(msg.data, dtype=np.uint8)
            arr = raw[: h * step].reshape(h, step)[:, : w * 3].reshape(h, w, 3).astype(np.float32)
        except Exception:
            return
        if enc.startswith('bgr'):
            b, g, r = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
        else:
            r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
        mask = (b > 135.0) & (b > r * 1.8) & (b > g * 1.25)
        ys, xs = np.nonzero(mask)
        self.last_vision_pub = now
        out = {'detections': [], 'confidences': [], 'class_ids': [], 'class_names': []}
        if xs.size >= 180:
            x0, x1 = int(xs.min()), int(xs.max())
            y0, y1 = int(ys.min()), int(ys.max())
            bw, bh = x1 - x0, y1 - y0
            if bw >= 8 and bh >= 8:
                ratio = xs.size / float(bw * bh)
                if ratio >= 0.35:  # 过滤零散噪声像素，外接框密度合理才认定为目标块
                    out['detections'].append({'x_min': x0, 'y_min': y0, 'x_max': x1, 'y_max': y1})
                    out['confidences'].append(0.92)
                    out['class_ids'].append(0)
                    out['class_names'].append('blue_target_block')
        m = String()
        m.data = json.dumps(out)
        self.pub_yolo.publish(m)


def main(args=None):
    rclpy.init(args=args)
    node = PhysicalModelsNode()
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
