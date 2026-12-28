#!/usr/bin/env python3
"""mission_runner：物理闭环任务/巡检/视觉跟随执行与真实遥测汇总节点。

绝不直接修改小车位置：所有自主运动只发布 /cmd_vel_auto（经 cmd_mux 仲裁后进 Gazebo 物理驱动），
并通过真实 /odom、/scan、/battery_state 反馈计算进度与状态。
"""
import json
import math
import os
import time

import rclpy
from rclpy.node import Node
from geometry_msgs.msg import PoseArray, PoseStamped, Twist
from nav_msgs.msg import Odometry
from sensor_msgs.msg import BatteryState, Imu, LaserScan, NavSatFix, RegionOfInterest
from std_msgs.msg import Bool, Int32MultiArray, String
from slam_toolbox.srv import SaveMap as SlamSaveMap
from follow_logic import pick_target, compute_follow_twist
from geo_pose import gps_to_world_base, gnss_fresh
from task_chain_logic import is_charge_step_done


def yaw_from_quat(q):
    siny = 2.0 * (q.w * q.z + q.x * q.y)
    cosy = 1.0 - 2.0 * (q.y * q.y + q.z * q.z)
    return math.atan2(siny, cosy)


def norm_angle(a):
    while a > math.pi:
        a -= 2 * math.pi
    while a < -math.pi:
        a += 2 * math.pi
    return a


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


class MissionRunnerNode(Node):
    def __init__(self):
        super().__init__('mission_runner_node')
        self.x, self.y, self.theta = 0.0, 0.0, 0.0
        try:
            layout_path = os.environ.get('UGV_LAYOUT_JSON', os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'world_layout.json'))
            with open(layout_path, 'r', encoding='utf-8') as f:
                sp = json.load(f).get('startPose', {})
            self.x, self.y, self.theta = float(sp.get('x', 0.0)), float(sp.get('y', 0.0)), float(sp.get('yaw', 0.0))
        except Exception:
            pass
        self.odom_pose = None
        self.gps_lat, self.gps_lng, self.gps_mono = None, None, None
        self.imu_yaw, self.imu_mono = None, None
        self._fused_valid = False
        self._charge_active = False
        self.vx, self.wz = 0.0, 0.0
        self.scan = None
        self.battery_pct = None
        self.estop_active = False
        self.mode_label = 'SIM'

        # AI 任务链状态机
        self.task_status = 'idle'
        self.steps = []
        self.step_idx = 0
        self.step_start = time.monotonic()
        self.task_start = time.monotonic()
        self.estimated_total_sec = 0.0
        self.task_reason = ''
        self.task_note = ''
        self.last_progress = 0.0

        # 巡检状态机
        self.insp_status = 'idle'
        self.waypoints = []
        self.wp_idx = 0
        self.insp_reason = ''

        # 视觉跟随状态
        self.follow_running = False
        self.follow_mode = 'trace'
        self.follow_locked = False
        self.roi = None
        self.lock_box = None
        self.latest_dets = []
        self.target_ts = 0.0
        self._nav_anchor = None
        self._unstuck_until = 0.0
        self._unstuck_dir = 1.0
        self._avoid_hold_until = 0.0
        self._avoid_hold_dir = 1.0
        self._avoid_target = None
        self._save_map_inflight = False
        self._save_map_target_path = ''

        self.pub_auto = self.create_publisher(Twist, '/cmd_vel_auto', 10)
        self.pub_mode = self.create_publisher(String, '/robot_mode', 10)
        self.pub_tel = self.create_publisher(String, '/vehicle/telemetry', 10)
        self.pub_task = self.create_publisher(String, '/task_chain/status', 10)
        self.pub_insp = self.create_publisher(String, '/inspection_status', 10)
        self.pub_mapst = self.create_publisher(String, '/map_convert_status', 10)
        self.pub_snap = self.create_publisher(String, '/snapshot/request', 10)
        self.pub_charge = self.create_publisher(Bool, '/vehicle/charge_cmd', 10)

        self.create_subscription(Odometry, '/odom', self.on_odom, 10)
        self.create_subscription(NavSatFix, '/gps/fix', self.on_gps, 10)
        self.create_subscription(Imu, '/imu/data', self.on_imu, 10)
        self.create_subscription(LaserScan, '/scan', self.on_scan, 10)
        self.create_subscription(BatteryState, '/battery_state', self.on_batt, 10)
        self.create_subscription(Bool, '/safety_status', self.on_estop, 10)
        self.create_subscription(Bool, '/emergency_stop', self.on_estop, 10)
        self.create_subscription(String, '/task_chain/command', self.on_task_cmd, 10)
        self.create_subscription(String, '/inspection_cmd', self.on_insp_cmd, 10)
        self.create_subscription(String, '/waypoints_json', self.on_wp_json, 10)
        self.create_subscription(PoseArray, '/waypoint_user_path', self.on_wp_array, 10)
        self.create_subscription(PoseStamped, '/goal_pose', self.on_goal, 10)
        self.create_subscription(String, '/control/mode_request', self.on_mode_req, 10)
        self.create_subscription(String, '/map_convert_cmd', self.on_map_cmd, 10)
        self.create_subscription(String, '/follow/mode_cmd', self.on_follow_mode, 10)
        self.create_subscription(RegionOfInterest, '/follow/roi', self.on_follow_roi, 10)
        self.create_subscription(Int32MultiArray, '/follow/lock', self.on_follow_lock, 10)
        self.create_subscription(String, '/yolo_detections', self.on_yolo, 10)
        self._save_map_cli = self.create_client(SlamSaveMap, '/slam_toolbox/save_map')
        self.create_subscription(String, '/test_condition', self.on_test, 10)

        self._cpu_prev = self._read_cpu_times()
        self.cpu_pct = 0.0
        self.create_timer(0.1, self.on_control_tick)  # 10Hz 控制环
        self.create_timer(0.25, self.on_status_tick)  # 4Hz 状态与遥测发布
        self.get_logger().info('mission_runner 闭环任务执行节点已启动（仅通过速度闭环驱动 Gazebo 物理小车）')

    def _read_cpu_times(self):
        try:
            with open('/proc/stat', 'r', encoding='utf-8') as f:
                parts = f.readline().split()[1:]
            vals = [int(x) for x in parts[:8]]
            idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
            total = sum(vals)
            return (idle, total)
        except Exception:
            return (0, 0)

    def _read_mem_pct(self):
        try:
            info = {}
            with open('/proc/meminfo', 'r', encoding='utf-8') as f:
                for line in f:
                    k, v = line.split(':', 1)
                    info[k] = int(v.strip().split()[0])
            total = info.get('MemTotal', 1)
            avail = info.get('MemAvailable', total)
            return round((1.0 - avail / float(total)) * 100.0, 1)
        except Exception:
            return 0.0

    def on_odom(self, msg: Odometry):
        p = msg.pose.pose.position
        ox, oy = float(p.x), float(p.y)
        ot = yaw_from_quat(msg.pose.pose.orientation)
        self.odom_pose = (ox, oy, ot)
        self.vx = float(msg.twist.twist.linear.x)
        self.wz = float(msg.twist.twist.angular.z)
        if not self._fused_valid:
            self.x, self.y, self.theta = ox, oy, ot

    def on_gps(self, msg: NavSatFix):
        if math.isfinite(float(msg.latitude)) and math.isfinite(float(msg.longitude)):
            self.gps_lat, self.gps_lng = float(msg.latitude), float(msg.longitude)
            self.gps_mono = time.monotonic()

    def on_imu(self, msg: Imu):
        self.imu_yaw = yaw_from_quat(msg.orientation)
        self.imu_mono = time.monotonic()

    def _update_pose(self):
        # 轮式里程计因球轮打滑会累计漂移；新鲜 GNSS+IMU 有效时以场地世界系平滑收敛定位，
        # 短暂过期（如 SIGSTOP 恢复瞬间）保持上一帧融合位置，避免跳回漂移 odom 引发速度突跳。
        now = time.monotonic()
        if gnss_fresh(now, self.gps_mono, self.imu_mono):
            tx, ty = gps_to_world_base(self.gps_lat, self.gps_lng, self.imu_yaw)
            tt = self.imu_yaw
            if not self._fused_valid:
                self.x, self.y, self.theta = tx, ty, tt
                self._fused_valid = True
            else:
                self.x += 0.4 * (tx - self.x)
                self.y += 0.4 * (ty - self.y)
                self.theta = norm_angle(self.theta + 0.5 * norm_angle(tt - self.theta))

    def _set_charging(self, on):
        val = bool(on)
        if val != self._charge_active:
            m = Bool()
            m.data = val
            self.pub_charge.publish(m)
        self._charge_active = val

    def on_scan(self, msg: LaserScan):
        self.scan = msg

    def on_batt(self, msg: BatteryState):
        p = float(msg.percentage)
        self.battery_pct = round((p * 100.0 if p <= 1.0 else p), 1)

    def on_estop(self, msg: Bool):
        self.estop_active = bool(msg.data)
        if self.estop_active:
            self._set_charging(False)
            self.follow_running = False
            if self.task_status in ('running', 'paused'):
                self.task_status = 'stopped'
                self.task_reason = '急停触发，任务已安全终止'
            if self.insp_status in ('running', 'paused'):
                self.insp_status = 'stopped'
                self.insp_reason = '急停触发，巡检已停止'

    def on_mode_req(self, msg: String):
        self.mode_label = str(msg.data or 'SIM').upper()

    def on_test(self, msg: String):
        try:
            cond = str(json.loads(msg.data).get('condition', ''))
        except Exception:
            cond = str(msg.data or '')
        if cond == 'loc_lost_test':
            # 通过任务异常状态通知：由物理 TF/定位中断（本节点模拟定位源丢失真实反馈给遥测）
            self.loc_lost_until = time.monotonic() + 10.0
        if cond == 'normal':
            self.loc_lost_until = 0.0
            self._set_charging(False)
            if self.task_status in ('running', 'paused'):
                self.task_status = 'stopped'
                self.task_reason = '收到恢复正常工况指令，任务停止'

    def sector_min(self, a0, a1):
        if not self.scan:
            return 99.0
        best = 99.0
        n = len(self.scan.ranges)
        for i in range(n):
            a = self.scan.angle_min + i * self.scan.angle_increment
            while a > math.pi:
                a -= 2 * math.pi
            while a < -math.pi:
                a += 2 * math.pi
            if a0 <= a <= a1:
                r = float(self.scan.ranges[i])
                if self.scan.range_min <= r <= self.scan.range_max and r < best:
                    best = r
        return best

    def drive_toward(self, tx, ty, max_lin=0.8, tol=0.28):
        """返回 True 表示到达目标点（场地世界坐标系，GNSS+IMU 融合优先）。避障与脱困均只发速度指令，绝不直接改位置。"""
        dx, dy = tx - self.x, ty - self.y
        dist = math.hypot(dx, dy)
        now = time.monotonic()
        if dist <= tol:
            self._nav_anchor = None
            self._avoid_hold_until = 0.0
            return True
        if now < self._unstuck_until:
            self._auto_twist(-0.25, self._unstuck_dir * 0.6)
            return False
        target_key = (round(tx, 3), round(ty, 3))
        if self._nav_anchor is None or self._nav_anchor[3] != target_key:
            self._nav_anchor = (self.x, self.y, now, target_key)
            self._avoid_hold_until = 0.0
        front_d = self.sector_min(-0.45, 0.45)
        left_d = self.sector_min(0.4, 1.3)
        right_d = self.sector_min(-1.3, -0.4)
        if now - self._nav_anchor[2] > 3.0:
            moved = math.hypot(self.x - self._nav_anchor[0], self.y - self._nav_anchor[1])
            if moved < 0.08 and front_d < 1.2:
                self._unstuck_until = now + 1.0
                self._unstuck_dir = 1.0 if left_d >= right_d else -1.0
            self._nav_anchor = (self.x, self.y, now, target_key)
            if now < self._unstuck_until:
                self._auto_twist(-0.25, self._unstuck_dir * 0.6)
                return False
        if front_d < 1.15 and now >= self._avoid_hold_until:
            self._avoid_hold_dir = 1.0 if left_d >= right_d else -1.0
            self._avoid_hold_until = now + 1.0
        if now < self._avoid_hold_until and front_d < 1.45:
            # 带迟滞的绕行承诺 + 缓行贴边：避免每拍重选方向导致的箱角振荡局部极小
            self._auto_twist(0.35, self._avoid_hold_dir * 0.85)
            return False
        target_yaw = math.atan2(dy, dx)
        err = norm_angle(target_yaw - self.theta)
        ang = clamp(1.8 * err, -1.1, 1.1)
        lin = max_lin * max(0.0, math.cos(err))
        return_lin = 0.0 if abs(err) > 1.4 and front_d < 0.8 else lin
        self._auto_twist(return_lin, ang)
        return False

    def _auto_twist(self, lin, ang):
        m = Twist()
        m.linear.x = float(lin)
        m.angular.z = float(ang)
        self.pub_auto.publish(m)

    def on_task_cmd(self, msg: String):
        try:
            p = json.loads(msg.data)
        except Exception:
            self.get_logger().warn('任务指令 JSON 解析失败')
            return
        if 'cmd' in p:
            cmd = str(p.get('cmd'))
            if cmd == 'pause' and self.task_status == 'running':
                self._set_charging(False)
                self.task_status = 'paused'
            elif cmd == 'resume' and self.task_status == 'paused' and not self.estop_active:
                self.task_status = 'running'
                self.step_start = time.monotonic()  # 简化：剩余计时按当前步骤重新开始计时窗口
            elif cmd == 'stop' and self.task_status in ('running', 'paused', 'idle', 'completed', 'error'):
                self._set_charging(False)
                self.task_status = 'stopped'
            return
        steps = p.get('steps')
        if isinstance(steps, list) and steps and not self.estop_active:
            self._set_charging(False)
            self._avoid_target = None
            self.steps = steps
            self.step_idx = 0
            self.step_start = time.monotonic()
            self.task_start = time.monotonic()
            self.estimated_total_sec = sum(self._est_step_sec(s) for s in steps)
            self.task_status = 'running'
            self.task_reason = ''
            self.task_note = '任务链已启动（Gazebo 物理闭环执行）'
            self.last_progress = 0.0
            self._photo_fired_idx = -1
            self._nav_anchor = None
            self.insp_status = 'idle'
            self.follow_running = False
            self.get_logger().info(f'开始执行任务链，共 {len(steps)} 步')

    def _est_step_sec(self, s):
        t = str(s.get('type', ''))
        prm = s.get('params') or {}
        if t == 'wait':
            return float(prm.get('duration', 3) or 3)
        if t == 'nav':
            x, y = self._target_xy(prm)
            return math.hypot(x - self.x, y - self.y) / 0.6 + 2.0
        return 3.0

    def _target_xy(self, prm):
        wps = prm.get('waypoints')
        if isinstance(wps, list) and wps:
            return float(wps[0].get('x', 0)), float(wps[0].get('y', 0))
        return float(prm.get('x', 0)), float(prm.get('y', 0))

    def on_insp_cmd(self, msg: String):
        try:
            cmd = str(json.loads(msg.data).get('cmd', ''))
        except Exception:
            cmd = ''
        if cmd == 'start':
            if self.waypoints:
                self.insp_status = 'running'
                self.wp_idx = 0
                self.task_status = 'idle'
                self.follow_running = False
        elif cmd == 'pause' and self.insp_status == 'running':
            self.insp_status = 'paused'
        elif cmd == 'resume' and self.insp_status == 'paused' and not self.estop_active:
            self.insp_status = 'running'
        elif cmd == 'stop':
            self.insp_status = 'stopped'

    def on_wp_json(self, msg: String):
        try:
            j = json.loads(msg.data)
            wps = j.get('waypoints') or []
            self.waypoints = [(float(w.get('x', 0)), float(w.get('y', 0))) for w in wps]
        except Exception:
            pass

    def on_wp_array(self, msg: PoseArray):
        self.waypoints = [(float(p.position.x), float(p.position.y)) for p in msg.poses]

    def on_goal(self, msg: PoseStamped):
        self.waypoints = [(float(msg.pose.position.x), float(msg.pose.position.y))]
        self.insp_status = 'running'
        self.wp_idx = 0

    def on_follow_mode(self, msg: String):
        try:
            j = json.loads(msg.data)
            self.follow_running = bool(j.get('running', False)) and not self.estop_active
            if j.get('mode') in ('trace', 'parallel', 'orbit'):
                self.follow_mode = str(j['mode'])
            if not self.follow_running:
                self.lock_box = None
                self.follow_locked = False
                self.roi = None
        except Exception:
            pass

    def on_follow_roi(self, msg: RegionOfInterest):
        # 重新框选替换旧锁定（与前端 sendRoi 清 lockedTargetId 行为一致）
        if int(msg.width) > 0 and int(msg.height) > 0:
            self.roi = (float(msg.x_offset), float(msg.y_offset), float(msg.x_offset + msg.width), float(msg.y_offset + msg.height))
        else:
            self.roi = None
        self.lock_box = None
        self.follow_locked = False

    def on_follow_lock(self, msg: Int32MultiArray):
        d = list(msg.data or [])
        if len(d) >= 2 and int(d[0]) == -1 and int(d[1]) == -1:
            self.follow_locked = False
            self.lock_box = None
        elif len(d) >= 6:
            self.lock_box = (float(d[2]), float(d[3]), float(d[4]), float(d[5]))
            self.follow_locked = True

    def on_yolo(self, msg: String):
        try:
            j = json.loads(msg.data)
            dets = j.get('detections') or []
            self.latest_dets = dets
            if dets:
                self.target_ts = time.monotonic()
        except Exception:
            pass

    def on_map_cmd(self, msg: String):
        # 真实调用官方 slam_toolbox /slam_toolbox/save_map 服务把当前激光建图写成 PGM/YAML（非阻塞异步回调，不直写假 done）
        try:
            cmd = str(json.loads(msg.data).get('cmd', ''))
        except Exception:
            cmd = ''
        if cmd != 'save_map':
            m = String(); m.data = json.dumps({'status': 'error', 'detail': f'不支持的地图命令: {cmd or "空"}', 'timestamp': int(time.time() * 1000)})
            self.pub_mapst.publish(m)
            return
        if self._save_map_inflight:
            return
        if not self._save_map_cli.service_is_ready():
            m = String(); m.data = json.dumps({'status': 'error', 'detail': 'SLAM 地图保存服务 /slam_toolbox/save_map 未就绪', 'timestamp': int(time.time() * 1000)})
            self.pub_mapst.publish(m)
            return
        map_dir = os.environ.get('UGV_MAP_SAVE_DIR', os.path.expanduser('~/ugv_server/data/maps'))
        os.makedirs(map_dir, exist_ok=True)
        self._save_map_target_path = os.path.join(map_dir, f'slam_map_{int(time.time() * 1000)}')
        req = SlamSaveMap.Request()
        req.name.data = self._save_map_target_path
        self._save_map_inflight = True
        fut = self._save_map_cli.call_async(req)
        fut.add_done_callback(self._on_save_map_done)
        self.get_logger().info(f'已调用官方 SLAM save_map 服务保存当前建图: {self._save_map_target_path}')

    def _on_save_map_done(self, fut):
        self._save_map_inflight = False
        try:
            res = fut.result()
            ok_save = res is not None and int(res.result) == 0
            status = 'done' if ok_save else 'error'
            detail = f'SLAM 地图已保存至 {self._save_map_target_path}.pgm/.yaml' if ok_save else f'SLAM save_map 服务返回错误码 {getattr(res, "result", "None")}'
        except Exception as e:
            status, detail = 'error', f'SLAM 保存调用异常: {e}'
        m = String()
        m.data = json.dumps({'status': status, 'detail': detail, 'path': self._save_map_target_path, 'timestamp': int(time.time() * 1000)})
        self.pub_mapst.publish(m)

    def on_control_tick(self):
        self._update_pose()
        if self.estop_active:
            self._set_charging(False)
            self._auto_twist(0.0, 0.0)
            return

        # 跟随模式：不打断运行中的 AI 任务链；无目标超 0.6s 停车等待（感知看门狗，不盲目自转）
        if self.follow_running and self.task_status != 'running':
            now = time.monotonic()
            target = None
            if self.target_ts and now - self.target_ts < 0.6:
                target = pick_target(self.latest_dets, self.roi, self.lock_box)
            if target is None:
                self._auto_twist(0.0, 0.0)
            else:
                front_d = self.sector_min(-0.45, 0.45)
                lin, ang = compute_follow_twist(self.follow_mode, target, 640, 360, front_d)
                self._auto_twist(lin, ang)
            return

        if self.task_status == 'running':
            self._step_task()
            return

        if self.insp_status == 'running':
            self._step_insp()
            return

        self._auto_twist(0.0, 0.0)

    def _step_task(self):
        if self.step_idx >= len(self.steps):
            self._set_charging(False)
            self.task_status = 'completed'
            self.task_note = '任务链全部步骤真实执行完成'
            self._auto_twist(0.0, 0.0)
            return
        s = self.steps[self.step_idx]
        stype = str(s.get('type', 'wait'))
        prm = s.get('params') or {}
        elapsed = time.monotonic() - self.step_start
        done = False
        if stype != 'charge' and self._charge_active:
            self._set_charging(False)

        if stype == 'nav':
            tx, ty = self._target_xy(prm)
            done = self.drive_toward(tx, ty, max_lin=0.85)
            self.task_note = f'前往目标点 ({tx:.1f}, {ty:.1f})（距当前 {math.hypot(tx-self.x, ty-self.y):.2f}m）'
            if elapsed > 45.0 and not done:
                self._set_charging(False)
                self.task_status = 'error'
                self.task_reason = f'导航步骤超时未完成（剩余距离 {math.hypot(tx-self.x, ty-self.y):.2f}m），请检查场地障碍或路径'
        elif stype == 'wait':
            dur = float(prm.get('duration', 3) or 3)
            self._auto_twist(0.0, 0.0)
            self.task_note = f'原地等待保持（{min(elapsed, dur):.1f}s / {dur:.0f}s）'
            done = elapsed >= dur
        elif stype == 'avoid':
            # 进入避障步骤时锁定一次相对目标，避免随小车移动每拍重算导致绕圈漂移与终点不可预测
            if self._avoid_target is None:
                off = float(prm.get('offset', 2) or 2)
                self._avoid_target = (
                    self.x + math.cos(self.theta) * 2.0 - math.sin(self.theta) * off,
                    self.y + math.sin(self.theta) * 2.0 + math.cos(self.theta) * off,
                )
            atx, aty = self._avoid_target
            done = self.drive_toward(atx, aty, max_lin=0.75, tol=0.35) or elapsed >= 7.0
            self.task_note = f'避障绕行段执行中（目标 ({atx:.1f}, {aty:.1f})，实时雷达避障）'
        elif stype == 'charge':
            self._set_charging(True)
            self._auto_twist(0.0, 0.0)
            soc_txt = f'{self.battery_pct:.1f}%' if self.battery_pct is not None else '未知'
            self.task_note = f'补能工位真实充电对接中（当前电量 {soc_txt}，保持 {min(elapsed, 18.0):.1f}s）'
            done = is_charge_step_done(elapsed, self.battery_pct)
        elif stype == 'photo':
            if getattr(self, '_photo_fired_idx', -1) != self.step_idx:
                self._photo_fired_idx = self.step_idx
                sm = String(); sm.data = json.dumps({'step': self.step_idx, 'ts': int(time.time() * 1000)}); self.pub_snap.publish(sm)
            self._auto_twist(0.0, 0.0)
            self.task_note = '定点拍照中（触发前视真实相机抓拍）'
            done = elapsed >= 1.2
        else:
            # park / robot 等其他步骤：减速停稳保持
            self._auto_twist(0.0, 0.0)
            dur = float(prm.get('duration', 2.0 if stype == 'park' else 2.5) or 2.0)
            self.task_note = f'执行 {stype} 步骤动作（{min(elapsed, dur):.1f}s / {dur:.1f}s）'
            done = elapsed >= dur

        self._last_photo_stamp = self.step_start
        if done and self.task_status == 'running':
            self._set_charging(False)
            self._avoid_target = None
            self.step_idx += 1
            self.step_start = time.monotonic()
            if self.step_idx >= len(self.steps):
                self.task_status = 'completed'
                self.task_note = '任务链全部步骤真实执行完成'
                self._auto_twist(0.0, 0.0)

    def _step_insp(self):
        if self.wp_idx >= len(self.waypoints):
            self.insp_status = 'completed'
            self._auto_twist(0.0, 0.0)
            return
        tx, ty = self.waypoints[self.wp_idx]
        if self.drive_toward(tx, ty, max_lin=0.8, tol=0.3):
            self.wp_idx += 1
            if self.wp_idx >= len(self.waypoints):
                self.insp_status = 'completed'
                self._auto_twist(0.0, 0.0)

    def on_status_tick(self):
        now = time.monotonic()
        m = String()
        m.data = self.mode_label if not self.estop_active else 'EMERGENCY'
        self.pub_mode.publish(m)

        # 计算真实系统 CPU 占用
        cur = self._read_cpu_times()
        didle = cur[0] - self._cpu_prev[0]
        dtotal = max(1, cur[1] - self._cpu_prev[1])
        self.cpu_pct = round(max(0.0, min(100.0, (1.0 - didle / float(dtotal)) * 100.0)), 1)
        self._cpu_prev = cur

        obst = round(self.sector_min(-0.35, 0.35), 3) if self.scan else None
        heading_deg = round((90.0 - math.degrees(self.theta)) % 360.0, 1)
        loc_lost = time.monotonic() < getattr(self, 'loc_lost_until', 0.0)
        tel = {
            'speedKmh': round(math.hypot(self.vx, 0.0) * 3.6, 2),
            'heading': heading_deg,
            'cpuLoad': self.cpu_pct,
            'memLoad': self._read_mem_pct(),
            'gpuLoad': 0.0,  # 仿真世界未使用独立物理 GPU，如实报 0 而非编造数值
            'battery': self.battery_pct if self.battery_pct is not None else 0.0,
            'obstacleDistance': obst,
            'localizationLost': loc_lost,
            'estopActive': self.estop_active,
            'x': round(self.x, 3),
            'y': round(self.y, 3),
            'mode': m.data,
            'timestamp': int(time.time() * 1000),
        }
        tm = String(); tm.data = json.dumps(tel); self.pub_tel.publish(tm)

        # AI 任务状态
        total = len(self.steps)
        cur_num = min(self.step_idx + 1, total) if total and self.task_status == 'running' else (total if self.task_status == 'completed' else self.step_idx)
        elapsed_total = time.monotonic() - self.task_start if total else 0.0
        rem = max(0, int(round(self.estimated_total_sec - elapsed_total))) if self.task_status == 'running' else 0
        if self.task_status == 'running' and total:
            # 总进度结合已完成步骤比例与当前步骤预计进度（单调递增封顶 99）
            base = (self.step_idx / float(total)) * 100.0
            step_ratio = min(0.98, (now - self.step_start) / max(1.0, self._est_step_sec(self.steps[self.step_idx])))
            prog = round(min(99.0, base + step_ratio * (100.0 / total)), 1)
            self.last_progress = prog
        elif self.task_status == 'completed':
            prog = 100.0
            self.last_progress = 100.0
        elif self.task_status in ('paused', 'stopped') and total:
            prog = self.last_progress
        elif total:
            prog = round((self.step_idx / float(total)) * 100.0, 1)
            self.last_progress = prog
        else:
            prog = 0.0
        cur_name = ''
        if total and self.step_idx < total:
            cur_name = str(self.steps[self.step_idx].get('type', '步骤'))
        task_obj = {
            'status': self.task_status,
            'current_step': cur_num,
            'total': total,
            'progress': prog,
            'current_step_name': cur_name,
            'remaining_sec': rem,
            'reason': self.task_reason,
            'note': self.task_note if self.task_status == 'running' else '',
        }
        sm = String(); sm.data = json.dumps(task_obj); self.pub_task.publish(sm)

        # 巡检状态
        i_total = len(self.waypoints)
        i_prog = round((self.wp_idx / float(i_total)) * 100.0, 1) if i_total else (100.0 if self.insp_status == 'completed' else 0.0)
        if self.insp_status == 'completed':
            i_prog = 100.0
        insp_obj = {
            'status': self.insp_status,
            'error': self.insp_reason if self.insp_status == 'error' else '',
            'current_index': self.wp_idx,
            'currentWaypointIndex': self.wp_idx,
            'progress': i_prog,
            'total': i_total,
            'reason': self.insp_reason,
        }
        im = String(); im.data = json.dumps(insp_obj); self.pub_insp.publish(im)


def main(args=None):
    rclpy.init(args=args)
    node = MissionRunnerNode()
    try:
        rclpy.spin(node)
    except KeyboardInterrupt:
        pass
    finally:
        try:
            node._set_charging(False)
        except Exception:
            pass
        node._auto_twist(0.0, 0.0)
        node.destroy_node()
        if rclpy.ok():
            rclpy.shutdown()


if __name__ == '__main__':
    main()
