// 共享文档构建器：同一文档内容 AST 同时产出规范 .docx（docx-js）与排版一致的 .pdf（Chromium 打印）
// 路径：D:\课设\前端\scripts\deliverables\docBuilder.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT_DIR = path.resolve(__dirname, '..', '..')
const requireFromTools = createRequire(path.join(ROOT_DIR, 'test-results', 'tools', 'docgen', 'package.json'))
const docx = requireFromTools('docx')
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun, Header, Footer,
  AlignmentType, LevelFormat, BorderStyle, WidthType, ShadingType, HeadingLevel,
  TableOfContents, PageNumber, PageBreak,
} = docx

export const CONTENT_DXA = 9638 // A4 11906 - 左右 20mm(1134*2)
const BODY_FONT = 'SimSun'
const HEAD_FONT = 'Microsoft YaHei'

const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cleanHeading = (s) => String(s ?? '').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1')

function inlineRuns(text, opts = {}) {
  const clean = String(text ?? '').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1（$2）').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  const parts = clean.split(/(\*\*[^*]+\*\*)/g).filter(Boolean)
  return parts.map((seg) => {
    const isB = seg.startsWith('**') && seg.endsWith('**')
    const t = isB ? seg.slice(2, -2) : seg
    return new TextRun({ text: t, bold: opts.bold || isB, font: opts.font || BODY_FONT, size: opts.size || 24, color: opts.color || '1F2937', italics: !!opts.italics })
  })
}

function inlineHtml(text) {
  let s = escHtml(String(text ?? '').replace(/`([^`]+)`/g, '$1'))
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1（$2）').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  return s
}

function pngSize(buf) {
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
  return { w: 1600, h: 1000 }
}

export class DocBuilder {
  constructor() {
    this.nodes = []
    this.html = []
    this.numberingConfigs = []
    this.seq = 0
  }

  rawNode(n) { this.nodes.push(n) }

  pageBreak() {
    this.nodes.push(new Paragraph({ children: [new PageBreak()] }))
    this.html.push('<div style="page-break-before:always;break-before:page"></div>')
  }

  h1(text, { pageBreakBefore = false } = {}) {
    if (pageBreakBefore) this.pageBreak()
    const clean = cleanHeading(text)
    this.nodes.push(new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240, after: 160, line: 320 },
      children: [new TextRun({ text: clean, bold: true, font: HEAD_FONT, size: 32, color: '0F172A' })],
    }))
    this.html.push(`<h1 style="font-family:'Microsoft YaHei',sans-serif;font-size:18pt;color:#0F172A;margin:20px 0 12px;padding-bottom:6px;border-bottom:2px solid #0D9488;page-break-after:avoid">${escHtml(clean)}</h1>`)
  }

  h2(text) {
    const clean = cleanHeading(text)
    this.nodes.push(new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 200, after: 100, line: 320 },
      children: [new TextRun({ text: clean, bold: true, font: HEAD_FONT, size: 28, color: '1E293B' })],
    }))
    this.html.push(`<h2 style="font-family:'Microsoft YaHei',sans-serif;font-size:14.5pt;color:#1E293B;margin:16px 0 8px;page-break-after:avoid">${escHtml(clean)}</h2>`)
  }

  h3(text) {
    const clean = cleanHeading(text)
    this.nodes.push(new Paragraph({
      heading: HeadingLevel.HEADING_3,
      spacing: { before: 140, after: 80, line: 300 },
      children: [new TextRun({ text: clean, bold: true, font: HEAD_FONT, size: 25, color: '0D9488' })],
    }))
    this.html.push(`<h3 style="font-family:'Microsoft YaHei',sans-serif;font-size:12.5pt;color:#0D9488;margin:12px 0 6px;page-break-after:avoid">${escHtml(clean)}</h3>`)
  }

  p(text, { indentFirst = true, size = 24, bold = false, color = '1F2937', align = AlignmentType.JUSTIFIED, htmlAlign = 'justify', spaceAfter = 110 } = {}) {
    this.nodes.push(new Paragraph({
      alignment: align,
      indent: indentFirst ? { firstLine: Math.round(size * 20) } : undefined,
      spacing: { line: 360, after: spaceAfter },
      children: inlineRuns(text, { size, bold, color }),
    }))
    const ta = htmlAlign === 'justify' && indentFirst ? 'text-align:justify;' : `text-align:${htmlAlign};`
    this.html.push(`<p style="font-family:'SimSun','宋体',serif;font-size:${size / 2}pt;line-height:1.7;color:#${color};margin:0 0 ${spaceAfter / 20}px;${ta}${indentFirst ? 'text-indent:2em;' : ''}">${inlineHtml(text)}</p>`)
  }

  caption(text) {
    this.p(text, { indentFirst: false, size: 20, color: '64748B', align: AlignmentType.CENTER, htmlAlign: 'center', spaceAfter: 150 })
  }

  bullets(items) {
    const ref = `bullets_${++this.seq}`
    this.numberingConfigs.push({ reference: ref, levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 600, hanging: 300 } } } }] })
    for (const it of items) {
      this.nodes.push(new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { line: 340, after: 70 }, children: inlineRuns(it, { size: 24 }) }))
    }
    this.html.push(`<ul style="font-family:'SimSun',serif;font-size:12pt;line-height:1.7;margin:6px 0 12px;padding-left:24px">${items.map((i) => `<li style="margin-bottom:4px">${inlineHtml(i)}</li>`).join('')}</ul>`)
  }

  numbered(items) {
    const ref = `numbers_${++this.seq}`
    this.numberingConfigs.push({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 600, hanging: 320 } } } }] })
    for (const it of items) {
      this.nodes.push(new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { line: 340, after: 70 }, children: inlineRuns(it, { size: 24 }) }))
    }
    this.html.push(`<ol style="font-family:'SimSun',serif;font-size:12pt;line-height:1.7;margin:6px 0 12px;padding-left:26px">${items.map((i) => `<li style="margin-bottom:4px">${inlineHtml(i)}</li>`).join('')}</ol>`)
  }

  code(codeText) {
    const lines = String(codeText).replace(/\t/g, '  ').split('\n')
    const border = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
    const cell = new TableCell({
      borders: { top: border, bottom: border, left: border, right: border },
      width: { size: CONTENT_DXA, type: WidthType.DXA },
      shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
      margins: { top: 90, bottom: 90, left: 140, right: 140 },
      children: lines.map((ln) => new Paragraph({
        spacing: { line: 250, after: 0 },
        children: [new TextRun({ text: ln || ' ', font: 'Consolas', size: 17, color: '0F172A' })],
      })),
    })
    this.nodes.push(new Table({ width: { size: CONTENT_DXA, type: WidthType.DXA }, columnWidths: [CONTENT_DXA], rows: [new TableRow({ children: [cell] })] }))
    this.nodes.push(new Paragraph({ spacing: { after: 100 }, children: [] }))
    this.html.push(`<pre style="font-family:Consolas,monospace;font-size:8.5pt;line-height:1.45;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:4px;padding:8px 10px;margin:8px 0 12px;white-space:pre-wrap;word-break:break-all;color:#0F172A">${escHtml(codeText)}</pre>`)
  }

  table(headers, rows, ratios) {
    const cols = headers.length
    const weights = ratios && ratios.length === cols ? ratios : Array(cols).fill(1)
    const sumW = weights.reduce((a, b) => a + b, 0)
    const widths = weights.map((w) => Math.floor((CONTENT_DXA * w) / sumW))
    widths[widths.length - 1] += CONTENT_DXA - widths.reduce((a, b) => a + b, 0)
    const border = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
    const borders = { top: border, bottom: border, left: border, right: border }
    const makeCell = (val, w, isHead) => new TableCell({
      borders,
      width: { size: w, type: WidthType.DXA },
      shading: { fill: isHead ? 'E6F4F1' : 'FFFFFF', type: ShadingType.CLEAR },
      margins: { top: 70, bottom: 70, left: 90, right: 90 },
      verticalAlign: 'center',
      children: String(val ?? '').split('\n').map((ln) => new Paragraph({
        spacing: { line: 280, after: 20 },
        alignment: isHead ? AlignmentType.CENTER : AlignmentType.LEFT,
        children: inlineRuns(ln, { size: 19, bold: isHead, color: isHead ? '0F172A' : '1F2937' }),
      })),
    })
    const trs = [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => makeCell(h, widths[i], true)) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: Array.from({ length: cols }, (_, i) => makeCell(r[i], widths[i], false)) })),
    ]
    this.nodes.push(new Table({ width: { size: CONTENT_DXA, type: WidthType.DXA }, columnWidths: widths, rows: trs }))
    this.nodes.push(new Paragraph({ spacing: { after: 100 }, children: [] }))
    const colgroup = `<colgroup>${widths.map((w) => `<col style="width:${(w / CONTENT_DXA) * 100}%">`).join('')}</colgroup>`
    this.html.push(`<table style="width:100%;border-collapse:collapse;table-layout:fixed;margin:8px 0 12px;font-family:'Microsoft YaHei',sans-serif;font-size:9pt">${colgroup}<thead><tr>${headers.map((h) => `<th style="border:1px solid #CBD5E1;background:#E6F4F1;padding:5px 6px;text-align:center;font-weight:700;color:#0F172A;overflow-wrap:anywhere">${inlineHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr style="page-break-inside:avoid">${Array.from({ length: cols }, (_, i) => `<td style="border:1px solid #CBD5E1;padding:4px 6px;line-height:1.4;overflow-wrap:anywhere;word-break:break-word">${inlineHtml(r[i])}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
  }

  image(absPath, captionText, { maxWidthIn = 6.2, maxHeightIn = 4.4 } = {}) {
    if (!absPath || !fs.existsSync(absPath)) return
    const buf = fs.readFileSync(absPath)
    const dim = pngSize(buf)
    const ratio = dim.w / dim.h
    let wIn = maxWidthIn
    let hIn = wIn / ratio
    if (hIn > maxHeightIn) { hIn = maxHeightIn; wIn = hIn * ratio }
    this.nodes.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 80, after: 40 },
      children: [new ImageRun({
        type: 'png',
        data: buf,
        transformation: { width: Math.round(wIn * 96), height: Math.round(hIn * 96) },
        altText: { title: captionText || '插图', description: captionText || '插图', name: captionText || '插图' },
      })],
    }))
    if (captionText) {
      this.nodes.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { line: 300, after: 150 },
        children: [new TextRun({ text: captionText, font: HEAD_FONT, size: 20, color: '64748B' })],
      }))
    }
    const src = 'data:image/png;base64,' + buf.toString('base64')
    this.html.push(`<figure style="text-align:center;margin:10px 0 14px;page-break-inside:avoid;break-inside:avoid"><img src="${src}" style="width:${wIn.toFixed(2)}in;max-width:100%;height:auto;border:1px solid #E2E8F0;border-radius:4px"/><figcaption style="font-family:'Microsoft YaHei',sans-serif;font-size:9.5pt;color:#64748B;margin-top:4px">${escHtml(captionText || '')}</figcaption></figure>`)
  }

  toc() {
    this.nodes.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 240 }, children: [new TextRun({ text: '目  录', bold: true, font: HEAD_FONT, size: 32 })] }))
    this.nodes.push(new TableOfContents('目录', { hyperlink: true, headingStyleRange: '1-3' }))
    this.html.push('<div style="page-break-after:always"><h1 style="font-family:\'Microsoft YaHei\',sans-serif;font-size:18pt;border-bottom:2px solid #0D9488;padding-bottom:6px">目  录</h1><div id="toc-list"></div></div>')
    this.hasToc = true
  }

  cover({ school = '', title, subtitle = '', metaRows = [], note = '' }) {
    const centerP = (text, size, bold = false, after = 200, color = '0F172A') => {
      this.nodes.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after, line: 360 }, children: [new TextRun({ text, bold, font: HEAD_FONT, size, color })] }))
      this.html.push(`<div style="font-family:'Microsoft YaHei',sans-serif;text-align:center;font-size:${size / 2}pt;${bold ? 'font-weight:700;' : ''}color:#${color};margin-bottom:${after / 20}pt">${escHtml(text)}</div>`)
    }
    this.html.push('<div style="height:55px"></div>')
    this.nodes.push(new Paragraph({ spacing: { after: 420 }, children: [] }))
    if (school) centerP(school, 32, true, 300)
    centerP('本科课程设计报告', 36, true, 480)
    centerP(title, 44, true, 160)
    if (subtitle) centerP(subtitle, 26, false, 620, '334155')
    else this.html.push('<div style="height:40px"></div>')

    const colW = [2800, 5000]
    const border = { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' }
    const rows = metaRows.map(([k, v]) => new TableRow({
      children: [
        new TableCell({ borders: { top: border, bottom: border, left: border, right: border }, width: { size: colW[0], type: WidthType.DXA }, shading: { fill: 'F1F5F9', type: ShadingType.CLEAR }, margins: { top: 110, bottom: 110, left: 120, right: 120 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: k, bold: true, font: HEAD_FONT, size: 24 })] })] }),
        new TableCell({ borders: { top: border, bottom: border, left: border, right: border }, width: { size: colW[1], type: WidthType.DXA }, margins: { top: 110, bottom: 110, left: 140, right: 140 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: v, font: BODY_FONT, size: 24 })] })] }),
      ],
    }))
    const total = colW[0] + colW[1]
    const tbl = new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: colW, alignment: AlignmentType.CENTER, rows })
    this.nodes.push(tbl)
    this.html.push(`<div style="width:420px;margin:0 auto"><table style="width:100%;border-collapse:collapse;font-family:'Microsoft YaHei',sans-serif;font-size:12pt">${metaRows.map(([k, v]) => `<tr><td style="border:1px solid #94A3B8;background:#F1F5F9;padding:9px;text-align:center;font-weight:700;width:40%">${escHtml(k)}</td><td style="border:1px solid #94A3B8;padding:9px;text-align:center">${escHtml(v)}</td></tr>`).join('')}</table></div>`)
    if (note) centerP(note, 20, false, 80, '64748B')
    this.pageBreak()
  }

  toHtml(title) {
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>
      @page { size: A4; margin: 20mm; }
      body { margin: 0; color: #1F2937; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      h1, h2, h3 { break-after: avoid; }
      table { page-break-inside: auto; }
      pre { break-inside: avoid; }
    </style></head><body>${this.html.join('\n')}</body></html>`
    return html
  }
}

export async function writeDocx(doc, outPath, { title = '文档', subject = '课程设计' } = {}) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  const d = new Document({
    creator: '无人车课程设计项目组',
    title,
    subject,
    features: { updateFields: true },
    styles: {
      default: { document: { run: { font: BODY_FONT, size: 24 }, paragraph: { spacing: { line: 360 } } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 32, bold: true, font: HEAD_FONT, color: '0F172A' }, paragraph: { spacing: { before: 240, after: 160 }, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 28, bold: true, font: HEAD_FONT, color: '1E293B' }, paragraph: { spacing: { before: 200, after: 100 }, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 25, bold: true, font: HEAD_FONT, color: '0D9488' }, paragraph: { spacing: { before: 140, after: 80 }, outlineLevel: 2 } },
      ],
    },
    numbering: { config: doc.numberingConfigs },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1276, right: 1134, bottom: 1276, left: 1134 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: title, font: HEAD_FONT, size: 17, color: '94A3B8' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '第 ', font: BODY_FONT, size: 18, color: '64748B' }), new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '64748B' }), new TextRun({ text: ' 页', font: BODY_FONT, size: 18, color: '64748B' })] })] }) },
      children: doc.nodes,
    }],
  })
  const buf = await Packer.toBuffer(d)
  fs.writeFileSync(outPath, buf)
  return outPath
}

let sharedBrowser = null
export async function getBrowser() {
  if (!sharedBrowser) sharedBrowser = await chromium.launch({ channel: 'chrome', headless: true })
  return sharedBrowser
}

export async function closeSharedBrowser() {
  if (sharedBrowser) { await sharedBrowser.close().catch(() => {}); sharedBrowser = null }
}

export async function writePdf(doc, pdfPath, { title = '文档', headerTitle = '' } = {}) {
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true })
  const browser = await getBrowser()
  const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } })
  let html = doc.toHtml(title)
  await page.setContent(html, { waitUntil: 'load', timeout: 120000 })
  if (doc.hasToc) {
    await page.evaluate(() => {
      const hs = Array.from(document.querySelectorAll('h1')).filter((h) => h.textContent.replace(/\s/g, '') !== '目录')
      const box = document.getElementById('toc-list')
      if (box) box.innerHTML = hs.map((h, i) => `<div style="font-family:'Microsoft YaHei',sans-serif;font-size:11.5pt;padding:6px 0;border-bottom:1px dashed #E2E8F0">${String(i + 1).padStart(2, '0')}　${h.textContent}</div>`).join('')
    })
  }
  await page.evaluate(() => Promise.all(Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r }))))
  await page.pdf({
    path: pdfPath,
    format: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: `<div style="width:100%;font-size:8px;color:#94A3B8;padding:4mm 20mm 0;font-family:'Microsoft YaHei',sans-serif;text-align:right">${escHtml(headerTitle || title)}</div>`,
    footerTemplate: '<div style="width:100%;font-size:9px;color:#64748B;text-align:center;font-family:Microsoft YaHei,sans-serif;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margin: { top: '20mm', bottom: '18mm', left: '20mm', right: '20mm' },
  })
  await page.close()
  return pdfPath
}

/** 将 Markdown 文档（标题/段落/列表/管道表格/代码块/引用）渲染为 docx+pdf 同源文档。 */
export function markdownToDoc(mdText, { stripFirstH1 = false } = {}) {
  const doc = new DocBuilder()
  const lines = String(mdText).replace(/\r\n/g, '\n').split('\n')
  let i = 0
  let firstH1Skipped = false
  while (i < lines.length) {
    const ln = lines[i]
    if (!ln.trim()) { i++; continue }
    if (ln.trim().startsWith('```')) {
      const buf = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) buf.push(lines[i++])
      i++
      doc.code(buf.join('\n'))
      continue
    }
    if (ln.trim().startsWith('|')) {
      const rows = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const raw = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, '|'))
        if (!raw.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(raw)
        i++
      }
      if (rows.length) doc.table(rows[0], rows.slice(1))
      continue
    }
    const hm = ln.match(/^(#{1,4})\s+(.*)$/)
    if (hm) {
      const level = hm[1].length
      const text = hm[2].trim()
      if (level === 1 && stripFirstH1 && !firstH1Skipped) { firstH1Skipped = true; i++; continue }
      if (level === 1) doc.h1(text)
      else if (level === 2) doc.h1(text, { pageBreakBefore: false })
      else if (level === 3) doc.h2(text)
      else doc.h3(text)
      i++
      continue
    }
    if (/^\s*[-*]\s+/.test(ln)) {
      const items = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*[-*]\s+/, '').trim()
        i++
        while (i < lines.length && (/^\s{2,}\S/.test(lines[i]) && !/^\s*[-*]\s+/.test(lines[i]) || /^\s{2,}[-*]\s+/.test(lines[i]))) {
          const sub = lines[i].trim().replace(/^[-*]\s+/, '').replace(/[。；\s]+$/u, '')
          item = item.replace(/[。；：:；\s]+$/u, '') + '；' + sub
          i++
        }
        items.push(item)
      }
      doc.bullets(items)
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(ln)) {
      const items = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*\d+[.)]\s+/, '').trim()
        i++
        while (i < lines.length && (/^\s{2,}[-*]\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i])))) {
          const sub = lines[i].trim().replace(/^[-*]\s+/, '').replace(/[。；\s]+$/u, '')
          item = item.replace(/[。；\s]+$/u, '') + '（' + sub + '）'
          i++
        }
        items.push(item)
      }
      doc.numbered(items)
      continue
    }
    if (ln.trim().startsWith('>')) {
      doc.p(ln.trim().replace(/^>\s*/, ''), { indentFirst: false, color: '475569', size: 22 })
      i++
      continue
    }
    if (/^---+$/.test(ln.trim())) { i++; continue }
    const buf = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\||[-*]\s|\d+[.)]\s|>|---+$)/.test(lines[i].trim())) buf.push(lines[i++].trim())
    doc.p(buf.join(' '), { indentFirst: false })
  }
  return doc
}
