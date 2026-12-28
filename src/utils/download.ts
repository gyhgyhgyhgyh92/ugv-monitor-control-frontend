/**
 * Source: https://github.com/yezhoufan2005/NavFleet (755c2ec4719a16aedf5417812fb388c76ac7326a) — frontend/src/views/ReportsView.vue
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 yezhoufan (MIT)
 */

/**
 * 触发浏览器下载指定的 Blob，并在点击后释放临时 ObjectURL。
 * @param filename 下载文件名（含扩展名）
 * @param blob 待下载的 Blob 数据
 * @returns 无返回值
 */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 下载 CSV 文本：自动添加 UTF-8 BOM（\uFEFF），避免 Excel 打开中文出现乱码。
 * @param filename 下载文件名（调用方传入，如 report.csv）
 * @param csvContent CSV 字符串内容
 * @returns 无返回值
 */
export function downloadCsv(filename: string, csvContent: string): void {
  const blob = new Blob(["\uFEFF", csvContent], { type: "text/csv;charset=utf-8" });
  downloadBlob(filename, blob);
}
