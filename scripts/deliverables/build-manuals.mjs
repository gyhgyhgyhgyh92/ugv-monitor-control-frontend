// 由 docs/API.md 与 docs/USER_MANUAL.md 同源导出正式交付的 docx 与 pdf
import fs from 'node:fs'
import path from 'node:path'
import { markdownToDoc, writeDocx, writePdf, closeSharedBrowser, ROOT_DIR } from './docBuilder.mjs'

async function buildOne(mdFile, coverTitle, coverSub, docxName, headerTitle) {
  const md = fs.readFileSync(path.join(ROOT_DIR, 'docs', mdFile), 'utf8')
  const bodyDoc = markdownToDoc(md, { stripFirstH1: true })
  const doc = bodyDoc.constructor ? new bodyDoc.constructor() : null
  void doc
  // 新建封面文档并把正文节点按引用组合：利用 DocBuilder 再生成封面后放入同一实例
  const { DocBuilder } = await import('./docBuilder.mjs')
  const full = new DocBuilder()
  full.cover({
    title: coverTitle,
    subtitle: coverSub,
    metaRows: [
      ['课程学时', '32 学时'],
      ['姓    名', '____________________'],
      ['学    号', '____________________'],
      ['指导教师', '____________________'],
      ['适用环境', 'Linux VM 零 Mock 正式运行环境'],
    ],
  })
  full.toc()
  // 合并正文 blocks（重编号 numbering reference 防冲突）
  full.nodes.push(...bodyDoc.nodes)
  full.html.push(...bodyDoc.html)
  // bodyDoc 内的 numbering 引用合并到 full
  full.numberingConfigs.push(...bodyDoc.numberingConfigs)
  const outDir = path.join(ROOT_DIR, 'deliverables')
  const docxPath = path.join(outDir, docxName)
  const pdfPath = path.join(outDir, docxName.replace(/\.docx$/, '.pdf'))
  await writeDocx(full, docxPath, { title: headerTitle })
  await writePdf(full, pdfPath, { title: headerTitle, headerTitle })
  console.log('已生成:', docxPath, pdfPath)
  return [docxPath, pdfPath]
}

async function main() {
  const files = []
  files.push(await buildOne('API.md', '无人车实时监控与任务控制系统', '接口设计文档（REST / WebSocket / rosbridge v2）', '接口文档.docx', '无人车监控系统 — 接口文档'))
  files.push(await buildOne('USER_MANUAL.md', '无人车实时监控与任务控制系统', '用户操作手册与部署运维指南', '操作手册.docx', '无人车监控系统 — 操作手册'))
  await closeSharedBrowser()
  fs.writeFileSync(path.join(ROOT_DIR, 'test-results', 'manual-docs-files.json'), JSON.stringify(files.flat(), null, 2), 'utf8')
}

main().catch((e) => { console.error(e); process.exit(1) })
