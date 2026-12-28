import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'nodes'))

from follow_logic import pick_target, compute_follow_twist, estimate_distance_m  # noqa: E402


def box(x0, y0, x1, y1):
    return {'x_min': x0, 'y_min': y0, 'x_max': x1, 'y_max': y1}


class FollowLogicTest(unittest.TestCase):
    def test_lock_sticks_to_locked_box_not_larger_distractor(self):
        lock_box = (100, 100, 160, 180)
        dets = [
            box(105, 105, 168, 185),      # 锁定目标轻微移动
            box(300, 50, 520, 330),       # 画面中央巨大干扰目标
        ]
        t = pick_target(dets, lock_box=lock_box)
        self.assertIsNotNone(t)
        self.assertAlmostEqual(t['cx'], 136.5, places=1)

    def test_lock_lost_does_not_jump_to_other_target(self):
        lock_box = (10, 10, 50, 60)
        dets = [box(350, 80, 560, 340)]
        self.assertIsNone(pick_target(dets, lock_box=lock_box))

    def test_roi_only_selects_inside_box(self):
        roi = (300, 50, 500, 350)
        inside_small = box(350, 100, 390, 160)
        outside_big = box(10, 10, 240, 320)
        t = pick_target([outside_big, inside_small], roi_box=roi)
        self.assertIsNotNone(t)
        self.assertAlmostEqual(t['cx'], 370.0)
        self.assertIsNone(pick_target([outside_big], roi_box=roi))

    def test_free_mode_picks_largest(self):
        t = pick_target([box(10, 10, 50, 50), box(100, 100, 220, 220)])
        self.assertAlmostEqual(t['w'], 120.0)
        self.assertIsNone(pick_target([]))

    def test_lost_target_stops_instead_of_spinning(self):
        self.assertEqual(compute_follow_twist('trace', None), (0.0, 0.0))
        self.assertEqual(compute_follow_twist('orbit', None), (0.0, 0.0))

    def test_trace_approaches_when_far_and_stops_or_backs_when_near(self):
        far_target = pick_target([box(300, 100, 380, 200)])  # w=80 -> d_est≈3.5m > 1.2m
        lin_far, _ = compute_follow_twist('trace', far_target)
        self.assertGreater(lin_far, 0.2)

        near_target = pick_target([box(180, 20, 460, 340)])  # w=280 -> d_est≈1.0m < 1.2m
        lin_near, _ = compute_follow_twist('trace', near_target)
        self.assertLessEqual(lin_near, 0.05)

    def test_modes_have_distinct_behavior_and_limits(self):
        t_center = pick_target([box(280, 110, 360, 210)])  # cx=320 画面正中
        tr = compute_follow_twist('trace', t_center)
        pa = compute_follow_twist('parallel', t_center)
        self.assertAlmostEqual(tr[1], 0.0, places=6)
        self.assertLess(pa[1], 0.0)
        self.assertLess(pa[0], tr[0])
        for mode in ('trace', 'parallel', 'orbit'):
            lin, ang = compute_follow_twist(mode, t_center)
            self.assertTrue(-0.5 <= lin <= 0.5)
            self.assertTrue(-1.0 <= ang <= 1.0)

    def test_all_modes_horizontal_feedback_is_negative(self):
        # 不变量：目标像素向左偏移 40px 时，控制器角速度增量必须向正向（左转）修正，防止正反馈越跟越偏
        centers = {'trace': 320.0, 'parallel': 190.0, 'orbit': 448.0}  # 取各模式目标参考位附近的非饱和线性区
        for mode, cx0 in centers.items():
            t0 = pick_target([box(cx0 - 40, 110, cx0 + 40, 210)])
            t1 = pick_target([box(cx0 - 80, 110, cx0, 210)])
            a0 = compute_follow_twist(mode, t0)[1]
            a1 = compute_follow_twist(mode, t1)[1]
            self.assertGreater(a1, a0, f'{mode} horizontal loop is not negative feedback')

    def test_front_obstacle_blocks_forward_motion(self):
        far_target = pick_target([box(300, 100, 380, 200)])
        for mode in ('trace', 'parallel', 'orbit'):
            lin, _ = compute_follow_twist(mode, far_target, front_obstacle_m=0.35)
            self.assertLessEqual(lin, 0.0)

    def test_distance_estimate_monotonic(self):
        small_w = {'w': 80}
        big_w = {'w': 240}
        self.assertGreater(estimate_distance_m(small_w), estimate_distance_m(big_w))


if __name__ == '__main__':
    unittest.main()
