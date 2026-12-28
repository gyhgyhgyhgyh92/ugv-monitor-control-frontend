/**
 * Time formatting helpers built on dayjs for unified dashboard timestamps.
 */

import dayjs from "dayjs";

/**
 * 格式化日期时间为指定模板；空值（undefined/null/空串）或无效日期返回 '-'。
 * @param input 日期输入（字符串、毫秒时间戳或 Date）
 * @param pattern dayjs 格式化模板，默认 'YYYY-MM-DD HH:mm:ss'
 * @returns 格式化后的字符串，失败时为 '-'
 */
export function formatDateTime(
  input: string | number | Date | undefined | null,
  pattern = "YYYY-MM-DD HH:mm:ss",
): string {
  if (input === undefined || input === null || input === "") return "-";
  const date = dayjs(input);
  return date.isValid() ? date.format(pattern) : "-";
}

/**
 * 格式化时间为时分秒（或自定义 pattern），空值/无效日期返回 '-'。
 * @param input 日期输入（字符串、毫秒时间戳或 Date）
 * @param pattern dayjs 格式化模板，默认 'HH:mm:ss'
 * @returns 格式化后的时间字符串
 */
export function formatTime(
  input: string | number | Date | undefined | null,
  pattern = "HH:mm:ss",
): string {
  return formatDateTime(input, pattern);
}

/**
 * 将秒数格式化为中文时长（如 '1分25秒'，不足 1 分钟时为 '45秒'）；负数与非有限数按 0 处理。
 * @param seconds 秒数
 * @returns 中文时长字符串
 */
export function formatDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes > 0 ? `${minutes}分${rest}秒` : `${rest}秒`;
}
