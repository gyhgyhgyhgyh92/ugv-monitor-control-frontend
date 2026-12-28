/**
 * Source: https://github.com/JayaSaiKishanChapparam/altara (36ce675ccf12f839a0cb7f97eee0f7628741e247) — packages/av/src/components/LiDARPointCloud.tsx
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 Jaya Sai Kishan Chapparam (MIT)
 */

// clamp inlined from altara packages/av/src/utils/tokens.ts (MIT).
export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface PointCloudFrame {
  /** Interleaved x/y/z/intensity floats — length must be a multiple of 4. */
  data: Float32Array;
}

export type PointColorMode = 'intensity' | 'height' | 'return' | 'flat';

/**
 * 按颜色模式计算单个点的 RGB（范围 0..1）：支持 flat、height（turbo 色带）、return（水平距离代理）与 intensity。
 * @param mode 着色模式
 * @param x 点 x 坐标（米）
 * @param y 点 y 坐标（米）
 * @param z 点高度（米）
 * @param intensity 反射强度（0..1）
 * @param heightRange 高度映射区间 [min, max]
 * @returns [r, g, b] 颜色分量
 */
export function colorFor(
  mode: PointColorMode,
  x: number, y: number, z: number,
  intensity: number,
  heightRange: [number, number] = [-2, 5],
): [number, number, number] {
  if (mode === 'flat') return [0.85, 0.84, 0.78];
  if (mode === 'height') {
    const t = clamp((z - heightRange[0]) / (heightRange[1] - heightRange[0]), 0, 1);
    return turbo(t);
  }
  if (mode === 'return') {
    // 'return' would map to which laser return (1st/2nd) in real data —
    // we proxy with x-distance for a credible synthetic look.
    const t = clamp((Math.hypot(x, y) % 10) / 10, 0, 1);
    return [0.4 + 0.6 * t, 0.4, 1 - 0.5 * t];
  }
  // intensity
  const t = clamp(intensity, 0, 1);
  return [t, t * 0.7 + 0.3, 0.4 + (1 - t) * 0.4];
}

/**
 * Compact "turbo"-style colormap approximation. Maps t∈[0,1] to RGB.
 * @param t 归一化标量（自动截断到 [0,1]）
 * @returns [r, g, b] 颜色分量
 */
export function turbo(t: number): [number, number, number] {
  const x = clamp(t, 0, 1);
  const r = clamp(34.61 + x * (1172.33 - x * (10793.56 - x * (33300.12 - x * (38394.49 - x * 14825.05)))), 0, 255) / 255;
  const g = clamp(23.31 + x * (557.33 + x * (1225.33 - x * (3574.96 - x * (1073.77 + x * 707.56)))), 0, 255) / 255;
  const b = clamp(27.2 + x * (3211.1 - x * (15327.97 - x * (27814 - x * (22569.18 - x * 6838.66)))), 0, 255) / 255;
  return [r, g, b];
}

/**
 * Synthesize a static-ish "urban" scene: ground plane + buildings + a vehicle ahead.
 * 返回交错排列的 x/y/z/intensity 四分量 Float32Array（字段沿用上游 { data } 结构）。
 * @param t 动画时间（秒），驱动前方车辆距离正弦变化
 * @param max 目标点数上限（内部最多取 18000）
 * @returns 点云帧 { data: Float32Array }，长度 data.length / 4 为点数
 */
export function generateUrbanScene(t: number, max: number): PointCloudFrame {
  const target = Math.max(0, Math.min(Math.floor(max), 18000));
  const out = new Float32Array(target * 4);
  let i = 0;

  // Ground ring (annulus around vehicle)
  for (let k = 0; k < target * 0.45 && i < target; k++, i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 2 + Math.random() * 25;
    out[i * 4] = Math.cos(a) * r;
    out[i * 4 + 1] = Math.sin(a) * r;
    out[i * 4 + 2] = -0.05 + Math.random() * 0.1;
    out[i * 4 + 3] = 0.4 + Math.random() * 0.3;
  }
  // Building walls along y = ±8 (forward axis)
  for (let k = 0; k < target * 0.3 && i < target; k++, i++) {
    const wallY = (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 2);
    out[i * 4] = -12 + Math.random() * 24;
    out[i * 4 + 1] = wallY;
    out[i * 4 + 2] = Math.random() * 6;
    out[i * 4 + 3] = 0.7 + Math.random() * 0.3;
  }
  // Vehicle ahead: animate its forward distance
  const vehY = 6 + Math.sin(t * 0.4) * 2;
  for (let k = 0; k < target * 0.1 && i < target; k++, i++) {
    out[i * 4] = -1 + Math.random() * 2;
    out[i * 4 + 1] = vehY + Math.random() * 4;
    out[i * 4 + 2] = Math.random() * 1.6;
    out[i * 4 + 3] = 0.85;
  }
  // Sparse noise / pedestrians
  while (i < target) {
    out[i * 4] = -25 + Math.random() * 50;
    out[i * 4 + 1] = -25 + Math.random() * 50;
    out[i * 4 + 2] = Math.random() * 3;
    out[i * 4 + 3] = Math.random();
    i++;
  }
  return { data: out };
}

/**
 * 等距抽样点集：maxPoints 不小于原长度时原样返回，否则按步长 stride 抽取且结果不超过 maxPoints 个。
 * @param points 原始点数组
 * @param maxPoints 目标最大点数
 * @returns 抽样后的点数组（或原数组引用）
 */
export function samplePoints<T>(points: T[], maxPoints: number): T[] {
  if (maxPoints >= points.length) return points;
  const limit = Math.max(0, Math.floor(maxPoints));
  const stride = Math.ceil(points.length / Math.max(1, Math.floor(maxPoints)));
  const sampled: T[] = [];
  for (let i = 0; i < points.length && sampled.length < limit; i += stride) {
    sampled.push(points[i]);
  }
  return sampled;
}

export interface RingLidarPoint {
  x: number;
  y: number;
  intensity: number;
}

/**
 * 生成模拟 2D 激光雷达点集：环绕原点的 360° 扫描环 + 前向 3 处障碍物反射点簇，总数不超过 maxPoints。
 * @param maxPoints 最大点数
 * @param obstacleOffsetMeters 前向主障碍物距离（米），默认 2.5
 * @returns { points: { x, y, intensity }[] }
 */
export function generateRingLidarPoints(
  maxPoints: number,
  obstacleOffsetMeters = 2.5,
): { points: RingLidarPoint[] } {
  const limit = Math.max(0, Math.floor(maxPoints));
  const obstacleBudget = Math.min(limit, 60);
  const perCluster = Math.floor(obstacleBudget / 3);
  const points: RingLidarPoint[] = [];
  const clusterAngles = [0, 0.28, -0.24];

  for (let c = 0; c < clusterAngles.length; c += 1) {
    const centerAngle = clusterAngles[c];
    for (let k = 0; k < perCluster; k += 1) {
      const spread = (k / Math.max(1, perCluster) - 0.5) * 0.22;
      const angle = centerAngle + spread;
      const distance = obstacleOffsetMeters * (c === 1 ? 1.6 : 1) + (Math.random() - 0.5) * 0.25;
      points.push({
        x: Math.cos(angle) * distance,
        y: Math.sin(angle) * distance,
        intensity: 0.75 + Math.random() * 0.25,
      });
    }
  }

  const ringBudget = limit - points.length;
  for (let k = 0; k < ringBudget; k += 1) {
    const angle = (k / Math.max(1, ringBudget)) * Math.PI * 2;
    const radius = 6 + (Math.random() - 0.5) * 0.3;
    points.push({
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      intensity: 0.3 + Math.random() * 0.4,
    });
  }

  return { points: points.slice(0, limit) };
}
