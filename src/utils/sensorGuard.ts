/**
 * Sensor value guard: marks NaN/out-of-range/spike samples and falls back to the last valid value.
 */

export interface SensorGuardOptions {
  /** 量程下限（含边界） */
  min?: number;
  /** 量程上限（含边界） */
  max?: number;
  /** 与上一帧有效值的最大允许跳变幅度 */
  maxDelta?: number;
}

export interface GuardResult {
  value: number;
  valid: boolean;
  reason: "ok" | "not-finite" | "out-of-range" | "spike";
  usedFallback: boolean;
}

const isNullishOrNonNumericType = (input: unknown): boolean =>
  input === null ||
  input === undefined ||
  input === "" ||
  typeof input === "boolean";

/**
 * 无状态传感器异常判断：检查非有限数值（NaN/Infinity/空值/布尔/'NaN' 字符串）以及与上一帧有效值的跳变。
 * @param input 当前输入值
 * @param prevValid 上一帧有效值（可选）
 * @param maxDelta 最大允许跳变幅度（可选）
 * @returns 是否异常
 */
export function isSensorAnomaly(
  input: unknown,
  prevValid?: number,
  maxDelta?: number,
): boolean {
  if (isNullishOrNonNumericType(input)) return true;
  const num = Number(input);
  if (!Number.isFinite(num)) return true;
  return (
    prevValid !== undefined &&
    maxDelta !== undefined &&
    Math.abs(num - prevValid) > maxDelta
  );
}

/**
 * 带状态的传感器守卫：异常帧用上一帧有效值兜底且不更新基准，全部有效帧更新 lastValid。
 */
export class SensorValueGuard {
  private lastValid: number | undefined;

  constructor(
    private options: SensorGuardOptions = {},
    private initialValue?: number,
  ) {
    this.lastValid = undefined;
    if (
      initialValue !== undefined &&
      Number.isFinite(initialValue) &&
      this.inRange(initialValue)
    ) {
      this.lastValid = initialValue;
    }
  }

  /**
   * 校验一帧输入：依次检查有限数值、量程、跳变幅度；异常时兜底返回且不污染 lastValid。
   * @param input 原始输入（数字或可转数字的值）
   * @returns 守卫结果（输出值、是否有效、原因、是否使用兜底值）
   */
  check(input: unknown): GuardResult {
    if (isNullishOrNonNumericType(input)) {
      return this.fallback("not-finite");
    }
    const num = Number(input);
    if (!Number.isFinite(num)) {
      return this.fallback("not-finite");
    }
    if (!this.inRange(num)) {
      return this.fallback("out-of-range");
    }
    if (
      this.lastValid !== undefined &&
      this.options.maxDelta !== undefined &&
      Math.abs(num - this.lastValid) > this.options.maxDelta
    ) {
      return this.fallback("spike");
    }
    this.lastValid = num;
    return { value: num, valid: true, reason: "ok", usedFallback: false };
  }

  /** 清空已保存的上一帧有效值，重新建立基准。 */
  reset(): void {
    this.lastValid = undefined;
  }

  /** 获取当前保存的上一帧有效值（无则 undefined）。 */
  getLastValid(): number | undefined {
    return this.lastValid;
  }

  private inRange(num: number): boolean {
    if (this.options.min !== undefined && num < this.options.min) return false;
    if (this.options.max !== undefined && num > this.options.max) return false;
    return true;
  }

  private fallback(reason: GuardResult["reason"]): GuardResult {
    if (this.lastValid !== undefined) {
      return {
        value: this.lastValid,
        valid: false,
        reason,
        usedFallback: true,
      };
    }
    return { value: 0, valid: false, reason, usedFallback: false };
  }
}
