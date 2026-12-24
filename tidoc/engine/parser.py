"""发票解析：优先 XML，其次 PDF 文本。移植并精简自 invoice2docx/engine.py。

对外只暴露两个入口：
- parse_xml(path)  解析电子发票 XML
- parse_pdf(path)  解析发票 PDF 文本
以及 parse_invoice_files(...) —— 给一组附件路径，自动选最优来源合并。
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from decimal import Decimal
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import DependencyError, PyPdfError

from .pdf_text import extract_page_text
from .fields import (
    compact_text,
    is_valid_iso_date,
    parse_chinese_amount,
    read_total_fields,
    select_total,
    tax_id_checksum_ok,
    words_match_total,
)
from .models import (
    FIELD_AGREE,
    FIELD_CONFLICT,
    FIELD_MISSING,
    FIELD_VERIFIED,
    INVOICE_TYPE_RAILWAY,
    RAILWAY_FIELDS,
    TOTAL_SOURCE_DERIVED,
    TOTAL_SOURCE_LABEL,
    TOTAL_SOURCE_MAX_AMOUNT,
    TOTAL_SOURCE_PAIR,
    TOTAL_SOURCE_XML,
    FieldCheck,
    ParsedInvoice,
    ParsedItem,
)
from .money import d, money, parse_amount
from .railway import (
    MAX_RAILWAY_XML_BYTES,
    REPRINTED_RAILWAY_PDF_ERROR,
    extract_railway_from_pdf_path,
    is_railway_xbrl,
    looks_like_reprinted_railway_pdf,
    parse_railway_xbrl_root,
    parse_railway_xml,
    safe_parse_xml_file,
    xml_rate_percent,
)


def clean_item_name(name: str) -> str:
    """去掉发票物资名称里的 *分类* 星号段。"""
    return re.sub(r"^\s*\*[^*]+\*", "", name).strip()


def _child_text(elem: ET.Element, tag: str) -> str:
    found = elem.find(".//" + tag)
    return found.text.strip() if found is not None and found.text else ""


# --------------------------------------------------------------------------- XML

_xml_rate_percent = xml_rate_percent


def _parse_general_xml_root(root: ET.Element) -> ParsedInvoice:
    # 总额和合计字段用严格转换：缺失或读不出来就是缺失，不能悄悄变成 0。
    total_text = _child_text(root, "TotalTax-includedAmount")
    total = parse_amount(total_text)
    invoice = ParsedInvoice(
        invoice_no=_child_text(root, "EIid"),
        invoice_date=_child_text(root, "IssueTime") or _child_text(root, "RequestTime")[:10],
        seller=_child_text(root, "SellerName"),
        buyer_name=_child_text(root, "BuyerName"),
        buyer_tax_id=_child_text(root, "BuyerIdNum"),
        total=total if total is not None else Decimal("0"),
        total_present=total is not None,
        source="xml",
        seller_tax_id=_child_text(root, "SellerIdNum"),
        subtotal=parse_amount(_child_text(root, "TotalAmWithoutTax")),
        tax_total=parse_amount(_child_text(root, "TotalTaxAm")),
        total_words_text=_child_text(root, "TotalTax-includedAmountInChinese"),
        total_source=TOTAL_SOURCE_XML if total is not None else "",
        total_read=total,
    )
    invoice.total_in_words = parse_chinese_amount(invoice.total_words_text)
    if total is None:
        invoice.field_checks["total"] = FieldCheck(
            FIELD_MISSING, "", {"xml": total_text}, basis="unreadable" if total_text else "absent"
        )
    for rate_text in {elem.text.strip() for elem in root.iter("TaxRate") if elem.text and elem.text.strip()}:
        percent = _xml_rate_percent(rate_text)
        if percent is not None and percent not in invoice.tax_rates:
            invoice.tax_rates.append(percent)
    invoice.tax_rates.sort()

    parents = [elem for elem in root.iter() if elem.find("ItemName") is not None]
    last: ParsedItem | None = None
    for elem in parents:
        raw_name = _child_text(elem, "ItemName")
        spec = _child_text(elem, "SpecMod")
        unit = _child_text(elem, "MeaUnits")
        quantity_text = _child_text(elem, "Quantity")
        line_total = d(_child_text(elem, "Amount")) + d(_child_text(elem, "ComTaxAm"))

        # 跨行拆分的同名条目：金额并入上一条
        if last and not quantity_text and raw_name == last.name:
            last.total += line_total
            continue

        quantity = d(quantity_text) if quantity_text else None
        item = ParsedItem(
            name=raw_name,
            actual_name=clean_item_name(raw_name),
            unit=unit,
            quantity=quantity,
            total=line_total,
            spec=spec,
        )
        invoice.items.append(item)
        last = item

    return invoice


def parse_xml(path: str | Path) -> ParsedInvoice:
    path = Path(path)
    root = safe_parse_xml_file(path, max_bytes=16 * 1024 * 1024)
    if is_railway_xbrl(root):
        if path.stat().st_size > MAX_RAILWAY_XML_BYTES:
            raise ValueError("XML 文件体积超出安全限制。")
        return parse_railway_xbrl_root(root, source="xml")
    return _parse_general_xml_root(root)


# --------------------------------------------------------------------------- PDF


def _pdf_text(path: Path) -> str:
    reader = PdfReader(str(path))
    return "\n".join(extract_page_text(page) for page in reader.pages)


def _pdf_layout_text(path: Path) -> str:
    """Extract a second text view that preserves item-column indentation."""
    reader = PdfReader(str(path))
    return "\n\f\n".join(
        extract_page_text(page, extraction_mode="layout")
        for page in reader.pages
    )


# 数电普通发票里购买方/销售方信息块通常以「名称:」开头，紧随其后是抬头与税号；
# 一张发票有两个这样的块：第一个是销售方，第二个是购买方（顺序随版面可变）。
# 这里用「名称:」标签 + 税号正则做到版面无关的稳定抽取。
_TAX_ID_RE = re.compile(r"[0-9A-Z]{15,20}")
# 统一社会信用代码固定 18 位；发票号码(EIid) 为 20 位数字，靠长度区分。
_USCC_RE = re.compile(r"[0-9A-Z]{18,}")
_DIGIT_RUN_RE = re.compile(r"(?<!\d)(?:\d[^\S\r\n]*){20,}")


def _compact_digits(value: str) -> str:
    return re.sub(r"\D", "", value or "")


def _find_invoice_no(text: str) -> tuple[str, str]:
    """Extract invoice numbers even when PDF text separates every digit.

    Several tax-platform PDFs keep the invoice number visually intact but expose
    it to pypdf as ``2 6 4 4 ...``.  Restrict the fallback to exactly twenty
    digits so ordinary dates, tax ids, and bank account numbers are not chosen.

    Returns ``(number, how)``: ``how`` is ``"label"`` when the digits follow the
    ``发票号码`` label and ``"bare"`` when they are a label-less twenty-digit run.
    Label-located numbers win over bare ones when the two reading paths disagree.
    """
    labeled = re.search(
        r"发票号码[:：]?[^\d\r\n]*((?:\d[^\S\r\n]*){20,})",
        text or "",
    )
    if labeled:
        value = _compact_digits(labeled.group(1))
        if len(value) == 20:
            return value, "label"
    match = re.search(r"(?<!\d)\d{20}(?!\d)", text or "")
    if match:
        return match.group(0), "bare"
    for spaced in _DIGIT_RUN_RE.finditer(text or ""):
        value = _compact_digits(spaced.group(0))
        if len(value) == 20:
            return value, "bare"
    return "", ""


def _extract_invoice_no(text: str) -> str:
    return _find_invoice_no(text)[0]


def _extract_invoice_date(text: str) -> str:
    """Read dates from both contiguous and character-spaced PDF text."""
    match = re.search(
        r"((?:\d[^\S\r\n]*){4})[^\S\r\n]*年[^\S\r\n]*"
        r"((?:\d[^\S\r\n]*){1,2})[^\S\r\n]*月[^\S\r\n]*"
        r"((?:\d[^\S\r\n]*){1,2})[^\S\r\n]*日",
        text or "",
    )
    if not match:
        return ""
    year = _compact_digits(match.group(1))
    month = _compact_digits(match.group(2))
    day = _compact_digits(match.group(3))
    return f"{year}-{month.zfill(2)}-{day.zfill(2)}"


def _normalize_party_name(value: str) -> str:
    return re.sub(r"\s+", "", value or "").strip()


def _extract_layout_parties(text: str) -> tuple[str, str, str, str] | None:
    """Read the side-by-side buyer/seller block from layout-preserving text.

    Ordinary text may join the two names or lose their roles. Layout text keeps
    the left buyer and right seller cells beside the vertical role headings,
    including headings whose 购/销 and 买/售 characters occupy separate rows.
    """
    lines = [line for line in (text or "").splitlines() if line.strip()]
    buyer = seller = ""
    for index, line in enumerate(lines):
        if not re.search(r"名\s*称", line):
            continue
        # 重叠的空白票面会把两列标签全部排到名称前，竖排的购、销也重复出现。
        repeated = re.fullmatch(r"购{2,}(?:名称:){4,}([^:]+?)销{2,}([^:]+)", _normalize_label(line))
        if repeated:
            buyer, seller = repeated.groups()
            break
        # Vertical headings can put 购/销 on the preceding row and 买/售
        # beside the name cells. Require the paired heading before using them.
        split_heading = index > 0 and re.fullmatch(r"\s*购\s+销\s*", lines[index - 1])
        buyer_role, seller_role = ("买", "售") if split_heading else ("购", "销")
        if index > 0 and re.fullmatch(r"\s*购买方信息\s+销售方信息\s*", lines[index - 1]):
            buyer_role = seller_role = ""
        direct = re.search(
            rf"{buyer_role}\s+名\s*称[:：]\s*(.*?)\s+{seller_role}\s+名\s*称[:：]\s*(.*?)\s*$",
            line,
        )
        if direct:
            buyer = _normalize_party_name(direct.group(1))
            seller = _normalize_party_name(direct.group(2))
            if buyer and seller:
                break
        # Some PDFs emit the seller name before the right-column ``销 名称``
        # label.  A large layout gap separates it from the buyer name.
        split = re.search(
            rf"{buyer_role}\s+名\s*称[:：]\s*(.*?)\s{{3,}}(.*?){seller_role}\s+名\s*称",
            line,
        )
        if split:
            buyer = _normalize_party_name(split.group(1))
            seller = _normalize_party_name(split.group(2))
            if buyer and seller:
                break

    if not buyer or not seller:
        return None
    buyer_tax_id = seller_tax_id = ""
    tax_label = re.compile(
        r"统一\s*社会\s*信用\s*代码\s*/\s*纳税人\s*识别号\s*[:：]"
    )
    roles_located = False
    for line in lines:
        labels = list(tax_label.finditer(line))
        if len(labels) < 2:
            continue
        # Layout text preserves the left buyer and right seller columns.  Read
        # each value from its own column so an empty buyer cell cannot consume
        # the seller's tax id as the first global candidate.
        values: list[str] = []
        for index, label in enumerate(labels[:2]):
            end = labels[index + 1].start() if index + 1 < len(labels) else len(line)
            candidate = _TAX_ID_RE.search(line[label.end():end])
            values.append(candidate.group(0) if candidate else "")
        buyer_tax_id, seller_tax_id = values
        roles_located = True
        break
    if roles_located and not buyer_tax_id and not seller_tax_id:
        # Some tax-platform PDFs draw both tax ids one visual row above the
        # labels.  Layout extraction preserves their left-to-right order but
        # leaves the labelled row empty.  Only use the ordered fallback when
        # both values are present, so a genuinely empty buyer cell cannot
        # consume the seller's sole tax id.
        tax_ids = _collect_tax_ids(lines)
        if len(tax_ids) >= 2:
            buyer_tax_id, seller_tax_id = tax_ids[:2]
    if not roles_located:
        tax_ids = _collect_tax_ids(lines)
        buyer_tax_id = tax_ids[0] if len(tax_ids) >= 1 else ""
        seller_tax_id = tax_ids[1] if len(tax_ids) >= 2 else ""
    return seller, seller_tax_id, buyer, buyer_tax_id


def _collect_tax_ids(lines: list[str]) -> list[str]:
    """按出现顺序收集 18 位统一社会信用代码候选。

    处理两种版面：
    - 销售方 / 购买方两码连写在同一行（36 位 = 两个 18 位码），按 18 位切分。
    - 两码分行出现。
    发票号码(EIid, 20 位数字)、订单号等因长度非 18 的倍数被自动排除。
    """
    out: list[str] = []
    for line in lines:
        for run in _USCC_RE.findall(line):
            L = len(run)
            if L == 18:
                out.append(run)
            elif L % 18 == 0 and L // 18 <= 2:  # 至多销售方+购买方两码连写
                for i in range(0, L, 18):
                    out.append(run[i:i + 18])
            # 其它长度（如 20 位发票号）忽略
    return out


def _normalize_party_lines(lines: list[str]) -> list[str]:
    """把竖排单字（销/售/方/信/息/购/买/备/注，每个单字独占一行）合并成一行的预处理。

    pypdf / Aspose 提取的发票 PDF 常把竖排标题拆成 N 个单字行，干扰后续识别。
    """
    out: list[str] = []
    buf = ""
    for line in lines:
        if len(line) == 1 and "\u4e00" <= line <= "\u9fff":
            buf += line
            continue
        if buf:
            out.append(buf); buf = ""
        out.append(line)
    if buf:
        out.append(buf)
    return out


def _normalize_label(line: str) -> str:
    return re.sub(r"\s+", "", line).replace("：", ":")


def _looks_like_invoice_meta(line: str) -> bool:
    norm = _normalize_label(line)
    if not norm:
        return True
    if norm == "小计" or norm.startswith("单位数量单价金额税率"):
        return True
    if norm == "下载次数" or re.fullmatch(r"[\d\W_]+", norm):
        return True
    # Some invoice generators place all field labels first and the actual values
    # later in the text stream.  While waiting for the two party names, do not
    # mistake an unrelated labelled value such as ``下载次数：1`` or
    # ``校验码：...`` for a company/person name.
    if re.match(r"^[\u4e00-\u9fffA-Za-z/（）()]{1,16}:", norm):
        return True
    if re.fullmatch(r"\d{20}", norm):
        return True
    if re.fullmatch(r"\d{4}年\d{2}月\d{2}日", norm):
        return True
    if _TAX_ID_RE.fullmatch(norm):
        return True
    return any(k in norm for k in (
        "发票", "开票日期", "项目名称", "统一社会信用", "纳税人识别号",
        "购买方信息", "买方信息", "销售方信息", "名称:", "合计", "备注", "开票人",
    ))


def _split_combined_party_names(line: str, context=None) -> list[str]:
    """拆分同一行里连写的销售方/购买方名称。"""
    from .validator import supported_titles

    titles = supported_titles(context)
    if line in titles:
        return [line]
    for title in sorted(titles, key=len, reverse=True):
        if title and title in line and line != title:
            before, after = line.split(title, 1)
            parts: list[str] = []
            if before.strip():
                parts.append(before.strip())
            parts.append(title)
            if after.strip():
                parts.append(after.strip())
            return parts
    return [line]


def _extract_explicit_role_parties(lines: list[str]) -> tuple[str, str, str, str] | None:
    """Read party names when each ``名称`` is explicitly scoped by a role heading.

    Some invoice text streams keep a clean ``购买方信息 -> 名称`` / ``销售方信息 -> 名称``
    order even though neither party is one of Tidoc's supported titles.  Preserve those
    roles instead of falling back to the generic two-name ordering heuristic.
    """
    current_role = ""
    parties = {
        "buyer": ["", ""],
        "seller": ["", ""],
    }
    for line in lines:
        norm = _normalize_label(line)
        if norm in {"购买方信息", "买方信息"}:
            current_role = "buyer"
            continue
        if norm == "销售方信息":
            current_role = "seller"
            continue
        if not current_role:
            continue

        name_match = re.match(r"名\s*称\s*[:：]\s*(.*)", line)
        if name_match:
            tail = name_match.group(1).strip()
            if not tail or _looks_like_invoice_meta(tail):
                continue
            tax_match = _TAX_ID_RE.search(tail)
            if tax_match:
                parties[current_role] = [tail[:tax_match.start()].strip(), tax_match.group(0)]
            else:
                parties[current_role][0] = tail
            continue

        if "统一社会信用" in norm or "纳税人识别号" in norm:
            tax_match = _TAX_ID_RE.search(norm)
            if tax_match:
                parties[current_role][1] = tax_match.group(0)

    buyer_name, buyer_tax_id = parties["buyer"]
    seller_name, seller_tax_id = parties["seller"]
    if buyer_name and seller_name:
        return seller_name, seller_tax_id, buyer_name, buyer_tax_id
    return None


def _extract_parties(lines: list[str], context=None) -> tuple[str, str, str, str]:
    """从文本行里抽销售方与购买方：名称 + 税号。

    兼容三种版面：
    1) ``名称:抬头名税号`` 同行连写 —— 本行抓到抬头名 + 末尾税号。
    2) ``名称:抬头名`` 同行连写，税号隔几行在「统一社会信用代码: XXX」行末尾。
    3) ``名称:`` 单独成行、抬头名与税号都在下方几行 —— 数电普通发票的纵向标题块。
       此时连续两个 ``名称:`` 标签下方对应两个抬头/税号依次排列，例如：
           名称:
           名称:
           购买方抬头          （← 给「名称:」#0）
           销售方抬头          （← 给「名称:」#1）
           统一社会信用代码: 购买方税号
           统一社会信用代码: 销售方税号
    """
    explicit = _extract_explicit_role_parties(lines)
    if explicit:
        return explicit

    # 部分数电票先输出空白票面和全部商品，再按票号、日期、购销双方输出值。
    first_item = next((i for i, line in enumerate(lines) if line.startswith("*")), len(lines))
    for i in range(first_item + 1, len(lines) - 5):
        if not re.fullmatch(r"\d{20}", lines[i]):
            continue
        if not re.fullmatch(r"\d{4}年\d{1,2}月\d{1,2}日", lines[i + 1]):
            continue
        buyer, buyer_id, seller, seller_id = lines[i + 2:i + 6]
        if (re.fullmatch(r"[0-9A-Z]{18}", buyer_id) and re.fullmatch(r"[0-9A-Z]{18}", seller_id)
                and not _looks_like_invoice_meta(buyer) and not _looks_like_invoice_meta(seller)):
            return seller, seller_id, buyer, buyer_id

    parties: list[tuple[str, str]] = []  # (name, tax_id)
    pending = 0          # 仍在等待抬头配对的「名称:」数量
    for line in lines:
        # Detached name labels must not consume a product or later totals.
        if re.search(r"\*[^*]+\*", line):
            break
        m = re.match(r"名\s*称\s*[:：]\s*(.*)", line)
        if m:
            tail_text = m.group(1).strip()
            label_count = len(re.findall(r"名\s*称\s*[:：]", line))
            if label_count > 1:
                pending += label_count
                continue
            if (not tail_text) or _looks_like_invoice_meta(tail_text) or tail_text in {"购", "销", "买", "售"}:
                pending += 1
                continue
            tail_tax = _TAX_ID_RE.search(tail_text)
            if tail_tax:
                parties.append((tail_text[:tail_tax.start()].strip(), tail_tax.group(0)))
                continue
            parties.append((tail_text, ""))
            continue
        if pending > 0:
            # 抬头名候选：跳过空行、税号行（"统一社会信用..."）、竖排单字残留
            # 成品油票头的分类文字可能在两组名称标签之后才输出。
            # 只排除无标签的分类行，不排除名称中包含「成品油」的公司。
            if _looks_like_invoice_meta(line) or _normalize_label(line) == "成品油":
                continue
            for name in _split_combined_party_names(line, context):
                if pending <= 0:
                    break
                if _looks_like_invoice_meta(name):
                    continue
                m2 = _TAX_ID_RE.search(name)
                if m2:
                    parties.append((name[:m2.start()].strip(), m2.group(0)))
                else:
                    parties.append((name, ""))
                pending -= 1
                continue

    # 第二轮：补税号。数电发票里税号可能与「名称/代码」不同行（常与另一方的税号
    # 连写在同一行，或单独成行），故全局按出现顺序收集 18 位统一社会信用代码，
    # 再按顺序补给尚缺税号的抬头（名称与税号在同一版面里顺序一致）。
    tax_ids = _collect_tax_ids(lines)
    ti = 0
    for i, (nm, tid) in enumerate(parties):
        if not tid and ti < len(tax_ids):
            parties[i] = (nm, tax_ids[ti])
            ti += 1
        elif tid:
            ti += 1

    seller_name = seller_tax_id = buyer_name = buyer_tax_id = ""
    if len(parties) >= 2:
        # 数电普通发票的两个抬头通常是「销售方」+「购买方」。版面排版有时销售方在前、
        # 有时购买方在前；用已配置抬头直接识别本校抬头作为购买方，更稳。
        from .validator import supported_titles

        titles = supported_titles(context)
        first, second = parties[0], parties[1]
        if any(t and t in first[0] for t in titles):
            buyer_name, buyer_tax_id = first
            seller_name, seller_tax_id = second
        elif any(t and t in second[0] for t in titles):
            buyer_name, buyer_tax_id = second
            seller_name, seller_tax_id = first
        else:
            # 都不是已知购买方抬头——按出现顺序保留原默认（销售在前）
            seller_name, seller_tax_id = first
            buyer_name, buyer_tax_id = second
    elif len(parties) == 1:
        from .validator import supported_titles

        only_name, only_tax = parties[0]
        if any(t and t in only_name for t in supported_titles(context)):
            buyer_name, buyer_tax_id = only_name, only_tax
        else:
            seller_name, seller_tax_id = only_name, only_tax
    return seller_name, seller_tax_id, buyer_name, buyer_tax_id


def _extract_pdf_buyer(lines: list[str], context=None) -> tuple[str, str]:
    # 旧路径兼容：只返回购买方
    _, _, buyer_name, buyer_tax_id = _extract_parties(lines, context)
    if buyer_name:
        return buyer_name, buyer_tax_id
    # 兜底：用日期行的下一两行
    tax_id_pattern = _TAX_ID_RE
    for idx, line in enumerate(lines):
        if re.fullmatch(r"\d{4}年\d{2}月\d{2}日", line) and idx + 2 < len(lines):
            maybe_name = lines[idx + 1].strip()
            maybe_tax_id = lines[idx + 2].strip()
            if maybe_name and tax_id_pattern.fullmatch(maybe_tax_id):
                return maybe_name, maybe_tax_id
    return "", ""


def _extract_pdf_seller(lines: list[str], buyer_tax_id: str, buyer_name: str, context=None) -> str:
    seller_name, *_ = _extract_parties(lines, context)
    if seller_name:
        return seller_name
    # 旧路径兜底
    if not buyer_name or not buyer_tax_id:
        return ""
    for idx, line in enumerate(lines):
        if buyer_name in line and not line.startswith("*"):
            seller_name = line.replace(buyer_name, "", 1).strip()
            tax_line = lines[idx + 1].strip() if idx + 1 < len(lines) else ""
            if tax_line.endswith(buyer_tax_id):
                return seller_name
    for idx, line in enumerate(lines):
        if buyer_tax_id and line == buyer_tax_id and idx + 1 < len(lines):
            return lines[idx + 1]
    return ""


def _normalize_item_tax_marker(line: str) -> str:
    """Explicit exemption markers mean zero tax; a missing tax cell does not."""
    return re.sub(
        r"(?<!\S)(?:免税|不征税)(?:\s*(?:\*{3}|0(?:\.0+)?))?\s*$",
        "0% 0.00", line,
    )


def _parse_amount_tax_line(line: str) -> tuple[str, Decimal | None, Decimal, Decimal, int] | None:
    """从一行里抽出 (单位, 数量, 金额(不含税), 税额, 名称末尾位置)。

    数电普通发票明细行的常见版式（按列从左到右）：
        *分类*名称  规格型号  单位  数量  单价  金额  税率%  税额
    名称、规格都可能是多段；下面用「税率% 税额」锚定行末，
    再向前倒推各列，对版面不齐的兼容性更好。
    """
    line = _normalize_item_tax_marker(line)
    # 1) 完整版式：行首带星号分类，到行末固定 7 列尾巴
    m = re.search(
        r"(\*.+?)\s+(\S+)\s+(\S+)\s+(-?\d+(?:\.\d+)?)\s+"
        r"(-?\d+(?:\.\d+)?)\s+(-?\d+\.\d{2})\s+"
        r"(-?\d+(?:\.\d+)?)%\s+(-?\d+(?:\.\d+)?)\s*$",
        line,
    )
    if m:
        raw_name = m.group(1)
        unit = m.group(3)
        quantity = d(m.group(4)) if m.group(4) else None
        amount_wo_tax = d(m.group(6))
        tax_amount = d(m.group(8))
        return unit, quantity, amount_wo_tax, tax_amount, m.start(1) + len(raw_name)

    # 2) 折行版式：行首带星号分类，尾部只带「金额 税率% 税额」3 段（同名折行修正）
    m = re.search(
        r"(\*.+?)\s+(?:\S+\s+)*?(-?\d+\.\d{2})\s+"
        r"(-?\d+(?:\.\d+)?)%\s+(-?\d+(?:\.\d+)?)\s*$",
        line,
    )
    if m:
        raw_name = m.group(1)
        return "", None, d(m.group(2)), d(m.group(4)), m.start(1) + len(raw_name)

    return None


def _joined_quantity(
    joined: str, amount: Decimal, *, allow_cent_allocation: bool = False
) -> Decimal | None:
    """Split an integer quantity from a unit price concatenated by PDF text."""
    dot_index = joined.find(".")
    rounded_candidates = []
    for split_at in range(1, dot_index):
        quantity = d(joined[:split_at])
        unit_price = d(joined[split_at:])
        if quantity > 0 and money(quantity * unit_price) == money(amount):
            return quantity
        # Some issuers allocate a cent between line amounts and tax while
        # retaining a high-precision unit price. Require a unique split and an
        # independently read amount; never adjust the printed amount itself.
        if (
            allow_cent_allocation
            and quantity > 0
            and money(quantity * unit_price) > 0
            and len(joined[dot_index + 1:]) >= 6
            and abs(quantity * unit_price - amount) <= Decimal("0.01")
        ):
            rounded_candidates.append(quantity)
    return rounded_candidates[0] if len(rounded_candidates) == 1 else None


def _packed_quantity_amount(value: str) -> tuple[Decimal, Decimal] | None:
    """Split ``quantity + unit price + amount`` using the amount closure."""
    last_dot = value.rfind(".")
    if last_dot < 0 or len(value) - last_dot != 3:
        return None
    integer_tail = re.search(r"\d+$", value[:last_dot])
    if not integer_tail:
        return None
    for integer_digits in range(1, len(integer_tail.group(0)) + 1):
        amount_start = last_dot - integer_digits
        amount = d(value[amount_start:])
        quantity = _joined_quantity(value[:amount_start], amount)
        if quantity is not None:
            return quantity, amount
    return None


def _joined_unit_price_amount(
    value: str, quantity: Decimal
) -> tuple[Decimal, Decimal] | None:
    """Split a unit price and amount concatenated into one numeric token."""
    last_dot = value.rfind(".")
    if last_dot < 0 or len(value) - last_dot != 3:
        return None
    integer_tail = re.search(r"\d+$", value[:last_dot])
    if not integer_tail:
        return None
    for integer_digits in range(1, len(integer_tail.group(0)) + 1):
        amount_start = last_dot - integer_digits
        unit_price = d(value[:amount_start])
        amount = d(value[amount_start:])
        if unit_price > 0 and money(quantity * unit_price) == money(amount):
            return unit_price, amount
    return None


def _parse_loose_amount_tax_line(line: str) -> tuple[str, Decimal | None, Decimal, Decimal] | None:
    """解析被 PDF 文本流拆乱的金额行。

    常见坏形态：
    - ``13%台 113.82 14.80113.821``（税率、单位、金额、税额粘连）
    - ``... 个 1 94.69 94.69 12.3113%``（税额和税率反向粘连）
    """
    # A few issuers insert spaces around decimal points in the PDF text stream
    # (``23. 01`` / ``2. 99``), although the rendered invoice is normal.
    compact = re.sub(r"(?<=\d)\s*\.\s*(?=\d)", ".", _normalize_item_tax_marker(line))
    compact = re.sub(r"\s+", " ", compact).strip()

    # Layout extraction can concatenate quantity, unit price, and amount into
    # one numeric token, e.g. ``168.316831683168368.32 1% 0.68``.
    packed = re.search(
        r"(?P<unit>[\u4e00-\u9fffA-Za-z]{1,4})\s+"
        r"(?P<packed>-?\d+(?:\.\d+){2,})\s+"
        r"(?P<rate>\d+(?:\.\d+)?)%\s+"
        r"(?P<tax>-?\d+(?:\.\d+)?)\s*$",
        compact,
    )
    if packed:
        quantity_amount = _packed_quantity_amount(packed.group("packed"))
        if quantity_amount:
            quantity, amount = quantity_amount
            return (
                packed.group("unit"),
                quantity,
                amount,
                d(packed.group("tax")),
            )

    # Quantity can remain separate while unit price and amount are fused:
    # ``桶 2 8.747524752475217.50 1% 0.17``.
    joined_amount = re.search(
        r"(?P<unit>[\u4e00-\u9fffA-Za-z]{1,4})\s+"
        r"(?P<quantity>\d+(?:\.\d+)?)\s+"
        r"(?P<joined>-?\d+(?:\.\d+){2,})\s+"
        r"(?P<rate>\d+(?:\.\d+)?)%\s+"
        r"(?P<tax>-?\d+(?:\.\d+)?)\s*$",
        compact,
    )
    if joined_amount:
        quantity = d(joined_amount.group("quantity"))
        split = _joined_unit_price_amount(joined_amount.group("joined"), quantity)
        if split:
            _unit_price, amount = split
            return (
                joined_amount.group("unit"),
                quantity,
                amount,
                d(joined_amount.group("tax")),
            )

    # Quantity and unit price can also be concatenated while the line amount
    # remains separate: ``公斤 115.5663716814159 15.57 13% 2.02``.
    joined_price = re.search(
        r"(?P<unit>[\u4e00-\u9fffA-Za-z]{1,4})\s+"
        r"(?P<joined>\d\d+\.\d+)\s+"
        r"(?P<amount>-?\d+\.\d{2})\s+"
        r"(?P<rate>\d+(?:\.\d+)?)%\s+"
        r"(?P<tax>-?\d+(?:\.\d+)?)\s*$",
        compact,
    )
    if joined_price:
        amount = d(joined_price.group("amount"))
        quantity = _joined_quantity(
            joined_price.group("joined"), amount, allow_cent_allocation=True
        )
        if quantity is not None:
            return (
                joined_price.group("unit"),
                quantity,
                amount,
                d(joined_price.group("tax")),
            )

    # Wrapped item name/spec on previous lines, with all numeric columns on this line:
    # ``CM639 件 1 106.74 106.74 13% 13.88``.
    m = re.search(
        r"(?P<unit>[\u4e00-\u9fffA-Za-z]{1,4})\s+"
        r"(?P<quantity>-?\d+(?:\.\d+)?)\s+"
        r"(?P<unit_price>-?\d+(?:\.\d+)?)\s+"
        r"(?P<amount>-?\d+\.\d{2})\s+"
        r"(?P<rate>\d+(?:\.\d+)?)%\s+"
        r"(?P<tax>-?\d+(?:\.\d+)?)\s*$",
        compact,
    )
    if m:
        return m.group("unit"), d(m.group("quantity")), d(m.group("amount")), d(m.group("tax"))

    m = re.search(
        r"(?P<rate>\d+(?:\.\d+)?)%(?P<unit>[\u4e00-\u9fffA-Za-z]{1,4})\s+"
        r"(?P<amount>-?\d+\.\d{2})\s+(?P<tail>-?\d+\.\d{2})",
        compact,
    )
    if m:
        return m.group("unit"), None, d(m.group("amount")), d(m.group("tail"))

    m = re.search(r"(?P<tax>-?\d+\.\d{2})(?P<rate>\d+(?:\.\d+)?)%\s*$", compact)
    if m:
        before = compact[:m.start()]
        nums = re.findall(r"-?\d+(?:\.\d+)?", before)
        if not nums:
            # 前面读不到任何金额：不能把缺失当作 0 元，交给上层按「读不出」处理。
            return None
        amount = d(nums[-1])
        quantity = d(nums[-3]) if len(nums) >= 3 else None
        unit_match = re.search(r"([\u4e00-\u9fffA-Za-z]{1,4})\s+-?\d+(?:\.\d+)?\s+-?\d+\.\d{2}\s*$", before)
        unit = unit_match.group(1) if unit_match else ""
        return unit, quantity, amount, d(m.group("tax"))

    return None


def _normalize_name(parts: list[str]) -> str:
    return re.sub(r"\s+", "", "".join(parts)).strip()


def _strip_overlaid_item_headers(line: str) -> str:
    """Remove table headers that some PDFs interleave with the first item row.

    A few invoice generators place the column labels and their values in separate
    PDF text layers.  ``pypdf`` then exposes a visual row such as::

        *分类*结构胶项目名称 规格型号 单 位支 数 量165.04... 金 额65.05 ...

    The values remain usable after removing the labels.  Restrict this cleanup to
    starred item rows containing ``项目名称`` so ordinary product names are left
    untouched.
    """
    if not line.lstrip().startswith("*") or "项目名称" not in line:
        return line
    cleaned = line
    for label in (
        r"项目\s*名称",
        r"规格\s*型号",
        r"单\s*位",
        r"数\s*量",
        r"单\s*价",
        r"金\s*额",
        r"税率\s*/\s*征收率",
        r"税\s*额",
    ):
        cleaned = re.sub(label, " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


_PDF_UNIT_SUFFIXES = (
    "公斤", "千克", "平方米", "立方米",
    "个", "件", "只", "台", "套", "张", "片", "盒", "包", "把", "次",
    "支", "瓶", "卷", "米", "组", "枚", "块", "本", "辆", "条", "根",
    "批", "箱", "桶", "对", "份", "升", "毫升",
)


def _normalize_pdf_unit(unit: str) -> str:
    """Remove a trailing model letter that the layout text fused into a Chinese unit."""
    value = str(unit or "").strip()
    for suffix in _PDF_UNIT_SUFFIXES:
        if value.endswith(suffix) and re.fullmatch(rf"[A-Za-z]+{re.escape(suffix)}", value):
            return suffix
    return value


def _parse_pdf_items(lines: list[str], *, layout: bool = False) -> list[ParsedItem]:
    """从 PDF 文本行里抽物品明细。

    每条明细一行首部带 ``*分类*名称``，遇到统计行（合计 / 价税合计 / 收款人...）终止。
    ``layout=True`` 时保留 pypdf 版面文本的前导空格：首列续行补到商品名，
    缩进到规格列的续行不会误拼进商品名。
    """
    _SKIP_PREFIXES = (
        "合计", "价税合计", "购买时间", "收款人", "复核人", "开票人", "备注",
        "名称:", "统一社会信用", "电子发票", "小计", "项目名称",
    )

    items: list[ParsedItem] = []
    last: ParsedItem | None = None
    last_base_name = ""
    pending_name_parts: list[str] = []
    last_product_parts: list[str] = []
    last_product: ParsedItem | None = None
    last_spec_prefix = ""
    allow_layout_suffix = False
    layout_blank_lines = 0
    awaiting_page_header = False
    spec_columns: tuple[int, int] | None = None
    item_heads: dict[int, tuple[str, tuple[int, int] | None, int]] = {}

    def layout_name_part(raw_line: str) -> str:
        stripped = raw_line.strip()
        if not layout:
            return stripped
        return re.split(r"\s{2,}", stripped, maxsplit=1)[0].strip()

    def append_layout_name_suffix(raw_line: str) -> bool:
        if not layout or last is None:
            return False
        indent = len(raw_line) - len(raw_line.lstrip())
        if indent > 2:
            return False  # 规格型号列续行，不属于商品名
        suffix = layout_name_part(raw_line)
        if (
            not suffix
            or suffix in {"购", "买", "方", "信", "息", "销", "售", "备", "注"}
            or re.fullmatch(r"[\W_]+", suffix)
            or (
                suffix.isdigit()
                and not re.search(r"[A-Za-z][A-Za-z0-9]*$", last.actual_name)
            )
        ):
            return False
        if suffix.isdigit() or not last.actual_name.endswith(suffix):
            # A specification column can sit after a short first-line product
            # fragment. Put the continuation before that final token so
            # ``...核 不含线`` + ``心板`` becomes ``...核心板 不含线``.
            raw_head, raw_tail = (
                last.name.rsplit(" ", 1) if " " in last.name else (last.name, "")
            )
            if (
                raw_tail
                and "*" in raw_head
                and last.name.rfind(" ") > last.name.rfind("*")
            ):
                last.name = f"{raw_head}{suffix} {raw_tail}"
                last.actual_name = clean_item_name(last.name)
            else:
                last.name += suffix
                last.actual_name += suffix
        return True

    def make_item(name: str, unit: str, quantity, amount, tax):
        actual_name = clean_item_name(name)
        normalized_unit = _normalize_pdf_unit(unit)
        if (
            normalized_unit
            and normalized_unit not in _PDF_UNIT_SUFFIXES
            and actual_name.endswith(normalized_unit)
        ):
            # On rows without a unit, the loose tail matcher can capture the
            # final words of the item name (for example ``价外费用``) as a unit.
            normalized_unit = ""
        item = ParsedItem(
            name=name,
            actual_name=actual_name,
            unit=normalized_unit,
            quantity=(
                quantity
                if quantity is not None
                else Decimal("1") if normalized_unit else None
            ),
            total=money(amount + tax),
        )
        item_heads[id(item)] = (
            name, spec_columns, len(raw_line) - len(raw_line.lstrip())
        )
        return item

    def is_item_boundary(line: str) -> bool:
        compact = _normalize_label(line)
        return any(compact.startswith(prefix) for prefix in _SKIP_PREFIXES)

    for raw_line in lines:
        if layout and raw_line == "\f":
            # Resume at the next table header, excluding the page's repeated
            # invoice/buyer/seller fields from the previous product name.
            awaiting_page_header = last is not None
            allow_layout_suffix = False
            spec_columns = None
            continue
        line = raw_line.strip()
        if not line:
            if allow_layout_suffix:
                layout_blank_lines += 1
                if layout_blank_lines > 1:
                    allow_layout_suffix = False
            continue
        layout_blank_lines = 0
        if layout:
            spec_header = re.search(r"规格\s*型号", raw_line)
            unit_header = re.search(r"单\s*位", raw_line)
            if spec_header and unit_header and spec_header.end() <= unit_header.start():
                spec_columns = (spec_header.start(), unit_header.start())
        if awaiting_page_header:
            header = re.search(r"项目\s*名称", raw_line)
            if header and re.search(r"规格\s*型号", raw_line):
                awaiting_page_header = False
                allow_layout_suffix = True
                # A continuation may share the text line with column labels.
                prefix = raw_line[:header.start()].rstrip()
                if prefix.strip():
                    allow_layout_suffix = append_layout_name_suffix(prefix)
                continue
            if not line.startswith("*"):
                continue
            awaiting_page_header = False
        if is_item_boundary(line):
            last_product = None
            allow_layout_suffix = False
            continue
        if pending_name_parts and line.startswith("*"):
            # An unreadable item must not consume the next item's numeric cells.
            pending_name_parts = []
        if pending_name_parts:
            # 普通文本里，折扣行重复完整品名，金额、税率和税额另占一行。
            # 只按整行匹配相邻商品，主行多出的独立行是规格型号。
            reduction = re.fullmatch(r"(-\d+\.\d{2})\s+\d+(?:\.\d+)?%\s+(-\d+\.\d{2}|0\.00)", line)
            if not layout and reduction:
                name = _normalize_name(pending_name_parts)
                amount, tax = map(d, reduction.groups())
                if (last and last is last_product and last.total > 0
                        and last_product_parts[:len(pending_name_parts)] == pending_name_parts):
                    last.spec = _normalize_name(last_product_parts[len(pending_name_parts):]) + last_spec_prefix
                    last.name = name
                    last.actual_name = last_base_name = clean_item_name(name)
                    last.total = money(last.total + amount + tax)
                else:
                    last = make_item(name, "", None, amount, tax)
                    items.append(last)
                    last_base_name = last.actual_name
                last_product = None
                pending_name_parts = []
                continue
            loose = _parse_loose_amount_tax_line(line)
            if loose:
                unit, quantity, amount, tax = loose
                raw_name = _normalize_name(pending_name_parts)
                item = make_item(raw_name, unit, quantity, amount, tax)
                if not layout:
                    last_product = item
                    last_product_parts = pending_name_parts
                    last_spec_prefix = ""
                    if unit:
                        marker = re.search(rf"\s+{re.escape(unit)}\s+(?=\d)", line)
                        if marker:
                            last_spec_prefix = line[:marker.start()].strip()
                items.append(item)
                last = item
                last_base_name = item.actual_name
                pending_name_parts = []
                allow_layout_suffix = layout
                continue
            if not re.search(r"\d+\.\d{2}|\d+%", line):
                part = layout_name_part(raw_line)
                if not layout or len(raw_line) - len(raw_line.lstrip()) <= 2:
                    pending_name_parts.append(part)
                continue

        if not line.startswith("*"):
            if allow_layout_suffix:
                allow_layout_suffix = append_layout_name_suffix(raw_line)
            continue
        item_line = _strip_overlaid_item_headers(line) if layout else line
        has_overlaid_headers = item_line != line
        # 部分发票把折扣行按“同品名 税率 折扣金额 折扣税额”输出，
        # 例如 ``*衡器*电子秤 13%-0.88 -0.12``。
        discount = re.fullmatch(
            r"(?P<name>\*.+?)\s+(?P<rate>\d+(?:\.\d+)?)%"
            r"\s*(?P<amount>-\d+\.\d{2})\s+(?P<tax>-\d+\.\d{2})",
            item_line,
        )
        if discount and last and clean_item_name(discount.group("name")) == last_base_name:
            if layout:
                item = make_item(
                    discount.group("name"), "", None,
                    d(discount.group("amount")), d(discount.group("tax")),
                )
                items.append(item)
                last = item
                allow_layout_suffix = True
            else:
                last.total = money(
                    last.total + d(discount.group("amount")) + d(discount.group("tax"))
                )
                allow_layout_suffix = False
            continue
        parsed = _parse_amount_tax_line(item_line)
        if parsed and (not parsed[0] or parsed[1] is None):
            # The generic folded-line regex can match the tail but lose the
            # unit/quantity. Prefer the amount-closure parser when it can recover them.
            loose = _parse_loose_amount_tax_line(item_line)
            if loose:
                unit, quantity, amount, tax = loose
                unit_marker = re.search(
                    rf"\s+{re.escape(unit)}\s*(?=-?\d)", item_line
                ) if unit else None
                if has_overlaid_headers and unit_marker:
                    raw_name = item_line[:unit_marker.start()].strip()
                elif layout:
                    raw_name = layout_name_part(raw_line)
                else:
                    raw_name = item_line[:unit_marker.start()].strip() if unit_marker else item_line[:parsed[4]].strip()
                item = make_item(raw_name, unit, quantity, amount, tax)
                items.append(item)
                last = item
                last_base_name = item.actual_name
                allow_layout_suffix = True
                continue
        if not parsed:
            loose = _parse_loose_amount_tax_line(item_line)
            if loose:
                unit, quantity, amount, tax = loose
                marker = re.search(r"\d+(?:\.\d+)?%[\u4e00-\u9fffA-Za-z]{1,4}\s+-?\d+\.\d{2}", item_line)
                unit_marker = re.search(
                    rf"\s+{re.escape(unit)}\s*(?=-?\d)", item_line
                ) if unit else None
                raw_name = (
                    item_line[:item_line.find(unit)].strip()
                    if has_overlaid_headers and unit
                    else layout_name_part(raw_line) if layout
                    else item_line[:unit_marker.start()].strip() if unit_marker
                    else item_line[:marker.start()].strip() if marker
                    else item_line
                )
                item = make_item(raw_name, unit, quantity, amount, tax)
                items.append(item)
                last = item
                last_base_name = item.actual_name
                allow_layout_suffix = layout
                continue
            pending_name_parts = [layout_name_part(raw_line)]
            allow_layout_suffix = False
            continue
        unit, quantity, amount, tax, name_end = parsed
        # raw_name 从行首到「名称末尾位置」（正则1 给出）截取
        raw_name = (
            item_line[:name_end].strip()
            if has_overlaid_headers
            else layout_name_part(raw_line) if layout
            else line[:name_end].strip()
        )
        base_name = clean_item_name(raw_name)
        if not raw_name and last:
            # 名称没拿到版面给空——把这个修正并入上一条
            last.total = money(last.total + amount + tax)
            allow_layout_suffix = True
            continue
        if not unit and last and base_name == last_base_name and not (layout and amount + tax < 0):
            last.total = money(last.total + amount + tax)
            allow_layout_suffix = False
            continue
        item = make_item(raw_name, unit, quantity, amount, tax)
        items.append(item)
        last = item
        last_base_name = base_name
        allow_layout_suffix = True

    if layout:
        merged: list[ParsedItem] = []
        for item in items:
            if merged and item.total < 0 and not item.unit and item.quantity is None:
                previous = merged[-1]
                # Read all name continuations before matching a discount. A
                # shared first line alone does not identify the same product.
                if _normalize_name([previous.name]) == _normalize_name([item.name]):
                    previous.total = money(previous.total + item.total)
                    continue
                head, columns, indent = item_heads[id(previous)]
                discount_head = item_heads[id(item)][0]
                # Some text layers fuse the model directly to the product name.
                # Require both the specification-column position and the full
                # wrapped discount name to corroborate removing that model.
                if columns and head.startswith(discount_head) and previous.name.startswith(head):
                    model = head[len(discount_head):]
                    start = indent + len(discount_head)
                    if (
                        re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9./*()+-]{0,31}", model)
                        and columns[0] <= start < start + len(model) <= columns[1]
                        and previous.name[len(head):] == item.name[len(discount_head):]
                    ):
                        previous.name = discount_head + previous.name[len(head):]
                        previous.actual_name = clean_item_name(previous.name)
                        previous.spec = model
                        previous.total = money(previous.total + item.total)
                        item_heads[id(previous)] = (discount_head, columns, indent)
                        continue
            merged.append(item)
        return merged
    return items


def _parse_columnar_pdf_items(lines: list[str]) -> list[ParsedItem]:
    """兜底解析按列输出、每个单元格独占一行的发票明细。

    部分平台发票的可复制文本不是按视觉行排列，而是依次输出“品名列、
    规格列、单位列、数量列……”；pypdf 的 layout 模式又会忽略这些文本。
    这里只在常规逐行解析完全没有结果时启用，并且只接受能明确闭合的一条
    商品记录。若检测到多个不同品名，宁可保留识别提醒，也不猜测列对应关系。
    """
    number = re.compile(r"-?\d+(?:\.\d+)?")
    rate = re.compile(r"-?\d+(?:\.\d+)?%")
    unit = re.compile(r"[\u4e00-\u9fffA-Za-z]{1,4}")

    for start, line in enumerate(lines):
        if not line.startswith("*"):
            continue

        # 锚定连续的“单位、数量、单价、金额、税额、税率”六列。
        unit_index = -1
        for idx in range(start + 1, len(lines) - 5):
            tail = lines[idx:idx + 6]
            if (
                unit.fullmatch(tail[0])
                and all(number.fullmatch(value) for value in tail[1:5])
                and rate.fullmatch(tail[5])
            ):
                unit_index = idx
                break
        if unit_index < 0:
            continue

        prefix = lines[start:unit_index]
        star_indexes = [i for i, value in enumerate(prefix) if value.startswith("*")]
        blocks: list[list[str]] = []
        for offset, block_start in enumerate(star_indexes):
            block_end = star_indexes[offset + 1] if offset + 1 < len(star_indexes) else len(prefix)
            blocks.append(prefix[block_start:block_end])

        # 规格型号通常是单位前最后一个短 token，不属于商品名。
        if blocks:
            final = blocks[-1]
            if len(final) > 1 and re.fullmatch(r"[\w./+×*()-]{1,32}", final[-1]):
                final.pop()
        normalized_blocks = [_normalize_name(block) for block in blocks if block]
        if not normalized_blocks:
            continue
        first_name = normalized_blocks[0]
        # 京东等开票方会为折扣行重复一次品名；不同品名意味着多条商品，
        # 此时简单的单行兜底无法可靠配对各列。
        if any(name != first_name for name in normalized_blocks[1:]):
            continue

        quantity = d(lines[unit_index + 1])
        amount = d(lines[unit_index + 3])
        tax = d(lines[unit_index + 4])
        total = amount + tax

        # 紧随主记录的“折扣金额、折扣税额、税率”三列并入该商品。
        pos = unit_index + 6
        while (
            pos + 2 < len(lines)
            and number.fullmatch(lines[pos])
            and number.fullmatch(lines[pos + 1])
            and rate.fullmatch(lines[pos + 2])
        ):
            total += d(lines[pos]) + d(lines[pos + 1])
            pos += 3

        return [ParsedItem(
            name=first_name,
            actual_name=clean_item_name(first_name),
            unit=lines[unit_index],
            quantity=quantity,
            total=money(total),
        )]

    return []


def parse_pdf(path: str | Path, context=None) -> ParsedInvoice:
    path = Path(path)
    if path.exists():
        railway_invoice = extract_railway_from_pdf_path(path)
        if railway_invoice is not None:
            return railway_invoice
    text = _pdf_text(path)
    if looks_like_reprinted_railway_pdf(text):
        raise ValueError(REPRINTED_RAILWAY_PDF_ERROR)
    invoice = _parse_invoice_text(text, source="pdf", context=context)
    layout_text = layout_invoice = layout_parties = None
    positioned_layout = False
    try:
        layout_text = _pdf_layout_text(path)
        # Some generators emit amounts before their labels/currency even in
        # layout mode. Only replace that damaged view when positions recover a
        # labelled total independently confirmed by words AND the subtotal row.
        if re.search(r"\d\.\d{2}\s*[（(]小写[）)]\s*[¥￥]\s*$", layout_text, re.M):
            from .pdf_items import read_positioned_text

            rebuilt = read_positioned_text(path)
            fields = read_total_fields(rebuilt)
            if (fields.total is not None and fields.words is not None
                    and words_match_total(fields.words, fields.total)
                    and fields.subtotal is not None and fields.tax_total is not None
                    and fields.subtotal + fields.tax_total == fields.total
                    and _extract_invoice_no(rebuilt) == invoice.invoice_no
                    and invoice.invoice_no):
                layout_text = rebuilt
                positioned_layout = True
        layout_invoice = _parse_invoice_text(layout_text, source="pdf-layout", context=context)
        layout_parties = _extract_layout_parties(layout_text)
    except (OSError, ValueError, PyPdfError, DependencyError, NotImplementedError, KeyError, RuntimeError):
        # 版面提取只是补充读取方式；不支持时继续使用普通文本解析结果。
        layout_text = layout_invoice = layout_parties = None
    # 两种读取方式逐字段比较：一致就采用，不一致或缺失记入 invoice.field_checks，
    # 由 check_invoice 变成识别提醒，而不是静默用版面结果覆盖。
    _reconcile_fields(invoice, text, layout_invoice, layout_text, layout_parties, context)
    if positioned_layout and layout_invoice is not None:
        invoice.tax_rates = layout_invoice.tax_rates
    if layout_text is not None:
        try:
            # splitlines() consumes form feeds and loses PDF page boundaries.
            layout_items = _parse_pdf_items(layout_text.split("\n"), layout=True)
            layout_total = sum((item.total for item in layout_items), Decimal("0"))
            if layout_items and money(layout_total - invoice.total) == Decimal("0.00"):
                invoice.items = layout_items
        except (ValueError, ArithmeticError):
            pass
    try:
        from .pdf_items import align_positioned_items, name_has_column_spill, read_positioned_items

        positioned = read_positioned_items(path)
        if (not invoice.items and positioned and invoice.total_present
                and money(sum((item.total for item in positioned), Decimal('0'))) == invoice.total):
            invoice.items = positioned
        aligned = align_positioned_items(invoice.items, positioned)
        if (
            aligned
            and money(sum((item.total for item in positioned), Decimal('0')) - invoice.total) == 0
        ):
            for current, candidate in aligned:
                old_name = re.sub(r'\s+', '', current.actual_name)
                new_name = re.sub(r'\s+', '', candidate.actual_name)
                # A PDF text fragment can omit part of an already readable name.
                # Shortening requires corroboration from the specification column.
                if new_name and (
                    new_name not in old_name or '项目名称' in old_name
                    or name_has_column_spill(current, candidate)
                ):
                    current.name = candidate.name
                    current.actual_name = candidate.actual_name
                unit = candidate.unit
                if (
                    unit in _PDF_UNIT_SUFFIXES
                    or re.fullmatch(r'(?:\d+(?:\.\d+)?)?[A-Za-z米千克公斤]+/[\u4e00-\u9fffA-Za-z]+', unit)
                ) and (
                    not current.unit or unit == current.unit
                    or (current.unit.endswith('/') and unit.startswith(current.unit))
                ):
                    current.unit = unit
                if current.quantity is None:
                    current.quantity = candidate.quantity
                if not current.spec:
                    current.spec = candidate.spec
                current.total = candidate.total
            invoice.items = [current for current, _candidate in aligned]
    except (OSError, ValueError, ArithmeticError, PyPdfError, DependencyError, NotImplementedError, KeyError, RuntimeError):
        pass
    return invoice


# --------------------------------------------------------------------------- 两种读取方式的字段比对

_INVOICE_NO_RANK = {"label": 2, "bare": 1}


def _normalize_tax_text(value: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", str(value or "").upper())


# 发票上竖排的「国家税务总局全国统一发票监制章」会被普通文本流误当成名称。
_TAX_STAMP_TEXT = "国家税务总局全国统一发票监制章"


def _party_name_key(value: str) -> str:
    """比较购销方名称用的标准形态；税务监制章的文字片段不是名称，按没读到处理。"""
    key = compact_text(value)
    return "" if len(key) >= 2 and key in _TAX_STAMP_TEXT else key


def _decide(
    values: dict,
    *,
    prefer: str,
    norm=compact_text,
    verifiers: dict | None = None,
    ranker=None,
) -> tuple[str, FieldCheck]:
    """比较同一字段在各读取方式下的候选值，返回 (采用的值, 比对记录)。

    只有四种结论：一致 / 冲突 / 缺失 / 已通过独立校验。两种方式都读到且不同时，
    先看独立校验（校验位、合法日期、已配置抬头）能否判定，再看标签定位的优先级，
    都判定不了就记为冲突，并按 ``prefer`` 沿用原来的取值。
    """
    present = {key: value for key, value in values.items() if norm(value)}
    if not present:
        return "", FieldCheck(FIELD_MISSING, "", dict(values))
    if len(present) == 1:
        key, value = next(iter(present.items()))
        state = FIELD_AGREE if len(values) == 1 else FIELD_MISSING
        return value, FieldCheck(state, value, dict(values), basis=f"only:{key}")
    if len({norm(value) for value in present.values()}) == 1:
        chosen = present.get(prefer) or next(iter(present.values()))
        return chosen, FieldCheck(FIELD_AGREE, chosen, dict(values))
    for name, verify in (verifiers or {}).items():
        results = {key: verify(key, value) for key, value in present.items()}
        winners = [key for key, ok in results.items() if ok is True]
        losers = [key for key, ok in results.items() if ok is False]
        if len(winners) == 1 and losers:
            chosen = present[winners[0]]
            return chosen, FieldCheck(FIELD_VERIFIED, chosen, dict(values), basis=name)
    if ranker is not None:
        ranks = {key: ranker(key) for key in present}
        top = max(ranks.values())
        leaders = [key for key, rank in ranks.items() if rank == top]
        if len(leaders) == 1:
            chosen = present[leaders[0]]
            return chosen, FieldCheck(FIELD_VERIFIED, chosen, dict(values), basis="label")
    chosen = present.get(prefer) or next(iter(present.values()))
    return chosen, FieldCheck(FIELD_CONFLICT, chosen, dict(values), basis=f"prefer:{prefer}")


def _tax_id_flags(value: str) -> tuple:
    return ("checksum_failed",) if tax_id_checksum_ok(value) is False else ()


def _reconcile_fields(invoice, text, layout, layout_text, layout_parties, context) -> None:
    """把普通文本与版面文本两条读取路径的结果合并进 ``invoice`` 并记录逐字段比对。

    ``layout`` 为 None（没有版面文本，或 Aspose XML 这类只有一条路径的来源）时只记录
    单路径下的缺失，不做比较。
    """
    from .validator import supported_titles

    two = layout is not None
    checks = invoice.field_checks

    def candidates(text_value, layout_value) -> dict:
        return {"text": text_value, "layout": layout_value} if two else {"text": text_value}

    # 发票号码：标签定位优先于任意 20 位数字；同级冲突才算冲突。
    no_text, how_text = _find_invoice_no(text)
    no_layout, how_layout = _find_invoice_no(layout_text) if two else ("", "")
    hows = {"text": how_text, "layout": how_layout}
    chosen, check = _decide(
        candidates(no_text, no_layout), prefer="text", norm=_compact_digits,
        ranker=lambda key: _INVOICE_NO_RANK.get(hows[key], 0),
    )
    invoice.invoice_no, checks["invoice_no"] = chosen, check

    # 开票日期：只有一方是真实存在的日期时采用它。
    chosen, check = _decide(
        candidates(invoice.invoice_date, layout.invoice_date if two else ""), prefer="text",
        verifiers={"valid_date": lambda _key, value: is_valid_iso_date(value)},
    )
    if chosen and not is_valid_iso_date(chosen):
        check.flags = ("invalid_date",)
    invoice.invoice_date, checks["invoice_date"] = chosen, check

    # 购买方 / 销售方：版面文本带「购 / 销」锚点，找到时仍以它为准，但与普通文本的差异要留痕。
    titles = {compact_text(title) for title in supported_titles(context) if title}

    def configured(key, value):
        # 已配置的抬头只用来印证版面文本里的购买方；普通文本读到的抬头与之不符时按冲突处理，
        # 不因为它碰巧是已配置的抬头就改用它。
        if key == "layout":
            return compact_text(value) in titles
        return False if compact_text(value) not in titles else None

    text_parties = {
        "seller": invoice.seller, "seller_tax_id": invoice.seller_tax_id,
        "buyer_name": invoice.buyer_name, "buyer_tax_id": invoice.buyer_tax_id,
    }
    if two and layout_parties:
        l_seller, l_seller_tax, l_buyer, l_buyer_tax = layout_parties
        layout_values = {
            "seller": l_seller, "seller_tax_id": l_seller_tax,
            "buyer_name": l_buyer, "buyer_tax_id": l_buyer_tax,
        }

        def swapped(first: str, second: str, norm) -> bool:
            """普通文本把购销双方读反了：两方都有值，且恰好与版面文本互换。"""
            return bool(
                norm(text_parties[first]) and norm(text_parties[second])
                and norm(text_parties[first]) == norm(layout_values[second])
                and norm(text_parties[second]) == norm(layout_values[first])
            )

        names_swapped = swapped("seller", "buyer_name", compact_text)
        text_names = [
            _party_name_key(text_parties[name]) for name in ("seller", "buyer_name")
            if _party_name_key(text_parties[name])
        ]
        # Recover two names emitted as one text fragment only when the role
        # cells independently reproduce that entire fragment, in either order.
        layout_names = [_party_name_key(layout_values[name]) for name in ("seller", "buyer_name")]
        names_joined = all(layout_names) and len(text_names) == 1 and text_names[0] in {
            "".join(layout_names), "".join(reversed(layout_names)),
        }
        # Detached values may follow the entire item table in the plain stream.
        # Role cells locate them; exact standalone source lines corroborate them.
        source_names = {compact_text(line) for line in text.splitlines()}
        names_detached = not text_names and all(layout_names) and all(
            name in source_names for name in layout_names
        )
        ids_swapped = swapped("seller_tax_id", "buyer_tax_id", _normalize_tax_text)
        for name, tax_name in (("seller", "seller_tax_id"), ("buyer_name", "buyer_tax_id")):
            # 名称：普通文本可能读成竖排的税务监制章文字，这样的候选当作没读到。
            if names_swapped or names_joined or names_detached:
                # 版面文本的「购 / 销」标签是独立的角色依据。
                value = layout_values[name]
                checks[name] = FieldCheck(
                    FIELD_VERIFIED, value, {"text": text_parties[name], "layout": value}, basis="role_anchor",
                )
            else:
                verifiers = {"configured_title": configured} if (name == "buyer_name" and titles) else None
                chosen, checks[name] = _decide(
                    candidates(text_parties[name], layout_values[name]), prefer="layout",
                    norm=_party_name_key, verifiers=verifiers,
                )
                layout_values[name] = chosen
            # 税号：版面文本按列读取，空格子就是空，不去借普通文本里可能属于对方的税号。
            text_tax, layout_tax = text_parties[tax_name], layout_values[tax_name]
            if ids_swapped:
                tax_check = FieldCheck(
                    FIELD_VERIFIED, layout_tax, candidates(text_tax, layout_tax), basis="role_anchor",
                )
            elif text_tax and layout_tax:
                same = _normalize_tax_text(text_tax) == _normalize_tax_text(layout_tax)
                tax_check = FieldCheck(
                    FIELD_AGREE if same else FIELD_CONFLICT, layout_tax, candidates(text_tax, layout_tax),
                    basis="" if same else "prefer:layout",
                )
            else:
                tax_check = FieldCheck(
                    FIELD_MISSING, layout_tax, candidates(text_tax, layout_tax),
                    basis="layout_cell_empty" if text_tax else "",
                )
            tax_check.flags = _tax_id_flags(layout_tax)
            checks[tax_name] = tax_check
        invoice.seller, invoice.seller_tax_id = layout_values["seller"], layout_values["seller_tax_id"]
        invoice.buyer_name, invoice.buyer_tax_id = layout_values["buyer_name"], layout_values["buyer_tax_id"]
    else:
        for name, tax_name in (("seller", "seller_tax_id"), ("buyer_name", "buyer_tax_id")):
            _chosen, checks[name] = _decide(candidates(text_parties[name], ""), prefer="text")
            _chosen, tax_check = _decide(
                candidates(text_parties[tax_name], ""), prefer="text", norm=_normalize_tax_text,
            )
            tax_check.flags = _tax_id_flags(text_parties[tax_name])
            checks[tax_name] = tax_check

    _reconcile_total(invoice, layout)


def _reconcile_total(invoice, layout) -> None:
    """合并两条路径读到的价税合计、不含税合计、税额合计和大写金额，并选出总额。

    总额的来源按可信度：小写标签 / 大写+小写同行 > 大写与合计行印证 > 页面最大金额。
    两条路径的标签值不同时，看大写金额和「不含税 + 税额」哪个能印证；都印证不了就记冲突。
    """
    paths = {"text": invoice} if layout is None else {"text": invoice, "layout": layout}
    strong_sources = (TOTAL_SOURCE_LABEL, TOTAL_SOURCE_PAIR, TOTAL_SOURCE_DERIVED)
    labeled = {
        key: path.total_read for key, path in paths.items()
        if path.total_source in strong_sources and path.total_read is not None
    }
    fallback = {
        key: path.total_read for key, path in paths.items()
        if path.total_source == TOTAL_SOURCE_MAX_AMOUNT and path.total_read is not None
    }
    # 先把两条路径各自读到的合计字段取出来，下面会改写 invoice 本身。
    by_layout_first = [path for path in reversed(list(paths.values()))]
    pairs = [(p.subtotal, p.tax_total) for p in by_layout_first if p.subtotal is not None and p.tax_total is not None]
    word_reads = [(p.total_in_words, p.total_words_text) for p in by_layout_first if p.total_in_words is not None]
    word_texts = [p.total_words_text for p in by_layout_first if p.total_words_text]
    rates = sorted({rate for path in paths.values() for rate in path.tax_rates})

    def confirmations(value) -> list[str]:
        names = []
        if any(words_match_total(words, value) for words, _text in word_reads):
            names.append("words")
        if any(a + b == value for a, b in pairs):
            names.append("closure")
        return names

    def first_key(values: dict) -> str:
        return "text" if "text" in values else next(iter(values))

    if labeled:
        if len(set(labeled.values())) == 1:
            key = first_key(labeled)
            total, confirmed = labeled[key], confirmations(labeled[key])
            if confirmed:
                state, basis = FIELD_VERIFIED, "+".join(confirmed)
            elif len(paths) == 1:
                state, basis = FIELD_AGREE, "only:text"
            elif len(labeled) == len(paths):
                state, basis = FIELD_AGREE, ""
            else:
                state, basis = FIELD_MISSING, f"only:{key}"
        else:
            verified = {key: value for key, value in labeled.items() if confirmations(value)}
            if len(set(verified.values())) == 1:
                key = first_key(verified)
                total = verified[key]
                state, basis = FIELD_VERIFIED, "+".join(confirmations(total))
            else:
                total = labeled[first_key(labeled)]
                state, basis = FIELD_CONFLICT, "prefer:text"
        strong = [paths[key].total_source for key in labeled if labeled[key] == total]
        source = next((s for s in (TOTAL_SOURCE_LABEL, TOTAL_SOURCE_PAIR, TOTAL_SOURCE_DERIVED) if s in strong), "")
    elif fallback:
        total = fallback[first_key(fallback)]
        source, state, basis = TOTAL_SOURCE_MAX_AMOUNT, FIELD_MISSING, "max_amount"
    else:
        total, source, state, basis = None, "", FIELD_MISSING, ""

    candidates = {
        key: "" if key not in {**fallback, **labeled} else str({**fallback, **labeled}[key]) for key in paths
    }
    invoice.total = total if total is not None else Decimal("0")
    invoice.total_present = total is not None
    invoice.total_read = total
    invoice.total_source = source
    invoice.field_checks["total"] = FieldCheck(
        state, "" if total is None else str(total), candidates, basis=basis,
    )

    # 不含税 / 税额：优先能与总额闭合的一组，其次版面文本的一组。
    if total is not None:
        pairs = [pair for pair in pairs if pair[0] + pair[1] == total] or pairs
        word_reads = [read for read in word_reads if words_match_total(read[0], total)] or word_reads
    invoice.subtotal, invoice.tax_total = pairs[0] if pairs else (None, None)
    if word_reads:
        invoice.total_in_words, invoice.total_words_text = word_reads[0]
    else:
        # 读到了大写文字但折算不出数值：保留原文，让提醒能说明「无法解读」。
        invoice.total_in_words, invoice.total_words_text = None, (word_texts[0] if word_texts else "")
    invoice.tax_rates = rates


def _parse_invoice_text(text: str, source: str = "pdf", context=None) -> ParsedInvoice:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    lines = _normalize_party_lines(lines)

    invoice_no = _extract_invoice_no(text)
    invoice_date = _extract_invoice_date(text)

    seller_name, seller_tax_id, buyer_name, buyer_tax_id = _extract_parties(lines, context)
    if not seller_name:
        # 兜底走旧的「日期行下两行就是购买方」启发式
        buyer_name, buyer_tax_id = _extract_pdf_buyer(lines, context)
        seller_name = _extract_pdf_seller(lines, buyer_tax_id, buyer_name, context)
        seller_tax_id = ""

    # 总额优先按「价税合计」标签读取；页面最大金额只是最后的兜底，并标记为低可信。
    # 金额只允许同一行内的空格，避免行尾的 ¥ 把下一行的账号吞成巨额总额。
    fields = read_total_fields(text)
    total, total_source = select_total(fields)

    invoice = ParsedInvoice(
        invoice_no=invoice_no,
        invoice_date=invoice_date,
        seller=seller_name,
        buyer_name=buyer_name,
        buyer_tax_id=buyer_tax_id,
        total=total if total is not None else Decimal("0"),
        total_present=total is not None,
        source=source,
        seller_tax_id=seller_tax_id,
        subtotal=fields.subtotal,
        tax_total=fields.tax_total,
        total_in_words=fields.words,
        total_words_text=fields.words_text,
        total_source=total_source,
        total_read=total,
        tax_rates=list(fields.rates),
    )
    items = _parse_pdf_items(lines)
    if not items:
        items = _parse_columnar_pdf_items(lines)
    invoice.items.extend(items)
    return invoice


# --------------------------------------------------------------------------- 合并入口

def _is_electronic_invoice_xml(root: ET.Element) -> bool:
    """电子发票 XML 的根节点带 EIid / SellerName / BuyerName 等字段。"""
    for tag in ("EIid", "SellerName", "BuyerName"):
        if root.find(f".//{tag}") is not None:
            return True
    return False


def _aspose_text(path: Path) -> str:
    """把 Aspose PDF→XML 的版面 Glyphs 按行重建为 PDF 文本流形态。

    每个 Glyphs 的 RenderTransform 形如 ``a b c d x y``（x/y 为屏幕坐标系，页顶为 0，
    向下为正）。处理步骤：
    1. 按四舍五入整数 y 聚类成行（兼容 y 微小抖动）。
    2. 若一行内相邻 Glyphs 的 x 间距过大（> 200），视为双列布局（销售方/购买方
       信息块常见）——按该空隙拆成两行：左列紧接右列。
    """
    root = ET.parse(path).getroot()
    rows: dict[int, list[tuple[float, str]]] = {}
    for g in root.iter("Glyphs"):
        tx = g.find("Text")
        if tx is None or not tx.text:
            continue
        rt = (g.get("RenderTransform") or "").split()
        x, y = 0.0, 0.0
        if len(rt) >= 6:
            try:
                x, y = float(rt[4]), float(rt[5])
            except ValueError:
                pass
        else:
            origin = g.find("Origin")
            if origin is not None:
                x = float(origin.get("X") or 0)
        rows.setdefault(int(round(y)), []).append((x, tx.text))

    lines: list[str] = []
    for y in sorted(rows.keys()):
        sorted_row = sorted(rows[y], key=lambda p: p[0])
        # 双列检测：在排序后的 Glyphs 中找相邻 gap > 200 的位置，拆成左右两段
        groups: list[list[tuple[float, str]]] = [[sorted_row[0]]]
        for prev, cur in zip(sorted_row, sorted_row[1:]):
            if cur[0] - prev[0] > 200:
                groups.append([cur])
            else:
                groups[-1].append(cur)
        if len(groups) == 1:
            lines.append(" ".join(p[1] for p in groups[0]))
        else:
            lines.append(" ".join(p[1] for p in groups[0]))
            lines.append(" ".join(p[1] for p in groups[1]))
    return "\n".join(lines)


def parse_aspose_xml(path: str | Path, context=None) -> ParsedInvoice:
    """解析 Aspose PDF-转-XML 的版面 XML（Glyphs/Text 流）。

    把 Glyphs 按 PDF 坐标重排成行，再走与 PDF 相同的 `_parse_invoice_text` 启发式，
    用来兜底那些 pypdf 抽取破碎、但 Aspose 能拿到完整版面文字的发票。
    """
    path = Path(path)
    text = _aspose_text(path)
    invoice = _parse_invoice_text(text, source="aspose-xml", context=context)
    _reconcile_fields(invoice, text, None, None, None, context)
    return invoice


def _cross_check_pdf(invoice: ParsedInvoice, path, context) -> None:
    """Keep XML authoritative and report disagreements with the supplied PDF."""
    try:
        pdf = parse_pdf(path, context=context)
    except (OSError, ValueError, PyPdfError, DependencyError) as exc:
        if invoice.invoice_type == INVOICE_TYPE_RAILWAY and "缺少原始票据信息" in str(exc):
            invoice.source_warnings.append("随附铁路 PDF 缺少原始票据信息，尚未与 XML 核对，请检查发票文件。")
        else:
            invoice.source_warnings.append("随附 PDF 无法读取，尚未与 XML 核对，请检查发票文件。")
        return
    if not pdf.invoice_no and not pdf.seller and not pdf.railway and pdf.total_present is False:
        invoice.source_warnings.append("随附 PDF 未能读出发票内容，尚未与 XML 核对，请对照原件检查。")
        return
    if invoice.invoice_type != pdf.invoice_type:
        invoice.source_warnings.append("随附 PDF 与 XML 的发票类型不一致，尚未与 XML 核对，请检查发票文件。")
        return
    for name in ("invoice_no", "invoice_date", "seller", "seller_tax_id", "buyer_name", "buyer_tax_id", "total"):
        xml_value = str(getattr(invoice, name))
        pdf_value = str(getattr(pdf, name))
        if name == "total":
            if invoice.total_present is False or pdf.total_present is False:
                continue
            same = money(invoice.total) == money(pdf.total)
        else:
            if invoice.invoice_type == INVOICE_TYPE_RAILWAY:
                if not xml_value and not pdf_value:
                    continue
            elif not xml_value or not pdf_value:
                continue
            same = compact_text(xml_value) == compact_text(pdf_value)
        flags = _tax_id_flags(xml_value) if name.endswith("tax_id") else ()
        if name == "invoice_date" and not is_valid_iso_date(xml_value):
            flags = ("invalid_date",)
        invoice.field_checks[name] = FieldCheck(
            FIELD_AGREE if same else FIELD_CONFLICT, xml_value,
            {"xml": xml_value, "pdf": pdf_value}, basis="xml", flags=flags,
        )
    if invoice.invoice_type == INVOICE_TYPE_RAILWAY:
        for key in RAILWAY_FIELDS:
            xml_val = invoice.railway.get(key, "")
            pdf_val = pdf.railway.get(key, "")
            if (xml_val or pdf_val) and compact_text(xml_val) != compact_text(pdf_val):
                invoice.source_warnings.append("随附 PDF 与 XML 中的铁路客票信息不一致，请核对。")
                break


def parse_invoice_files(xml_path: str | Path | None = None, pdf_path: str | Path | None = None, context=None) -> ParsedInvoice:
    """给定 XML / PDF 路径（可只给其一），返回最优解析结果。

    三类 XML：
    - 铁路电子客票 XBRL XML（含 rai 命名空间）走 parse_railway_xbrl_root。
    - 电子发票 XML（根节点含 EIid/SellerName/...）走 _parse_general_xml_root，结构化可靠。
    - Aspose 从 PDF 转出来的版面 XML（Glyphs/Text 流）走 parse_aspose_xml，是 PDF 文本流的替代。
    自动识别：检测根节点的命名空间或标签名决定走哪条。
    """
    if xml_path:
        xml_file = Path(xml_path)
        root = safe_parse_xml_file(xml_file, max_bytes=16 * 1024 * 1024)
        if is_railway_xbrl(root):
            if xml_file.stat().st_size > MAX_RAILWAY_XML_BYTES:
                raise ValueError("XML 文件体积超出安全限制。")
            invoice = parse_railway_xbrl_root(root, source="xml")
            if pdf_path:
                invoice.source = "xml+pdf"
                _cross_check_pdf(invoice, pdf_path, context)
            return invoice
        if _is_electronic_invoice_xml(root):
            invoice = _parse_general_xml_root(root)
            if pdf_path:
                invoice.source = "xml+pdf"
                _cross_check_pdf(invoice, pdf_path, context)
            return invoice
        # 否则当作 Aspose 版面 XML
        invoice = parse_aspose_xml(xml_file, context=context)
        if pdf_path:
            invoice.source = "aspose-xml+pdf"
        return invoice
    if pdf_path:
        return parse_pdf(pdf_path, context=context)
    raise ValueError("至少需要提供 XML 或 PDF 之一。")
