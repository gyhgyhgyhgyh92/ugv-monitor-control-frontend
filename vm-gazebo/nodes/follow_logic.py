"""纯 Python 视觉跟随目标选择与差速运动控制律（不依赖 rclpy，便于标准库 unittest 确定性验证）。

思路参考（自行实现，未整文件复制上游源码）：
- Sara-Esm/ros2-visual-servoing-smc (MIT)：归一化横向误差比例转向与限幅、丢目标感知看门狗停车（优于盲目自转）。
- IDMX-017/ros2_coppeliasim_diffdrive (MIT)：按目标在画面中的尺寸比例做纵向距离闭环。

坐标与符号约定（已几何推导验证）：
- 像素 cx 越大表示目标越靠画面右侧；ROS angular.z > 0 为逆时针左转（镜头左转后固定目标像素 cx 增大）。
- 因此跟中闭环为 ang = k * (cx_des - cx)（目标偏右则向右转把镜头对准目标）。
"""
import math

HFOV_RAD = 1.15          # 与 SDF front_camera horizontal_fov 一致
K_DIST_PX_M = 280.0      # 实测标定：蓝块在 3.2m 距离时宽约 87px，87*3.2≈278，取 280 px·m
R_REF_M = 1.2            # 尾随期望跟距（米）
ORBIT_RADIUS_M = 1.2     # 环绕期望半径（米）


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def _valid_boxes(detections):
    out = []
    for d in detections or []:
        try:
            x0, y0 = float(d['x_min']), float(d['y_min'])
            x1, y1 = float(d['x_max']), float(d['y_max'])
        except (KeyError, TypeError, ValueError):
            continue
        if (x1 - x0) >= 4 and (y1 - y0) >= 4:
            out.append({
                'box': (x0, y0, x1, y1),
                'cx': (x0 + x1) / 2.0,
                'cy': (y0 + y1) / 2.0,
                'w': x1 - x0,
                'area': (x1 - x0) * (y1 - y0),
            })
    return out


def pick_target(detections, roi_box=None, lock_box=None):
    """选择本轮跟随目标，返回 {box, cx, cy, w, area} 或 None（None 表示无有效目标应停车）。

    - 锁定优先：只匹配与锁定框中心距离不超过 180px 的最近框，超出视为锁定目标丢失返回 None（绝不跳去追别的框）。
    - ROI 其次：只选中心落在 ROI 内的最大框；ROI 内无目标返回 None（绝不追 ROI 外的物体）。
    - 未指定 ROI/锁定：选画面最大目标。
    """
    boxes = _valid_boxes(detections)
    if not boxes:
        return None
    if lock_box is not None:
        lx = (lock_box[0] + lock_box[2]) / 2.0
        ly = (lock_box[1] + lock_box[3]) / 2.0
        best = min(boxes, key=lambda t: math.hypot(t['cx'] - lx, t['cy'] - ly))
        if math.hypot(best['cx'] - lx, best['cy'] - ly) <= 180.0:
            return best
        return None
    if roi_box is not None:
        inside = [t for t in boxes if roi_box[0] <= t['cx'] <= roi_box[2] and roi_box[1] <= t['cy'] <= roi_box[3]]
        if not inside:
            return None
        return max(inside, key=lambda t: t['area'])
    return max(boxes, key=lambda t: t['area'])


def estimate_distance_m(target):
    """按针孔相机宽度反比关系从像素框宽估算距离（米）。"""
    return clamp(K_DIST_PX_M / max(float(target['w']), 10.0), 0.25, 20.0)


def compute_follow_twist(mode, target, img_w=640, img_h=360, front_obstacle_m=99.0):
    """按跟随模式计算差速控制量 (linear_mps, angular_radps)。target=None 时停车等待。"""
    if target is None:
        return (0.0, 0.0)
    cx = target['cx']
    d_est = estimate_distance_m(target)

    if mode == 'orbit':
        # 顺时针绕目标：蓝块期望保持在画面右侧 70% 处（前视相机视场内持续可见），叠加绕圆角速度前馈
        cx_des = 0.70 * img_w
        v = clamp(0.28 + 0.15 * (d_est - ORBIT_RADIUS_M), 0.16, 0.36)
        ang = -clamp(v / ORBIT_RADIUS_M, 0.12, 0.40) + 1.5 * (cx_des - cx) / (img_w / 2.0)
        lin = v
        ang = clamp(ang, -1.0, 0.65)
    elif mode == 'parallel':
        # 平行伴行：目标保持在画面左侧 28% 侧方视野，小车低速弧线伴行（与尾随居中停距表现明显不同）
        cx_des = 0.28 * img_w
        ang = clamp(1.5 * (cx_des - cx) / (img_w / 2.0) - 0.15, -0.6, 0.6)
        lin = clamp(0.22 + 0.15 * (d_est - 1.5), 0.10, 0.30)
    else:
        # trace 尾随：目标居中，距离收敛至 R_REF_M 后停住
        err = (cx - img_w / 2.0) / (img_w / 2.0)
        ang = clamp(-2.0 * err, -1.0, 1.0)
        lin = clamp(0.6 * (d_est - R_REF_M), -0.28, 0.5)
        if abs(lin) < 0.04:
            lin = 0.0

    # 统一前向防撞：正前方真实激光距离 <0.55m 时禁止继续前进（倒车拉距仍允许）
    if lin > 0 and front_obstacle_m < 0.55:
        lin = 0.0
    return (round(clamp(lin, -0.5, 0.5), 4), round(clamp(ang, -1.0, 1.0), 4))
