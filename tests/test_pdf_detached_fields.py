"""Fictional PDFs with amounts, rates and currency emitted out of visual order."""
from decimal import Decimal

import pytest

from tidoc.engine import ParsedInvoice, parse_pdf
from tidoc.engine.models import FIELD_VERIFIED
from tidoc.engine.fields import uscc_check_char


BUYER = '测试采购单位'
SELLER = '测试材料有限公司'
BUYER_ID = '9111000071000001A'
BUYER_ID += uscc_check_char(BUYER_ID)
SELLER_ID = '91110000MA00ABCDE'
SELLER_ID += uscc_check_char(SELLER_ID)
NUMBER = '26110000000000000009'


def make_detached_pdf(path, *, rate='13', tax='1.30', total='11.30', words='壹拾壹圆叁角整'):
    pytest.importorskip('reportlab')
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfgen import canvas

    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    drawing = canvas.Canvas(str(path), pagesize=(610, 400))
    text = drawing.beginText()
    text.setFont('STSong-Light', 9)

    def put(x, y, value):
        text.setTextOrigin(x, y)
        text.textOut(value)

    # Static labels precede all values; each textOut shares the same text object.
    for x, value in [(50, '项目名称'), (122, '规格型号'), (189, '单  位'),
                     (263, '数  量'), (333, '单  价'), (408, '金  额'),
                     (448, '税率/征收率'), (551, '税  额')]:
        put(x, 238, value)
    for x in (32, 317):
        put(x, 294, '名称：')
        put(x, 268, '统一社会信用代码/纳税人识别号：')
    for x, y, value in [(441, 356, '发票号码：'), (441, 340, '开票日期：'),
                        (21, 305, '购买方信息'), (305, 305, '销售方信息'),
                        (200, 356, '电子发票（普通发票）'), (418, 110.06, '（小写）'),
                        (50, 110.06, '价税合计（大写）'), (53, 128, '合         计')]:
        put(x, y, value)
    for i, value in enumerate('下载次数：1'):
        put(593, 305 - i * 9, value)
    for x, value in [(285.5, '1'), (338.5, '10.00'), (411.5, '10.00'),
                     (562, tax), (463.25, rate + '%'), (15.59, '*金属制品*测试螺丝'),
                     (121, 'M4*12'), (198.5, '个')]:
        put(x, 228.24, value)
    put(121, 215.84, '-100个')
    for x, y, value in [(55, 294, BUYER), (483, 356, NUMBER),
                        (483, 340, '2026年11月27日'), (340, 294, SELLER),
                        (177, 110, words), (458, 111, total),
                        (411.5, 128, '10.00'), (562, 128, tax),
                        (167, 268, BUYER_ID), (452, 268, SELLER_ID),
                        (452, 111, '¥'), (404.9, 128, '¥'), (555.5, 128, '¥')]:
        put(x, y, value)
    drawing.drawText(text)
    drawing.save()
    return path


@pytest.mark.parametrize('rate,tax,total,words', [
    ('13', '1.30', '11.30', '壹拾壹圆叁角整'),
    ('1', '0.10', '10.10', '壹拾圆壹角整'),
])
def test_detached_values_are_recovered_from_positions(tmp_path, rate, tax, total, words):
    path = make_detached_pdf(tmp_path / 'fictional.pdf', rate=rate, tax=tax, total=total, words=words)
    before = path.read_bytes()
    parsed = parse_pdf(path)
    assert parsed.invoice_no == NUMBER
    assert (parsed.buyer_name, parsed.seller) == (BUYER, SELLER)
    assert (parsed.buyer_tax_id, parsed.seller_tax_id) == (BUYER_ID, SELLER_ID)
    assert parsed.total == Decimal(total)
    assert parsed.subtotal + parsed.tax_total == parsed.total == parsed.total_in_words
    assert parsed.tax_rates == [Decimal(rate)]
    assert parsed.field_checks['total'].state == FIELD_VERIFIED
    assert parsed.field_checks['buyer_name'].state == FIELD_VERIFIED
    assert len(parsed.items) == 1
    assert parsed.items[0].actual_name == '测试螺丝'
    assert parsed.items[0].spec == 'M4*12-100个'
    assert parsed.items[0].quantity == 1
    assert parsed.items[0].total == Decimal(total)
    assert path.read_bytes() == before


@pytest.mark.parametrize('changes', [{'words': '玖拾圆整'}, {'tax': '9.99'}])
def test_positioned_total_requires_both_independent_checks(tmp_path, changes):
    parsed = parse_pdf(make_detached_pdf(tmp_path / 'inconsistent.pdf', **changes))
    assert not parsed.total_present


@pytest.mark.parametrize('mode', ['missing', 'saved', 'manual', 'cleared', 'manual_title', 'subtotal'])
def test_reparse_repairs_missing_total_and_punctuation_title(api, tmp_path, mode):
    path = make_detached_pdf(tmp_path / 'fictional.pdf')
    profile = api.profiles.create('测试报账人', '')
    entry_id = api.entries.create(profile['id'], parsed=ParsedInvoice(
        invoice_no=NUMBER, buyer_name='小 计' if mode == 'subtotal' else '：', seller='下载次数',
        total=Decimal('0'), total_present=False, source='pdf',
    ))
    api.attachments.add(entry_id, path, 'invoice_pdf')
    api.entries.update_field(entry_id, 'actual_item_name', '人工品名', profile['id'])
    api.entries.update_field(entry_id, 'paid_amount', '12.00', profile['id'])
    if mode == 'saved':
        api.db.conn.execute('UPDATE entries SET total=? WHERE id=?', ('12.00', entry_id))
        api.db.conn.commit()
    elif mode in {'manual', 'cleared'}:
        api.entries.correct_locked_field(entry_id, 'total', '12.00', profile['id'])
        if mode == 'cleared':
            api.db.conn.execute('UPDATE entries SET total=? WHERE id=?', ('', entry_id))
            api.db.conn.commit()
    elif mode == 'manual_title':
        api.entries.correct_locked_field(entry_id, 'title', '用户分区', profile['id'])
    before = api.entries.get(entry_id)
    result = api.reparse_entries([entry_id])
    assert result['ok'] and result['data']['results'][0]['ok'], result
    entry = api.entries.get(entry_id)
    assert entry['total'] == ('11.30' if mode in {'missing', 'manual_title', 'subtotal'} else before['total'])
    assert entry['title'] == ('用户分区' if mode == 'manual_title' else BUYER)
    assert entry['buyer_name'] == BUYER
    assert entry['seller'] == SELLER
    assert entry['fields']['paid_amount'] == before['fields']['paid_amount']
    assert entry['fields']['actual_item_name']['current'] == '人工品名'
    assert entry['items'][0]['spec'] == 'M4*12-100个'


def test_repeated_headers_and_detached_party_values(monkeypatch, tmp_path):
    from tidoc.engine import parser

    header = '小 计\n名称： 名称：\n单 位 数 量 单 价 金 额 税率 /征收率 税 额\n项目名称 规格型号\n'
    plain = header * 3 + (
        '*用品*样品\n盒\n大号\n件 2 5.00 10.00 13% 1.30\n'
        '*用品*样品\n盒\n-1.00 13% -0.13\n'
        f'{NUMBER}\n2026年12月01日\n{BUYER}\n{BUYER_ID}\n{SELLER}\n{SELLER_ID}\n'
        '价税合计（小写）¥10.17'
    )
    label = '统一社会信用代码/纳税人识别号：'
    layout = (
        f'发票号码：{NUMBER}\n开票日期：2026年12月01日\n'
        f'购购购{"名称：  名称：" * 3}{BUYER}销销销{SELLER}\n'
        f'信信信{label * 6}{BUYER_ID}信信信{SELLER_ID}\n'
        '价税合计（小写）¥10.17'
    )
    monkeypatch.setattr(parser, '_pdf_text', lambda _: plain)
    monkeypatch.setattr(parser, '_pdf_layout_text', lambda _: layout)
    invoice = parse_pdf(tmp_path / 'repeated.pdf')
    assert (invoice.buyer_name, invoice.buyer_tax_id) == (BUYER, BUYER_ID)
    assert (invoice.seller, invoice.seller_tax_id) == (SELLER, SELLER_ID)
    for key in ('buyer_name', 'buyer_tax_id', 'seller', 'seller_tax_id'):
        assert invoice.field_checks[key].state == 'agree'
    item, = invoice.items
    assert (item.actual_name, item.spec, item.unit, item.quantity) == ('样品盒', '大号', '件', 2)
    assert item.total == invoice.total == Decimal('10.17')


def test_detached_discount_keeps_different_wrapped_product_separate():
    from tidoc.engine.parser import _parse_pdf_items

    items = _parse_pdf_items([
        '*用品*样品', '盒', '件 2 5.00 10.00 13% 1.30',
        '*用品*样品', '袋', '-1.00 13% -0.13',
    ])
    assert [(item.actual_name, item.total) for item in items] == [
        ('样品盒', Decimal('11.30')), ('样品袋', Decimal('-1.13')),
    ]
