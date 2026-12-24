"""Railway facts survive the output projection without becoming goods or claimants."""
from copy import deepcopy
import zipfile
from xml.etree import ElementTree as ET

from tidoc.services.export_context import build_export_context, project_entry
from tidoc.services.exports import GENERIC_COLUMNS, GENERIC_OVERVIEW, write_xlsx
from tidoc_print.context import project_railway


def ticket(*, business='sale', amount='492.50'):
    return {
        'id': 'ticket-' + business, 'profile_id': 'claimant', 'invoice_type': 'railway',
        'invoice_no': '26999000000000000301', 'invoice_date': '2026-11-27',
        'buyer_name': '示例采购单位', 'buyer_tax_id': 'EXAMPLE', 'seller': '',
        'total': amount, 'fields': {'notes': {'current': ''}}, 'items': [],
        'railway': {'passenger_name': '=ALEX CHEN', 'departure_station': '合肥南',
                    'arrival_station': '北京南', 'train_number': 'G56',
                    'travel_date': '2026-11-23', 'departure_time': '11:41',
                    'seat_class': '二等座', 'ticket_number': '999990000000000000000001',
                    'business_type': business, 'passenger_id': '999999****0000'},
    }


def test_ticket_projection_preserves_separate_identity_dates_and_fee_semantics():
    raw = ticket(business='refund', amount='49.00')
    before = deepcopy(raw)
    context = build_export_context([raw], profiles={'claimant': {'name': '报账测试人'}})
    entry = context['entries'][0]
    assert entry['claimant']['name'] == '报账测试人'
    railway = project_railway(raw)
    assert railway['passenger_name'] == '=ALEX CHEN'
    assert entry['invoice']['date'] == '2026-11-27'
    assert railway['travel_date'] == '2026-11-23'
    assert railway['business_label'] == '退票费'
    assert entry['total'] == context['totals']['invoice'] == '49.00'
    assert 'passenger_id' not in railway
    assert 'railway' not in entry and 'invoice_type' not in entry
    assert context['rows'][0]['actual_name'] == '合肥南 → 北京南（退票费）'
    assert context['rows'][0]['quantity'] is None
    assert entry['items'] == []
    assert raw == before


def test_generic_overview_adds_ticket_columns_only_for_ticket_selection(tmp_path):
    before = deepcopy(GENERIC_COLUMNS)
    normal = {'id': 'normal', 'total': '100.00', 'fields': {}, 'invoice_no': '26999000000000000302'}
    for name, entries in [('mixed', [normal, ticket()]), ('ordinary', [normal])]:
        context = build_export_context(entries, output=GENERIC_OVERVIEW)
        path = write_xlsx(context, GENERIC_OVERVIEW, tmp_path / (name + '.xlsx'), railway_entries=entries)
        with zipfile.ZipFile(path) as archive:
            sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
        ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        text = ''.join(sheet.itertext())
        if name == 'mixed':
            assert all(label in text for label in ('乘车人', '出发站', '到达站', '乘车日期', '铁路客票', '普通发票'))
            assert '2026-11-23' in text and '2026-11-27' in text
            assert '=ALEX CHEN' in text
            assert sheet.findall('.//s:f', ns) == []
            assert len(sheet.findall('s:cols/s:col', ns)) > len(GENERIC_COLUMNS)
        else:
            assert '乘车人' not in text
            assert len(sheet.findall('s:cols/s:col', ns)) == len(GENERIC_COLUMNS)
    assert GENERIC_COLUMNS == before


def test_general_projection_does_not_expose_stray_railway_data():
    value = ticket()
    value['invoice_type'] = 'general'
    projected = project_entry(value)
    assert 'invoice_type' not in projected and 'railway' not in projected
    assert project_railway(value) == {}


def test_planned_overview_keeps_core_ticket_facts_outside_printer_context(api):
    from decimal import Decimal
    from tidoc.engine.models import ParsedInvoice

    profile = api.profiles.create('报账测试人', '')
    raw = ticket()
    parsed = ParsedInvoice(invoice_type='railway', railway=raw['railway'],
                           invoice_no=raw['invoice_no'], invoice_date=raw['invoice_date'],
                           buyer_name='示例采购单位', total=Decimal('492.50'))
    entry_id = api.entries.create(profile['id'], parsed=parsed)
    planner = api._export_planner()
    plan = planner.preview([entry_id], ['generic_overview'])
    assert plan['ok'], plan['diagnostics']
    job = planner.run(plan['plan_id'])
    assert job['status'] == 'completed', job['diagnostics']
    with zipfile.ZipFile(job['files'][0]['path']) as archive:
        text = archive.read('xl/worksheets/sheet1.xml').decode()
    assert '乘车人' in text and '=ALEX CHEN' in text and '2026-11-23' in text
    saved = planner.jobs.get(job['id'])
    file = saved['snapshot']['files'][0]
    assert file['railway_entries'][0]['railway']['departure_station'] == '合肥南'
    assert 'railway' not in file['context']['entries'][0]
    assert 'railway' not in file['context']['rows'][0]['entry']
    # Historical output is regenerated from the saved ticket facts even after local deletion.
    api.entries.delete(entry_id)
    regenerated = planner.regenerate(job['id'])
    assert regenerated['status'] == 'completed', regenerated['diagnostics']
    with zipfile.ZipFile(regenerated['files'][0]['path']) as archive:
        regenerated_text = archive.read('xl/worksheets/sheet1.xml').decode()
    assert regenerated_text == text


def test_all_railway_pdf_bundle_defaults_to_four_up_a4_landscape_while_mixed_stays_single_page(api, tmp_path):
    from decimal import Decimal
    from pypdf import PdfReader, PdfWriter
    from tidoc.engine.models import ParsedInvoice

    profile = api.profiles.create('报账测试人', '示例审核人')
    bitfsae = next(s for s in api.adapters.list_schemes() if s['package_id'] == 'org.bitfsae.reimbursement')
    api.adapters.complete_adapter_setup(bitfsae['id'])
    rev_id = api.adapters.get_scheme(bitfsae['id'])['current_revision_id']
    raw = ticket()

    railway_ids = []
    for index in range(5):
        pdf = tmp_path / f'ticket-{index}.pdf'
        writer = PdfWriter()
        writer.add_blank_page(width=595, height=397)
        writer.write(pdf)
        parsed = ParsedInvoice(
            invoice_type='railway',
            railway={**raw['railway'], 'ticket_number': f'99999000000000000{index:03d}'},
            invoice_no=f'2699900000000000040{index}',
            invoice_date='2026-11-27',
            buyer_name='北京理工大学',
            buyer_tax_id='12100000400009127B',
            total=Decimal('244.50'),
        )
        eid = api.entries.create(profile['id'], parsed=parsed, scheme_id=bitfsae['id'], scheme_revision_id=rev_id)
        api.attachments.add(eid, pdf, 'invoice_pdf')
        railway_ids.append(eid)

    planner = api._export_planner()
    # All-railway batch defaults to 4-up A4 landscape (5 tickets -> 2 landscape A4 sheets).
    rail_plan = planner.preview(railway_ids, ['materials'])
    assert rail_plan['ok'], rail_plan['diagnostics']
    rail_job = planner.run(rail_plan['plan_id'])
    assert rail_job['status'] == 'completed', rail_job['diagnostics']
    rail_pages = PdfReader(rail_job['files'][0]['path']).pages
    assert len(rail_pages) == 2
    assert float(rail_pages[0].mediabox.width) > float(rail_pages[0].mediabox.height)
    assert 'No.1-4' in rail_pages[0].extract_text()

    # Explicit 'preserve' override restores 1 page per ticket.
    entry0 = api.entries.get(railway_ids[0])
    binding = f"{entry0['scheme_id']}:{entry0['scheme_revision_id']}"
    single_plan = planner.preview(
        railway_ids,
        ['materials'],
        {'output_options_by_binding': {binding: {'materials': {'pdf': {'page_layout': 'preserve'}}}}},
    )
    assert single_plan['ok'], single_plan['diagnostics']
    single_job = planner.run(single_plan['plan_id'])
    assert len(PdfReader(single_job['files'][0]['path']).pages) == 5

    # Mixed batch with an ordinary invoice keeps 1 page per PDF page by default.
    gen_pdf = tmp_path / 'ordinary.pdf'
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=397)
    writer.write(gen_pdf)
    gen_id = api.entries.create(
        profile['id'],
        parsed=ParsedInvoice(invoice_no='26999000000000000499', seller='示例商店',
                             buyer_name='北京理工大学', buyer_tax_id='12100000400009127B', total=Decimal('50.00')),
        scheme_id=bitfsae['id'],
        scheme_revision_id=rev_id,
    )
    api.attachments.add(gen_id, gen_pdf, 'invoice_pdf')
    mixed_plan = planner.preview(railway_ids + [gen_id], ['generic_materials'])
    assert mixed_plan['ok'], mixed_plan['diagnostics']
    mixed_job = planner.run(mixed_plan['plan_id'])
    assert len(PdfReader(mixed_job['files'][0]['path']).pages) == 6


def test_overview_excludes_ticket_column_and_values(tmp_path):
    entries = [ticket()]
    output = {**GENERIC_OVERVIEW, 'excluded_columns': ['passenger']}
    path = write_xlsx(build_export_context(entries), output, tmp_path / 'ticket.xlsx', railway_entries=entries)
    with zipfile.ZipFile(path) as book:
        text = ''.join(ET.fromstring(book.read('xl/worksheets/sheet1.xml')).itertext())
    assert '乘车人' not in text and 'ALEX CHEN' not in text and 'G56' in text
