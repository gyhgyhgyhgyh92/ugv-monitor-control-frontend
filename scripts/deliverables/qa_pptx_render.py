#!/usr/bin/env python3
"""PPT 离线视觉与几何 QA：
1) 用 Pillow + 微软雅黑真实字宽把 pptx 渲染成 2000x1125 逐页 PNG（含形状、图片、表格、柱状图近似与文本换行）；
2) 纯函数检测：文本高度溢出、文本框真实绘制区两两重叠、越出画布/安全边距、内容残留标记。
"""
import io
import json
import math
import os
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.enum.dml import MSO_FILL

PX_IN = 150
EMU_IN = 914400
FONT_REG = r'C:\Windows\Fonts\msyh.ttc'
FONT_BOLD = r'C:\Windows\Fonts\msyhbd.ttc'
_font_cache = {}


def get_font(pt, bold=False):
    px = max(8, int(round((pt or 14) * PX_IN / 72.0)))
    key = (px, bool(bold))
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FONT_BOLD if bold else FONT_REG, px)
    return _font_cache[key]


def rgb_of(obj, fallback):
    try:
        c = obj.rgb
        return '#' + str(c) if c is not None else fallback
    except Exception:
        return fallback


def hex_tuple(hx):
    hx = hx.lstrip('#')
    return tuple(int(hx[i:i + 2], 16) for i in (0, 2, 4))


TOKEN_RE = re.compile(r'[A-Za-z0-9_.:/+-]+|\s+|.')


def wrap_text(text, font, max_w):
    lines = []
    for raw_ln in str(text).split('\n'):
        if not raw_ln:
            lines.append('')
            continue
        toks = TOKEN_RE.findall(raw_ln)
        cur = ''
        for t in toks:
            cand = cur + t
            if cur and font.getlength(cand) > max_w:
                lines.append(cur.rstrip())
                cur = t.lstrip() if t.isspace() else t
            else:
                cur = cand
        if cur or not lines:
            lines.append(cur)
    return lines


def para_info(p):
    texts = []
    max_pt, bold, color = 14.0, False, None
    for r in p.runs:
        if not r.text:
            continue
        texts.append(r.text)
        pt = r.font.size.pt if r.font.size else None
        if pt and pt > max_pt:
            max_pt = pt
        if r.font.bold:
            bold = True
        c = rgb_of(r.font.color, None)
        if c:
            color = c
    if not texts:
        texts = [p.text]
    # 检测项目符号
    pPr = p._p.pPr
    bullet = False
    if pPr is not None:
        xml = pPr.xml
        if 'buChar' in xml or 'buAutoNum' in xml:
            bullet = True
    align = str(p.alignment) if p.alignment is not None else 'LEFT'
    sp_after = p.space_after.pt if p.space_after is not None else 4.0
    return ''.join(texts), max_pt, bold, color, align, sp_after, bullet


def render_text_frame(draw, shape, x_px, y_px, w_px, h_px, issues, slide_no, draw_it=True):
    tf = shape.text_frame
    ml_e = tf.margin_left if tf.margin_left is not None else int(0.1 * EMU_IN)
    mr_e = tf.margin_right if tf.margin_right is not None else int(0.1 * EMU_IN)
    mt_e = tf.margin_top if tf.margin_top is not None else int(0.05 * EMU_IN)
    mb_e = tf.margin_bottom if tf.margin_bottom is not None else int(0.05 * EMU_IN)
    ml = int((ml_e / EMU_IN) * PX_IN)
    mr = int((mr_e / EMU_IN) * PX_IN)
    mt = int((mt_e / EMU_IN) * PX_IN)
    mb = int((mb_e / EMU_IN) * PX_IN)
    inner_x = x_px + ml
    inner_w = max(4, w_px - ml - mr)
    inner_h = max(4, h_px - mt - mb)

    laid = []
    default_color = '#334155'
    for p in tf.paragraphs:
        txt, pt, bold, col, align, sp_after, bullet = para_info(p)
        if col:
            default_color = col
        prefix = '• ' if bullet else ''
        font = get_font(pt, bold)
        lines = wrap_text(prefix + txt, font, inner_w) if txt or bullet else ['']
        lh = int(round((pt or 14) * PX_IN / 72.0 * 1.28))
        block_h = lh * len(lines)
        sp_px = int(round(sp_after * PX_IN / 72.0))
        laid.append((lines, font, lh, align, col, block_h, sp_px))

    need_h = sum(b[5] for b in laid) + sum(b[6] for b in laid[:-1])

    overflow_px = max(0, need_h - inner_h)
    if overflow_px > int(0.03 * PX_IN) and any(p.text.strip() for p in tf.paragraphs):
        issues['overflows'].append({
            'slide': slide_no, 'text': shape.text_frame.text[:40].replace('\n', ' / '),
            'needHin': round(need_h / PX_IN, 3), 'boxInnerHin': round(inner_h / PX_IN, 3),
            'overflowIn': round(overflow_px / PX_IN, 3),
        })

    va = str(tf.vertical_anchor) if tf.vertical_anchor is not None else 'TOP'
    if 'MIDDLE' in va:
        cy = y_px + mt + max(0, (inner_h - need_h) // 2)
    elif 'BOTTOM' in va:
        cy = y_px + mt + max(0, inner_h - need_h)
    else:
        cy = y_px + mt

    min_tx, min_ty, max_tx, max_ty = inner_x, cy, inner_x, cy
    for idx_b, (lines, font, lh, align, col, block_h, sp_px) in enumerate(laid):
        for ln in lines:
            tw = font.getlength(ln)
            if 'CENTER' in align:
                tx = inner_x + (inner_w - tw) / 2
            elif 'RIGHT' in align:
                tx = inner_x + inner_w - tw
            else:
                tx = inner_x
            if draw_it and ln:
                draw.text((tx, cy), ln, font=font, fill=hex_tuple(col or default_color))
            min_tx = min(min_tx, tx)
            max_tx = max(max_tx, tx + tw)
            cy += lh
        if idx_b < len(laid) - 1:
            cy += sp_px
    return (min_tx, min_ty, max_tx, max(min_ty + 2, cy)), overflow_px


def render_table(slide, shape, draw, x_px, y_px, issues, slide_no):
    tbl = shape.table
    cols_w = [int(c.width / EMU_IN * PX_IN) for c in tbl.columns]
    scale_x = (shape.width / EMU_IN * PX_IN) / max(1, sum(cols_w))
    cols_w = [int(w * scale_x) for w in cols_w]
    cols_w[-1] += int(shape.width / EMU_IN * PX_IN) - sum(cols_w)

    # 先计算每行实际所需高度（模拟 PowerPoint 表格自适应撑高）
    row_heights = []
    for r_i, row in enumerate(tbl.rows):
        spec_h = int(row.height / EMU_IN * PX_IN)
        need_h = 0
        for c_i, cell in enumerate(row.cells):
            cw = cols_w[c_i]
            lines_total = []
            max_pt = 12.0
            for p in cell.text_frame.paragraphs:
                txt, pt, bold, col, align, spa, bul = para_info(p)
                max_pt = max(max_pt, pt)
                lines_total.extend(wrap_text(txt, get_font(pt, bold or r_i == 0), max(8, cw - 24)))
            lh = int(round(max_pt * PX_IN / 72.0 * 1.3))
            h_need = lh * len(lines_total) + int(0.14 * PX_IN)
            need_h = max(need_h, h_need)
        row_heights.append(max(spec_h, need_h))

    cy = y_px
    total_bottom = y_px
    for r_i, row in enumerate(tbl.rows):
        rh = row_heights[r_i]
        cx = x_px
        for c_i, cell in enumerate(row.cells):
            cw = cols_w[c_i]
            fill_hex = None
            try:
                if cell.fill.type == MSO_FILL.SOLID:
                    fill_hex = rgb_of(cell.fill.fore_color, 'FFFFFF')
            except Exception:
                pass
            draw.rectangle([cx, cy, cx + cw, cy + rh], fill=hex_tuple(fill_hex or 'FFFFFF'), outline=hex_tuple('CBD5E1'), width=2)
            text = cell.text_frame.text
            bold = (r_i == 0) or ('PASS' in text) or text in ('已触发',)
            color = '#0F172A' if r_i == 0 else ('#16A34A' if 'PASS' in text or text == '已触发' else ('#DC2626' if False else '#334155'))
            # 保留 run 颜色优先级
            try:
                for p in cell.text_frame.paragraphs:
                    for r in p.runs:
                        cc = rgb_of(r.font.color, None)
                        if cc:
                            color = cc
                            break
            except Exception:
                pass
            fnt = get_font(11.5 if r_i else 12, bold)
            lines = wrap_text(text, fnt, max(8, cw - 20))
            lh = int(round(fnt.size * 1.25))
            ty = cy + max(4, (rh - lh * len(lines)) // 2)
            p0_align = str(cell.text_frame.paragraphs[0].alignment) if cell.text_frame.paragraphs and cell.text_frame.paragraphs[0].alignment is not None else ''
            is_center = ('CENTER' in p0_align) or r_i == 0
            for ln in lines:
                tw = fnt.getlength(ln)
                tx = cx + (cw - tw) / 2 if is_center else cx + 12
                draw.text((tx, ty), ln, font=fnt, fill=hex_tuple(color))
                ty += lh
            cx += cw
        cy += rh
        total_bottom = cy
    spec_bottom = y_px + int(shape.height / EMU_IN * PX_IN)
    return (x_px, y_px, x_px + int(shape.width / EMU_IN * PX_IN), max(spec_bottom, total_bottom))


def render_chart(slide, shape, draw, x_px, y_px, w_px, h_px):
    ch = shape.chart
    try:
        plot = ch.plots[0]
        cats = [str(c.label) for c in plot.categories]
        vals = list(plot.series[0].values) if len(plot.series) else []
    except Exception:
        cats, vals = [], []
    draw.rectangle([x_px, y_px, x_px + w_px, y_px + h_px], fill=hex_tuple('FFFFFF'))
    if not vals:
        return (x_px, y_px, x_px + w_px, y_px + h_px)
    maxv = max(max(vals), 1) * 1.18
    left = x_px + int(0.45 * PX_IN)
    right = x_px + w_px - int(0.2 * PX_IN)
    top = y_px + int(0.25 * PX_IN)
    bot = y_px + h_px - int(0.85 * PX_IN)
    draw.line([(left, bot), (right, bot)], fill=hex_tuple('94A3B8'), width=2)
    n = len(vals)
    slot = (right - left) / max(1, n)
    f_val = get_font(11, True)
    f_cat = get_font(9.5, False)
    palette = ['#0D9488', '#2563EB', '#D97706', '#16A34A', '#8B5CF6', '#64748B']
    for i, v in enumerate(vals):
        bh = int((bot - top) * (float(v) / maxv))
        bx0 = int(left + i * slot + slot * 0.2)
        bx1 = int(left + i * slot + slot * 0.8)
        by0 = bot - bh
        col = palette[0] if n > 2 else ('#94A3B8' if i == 0 else '#0D9488')
        draw.rectangle([bx0, by0, bx1, bot], fill=hex_tuple(col))
        vs = f'{float(v):.2f}'.rstrip('0').rstrip('.')
        draw.text(((bx0 + bx1 - f_val.getlength(vs)) / 2, by0 - f_val.size - 4), vs, font=f_val, fill=hex_tuple('#0F172A'))
        lines = cats[i].split('\n')
        ty = bot + 8
        for ln in lines:
            draw.text(((bx0 + bx1 - f_cat.getlength(ln)) / 2, ty), ln, font=f_cat, fill=hex_tuple('#334155'))
            ty += int(f_cat.size * 1.15)
    return (x_px, y_px, x_px + w_px, y_px + h_px)


def main():
    pptx_path = sys.argv[1]
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    prs = Presentation(pptx_path)
    W_in = prs.slide_width / EMU_IN
    H_in = prs.slide_height / EMU_IN
    W_px, H_px = int(round(W_in * PX_IN)), int(round(H_in * PX_IN))
    issues = {'overflows': [], 'textOverlaps': [], 'outOfBounds': []}
    slide_texts = []
    png_paths = []

    for s_i, slide in enumerate(prs.slides, 1):
        bg = '#FFFFFF'
        try:
            if slide.background.fill.type == MSO_FILL.SOLID:
                bg = rgb_of(slide.background.fill.fore_color, '#FFFFFF')
        except Exception:
            pass
        img = Image.new('RGB', (W_px, H_px), hex_tuple(bg))
        draw = ImageDraw.Draw(img)
        text_boxes = []
        texts = []

        for shape in slide.shapes:
            x_px = int(round(shape.left / EMU_IN * PX_IN))
            y_px = int(round(shape.top / EMU_IN * PX_IN))
            w_px = int(round(shape.width / EMU_IN * PX_IN))
            h_px = int(round(shape.height / EMU_IN * PX_IN))
            st = shape.shape_type

            if st == MSO_SHAPE_TYPE.PICTURE:
                try:
                    im = Image.open(io.BytesIO(shape.image.blob)).convert('RGB').resize((max(2, w_px), max(2, h_px)), Image.LANCZOS)
                    img.paste(im, (x_px, y_px))
                except Exception as e:
                    draw.rectangle([x_px, y_px, x_px + w_px, y_px + h_px], fill=hex_tuple('E2E8F0'))
            elif getattr(shape, 'has_table', False) and shape.has_table:
                used = render_table(slide, shape, draw, x_px, y_px, issues, s_i)
                # 表格底部若超过页脚安全线（7.0in）或压到其他文本在渲染图上可目检
                if used[3] > int(7.05 * PX_IN):
                    issues['outOfBounds'].append({'slide': s_i, 'kind': 'table_bottom_over_footer', 'bottomIn': round(used[3] / PX_IN, 3)})
            elif getattr(shape, 'has_chart', False) and shape.has_chart:
                render_chart(slide, shape, draw, x_px, y_px, w_px, h_px)
            elif st == MSO_SHAPE_TYPE.LINE or shape.width == 0 or shape.height == 0:
                draw.line([(x_px, y_px), (x_px + w_px, y_px + h_px)], fill=hex_tuple('0D9488'), width=4)
            else:
                # 填充与描边
                fill_hex = None
                try:
                    if shape.fill.type == MSO_FILL.SOLID:
                        fill_hex = rgb_of(shape.fill.fore_color, None)
                except Exception:
                    pass
                line_hex = rgb_of(shape.line.color, None) if hasattr(shape, 'line') else None
                try:
                    line_w = max(1, int(round(((shape.line.width or 9525) / EMU_IN) * PX_IN)))
                except Exception:
                    line_w = 1
                auto = str(getattr(shape, 'auto_shape_type', '') or '')
                fill_c = hex_tuple(fill_hex) if fill_hex else None
                line_c = hex_tuple(line_hex) if line_hex else None
                if 'OVAL' in auto:
                    draw.ellipse([x_px, y_px, x_px + w_px, y_px + h_px], fill=fill_c, outline=line_c, width=line_w)
                elif 'ROUNDED_RECTANGLE' in auto:
                    r = int(min(w_px, h_px) * 0.12)
                    draw.rounded_rectangle([x_px, y_px, x_px + w_px, y_px + h_px], radius=r, fill=fill_c, outline=line_c, width=line_w)
                elif 'CHEVRON' in auto:
                    draw.polygon([(x_px, y_px), (x_px + int(w_px * 0.7), y_px), (x_px + w_px, y_px + h_px // 2), (x_px + int(w_px * 0.7), y_px + h_px), (x_px, y_px + h_px), (x_px + int(w_px * 0.3), y_px + h_px // 2)], fill=fill_c, outline=line_c)
                elif 'RECTANGLE' in auto or 'LINE' not in auto:
                    if fill_c or line_c:
                        draw.rectangle([x_px, y_px, x_px + w_px, y_px + h_px], fill=fill_c, outline=line_c, width=line_w if line_c else 0)

                if getattr(shape, 'has_text_frame', False) and shape.has_text_frame and shape.text_frame.text.strip():
                    used_rect, ov = render_text_frame(draw, shape, x_px, y_px, w_px, h_px, issues, s_i)
                    texts.append(shape.text_frame.text)
                    text_boxes.append((used_rect, shape.text_frame.text[:30].replace('\n', ' ')))
                    x_in, y_in = shape.left / EMU_IN, shape.top / EMU_IN
                    w_in, h_in = shape.width / EMU_IN, shape.height / EMU_IN
                    if x_in < 0.22 or y_in < 0.12 or x_in + w_in > W_in - 0.15 or y_in + h_in > H_in - 0.08:
                        issues['outOfBounds'].append({'slide': s_i, 'kind': 'text_shape_near_edge', 'text': shape.text_frame.text[:25], 'x': round(x_in, 2), 'y': round(y_in, 2), 'r': round(x_in + w_in, 2), 'b': round(y_in + h_in, 2)})

        # 文本实际绘制区域两两重叠检查
        for i in range(len(text_boxes)):
            for j in range(i + 1, len(text_boxes)):
                a, ta = text_boxes[i]
                b, tb = text_boxes[j]
                ox = min(a[2], b[2]) - max(a[0], b[0])
                oy = min(a[3], b[3]) - max(a[1], b[1])
                if ox > 6 and oy > 6:
                    issues['textOverlaps'].append({'slide': s_i, 'a': ta, 'b': tb, 'overlapIn': [round(ox / PX_IN, 3), round(oy / PX_IN, 3)]})

        out_png = out_dir / f'slide-{s_i:02d}.png'
        img.save(out_png)
        png_paths.append(str(out_png))
        slide_texts.append('\n'.join(texts))

    full = '\n'.join(slide_texts)
    content_problems = []
    if len(slide_texts) != 17:
        content_problems.append(f'页数 {len(slide_texts)} != 17')
    for kw in ['需求分析', '技术架构', '功能实现', '测试结果', '创新点']:
        if kw not in full:
            content_problems.append('缺少关键词: ' + kw)
    for bad in ['lorem', 'TODO', 'xxxx', '${']:
        if bad.lower() in full.lower():
            content_problems.append('残留占位词: ' + bad)

    report = {
        'slideCount': len(slide_texts),
        'overflowCount': len(issues['overflows']),
        'overlapCount': len(issues['textOverlaps']),
        'outOfBoundsCount': len(issues['outOfBounds']),
        'contentProblems': content_problems,
        'issues': issues,
        'pngPaths': png_paths,
    }
    (out_dir / 'qa-auto.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: report[k] for k in ['slideCount', 'overflowCount', 'overlapCount', 'outOfBoundsCount', 'contentProblems']}, ensure_ascii=False))
    if issues['overflows']:
        print('OVERFLOWS:', json.dumps(issues['overflows'], ensure_ascii=False, indent=2))
    if issues['textOverlaps']:
        print('TEXT OVERLAPS:', json.dumps(issues['textOverlaps'], ensure_ascii=False, indent=2))
    if issues['outOfBounds']:
        print('OUT OF BOUNDS:', json.dumps(issues['outOfBounds'], ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
