"""发票 PDF 文本提取兼容处理。"""

from pypdf.errors import PdfReadError
from pypdf.generic import DictionaryObject, IndirectObject


def _resolve(value):
    return value.get_object() if isinstance(value, IndirectObject) else value


def _prepare_font(font):
    if not isinstance(font, DictionaryObject):
        return
    descriptor = _resolve(font.get("/FontDescriptor"))
    if not isinstance(descriptor, DictionaryObject):
        return
    keys = [key for key in ("/FontFile", "/FontFile2", "/FontFile3") if key in descriptor]
    if len(keys) < 2:
        return

    # 相同引用保留一份。引用不同时不猜测应渲染哪个字体，仅靠编码、
    # ToUnicode 和字宽读取文字。改动仅限解析用的内存对象。
    first = descriptor.get(keys[0])
    if isinstance(first, IndirectObject) and all(descriptor.get(k) == first for k in keys[1:]):
        keys = keys[1:]
    for key in keys:
        del descriptor[key]


def extract_page_text(page, **kwargs) -> str:
    # 先处理普通字体和 Type0 的后代字体，避免重试时重复触发位置回调。
    resources = _resolve(page.get("/Resources")) if isinstance(page, DictionaryObject) else None
    fonts = _resolve(resources.get("/Font")) if isinstance(resources, DictionaryObject) else None
    if isinstance(fonts, DictionaryObject):
        for ref in fonts.values():
            font = _resolve(ref)
            if isinstance(font, DictionaryObject):
                _prepare_font(font)
                descendants = _resolve(font.get("/DescendantFonts"))
                if isinstance(descendants, list):
                    for child in descendants:
                        _prepare_font(_resolve(child))
    try:
        return page.extract_text(**kwargs) or ""
    except PdfReadError as exc:
        if not str(exc).startswith("More than one /FontFile found"):
            raise
        raise PdfReadError("无法读取 PDF 中的文字，请核对原件或补充发票 XML。") from exc
