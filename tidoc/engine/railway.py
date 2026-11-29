"""铁路电子客票（XBRL）解析：读取 12306 原版 PDF 内嵌或独立的 rai XBRL XML。"""

from __future__ import annotations

import xml.etree.ElementTree as ET
import xml.parsers.expat as expat
import zlib
from decimal import Decimal
from pathlib import Path

from .fields import is_valid_iso_date, tax_id_checksum_ok
from .models import (
    FIELD_AGREE,
    FIELD_MISSING,
    FIELD_VERIFIED,
    INVOICE_TYPE_RAILWAY,
    RAILWAY_BUSINESS_REFUND,
    RAILWAY_BUSINESS_SALE,
    RAILWAY_BUSINESS_UNKNOWN,
    TOTAL_SOURCE_XML,
    FieldCheck,
    ParsedInvoice,
)
from .money import parse_amount

RAI_NAMESPACE = "http://xbrl.mof.gov.cn/taxonomy/2021-11-30/rai"
XBRL_INSTANCE_NAMESPACE = "http://www.xbrl.org/2003/instance"
XSI_NAMESPACE = "http://www.w3.org/2001/XMLSchema-instance"

MAX_RAILWAY_XML_BYTES = 1024 * 1024
MAX_PDF_ATTACHMENTS = 32
MAX_PDF_XML_TOTAL_BYTES = 4 * MAX_RAILWAY_XML_BYTES

REPRINTED_RAILWAY_PDF_ERROR = (
    "该铁路电子客票 PDF 缺少原始票据信息（可能是浏览器重新打印或另存的文件），"
    "请提供 12306 原版电子发票 PDF 或配套 XML。"
)

_BUSINESS_TYPE_MAP = {
    "售": RAILWAY_BUSINESS_SALE,
    "退": RAILWAY_BUSINESS_REFUND,
}


def xml_rate_percent(text: str) -> Decimal | None:
    """XML 里的税率写成小数（0.130000 / 0.09），统一成百分数；已经是百分数的原样保留。"""
    rate = parse_amount(text.rstrip("%"))
    if rate is None or rate < 0:
        return None
    percent = rate * 100 if rate <= 1 and "%" not in text else rate
    return Decimal(format(percent.normalize(), "f"))


def safe_parse_xml_bytes(data: bytes, *, max_bytes: int = MAX_RAILWAY_XML_BYTES) -> ET.Element:
    """使用 expat 严格解析 XML 字节流，限制体积并禁止 DTD/外部实体。"""
    if not isinstance(data, (bytes, bytearray)):
        raise ValueError("XML 内容必须是字节序列。")
    if len(data) > max_bytes:
        raise ValueError("XML 文件体积超出安全限制。")
    if not data.strip():
        raise ValueError("XML 内容为空。")

    parser = expat.ParserCreate(namespace_separator=" ")

    def _forbid_dtd(*_args):
        raise ValueError("XML 禁止包含 DTD 或外部实体声明。")

    parser.StartDoctypeDeclHandler = _forbid_dtd
    parser.EntityDeclHandler = _forbid_dtd
    parser.UnparsedEntityDeclHandler = _forbid_dtd
    parser.ExternalEntityRefHandler = _forbid_dtd
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)

    builder = ET.TreeBuilder()

    def _ns_tag(name: str) -> str:
        if " " in name:
            ns, local = name.split(" ", 1)
            return f"{{{ns}}}{local}"
        return name

    def _start(name: str, attrs: dict[str, str]) -> None:
        builder.start(_ns_tag(name), {_ns_tag(k): v for k, v in attrs.items()})

    def _end(name: str) -> None:
        builder.end(_ns_tag(name))

    parser.StartElementHandler = _start
    parser.EndElementHandler = _end
    parser.CharacterDataHandler = builder.data

    try:
        parser.Parse(bytes(data), True)
        root = builder.close()
    except expat.ExpatError as exc:
        raise ValueError(f"XML 格式无效：{exc}") from exc
    if root is None:
        raise ValueError("XML 缺少根节点。")
    return root


def safe_parse_xml_file(path: str | Path, *, max_bytes: int = MAX_RAILWAY_XML_BYTES) -> ET.Element:
    """读取并安全解析 XML 文件，先检查文件大小再加载内存。"""
    file_path = Path(path)
    if file_path.stat().st_size > max_bytes:
        raise ValueError("XML 文件体积超出安全限制。")
    return safe_parse_xml_bytes(file_path.read_bytes(), max_bytes=max_bytes)


def is_railway_xbrl(root: ET.Element) -> bool:
    """判断 XML 根节点及其后代是否属于国税/铁路电子客票 rai XBRL 命名空间。"""
    prefix = f"{{{RAI_NAMESPACE}}}"
    return any(isinstance(el.tag, str) and el.tag.startswith(prefix) for el in root.iter())


def _element_text(el: ET.Element | None) -> str:
    if el is None:
        return ""
    if el.get(f"{{{XSI_NAMESPACE}}}nil") == "true":
        return ""
    return (el.text or "").strip()


def parse_railway_xbrl_root(root: ET.Element, *, source: str = "xml") -> ParsedInvoice:
    """将铁路电子客票 XBRL ElementTree 解析为 ParsedInvoice。

    严格限制为单票结构：禁止多上下文、重复标签或上下文/发票字段冲突；
    原文无 seller 时保持空串，不伪造销售方；退票费保留正金额 Fare。
    """
    if not is_railway_xbrl(root):
        raise ValueError("XML 不是铁路电子客票 XBRL 格式。")

    xbrl_prefix = f"{{{XBRL_INSTANCE_NAMESPACE}}}"
    rai_prefix = f"{{{RAI_NAMESPACE}}}"

    contexts = list(root.iter(f"{xbrl_prefix}context"))
    if len(contexts) > 1:
        raise ValueError("铁路电子客票 XML 包含多个客票上下文，暂不支持单文件多票。")
    context_id = (contexts[0].get("id") or "").strip() if contexts else ""

    identifiers = list(root.iter(f"{xbrl_prefix}identifier"))
    if len(identifiers) > 1:
        raise ValueError("铁路电子客票 XML 包含多个实体标识，暂不支持单文件多票。")
    context_identifier = _element_text(identifiers[0]) if identifiers else ""

    instants = list(root.iter(f"{xbrl_prefix}instant"))
    if len(instants) > 1:
        raise ValueError("铁路电子客票 XML 包含多个日期上下文，暂不支持单文件多票。")
    context_instant = _element_text(instants[0]) if instants else ""

    fields: dict[str, str] = {}
    context_refs: set[str] = set()
    for el in root.iter():
        if not isinstance(el.tag, str) or not el.tag.startswith(rai_prefix):
            continue
        local = el.tag[len(rai_prefix):]
        if local in fields:
            raise ValueError(f"铁路电子客票 XML 包含重复字段 {local}，疑似多票或冲突数据。")
        fields[local] = _element_text(el)
        ref = (el.get("contextRef") or "").strip()
        if ref:
            context_refs.add(ref)

    if context_id and any(ref != context_id for ref in context_refs):
        raise ValueError("铁路电子客票 XML 中的 contextRef 与上下文定义不一致。")
    if len(context_refs) > 1:
        raise ValueError("铁路电子客票 XML 引用了多个上下文，暂不支持单文件多票。")

    invoice_no = fields.get("ElectronicInvoiceRailwayETicketNumber", "")
    date_of_issue = fields.get("DateOfIssue", "")
    fare_text = fields.get("Fare", "")
    ticket_number = fields.get("ETicketNumber", "")
    train_number = fields.get("TrainNumber", "")

    if not any((invoice_no, ticket_number, fare_text, train_number)):
        raise ValueError("铁路电子客票 XML 缺少核心票面字段。")

    if context_identifier and invoice_no and context_identifier != invoice_no:
        raise ValueError("铁路电子客票 XML 中的发票号码与上下文标识不一致。")
    if context_instant and date_of_issue and context_instant != date_of_issue:
        raise ValueError("铁路电子客票 XML 中的开票日期与上下文日期不一致。")

    business_type_raw = fields.get("TypeOfBusiness", "")
    business_type = _BUSINESS_TYPE_MAP.get(business_type_raw, RAILWAY_BUSINESS_UNKNOWN)

    total = parse_amount(fare_text)
    subtotal = parse_amount(fields.get("TotalAmountExcludingTax", ""))
    tax_total = parse_amount(fields.get("TaxAmount", ""))

    tax_rates: list[Decimal] = []
    rate_text = fields.get("TaxRate", "")
    if rate_text:
        rate = xml_rate_percent(rate_text)
        if rate is not None:
            tax_rates.append(rate)

    buyer_name = fields.get("NameOfPurchaser", "")
    buyer_tax_id = fields.get("UnifiedSocialCreditCodeOfPurchaser", "")

    railway = {
        "passenger_name": fields.get("Name", ""),
        "departure_station": fields.get("DepartureStation", ""),
        "arrival_station": fields.get("DestinationStation", ""),
        "train_number": train_number,
        "travel_date": fields.get("TravelDate", ""),
        "departure_time": fields.get("DepartureTime", ""),
        "seat_class": fields.get("SeatLevel", ""),
        "carriage": fields.get("Carriage", ""),
        "seat_number": fields.get("Seat", ""),
        "ticket_number": ticket_number,
        "business_type": business_type,
        "business_type_raw": business_type_raw,
        # 只保留票面/XML 原始遮罩值，绝不推断完整证件号。
        "passenger_id": fields.get("IdNumber", ""),
    }

    field_checks: dict[str, FieldCheck] = {}
    if total is None:
        field_checks["total"] = FieldCheck(
            FIELD_MISSING, "", {source: fare_text}, basis="unreadable" if fare_text else "absent"
        )
    else:
        field_checks["total"] = FieldCheck(
            FIELD_VERIFIED,
            str(total),
            {source: str(total)},
            basis="railway_xbrl",
        )

    if invoice_no:
        field_checks["invoice_no"] = FieldCheck(
            FIELD_VERIFIED, invoice_no, {source: invoice_no}, basis="railway_xbrl"
        )
    else:
        field_checks["invoice_no"] = FieldCheck(
            FIELD_MISSING, "", {source: ""}, basis="absent"
        )

    if date_of_issue:
        date_ok = is_valid_iso_date(date_of_issue)
        field_checks["invoice_date"] = FieldCheck(
            FIELD_VERIFIED if date_ok else FIELD_AGREE,
            date_of_issue,
            {source: date_of_issue},
            basis="railway_xbrl",
            flags=() if date_ok else ("invalid_date",),
        )
    else:
        field_checks["invoice_date"] = FieldCheck(
            FIELD_MISSING, "", {source: ""}, basis="absent"
        )

    if buyer_name:
        field_checks["buyer_name"] = FieldCheck(
            FIELD_VERIFIED, buyer_name, {source: buyer_name}, basis="railway_xbrl"
        )

    if buyer_tax_id:
        checksum = tax_id_checksum_ok(buyer_tax_id)
        flags = ("checksum_failed",) if checksum is False else ()
        field_checks["buyer_tax_id"] = FieldCheck(
            FIELD_AGREE if checksum is False else FIELD_VERIFIED,
            buyer_tax_id,
            {source: buyer_tax_id},
            basis="railway_xbrl",
            flags=flags,
        )

    return ParsedInvoice(
        invoice_no=invoice_no,
        invoice_date=date_of_issue,
        seller="",
        buyer_name=buyer_name,
        buyer_tax_id=buyer_tax_id,
        total=total if total is not None else Decimal("0"),
        items=[],
        source=source,
        total_present=total is not None,
        seller_tax_id="",
        subtotal=subtotal,
        tax_total=tax_total,
        total_source=TOTAL_SOURCE_XML if total is not None else "",
        total_read=total,
        tax_rates=tax_rates,
        field_checks=field_checks,
        invoice_type=INVOICE_TYPE_RAILWAY,
        railway=railway,
    )


def parse_railway_xml(path: str | Path, *, source: str = "xml") -> ParsedInvoice:
    """解析独立的铁路电子客票 XBRL XML 文件。"""
    root = safe_parse_xml_file(path, max_bytes=MAX_RAILWAY_XML_BYTES)
    return parse_railway_xbrl_root(root, source=source)


def _bounded_attachment_xml(attachment) -> bytes:
    """Bound decompression before allocating XML; only the original PDF's stream formats are accepted."""
    stream = attachment._embedded_file
    data = stream._data
    if len(data) > MAX_RAILWAY_XML_BYTES:
        raise ValueError("PDF 内嵌客票 XML 体积超出安全限制。")
    filters = stream.get("/Filter")
    if not filters:
        return bytes(data)
    if isinstance(filters, (list, tuple)) and len(filters) == 1:
        filters = filters[0]
    if filters not in ("/FlateDecode", "/Fl"):
        raise ValueError("PDF 内嵌客票 XML 的压缩格式暂不支持，请提供原版 PDF 或配套 XML。")
    params = stream.get("/DecodeParms")
    if params:
        if isinstance(params, (list, tuple)) and len(params) == 1:
            params = params[0]
        if params and (not hasattr(params, "get") or params.get("/Predictor", 1) != 1):
            raise ValueError("PDF 内嵌客票 XML 的压缩格式暂不支持，请提供原版 PDF 或配套 XML。")
    try:
        decoder = zlib.decompressobj()
        raw = decoder.decompress(data, MAX_RAILWAY_XML_BYTES + 1)
    except zlib.error as exc:
        raise ValueError("PDF 内嵌客票 XML 压缩数据损坏。") from exc
    if len(raw) > MAX_RAILWAY_XML_BYTES or decoder.unconsumed_tail:
        raise ValueError("PDF 内嵌客票 XML 体积超出安全限制。")
    if not decoder.eof:
        raise ValueError("PDF 内嵌客票 XML 压缩数据不完整。")
    return raw


def extract_railway_from_pdf_path(path: Path) -> ParsedInvoice | None:
    """Read physical XML attachments lazily, without extracting page text or unrelated binaries."""
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    reader = PdfReader(str(path))
    railway_roots: list[ET.Element] = []
    seen_objects: set[object] = set()
    inspected = 0
    xml_bytes = 0
    ns_bytes = RAI_NAMESPACE.encode("utf-8")
    for attachment in reader.attachment_list:
        try:
            spec = attachment.pdf_object
            ref = getattr(spec, "indirect_reference", None)
            identity = (ref.idnum, ref.generation) if ref is not None else id(spec)
            if identity in seen_objects:
                continue
            seen_objects.add(identity)
            names = [str(attachment.name or "").lower(), str(attachment.alternative_name or "").lower()]
            is_rai_named = any("rai_issuer" in name for name in names)
            if not (is_rai_named or any(name.endswith(".xml") for name in names)
                    or attachment.subtype in ("/application/xml", "/text/xml")):
                continue
            inspected += 1
            if inspected > MAX_PDF_ATTACHMENTS:
                # 只限制真正解压的附件的数量与总体积；超限时停止检查，不拖垮普通发票识别。
                break
            try:
                raw = _bounded_attachment_xml(attachment)
            except ValueError:
                # 部分数电发票自带 XML 原文附件。不是客票附件时，体积或压缩格式
                # 不受支持只说明这份附件用不上，不能因此让整张普通发票读不出来。
                if is_rai_named:
                    raise
                continue
        except PyPdfError:
            # 单个附件读不出来时继续看其他附件，也保留按页面文本识别普通发票的路径。
            continue
        xml_bytes += len(raw)
        if xml_bytes > MAX_PDF_XML_TOTAL_BYTES:
            break
        has_rai_ns = ns_bytes in raw[:8192]
        try:
            root = safe_parse_xml_bytes(raw, max_bytes=MAX_RAILWAY_XML_BYTES)
        except ValueError:
            if is_rai_named or has_rai_ns or b"<!DOCTYPE" in raw[:4096].upper():
                raise
            continue
        if is_railway_xbrl(root):
            railway_roots.append(root)
        elif is_rai_named:
            raise ValueError("PDF 内嵌的铁路客票附件缺少有效 XBRL 结构。")
    if len(railway_roots) > 1:
        raise ValueError("PDF 内嵌了多份铁路电子客票数据，暂不支持单文件多票，请拆分为单张客票。")
    if railway_roots:
        return parse_railway_xbrl_root(railway_roots[0], source="pdf")
    return None


def looks_like_reprinted_railway_pdf(text: str) -> bool:
    """判断无内嵌附件的 PDF 文本是否属于重新打印/另存的铁路电子客票。"""
    compact = "".join((text or "").split()).replace("（", "(").replace("）", ")")
    if not compact:
        return False
    if "电子发票(铁路电子客票)" in compact:
        return True
    return "铁路电子客票" in compact and ("电子客票号" in compact or "乘车日期" in compact)
