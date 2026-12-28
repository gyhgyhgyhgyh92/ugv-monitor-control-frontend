/**
 * Unit tests for src/utils/sensorGuard.ts (project original, Vitest node environment).
 */

import { describe, it, expect } from 'vitest';
import {
  SensorValueGuard,
  isSensorAnomaly,
} from '../../src/utils/sensorGuard';

describe('SensorValueGuard', () => {
  it('正常数值返回 valid=true 并更新 lastValid', () => {
    const guard = new SensorValueGuard({ min: 0, max: 100 });
    expect(guard.check(12.5)).toEqual({
      value: 12.5,
      valid: true,
      reason: 'ok',
      usedFallback: false,
    });
    expect(guard.getLastValid()).toBe(12.5);
    expect(guard.check(20).value).toBe(20);
    expect(guard.getLastValid()).toBe(20);
  });

  it('NaN、Infinity、-Infinity、null、abc 字符串等异常均用上一帧有效值兜底且不修改 lastValid', () => {
    const guard = new SensorValueGuard({}, 42);
    const badInputs: unknown[] = [
      NaN,
      Infinity,
      -Infinity,
      null,
      undefined,
      'NaN',
      'abc',
      '',
      true,
      false,
    ];
    for (const bad of badInputs) {
      const result = guard.check(bad);
      expect(result).toEqual({
        value: 42,
        valid: false,
        reason: 'not-finite',
        usedFallback: true,
      });
      expect(guard.getLastValid()).toBe(42);
    }
  });

  it('首帧即异常且无 lastValid 时返回 value=0、usedFallback=false', () => {
    const guard = new SensorValueGuard();
    expect(guard.check(NaN)).toEqual({
      value: 0,
      valid: false,
      reason: 'not-finite',
      usedFallback: false,
    });
    expect(guard.getLastValid()).toBeUndefined();

    const outFirst = new SensorValueGuard({ min: 10, max: 20 });
    expect(outFirst.check(5)).toEqual({
      value: 0,
      valid: false,
      reason: 'out-of-range',
      usedFallback: false,
    });
  });

  it('构造时非法 initialValue 不写入 lastValid', () => {
    const guard = new SensorValueGuard({ min: 0, max: 10 }, 99);
    expect(guard.getLastValid()).toBeUndefined();
  });

  it('超出 min/max 量程判 out-of-range 并用 lastValid 兜底', () => {
    const guard = new SensorValueGuard({ min: 10, max: 50 }, 25);
    expect(guard.check(5)).toEqual({
      value: 25,
      valid: false,
      reason: 'out-of-range',
      usedFallback: true,
    });
    expect(guard.check(60)).toEqual({
      value: 25,
      valid: false,
      reason: 'out-of-range',
      usedFallback: true,
    });
    expect(guard.getLastValid()).toBe(25);
  });

  it('单帧跳变超 maxDelta 判 spike 并兜底，后续小幅正常值恢复有效更新', () => {
    const guard = new SensorValueGuard({ maxDelta: 5 }, 100);
    expect(guard.check(110)).toEqual({
      value: 100,
      valid: false,
      reason: 'spike',
      usedFallback: true,
    });
    expect(guard.getLastValid()).toBe(100);
    expect(guard.check(103)).toEqual({
      value: 103,
      valid: true,
      reason: 'ok',
      usedFallback: false,
    });
    expect(guard.getLastValid()).toBe(103);
  });

  it('reset() 清空基准后重新以第一帧有效数据建立 lastValid', () => {
    const guard = new SensorValueGuard({ maxDelta: 1 }, 10);
    guard.reset();
    expect(guard.getLastValid()).toBeUndefined();
    expect(guard.check(NaN).usedFallback).toBe(false);
    expect(guard.check(999).valid).toBe(true);
    expect(guard.getLastValid()).toBe(999);
  });
});

describe('isSensorAnomaly', () => {
  it('对非有限值、布尔、null、空串返回 true', () => {
    expect(isSensorAnomaly(NaN)).toBe(true);
    expect(isSensorAnomaly(Infinity)).toBe(true);
    expect(isSensorAnomaly('-Infinity')).toBe(true);
    expect(isSensorAnomaly(null)).toBe(true);
    expect(isSensorAnomaly('NaN')).toBe(true);
    expect(isSensorAnomaly('abc')).toBe(true);
    expect(isSensorAnomaly(true)).toBe(true);
    expect(isSensorAnomaly('')).toBe(true);
  });

  it('有限正常值与跳变阈值判断返回正确布尔值', () => {
    expect(isSensorAnomaly(10)).toBe(false);
    expect(isSensorAnomaly('12.5', 10, 5)).toBe(false);
    expect(isSensorAnomaly(20, 10, 5)).toBe(true);
    expect(isSensorAnomaly(20, undefined, 5)).toBe(false);
  });
});
