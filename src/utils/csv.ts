/**
 * Source: https://github.com/yezhoufan2005/NavFleet (755c2ec4719a16aedf5417812fb388c76ac7326a) — packages/shared/src/csv.ts
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 yezhoufan (MIT)
 */

/**
 * 转义单个 CSV 单元格：含双引号、逗号或换行时包裹双引号并转义内部双引号；
 * 字符串若以 =、+、-、@、Tab 或回车开头则前缀 `'` 防止表格公式注入（数字原样输出）。
 * @param value 原始字符串或数字
 * @returns 安全的 CSV 单元格文本
 */
export const csvField = (value: string | number): string => {
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * 将表头与二维数据行拼接为完整 CSV 文本（表头同样经过 csvField 转义，空值写为空串）。
 * @param headers 首行表头
 * @param rows 数据行
 * @returns 以 CRLF 连接的 UTF-8 字符串（不含 BOM）
 */
export function toCsvText(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const lines = [headers.map((header) => csvField(header)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => csvField(cell ?? "")).join(","));
  }
  return lines.join("\r\n");
}
