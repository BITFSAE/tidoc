"""用户交付导出文件测试。"""

import zipfile

import pytest

from tidoc.engine import ParsedInvoice
from tidoc.services.exports import GENERIC_OVERVIEW, export_attachment_zip, export_overview_xlsx


@pytest.mark.parametrize('method,suffix', [
    ('export_bindle', '.tidoc'), ('export_overview_excel', '.xlsx'),
    ('export_attachment_archive', '.zip'),
])
def test_named_exports_keep_existing_files_and_reject_paths(api, method, suffix):
    profile = api.create_profile('示例报账人', '示例审核人')['data']
    eid = api.entries.create(profile['id'])
    export = getattr(api, method)
    first = export([eid], '十月交接')
    assert first['ok'], first
    from pathlib import Path
    path = Path(first['data']['path'])
    before = path.read_bytes()
    assert path.name == '十月交接' + suffix
    duplicate = export([eid], '十月交接')
    assert not duplicate['ok'] and '已存在' in duplicate['error']
    assert path.read_bytes() == before
    invalid = export([eid], '../outside')
    assert not invalid['ok'] and '文件名' in invalid['error']


def test_overview_xlsx_is_valid_zip(repos, tmp_path):
    pid = repos["profiles"].create("张三", "李老师")["id"]
    eid = repos["entries"].create(pid, title="北京理工大学")
    out = export_overview_xlsx(
        repos["entries"],
        {pid: {"name": "张三", "reviewer": "李老师"}},
        [eid],
        tmp_path / "总览.xlsx",
    )

    assert out.exists()
    with zipfile.ZipFile(out) as zf:
        names = set(zf.namelist())
        assert "xl/workbook.xml" in names
        sheet = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
        assert "张三" in sheet
        assert "北京理工大学" in sheet


def test_attachment_archive_uses_normalized_names(repos, tmp_path):
    pid = repos["profiles"].create("张三", "李老师")["id"]
    eid = repos["entries"].create(pid, title="北京理工大学")
    src = tmp_path / "乱七八糟的名字.pdf"
    src.write_bytes(b"%PDF-1.4\n")
    repos["attachments"].add(eid, src, "invoice_pdf")

    out = export_attachment_zip(
        repos["entries"],
        repos["root"].attachments_dir,
        {pid: {"name": "张三", "reviewer": "李老师"}},
        [eid],
        tmp_path / "附件.zip",
    )

    with zipfile.ZipFile(out) as zf:
        names = zf.namelist()
        assert "清单.txt" in names
        assert any(name.endswith("/发票_01.pdf") for name in names)


def test_material_check_is_remembered_until_the_file_changes(api, tmp_path, monkeypatch):
    import os
    import pypdf
    planner = api._export_planner()
    path = tmp_path / 'material.pdf'
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=100, height=100)
    with path.open('wb') as handle:
        writer.write(handle)
    opened = []
    real = pypdf.PdfReader
    monkeypatch.setattr(pypdf, 'PdfReader', lambda *args, **kwargs: opened.append(1) or real(*args, **kwargs))
    assert planner._material_readable(path, '.pdf') is True
    assert planner._material_readable(path, '.pdf') is True
    assert len(opened) == 1
    path.write_bytes(b'not a pdf any more')
    os.utime(path, ns=(path.stat().st_atime_ns, path.stat().st_mtime_ns + 1_000_000))
    assert planner._material_readable(path, '.pdf') is False
    path.unlink()
    assert planner._material_readable(path, '.pdf') is False


def test_bindle_export_mid_write_failure_leaves_no_file_or_baseline_and_allows_retry(api, tmp_path, monkeypatch):
    from tidoc.services import bindle as bindle_service

    profile = api.create_profile('示例报账人', '示例审核人')['data']
    eid = api.entries.create(profile['id'])
    att_file = tmp_path / '材料.txt'
    att_file.write_text('fictional material', encoding='utf-8')
    api.attachments.add(eid, att_file, 'other')

    real_sign_file = bindle_service.sign_file

    def fail_mid_write(_path):
        raise RuntimeError('模拟中途写入失败')

    monkeypatch.setattr(bindle_service, 'sign_file', fail_mid_write)
    failed = api.export_bindle([eid], '失败重试')
    assert failed['ok'] is False
    assert '模拟中途写入失败' in failed['error']

    expected_path = api.data_root.exports_dir / '失败重试.tidoc'
    assert not expected_path.exists()
    assert not list(api.data_root.exports_dir.glob('.tidoc-*'))
    assert api.db.conn.execute("SELECT COUNT(*) FROM entry_exchange_bases WHERE entry_id = ?", (eid,)).fetchone()[0] == 0

    monkeypatch.setattr(bindle_service, 'sign_file', real_sign_file)
    retried = api.export_bindle([eid], '失败重试')
    assert retried['ok'], retried
    assert expected_path.exists()
    inspected = bindle_service.inspect_bindle(expected_path, api.entries)
    assert inspected['verified'] is True
    assert api.db.conn.execute("SELECT COUNT(*) FROM entry_exchange_bases WHERE entry_id = ?", (eid,)).fetchone()[0] == 1


def test_direct_bindle_export_does_not_overwrite_existing_target(api, tmp_path):
    from tidoc.services import bindle as bindle_service

    profile = api.create_profile('示例报账人', '示例审核人')['data']
    eid = api.entries.create(profile['id'])
    target = tmp_path / '已有目标.tidoc'
    target.write_bytes(b'existing-content')

    with pytest.raises(ValueError, match='已存在'):
        bindle_service.export_bindle(api.entries, api.attachments, [eid], target, {profile['id']: profile})

    assert target.read_bytes() == b'existing-content'
    assert api.db.conn.execute("SELECT COUNT(*) FROM entry_exchange_bases WHERE entry_id = ?", (eid,)).fetchone()[0] == 0


def test_direct_overview_distinguishes_same_named_buyers_without_mutating_defaults(api):
    profile = api.profiles.create("示例报账人", "示例审核人")["id"]
    ids = [api.entries.create(profile, parsed=ParsedInvoice(
        invoice_no=f"2699900000000080000{index}", buyer_name="示例大学", buyer_tax_id=tax, total="20.00",
    )) for index, tax in enumerate(("EXAMPLE-TAX-A", "EXAMPLE-TAX-B"), start=1)]
    result = api.export_overview_excel(ids, "同名抬头")
    assert result["ok"], result
    with zipfile.ZipFile(result["data"]["path"]) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    assert "税号" in sheet and "EXAMPLE-TAX-A" in sheet and "EXAMPLE-TAX-B" in sheet
    assert all(column["id"] != "tax_id" for column in GENERIC_OVERVIEW["columns"])
