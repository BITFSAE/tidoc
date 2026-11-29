"""Railway storage, filtering, exchange and paid OCR regression tests (fictional data)."""
from __future__ import annotations

import json
from decimal import Decimal

import pytest

from tidoc.db import OcrRepo
from tidoc.db.entries import extract_railway_metadata, normalize_railway_dict
from tidoc.engine import ParsedInvoice
from tidoc.services.bindle import export_bindle, import_bindle, inspect_bindle
from tidoc.services.entry_merge import build_entry_snapshot, plan_entry_merge, snapshot_digest
from tests.test_entry_merge import _make_repo_bundle


def railway(**changes):
    meta = dict(passenger_name="示例旅客甲", departure_station="示例东", arrival_station="示例南",
                train_number="G9001", travel_date="2026-11-20", departure_time="09:15", business_type="sale")
    meta.update(changes)
    return ParsedInvoice(invoice_no="26990000000000000001", total=Decimal("80.00"),
                         invoice_type="railway", railway=meta, source="pdf")


def add(repos, parsed):
    profile = repos["profiles"].create("测试报账人", "测试审核人")
    return repos["entries"].create(profile["id"], parsed=parsed)


def test_storage_filters_sort_scope_and_compact_list(repos):
    ids = [add(repos, railway()), add(repos, railway(passenger_name="示例旅客乙", departure_time="8:05")),
           add(repos, railway(passenger_name="", departure_time="", business_type="refund")),
           add(repos, railway(travel_date="", departure_time="")), add(repos, ParsedInvoice())]
    entries = repos["entries"]
    assert entries.get(ids[0])["railway"]["passenger_name"] == "示例旅客甲"
    assert [e["id"] for e in entries.list(sort="travel_date")][:3] == [ids[1], ids[0], ids[2]]
    assert [e["id"] for e in entries.list(sort="travel_date", sort_dir="desc")][:3] == [ids[0], ids[1], ids[2]]
    assert all("recognition_data" not in e for e in entries.list())
    assert len(entries.list(invoice_type="railway")) == 4
    assert [e["id"] for e in entries.list(passenger_name="__missing__")] == [ids[2]]
    for filters in ({"passenger_name": "示例旅客乙"}, {"railway_business_type": "refund"},
                    {"departure_station": "示例东", "arrival_station": "示例南"},
                    {"travel_date_from": "2026-11-20", "travel_date_to": "2026-11-20"},
                    {"train_number": "g9001"}, {"keyword": "G9001"}):
        assert entries.list(**filters)
        assert ids[4] not in {e["id"] for e in entries.list(**filters)}
    batch = repos["batches"].create("归档差旅", entry_ids=[ids[1]])
    repos["batches"].set_archived(batch["id"])
    options = entries.railway_filter_options(batch_id=batch["id"], invoice_type="general", passenger_name="不存在")
    assert options == {"has_railway": True, "has_general": False, "passenger_names": ["示例旅客乙"],
                       "departure_stations": ["示例东"], "arrival_stations": ["示例南"]}
    general_batch = repos["batches"].create("纯普通批", entry_ids=[ids[4]])
    assert entries.railway_filter_options(batch_id=general_batch["id"]) == {
        "has_railway": False, "has_general": True,
        "passenger_names": [], "departure_stations": [], "arrival_stations": [],
    }
    mixed = entries.railway_filter_options(active_only=True)
    assert mixed["has_railway"] is True and mixed["has_general"] is True
    assert "示例旅客乙" not in mixed["passenger_names"]
    assert entries.railway_filter_options(archived_only=True)["passenger_names"] == ["示例旅客乙"]
    assert entries.railway_filter_options(unbatched=True)["passenger_names"] == ["示例旅客甲"]


@pytest.mark.parametrize("payload", ["not-json", "[1,2]", "null", '{"invoice_type":"railway","railway":false}'])
def test_corrupt_persisted_metadata_never_breaks_queries(repos, payload):
    eid = add(repos, ParsedInvoice())
    repos["db"].conn.execute("UPDATE entries SET recognition_data=? WHERE id=?", (payload, eid))
    repos["db"].conn.commit()
    for filters in ({}, {"keyword": "示例"}, {"invoice_type": "railway"}, {"passenger_name": "__missing__"},
                    {"travel_date_to": "2027-01-01"}, {"sort": "travel_date"}):
        repos["entries"].list(**filters)
    repos["entries"].railway_filter_options()
    repos["entries"].get(eid)
    repos["entries"].parsed_for_check(eid)


def test_metadata_whitelist_and_ordinary_snapshot_digest_compatibility():
    assert normalize_railway_dict({"passenger_name": 42, "unknown": "leak", "train_number": ["x"],
                                   "business_type": "invalid", "arrival_station": "示例南"}) == {
                                       "business_type": "unknown", "arrival_station": "示例南"}
    ordinary = {"invoice_no": "fictional", "recognition_data": json.dumps(ParsedInvoice().to_dict())}
    old = build_entry_snapshot(ordinary)
    explicit = build_entry_snapshot({**ordinary, "invoice_type": "general", "railway": {}})
    assert "railway" not in old and "invoice_type" not in old
    assert snapshot_digest(old) == snapshot_digest(explicit)
    assert "invoice_type" not in ParsedInvoice().to_dict()
    assert extract_railway_metadata({"invoice_type": "railway", "recognition_data": "{}"}) == ("general", {})


def test_three_way_railway_metadata_is_a_real_conflict_unit():
    base = {"invoice_no": "fictional", "recognition_data": json.dumps(railway().to_dict())}
    snap = build_entry_snapshot(base)
    digest = snapshot_digest(snap)
    incoming = {**base, "exchange_ancestors": [digest], "recognition_data": json.dumps(railway(train_number="G9002").to_dict())}
    local = {**base, "recognition_data": json.dumps(railway(passenger_name="示例旅客乙").to_dict())}
    plan = plan_entry_merge(local, incoming, local_bases={digest: snap})
    item = next(i for i in plan["items"] if i["key"] == "railway")
    assert plan["mode"] == "three_way"
    assert item["status"] == "conflict" and item["default_choice"] == "keep_local"
    only_remote = plan_entry_merge(base, incoming, local_bases={digest: snap})
    assert next(i for i in only_remote["items"] if i["key"] == "railway")["default_choice"] == "use_incoming"


def _railway_item(local, incoming, **kwargs):
    plan = plan_entry_merge(local, incoming, **kwargs)
    return next((i for i in plan["items"] if i["key"] == "railway"), None)


def test_railway_merge_choices_cover_archived_superset_and_clearing_states():
    ticket = {"invoice_no": "fictional", "recognition_data": json.dumps(railway().to_dict())}
    snap = build_entry_snapshot(ticket)
    digest = snapshot_digest(snap)
    bases = {digest: snap}
    remote_changed = {**ticket, "exchange_ancestors": [digest],
                      "recognition_data": json.dumps(railway(train_number="G9002").to_dict())}

    # 已归档批次里对方单方面更新：按冲突呈现，默认保留本机。
    archived_local = {**ticket, "batches": [{"name": "已归档批次", "archived": 1}]}
    item = _railway_item(archived_local, remote_changed, local_bases=bases)
    assert (item["status"], item["default_choice"], item["change_summary"]) == (
        "conflict", "keep_local", "对方已更新铁路客票信息")
    assert item["archived_protected"] is True
    assert [(c["value"], c["label"]) for c in item["choices"]] == [
        ("use_incoming", "采用包内"), ("keep_local", "保留本机")]

    # 包里铁路字段是本机的超集：按补充处理，默认采用包内。
    partial = {"invoice_no": "fictional",
               "recognition_data": json.dumps(railway(train_number="").to_dict())}
    item = _railway_item(partial, {**ticket, "recognition_data": json.dumps(railway(seat_class="一等座").to_dict())})
    assert (item["status"], item["default_choice"], item["change_summary"]) == (
        "auto_add", "use_incoming", "补充铁路客票字段")
    assert [c["label"] for c in item["choices"]] == ["补充铁路信息", "保留本机"]

    # 包内是普通发票：作为冲突，清除铁路信息放在第二项。
    ordinary = {"invoice_no": "fictional", "recognition_data": json.dumps(
        {**railway().to_dict(), "invoice_type": "general", "railway": {}})}
    item = _railway_item(ticket, ordinary)
    assert (item["status"], item["default_choice"], item["change_summary"]) == (
        "conflict", "keep_local", "包内为非铁路发票")
    assert [c["label"] for c in item["choices"]] == ["保留本机", "清除铁路信息"]
    assert item["archived_protected"] is False

    # 反向：普通发票补入铁路信息，默认采用包内且选项顺序相反。
    item = _railway_item(ordinary, ticket)
    assert (item["status"], item["change_summary"]) == ("auto_add", "补充铁路客票信息")
    assert [c["value"] for c in item["choices"]] == ["use_incoming", "keep_local"]


def test_bindle_railway_upgrade_and_conflict_roundtrip(tmp_path):
    member = _make_repo_bundle(tmp_path, "rail-member")
    receiver = _make_repo_bundle(tmp_path, "rail-receiver")
    try:
        mp = member["profiles"].create("示例队员", "示例审核人")
        rp = receiver["profiles"].create("示例汇总人", "示例审核人")
        old = railway(); old.invoice_type = "general"; old.railway = {}
        eid = member["entries"].create(mp["id"], parsed=old)
        def package(name):
            return export_bindle(member["entries"], member["attachments"], [eid], tmp_path / name, {mp["id"]: mp})
        rid = import_bindle(receiver["entries"], receiver["attachments"], package("ordinary.tidoc"), rp["id"])["entry_ids"][0]
        receiver["entries"].correct_locked_field(rid, "invoice_date", "2026-11-01", rp["id"])
        member["entries"].set_invoice_evidence(eid, railway())
        upgraded = package("railway.tidoc")
        preview = inspect_bindle(upgraded, receiver["entries"])
        item = next(i for i in preview["entries"][0]["merge_preview"]["items"] if i["key"] == "railway")
        assert item["status"] == "auto_add"
        assert import_bindle(receiver["entries"], receiver["attachments"], upgraded, rp["id"], inspected=preview)["updated"] == 1
        assert receiver["entries"].get(rid)["railway"]["passenger_name"] == "示例旅客甲"
        assert receiver["entries"].get(rid)["invoice_date"] == "2026-11-01"
        receiver["entries"].set_invoice_evidence(rid, railway(train_number="G9003"))
        member["entries"].set_invoice_evidence(eid, railway(train_number="G9002"))
        changed = package("changed.tidoc")
        preview = inspect_bindle(changed, receiver["entries"])
        item = next(i for i in preview["entries"][0]["merge_preview"]["items"] if i["key"] == "railway")
        assert item["status"] == "conflict"
        import_bindle(receiver["entries"], receiver["attachments"], changed, rp["id"], inspected=preview,
                      options={"entry_merge_decisions": {"0": {"railway": "use_incoming"}}})
        assert receiver["entries"].get(rid)["railway"]["train_number"] == "G9002"
        # An unrelated core update must not restore the sender's unchanged railway ancestor.
        receiver["entries"].set_invoice_evidence(rid, railway(train_number="G9004"))
        member["entries"].correct_locked_field(eid, "seller", "示例铁路服务", mp["id"])
        core_only = package("core-only.tidoc")
        preview = inspect_bindle(core_only, receiver["entries"])
        assert not any(i["key"] == "railway" for i in preview["entries"][0]["merge_preview"]["items"])
        import_bindle(receiver["entries"], receiver["attachments"], core_only, rp["id"], inspected=preview)
        assert receiver["entries"].get(rid)["railway"]["train_number"] == "G9004"
        # Explicitly adopting a later ordinary source removes all stale railway metadata.
        member["entries"].set_invoice_evidence(eid, old)
        ordinary_pkg = package("ordinary-replacement.tidoc")
        preview = inspect_bindle(ordinary_pkg, receiver["entries"])
        import_bindle(receiver["entries"], receiver["attachments"], ordinary_pkg, rp["id"], inspected=preview,
                      options={"entry_merge_decisions": {"0": {"railway": "use_incoming"}}})
        assert receiver["entries"].get(rid)["invoice_type"] == "general"
        assert receiver["entries"].get(rid)["railway"] == {}
    finally:
        member["db"].close(); receiver["db"].close()


def test_railway_skips_paid_ocr_and_rejects_adopting_history(repos, monkeypatch):
    from tidoc.services import ocr as service
    eid = add(repos, railway())
    ocr = OcrRepo(repos["db"])
    def forbidden(*args, **kwargs):
        pytest.fail("铁路原票不应调用收费 OCR")
    monkeypatch.setattr(service, "invoke_ocr", forbidden)
    result = service.run_ocr_for_entries(repos["entries"], ocr, repos["root"].attachments_dir, [eid], {}, include_xml=True)
    assert result["called"] == 0 and "铁路" in result["skipped"][0]["reason"]
    normalized = {"seller": "OCR错误商家", "total": "999", "invoice_date": "2025-01-01",
                  "closure_pass": True, "items": [{"name": "错误明细", "total": "999"}]}
    plan = service.plan_entry_update(repos["entries"].get(eid), normalized)
    assert plan["pending"] == []
    assert not any(row["action"] in {"fill", "autofix"} for row in plan["field_rows"])
    ocr.record(eid, normalized=json.dumps(normalized), pending=["seller", "items"])
    for call in (lambda: service.apply_ocr_field(repos["entries"], ocr, eid, "seller"),
                 lambda: service.apply_ocr_items(repos["entries"], ocr, eid)):
        with pytest.raises(ValueError, match="铁路"):
            call()
    assert repos["entries"].get(eid)["seller"] == ""


def test_bitfsae_railway_only_requires_invoice_while_general_keeps_full_requirements(tmp_path):
    from pypdf import PdfWriter
    from tidoc.api import Api

    api = Api(tmp_path / "data")
    try:
        bitfsae = next(s for s in api.adapters.list_schemes() if s["package_id"] == "org.bitfsae.reimbursement")
        api.adapters.complete_adapter_setup(bitfsae["id"])
        profile = api.profiles.create("示例报账人", "示例审核人")
        pdf = tmp_path / "ticket.pdf"
        writer = PdfWriter()
        writer.add_blank_page(595, 397)
        writer.write(pdf)
        rail_id = api.entries.create(
            profile["id"],
            parsed=railway(invoice_no="26999000000000000901"),
            scheme_id=bitfsae["id"],
            scheme_revision_id=api.adapters.get_scheme(bitfsae["id"])["current_revision_id"],
        )
        gen_id = api.entries.create(
            profile["id"],
            parsed=ParsedInvoice(invoice_no="26999000000000000902", seller="示例商家", total="88.00",
                                 buyer_name="北京理工大学", buyer_tax_id="12100000400009127B"),
            scheme_id=bitfsae["id"],
            scheme_revision_id=api.adapters.get_scheme(bitfsae["id"])["current_revision_id"],
        )
        api.attachments.add(rail_id, pdf, "invoice_pdf")
        api.attachments.add(gen_id, pdf, "invoice_pdf")
        api.entries.update_field(rail_id, "paid_amount", "", "")
        api.entries.update_field(gen_id, "paid_amount", "", "")

        listed = {e["id"]: e for e in api.entries.list()}
        rail = listed[rail_id]
        gen = listed[gen_id]
        assert rail["completeness"]["ready"] is True
        assert rail["completeness"]["status"] == "complete"
        assert rail["paid_required"] is False
        assert {r["id"]: r["required"] for r in rail["material_roles"]}["payment_screenshot"] is False
        assert {r["id"]: r["required"] for r in rail["material_roles"]}["inspection_pdf"] is False

        assert gen["completeness"]["ready"] is False
        assert gen["paid_required"] is True
        assert {r["id"]: r["required"] for r in gen["material_roles"]}["payment_screenshot"] is True
        assert "付款截图还需补充。" in gen["completeness"]["missing"]
        assert "请确认实付金额。" in gen["completeness"]["missing"]
        rail_detail = api.entries.get(rail_id)
        assert rail_detail["completeness"]["ready"] is True and rail_detail["paid_required"] is False

        # Toggling payment_screenshot off/on in scheme settings preserves conditional railway rule.
        scheme_id = bitfsae["id"]
        rev1 = api.adapters.get_scheme(scheme_id)["current_revision_id"]
        api.adapters.update_scheme(scheme_id, rev1, material_requirements={"payment_screenshot": False})
        rev2 = api.adapters.get_scheme(scheme_id)["current_revision_id"]
        assert api.adapters.requirements_of(api.adapters.get_scheme(scheme_id)["definition"])["payment_screenshot"] is False
        api.adapters.update_scheme(scheme_id, rev2, material_requirements={"payment_screenshot": True})
        assert api.adapters.requirements_of(api.adapters.get_scheme(scheme_id)["definition"])["payment_screenshot"] is True
        # Subsequent general entry on restored revision still requires payment_screenshot, while railway stays invoice-only.
        rail2_id = api.entries.create(profile["id"], parsed=railway(invoice_no="26999000000000000903"))
        api.attachments.add(rail2_id, pdf, "invoice_pdf")
        api.entries.update_field(rail2_id, "paid_amount", "", "")
        assert api.entries.get(rail2_id)["completeness"]["ready"] is True
    finally:
        api.db.close()


def test_scope_filter_options_isolate_titles_profiles_tags_and_railway_facts(repos):
    p1 = repos["profiles"].create("测试报账人", "测试审核人")["id"]
    p2 = repos["profiles"].create("第二报账人", "示例审核人")["id"]
    rail_id = repos["entries"].create(p1, title="抬头甲", parsed=railway(passenger_name="示例旅客"))
    missing_rail_id = repos["entries"].create(p1, title="抬头乙", parsed=railway(passenger_name="", business_type="refund"))
    gen_id = repos["entries"].create(p2, parsed=ParsedInvoice(invoice_no="26999000000000000703", seller="商行", buyer_name="抬头丙", total="10.00"))
    repos["entries"].set_profiles([gen_id], p2)
    repos["entries"].add_tag([gen_id], "耗材")
    repos["entries"].add_tag([rail_id], "差旅")
    batch_a = repos["batches"].create("纯普通批", entry_ids=[gen_id])
    batch_b = repos["batches"].create("纯售票无标签批", entry_ids=[rail_id])
    repos["batches"].set_archived(batch_a["id"])

    opts_a = repos["entries"].scope_filter_options(batch_id=batch_a["id"])
    assert opts_a["titles"] == ["抬头丙"]
    assert opts_a["profile_ids"] == [p2]
    assert opts_a["tags"] == ["耗材"]
    assert opts_a["has_railway"] is False and opts_a["has_general"] is True
    assert opts_a["has_missing_passenger"] is False and opts_a["business_types"] == []

    opts_b = repos["entries"].scope_filter_options(batch_id=batch_b["id"])
    assert opts_b["titles"] == ["抬头甲"]
    assert opts_b["tags"] == ["差旅"]
    assert opts_b["has_railway"] is True and opts_b["has_general"] is False
    assert opts_b["has_missing_passenger"] is False and opts_b["business_types"] == ["sale"]

    active_opts = repos["entries"].scope_filter_options(active_only=True)
    assert "抬头丙" not in active_opts["titles"]
    assert "耗材" not in active_opts["tags"]
    assert active_opts["has_missing_passenger"] is True
    assert active_opts["business_types"] == ["refund", "sale"]
    assert "示例旅客" in active_opts["passenger_names"]
    assert repos["entries"].scope_filter_options(unbatched=True)["titles"] == ["抬头乙"]
