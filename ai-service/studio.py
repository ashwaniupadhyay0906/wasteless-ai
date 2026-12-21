"""
WasteLess AI Studio — media and document engine (Pillow, python-docx, python-pptx, ReportLab, Matplotlib, FFmpeg)
  • image edit by a list of operations (brightness, crop to 9:16, text, logo, background removal …)
  • posters for social media from real platform numbers
  • Word / PDF / PowerPoint documents from a JSON spec (headings, paragraphs, bullets, tables, charts, QR codes)
  • animated videos (impact counters, bar charts) rendered frame by frame and encoded with FFmpeg
  • OCR of labels (Tesseract, when installed) and Excel → rows for data import
"""
import base64
import io
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "fonts", "FreeSans.ttf")
FONT_B = os.path.join(HERE, "fonts", "FreeSansBold.ttf")
SIZES = {"square": (1080, 1080), "portrait": (1080, 1350), "story": (1080, 1920), "landscape": (1920, 1080), "link": (1200, 628), "a4": (1240, 1754)}


def font(size, bold=False):
    try:
        return ImageFont.truetype(FONT_B if bold else FONT, size, layout_engine=ImageFont.Layout.RAQM)
    except Exception:  # noqa: BLE001 — raqm missing: basic layout
        return ImageFont.truetype(FONT_B if bold else FONT, size)


def b64img(data):
    img = Image.open(io.BytesIO(base64.b64decode(data)))
    img = ImageOps.exif_transpose(img)
    return img.convert("RGBA")


def to_b64(img, fmt="PNG"):
    b = io.BytesIO()
    if fmt == "JPEG":
        img = img.convert("RGB")
    img.save(b, format=fmt, optimize=True, **({"quality": 88} if fmt == "JPEG" else {}))
    return base64.b64encode(b.getvalue()).decode()


def hex_rgb(h, default=(163, 240, 96)):
    try:
        h = h.lstrip("#")
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    except Exception:  # noqa: BLE001
        return default


def wrap(draw, text, fnt, width):
    words, lines, cur = str(text).split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=fnt) <= width:
            cur = t
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def text_block(img, text, pos="bottom", size=None, color="#ffffff", bg="#00000099", bold=True):
    W, H = img.size
    size = int(size or max(28, W / 18))
    d = ImageDraw.Draw(img)
    f = font(size, bold)
    lines = wrap(d, text, f, W * 0.86)
    lh = int(size * 1.3)
    bh = lh * len(lines) + size
    y0 = {"top": int(H * 0.05), "center": (H - bh) // 2, "bottom": H - bh - int(H * 0.05)}.get(pos, H - bh - int(H * 0.05))
    if bg:
        over = Image.new("RGBA", img.size, (0, 0, 0, 0))
        od = ImageDraw.Draw(over)
        c = hex_rgb(bg[:7], (0, 0, 0))
        a = int(bg[7:9], 16) if len(bg) >= 9 else 150
        od.rounded_rectangle([W * 0.04, y0 - size * 0.4, W * 0.96, y0 + bh - size * 0.4], radius=int(size * 0.5), fill=(*c, a))
        img.alpha_composite(over)
        d = ImageDraw.Draw(img)
    for i, ln in enumerate(lines):
        tw = d.textlength(ln, font=f)
        d.text(((W - tw) / 2, y0 + i * lh), ln, font=f, fill=hex_rgb(color, (255, 255, 255)))
    return img


def place_logo(img, logo, pos="top-right", scale=0.18):
    W, H = img.size
    lw = int(W * scale)
    logo = logo.copy()
    logo.thumbnail((lw, lw))
    m = int(W * 0.04)
    x = m if "left" in pos else (W - logo.width) // 2 if "center" in pos else W - logo.width - m
    y = m if "top" in pos else H - logo.height - m
    img.alpha_composite(logo, (x, y))
    return img


def crop_aspect(img, ratio):
    W, H = img.size
    a, b = [float(x) for x in str(ratio).split(":")]
    target = a / b
    if W / H > target:
        nw = int(H * target)
        return img.crop(((W - nw) // 2, 0, (W - nw) // 2 + nw, H))
    nh = int(W / target)
    return img.crop((0, (H - nh) // 2, W, (H - nh) // 2 + nh))


def remove_bg(img, tolerance=40):
    import numpy as np
    from scipy import ndimage
    a = np.array(img.convert("RGBA")).astype(int)
    border = np.concatenate([a[0, :, :3], a[-1, :, :3], a[:, 0, :3], a[:, -1, :3]])
    bgc = np.median(border, axis=0)
    dist = np.sqrt(((a[:, :, :3] - bgc) ** 2).sum(axis=2))
    near = dist < tolerance
    lab, _ = ndimage.label(near)
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    mask = np.isin(lab, list(edge))
    alpha = np.where(mask, 0, a[:, :, 3])
    a[:, :, 3] = alpha
    return Image.fromarray(a.astype("uint8"), "RGBA")


def edit_image(b):
    img = b64img(b["image"])
    logo = b64img(b["logo"]) if b.get("logo") else None
    for op in b.get("ops", []):
        k = op.get("op")
        if k == "brightness":
            img = ImageEnhance.Brightness(img).enhance(float(op.get("factor", 1.2)))
        elif k == "contrast":
            img = ImageEnhance.Contrast(img).enhance(float(op.get("factor", 1.2)))
        elif k == "saturation":
            img = ImageEnhance.Color(img).enhance(float(op.get("factor", 1.3)))
        elif k == "sharpen":
            img = img.filter(ImageFilter.UnsharpMask(radius=2, percent=120))
        elif k == "blur":
            img = img.filter(ImageFilter.GaussianBlur(float(op.get("radius", 4))))
        elif k == "grayscale":
            img = ImageOps.grayscale(img).convert("RGBA")
        elif k == "rotate":
            img = img.rotate(-float(op.get("degrees", 90)), expand=True)
        elif k == "flip":
            img = ImageOps.mirror(img) if op.get("direction", "horizontal") == "horizontal" else ImageOps.flip(img)
        elif k == "crop":
            if op.get("aspect"):
                img = crop_aspect(img, op["aspect"])
            else:
                img = img.crop((int(op["x"]), int(op["y"]), int(op["x"]) + int(op["w"]), int(op["y"]) + int(op["h"])))
        elif k == "resize":
            w, h = int(op.get("width", 0)), int(op.get("height", 0))
            if w and h:
                img = ImageOps.fit(img, (w, h), Image.LANCZOS)
            elif w or h:
                r = (w / img.width) if w else (h / img.height)
                img = img.resize((max(1, int(img.width * r)), max(1, int(img.height * r))), Image.LANCZOS)
        elif k == "text":
            img = text_block(img, op.get("text", ""), op.get("position", "bottom"), op.get("size"), op.get("color", "#ffffff"), op.get("background", "#00000099"))
        elif k == "logo" and logo is not None:
            img = place_logo(img, logo, op.get("position", "top-right"), float(op.get("scale", 0.18)))
        elif k == "remove_bg":
            img = remove_bg(img, int(op.get("tolerance", 40)))
        elif k == "filter":
            kind = op.get("kind", "warm")
            r, g, bb, a = img.split()
            if kind == "warm":
                r = r.point(lambda x: min(255, int(x * 1.08)))
                bb = bb.point(lambda x: int(x * 0.92))
            elif kind == "cool":
                bb = bb.point(lambda x: min(255, int(x * 1.08)))
                r = r.point(lambda x: int(x * 0.92))
            img = Image.merge("RGBA", (r, g, bb, a))
            if kind == "vintage":
                img = ImageEnhance.Color(img).enhance(0.6)
                img = ImageEnhance.Contrast(img).enhance(0.9)
        elif k == "border":
            w = int(op.get("width", max(8, img.width // 60)))
            img = ImageOps.expand(img, border=w, fill=(*hex_rgb(op.get("color", "#a3f060")), 255))
    fmt = "PNG" if b.get("format", "png") == "png" else "JPEG"
    return {"image": to_b64(img, fmt), "width": img.width, "height": img.height, "format": fmt.lower()}


# ----------------------------------------------------------------------------- posters
def poster(b):
    W, H = SIZES.get(b.get("size", "square"), SIZES["square"])
    brand = hex_rgb(b.get("brand", "#a3f060"))
    dark = hex_rgb(b.get("dark", "#062b26"), (6, 43, 38))
    img = Image.new("RGBA", (W, H), (*dark, 255))
    if b.get("background"):
        bg = ImageOps.fit(b64img(b["background"]), (W, H), Image.LANCZOS)
        img.alpha_composite(bg)
        shade = Image.new("RGBA", (W, H), (*dark, 170))
        img.alpha_composite(shade)
    else:  # soft brand glow
        g = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(g)
        gd.ellipse([W * 0.45, -H * 0.25, W * 1.4, H * 0.55], fill=(*brand, 60))
        gd.ellipse([-W * 0.4, H * 0.6, W * 0.5, H * 1.3], fill=(*brand, 35))
        img.alpha_composite(g.filter(ImageFilter.GaussianBlur(W // 10)))
    d = ImageDraw.Draw(img)
    m = int(W * 0.08)
    y = int(H * 0.12)
    if b.get("kicker"):
        f = font(int(W * 0.035), True)
        d.text((m, y), b["kicker"].upper(), font=f, fill=(*brand, 255))
        y += int(W * 0.06)
    ft = font(int(W * (0.085 if H >= W else 0.06)), True)
    for ln in wrap(d, b.get("title", ""), ft, W - 2 * m):
        d.text((m, y), ln, font=ft, fill=(255, 255, 255, 255))
        y += int(ft.size * 1.15)
    if b.get("subtitle"):
        y += int(W * 0.02)
        fs = font(int(W * 0.038))
        for ln in wrap(d, b["subtitle"], fs, W - 2 * m):
            d.text((m, y), ln, font=fs, fill=(220, 235, 230, 255))
            y += int(fs.size * 1.35)
    stats = b.get("stats", [])[:4]
    if stats:
        y = max(y + int(H * 0.05), int(H * 0.5))
        cols = 2 if len(stats) > 1 else 1
        cw = (W - 2 * m - (cols - 1) * m // 2) / cols
        ch = int(H * 0.16)
        for i, s in enumerate(stats):
            cx = m + (i % cols) * (cw + m // 2)
            cy = y + (i // cols) * (ch + m // 3)
            box = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ImageDraw.Draw(box).rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=int(W * 0.025), fill=(255, 255, 255, 28), outline=(*brand, 120), width=2)
            img.alpha_composite(box)
            d = ImageDraw.Draw(img)
            fv = font(int(W * 0.07), True)
            d.text((cx + W * 0.03, cy + ch * 0.12), str(s.get("value", "")), font=fv, fill=(*brand, 255))
            fl = font(int(W * 0.03))
            d.text((cx + W * 0.03, cy + ch * 0.62), str(s.get("label", ""))[:40], font=fl, fill=(230, 240, 236, 255))
    if b.get("footer"):
        ff = font(int(W * 0.03), True)
        d.text((m, H - m - ff.size), b["footer"], font=ff, fill=(255, 255, 255, 230))
    if b.get("logo"):
        img = place_logo(img, b64img(b["logo"]), "bottom-right", 0.2)
    return {"image": to_b64(img), "width": W, "height": H, "format": "png"}


# ----------------------------------------------------------------------------- charts
def chart_png(ch, brand="#a3f060", width=7, height=3.6):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams["font.family"] = "FreeSans"
    from matplotlib import font_manager
    try:
        font_manager.fontManager.addfont(FONT)
        font_manager.fontManager.addfont(FONT_B)
    except Exception:  # noqa: BLE001
        pass
    fig, ax = plt.subplots(figsize=(width, height), dpi=160)
    labels = [str(x) for x in ch.get("labels", [])]
    series = ch.get("series", [])
    palette = [brand, "#1f6fb8", "#c43d3d", "#b06d00", "#7a4cc7"]
    kind = ch.get("type", "bar")
    if kind == "pie" and series:
        ax.pie(series[0]["values"], labels=labels, colors=palette * 4, autopct="%1.0f%%", textprops={"fontsize": 8})
    else:
        n = max(1, len(series))
        for i, s in enumerate(series):
            vals = s.get("values", [])
            if kind == "line":
                ax.plot(labels, vals, marker="o", color=palette[i % 5], label=s.get("name", ""), linewidth=2)
            else:
                xs = [k + (i - (n - 1) / 2) * (0.8 / n) for k in range(len(labels))]
                ax.bar(xs, vals, width=0.8 / n, color=palette[i % 5], label=s.get("name", ""))
        ax.set_xticks(range(len(labels)))
        ax.set_xticklabels(labels, fontsize=7, rotation=30 if len(labels) > 6 else 0)
        ax.spines[["top", "right"]].set_visible(False)
        ax.grid(axis="y", alpha=0.25)
        if any(s.get("name") for s in series):
            ax.legend(fontsize=7, frameon=False)
    if ch.get("title"):
        ax.set_title(ch["title"], fontsize=10)
    fig.tight_layout()
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    return buf.getvalue()


def qr_png(matrix, px=6):
    n = len(matrix) + 8
    img = Image.new("L", (n * px, n * px), 255)
    d = ImageDraw.Draw(img)
    for y, row in enumerate(matrix):
        for x, on in enumerate(row):
            if on:
                d.rectangle([(x + 4) * px, (y + 4) * px, (x + 5) * px - 1, (y + 5) * px - 1], fill=0)
    b = io.BytesIO()
    img.save(b, format="PNG")
    return b.getvalue()


# ----------------------------------------------------------------------------- documents
def make_docx(spec):
    from docx import Document
    from docx.shared import Pt, RGBColor, Inches
    doc = Document()
    st = doc.styles["Normal"]
    st.font.name = "FreeSans"
    st.font.size = Pt(11)
    brand = hex_rgb(spec.get("brand", "#1d6b3c"), (29, 107, 60))
    if spec.get("logo"):
        doc.add_picture(io.BytesIO(base64.b64decode(spec["logo"])), width=Inches(1.4))
    h = doc.add_heading(spec.get("title", ""), level=0)
    for r in h.runs:
        r.font.color.rgb = RGBColor(*brand)
    if spec.get("subtitle"):
        p = doc.add_paragraph(spec["subtitle"])
        p.runs[0].italic = True
    for sec in spec.get("sections", []):
        if sec.get("heading"):
            doc.add_heading(sec["heading"], level=1)
        for para in sec.get("paragraphs", []):
            doc.add_paragraph(str(para))
        for bl in sec.get("bullets", []):
            doc.add_paragraph(str(bl), style="List Bullet")
        t = sec.get("table")
        if t and t.get("columns"):
            tb = doc.add_table(rows=1, cols=len(t["columns"]))
            tb.style = "Light Grid Accent 1"
            for i, c in enumerate(t["columns"]):
                tb.rows[0].cells[i].text = str(c)
            for row in t.get("rows", []):
                cells = tb.add_row().cells
                for i, val in enumerate(row[: len(t["columns"])]):
                    cells[i].text = str(val)
        if sec.get("chart"):
            doc.add_picture(io.BytesIO(chart_png(sec["chart"], spec.get("brand", "#1d6b3c"))), width=Inches(6))
        if sec.get("qr"):
            doc.add_picture(io.BytesIO(qr_png(sec["qr"])), width=Inches(1.3))
    if spec.get("footer"):
        sec = doc.sections[0]
        sec.footer.paragraphs[0].text = spec["footer"]
    b = io.BytesIO()
    doc.save(b)
    return b.getvalue()


def make_pdf(spec):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import cm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Image as RLImage, ListFlowable, ListItem, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    try:
        pdfmetrics.registerFont(TTFont("FreeSans", FONT))
        pdfmetrics.registerFont(TTFont("FreeSansBold", FONT_B))
    except Exception:  # noqa: BLE001
        pass
    brand = colors.HexColor(spec.get("brand", "#1d6b3c"))
    ss = getSampleStyleSheet()
    body = ParagraphStyle("b", parent=ss["Normal"], fontName="FreeSans", fontSize=10.5, leading=15)
    h0 = ParagraphStyle("h0", parent=body, fontName="FreeSansBold", fontSize=22, leading=27, textColor=brand, spaceAfter=6)
    h1 = ParagraphStyle("h1", parent=body, fontName="FreeSansBold", fontSize=14, leading=18, textColor=brand, spaceBefore=10, spaceAfter=4)
    sub = ParagraphStyle("s", parent=body, textColor=colors.HexColor("#4f6e66"))
    esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")  # noqa: E731
    try:  # with uharfbuzz installed ReportLab shapes Indic scripts itself
        import uharfbuzz  # noqa: F401
        import reportlab.rl_config as rlc
        rlc.shapedText = 1
        shaped = True
    except Exception:  # noqa: BLE001
        shaped = False
    import re as _re

    def para(text, style, size=None):
        """Devanagari without a shaping engine is drawn as a crisp image (Pillow + Raqm shapes it correctly)."""
        if shaped or not _re.search("[\u0900-\u097F]", str(text)):
            return Paragraph(esc(text), style)
        px = int((size or style.fontSize) * 150 / 72)
        f = font(px, style.fontName.endswith("Bold"))
        d0 = ImageDraw.Draw(Image.new("RGB", (10, 10)))
        width = int(17 * 150 / 2.54)
        lines = wrap(d0, str(text), f, width)
        lh = int(px * 1.45)
        im = Image.new("RGBA", (width, lh * len(lines) + 4), (255, 255, 255, 0))
        dd = ImageDraw.Draw(im)
        col = style.textColor.hexval()[2:] if hasattr(style.textColor, "hexval") else "000000"
        for i, ln in enumerate(lines):
            dd.text((0, i * lh), ln, font=f, fill=hex_rgb(col, (20, 20, 20)))
        bio = io.BytesIO()
        im.save(bio, format="PNG")
        bio.seek(0)
        return RLImage(bio, width=17 * cm, height=17 * cm * im.height / width, hAlign="LEFT")
    story = []
    if spec.get("logo"):
        story.append(RLImage(io.BytesIO(base64.b64decode(spec["logo"])), width=3.2 * cm, height=3.2 * cm, kind="proportional"))
    story.append(para(spec.get("title", ""), h0))
    if spec.get("subtitle"):
        story.append(para(spec["subtitle"], sub))
    for sec in spec.get("sections", []):
        if sec.get("heading"):
            story.append(para(sec["heading"], h1))
        for ptxt in sec.get("paragraphs", []):
            story.append(para(ptxt, body))
            story.append(Spacer(1, 4))
        if sec.get("bullets"):
            story.append(ListFlowable([ListItem(para(x, body)) for x in sec["bullets"]], bulletType="bullet", leftIndent=14))
        t = sec.get("table")
        if t and t.get("columns"):
            cw = 17 * cm / len(t["columns"])
            cell = lambda x, st: Paragraph(esc(x), st) if shaped or not _re.search("[\u0900-\u097F]", str(x)) else para(x, st)  # noqa: E731
            data = [[cell(c, ParagraphStyle("th", parent=body, fontName="FreeSansBold")) for c in t["columns"]]] + [[cell(x, body) for x in r[: len(t["columns"])]] for r in t.get("rows", [])]
            tb = Table(data, repeatRows=1, colWidths=[cw] * len(t["columns"]))
            tb.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8f1ee")), ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#b9cbc5")), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
            story.append(Spacer(1, 4))
            story.append(tb)
        if sec.get("chart"):
            story.append(Spacer(1, 6))
            story.append(RLImage(io.BytesIO(chart_png(sec["chart"], spec.get("brand", "#1d6b3c"))), width=16 * cm, height=8.2 * cm))
        if sec.get("qr"):
            story.append(RLImage(io.BytesIO(qr_png(sec["qr"])), width=3 * cm, height=3 * cm))
    footer = spec.get("footer", "")

    def on_page(c, d):
        c.setFont("FreeSans", 8)
        c.setFillColor(colors.HexColor("#7d968f"))
        c.drawString(2 * cm, 1.2 * cm, footer)
        c.drawRightString(A4[0] - 2 * cm, 1.2 * cm, str(d.page))
    b = io.BytesIO()
    SimpleDocTemplate(b, pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=1.8 * cm, bottomMargin=2 * cm, title=spec.get("title", "")).build(story, onFirstPage=on_page, onLaterPages=on_page)
    return b.getvalue()


def make_pptx(spec):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Emu, Inches, Pt
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    brand = RGBColor(*hex_rgb(spec.get("brand", "#a3f060")))
    dark = RGBColor(6, 43, 38)
    blank = prs.slide_layouts[6]

    def bg(slide, color):
        f = slide.background.fill
        f.solid()
        f.fore_color.rgb = color

    def tb(slide, x, y, w, h, text, size, bold=False, color=RGBColor(255, 255, 255)):
        box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = box.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        r = p.add_run()
        r.text = str(text)
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.color.rgb = color
        r.font.name = "FreeSans"
        return tf
    s = prs.slides.add_slide(blank)
    bg(s, dark)
    tb(s, 0.8, 2.3, 11.5, 1.6, spec.get("title", ""), 44, True)
    if spec.get("subtitle"):
        tb(s, 0.8, 3.9, 11.5, 1, spec["subtitle"], 20, False, RGBColor(200, 225, 218))
    bar = s.shapes.add_shape(1, Inches(0.8), Inches(2.0), Inches(1.6), Emu(60000))
    bar.fill.solid()
    bar.fill.fore_color.rgb = brand
    bar.line.fill.background()
    if spec.get("logo"):
        s.shapes.add_picture(io.BytesIO(base64.b64decode(spec["logo"])), Inches(11.2), Inches(0.5), height=Inches(1))
    for sec in spec.get("sections", []):
        s = prs.slides.add_slide(blank)
        bg(s, RGBColor(255, 255, 255))
        tb(s, 0.6, 0.35, 12, 0.9, sec.get("heading", ""), 30, True, dark)
        line = s.shapes.add_shape(1, Inches(0.6), Inches(1.2), Inches(1.2), Emu(45000))
        line.fill.solid()
        line.fill.fore_color.rgb = brand
        line.line.fill.background()
        has_visual = bool(sec.get("chart") or sec.get("table"))
        text_w = 5.8 if has_visual else 12
        y = 1.5
        items = [*(sec.get("paragraphs") or []), *(sec.get("bullets") or [])]
        if items:
            box = s.shapes.add_textbox(Inches(0.6), Inches(y), Inches(text_w), Inches(5.5))
            tf = box.text_frame
            tf.word_wrap = True
            for i, it in enumerate(items):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.text = ("• " if it in (sec.get("bullets") or []) else "") + str(it)
                p.font.size = Pt(18 if len(items) < 6 else 15)
                p.font.color.rgb = RGBColor(11, 42, 37)
                p.font.name = "FreeSans"
                p.space_after = Pt(8)
        if sec.get("chart"):
            s.shapes.add_picture(io.BytesIO(chart_png(sec["chart"], spec.get("brand", "#a3f060"), 6.4, 4.2)), Inches(6.7 if items else 2), Inches(1.6), width=Inches(6.2 if items else 9))
        elif sec.get("table") and sec["table"].get("columns"):
            t = sec["table"]
            rows = [t["columns"], *t.get("rows", [])][:12]
            shape = s.shapes.add_table(len(rows), len(t["columns"]), Inches(6.7 if items else 0.6), Inches(1.6), Inches(6.2 if items else 12), Inches(0.4 * len(rows)))
            for ri, row in enumerate(rows):
                for ci, val in enumerate(row[: len(t["columns"])]):
                    cell = shape.table.cell(ri, ci)
                    cell.text = str(val)
                    cell.text_frame.paragraphs[0].font.size = Pt(12)
        if sec.get("notes"):
            s.notes_slide.notes_text_frame.text = str(sec["notes"])
    b = io.BytesIO()
    prs.save(b)
    return b.getvalue()


def document(b):
    fmt = b.get("format", "pdf")
    spec = b.get("spec", {})
    data = make_docx(spec) if fmt == "docx" else make_pptx(spec) if fmt == "pptx" else make_pdf(spec)
    return {"data": base64.b64encode(data).decode(), "format": fmt, "size": len(data)}


# ----------------------------------------------------------------------------- animation (frames → FFmpeg)
def ease(t):
    return 1 - (1 - t) ** 3


def animation(b):
    if not shutil.which("ffmpeg"):
        raise ValueError("FFmpeg is not installed on the AI service")
    W, H = SIZES.get(b.get("size", "story"), SIZES["story"])
    fps, secs = int(b.get("fps", 30)), float(b.get("seconds", 8))
    brand = hex_rgb(b.get("brand", "#a3f060"))
    dark = hex_rgb(b.get("dark", "#062b26"), (6, 43, 38))
    stats = b.get("stats", [])[:4]
    bars = b.get("bars") or {}
    logo = b64img(b["logo"]) if b.get("logo") else None
    total = int(fps * secs)
    tmp = tempfile.mkdtemp(prefix="wl-anim-")
    try:
        ft = font(int(W * 0.07), True)
        fs = font(int(W * 0.036))
        fv = font(int(W * 0.1), True)
        fl = font(int(W * 0.034))
        for i in range(total):
            t = i / max(1, total - 1)
            img = Image.new("RGB", (W, H), dark)
            d = ImageDraw.Draw(img)
            # moving glow
            gx = W * (0.3 + 0.4 * t)
            glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ImageDraw.Draw(glow).ellipse([gx - W * 0.6, -H * 0.2, gx + W * 0.6, H * 0.5], fill=(*brand, 45))
            img.paste(glow.filter(ImageFilter.GaussianBlur(W // 12)), (0, 0), glow.filter(ImageFilter.GaussianBlur(W // 12)))
            d = ImageDraw.Draw(img)
            m = int(W * 0.08)
            a = min(1, t * 4)
            y = int(H * 0.1 + (1 - ease(a)) * 40)
            for ln in wrap(d, b.get("title", ""), ft, W - 2 * m):
                d.text((m, y), ln, font=ft, fill=tuple(int(c * a + dark[k] * (1 - a)) for k, c in enumerate((255, 255, 255))))
                y += int(ft.size * 1.15)
            if b.get("subtitle"):
                for ln in wrap(d, b["subtitle"], fs, W - 2 * m):
                    d.text((m, y + 10), ln, font=fs, fill=(200, 225, 218))
                    y += int(fs.size * 1.35)
            y += int(H * 0.05)
            for k, s in enumerate(stats):
                st = max(0, min(1, (t - 0.12 - k * 0.08) / 0.45))
                val = float(s.get("value", 0) or 0)
                shown = val * ease(st)
                txt = f"{shown:,.0f}" if val >= 10 or val == int(val) else f"{shown:.1f}"
                d.text((m, y), txt + str(s.get("suffix", "")), font=fv, fill=brand)
                d.text((m, y + int(fv.size * 1.05)), str(s.get("label", "")), font=fl, fill=(230, 240, 236))
                y += int(fv.size * 1.05 + fl.size * 2)
            if bars.get("values"):
                vals = [float(x or 0) for x in bars["values"]][:10]
                labs = [str(x) for x in bars.get("labels", [])][:10]
                mx = max(vals) or 1
                top = max(y, int(H * 0.55)) if H > W else max(y, int(H * 0.45))
                bh = (H - top - m * 1.6) / max(1, len(vals))
                fb = font(int(min(bh * 0.45, W * 0.03)))
                for k, val in enumerate(vals):
                    p = ease(max(0, min(1, (t - 0.2 - k * 0.04) / 0.5)))
                    yy = top + k * bh
                    lw = int((W - 2 * m) * 0.3)
                    d.text((m, yy + bh * 0.15), labs[k] if k < len(labs) else "", font=fb, fill=(230, 240, 236))
                    d.rounded_rectangle([m + lw, yy + bh * 0.15, m + lw + (W - 2 * m - lw) * 0.85 * (val / mx) * p + 4, yy + bh * 0.8], radius=6, fill=brand)
                    d.text((m + lw + (W - 2 * m - lw) * 0.85 * (val / mx) * p + 12, yy + bh * 0.15), f"{val * p:,.0f}", font=fb, fill=(255, 255, 255))
            if b.get("footer"):
                ff = font(int(W * 0.03), True)
                d.text((m, H - m - ff.size), b["footer"], font=ff, fill=(255, 255, 255))
            if logo is not None:
                lg = logo.copy()
                lg.thumbnail((int(W * 0.2), int(W * 0.2)))
                img.paste(lg, (W - lg.width - m, H - lg.height - m), lg)
            img.save(os.path.join(tmp, f"f{i:05d}.png"))
        out = os.path.join(tmp, "out.mp4")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-i", os.path.join(tmp, "f%05d.png"), "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], check=True, timeout=300)
        with open(out, "rb") as fh:
            data = fh.read()
        return {"data": base64.b64encode(data).decode(), "format": "mp4", "width": W, "height": H, "seconds": secs}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ----------------------------------------------------------------------------- OCR and Excel import
def ocr(b):
    if not shutil.which("tesseract"):
        raise ValueError("Text reading (Tesseract OCR) is not installed on the AI service")
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
        b64img(b["image"]).convert("RGB").save(f, format="PNG")
        path = f.name
    try:
        langs = b.get("lang", "eng+hin")
        r = subprocess.run(["tesseract", path, "-", "-l", langs], capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            r = subprocess.run(["tesseract", path, "-", "-l", "eng"], capture_output=True, text=True, timeout=60)
        return {"text": r.stdout.strip()}
    finally:
        os.unlink(path)


def xlsx_rows(b):
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(base64.b64decode(b["data"])), read_only=True, data_only=True)
    ws = wb.worksheets[0]
    rows = []
    for row in ws.iter_rows(values_only=True):
        rows.append(["" if c is None else (c.isoformat()[:10] if hasattr(c, "isoformat") else c) for c in row])
        if len(rows) > 20000:
            break
    return {"rows": rows}


# ---------------------------------------------------------------- v1.09: remove text from a photo
# Boxes are fractions of the image (x, y, w, h in 0..1), so the browser can draw them at any size.
# Finding text uses Tesseract OCR; it only SUGGESTS boxes and the administrator checks them, because
# OCR misses stylised text and sometimes marks things that are not text.
# Filling uses OpenCV inpainting (Telea). It works well for captions and watermarks over plain or
# blurred backgrounds; big headlines, buttons or cards drawn into a design leave visible smudges.

def text_boxes(b):
    import csv, re
    if not shutil.which("tesseract"):
        raise ValueError("Finding text needs Tesseract OCR on the AI service computer. You can still draw the boxes by hand.")
    img = b64img(b["image"]).convert("L")
    w, h = img.size
    big = img.resize((w * 2, h * 2), Image.BICUBIC)
    lines = {}
    for inv in (False, True):
        src = ImageOps.invert(big) if inv else big
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
            src.save(f, format="PNG"); path = f.name
        try:
            r = subprocess.run(["tesseract", path, "-", "-l", "eng", "--psm", "11", "tsv"], capture_output=True, text=True, timeout=90)
        finally:
            os.unlink(path)
        for row in csv.DictReader(io.StringIO(r.stdout), delimiter="\t", quoting=csv.QUOTE_NONE):
            t = (row.get("text") or "").strip()
            try:
                conf = float(row.get("conf") or -1)
            except ValueError:
                continue
            if row.get("level") != "5" or conf < 60 or len(re.sub(r"[^A-Za-z0-9]", "", t)) < 2:
                continue
            x, y, bw, bh = (int(row[k]) / 2 for k in ("left", "top", "width", "height"))
            if bh > h * 0.15 or bw > w * 0.6:
                continue
            key = (inv, row["block_num"], row["par_num"], row["line_num"])
            lines.setdefault(key, []).append((x, y, x + bw, y + bh, t))
    boxes = []
    for words in lines.values():
        x0, y0 = min(a[0] for a in words), min(a[1] for a in words)
        x1, y1 = max(a[2] for a in words), max(a[3] for a in words)
        pad = max(4, (y1 - y0) * 0.35)
        boxes.append({"x": max(0, x0 - pad) / w, "y": max(0, y0 - pad) / h, "w": min(w, x1 + pad) / w - max(0, x0 - pad) / w,
                      "h": min(h, y1 + pad) / h - max(0, y0 - pad) / h, "text": " ".join(a[4] for a in words)})
    # the normal and the inverted pass often find the same line: join boxes that overlap
    merged = []
    for bx in sorted(boxes, key=lambda z: -z["w"] * z["h"]):
        for m in merged:
            ix = max(0, min(m["x"] + m["w"], bx["x"] + bx["w"]) - max(m["x"], bx["x"]))
            iy = max(0, min(m["y"] + m["h"], bx["y"] + bx["h"]) - max(m["y"], bx["y"]))
            if ix * iy > 0.3 * min(m["w"] * m["h"], bx["w"] * bx["h"]):
                x0, y0 = min(m["x"], bx["x"]), min(m["y"], bx["y"])
                m["w"], m["h"] = max(m["x"] + m["w"], bx["x"] + bx["w"]) - x0, max(m["y"] + m["h"], bx["y"] + bx["h"]) - y0
                m["x"], m["y"] = x0, y0
                break
        else:
            merged.append(dict(bx))
    return {"boxes": merged, "width": w, "height": h}


def remove_text(b):
    try:
        import cv2
        import numpy as np
    except ImportError:
        raise ValueError("Removing text needs OpenCV on the AI service. Run  npm run setup-ai  once, then restart.")
    img = b64img(b["image"]).convert("RGB")
    w, h = img.size
    arr = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)
    mask = np.zeros((h, w), np.uint8)
    boxes = b.get("boxes") or []
    if not boxes or len(boxes) > 60:
        raise ValueError("Mark between 1 and 60 areas")
    for bx in boxes:
        x0, y0 = int(max(0, float(bx["x"])) * w), int(max(0, float(bx["y"])) * h)
        x1, y1 = int(min(1, float(bx["x"]) + float(bx["w"])) * w), int(min(1, float(bx["y"]) + float(bx["h"])) * h)
        if x1 > x0 and y1 > y0:
            mask[y0:y1, x0:x1] = 255
    share = float(mask.mean() / 255)
    if share > 0.35:
        raise ValueError("The marked areas cover more than a third of the photo; the result would be a smudge. Use a different photo.")
    out = cv2.inpaint(arr, mask, max(5, min(15, int(min(w, h) / 90))), cv2.INPAINT_TELEA)
    res = Image.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB))
    buf = io.BytesIO()
    res.save(buf, format="WEBP", quality=88)
    return {"image": base64.b64encode(buf.getvalue()).decode(), "format": "webp", "covered": round(share, 3)}
