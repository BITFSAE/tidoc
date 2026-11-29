"""Original railway files take priority over filenames; damaged files are never selectable."""
from __future__ import annotations

import pytest
from pypdf import PdfReader, PdfWriter
from pypdf._page import PageObject

from tidoc.engine import ParsedInvoice, parse_pdf
from tidoc.services import folder_import as scanner
from tests.test_railway_parser import _railway_xbrl_bytes, _write_railway_pdf


def _general_invoice_pdf(path, *, attachment_name="invoice原文.xml", attachment=b"<Invoice/>"):
    """普通数电发票 PDF：带页面文本，并附带一份非客票 XML 原文。"""
    from reportlab.pdfgen import canvas

    base = path.with_name(path.stem + "-base.pdf")
    page = canvas.Canvas(str(base), pagesize=(595, 842))
    page.drawString(60, 760, "电子发票 发票号码：26957000000103383662")
    page.drawString(60, 740, "开票日期：2026-11-20 购买方 示例单位 销售方 示例商店 价税合计 100.00")
    page.save()
    writer = PdfWriter(clone_from=PdfReader(str(base)))
    writer.add_attachment(attachment_name, attachment)
    with path.open("wb") as stream:
        writer.write(stream)
    return path


def test_original_pdf_bypasses_page_text_and_payment_inspection_filenames(tmp_path, monkeypatch):
    payload = _railway_xbrl_bytes()
    pdf = _write_railway_pdf(tmp_path / "示例旅客付款截图查验.pdf", [("railway.xml", payload)])
    xml = tmp_path / "名字完全不同.xml"
    xml.write_bytes(payload)
    def forbidden(*args, **kwargs):
        raise AssertionError("原版铁路客票应只读内嵌数据")
    monkeypatch.setattr(PageObject, "extract_text", forbidden)
    assert scanner.classify_pdf_attachment_type(pdf) == "invoice_pdf"
    assert scanner.extract_pdf_invoice_no(pdf) == "26990000000000000001"
    assert scanner._pdf_invoice_numbers(pdf) == {"26990000000000000001"}
    assert "26990000000000000001" in scanner._pdf_probe_text(pdf)
    scanned = scanner.scan_files([pdf, xml])
    assert len(scanned["groups"]) == 1 and scanned["matched_xml_count"] == 1
    assert not scanned["ignored"]
    assert {file["type"] for file in scanned["groups"][0]["files"]} == {"invoice_pdf", "invoice_xml"}


def test_scan_railway_xml_only_and_original_refund_are_selectable(tmp_path):
    xml = tmp_path / "独立原版.xml"
    xml.write_bytes(_railway_xbrl_bytes())
    refund = _write_railway_pdf(tmp_path / "退票原版.pdf", [("refund.xml", _railway_xbrl_bytes(
        invoice_no="26990000000000000002", business_type="退", fare="49.00"))])
    scanned = scanner.scan_files([xml, refund])
    assert scanned["invoice_xml_only_count"] == 1
    assert scanned["invoice_pdf_count"] == 1
    assert len(scanned["groups"]) == 2 and not scanned["ignored"]
    assert parse_pdf(refund).railway["business_type"] == "refund"


def test_scan_rejects_corrupt_xml_pdf_and_reprinted_railway_without_creating_groups(tmp_path):
    bad_pdf = tmp_path / "付款查验损坏.pdf"
    bad_pdf.write_bytes(b'{"error":"expired"}')
    bad_xml = tmp_path / "损坏.xml"
    bad_xml.write_bytes(b"<Invoice><broken>")
    reprint = tmp_path / "重新打印保存.pdf"
    writer = PdfWriter(); writer.add_blank_page(width=595, height=396)
    writer.add_metadata({"/Title": "电子发票（铁路电子客票） 发票号码：26990000000000000001"})
    with reprint.open("wb") as stream:
        writer.write(stream)
    scanned = scanner.scan_files([bad_pdf, bad_xml, reprint])
    assert scanned["groups"] == [] and scanned["ungrouped"] == []
    assert len(scanned["ignored"]) == 3
    reasons = {file["name"]: file["warning"] for file in scanned["ignored"]}
    assert "PDF 文件无法读取" in reasons[bad_pdf.name]
    assert "XML 文件无法读取" in reasons[bad_xml.name]
    assert "原版" in reasons[reprint.name]


def test_safe_general_scanned_pdf_stays_selectable(tmp_path):
    pdf = _write_railway_pdf(tmp_path / "扫描票面.pdf")
    scanned = scanner.scan_files([pdf])
    assert scanned["invoice_pdf_count"] == 1
    assert not scanned["ignored"]


def test_general_invoice_pdf_with_large_xml_attachment_still_parses_and_scans(tmp_path):
    """数电发票 PDF 自带的 XML 原文超出客票限制时，普通发票仍能按页面文本识别。"""
    oversized = b"<Invoice>" + b"x" * (2 * 1024 * 1024) + b"</Invoice>"
    pdf = _general_invoice_pdf(tmp_path / "普通发票.pdf", attachment=oversized)

    parsed = parse_pdf(pdf)
    assert parsed.invoice_type == "general"
    assert parsed.invoice_no == "26957000000103383662"

    scanned = scanner.scan_files([pdf])
    assert scanned["invoice_pdf_count"] == 1
    assert not scanned["ignored"]
    assert scanner.classify_pdf_attachment_type(pdf) == "invoice_pdf"
    assert scanner.extract_pdf_invoice_no(pdf) == "26957000000103383662"


def test_railway_named_attachment_oversized_still_reports_the_limit(tmp_path):
    oversized = b"<xbrl>" + b"x" * (2 * 1024 * 1024) + b"</xbrl>"
    pdf = _general_invoice_pdf(tmp_path / "客票.xml", attachment_name="rai_issuer_big.xml",
                               attachment=oversized)
    with pytest.raises(ValueError, match="安全限制"):
        parse_pdf(pdf)


def test_unreadable_pdf_classification_and_number_extraction_do_not_raise(tmp_path):
    broken = tmp_path / "坏文件.pdf"
    broken.write_bytes(b"not a pdf")
    assert scanner.classify_pdf_attachment_type(broken) == "invoice_pdf"
    assert scanner.extract_pdf_invoice_no(broken) == ""
    scanned = scanner.scan_files([broken])
    assert scanned["groups"] == [] and len(scanned["ignored"]) == 1
    assert "PDF 文件无法读取" in scanned["ignored"][0]["warning"]


def test_personal_railway_xml_can_be_attached_without_buyer_or_seller(api, tmp_path):
    xml = tmp_path / "个人铁路票.xml"
    xml.write_bytes(_railway_xbrl_bytes(purchaser_name="", purchaser_uscc=""))
    profile = api.profiles.create("示例报账人", "示例审核人")
    eid = api.entries.create(profile["id"], parsed=ParsedInvoice(invoice_no="26990000000000000001"))
    result = api.add_attachment(eid, str(xml), "invoice_xml")
    assert result["ok"], result
    assert result["data"]["type"] == "invoice_xml"


def test_reparse_upgrades_old_nonmanual_number_date_and_protects_manual_date(api, tmp_path):
    profile = api.profiles.create("示例报账人", "示例审核人")
    pdf = _write_railway_pdf(tmp_path / "原版.pdf", [("invoice.xml", _railway_xbrl_bytes())])
    eid = api.entries.create(profile["id"], parsed=ParsedInvoice(invoice_no="旧识别号码", invoice_date="2026-01-01"))
    api.attachments.add(eid, pdf, "invoice_pdf")
    result = api.reparse_entries([eid])
    assert result["ok"], result
    assert result["data"]["results"][0]["ok"], result
    upgraded = api.entries.get(eid)
    assert upgraded["invoice_no"] == "26990000000000000001"
    assert upgraded["invoice_date"] == "2026-11-27"
    assert upgraded["invoice_type"] == "railway"
    assert any(h["field"] == "[本地重新识别]invoice_no" for h in upgraded["history"])
    api.entries.correct_locked_field(eid, "invoice_date", "2026-11-01", profile["id"])
    assert api.reparse_entries([eid])["data"]["results"][0]["ok"]
    assert api.entries.get(eid)["invoice_date"] == "2026-11-01"


def test_reparse_preserves_manual_invoice_number_and_can_clear_old_railway_metadata(api, tmp_path):
    profile = api.profiles.create("示例报账人", "示例审核人")
    pdf = _write_railway_pdf(tmp_path / "原版车票.pdf", [("invoice.xml", _railway_xbrl_bytes())])
    original = parse_pdf(pdf)
    eid = api.entries.create(profile["id"], parsed=original)
    attachment = api.attachments.add(eid, pdf, "invoice_pdf")
    api.entries.correct_locked_field(eid, "invoice_no", "人工确认号码", profile["id"])
    assert api.reparse_entries([eid])["data"]["results"][0]["ok"]
    assert api.entries.get(eid)["invoice_no"] == "人工确认号码"
    ordinary = tmp_path / "普通发票.xml"
    ordinary.write_text("<Invoice><EIid>人工确认号码</EIid><BuyerName>示例学校</BuyerName></Invoice>", encoding="utf-8")
    api.attachments.delete(attachment["id"])
    api.attachments.add(eid, ordinary, "invoice_xml")
    assert api.reparse_entries([eid])["data"]["results"][0]["ok"]
    final = api.entries.get(eid)
    assert final["invoice_type"] == "general" and final["railway"] == {}


def test_same_filename_does_not_pair_different_railway_invoice_numbers(tmp_path):
    pdf = _write_railway_pdf(tmp_path / "同一趟行程.pdf", [("invoice.xml", _railway_xbrl_bytes())])
    xml = tmp_path / "同一趟行程.xml"
    xml.write_bytes(_railway_xbrl_bytes(invoice_no="26990000000000000002"))
    result = scanner.scan_files([pdf, xml])
    assert result["matched_xml_count"] == 0
    assert len(result["groups"]) == 2
    assert all(len(group["files"]) == 1 for group in result["groups"])
