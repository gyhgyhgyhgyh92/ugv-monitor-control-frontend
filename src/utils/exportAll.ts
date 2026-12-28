import { toCsvText } from '@/utils/csv'
import { downloadCsv, downloadBlob } from '@/utils/download'
import { downloadExcel, type ExportColumn } from '@/utils/exportExcel'
import { formatDateTime } from '@/utils/time'

export interface ExportColumnSpec {
  header: string
  key: string
  formatter?: (row: any) => string | number | null | undefined
}

/** 按导出列定义把对象行映射为二维单元格数组。 */
export function mapRowsToAoA(rows: any[], columns: ExportColumnSpec[]): (string | number)[][] {
  return (rows || []).map((row) =>
    columns.map((c) => {
      const raw = c.formatter ? c.formatter(row) : row?.[c.key]
      if (raw === null || raw === undefined) return ''
      return typeof raw === 'number' ? raw : String(raw)
    }),
  )
}

/** 导出 CSV（含 UTF-8 BOM，防中文乱码与公式注入）。 */
export function exportRowsCsv(filename: string, columns: ExportColumnSpec[], rows: any[]): void {
  const csv = toCsvText(columns.map((c) => c.header), mapRowsToAoA(rows, columns) as (string | number | null | undefined)[][])
  downloadCsv(filename.endsWith('.csv') ? filename : `${filename}.csv`, csv)
}

/** 导出 Excel（.xlsx）。 */
export async function exportRowsExcel(filename: string, columns: ExportColumnSpec[], rows: any[], sheetName = '数据'): Promise<void> {
  const cols: ExportColumn[] = columns.map((c) => ({
    header: c.header,
    key: c.key,
    formatter: c.formatter,
  }))
  await downloadExcel(filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`, cols, rows, sheetName)
}

/**
 * 使用 JSZip 将多类 CSV 打包为一个 ZIP 下载（任务书 JSZip 数据导出要求）。
 * @param filename ZIP 文件名
 * @param bundles 文件名与对象行/列描述数组
 */
export async function exportCsvBundleZip(
  filename: string,
  bundles: { filename: string; columns: ExportColumnSpec[]; rows: any[] }[],
): Promise<void> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const dateTag = formatDateTime(Date.now(), 'YYYYMMDD_HHmmss')
  for (const b of bundles) {
    const content = '﻿' + toCsvText(b.columns.map((c) => c.header), mapRowsToAoA(b.rows, b.columns) as (string | number)[][])
    zip.file(b.filename.endsWith('.csv') ? b.filename : `${b.filename}.csv`, content)
  }
  const blob = await zip.generateAsync({ type: 'blob' })
  downloadBlob(filename.endsWith('.zip') ? filename : `数据导出_${dateTag}.zip`, blob)
}
