#!/usr/bin/env python3
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nodes'))

from task_chain_logic import is_charge_step_done  # noqa: E402


class TaskChainLogicTest(unittest.TestCase):
    def test_normal_battery_min_hold_three_seconds(self):
        self.assertFalse(is_charge_step_done(2.9, 80.0))
        self.assertTrue(is_charge_step_done(3.0, 80.0))

    def test_low_battery_keeps_charging_until_above_threshold_or_cap(self):
        self.assertFalse(is_charge_step_done(5.0, 19.5))   # 仍低于 21% 目标继续充
        self.assertTrue(is_charge_step_done(6.0, 21.2))    # 超过低电阈值后完成
        self.assertTrue(is_charge_step_done(18.0, 15.0))   # 封顶 18s 兜底完成不卡死
        self.assertTrue(is_charge_step_done(3.0, None))    # 电量未知时按最小保持 3s 完成


if __name__ == '__main__':
    unittest.main()
