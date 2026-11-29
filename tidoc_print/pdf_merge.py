"""PDF 拼接与付款截图转 PDF（设计文档第 9 节）。

- merge_pdfs：把多个 PDF（发票 / 查验单）拼成一份。
- merge_pdf_groups：按条目连续拼接材料，并按条目标记页码。
- images_to_pdf：把付款截图（jpg/png）按横版 A4、每页两张拼接。
- 页面信息标注：只保留份数 / 页码编号，减少遮挡。
"""

from __future__ import annotations

import io
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from PIL import Image
from reportlab import rl_config
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

from .protocol import PAGE_LAYOUTS

# reportlab 默认把图片和页面流再套一层 ASCII85：生成慢、占内存、文件还大约四分之一，
# 而 PDF 本来就支持二进制流（pypdf 合并时也是这样写的）。
rl_config.useA85 = 0

# 注册一个内置 CJK 字体，保证中文标注不乱码（无需外部字体文件）
_CJK_FONT = "STSong-Light"
try:
    pdfmetrics.registerFont(UnicodeCIDFont(_CJK_FONT))
    _FONT_OK = True
except Exception:
    _FONT_OK = False


def _footer_text(batch_note: str, text: str) -> str:
    batch_note = (batch_note or "").strip()
    return f"{batch_note}  {text}" if batch_note else text


def _draw_label(c, text: str, anchor_x: float, baseline_y: float,
                font_size: float = 11, align: str = "right") -> None:
    """在锚点处画标注：先铺白色不透明底框盖住底层内容，再写字。
    align="right" 时 anchor_x 为右边界；align="center" 时 anchor_x 为水平中心。"""
    font = _CJK_FONT if _FONT_OK else "Helvetica"
    text_w = pdfmetrics.stringWidth(text, font, font_size)
    pad_x, pad_y = 2.2 * mm, 1.4 * mm
    box_x = anchor_x - text_w / 2 - pad_x if align == "center" else anchor_x - text_w - pad_x
    box_y = baseline_y - pad_y
    box_w = text_w + 2 * pad_x
    box_h = font_size + 2 * pad_y
    # 白底框：遮住底层单据原有内容，避免叠字重影
    c.setFillColorRGB(1, 1, 1)
    c.rect(box_x, box_y, box_w, box_h, stroke=0, fill=1)
    c.setFont(font, font_size)
    c.setFillColorRGB(0.1, 0.1, 0.1)
    if align == "center":
        c.drawCentredString(anchor_x, baseline_y, text)
    else:
        c.drawRightString(anchor_x, baseline_y, text)


def _annotation_overlay(text: str, pagesize=A4, *, baseline_mm: float = 7.0, font_size: float = 11.0) -> PdfReader:
    """生成一张只含标注文字的叠加页：右下角带白底框。"""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=pagesize)
    width, _ = pagesize
    _draw_label(c, text, width - 10 * mm, baseline_mm * mm, font_size=font_size)
    c.save()
    buf.seek(0)
    return PdfReader(buf)


def merge_pdfs(pdf_paths: list[str | Path], out_path: str | Path,
               annotations: list[str] | None = None,
               numbered: bool = False,
               batch_note: str = "") -> Path:
    """把多个 PDF 拼成一份。numbered=True 时每页右下角标「第 N 份-P/T」。"""
    writer = PdfWriter()
    for idx, pdf_path in enumerate(pdf_paths):
        reader = PdfReader(str(pdf_path))
        note = annotations[idx] if annotations and idx < len(annotations) else ""
        total_pages = len(reader.pages)
        for page_idx, page in enumerate(reader.pages, start=1):
            # 先把页加进 writer，再对 writer 内的页做叠加（pypdf 推荐做法，避免不可靠）
            added = writer.add_page(page)
            label = _footer_text(batch_note, f"No.{idx + 1}-{page_idx}/{total_pages}") if numbered else note
            if label:
                box = added.mediabox
                overlay = _annotation_overlay(label, (float(box.width), float(box.height)))
                added.merge_page(overlay.pages[0])
    out_path = Path(out_path)
    with out_path.open("wb") as f:
        writer.write(f)
    return out_path


def merge_pdf_groups(pdf_groups: list[list[str | Path]], out_path: str | Path,
                     numbered: bool = True, batch_note: str = "") -> Path:
    """按组连续拼接 PDF；每组对应一个条目，编号不会被材料类型打断。"""
    writer = PdfWriter()
    for group_idx, pdf_paths in enumerate(pdf_groups, start=1):
        readers = [PdfReader(str(path)) for path in pdf_paths]
        total_pages = sum(len(reader.pages) for reader in readers)
        page_idx = 0
        for reader in readers:
            for page in reader.pages:
                page_idx += 1
                added = writer.add_page(page)
                if numbered:
                    box = added.mediabox
                    label = _footer_text(batch_note, f"No.{group_idx}-{page_idx}/{total_pages}")
                    overlay = _annotation_overlay(label, (float(box.width), float(box.height)))
                    added.merge_page(overlay.pages[0])
    out_path = Path(out_path)
    with out_path.open("wb") as f:
        writer.write(f)
    return out_path


def _pdf_image(path: str | Path, im: Image.Image):
    """JPEG 原样嵌入，不解码也不重新压缩；其他格式转成 RGB 后直接交给 reportlab。

    以前每张图先编码成 PNG 再让 reportlab 解码，一张手机截图或 12 MP 照片要多出几百 MB 内存，
    生成的 PDF 也比原图大好几倍。reportlab 收到文件路径时才会直接嵌入 JPEG 数据；
    交给它 ImageReader 对象的话，它会为了算指纹先把整张图解码成 RGB。
    """
    from reportlab.lib.utils import ImageReader

    if (im.format == "JPEG" and im.mode in ("RGB", "L")
            and Path(path).suffix.lower() in (".jpg", ".jpeg") and _jpeg_embeddable(path)):
        return str(path)
    return ImageReader(im.convert("RGB"))


def _jpeg_embeddable(path: str | Path) -> bool:
    """reportlab 遇到不支持的 JPEG（如算术编码、12 位）时不报错，而是悄悄换成占位图，先自己试读一遍。"""
    from reportlab.pdfbase import pdfutils

    try:
        with open(path, "rb") as stream:
            pdfutils.readJPEGInfo(stream)
        return True
    except Exception:  # noqa: BLE001 - 任何读不懂的 JPEG 都改走转换流程
        return False


def images_to_pdf(image_paths: list[str | Path], out_path: str | Path,
                  annotations: list[str] | None = None,
                  batch_note: str = "", show_page_footer: bool = True,
                  orientation: str = "landscape", images_per_page: int = 2,
                  margin_mm: float = 10, cancel_check=None) -> Path:
    """把付款截图按横版 A4、每页两张拼成 PDF。"""
    writer = PdfWriter()
    if orientation not in ("portrait", "landscape", "auto") or images_per_page not in (1, 2, 4) or not 0 <= margin_mm <= 40:
        raise ValueError("不支持的图片布局")
    if orientation == "auto":
        with Image.open(image_paths[0]) as probe:
            orientation = "landscape" if probe.width > probe.height else "portrait"
    page_w, page_h = landscape(A4) if orientation == "landscape" else A4
    margin = margin_mm * mm
    gap = 8 * mm
    footer_h = 10 * mm
    cols = 2 if images_per_page == 4 or images_per_page == 2 and orientation == "landscape" else 1
    rows = images_per_page // cols
    slot_w = (page_w - 2 * margin - gap * (cols - 1)) / cols
    slot_h = (page_h - 2 * margin - footer_h - gap * (rows - 1)) / rows
    total_pages = (len(image_paths) + images_per_page - 1) // images_per_page
    for page_index, start in enumerate(range(0, len(image_paths), images_per_page), start=1):
        if cancel_check and cancel_check():
            raise RuntimeError("任务已取消")
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=(page_w, page_h))
        for offset, img_path in enumerate(image_paths[start:start + images_per_page]):
            idx = start + offset
            with Image.open(img_path) as im:
                iw, ih = im.size
                scale = min(slot_w / iw, slot_h / ih)
                draw_w, draw_h = iw * scale, ih * scale
                slot_x = margin + (offset % cols) * (slot_w + gap)
                slot_y = margin + footer_h + (rows - 1 - offset // cols) * (slot_h + gap)
                x = slot_x + (slot_w - draw_w) / 2
                y = slot_y + (slot_h - draw_h) / 2
                c.drawImage(_pdf_image(img_path, im), x, y, width=draw_w, height=draw_h)
            note = annotations[idx] if annotations and idx < len(annotations) else ""
            if note:
                _draw_label(c, note, slot_x + slot_w / 2, slot_y - 3 * mm,
                            font_size=10, align="center")
        if show_page_footer:
            _draw_label(c, _footer_text(batch_note, f"Page {page_index}/{total_pages}"),
                        page_w - margin, 6 * mm, font_size=10)
        c.save()
        buf.seek(0)
        for page in PdfReader(buf).pages:
            writer.add_page(page)
    out_path = Path(out_path)
    with out_path.open("wb") as f:
        writer.write(f)
    return out_path


def _collect_group_pages(paths, settings, cancel_check=None):
    page_groups = []
    for path, inspection in paths:
        if cancel_check and cancel_check():
            raise RuntimeError('任务已取消')
        reader = PdfReader(str(path))
        if inspection and settings.get('skip_blank_inspection_tails', False):
            from .blank_pages import inspection_pages
            pages = inspection_pages(reader, cancel_check=cancel_check)
        else:
            pages = list(reader.pages)
        page_groups.append(pages)
    return page_groups


def _impose_pages_on_sheets(writer, page_entries, page_layout, *, numbering=True, batch_note='', cancel_check=None):
    """Impose PDF pages onto A4 sheets in a 1-up, 2-up, or 4-up grid."""
    from math import ceil
    from pypdf import PageObject, Transformation

    orientation = 'portrait' if 'portrait' in page_layout else 'landscape'
    per_sheet = int(page_layout[-1])
    out_w, out_h = A4 if orientation == 'portrait' else landscape(A4)
    # 与 preserve 路径一致：只有开启编号时才画页脚（批次备注随编号一起出现）。
    has_footer = numbering not in (False, 'none')
    if per_sheet == 4 and orientation == 'landscape' and not has_footer:
        margin_x, margin_top, margin_bottom, gutter_x, gutter_y = 18.0, 22.0, 22.0, 14.0, 22.0
    else:
        margin_x, margin_top = 18.0, 18.0
        margin_bottom = 32.0 if has_footer else 18.0
        gutter_x, gutter_y = 14.0, 14.0
    if per_sheet == 1:
        cols, rows = 1, 1
    elif per_sheet == 2:
        cols, rows = (1, 2) if orientation == 'portrait' else (2, 1)
    else:
        cols, rows = 2, 2
    cell_w = (out_w - 2 * margin_x - (cols - 1) * gutter_x) / cols
    cell_h = (out_h - margin_top - margin_bottom - (rows - 1) * gutter_y) / rows
    total_sheets = max(1, ceil(len(page_entries) / per_sheet))
    for sheet_idx in range(1, total_sheets + 1):
        chunk = page_entries[(sheet_idx - 1) * per_sheet: sheet_idx * per_sheet]
        sheet = PageObject.create_blank_page(width=out_w, height=out_h)
        for slot, (page, _gidx, _pidx, _gcnt) in enumerate(chunk):
            if cancel_check and cancel_check():
                raise RuntimeError('任务已取消')
            col = slot % cols
            row = rows - 1 - (slot // cols)
            cx = margin_x + col * (cell_w + gutter_x)
            cy = margin_bottom + row * (cell_h + gutter_y)
            # 合并不会应用页面的 /Rotate；先转入内容，再按实际可见区域排版。
            if page.rotation:
                page = page.clone(writer)
                page.transfer_rotation_to_content()
            box = page.cropbox
            pw, ph = float(box.width), float(box.height)
            scale = min(cell_w / pw, cell_h / ph) if pw > 0 and ph > 0 else 1.0
            dx = cx + (cell_w - pw * scale) / 2 - float(box.left) * scale
            dy = cy + (cell_h - ph * scale) / 2 - float(box.bottom) * scale
            sheet.merge_transformed_page(page, Transformation().scale(scale, scale).translate(dx, dy))
        added = writer.add_page(sheet)
        if has_footer:
            if per_sheet == 1:
                _, group_index, index, count = chunk[0]
                label = (
                    f'No.{group_index}-{index}/{count}'
                    if numbering in (True, 'entry_page', 'no_entry_page')
                    else (f'Page {len(writer.pages)}' if numbering not in (False, 'none') else '')
                )
            else:
                first_g, last_g = chunk[0][1], chunk[-1][1]
                if numbering in (True, 'entry_page', 'no_entry_page'):
                    span = f'No.{first_g}' if first_g == last_g else f'No.{first_g}-{last_g}'
                    label = f'{span} ({sheet_idx}/{total_sheets})'
                elif numbering not in (False, 'none'):
                    label = f'Page {sheet_idx}/{total_sheets}'
                else:
                    label = ''
            footer = _footer_text(batch_note, label)
            if footer:
                added.merge_page(_annotation_overlay(footer, (out_w, out_h), baseline_mm=5.5, font_size=10).pages[0])


def render_pdf_bundle(context, output, resources, resources_root, out_path, cancel_check=None):
    """All selected roles are rendered; unsupported resources are never silently skipped."""
    from pathlib import PurePosixPath
    from tempfile import TemporaryDirectory
    settings = output.get('pdf') or {}
    roles = settings.get('roles') or settings.get('include_roles') or ['invoice', 'payment_screenshot', 'inspection_pdf']
    order = settings.get('content_order',settings.get('order', 'entry'))
    role_order = settings.get('role_order') or roles
    role_order = list(dict.fromkeys(role_order + roles))
    root = Path(resources_root).resolve()
    selected = []
    for resource in resources:
        if resource.get('role_id') not in roles:
            continue
        relative = PurePosixPath(resource['path'])
        path = root.joinpath(*relative.parts).resolve()
        if relative.is_absolute() or '..' in relative.parts or not path.is_relative_to(root) or not path.is_file():
            raise ValueError('材料资源缺失或路径不安全')
        if path.suffix.lower() not in ('.pdf', '.png', '.jpg', '.jpeg'):
            # XML supplies invoice facts, but has no printable face.
            if resource.get('role_id') == 'invoice' and path.suffix.lower() == '.xml':
                continue
            raise ValueError('此材料不能转换为 PDF，请使用附件整理包')
        selected.append((resource, path))
    if not selected:
        raise ValueError('没有可打印的材料')
    with TemporaryDirectory(prefix='tidoc-materials-') as tmp:
        groups = []
        entry_ids = [entry['id'] for entry in context['entries']]
        keys = [(entry_id, None) for entry_id in entry_ids] if order == 'entry' else [(None, role) for role in role_order]
        if order not in ('entry', 'role'):
            raise ValueError('不支持的材料排序')
        for group_index, (entry_id, role_id) in enumerate(keys,1):
            group = [(r,p) for r,p in selected if (entry_id is None or r.get('entry_id') == entry_id) and (role_id is None or r.get('role_id') == role_id)]
            if order == 'entry':
                group.sort(key=lambda pair: role_order.index(pair[0]['role_id']) if pair[0]['role_id'] in role_order else len(role_order))
            paths = []
            pending = []
            def flush():
                if pending:
                    dest = Path(tmp) / f'images-{group_index}-{len(paths)}.pdf'
                    layout = settings.get('image_layout', '')
                    orientation = settings.get('orientation') or ('portrait' if 'portrait' in layout else 'landscape')
                    per_page = settings.get('images_per_page') or (int(layout[-1]) if layout and layout[-1] in '124' else 2)
                    images_to_pdf(pending, dest, show_page_footer=False, orientation=orientation, images_per_page=per_page, margin_mm=settings.get('margin_mm',10), cancel_check=cancel_check)
                    paths.append((dest, False)); pending.clear()
            previous_role = None
            for resource,path in group:
                if cancel_check and cancel_check():
                    raise RuntimeError('任务已取消')
                if resource['role_id'] != previous_role:
                    flush()
                previous_role = resource['role_id']
                if path.suffix.lower() == '.pdf':
                    flush(); paths.append((path, resource['role_id'] == 'inspection_pdf'))
                else:
                    pending.append(path)
            flush()
            if paths:
                groups.append(paths)
        numbering = settings.get('numbering', True)
        # 旧方案只声明 page_size=a4 时保持原有的“每页铺满 A4”行为；新的拼版档位必须显式设置。
        page_layout = settings.get('page_layout') or 'preserve'
        writer = PdfWriter()
        if page_layout != 'preserve':
            if page_layout not in PAGE_LAYOUTS:
                raise ValueError('不支持的 PDF 页面拼版格式')
            page_entries = []
            for group_index, paths in enumerate(groups, 1):
                page_groups = _collect_group_pages(paths, settings, cancel_check=cancel_check)
                count = sum(len(pages) for pages in page_groups)
                index = 0
                for pages in page_groups:
                    for page in pages:
                        index += 1
                        page_entries.append((page, group_index, index, count))
            note = settings.get('batch_note') or (context.get('batch') or {}).get('notes') or (context.get('batch') or {}).get('note') or ''
            if page_entries:
                _impose_pages_on_sheets(writer, page_entries, page_layout, numbering=numbering, batch_note=note, cancel_check=cancel_check)
        else:
            for group_index, paths in enumerate(groups,1):
                page_groups = _collect_group_pages(paths, settings, cancel_check=cancel_check)
                count = sum(len(pages) for pages in page_groups)
                index = 0
                for pages in page_groups:
                    for page in pages:
                        if cancel_check and cancel_check():
                            raise RuntimeError('任务已取消')
                        index += 1
                        if 'page_layout' not in settings and settings.get('page_size')=='a4':
                            from pypdf import PageObject, Transformation
                            box=page.mediabox;scale=min(A4[0]/float(box.width),A4[1]/float(box.height))
                            sheet=PageObject.create_blank_page(width=A4[0],height=A4[1])
                            sheet.merge_transformed_page(page,Transformation().scale(scale).translate((A4[0]-float(box.width)*scale)/2,(A4[1]-float(box.height)*scale)/2))
                            added=writer.add_page(sheet)
                        else:
                            added=writer.add_page(page)
                        if numbering not in (False, 'none'):
                            label = f'No.{group_index}-{index}/{count}' if numbering in (True,'entry_page','no_entry_page') else f'Page {len(writer.pages)}'
                            note = settings.get('batch_note') or (context.get('batch') or {}).get('notes') or (context.get('batch') or {}).get('note') or ''
                            box = added.mediabox
                            added.merge_page(_annotation_overlay(_footer_text(note,label),(float(box.width),float(box.height))).pages[0])
        if not writer.pages:
            raise ValueError('材料 PDF 没有页面')
        out_path = Path(out_path)
        out_path.parent.mkdir(parents=True,exist_ok=True)
        with out_path.open('wb') as stream:
            writer.write(stream)
    return out_path
