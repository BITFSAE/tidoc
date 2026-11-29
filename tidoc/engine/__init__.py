"""解析引擎：发票 XML/PDF 解析、金额闭合校验。移植自 invoice2docx/engine.py。"""

from .models import (
    CHECK_BLOCKED,
    CHECK_PASS,
    CHECK_WARNING,
    INVOICE_TYPE_GENERAL,
    INVOICE_TYPE_RAILWAY,
    CheckIssue,
    CheckResult,
    FieldCheck,
    ParsedInvoice,
    ParsedItem,
    RecognitionContext,
    PolicyContext,
)
from .money import d, fmt_decimal, fmt_money, money, parse_amount
from .validator import (
    EXPECTED_BUYER_TAX_IDS,
    SUPPORTED_TITLES,
    TAX_ID_FOUNDATION,
    TAX_ID_UNIVERSITY,
    TITLE_FOUNDATION,
    TITLE_UNIVERSITY,
    check_invoice,
    expected_tax_ids,
    normalize_tax_id,
    set_title_profiles,
    supported_titles,
    title_profiles,
)

_PARSER_EXPORTS = {
    "clean_item_name",
    "parse_xml",
    "parse_pdf",
    "parse_aspose_xml",
    "parse_invoice_files",
    "parse_railway_xml",
}


def __getattr__(name):
    if name in _PARSER_EXPORTS:
        from . import parser

        return getattr(parser, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

__all__ = [
    "CHECK_BLOCKED",
    "CHECK_PASS",
    "CHECK_WARNING",
    "INVOICE_TYPE_GENERAL",
    "INVOICE_TYPE_RAILWAY",
    "CheckIssue",
    "CheckResult",
    "FieldCheck",
    "ParsedInvoice",
    "ParsedItem",
    "RecognitionContext",
    "PolicyContext",
    "d",
    "parse_amount",
    "money",
    "fmt_money",
    "fmt_decimal",
    "clean_item_name",
    "parse_xml",
    "parse_pdf",
    "parse_aspose_xml",
    "parse_invoice_files",
    "parse_railway_xml",
    "check_invoice",
    "SUPPORTED_TITLES",
    "EXPECTED_BUYER_TAX_IDS",
    "TITLE_UNIVERSITY",
    "TITLE_FOUNDATION",
    "TAX_ID_UNIVERSITY",
    "TAX_ID_FOUNDATION",
    "normalize_tax_id",
    "set_title_profiles",
    "title_profiles",
    "supported_titles",
    "expected_tax_ids",
]
