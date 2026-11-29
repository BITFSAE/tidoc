"""Fictional railway tickets for screenshots of the real application."""
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

from pypdf import PdfWriter

from .data import Backend, TAX_IDS, UNIVERSITY


def seed(api, work_dir: Path) -> None:
    backend = Backend(api)
    work_dir.mkdir(parents=True, exist_ok=True)
    profiles = {profile['name']: profile['id'] for profile in backend.list_profiles()}
    batch = backend.create_batch('11 月差旅报账', '往返车票按乘车人核对，中转票分别保留。')
    # The batch also includes ordinary invoices, so the screenshots exercise the mixed list.
    ordinary = [entry['id'] for entry in api.entries.list()
                if entry['invoice_no'] in ('26999000000000000101', '26999000000000000102')]
    backend.add_entries_to_batch(batch['id'], ordinary)
    rows = [
        ('周明', '张三', '北京丰台', '合肥', 'Z225', '2026-11-14', '21:57', '244.50', '售', '硬卧'),
        ('周明', '张三', '合肥南', '北京南', 'G56', '2026-11-23', '11:41', '492.50', '售', '二等座'),
        ('周明', '张三', '合肥', '北京丰台', 'Z227', '2026-11-23', '21:32', '49.00', '退', '硬卧'),
        ('林禾', '李四', '合肥', '六安', 'K8392', '2026-11-23', '18:06', '69.50', '售', '硬座'),
        ('林禾', '李四', '六安', '北京丰台', 'Z227', '2026-11-23', '20:02', '230.50', '售', '硬卧'),
        ('ALEXANDER CHEN', '张三', '北京丰台', '合肥', 'Z225', '2026-11-14', '21:57', '252.50', '售', '硬卧'),
    ]
    for index, (passenger, owner, departure, arrival, train, date, time, amount, business, seat) in enumerate(rows):
        number = f'26999000000000000{301 + index}'
        rate = Decimal('0.06' if business == '退' else '0.09')
        subtotal = (Decimal(amount) / (1 + rate)).quantize(Decimal('0.01'))
        values = {
            'TypeOfVoucher': '电子发票（铁路电子客票）',
            'ElectronicInvoiceRailwayETicketNumber': number, 'DateOfIssue': '2026-11-27',
            'TypeOfBusiness': business, 'DepartureStation': departure, 'DestinationStation': arrival,
            'TrainNumber': train, 'TravelDate': date, 'DepartureTime': time, 'SeatLevel': seat,
            'Carriage': '05车', 'Seat': '013号上铺' if seat == '硬卧' else '13B号',
            'Fare': amount, 'ETicketNumber': f'999990000000000000000{index:03d}',
            'IdNumber': '9999992000****0000', 'Name': passenger,
            'TotalAmountExcludingTax': str(subtotal), 'TaxRate': str(rate),
            'TaxAmount': str(Decimal(amount) - subtotal), 'NameOfPurchaser': UNIVERSITY,
            'UnifiedSocialCreditCodeOfPurchaser': TAX_IDS[UNIVERSITY],
        }
        xml = ('<?xml version="1.0" encoding="UTF-8"?>'
               '<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" '
               'xmlns:rai="http://xbrl.mof.gov.cn/taxonomy/2021-11-30/rai">' +
               ''.join(f'<rai:{key}>{escape(value)}</rai:{key}>' for key, value in values.items()) +
               '</xbrli:xbrl>').encode()
        path = work_dir / f'{number}-铁路电子客票.pdf'
        writer = PdfWriter()
        writer.add_blank_page(width=595, height=397)
        writer.add_attachment(f'rai_issuer_{number}.xml', xml)
        writer.write(path)
        entry = backend.create_entry(profiles[owner], pdf_path=str(path))
        backend.add_entries_to_batch(batch['id'], [entry['id']])
        backend.add_tag([entry['id']], '差旅')
        backend.update_field(entry['id'], 'paid_amount', amount)
        if business == '退':
            backend.update_field(entry['id'], 'notes', '原行程取消，申报退票手续费。')
        api.entries.recompute_status(entry['id'])
        api.entries.mark_invoice_recognized(entry['id'])
        api.db.conn.execute('UPDATE entries SET updated_at=? WHERE id=?',
                            (f'2026-11-29T12:00:{59-index:02d}', entry['id']))
    api.db.conn.commit()
