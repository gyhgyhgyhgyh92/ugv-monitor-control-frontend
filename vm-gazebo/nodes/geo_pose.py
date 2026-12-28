#!/usr/bin/env python3
"""场地世界坐标融合纯函数（标准库实现，与 server/geoPose.js 同源）。"""
import math

ORIGIN_LAT = 31.2304
ORIGIN_LNG = 121.4737
M_PER_DEG_LAT = 111320.0
GPS_LEVER_ARM_X = -0.05  # ugv_world.sdf gps_joint x=-0.05m


def _field(q, key, default=0.0):
    if isinstance(q, dict):
        return float(q.get(key, default))
    return float(getattr(q, key, default))


def yaw_from_quat(q):
    x, y, z, w = _field(q, 'x'), _field(q, 'y'), _field(q, 'z'), _field(q, 'w', 1.0)
    return math.atan2(2.0 * (w * z + x * y), 1.0 - 2.0 * (y * y + z * z))


def norm_angle(a):
    while a > math.pi:
        a -= 2.0 * math.pi
    while a < -math.pi:
        a += 2.0 * math.pi
    return a


def gps_to_world_base(lat, lng, yaw):
    cos_lat = math.cos(math.radians(ORIGIN_LAT))
    gx = (float(lng) - ORIGIN_LNG) * M_PER_DEG_LAT * cos_lat
    gy = (float(lat) - ORIGIN_LAT) * M_PER_DEG_LAT
    return gx - GPS_LEVER_ARM_X * math.cos(yaw), gy - GPS_LEVER_ARM_X * math.sin(yaw)


def gnss_fresh(now_mono, gps_at, imu_at, gps_stale=1.5, imu_stale=3.0):
    if gps_at is None or imu_at is None:
        return False
    dg = now_mono - gps_at
    di = now_mono - imu_at
    return 0.0 <= dg <= gps_stale and 0.0 <= di <= imu_stale
