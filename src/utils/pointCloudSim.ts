/**
 * Source: https://github.com/JayaSaiKishanChapparam/altara (36ce675ccf12f839a0cb7f97eee0f7628741e247) — packages/av/src/components/LiDARPointCloud.tsx
 * License: MIT
 * Notice: 仅保留无随机造数逻辑的纯抽样函数；原随机合成场景函数已全部移除以满足零 Mock 约束。
 */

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
