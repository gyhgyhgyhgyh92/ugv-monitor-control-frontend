#!/usr/bin/env python3
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nodes'))

from geo_pose import gps_to_world_base, gnss_fresh, yaw_from_quat  # noqa: E402


class GeoPoseTest(unittest.TestCase):
    def test_measured_gnss_imu_matches_world_truth(self):
        yaw = yaw_from_quat({'x': 5.571e-8, 'y': 2.873e-7, 'z': -0.18878113147492356, 'w': 0.9820191873883941})
        self.assertAlmostEqual(yaw, -0.379842, places=4)
        x, y = gps_to_world_base(31.230393409030356, 121.47369794925643, yaw)
        self.assertLess(math.hypot(x - (-0.148946), y - (-0.749304)), 0.005)

    def test_origin_and_staleness(self):
        x, y = gps_to_world_base(31.2304, 121.4737, 0.0)
        self.assertAlmostEqual(x, 0.05, places=9)
        self.assertAlmostEqual(y, 0.0, places=9)
        self.assertTrue(gnss_fresh(10.0, 9.0, 9.5))
        self.assertFalse(gnss_fresh(12.0, 10.0, 11.9))  # GPS 超过 1.5s 视为过期


if __name__ == '__main__':
    unittest.main()
