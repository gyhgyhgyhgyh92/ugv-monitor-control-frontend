/**
 * Source: https://github.com/pure-admin/vue-pure-admin (069131a9c82a717383aade6a7c8b3ea0686d61dd) — src/views/able/excel.vue
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2020-present, pure-admin (MIT)
 */

import { downloadBlob } from "./download";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface ExportColumn<T = any> {
  header: string;
  key?: string;
  width?: number;
  formatter?: (row: T) => string | number | null | undefined;
}

/**
 * 纯函数构建 xlsx 二进制内容：首行为加粗表头，其后按列配置逐行组装数据并设置列宽。
 * 行列组装迁移自 vue-pure-admin（MIT），工作簿引擎替换为维护中的 exceljs（MIT）。
 * @param columns 列定义（表头、取值字段或 formatter、列宽，默认宽度 20）
 * @param rows 数据行列表
 * @param sheetName 工作表名称，默认“数据导出”
 * @returns xlsx 文件的 Uint8Array 内容
 */
export async function buildXlsxBuffer<T = any>(
  columns: ExportColumn<T>[],
  rows: T[],
  sheetName = "数据导出",
): Promise<Uint8Array> {
  // 按需动态加载 exceljs：避免告警/历史页首次打开即下载约 1MB 表格引擎
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);

  worksheet.addRow(columns.map((column) => column.header));
  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true };

  for (let i = 0; i < columns.length; i += 1) {
    worksheet.getColumn(i + 1).width = columns[i].width ?? 20;
  }

  for (const row of rows) {
    const values = columns.map((column) => {
      const value = column.formatter
        ? column.formatter(row)
        : column.key
          ? (row as unknown as Record<string, unknown>)[column.key]
          : undefined;
      return value ?? "";
    });
    worksheet.addRow(values);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as unknown as ArrayBuffer);
}

/**
 * 生成 xlsx 并通过浏览器下载（MIME 为 xlsx 标准类型）。
 * 行列组装迁移自 vue-pure-admin（MIT），工作簿引擎替换为维护中的 exceljs（MIT）。
 * @param filename 下载文件名
 * @param columns 列定义
 * @param rows 数据行列表
 * @param sheetName 工作表名称，默认“数据导出”
 * @returns 导出完成后 resolve 的 Promise
 */
export async function downloadExcel<T = any>(
  filename: string,
  columns: ExportColumn<T>[],
  rows: T[],
  sheetName = "数据导出",
): Promise<void> {
  const bytes = await buildXlsxBuffer(columns, rows, sheetName);
  downloadBlob(filename, new Blob([bytes as BlobPart], { type: XLSX_MIME }));
}
