#!/usr/bin/env python3
"""任务链步骤判定纯逻辑（与 ROS 节点解耦便于单测）。"""


def is_charge_step_done(elapsed, soc_pct, min_hold=3.0, target_soc=21.0, max_hold=18.0):
    """充电步骤完成条件：至少对接保持 3s；低电量时持续真实充电到高于 20% 低电阈值（或 21% 目标值），封顶 18s 防卡死。"""
    if elapsed < min_hold:
        return False
    if soc_pct is None:
        return True
    return float(soc_pct) >= float(target_soc) or float(elapsed) >= float(max_hold)
