"""铁路电子客票 XBRL 解析、校验、安全性与序列化契约测试（全部使用虚构合成数据）。"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from pypdf import PdfWriter
from pypdf.errors import PyPdfError

import tidoc.engine.parser as parser_module
from tidoc.engine import (
    CHECK_BLOCKED,
    CHECK_PASS,
    CHECK_WARNING,
    INVOICE_TYPE_GENERAL,
    INVOICE_TYPE_RAILWAY,
    ParsedInvoice,
    PolicyContext,
    check_invoice,
    parse_invoice_files,
    parse_pdf,
    parse_railway_xml,
    parse_xml,
)
from tidoc.engine.models import FIELD_AGREE, FIELD_CONFLICT, FIELD_VERIFIED, RAILWAY_FIELDS
from tidoc.engine.railway import MAX_RAILWAY_XML_BYTES, RAI_NAMESPACE
from tidoc.services.bindle import _validated_recognition_data

FICTIONAL_BUYER = "示例大学"
FICTIONAL_USCC = "91110000MA0000001L"
FICTIONAL_OTHER_BUYER = "其他示例单位"
FICTIONAL_CONTEXT = PolicyContext(
    ({"id": "t1", "name": FICTIONAL_BUYER, "tax_id": FICTIONAL_USCC},)
)


def _railway_xbrl_bytes(
    *,
    invoice_no: str = "26990000000000000001",
    date_of_issue: str = "2026-11-27",
    business_type: str = "售",
    departure: str = "北京南",
    destination: str = "上海虹桥",
    train_number: str = "G1234",
    travel_date: str = "2026-11-20",
    departure_time: str = "09:15",
    seat_level: str = "二等座",
    carriage: str = "05车",
    seat: str = "08A号",
    fare: str = "553.00",
    ticket_number: str = "1999000000000000000000001",
    passenger_id: str = "1101011999****1234",
    passenger_name: str = "测试旅客",
    wo_tax: str = "507.34",
    tax_rate: str = "0.09",
    tax_amount: str = "45.66",
    purchaser_name: str = FICTIONAL_BUYER,
    purchaser_uscc: str = FICTIONAL_USCC,
    context_id: str = "As_Of_2026_11_27",
    context_identifier: str | None = None,
    context_instant: str | None = None,
    extra_xml: str = "",
) -> bytes:
    ident = invoice_no if context_identifier is None else context_identifier
    inst = date_of_issue if context_instant is None else context_instant

    def tag(name: str, value: str) -> str:
        if value == "":
            return f'<rai:{name} contextRef="{context_id}" xsi:nil="true"/>'
        return f'<rai:{name} contextRef="{context_id}">{value}</rai:{name}>'

    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<xbrl xmlns="http://www.xbrl.org/2003/instance" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        f'xmlns:rai="{RAI_NAMESPACE}">'
        f'<context id="{context_id}">'
        f'<entity><identifier scheme="http://xbrl.mof.gov.cn">{ident}</identifier></entity>'
        f'<period><instant>{inst}</instant></period>'
        '</context>'
        '<unit id="CNY"><measure>iso4217:CNY</measure></unit>'
        f'{tag("TypeOfVoucher", "电子发票（铁路电子客票）")}'
        f'{tag("ElectronicInvoiceRailwayETicketNumber", invoice_no)}'
        f'{tag("DateOfIssue", date_of_issue)}'
        f'{tag("IssueParty", "")}'
        f'{tag("IssuePartyCode", "")}'
        f'{tag("TypeOfBusiness", business_type)}'
        f'{tag("DepartureStation", departure)}'
        f'{tag("DestinationStation", destination)}'
        f'{tag("TrainNumber", train_number)}'
        f'{tag("TravelDate", travel_date)}'
        f'{tag("DepartureTime", departure_time)}'
        f'{tag("SeatLevel", seat_level)}'
        f'{tag("Carriage", carriage)}'
        f'{tag("Seat", seat)}'
        f'{tag("Fare", fare)}'
        f'{tag("ETicketNumber", ticket_number)}'
        f'{tag("IdNumber", passenger_id)}'
        f'{tag("Name", passenger_name)}'
        f'{tag("TotalAmountExcludingTax", wo_tax)}'
        f'{tag("TaxRate", tax_rate)}'
        f'{tag("TaxAmount", tax_amount)}'
        f'{tag("NameOfPurchaser", purchaser_name)}'
        f'{tag("UnifiedSocialCreditCodeOfPurchaser", purchaser_uscc)}'
        f'{extra_xml}'
        '</xbrl>'
    )
    return xml.encode("utf-8")


def _write_railway_pdf(
    path: Path,
    attachments: list[tuple[str, bytes]] | None = None,
) -> Path:
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=396)
    for name, payload in attachments or []:
        writer.add_attachment(name, payload)
    with path.open("wb") as fh:
        writer.write(fh)
    return path


def test_parse_railway_pdf_embedded_xbrl_without_calling_text_extraction(tmp_path, monkeypatch):
    xml_bytes = _railway_xbrl_bytes()
    pdf_path = _write_railway_pdf(
        tmp_path / "任意文件名_报账人甲.pdf",
        [("rai_issuer_20261127_26990000000000000001.xml", xml_bytes)],
    )

    def fail_text(_path):
        raise AssertionError("不应调用普通 PDF 文本提取路径")

    monkeypatch.setattr(parser_module, "_pdf_text", fail_text)

    parsed = parse_pdf(pdf_path, context=FICTIONAL_CONTEXT)

    assert parsed.invoice_type == INVOICE_TYPE_RAILWAY
    assert parsed.source == "pdf"
    assert parsed.invoice_no == "26990000000000000001"
    assert parsed.invoice_date == "2026-11-27"
    assert parsed.seller == ""
    assert parsed.seller_tax_id == ""
    assert parsed.buyer_name == FICTIONAL_BUYER
    assert parsed.buyer_tax_id == FICTIONAL_USCC
    assert parsed.total == Decimal("553.00")
    assert parsed.total_present is True
    assert parsed.subtotal == Decimal("507.34")
    assert parsed.tax_total == Decimal("45.66")
    assert parsed.tax_rates == [Decimal("9")]
    assert parsed.items == []

    assert set(parsed.railway.keys()) == set(RAILWAY_FIELDS)
    assert parsed.railway == {
        "passenger_name": "测试旅客",
        "departure_station": "北京南",
        "arrival_station": "上海虹桥",
        "train_number": "G1234",
        "travel_date": "2026-11-20",
        "departure_time": "09:15",
        "seat_class": "二等座",
        "carriage": "05车",
        "seat_number": "08A号",
        "ticket_number": "1999000000000000000000001",
        "business_type": "sale",
        "business_type_raw": "售",
        "passenger_id": "1101011999****1234",
    }
    assert parsed.invoice_no != parsed.railway["ticket_number"]
    for field_name in ("total", "invoice_no", "invoice_date", "buyer_name", "buyer_tax_id"):
        check_entry = parsed.field_checks[field_name]
        assert check_entry.state == FIELD_VERIFIED
        assert check_entry.basis == "railway_xbrl"

    result = check_invoice(parsed, expected_title=FICTIONAL_BUYER, context=FICTIONAL_CONTEXT)
    assert result.status == CHECK_PASS
    assert result.message == ""
    assert result.issues == []


def test_parse_railway_refund_fee_is_positive_expense(tmp_path):
    xml_bytes = _railway_xbrl_bytes(
        invoice_no="26990000000000000002",
        business_type="退",
        departure="上海虹桥",
        destination="北京南",
        train_number="G1235",
        fare="49.00",
        wo_tax="46.23",
        tax_rate="0.06",
        tax_amount="2.77",
        ticket_number="1999000000000000000000002",
        extra_xml=(
            '<rai:AmountRefunded contextRef="As_Of_2026_11_27" xsi:nil="true"/>'
            '<rai:FareOfOriginalRailwayTicket contextRef="As_Of_2026_11_27" xsi:nil="true"/>'
        ),
    )
    pdf_path = _write_railway_pdf(
        tmp_path / "refund.pdf",
        [("rai_issuer_20261127_26990000000000000002.xml", xml_bytes)],
    )

    parsed = parse_pdf(pdf_path)

    assert parsed.invoice_type == INVOICE_TYPE_RAILWAY
    assert parsed.total == Decimal("49.00")
    assert parsed.subtotal == Decimal("46.23")
    assert parsed.tax_total == Decimal("2.77")
    assert parsed.tax_rates == [Decimal("6")]
    assert parsed.railway["business_type"] == "refund"
    assert parsed.railway["business_type_raw"] == "退"

    result = check_invoice(parsed, expected_title=FICTIONAL_BUYER, context=FICTIONAL_CONTEXT)
    assert result.status == CHECK_PASS
    assert result.issues == []


def test_parse_standalone_railway_xml_and_cross_check_with_pdf(tmp_path):
    xml_bytes = _railway_xbrl_bytes()
    xml_path = tmp_path / "rai_ticket.xml"
    xml_path.write_bytes(xml_bytes)

    via_xml = parse_xml(xml_path)
    via_railway = parse_railway_xml(xml_path)
    via_files = parse_invoice_files(xml_path=xml_path)
    for parsed in (via_xml, via_railway, via_files):
        assert parsed.invoice_type == INVOICE_TYPE_RAILWAY
        assert parsed.source == "xml"
        assert parsed.total == Decimal("553.00")
        assert parsed.railway["train_number"] == "G1234"

    matching_pdf = _write_railway_pdf(
        tmp_path / "match.pdf",
        [("rai_issuer_20261127_26990000000000000001.xml", xml_bytes)],
    )
    paired = parse_invoice_files(xml_path=xml_path, pdf_path=matching_pdf, context=FICTIONAL_CONTEXT)
    assert paired.source == "xml+pdf"
    assert paired.source_warnings == []
    assert paired.field_checks["total"].state == FIELD_AGREE
    assert check_invoice(paired, expected_title=FICTIONAL_BUYER, context=FICTIONAL_CONTEXT).status == CHECK_PASS

    mismatched_pdf = _write_railway_pdf(
        tmp_path / "conflict.pdf",
        [("rai_issuer_20261127_26990000000000000001.xml", _railway_xbrl_bytes(fare="560.00", train_number="G9999"))],
    )
    conflicted = parse_invoice_files(xml_path=xml_path, pdf_path=mismatched_pdf, context=FICTIONAL_CONTEXT)
    assert conflicted.field_checks["total"].state == FIELD_CONFLICT
    assert any("铁路客票信息不一致" in w for w in conflicted.source_warnings)
    assert check_invoice(conflicted, expected_title=FICTIONAL_BUYER, context=FICTIONAL_CONTEXT).status == CHECK_WARNING


def test_parse_railway_personal_ticket_with_empty_buyer_and_seller(tmp_path):
    xml_bytes = _railway_xbrl_bytes(purchaser_name="", purchaser_uscc="")
    xml_path = tmp_path / "personal.xml"
    xml_path.write_bytes(xml_bytes)

    parsed = parse_xml(xml_path)
    assert parsed.invoice_type == INVOICE_TYPE_RAILWAY
    assert parsed.buyer_name == ""
    assert parsed.buyer_tax_id == ""
    assert parsed.seller == ""

    result = check_invoice(parsed, context=FICTIONAL_CONTEXT)
    assert result.status == CHECK_WARNING
    assert "未能识别购买方抬头" in result.message
    assert "销售方" not in result.message
    assert "物品明细" not in result.message


def test_parse_railway_reprinted_pdf_and_corrupt_pdf_are_rejected(tmp_path, monkeypatch):
    reprinted = _write_railway_pdf(tmp_path / "reprinted.pdf")
    monkeypatch.setattr(
        parser_module,
        "_pdf_text",
        lambda _p: "电子发票（铁路电子客票）\n开票日期: 2026年11月27日\n电子客票号: 1999000000000000000000001\n票价: ￥553.00",
    )
    with pytest.raises(ValueError, match="缺少原始票据信息"):
        parse_pdf(reprinted)

    # Also test XML+reprinted PDF preserves XML with warning
    xml_path = tmp_path / "ticket.xml"
    xml_path.write_bytes(_railway_xbrl_bytes())
    paired = parse_invoice_files(xml_path=xml_path, pdf_path=reprinted, context=FICTIONAL_CONTEXT)
    assert paired.total == Decimal("553.00")
    assert any("缺少原始票据信息" in w for w in paired.source_warnings)

    corrupt = tmp_path / "corrupt.pdf"
    corrupt.write_bytes(b'{"succ_flag":"-5","error_msg":"login"}')
    with pytest.raises(PyPdfError):
        parse_pdf(corrupt)


def test_railway_xml_security_and_conflict_limits(tmp_path):
    # 1. Oversized standalone XML
    huge_xml = tmp_path / "huge.xml"
    huge_xml.write_bytes(_railway_xbrl_bytes(extra_xml="<!--" + ("A" * MAX_RAILWAY_XML_BYTES) + "-->"))
    with pytest.raises(ValueError, match="体积超出安全限制"):
        parse_xml(huge_xml)

    # 2. Oversized embedded XML in PDF
    huge_pdf = _write_railway_pdf(
        tmp_path / "huge.pdf",
        [("rai_issuer_huge.xml", _railway_xbrl_bytes(extra_xml="<!--" + ("A" * MAX_RAILWAY_XML_BYTES) + "-->"))],
    )
    with pytest.raises(ValueError, match="体积超出安全限制"):
        parse_pdf(huge_pdf)

    # 3. DTD / ENTITY forbidden
    dtd_xml = tmp_path / "dtd.xml"
    dtd_xml.write_bytes(b'<?xml version="1.0"?><!DOCTYPE xbrl [<!ENTITY e "1">]><xbrl/>')
    with pytest.raises(ValueError, match="DTD"):
        parse_xml(dtd_xml)

    dtd_pdf = _write_railway_pdf(
        tmp_path / "dtd.pdf",
        [("rai_issuer_dtd.xml", b'<?xml version="1.0"?><!DOCTYPE xbrl [<!ENTITY e "1">]><xbrl/>')],
    )
    with pytest.raises(ValueError, match="DTD"):
        parse_pdf(dtd_pdf)

    # 4. Multiple railway attachments in one PDF
    multi_pdf = _write_railway_pdf(
        tmp_path / "multi.pdf",
        [
            ("rai_issuer_1.xml", _railway_xbrl_bytes(invoice_no="26990000000000000001")),
            ("rai_issuer_2.xml", _railway_xbrl_bytes(invoice_no="26990000000000000002")),
        ],
    )
    with pytest.raises(ValueError, match="多份铁路电子客票"):
        parse_pdf(multi_pdf)

    # 5. Duplicate tag inside single XBRL
    dup_xml = tmp_path / "dup.xml"
    dup_xml.write_bytes(
        _railway_xbrl_bytes(extra_xml='<rai:Fare contextRef="As_Of_2026_11_27">999.00</rai:Fare>')
    )
    with pytest.raises(ValueError, match="重复字段"):
        parse_xml(dup_xml)

    # 6. Identifier conflict inside single XBRL
    conflict_xml = tmp_path / "id_conflict.xml"
    conflict_xml.write_bytes(_railway_xbrl_bytes(context_identifier="26990000000000000099"))
    with pytest.raises(ValueError, match="上下文标识不一致"):
        parse_xml(conflict_xml)


def test_railway_validator_checks_business_type_closure_dates_and_title(tmp_path):
    xml_path = tmp_path / "bad.xml"
    xml_path.write_bytes(
        _railway_xbrl_bytes(
            business_type="改签",
            travel_date="2026-02-30",
            wo_tax="500.00",
            tax_amount="45.00",
            purchaser_name=FICTIONAL_OTHER_BUYER,
            purchaser_uscc="91110000MA0000001X",
        )
    )
    parsed = parse_xml(xml_path)
    assert parsed.railway["business_type"] == "unknown"
    assert parsed.railway["business_type_raw"] == "改签"

    result = check_invoice(parsed, expected_title=FICTIONAL_BUYER, context=FICTIONAL_CONTEXT)
    issue_codes = {issue.code for issue in result.issues}
    assert result.status == CHECK_BLOCKED
    assert {"total_not_closed", "railway_travel_date_invalid", "railway_business_type_unknown", "buyer_tax_id_checksum"} <= issue_codes


def test_parsed_invoice_serialization_compatibility_and_strict_validation(tmp_path):
    # General invoice with empty railway omits new keys in to_dict()
    general = ParsedInvoice(invoice_no="26990000000000000010", total=Decimal("10.00"))
    general_dict = general.to_dict()
    assert "invoice_type" not in general_dict
    assert "railway" not in general_dict

    # Old serialized record without new keys restores cleanly
    restored_general = ParsedInvoice.from_dict(general_dict)
    assert restored_general.invoice_type == INVOICE_TYPE_GENERAL
    assert restored_general.railway == {}

    # Top-level unknown keys are safely dropped (OCR compatibility)
    with_extra = ParsedInvoice.from_dict({**general_dict, "closure_pass": True, "unknown_top": 123})
    assert with_extra.to_dict() == general_dict

    # Railway invoice round-trip
    xml_path = tmp_path / "rai.xml"
    xml_path.write_bytes(_railway_xbrl_bytes())
    railway_inv = parse_xml(xml_path)
    railway_dict = railway_inv.to_dict()
    assert railway_dict["invoice_type"] == INVOICE_TYPE_RAILWAY
    assert railway_dict["railway"]["passenger_id"] == "1101011999****1234"
    roundtrip = ParsedInvoice.from_dict(railway_dict)
    assert roundtrip == railway_inv
    assert roundtrip.to_dict() == railway_dict

    # Untrusted bindle payloads must be rejected safely
    bad_payloads = [
        {"invoice_type": "flight"},
        {"invoice_type": 123},
        {"invoice_type": None},
        {"invoice_type": "railway", "railway": []},
        {"invoice_type": "railway", "railway": None},
        {"invoice_type": "railway", "railway": "bad"},
        {"invoice_type": "railway", "railway": {"unknown_key": "x"}},
        {"invoice_type": "railway", "railway": {"passenger_name": 123}},
        {"invoice_type": "railway", "railway": {"passenger_name": None}},
        {"invoice_type": "railway", "railway": {"passenger_name": ["a"]}},
        {"invoice_type": "railway", "railway": {"business_type": "invalid"}},
    ]
    for bad in bad_payloads:
        with pytest.raises(ValueError):
            ParsedInvoice.from_dict(bad)
        with pytest.raises(ValueError, match="识别记录无法读取"):
            _validated_recognition_data(json.dumps(bad))


def test_pdf_attachment_alternative_name_is_one_physical_ticket(tmp_path):
    from pypdf.generic import TextStringObject
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=396)
    attachment = writer.add_attachment("original.xml", _railway_xbrl_bytes())
    attachment.alternative_name = TextStringObject("rai_issuer_alternative.xml")
    path = tmp_path / "alias.pdf"
    writer.write(path)
    assert parse_pdf(path).invoice_no == "26990000000000000001"


def test_pdf_does_not_decompress_unrelated_binary_attachments(tmp_path, monkeypatch):
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=396)
    writer.add_attachment("rai_issuer.xml", _railway_xbrl_bytes())
    writer.add_attachment("unrelated.bin", b"x" * (5 * 1024 * 1024))
    path = tmp_path / "unrelated.pdf"
    writer.write(path)
    from pypdf.generic import DecodedStreamObject, EncodedStreamObject

    def forbidden_data(_self):
        raise AssertionError("generic decompression must not read unrelated binary content")

    monkeypatch.setattr(DecodedStreamObject, "get_data", forbidden_data)
    monkeypatch.setattr(EncodedStreamObject, "get_data", forbidden_data)
    assert parse_pdf(path).invoice_type == "railway"


def test_pdf_compressed_xml_cannot_expand_past_limit_even_with_false_declared_size(tmp_path):
    from pypdf.generic import NameObject, NumberObject
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=396)
    attachment = writer.add_attachment("rai_issuer.xml", b"x" * (MAX_RAILWAY_XML_BYTES + 1))
    attachment.size = NumberObject(12)
    ef = attachment.pdf_object["/EF"]
    ef[NameObject("/F")] = writer._add_object(attachment._embedded_file.flate_encode())
    writer.compress_identical_objects(remove_unreferenced=True)
    path = tmp_path / "expansion.pdf"
    writer.write(path)
    assert path.stat().st_size < 10000
    with pytest.raises(ValueError, match="体积超出安全限制"):
        parse_pdf(path)


@pytest.mark.parametrize("business", ["售", "退"])
def test_missing_passenger_and_journey_generate_recognition_reminders(tmp_path, business):
    path = tmp_path / "missing.xml"
    path.write_bytes(_railway_xbrl_bytes(
        business_type=business, passenger_name="", departure="", destination="",
        travel_date="", train_number="", ticket_number="",
    ))
    result = check_invoice(parse_xml(path))
    assert result.status == CHECK_WARNING
    codes = {issue.code for issue in result.issues}
    assert {"railway_passenger_name_missing", "railway_departure_station_missing",
            "railway_arrival_station_missing", "railway_travel_date_missing",
            "railway_ticket_number_missing"} <= codes
