// 生成原型全套交付物：交互 HTML、11+2 SVG、.drawio、Figma 插件包、画板 PNG 与《原型设计图集》docx/pdf
// 路径：scripts/deliverables/build-prototype.mjs
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { chromium } from '@playwright/test'
import { ARTBOARDS, ARTBOARD_BY_ID } from './prototypeSpec.mjs'
import { DocBuilder, writeDocx, writePdf, closeSharedBrowser, ROOT_DIR } from './docBuilder.mjs'

const OUT_DIR = path.join(ROOT_DIR, 'deliverables', 'prototype')
const SVG_DIR = path.join(OUT_DIR, 'svg')
const FIGMA_DIR = path.join(OUT_DIR, 'figma-plugin')
const SHOT_DIR = path.join(ROOT_DIR, 'test-results', 'prototype-shots')
for (const d of [OUT_DIR, SVG_DIR, FIGMA_DIR, SHOT_DIR]) fs.mkdirSync(d, { recursive: true })

const boards = ARTBOARDS.map((b) => ({
  ...b,
  p: b.p.filter((p) => (p.t === 'circle' ? p.r > 0 : p.w > 0 && p.h > 0)),
}))
const boardIndexById = Object.fromEntries(boards.map((b, i) => [b.id, i]))

const escXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const escAttr = (s) => escXml(s).replace(/'/g, '&#39;')

function svgOfBoard(b) {
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${b.width}" height="${b.height}" viewBox="0 0 ${b.width} ${b.height}" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">`]
  parts.push(`<rect width="${b.width}" height="${b.height}" fill="#F1F5F9"/>`)
  b.p.forEach((p, i) => {
    const gid = `g_${i}_${String(p.name || 'el').replace(/[^a-zA-Z0-9_一-龥]/g, '_').slice(0, 20)}`
    if (p.t === 'circle') {
      parts.push(`<g id="${escAttr(gid)}"><circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" fill="${p.fill}" ${p.stroke ? `stroke="${p.stroke}" stroke-width="${p.sw || 1}"` : ''}/>`)
      if (p.text) parts.push(`<text x="${p.cx}" y="${p.cy + (p.fs || 13) * 0.35}" text-anchor="middle" font-size="${p.fs || 13}" fill="${p.tc || '#fff'}" font-weight="600">${escXml(p.text)}</text>`)
      parts.push('</g>')
      return
    }
    const fill = p.fill === 'transparent' ? 'none' : p.fill
    parts.push(`<g id="${escAttr(gid)}">`)
    parts.push(`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.radius || 0}" fill="${fill}" ${p.stroke ? `stroke="${p.stroke}" stroke-width="${p.sw || 1}"` : ''}/>`)
    if (p.text) {
      const lines = String(p.text).split('\n')
      const fs = p.fs || 14
      const lh = fs * 1.32
      const anchor = p.align === 'left' ? 'start' : p.align === 'right' ? 'end' : 'middle'
      const tx = p.align === 'left' ? p.x + 9 : p.align === 'right' ? p.x + p.w - 9 : p.x + p.w / 2
      const startY = p.y + p.h / 2 - ((lines.length - 1) * lh) / 2 + fs * 0.35
      parts.push(`<text x="${tx}" y="${startY.toFixed(1)}" text-anchor="${anchor}" font-size="${fs}" fill="${p.tc || '#1E293B'}"${p.bold ? ' font-weight="700"' : ''}>`)
      lines.forEach((ln, li) => parts.push(`<tspan x="${tx}" ${li > 0 ? `dy="${lh.toFixed(1)}"` : ''}>${escXml(ln)}</tspan>`))
      parts.push('</text>')
    }
    parts.push('</g>')
  })
  parts.push('</svg>')
  return parts.join('\n')
}

function drawioXml(allBoards) {
  const diagrams = allBoards.map((b) => {
    const cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>']
    b.p.forEach((p, i) => {
      const styleBase = `html=1;whiteSpace=wrap;fontSize=${p.fs || 14};fontColor=${(p.tc || '#1E293B').slice(1)};align=${p.align || 'center'};verticalAlign=middle;${p.bold ? 'fontStyle=1;' : ''}`
      const fillHex = !p.fill || p.fill === 'transparent' ? 'none' : p.fill.slice(1)
      const strokeHex = p.stroke ? p.stroke.slice(1) : 'none'
      if (p.t === 'circle') {
        cells.push(`<mxCell id="c_${i}" value="${escXml(p.text || '')}" style="ellipse;${styleBase}fillColor=${fillHex};strokeColor=${strokeHex};" vertex="1" parent="1"><mxGeometry x="${p.cx - p.r}" y="${p.cy - p.r}" width="${p.r * 2}" height="${p.r * 2}" as="geometry"/></mxCell>`)
      } else {
        cells.push(`<mxCell id="c_${i}" value="${escXml(p.text || '').replace(/\n/g, '&lt;br&gt;')}" style="rounded=${p.radius ? 1 : 0};arcSize=12;${styleBase}fillColor=${fillHex};strokeColor=${strokeHex};" vertex="1" parent="1"><mxGeometry x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" as="geometry"/></mxCell>`)
      }
    })
    const notesText = '交互逻辑：' + (b.interactions || []).map(([a, ev, to]) => `${a}（${ev} → ${to}）`).join('；')
    const ny = b.height + 24
    cells.push(`<mxCell id="note_${b.id}" value="${escXml(notesText)}" style="text;html=1;whiteSpace=wrap;fontSize=13;fontColor=334155;align=left;verticalAlign=top;fillColor=none;strokeColor=none;" vertex="1" parent="1"><mxGeometry x="20" y="${ny}" width="${Math.max(375, b.width - 40)}" height="120" as="geometry"/></mxCell>`)
    return `<diagram id="page_${b.id}" name="${escXml(b.title)}"><mxGraphModel dx="1400" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${b.width}" pageHeight="${b.height + 170}" math="0" shadow="0"><root>${cells.join('')}</root></mxGraphModel></diagram>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="app.diagrams.net" agent="UGV-Course-Design" version="24.7.5">${diagrams.join('')}</mxfile>\n`
}

function interactiveHtml(allBoards) {
  const boardsJson = JSON.stringify(allBoards)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>无人车实时监控与任务控制前端系统 · 交互原型设计</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; background: #0B1224; color: #E2E8F0; }
  .app { display: flex; height: 100vh; width: 100vw; overflow: hidden; }
  .side { width: 280px; background: #0F172A; border-right: 1px solid #1E293B; padding: 14px 10px; overflow-y: auto; flex-shrink: 0; }
  .side h2 { font-size: 15px; color: #5EEAD4; margin: 4px 8px 12px; }
  .side .grp { font-size: 11px; color: #64748B; margin: 12px 8px 6px; }
  .side button { display: block; width: 100%; text-align: left; padding: 8px 10px; margin: 3px 0; border: 1px solid transparent; border-radius: 6px; background: transparent; color: #CBD5E1; font-size: 12.5px; cursor: pointer; }
  .side button:hover { background: #1E293B; }
  .side button.active { background: #1D4ED8; color: #fff; font-weight: 700; }
  .main { flex: 1; display: flex; flex-direction: column; overflow: auto; }
  .bar { padding: 10px 18px; background: #111C33; border-bottom: 1px solid #1E293B; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .bar h1 { font-size: 15px; margin: 0; color: #F8FAFC; }
  .bar button { padding: 6px 12px; border-radius: 5px; border: 1px solid #334155; background: #1E293B; color: #E2E8F0; cursor: pointer; font-size: 12px; }
  .bar button.primary { background: #0D9488; border-color: #0D9488; color: white; }
  .stage-wrap { padding: 16px; }
  .canvas-holder { position: relative; margin: 0 auto; box-shadow: 0 18px 50px rgba(0,0,0,.45); border-radius: 6px; overflow: hidden; }
  .board { position: absolute; left: 0; top: 0; transform-origin: top left; overflow: hidden; background: #F1F5F9; }
  .prim { position: absolute; display: flex; align-items: center; white-space: pre-line; line-height: 1.28; overflow: hidden; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; }
  .prim.clickable:hover { outline: 2px solid rgba(13,148,136,.85); outline-offset: -2px; z-index: 50; }
  .info { margin: 8px 16px 30px; background: #111C33; border: 1px solid #1E293B; border-radius: 8px; padding: 12px 16px; font-size: 13px; color: #CBD5E1; }
  .info table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  .info td, .info th { border: 1px solid #25324B; padding: 6px 8px; text-align: left; vertical-align: top; }
  .info th { background: #17233D; color: #5EEAD4; }
  .toast { position: fixed; right: 22px; bottom: 22px; width: 460px; max-width: 90vw; background: rgba(15,23,42,.96); border: 1.5px solid #14B8A6; color: #F8FAFC; padding: 16px 18px; border-radius: 10px; box-shadow: 0 12px 32px rgba(0,0,0,.5); font-size: 13px; line-height: 1.6; z-index: 99999; display: none; white-space: pre-line; }
  .toast b { color: #5EEAD4; display: block; margin-bottom: 6px; }
  body.clean { background: #F1F5F9; overflow: hidden; }
  body.clean .side, body.clean .bar, body.clean .info, body.clean .toast { display: none !important; }
  body.clean .app, body.clean .main { display: block; height: auto; width: auto; overflow: visible; }
  body.clean .stage-wrap { padding: 0; }
  body.clean .canvas-holder { margin: 0; box-shadow: none; border-radius: 0; }
</style>
</head>
<body>
<div class="app" id="app">
  <aside class="side" id="side"></aside>
  <main class="main">
    <div class="bar" id="bar">
      <h1 id="curTitle"></h1>
      <button onclick="historyBack()" id="backBtn">← 返回上一页</button>
      <button class="primary" onclick="go('login')">回到登录起点</button>
      <span style="font-size:12px;color:#94A3B8">提示：蓝色/彩色按钮、菜单项、Tab 点击切换画板；工况测试、阈值设置等逻辑按钮点击弹出交互说明。</span>
    </div>
    <div class="stage-wrap"><div class="canvas-holder" id="holder"></div></div>
    <div class="info" id="info"></div>
  </main>
</div>
<div class="toast" id="toast"><b>组件交互逻辑说明</b><span id="toastText"></span></div>
<script>
const BOARDS = ${boardsJson};
let curIdx = 0;
const hist = [];
const qs = new URLSearchParams(location.search);
const clean = qs.get('clean') === '1';
if (clean) document.body.classList.add('clean');
if (qs.get('board') !== null) curIdx = Math.max(0, Math.min(BOARDS.length - 1, Number(qs.get('board')) || 0));

function boardById(id) { return BOARDS.findIndex(b => b.id === id); }

function buildPrimHtml(p) {
  const isCircle = p.t === 'circle';
  const x = isCircle ? (p.cx - p.r) : p.x, y = isCircle ? (p.cy - p.r) : p.y;
  const w = isCircle ? p.r * 2 : p.w, h = isCircle ? p.r * 2 : p.h;
  const div = document.createElement('div');
  div.className = 'prim' + (p.link || p.note ? ' clickable' : '');
  div.style.left = x + 'px'; div.style.top = y + 'px'; div.style.width = w + 'px'; div.style.height = h + 'px';
  div.style.background = p.fill || 'transparent';
  div.style.color = p.tc || '#1E293B';
  div.style.fontSize = (p.fs || 14) + 'px';
  div.style.fontWeight = p.bold ? '700' : '400';
  div.style.borderRadius = isCircle ? '50%' : (p.radius || 0) + 'px';
  if (p.stroke) div.style.border = (p.sw || 1) + 'px solid ' + p.stroke;
  div.style.padding = isCircle || w < 40 ? '0' : '0 8px';
  div.style.justifyContent = p.align === 'left' ? 'flex-start' : p.align === 'right' ? 'flex-end' : 'center';
  div.style.textAlign = p.align || 'center';
  if (isCircle) div.style.textAlign = 'center';
  div.style.cursor = (p.link || p.note) ? 'pointer' : 'default';
  div.dataset.primName = p.name || '';
  if (p.link) div.dataset.link = p.link;
  if (p.note) div.dataset.note = p.note;
  div.textContent = p.text || '';
  div.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (p.link) { go(p.link); return; }
    if (p.note) showNote(p.note);
  });
  return div;
}

function render() {
  const b = BOARDS[curIdx];
  const holder = document.getElementById('holder');
  const board = document.createElement('div');
  board.className = 'board';
  board.dataset.boardId = b.id;
  board.style.width = b.width + 'px'; board.style.height = b.height + 'px';
  b.p.forEach(p => board.appendChild(buildPrimHtml(p)));
  holder.innerHTML = '';
  holder.appendChild(board);
  const availW = Math.max(360, document.querySelector('.main').clientWidth - 40);
  const scale = clean ? 1 : Math.min(1, availW / b.width);
  board.style.transform = clean ? 'none' : 'scale(' + scale + ')';
  holder.style.width = (b.width * scale) + 'px';
  holder.style.height = (b.height * scale) + 'px';
  if (!clean) {
    document.getElementById('curTitle').textContent = b.title;
    document.getElementById('backBtn').disabled = hist.length === 0;
    document.getElementById('side').innerHTML = '<h2>UGV 交互原型目录</h2>' +
      '<div class="grp">桌面端画板（1440×810）</div>' +
      BOARDS.map((x, i) => x.width > 500 ? '<button data-idx="' + i + '" class="' + (i === curIdx ? 'active' : '') + '">' + x.title + '</button>' : '').join('') +
      '<div class="grp">移动端画板（375×812 · Vant）</div>' +
      BOARDS.map((x, i) => x.width < 500 ? '<button data-idx="' + i + '" class="' + (i === curIdx ? 'active' : '') + '">' + x.title + '</button>' : '').join('');
    document.querySelectorAll('#side button').forEach(btn => btn.onclick = () => goIdx(Number(btn.dataset.idx)));
    document.getElementById('info').innerHTML = '<div><b style="color:#5EEAD4">布局说明：</b>' + b.desc + '</div>' +
      '<table><thead><tr><th style="width:24%">触发组件</th><th style="width:16%">事件方式</th><th style="width:44%">交互逻辑与状态变化</th><th style="width:16%">目标画板</th></tr></thead><tbody>' +
      (b.interactions || []).map(r => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td><td>' + (BOARDS[boardById(r[3])] ? BOARDS[boardById(r[3])].title.slice(0, 14) : r[3]) + '</td></tr>').join('') +
      '</tbody></table>';
  } else {
    document.title = b.title;
  }
}

function go(id) {
  const idx = boardById(id);
  if (idx < 0) { showNote('目标为外部页面或弹窗：' + id); return; }
  goIdx(idx);
}
function goIdx(i) {
  if (i === curIdx) return;
  hist.push(curIdx);
  curIdx = i;
  render();
}
function historyBack() { if (hist.length) { curIdx = hist.pop(); render(); } }
let toastTimer = null;
function showNote(txt) {
  const t = document.getElementById('toast');
  document.getElementById('toastText').textContent = txt;
  t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.display = 'none'; }, 5200);
}
window.addEventListener('resize', () => { if (!clean) render(); });
render();
</script>
</body>
</html>`
}

function figmaPluginCode(allBoards) {
  const simple = allBoards.map((b) => ({
    id: b.id, title: b.title, width: b.width, height: b.height,
    p: b.p.map((p) => p.t === 'circle'
      ? { t: 'circle', cx: p.cx, cy: p.cy, r: p.r, fill: p.fill, stroke: p.stroke, sw: p.sw, text: p.text || '', tc: p.tc, fs: p.fs, link: p.link || null, note: p.note || null, name: p.name || '' }
      : { t: 'rect', x: p.x, y: p.y, w: p.w, h: p.h, fill: p.fill, stroke: p.stroke, sw: p.sw, radius: p.radius || 0, text: p.text || '', tc: p.tc, fs: p.fs, bold: p.bold, align: p.align || 'center', link: p.link || null, note: p.note || null, name: p.name || '' }),
  }))
  return `// UGV 课程设计原型一键生成插件（自写，仅调用 Figma 官方 Plugin API）
// 使用方法见同目录 README-如何生成原生fig.md
(async () => {
  const BOARDS = ${JSON.stringify(simple)};

  function hexToRgb(hex) {
    const h = String(hex || '#FFFFFF').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(full, 16) || 0;
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }

  const fontCache = {};
  async function getFont(bold) {
    const key = bold ? 'bold' : 'regular';
    if (fontCache[key]) return fontCache[key];
    const candidates = bold
      ? [
          { family: 'Microsoft YaHei', style: 'Bold' },
          { family: 'PingFang SC', style: 'Medium' },
          { family: 'Noto Sans SC', style: 'Bold' },
          { family: 'Inter', style: 'Bold' },
          { family: 'Inter', style: 'Medium' },
          { family: 'Inter', style: 'Regular' },
        ]
      : [
          { family: 'Microsoft YaHei', style: 'Regular' },
          { family: 'PingFang SC', style: 'Regular' },
          { family: 'Noto Sans SC', style: 'Regular' },
          { family: 'Inter', style: 'Regular' },
        ];
    for (const f of candidates) {
      try {
        await figma.loadFontAsync(f);
        fontCache[key] = f;
        return f;
      } catch (e) { /* 字体不存在时尝试下一个 */ }
    }
    fontCache[key] = candidates[candidates.length - 1];
    return fontCache[key];
  }

  function applyFillStroke(node, fill, stroke, sw) {
    if (fill && fill !== 'transparent') node.fills = [{ type: 'SOLID', color: hexToRgb(fill) }];
    else node.fills = [];
    if (stroke) {
      node.strokes = [{ type: 'SOLID', color: hexToRgb(stroke) }];
      node.strokeWeight = sw || 1;
    } else node.strokes = [];
  }

  function mapAlign(a) {
    return a === 'left' ? 'LEFT' : a === 'right' ? 'RIGHT' : 'CENTER';
  }

  try {
    const frameMap = {};
    // 第一遍：先创建全部顶层 Frame，确保后续 reactions 的 destinationId 都是顶层 Frame 且已存在
    let desktopIdx = 0, mobileIdx = 0;
    for (const b of BOARDS) {
      const frame = figma.createFrame();
      frame.name = b.title;
      frame.resize(b.width, b.height);
      frame.fills = [{ type: 'SOLID', color: hexToRgb(b.width > 500 ? '#F1F5F9' : '#F1F5F9') }];
      frame.clipsContent = true;
      frame.layoutMode = 'NONE';
      if (b.width > 500) {
        const col = desktopIdx % 2;
        const row = Math.floor(desktopIdx / 2);
        frame.x = col * (1440 + 200);
        frame.y = row * (810 + 180);
        desktopIdx++;
      } else {
        frame.x = mobileIdx * (375 + 140);
        frame.y = Math.ceil(desktopIdx / 2) * (810 + 180) + 80;
        mobileIdx++;
      }
      figma.currentPage.appendChild(frame);
      frameMap[b.id] = frame;
    }

    const reactionsToApply = [];

    // 第二遍：绘制内部组件图层（appendChild 之后再设置 x/y 保证相对 Frame 坐标精确）
    for (const b of BOARDS) {
      const frame = frameMap[b.id];
      for (let idx = 0; idx < b.p.length; idx++) {
        const p = b.p[idx];
        if (p.t === 'circle') {
          const el = figma.createEllipse();
          frame.appendChild(el);
          el.name = p.name || ('圆点_' + idx);
          el.resize(p.r * 2, p.r * 2);
          el.x = p.cx - p.r;
          el.y = p.cy - p.r;
          applyFillStroke(el, p.fill, p.stroke, p.sw);
          if (p.link || p.note) reactionsToApply.push({ node: el, link: p.link, note: p.note });
          if (p.text) {
            const tn = figma.createText();
            frame.appendChild(tn);
            const f = await getFont(true);
            tn.fontName = f;
            tn.textAutoResize = 'NONE';
            tn.characters = p.text;
            tn.fontSize = p.fs || 13;
            tn.fills = [{ type: 'SOLID', color: hexToRgb(p.tc || '#FFFFFF') }];
            tn.resize(p.r * 2, p.r * 2);
            tn.x = p.cx - p.r;
            tn.y = p.cy - p.r;
            tn.textAlignHorizontal = 'CENTER';
            tn.textAlignVertical = 'CENTER';
          }
          continue;
        }

        const box = figma.createFrame();
        frame.appendChild(box);
        box.name = (p.link ? '跳转:' : p.note ? '逻辑:' : '') + (p.name || ('块_' + idx));
        box.layoutMode = 'NONE';
        box.resize(Math.max(2, p.w), Math.max(2, p.h));
        box.x = p.x;
        box.y = p.y;
        applyFillStroke(box, p.fill, p.stroke, p.sw);
        box.cornerRadius = p.radius || 0;
        box.clipsContent = false;
        if (p.note) box.setPluginData('interactionNote', p.note);

        if (p.text) {
          const tn = figma.createText();
          box.appendChild(tn);
          const f = await getFont(p.bold);
          tn.fontName = f;
          tn.textAutoResize = 'NONE';
          tn.characters = p.text;
          tn.fontSize = p.fs || 14;
          tn.fills = [{ type: 'SOLID', color: hexToRgb(p.tc || '#1E293B') }];
          tn.resize(Math.max(8, p.w), Math.max(8, p.h));
          tn.x = 0;
          tn.y = 0;
          tn.textAlignHorizontal = mapAlign(p.align);
          tn.textAlignVertical = 'CENTER';
        }
        if (p.link || p.note) reactionsToApply.push({ node: box, link: p.link, note: p.note });
      }
    }

    // 第三遍：绑定真实点击跳转原型连线（ON_CLICK -> NAVIGATE，目标为顶层 Frame）
    let wired = 0;
    for (const item of reactionsToApply) {
      if (item.link && frameMap[item.link]) {
        await item.node.setReactionsAsync([
          {
            trigger: { type: 'ON_CLICK' },
            actions: [
              {
                type: 'NODE',
                destinationId: frameMap[item.link].id,
                navigation: 'NAVIGATE',
                transition: null,
              },
            ],
          },
        ]);
        wired++;
      }
    }

    if (frameMap.login) {
      figma.currentPage.flowStartingPoints = [{ nodeId: frameMap.login.id, name: '完整用户旅程' }];
    }
    figma.viewport.scrollAndZoomIntoView(Object.values(frameMap));
    figma.closePlugin('UGV 原型已生成：' + BOARDS.length + ' 个可编辑画板、' + wired + ' 条点击跳转交互连线。点右上角 ▶ 即可演示！');
  } catch (err) {
    figma.closePlugin('生成出错：' + (err && err.message ? err.message : String(err)));
  }
})();
`
}

function figmaReadme() {
  return `# 30 秒生成原生 Figma（.fig）原型文件

本目录附带一个**零依赖、纯本地运行**的 Figma 开发插件，运行一次即可在当前 Figma 文件中自动生成 **13 个可编辑画板**（10 个桌面 1440×810 画板 + 3 个移动端 375×812 画板）与**真实点击跳转连线（Prototype Reactions）**。

## 四步操作（Figma 桌面版或网页版均可）

1. **导入插件**：在 Figma 中打开一个空白（或新建）文件，点击菜单 **Plugins → Development → Import plugin from manifest…**，选择本目录下的 \`manifest.json\`。
2. **运行插件**：再点菜单 **Plugins → Development → UGV 课程设计原型生成器**。等待约 5–20 秒，画布会自动排列出全部画板（右下角提示「UGV 原型已生成…」）。
3. **验证交互**：点击画布左上角的「01 用户登录…」画板（已设为 Flow 起点），点右上角 **▶ Present** 播放，依次点击「登录」、左侧菜单、「任务模板管理」「查看员 403」跳转按钮即可验证页面跳转。带文字说明的工况测试组件交互逻辑可在图层的 Plugin Data（\`interactionNote\`）或配套《原型设计图集》中查看。
4. **保存原生 .fig 文件**：点击 Figma 菜单 **File → Save local copy…**，即可导出标准 **\`.fig\`** 文件直接提交（其中所有 Frame、矩形、文字图层与原型跳转连线均为 Figma 原生对象，可二次编辑）。

## 如果菜单里找不到 Development（部分组织/学校托管账号限制）

使用下面任一种免插件方式：
- **方式 A（SVG 矢量导入 Figma）**：打开 \`../svg/\` 目录，将里面的 13 个 \`.svg\` 文件全选拖进 Figma 画布，会自动成为分层可编辑的矢量图形组（鼠标可逐个调整颜色与文字图层），再按需在 Figma 右侧 Prototype 面板连几条跳转线后 Save local copy。
- **方式 B（使用 draw.io 可编辑源文件）**：用 [diagrams.net](https://app.diagrams.net) 或本地 draw.io 桌面版直接打开 \`../原型设计.drawio\`，内含 13 个独立分页的完整布局线框图与交互说明。

## 文件说明

- \`manifest.json\`：Figma 插件清单（无 UI 弹窗、不访问任何外网，纯脚本执行）。
- \`code.js\`：插件源码（自动处理中文字体回退：优先微软雅黑，缺失时回退苹方/思源黑体/Inter；颜色使用 0–1 浮点值；所有跳转目标均为顶层 Frame）。
`
}

// Node vm 模拟 Figma API 执行插件，验证字体加载顺序、对齐枚举、reactions 目标合法性
async function testFigmaPlugin(codeText) {
  let idSeq = 1
  const topFrames = []
  const allNodes = []
  const loadedFonts = new Set()
  let closeMsg = null
  let resolveClose
  const closePromise = new Promise((r) => { resolveClose = r })

  function makeNode(type) {
    const n = {
      id: 'n' + idSeq++, type, name: '', children: [], x: 0, y: 0, width: 0, height: 0,
      _fills: [], _strokes: [], reactions: [], pluginData: {}, characters: undefined,
      appendChild(c) { if (!c || typeof c !== 'object') throw new Error('appendChild invalid'); this.children.push(c); allNodes.push(c) },
      resize(w, h) { if (!(w > 0 && h > 0)) throw new Error('resize 非法尺寸: ' + w + 'x' + h); this.width = w; this.height = h },
      setPluginData(k, v) { this.pluginData[k] = String(v) },
      async setReactionsAsync(r) {
        if (!Array.isArray(r) || !r.length) throw new Error('reactions 不能为空')
        for (const item of r) {
          if (item.trigger?.type !== 'ON_CLICK') throw new Error('trigger 非 ON_CLICK')
          for (const a of item.actions || []) {
            if (a.type !== 'NODE' || !a.destinationId) throw new Error('reaction action 结构不合法')
          }
        }
        this.reactions = r
      },
    }
    Object.defineProperty(n, 'fills', { get() { return this._fills }, set(v) { if (!Array.isArray(v)) throw new Error('fills 必须为数组'); this._fills = v } })
    Object.defineProperty(n, 'strokes', { get() { return this._strokes }, set(v) { if (!Array.isArray(v)) throw new Error('strokes 必须为数组'); this._strokes = v } })
    Object.defineProperty(n, 'fontName', { set(f) { const k = JSON.stringify(f); if (!loadedFonts.has(k)) throw new Error('设置 fontName 前未 loadFontAsync: ' + k); this._fontName = f }, get() { return this._fontName } })
    Object.defineProperty(n, 'textAlignHorizontal', { set(v) { if (!['LEFT', 'CENTER', 'RIGHT'].includes(v)) throw new Error('非法 textAlignHorizontal: ' + v) } })
    Object.defineProperty(n, 'textAlignVertical', { set(v) { if (!['TOP', 'CENTER', 'BOTTOM'].includes(v)) throw new Error('非法 textAlignVertical: ' + v) } })
    Object.defineProperty(n, 'textAutoResize', { set(v) { if (!['NONE', 'WIDTH_AND_HEIGHT', 'HEIGHT'].includes(v)) throw new Error('非法 textAutoResize: ' + v) } })
    Object.defineProperty(n, 'characters', {
      get() { return this._chars || '' },
      set(v) { if (!this._fontName) throw new Error('设置 characters 前必须先设置 fontName'); this._chars = String(v) },
    })
    return n
  }

  const figma = {
    currentPage: { children: [], flowStartingPoints: [], appendChild(c) { this.children.push(c); topFrames.push(c) } },
    createFrame: () => makeNode('FRAME'),
    createEllipse: () => makeNode('ELLIPSE'),
    createText: () => makeNode('TEXT'),
    async loadFontAsync(f) {
      // 模拟只装部分字体：微软雅黑不存在以测试回退逻辑
      if (f.family === 'Microsoft YaHei') throw new Error('font not found in test sandbox')
      loadedFonts.add(JSON.stringify(f))
    },
    viewport: { scrollAndZoomIntoView() {} },
    closePlugin(msg) { closeMsg = String(msg || ''); resolveClose(closeMsg) },
  }

  const ctx = vm.createContext({ figma, console, setTimeout, clearTimeout, Promise, JSON, String, Number, Math, parseInt, Object, Array })
  vm.runInContext(codeText, ctx, { filename: 'code.js' })
  await Promise.race([closePromise, new Promise((_, rej) => setTimeout(() => rej(new Error('插件运行超时 15s')), 15000))])
  if (!closeMsg.startsWith('UGV 原型已生成')) throw new Error('插件未成功结束: ' + closeMsg)

  const topIds = new Set(topFrames.map((f) => f.id))
  let reactionCount = 0
  for (const n of allNodes) {
    for (const r of n.reactions || []) {
      const dst = r.actions[0].destinationId
      if (!topIds.has(dst)) throw new Error('reaction 目标不是顶层 Frame: ' + dst)
      reactionCount++
    }
  }
  return { topFrames: topFrames.length, reactionCount, message: closeMsg }
}

async function main() {
  // 1. 写文件
  const html = interactiveHtml(boards)
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8')
  fs.writeFileSync(path.join(OUT_DIR, '原型设计.drawio'), drawioXml(boards), 'utf8')
  boards.forEach((b, i) => {
    fs.writeFileSync(path.join(SVG_DIR, `${String(i + 1).padStart(2, '0')}-${b.id}.svg`), svgOfBoard(b), 'utf8')
  })

  const manifest = { name: 'UGV 课程设计原型生成器', id: 'ugvCoursePrototype2026', api: '1.0.0', main: 'code.js', editorType: ['figma'], capabilities: [] }
  fs.writeFileSync(path.join(FIGMA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  const codeText = figmaPluginCode(boards)
  fs.writeFileSync(path.join(FIGMA_DIR, 'code.js'), codeText, 'utf8')
  fs.writeFileSync(path.join(FIGMA_DIR, 'README-如何生成原生fig.md'), figmaReadme(), 'utf8')

  // 2. 验证插件逻辑（模拟 Figma 环境）
  const figmaTest = await testFigmaPlugin(codeText)
  console.log('[PASS] Figma 插件模拟运行自检:', JSON.stringify(figmaTest))

  // 3. 校验 drawio XML 良构（用 Node 正则基本检查 + Python ElementTree 在外部再验）
  const dxml = fs.readFileSync(path.join(OUT_DIR, '原型设计.drawio'), 'utf8')
  if ((dxml.match(/<diagram /g) || []).length !== boards.length) throw new Error('drawio 分页数不正确')

  // 4. Playwright 逐画板截图 + 文字溢出检查 + 全部 HTML 跳转边点击测试
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  const overflows = []
  const shotPaths = []
  const fileUrl = 'file:///' + path.join(OUT_DIR, 'index.html').replace(/\\/g, '/')

  for (let i = 0; i < boards.length; i++) {
    const b = boards[i]
    await page.setViewportSize({ width: b.width, height: b.height })
    await page.goto(`${fileUrl}?board=${i}&clean=1`, { waitUntil: 'load' })
    await page.waitForTimeout(120)
    const checkRes = await page.evaluate(() => {
      const bad = []
      const prims = Array.from(document.querySelectorAll('.board .prim'))
      const holderEl = document.getElementById('holder')
      const holderRect = holderEl.getBoundingClientRect()
      document.querySelectorAll('.prim').forEach((el) => {
        if (!el.textContent.trim()) return
        if (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) {
          bad.push({ text: el.textContent.slice(0, 24), clientH: el.clientHeight, scrollH: el.scrollHeight, clientW: el.clientWidth, scrollW: el.scrollWidth })
        }
      })
      return { primCount: prims.length, holderW: holderRect.width, holderH: holderRect.height, bad }
    })
    if (checkRes.primCount !== b.p.length || checkRes.holderW < b.width - 1 || checkRes.holderH < b.height - 1) {
      throw new Error(`画板渲染非空断言失败 ${b.id}: prim=${checkRes.primCount}/${b.p.length} holder=${checkRes.holderW}x${checkRes.holderH}`)
    }
    const ov = checkRes.bad
    if (ov.length) overflows.push({ board: b.title, items: ov })
    const shot = path.join(SHOT_DIR, `board-${String(i + 1).padStart(2, '0')}.png`)
    await page.screenshot({ path: shot })
    shotPaths.push(shot)
  }

  // 全链接跳转边自动点击遍历
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(fileUrl, { waitUntil: 'load' })
  const linkGraph = await page.evaluate(() => {
    return window.__protoLinks || null
  })
  void linkGraph
  let clickTested = 0
  for (let i = 0; i < boards.length; i++) {
    await page.goto(`${fileUrl}?board=${i}`, { waitUntil: 'load' })
    const targets = await page.$$eval('.board [data-link]', (els) => [...new Set(els.map((e) => e.dataset.link))])
    for (const t of targets) {
      await page.goto(`${fileUrl}?board=${i}`, { waitUntil: 'load' })
      await page.evaluate((target) => {
        const el = document.querySelector(`.board [data-link="${target}"]`)
        if (el) el.click()
      }, t)
      await page.waitForTimeout(30)
      const curId = await page.$eval('.board', (el) => el.dataset.boardId)
      if (curId !== t) throw new Error(`HTML 原型跳转失败：画板 ${boards[i].id} 点击 ${t} 后实际到 ${curId}`)
      clickTested++
    }
  }
  await browser.close()

  console.log(`HTML 跳转边实测通过：${clickTested} 条去重跳转边全部点击可达`)
  console.log(`画板文字溢出检查：${overflows.length} 个画板有超框项`, overflows.length ? JSON.stringify(overflows, null, 2) : '')

  // 5. 生成导航与权限流程图 PNG（用 HTML 绘制后截图）
  const flowHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin:0; width:1800px; height:980px; background:#0F172A; font-family:'Microsoft YaHei',sans-serif; color:#E2E8F0; position:relative; overflow:hidden }
    .title { position:absolute; left:60px; top:34px; font-size:32px; font-weight:700; color:#5EEAD4 }
    .sub { position:absolute; left:60px; top:82px; font-size:16px; color:#94A3B8 }
    .box { position:absolute; border-radius:12px; padding:14px 16px; background:#1E293B; border:2px solid #334155; color:#F8FAFC }
    .b { font-weight:700; font-size:19px; margin-bottom:6px } .s { font-size:13px; color:#94A3B8; line-height:1.45 }
    .arrow { position:absolute; height:3px; background:#14B8A6; transform-origin:left center }
    .lbl { position:absolute; font-size:13px; color:#5EEAD4; font-weight:700 }
  </style></head><body>
    <div class="title">系统页面导航与角色权限交互流程图</div>
    <div class="sub">登录鉴权 → 动态路由按角色注册 → 各模块内部交互跳转（蓝色实线=菜单主路径，黄色=权限拦截路径，绿色=跨模块联动）</div>
    <div class="box" style="left:60px;top:230px;width:270px;height:180px;border-color:#14B8A6"><div class="b" style="color:#5EEAD4">01 用户登录页</div><div class="s">admin / operator / viewer<br>一键填入 + 记住令牌<br>POST /api/auth/login</div></div>
    <div class="box" style="left:410px;top:230px;width:270px;height:180px;border-color:#38BDF8"><div class="b" style="color:#7DD3FC">路由守卫 getInfo</div><div class="s">读取 Token 拉取角色权限<br>addRoute 动态注册<br>无权 URL → /403</div></div>

    <div class="box" style="left:800px;top:150px;width:270px;height:130px;border-color:#60A5FA"><div class="b">02 实时监控 · 地理</div><div class="s">8 状态卡 + 高德/Leaflet 轨迹<br>时间筛选 + 快捷任务</div></div>
    <div class="box" style="left:800px;top:340px;width:270px;height:130px;border-color:#60A5FA"><div class="b">03 实时监控 · SLAM</div><div class="s">栅格画布 + 激光点云<br>画笔快照 + 官方保存服务</div></div>
    <div class="box" style="left:800px;top:530px;width:270px;height:130px;border-color:#60A5FA"><div class="b">04 感知与视频</div><div class="s">点云 ECharts + 障碍物标注<br>四路 MJPEG/HLS + 曲线仪表</div></div>

    <div class="box" style="left:1170px;top:150px;width:270px;height:140px;border-color:#F59E0B"><div class="b">05 任务与手动控制</div><div class="s">摇杆/方向键 + 急停锁定<br>A* 规划 → 生成导航任务</div></div>
    <div class="box" style="left:1490px;top:150px;width:260px;height:140px;border-color:#F59E0B"><div class="b">06 任务模板管理</div><div class="s">3 个出厂模板 CRUD<br>一键下发（实测全完成）</div></div>

    <div class="box" style="left:1170px;top:360px;width:270px;height:130px;border-color:#EF4444"><div class="b">07 告警与日志</div><div class="s">6 类真实工况触发告警<br>确认 / 规则阈值 / 导出</div></div>
    <div class="box" style="left:1170px;top:550px;width:270px;height:130px;border-color:#34D399"><div class="b">08 历史与回放</div><div class="s">游标 ±5s 匹配真实抓拍<br>同步传感器 + CSV/XLSX</div></div>
    <div class="box" style="left:1490px;top:550px;width:260px;height:130px;border-color:#A78BFA"><div class="b">09 用户与权限</div><div class="s">角色矩阵 + 修改角色<br>仅 admin 可访问</div></div>
    <div class="box" style="left:1490px;top:360px;width:260px;height:130px;border-color:#FBBF24"><div class="b">403 无权限页</div><div class="s">viewer 访问 /control、/users<br>或 operator 访问 /users</div></div>

    <div class="box" style="left:800px;top:740px;width:950px;height:130px;border-color:#2DD4BF"><div class="b">移动端 Vant 画板（09 移动监控 / 10 移动控制 / 11 移动告警）</div><div class="s">375×812 视口：NavBar + 移动状态条 + 放大急停 + 大触控摇杆 + 底部 Tabbar 四向互跳；权限规则与桌面端一致</div></div>

    <div class="arrow" style="left:330px;top:320px;width:80px"></div>
    <div class="arrow" style="left:680px;top:315px;width:120px"></div>
    <div class="arrow" style="left:680px;top:405px;width:120px"></div>
    <div class="arrow" style="left:680px;top:595px;width:120px"></div>
    <div class="arrow" style="left:1070px;top:215px;width:100px;background:#F59E0B"></div>
    <div class="arrow" style="left:1440px;top:220px;width:50px;background:#F59E0B"></div>
    <div class="lbl" style="left:1085px;top:186px">规划入链</div>
    <div class="arrow" style="left:680px;top:280px;width:1050px;background:#FBBF24;opacity:.7"></div>
    <div class="lbl" style="left:920px;top:262px;color:#FBBF24">越权 URL 访问拦截 → 403</div>
    <div class="arrow" style="left:1305px;top:290px;width:0;height:70px;background:#14B8A6"></div>
    <div class="lbl" style="left:1320px;top:314px">任务完成后产生抓拍与轨迹</div>
  </body></html>`

  const fpage = await browser.newPage({ viewport: { width: 1800, height: 980 } }).catch(async () => {
    const b = await chromium.launch({ channel: 'chrome', headless: true })
    return b.newPage({ viewport: { width: 1800, height: 980 } })
  })
  const fb = fpage.context().browser() || (await chromium.launch({ channel: 'chrome', headless: true }))
  await fpage.setViewportSize({ width: 1800, height: 980 })
  await fpage.setContent(flowHtml, { waitUntil: 'load' })
  const flowShot = path.join(SHOT_DIR, 'navigation-flow.png')
  await fpage.screenshot({ path: flowShot })
  await fb.close()

  // 6. 生成《原型设计图集》docx 与 pdf
  const doc = new DocBuilder()
  doc.cover({
    school: '',
    title: '无人车实时监控与任务控制前端系统',
    subtitle: '原型设计图集（页面布局与组件交互逻辑）',
    metaRows: [
      ['课程学时', '32 学时'],
      ['姓    名', '____________________'],
      ['学    号', '____________________'],
      ['指导教师', '____________________'],
      ['配套源文件', 'Figma 插件包 / .drawio / HTML / SVG'],
    ],
  })
  doc.h1('一、原型设计说明与文件格式对照')
  doc.p('本原型围绕「无人车实时监控与任务控制」的完整用户旅程设计，覆盖登录与三级权限控制、地理地图与 SLAM 双模式实时监控、多源感知与四路视频、手动控制与安全急停、AI 路径规划与任务序列、出厂任务模板管理、6 类真实工况告警与操作日志、历史轨迹与真实抓拍回放、用户角色权限管理，以及手机端 Vant 响应式三视图，另附一张 RBAC 越权拦截 403 页面画板，共 13 个高保真可编辑画板。')
  doc.p('任务书建议原型以 Axure/Figma 文件提交。由于 Figma 的 .fig 是闭源二进制格式，本交付采用「Figma 开发插件生成原生 .fig」的方式提供 100% 原生可编辑原型：附带的插件源码通过官方 Figma Plugin API 批量创建原生 Frame、文本与真实 Prototype 跳转连线（见随附 README-如何生成原生fig.md，四步即可导出 .fig）。同时直接交付四种无需 Figma 即可打开的源文件与图集，确保任何环境下都能查看与编辑。')
  doc.table(['交付形态', '文件位置', '说明与适用场景'], [
    ['Figma 开发插件包（生成原生 .fig）', 'deliverables/prototype/figma-plugin/', '含 manifest.json、code.js 与图文步骤；在 Figma 内运行一次生成原生画板+跳转连线并 Save local copy 为 .fig'],
    ['draw.io 多页可编辑源文件', 'deliverables/prototype/原型设计.drawio', '13 个独立分页，纯矢量形状与文字，附每页交互逻辑说明，可用 diagrams.net 直接编辑'],
    ['离线可交互 HTML 原型', 'deliverables/prototype/index.html', '双击浏览器即开，无需联网；点击按钮/菜单/Tab 真实切页，支持返回历史与交互说明气泡'],
    ['分层矢量 SVG 画板', 'deliverables/prototype/svg/*.svg', '13 个独立 SVG 文件，直接拖入 Figma 即转为分层矢量对象'],
    ['本图集文档', 'deliverables/原型设计图集.docx / .pdf', '逐页高清画板截图 + 布局分区说明 + 组件交互逻辑表，供打印与评审查阅'],
  ], [2.2, 2.8, 4.5])
  doc.h1('二、全局导航与权限交互流程')
  doc.p('系统采用「登录鉴权 → 动态路由注册 → 模块内交互」的三层导航模型。管理员拥有全部 6 个桌面菜单（含任务与用户权限）；操作员拥有实时监控、感知视频、任务控制、告警日志、历史回放 5 个菜单；查看员仅显示实时监控、感知视频、告警日志、历史回放 4 个菜单，越权访问 /control 或 /users 时进入 403 无权限页。')
  doc.image(flowShot, '图 2-1 全局页面导航与角色权限交互流程图', { maxWidthIn: 6.4, maxHeightIn: 3.8 })

  doc.h1('三、逐画板布局与组件交互说明', { pageBreakBefore: true })
  boards.forEach((b, i) => {
    doc.h2(b.title)
    doc.image(shotPaths[i], `图 3-${i + 1} ${b.title} 原型图`, { maxWidthIn: 6.3, maxHeightIn: 4.3 })
    doc.p(b.desc, { indentFirst: false })
    doc.table(['触发组件', '交互事件', '交互逻辑与状态变化', '跳转目标'], b.interactions.map((r) => [r[0], r[1], r[2], (boards.find((x) => x.id === r[3]) || { title: r[3] }).title]), [1.5, 1.2, 4.2, 1.8])
  })

  const docxPath = path.join(ROOT_DIR, 'deliverables', '原型设计图集.docx')
  const pdfPath = path.join(ROOT_DIR, 'deliverables', '原型设计图集.pdf')
  await writeDocx(doc, docxPath, { title: '无人车监控系统原型设计图集' })
  await writePdf(doc, pdfPath, { title: '无人车监控系统原型设计图集' })
  await closeSharedBrowser()

  const report = { boards: boards.length, figmaTest, clickTested, overflows, docxPath, pdfPath, shotPaths }
  fs.writeFileSync(path.join(ROOT_DIR, 'test-results', 'prototype-build-report.json'), JSON.stringify(report, null, 2), 'utf8')
  console.log('原型与图集构建完成:', docxPath, pdfPath)
  if (overflows.length) process.exitCode = 2
}

main().catch((e) => { console.error(e); process.exit(1) })
