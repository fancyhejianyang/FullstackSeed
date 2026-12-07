#!/usr/bin/env python3
"""给商品底图叠加尺寸标注（电商尺寸图标准 · v2）。

标准说明（v2 已替换旧的"胶囊标签 + 固定左上右下"版式）：

  1. 版式
     - 产品居中，四周留出标注区：左侧=高度、下方=宽度、厚度另起一行错位排列
     - 高度标签竖排（旋转 90°，自下而上阅读），与尺寸线平行贴合，不横压画面
     - 宽/高/厚三个数值各自独立成线，绝不两条线等长却标不同数值（厚度线按 depth/width 真实比例缩短）

  2. 尺寸线
     - 细实线 + 两端**实心三角箭头** + 端点**界标短线**（箭头只表示方向，界标才界定测量区间）
     - 极小的尺寸（厚度/边宽 < 2cm，或像素长度 < 30px）只画界标、不画箭头，避免两个箭头互相压住看不清
     - 产品棱边到尺寸线之间用**浅灰虚线延长线**引出，端点落在产品真实轮廓上，不外扩也不内缩

  3. 文字（不再用胶囊底衬，与参考图一致的"裸字"效果）
     - 同一行：主单位 cm 加粗大字 + " / xx in" 常规小字灰色
     - 数字全部由调用方传入（来自 SKU 的真实/待核对尺寸），本脚本不估算、不改写数值
     - 暗底时给文字加浅描边保证可读，不退回胶囊

  4. 单位换算
     - 1 in = 2.54 cm，常规保留 1 位小数（30cm→11.8in）
     - 厚度类小数（< 2cm）保留 2 位（0.8cm→0.31in），避免取整成 0.3 与实物差一档

用法：
  python annotate_size.py <input> <output> --width 23 --height 47 [--depth 4]
                          [--label-width "23 cm / 9.1 in" ...]
"""
import argparse
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageStat
except ImportError:  # pragma: no cover
    sys.exit("Pillow not installed")

WHITE_CUTOFF = 246  # 高于此值视为背景白

# 配色（浅底）
INK = (43, 38, 33)
GREY = (138, 129, 118)
EXT = (198, 194, 188)
# 配色（暗底）
LIGHT_INK = (255, 255, 255)
LIGHT_GREY = (226, 221, 213)
LIGHT_EXT = (208, 203, 196)
DARK_HALO = (28, 24, 20)

# 线型判定阈值：边缘像素亮度标准差高于此值认为背景有纹理 → 用实线
TEXTURE_STD_CUTOFF = 18.0

# 极小尺寸阈值：低于此值只画界标不画箭头
TINY_CM = 2.0
TINY_PX = 30


def load_font(size, bold=True):
    for path in (
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def to_inches(cm, places=1):
    return round(float(cm) / 2.54, places)


def number_text(value):
    value = float(value)
    return str(int(value)) if value == int(value) else f"{value:g}"


def inch_label(cm):
    """英寸文案：常规 1 位小数；< 2cm 的薄件保留 2 位，避免与实物差一档。"""
    cm = float(cm)
    places = 2 if cm < TINY_CM else 1
    inch = to_inches(cm, places)
    return number_text(inch)


def fmt_parts(cm, label=None):
    """
    拆成 (主段, 次段)：主段是 cm，次段是英寸，两段画在同一行。
    返回 ('23 cm', '/ 9.1 in')。label 显式传入时按 " / " 拆开，避免浮点误差。
    """
    if label:
        text = str(label).strip()
        if "/" in text:
            left, right = text.split("/", 1)
            return left.strip(), f"/ {right.strip()}"
        return text, ""
    value = float(cm)
    return f"{number_text(value)} cm", f"/ {inch_label(value)} in"


def content_bbox(img):
    """
    找出非白内容的外接框，返回 (loose, body)。

    loose = 全部非白像素（含挂绳、链条、投影）：只用于裁图排版，保证商品不被裁掉；
    body  = 过滤掉极细结构后的本体框：用来量尺寸。挂件的绳子只有几像素宽，
            却会把高度一路撑到画布顶，不剔除就量成了"绳子高度"。

    过滤失效时（本体本身就很细，例如笔杆、细杆件）body 退回 loose，不会把商品判没。
    """
    W, H = img.size
    small = img.convert("L").resize((min(W, 400), min(H, 400)))
    sw, sh = small.size
    px = small.load()
    rows = [0] * sh
    cols = [0] * sw
    for y in range(sh):
        for x in range(sw):
            if px[x, y] < WHITE_CUTOFF:
                rows[y] += 1
                cols[x] += 1

    ink_rows = [i for i, c in enumerate(rows) if c]
    ink_cols = [i for i, c in enumerate(cols) if c]
    if not ink_rows:
        box = (int(W * 0.1), int(H * 0.1), int(W * 0.9), int(H * 0.9))
        return box, box

    fx, fy = W / sw, H / sh

    def scale(rcols, rrows):
        return (
            int(rcols[0] * fx),
            int(rrows[0] * fy),
            int((rcols[-1] + 1) * fx),
            int((rrows[-1] + 1) * fy),
        )

    loose = scale(ink_cols, ink_rows)
    keep_rows = [i for i in ink_rows if rows[i] >= max(3, int(sw * 0.03))]
    keep_cols = [i for i in ink_cols if cols[i] >= max(3, int(sh * 0.03))]
    body_rows = (
        keep_rows
        if keep_rows
        and (keep_rows[-1] - keep_rows[0]) >= max(1, ink_rows[-1] - ink_rows[0]) * 0.5
        else ink_rows
    )
    body_cols = (
        keep_cols
        if keep_cols
        and (keep_cols[-1] - keep_cols[0]) >= max(1, ink_cols[-1] - ink_cols[0]) * 0.5
        else ink_cols
    )
    return loose, scale(body_cols, body_rows)


def edge_stats(img):
    """采样四条边内侧的一条带，返回 (平均亮度, 平均饱和度, 纹理梯度)"""
    W, H = img.size
    small = img.convert("RGB").resize((400, 400))
    px = small.load()
    ring = []
    for i in range(16, 384):
        ring.extend([px[i, 16], px[i, 383], px[16, i], px[383, i]])
    n = len(ring)
    r = sum(s[0] for s in ring) / n
    g = sum(s[1] for s in ring) / n
    b = sum(s[2] for s in ring) / n

    # 纹理要看整条边缘带，不能只取一行像素——木纹线间隔可能是几像素，
    # 单行恰好落在木纹之间的空白处就会算成"平滑"。用 FIND_EDGES 在 C 层算，快且准。
    band = 48
    edges = small.convert("L").filter(ImageFilter.FIND_EDGES)
    strips = [
        edges.crop((0, 0, 400, band)),
        edges.crop((0, 400 - band, 400, 400)),
        edges.crop((0, 0, band, 400)),
        edges.crop((400 - band, 0, 400, 400)),
    ]
    grad = sum(ImageStat.Stat(s).mean[0] for s in strips) / len(strips)
    return (r + g + b) / 3.0, max(r, g, b) - min(r, g, b), grad


def is_white_bg(img):
    """边缘接近纯白且几乎无彩度 → 白底净底图"""
    lum, sat, _ = edge_stats(img)
    return lum >= 238 and sat <= 14


def centered_bbox(img, ratio=0.66):
    """
    非白底（海报场景）时的兜底产品定位。

    场景图不能用非白像素找商品——暖调背景、咖啡豆、麻布全都会被算成商品，
    外接框会退化成整幅画面，标注线直接贴到画布边缘。
    模板已约定产品正面居中、占画面 55%-65%，所以按居中区域取框。
    """
    W, H = img.size
    w, h = int(W * ratio), int(H * ratio)
    left, top = (W - w) // 2, (H - h) // 2
    return (left, top, left + w, top + h)


def detect_bbox(img, ratio=0.74, threshold=45):
    """
    在画面中心区域里找与背景色差异明显的那一块，作为产品外接框。

    用来让标注线贴着产品真实边缘（参考图的延长线都是从产品边缘引出的）。
    只在中心区扫描：边缘的道具（绿植、咖啡豆、布角）不会把框撑大。
    背景色取四角均值；找不到明显差异（产品与背景同色时）返回 None 交给调用方兜底。
    """
    W, H = img.size
    small = img.convert("RGB").resize((240, 240))
    px = small.load()
    corners = [px[3, 3], px[236, 3], px[3, 236], px[236, 236]]
    bg = [sum(c[i] for c in corners) / 4.0 for i in range(3)]
    margin = int(240 * (1 - ratio) / 2)
    left, top, right, bottom = 240 - margin, 240 - margin, margin, margin
    found = False
    for y in range(margin, 240 - margin):
        for x in range(margin, 240 - margin):
            p = px[x, y]
            if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > threshold:
                found = True
                left = min(left, x)
                right = max(right, x)
                top = min(top, y)
                bottom = max(bottom, y)
    if not found:
        return None
    sx, sy = W / 240.0, H / 240.0
    return (
        max(0, int(left * sx)),
        max(0, int(top * sy)),
        min(W, int((right + 1) * sx)),
        min(H, int((bottom + 1) * sy)),
    )


def compose(img, size=1024):
    """
    白底图排版：把商品按比例装进"标注安全区"，输出 1:1 成品画布。

    安全区就是给尺寸线留的位置——左侧放高度线+竖排文字、上方留给顶置尺寸线、
    下方放宽度线（必要时再来一行厚度线）。这样无论底图产品占多大、偏不偏，
    标注永远有位置落，不会出现"标签压在产品上"或"尺寸线冲出画布"。

    商品按比例缩放，绝不拉伸；裁图用 loose 框（含挂绳/投影）保证不被裁掉，
    量尺寸用 body 框（剔除挂绳这类极细结构）。
    """
    loose, body = content_bbox(img)
    pad = 4
    crop = img.crop((
        max(0, loose[0] - pad),
        max(0, loose[1] - pad),
        min(img.width, loose[2] + pad),
        min(img.height, loose[3] + pad),
    ))
    W = size
    # 可用区：左侧给高度线+竖排文字、下方给宽度线（必要时再来一行厚度线）、上方给顶置线
    avail_w = W - int(W * 0.19) - int(W * 0.09)
    avail_h = W - int(W * 0.11) - int(W * 0.25)
    k = min(avail_w / crop.width, avail_h / crop.height)
    nw, nh = max(1, int(round(crop.width * k))), max(1, int(round(crop.height * k)))
    crop = crop.resize((nw, nh), Image.LANCZOS)
    # 产品尽量居中；只有贴边会压到尺寸线时才往里让
    ox = max((W - nw) // 2, int(W * 0.095))
    if ox + nw > W - int(W * 0.085):
        ox = W - int(W * 0.085) - nw
    oy = max((W - nh) // 2, int(W * 0.11))
    if oy + nh > W - int(W * 0.25):
        oy = W - int(W * 0.25) - nh
    canvas = Image.new("RGB", (W, W), (255, 255, 255))
    canvas.paste(crop, (ox, oy))
    # body 框换算到成品画布坐标（loose 框的裁切原点 + 缩放）
    body_box = (
        ox + int((body[0] - loose[0]) * k),
        oy + int((body[1] - loose[1]) * k),
        ox + int((body[2] - loose[0]) * k),
        oy + int((body[3] - loose[1]) * k),
    )
    return canvas, body_box


def draw_dashed(draw, start, end, fill, width, dash, space):
    """沿两点之间的方向画虚线"""
    x1, y1 = start
    x2, y2 = end
    dx, dy = x2 - x1, y2 - y1
    length = (dx * dx + dy * dy) ** 0.5
    if length <= 0:
        return
    ux, uy = dx / length, dy / length
    pos = 0.0
    while pos < length:
        seg_end = min(pos + dash, length)
        draw.line(
            [(x1 + ux * pos, y1 + uy * pos), (x1 + ux * seg_end, y1 + uy * seg_end)],
            fill=fill,
            width=width,
        )
        pos = seg_end + space


def arrow_head(draw, tip, direction, size, color, halo=None):
    """在 tip 画实心三角箭头，direction 为单位向量（指向箭头尖端朝向）"""
    dx, dy = direction
    px, py = -dy, dx

    def tri(scale):
        half = size * 0.42 * scale
        back = (tip[0] - dx * size * scale, tip[1] - dy * size * scale)
        return [
            tip,
            (back[0] + px * half, back[1] + py * half),
            (back[0] - px * half, back[1] - py * half),
        ]

    if halo:
        draw.polygon(tri(1.45), fill=halo)
    draw.polygon(tri(1.0), fill=color)


def draw_annotate(src, dst, width_cm=None, height_cm=None, depth_cm=None,
                  label_width=None, label_height=None, label_depth=None,
                  size=1024):
    img = Image.open(src).convert("RGB")
    white_bg = is_white_bg(img)
    if white_bg:
        # 白底：按标注安全区重新排版，直接产出 1:1 成品画布
        img, body_box = compose(img, size if size > 0 else max(img.size))
    elif size and img.size != (size, size):
        # 场景图不重排版（重排会切掉背景），只做 1:1 居中补底：用左上角底色延边，不拉伸
        w0, h0 = img.size
        side = max(w0, h0)
        canvas = Image.new("RGB", (side, side), img.getpixel((0, 0)))
        canvas.paste(img, ((side - w0) // 2, (side - h0) // 2))
        img = canvas.resize((size, size), Image.LANCZOS)
    W, H = img.size

    lum, sat, texture = edge_stats(img)
    # 配色：按背景亮度决定线与文字的明暗，保证任何底图都可读。
    # v2 不再用胶囊底衬：亮底用深墨裸字，暗底用白字 + 浅描边。
    if lum >= 150:
        line_color, text_color, ext_color, halo = INK, INK, EXT, None
    else:
        line_color, text_color, ext_color, halo = LIGHT_INK, LIGHT_INK, LIGHT_EXT, DARK_HALO
    # 英寸与 cm 同色（尺寸数值一视同仁），只靠字号区分主次
    sub_color = text_color
    # 线型：主线固定实线，引出线固定虚线（v2 标准），纹理只用于日志观察
    texture_note = texture

    draw = ImageDraw.Draw(img)
    scale = W / 1000.0
    font_main = load_font(max(14, int(31 * scale)), bold=True)
    # 英寸与 cm 同字号、同颜色、同加粗：双单位是真实卖点信息，不是脚注
    font_sub = load_font(max(14, int(31 * scale)), bold=True)
    line_w = max(2, int(3 * scale))
    halo_w = line_w + max(2, int(4 * scale))
    head = max(9, int(13 * scale))       # 箭头长度
    tick = max(7, int(10 * scale))       # 端点界标半长
    gap = max(12, int(34 * scale))       # 尺寸线离产品的间距，也是延长线的长度
    text_dy = max(26, int(38 * scale))   # 横线标签相对线的位移
    text_dx = max(24, int(36 * scale))   # 竖线标签相对线的位移

    if white_bg:
        l, t, r, b = body_box
    else:
        detected = detect_bbox(img)
        l, t, r, b = detected if detected else centered_bbox(img)

    def stroke(start, end):
        """尺寸主线：始终实线（虚线只用于引出线），暗底描一层深色底保证可读"""
        if halo:
            draw.line([start, end], fill=halo, width=halo_w)
        draw.line([start, end], fill=line_color, width=line_w)

    def extension(start, end):
        """细虚线延长线：把产品棱边"引"到尺寸线上，端点落在产品真实轮廓"""
        if halo:
            draw.line([start, end], fill=halo, width=max(1, line_w - 1) + 2)
        draw_dashed(draw, start, end, ext_color, max(1, line_w - 1),
                    dash=max(4, int(8 * scale)), space=max(3, int(7 * scale)))

    def runs_bbox(runs):
        w = h = 0
        for text, font, _ in runs:
            box = draw.textbbox((0, 0), text, font=font)
            w += draw.textlength(text, font=font)
            h = max(h, box[3] - box[1])
        return w, h

    def draw_runs(cx, cy, runs):
        """同一行内 cm + 英寸，按视觉中心对齐（不同字号不共用基线）"""
        total, _ = runs_bbox(runs)
        x = cx - total / 2
        for text, font, color in runs:
            box = draw.textbbox((0, 0), text, font=font)
            draw.text((x, cy - (box[1] + box[3]) / 2), text, font=font, fill=color,
                      stroke_width=2 if halo else 0, stroke_fill=halo)
            x += draw.textlength(text, font=font)

    def draw_runs_rot(cx, cy, runs):
        """竖排高度标签：旋转 90°，自下而上阅读，与竖线平行"""
        total, hmax = runs_bbox(runs)
        layer = Image.new("RGBA", (int(total) + 30, int(hmax) + 44), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        x = 15
        for text, font, color in runs:
            box = ld.textbbox((0, 0), text, font=font)
            ld.text((x, 22 - box[1]), text, font=font, fill=color,
                    stroke_width=2 if halo else 0, stroke_fill=halo)
            x += ld.textlength(text, font=font)
        layer = layer.rotate(90, expand=True, resample=Image.BICUBIC)
        img.paste(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)), layer)

    def h_dim(y, edge_y, main, sub, x1=None, x2=None, draw_ext=True, tiny=False,
              label_above=False):
        """横线标注：竖直虚线延长线 + 两端箭头 + 端点界标 + 裸字（线在上时文字放线上方）"""
        left = l if x1 is None else x1
        right = r if x2 is None else x2
        if draw_ext:
            extension((left, edge_y), (left, y - gap // 2))
            extension((right, edge_y), (right, y - gap // 2))
        if tiny:
            # 极小尺寸：只画界标和一段短线，箭头会互相压住
            stroke((left, y), (right, y))
        else:
            stroke((left + head, y), (right - head, y))
            arrow_head(draw, (left, y), (-1, 0), head, line_color, halo)
            arrow_head(draw, (right, y), (1, 0), head, line_color, halo)
        draw.line([left, y - tick, left, y + tick], fill=line_color, width=line_w)
        draw.line([right, y - tick, right, y + tick], fill=line_color, width=line_w)
        label_y = y - text_dy if label_above else y + text_dy
        if not label_above and label_y + 16 * scale > H:  # 贴到画布底边时把文字翻到线上方
            label_y = y - text_dy
        draw_runs((left + right) / 2, label_y,
                  [(main, font_main, text_color), (" " + sub, font_sub, sub_color)] if sub
                  else [(main, font_main, text_color)])

    def v_dim(x, y1, y2, edge_x, main, sub, tiny=False, label_out=True):
        """竖线标注：水平虚线延长线 + 上下箭头 + 端点界标 + 旋转裸字"""
        extension((edge_x, y1), (x + gap // 2, y1))
        extension((edge_x, y2), (x + gap // 2, y2))
        if tiny:
            stroke((x, y1), (x, y2))
        else:
            stroke((x, y1 + head), (x, y2 - head))
            arrow_head(draw, (x, y1), (0, -1), head, line_color, halo)
            arrow_head(draw, (x, y2), (0, 1), head, line_color, halo)
        draw.line([x - tick, y1, x + tick, y1], fill=line_color, width=line_w)
        draw.line([x - tick, y2, x + tick, y2], fill=line_color, width=line_w)
        label_x = x + text_dx if label_out else x - text_dx
        label_x = max(26, min(label_x, W - 26))  # 别让旋转文字被画布边缘切掉
        draw_runs_rot(label_x, (y1 + y2) / 2,
                      [(main, font_main, text_color), (" " + sub, font_sub, sub_color)] if sub
                      else [(main, font_main, text_color)])

    # 标注位置随产品形态走：宽扁的（碗/枕/边几）宽度标上方、高度标右侧；
    # 高瘦的（磨豆机/瓶/装饰画）高度标左侧、宽度标底部。
    # 形态按**真实尺寸比**判断，不按检测框：场景图的产品框是固定居中框（近似正方形），
    # 拿框的宽高比判断会把碗也当成立着的瓶子。
    numeric_w = float(width_cm) if width_cm else None
    numeric_h = float(height_cm) if height_cm else None
    if numeric_w and numeric_h and numeric_h > 0:
        wide_flat = (numeric_w / numeric_h) >= 1.15
    else:
        wide_flat = (r - l) >= (b - t) * 1.15
    spacing = max(38, int(78 * scale))  # 两条平行尺寸线的间距（要大于文字高度，否则标签叠在一起）

    def shorten(x1, x2, ratio):
        """厚度/长度线按与宽度线的真实比例缩短，避免两条线等长却标着不同数值"""
        cx = (x1 + x2) / 2
        half = (x2 - x1) / 2 * max(0.25, min(1.0, ratio))
        return cx - half, cx + half

    def is_tiny(span_px, cm_value):
        if cm_value and float(cm_value) < TINY_CM:
            return True
        return span_px < TINY_PX

    # 宽：宽扁产品标在上方（外），高瘦产品标在底部
    if width_cm or label_width:
        main, sub = fmt_parts(width_cm, label_width)
        span = r - l
        if wide_flat:
            h_dim(max(int(8 * scale), t - gap - spacing), t, main, sub,
                  tiny=is_tiny(span, width_cm), label_above=True)
        else:
            h_dim(min(H - int(8 * scale), b + gap), b, main, sub,
                  tiny=is_tiny(span, width_cm))

    # 高：宽扁产品标在右侧，高瘦产品标在左侧（旋转 90°，贴在竖线外侧）
    if height_cm or label_height:
        main, sub = fmt_parts(height_cm, label_height)
        span = b - t
        if wide_flat:
            v_dim(min(W - int(8 * scale), r + gap), t, b, r, main, sub,
                  tiny=is_tiny(span, height_cm), label_out=True)
        else:
            v_dim(max(int(8 * scale), l - gap), t, b, l, main, sub,
                  tiny=is_tiny(span, height_cm), label_out=False)

    # 厚度/长度：与宽度同侧时排在内侧（更靠近产品）并按真实比例缩短
    if depth_cm or label_depth:
        main, sub = fmt_parts(depth_cm, label_depth)
        ratio = 0.7
        if numeric_w and depth_cm:
            ratio = float(depth_cm) / numeric_w
        x1, x2 = shorten(l, r, ratio)
        if wide_flat:
            h_dim(max(int(8 * scale), t - gap), t, main, sub, x1, x2, draw_ext=False,
                  tiny=is_tiny(x2 - x1, depth_cm), label_above=True)
        else:
            # 高瘦产品：厚度另起一行错位排在宽度线下方，避免与宽度标签叠字；
            # 下方放不下（产品已经很靠底边）就翻到顶部
            y2 = min(H - int(8 * scale), b + gap + spacing)
            if y2 + text_dy + 16 * scale > H:
                h_dim(max(int(8 * scale), t - gap), t, main, sub, x1, x2, draw_ext=False,
                      tiny=is_tiny(x2 - x1, depth_cm), label_above=True)
            else:
                h_dim(y2, b, main, sub, x1, x2, draw_ext=False,
                      tiny=is_tiny(x2 - x1, depth_cm))

    # 出图格式：.jpg 走 92 质量、不做色度抽样（Temu 上限 500KB，PNG 照片图常超标）；其余按扩展名
    low = dst.lower()
    if low.endswith(".jpg") or low.endswith(".jpeg"):
        img.save(dst, quality=92, subsampling=0, optimize=True)
    else:
        img.save(dst, optimize=True)
    print("OK %dx%d lum=%.0f texture=%.1f" % (W, H, lum, texture_note))
    return dst


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("src")
    p.add_argument("dst")
    p.add_argument("--width", type=float, default=None)
    p.add_argument("--height", type=float, default=None)
    p.add_argument("--depth", type=float, default=None)
    p.add_argument("--label-width", default=None)
    p.add_argument("--label-height", default=None)
    p.add_argument("--label-depth", default=None)
    p.add_argument("--size", type=int, default=1024, help="成品边长，0=保持原图尺寸")
    a = p.parse_args(argv)
    draw_annotate(a.src, a.dst, a.width, a.height, a.depth,
                  a.label_width, a.label_height, a.label_depth, a.size)


if __name__ == "__main__":
    main()
