"""Tests for 2-state batch reimbursement lifecycle (offline + shared + locks + migrations)."""

from __future__ import annotations

import json
import sqlite3
import threading
import urllib.error
import urllib.request

import pytest

from tidoc.api import Api
from tidoc.db.schema import SCHEMA_VERSION
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import HubError
from tidoc_hub.db import HubDB, HubDbError, SCHEMA as HUB_SCHEMA, _token_hash
from tidoc_hub.server import HubConfig, create_server
from tests.test_shared_batches import _wait_batch_settled


def _http(url: str, method: str = "GET", payload=None, token: str = ""):
    data = None if payload is None else json.dumps(payload).encode()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read())


@pytest.fixture
def hub_env(tmp_path):
    cfg = HubConfig(
        host="127.0.0.1",
        port=0,
        prefix="/tidoc-hub",
        data_dir=str(tmp_path / "hub"),
        storage="local",
    )
    server = create_server(cfg)
    base = f"http://127.0.0.1:{server.server_address[1]}/tidoc-hub"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    admin, admin_tok = server.db.create_user("管理员", role="admin", reviewer="老师")
    member, member_tok = server.db.create_user("队员", role="member", reviewer="管理员")
    admin_api = Api(data_root=tmp_path / "admin")
    member_api = Api(data_root=tmp_path / "member")
    try:
        assert admin_api.hub_connect_token(base, admin_tok)["ok"]
        assert member_api.hub_connect_token(base, member_tok)["ok"]
        yield {
            "server": server,
            "base": base,
            "admin": admin,
            "admin_tok": admin_tok,
            "member": member,
            "member_tok": member_tok,
            "admin_api": admin_api,
            "member_api": member_api,
            "tmp_path": tmp_path,
        }
    finally:
        admin_api.db.close()
        member_api.db.close()
        server.shutdown()
        server.close_resources()
        thread.join(timeout=5)


def test_legacy_sqlite_v15_and_old_hub_db_migrate_with_zero_data_loss(tmp_path):
    # 1. Build a real schema-v15 Tidoc DB by dropping v16 additions cleanly and rolling meta back to 15.
    local_dir = tmp_path / "legacy-local"
    seed = Api(data_root=local_dir)
    pid = seed.profiles.create("老张", "队长", is_default=True)["id"]
    eid = seed.entries.create(pid, parsed=ParsedInvoice(seller="旧商店", total="99.50"))
    bid = seed.batches.create("历史批次", "备注保留")["id"]
    seed.batches.set_entries_batch([eid], bid)
    seed.db.conn.execute("DROP TABLE IF EXISTS batch_reimbursement_history")
    seed.db.conn.execute("DROP TABLE IF EXISTS hub_member_links")
    seed.db.conn.execute("DROP TABLE IF EXISTS batches_v15")
    seed.db.conn.execute(
        """CREATE TABLE batches_v15 (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT DEFAULT '', archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, default_scheme_id TEXT, default_revision_id TEXT,
            FOREIGN KEY (default_scheme_id, default_revision_id) REFERENCES scheme_revision_links(scheme_id, revision_id)
        )"""
    )
    seed.db.conn.execute(
        "INSERT INTO batches_v15 SELECT id, name, note, archived, created_at, updated_at, default_scheme_id, default_revision_id FROM batches"
    )
    seed.db.conn.commit()
    seed.db.conn.execute("PRAGMA foreign_keys=OFF")
    triggers = seed.db.conn.execute("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND sql IS NOT NULL").fetchall()
    for trig in triggers:
        seed.db.conn.execute(f"DROP TRIGGER IF EXISTS {trig['name']}")
    seed.db.conn.execute("DROP TABLE batches")
    seed.db.conn.execute("ALTER TABLE batches_v15 RENAME TO batches")
    for trig in triggers:
        seed.db.conn.execute(trig["sql"])
    seed.db.conn.execute("UPDATE meta SET value = '15' WHERE key = 'schema_version'")
    seed.db.conn.commit()
    seed.db.close()

    api = Api(data_root=local_dir)
    try:
        assert api.db.conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0] == str(SCHEMA_VERSION)
        b = api.batches.get(bid)
        assert b["name"] == "历史批次" and b["note"] == "备注保留"
        assert b["reimbursement_stage"] == "organizing"
        assert b["entry_ids"] == [eid]
        assert api.entries.get(eid)["seller"] == "旧商店"
        assert api.db.conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='hub_member_links'").fetchone()
    finally:
        api.db.close()

    # 2. Old tidoc_hub DB without new reimbursement / prev_names_json / team_profile_links schema bits
    hub_path = tmp_path / "legacy-hub.sqlite"
    hconn = sqlite3.connect(hub_path)
    legacy_sql = (
        HUB_SCHEMA.replace("prev_names_json TEXT NOT NULL DEFAULT '[]',", "")
        .replace("reimbursement_stage TEXT NOT NULL DEFAULT 'organizing',", "")
        .replace("reimbursement_date TEXT NOT NULL DEFAULT '',", "")
        .replace("reimbursement_note TEXT NOT NULL DEFAULT '',", "")
        .replace("reimbursement_revision INTEGER NOT NULL DEFAULT 0,", "")
        .replace("reimbursement_updated_at TEXT NOT NULL DEFAULT '',", "")
        .replace("reimbursement_updated_by_user_id TEXT NOT NULL DEFAULT '',", "")
        .replace("reimbursement_updated_by_name TEXT NOT NULL DEFAULT '',", "")
    )
    hconn.executescript(legacy_sql)
    hconn.execute("DROP TABLE IF EXISTS team_profile_links")
    hconn.execute("DROP TABLE IF EXISTS space_reimbursement_history")
    hconn.execute(
        "INSERT INTO users(id,name,role,token_hash,created_at) VALUES('u-old','老成员','member',?,'2026-01-01')",
        (_token_hash("tok-old"),),
    )
    hconn.execute("INSERT INTO spaces(id,name,created_at,updated_at) VALUES('s-old','旧共享批次','2026-01-01','2026-01-01')")
    hconn.commit()
    hconn.close()

    hdb = HubDB(hub_path)
    try:
        assert hdb.authenticate("tok-old")["id"] == "u-old"
        sp = hdb.get_space("s-old")
        assert sp["reimbursement_stage"] == "organizing" and sp["reimbursement_revision"] == 0
    finally:
        hdb.close()


def test_legacy_submitted_finance_normalizes_on_read_and_rejected_on_write(tmp_path):
    api = Api(data_root=tmp_path / "legacy-stage-local")
    hub_path = tmp_path / "legacy-stage-hub.sqlite"
    hdb = HubDB(hub_path)
    try:
        pid = api.profiles.create("王五", "组长", is_default=True)["id"]
        eid = api.entries.create(pid, parsed=ParsedInvoice(seller="旧材料店", invoice_no="OLD-01", total="50.00"))
        bid = api.batches.create("旧阶段批次")["id"]
        api.batches.set_entries_batch([eid], bid)

        # Simulate legacy DB rows carrying 'submitted_finance' in batches and history
        api.db.conn.execute(
            "UPDATE batches SET reimbursement_stage = 'submitted_finance', reimbursement_date = '2026-04-10' WHERE id = ?",
            (bid,),
        )
        api.db.conn.execute(
            """INSERT INTO batch_reimbursement_history(
                   batch_id, from_stage, to_stage, stage_date, note, actor_name, actor_id, source, changed_at
               ) VALUES(?, 'organizing', 'submitted_finance', '2026-04-10', '旧版交财务', '王五', ?, 'local', '2026-04-10T10:00:00')""",
            (bid, pid),
        )
        api.db.conn.commit()

        assert api.batches.get(bid)["reimbursement_stage"] == "organizing"
        assert api.batches.list()[0]["reimbursement_stage"] == "organizing"
        assert api.entries.get(eid)["batches"][0]["reimbursement_stage"] == "organizing"

        rejected = api.update_batch_reimbursement(bid, "submitted_finance", "2026-04-11", "不允许写入")
        assert not rejected["ok"] and "无效" in rejected["error"]

        hist = api.batch_reimbursement_history(bid)
        assert hist["ok"] and hist["data"]["history"][0]["to_stage"] == "submitted_finance"

        # Hub DB: submitted_finance in spaces normalizes to organizing on read, rejected on write, history intact
        admin, _ = hdb.create_user("管理员", role="admin")
        sp = hdb.create_space(admin, "旧共享空间")
        hdb.conn.execute(
            "UPDATE spaces SET reimbursement_stage = 'submitted_finance', reimbursement_date = '2026-04-10' WHERE id = ?",
            (sp["id"],),
        )
        hdb.conn.execute(
            """INSERT INTO space_reimbursement_history(
                   space_id, revision, from_stage, to_stage, stage_date, note, actor_user_id, actor_name, created_at
               ) VALUES(?, 1, 'organizing', 'submitted_finance', '2026-04-10', '旧版交财务', ?, ?, '2026-04-10T10:00:00')""",
            (sp["id"], admin["id"], admin["name"]),
        )
        hdb.conn.commit()

        assert hdb.get_space(sp["id"])["reimbursement_stage"] == "organizing"
        assert hdb.list_spaces(admin)[0]["reimbursement_stage"] == "organizing"
        with pytest.raises(HubDbError) as exc_info:
            hdb.update_space_reimbursement(
                admin, sp["id"], stage="submitted_finance", expected_revision=0
            )
        assert exc_info.value.status == 400 and exc_info.value.code == "invalid_reimbursement_stage"
        _, sp_hist = hdb.list_space_reimbursement_history(admin, sp["id"])
        assert sp_hist[0]["to_stage"] == "submitted_finance"
    finally:
        api.db.close()
        hdb.close()


def test_offline_batch_reimbursement_lifecycle_lock_and_one_step_revoke(tmp_path):
    api = Api(data_root=tmp_path / "offline")
    try:
        pid = api.profiles.create("李四", "组长", is_default=True)["id"]
        pid2 = api.profiles.create("赵六", "组长")["id"]
        pdf_file = tmp_path / "inv.pdf"
        pdf_file.write_bytes(b"%PDF-1.4\n%test\n")
        extra_file = tmp_path / "pay.png"
        extra_file.write_bytes(b"\x89PNG\r\n\x1a\n")

        eid = api.entries.create(
            pid,
            parsed=ParsedInvoice(
                seller="器材店",
                invoice_no="NO-LOCK-1",
                total="120.00",
            ),
        )
        assert api.add_item(eid, {"name": "电阻", "total": "120.00"})["ok"]
        att_id = api.attachments.add(eid, str(pdf_file), "invoice_pdf")["id"]
        other_eid = api.entries.create(pid, parsed=ParsedInvoice(seller="另店", invoice_no="NO-OTHER-1", total="30.00"))
        reimb_bid = api.batches.create("四月离线批次")["id"]
        other_bid = api.batches.create("对照批次")["id"]
        api.batches.set_entries_batch([other_eid], other_bid)

        # Empty batch cannot be marked reimbursed
        empty_res = api.update_batch_reimbursement(reimb_bid, "reimbursed", "2026-04-18", "空批次")
        assert not empty_res["ok"] and "空批次" in empty_res["error"]

        api.batches.set_entries_batch([eid], reimb_bid)

        # Mark reimbursed + also_archive=True atomically sets stage and archives
        r1 = api.update_batch_reimbursement(reimb_bid, "reimbursed", "2026-04-18", "已到账", also_archive=True)
        assert r1["ok"]
        assert r1["data"]["reimbursement_stage"] == "reimbursed"
        assert r1["data"]["reimbursement_date"] == "2026-04-18"
        assert r1["data"]["archived"] is True

        # Unarchiving a reimbursed batch does NOT unlock reimbursement_stage
        assert api.archive_batch(reimb_bid, False)["ok"]
        b_unarchived = api.batches.get(reimb_bid)
        assert b_unarchived["archived"] is False
        assert b_unarchived["reimbursement_stage"] == "reimbursed"

        # Reimbursed lock: blocks entry moves, batch delete, entry delete, financial/item/attachment/scheme/reparse edits
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.add_entries(reimb_bid, [other_eid])
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.set_entry_batch(other_eid, reimb_bid)
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.move_entries(other_bid, reimb_bid, [other_eid])
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.remove_entries(reimb_bid, [eid])
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.set_entry_batch(eid, None)
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.move_entries(reimb_bid, other_bid, [eid])
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.delete(reimb_bid)

        assert not api.delete_batch(reimb_bid)["ok"]
        assert not api.delete_entry(eid)["ok"]
        assert not api.delete_entries([eid])["ok"]
        assert not api.update_field(eid, "paid_amount", "99.00")["ok"]
        assert not api.correct_locked_field(eid, "seller", "新商家")["ok"]
        assert not api.update_entry_profile(eid, pid2)["ok"]
        assert not api.add_item(eid, {"name": "新增明细"})["ok"]
        item_id = api.entries.get(eid)["items"][0]["id"]
        assert not api.update_item(item_id, "name", "改明细")["ok"]
        assert not api.delete_item(item_id)["ok"]
        assert not api.add_attachment(eid, str(extra_file), "payment_screenshot")["ok"]
        assert not api.delete_attachment(att_id)["ok"]
        default_scheme = api.adapters.default_binding()[0]
        with pytest.raises(ValueError, match="已报销封口"):
            api.batches.set_default_binding(reimb_bid, default_scheme)
        assert not api.reparse_entries([eid])["ok"]

        # suggest_material_bindings skips entries in reimbursed batches
        sugg = api.suggest_material_bindings([
            {"type": "inspection_pdf", "name": "NO-LOCK-1.pdf", "invoice_no": "NO-LOCK-1"},
            {"type": "inspection_pdf", "name": "NO-OTHER-1.pdf", "invoice_no": "NO-OTHER-1"},
        ])
        assert sugg["ok"]
        matched_ids = {item["suggested_entry_id"] for item in sugg["data"] if item.get("suggested_entry_id")}
        assert eid not in matched_ids and other_eid in matched_ids

        # Reimbursed lock ALLOWS notes, tags, meta, batch_entry_note, attachment_note, batch metadata, read/list
        assert api.update_field(eid, "notes", "补充核销备注")["ok"]
        assert api.add_tag([eid], "已核对")["ok"]
        assert api.remove_tag([eid], "已核对")["ok"]
        assert api.set_meta(eid, category="耗材", tags=["保留标签"])["ok"]
        assert api.set_batch_entry_note(reimb_bid, eid, "催办说明")["ok"]
        assert api.set_attachment_note(att_id, "票据清晰")["ok"]
        assert api.update_batch(reimb_bid, {"name": "四月重命名批次", "note": "整批备注"})["ok"]
        assert api.get_entry(eid)["data"]["fields"]["notes"]["current"] == "补充核销备注"
        assert api.list_entries()["ok"]

        # Archive again, then one-step revoke unarchives AND returns stage to organizing
        assert api.archive_batch(reimb_bid, True)["ok"]
        blocked_without_flag = api.update_batch_reimbursement(reimb_bid, "organizing", "", "未带恢复标记")
        assert not blocked_without_flag["ok"] and "归档" in blocked_without_flag["error"]

        revoked = api.update_batch_reimbursement(
            reimb_bid, "organizing", "", "财务退单补材料", unarchive_if_needed=True
        )
        assert revoked["ok"]
        assert revoked["data"]["reimbursement_stage"] == "organizing"
        assert revoked["data"]["archived"] is False

        hist = api.batch_reimbursement_history(reimb_bid)["data"]["history"]
        assert [(h["from_stage"], h["to_stage"]) for h in hist] == [
            ("reimbursed", "organizing"),
            ("organizing", "reimbursed"),
        ]

        # Edits, moves, and delete are re-enabled after revoke
        assert api.update_field(eid, "paid_amount", "115.00")["ok"]
        api.batches.set_entry_batch(eid, None)
        assert api.delete_batch(reimb_bid)["ok"]
    finally:
        api.db.close()


def test_duplicate_invoice_and_bindle_reimbursed_protection(tmp_path, monkeypatch):
    api = Api(data_root=tmp_path / "dup-target")
    src = Api(data_root=tmp_path / "dup-src")
    try:
        api.adapters.complete_adapter_setup(api.adapters.default_binding()[0])
        src.adapters.complete_adapter_setup(src.adapters.default_binding()[0])
        pid = api.profiles.create("张三", "队长", is_default=True)["id"]
        src_pid = src.profiles.create("张三", "队长", is_default=True)["id"]

        inv_pdf = tmp_path / "dup.pdf"
        inv_pdf.write_bytes(b"%PDF-1.4\n%dup-invoice\n")
        new_pdf = tmp_path / "new.pdf"
        new_pdf.write_bytes(b"%PDF-1.4\n%new-invoice\n")

        monkeypatch.setattr(
            "tidoc.engine.parse_invoice_files",
            lambda xml_path=None, pdf_path=None, **_kw: ParsedInvoice(
                seller="重复测试店",
                invoice_no="INV-REIMB-888",
                invoice_date="2026-05-01",
                total="88.00",
            ),
        )

        created = api.create_entry(pid, pdf_path=str(inv_pdf))
        assert created["ok"], created
        reimb_eid = created["data"]["id"]
        reimb_bid = api.batches.create("六月报销批次")["id"]
        api.batches.set_entries_batch([reimb_eid], reimb_bid)
        assert api.update_batch_reimbursement(
            reimb_bid, "reimbursed", "2026-06-05", "已打款", also_archive=True
        )["ok"]

        # Local create_entry and batch_create_entries hitting invoice in archived reimbursed batch
        single_dup = api.create_entry(pid, pdf_path=str(inv_pdf))
        assert not single_dup["ok"]
        assert "报销过" in single_dup["error"] and "2026-06-05" in single_dup["error"]

        batch_dup = api.batch_create_entries(
            pid, [{"key": "g1", "label": "dup.pdf", "files": [{"path": str(inv_pdf), "type": "invoice_pdf"}]}]
        )
        assert batch_dup["ok"]
        assert batch_dup["data"]["created"] == 0
        failure = batch_dup["data"]["failed"][0]
        assert failure["code"] == "duplicate_invoice"
        assert failure["existing_batch_reimbursed"] is True
        assert failure["existing_batch_reimbursement_date"] == "2026-06-05"
        assert "报销过" in failure["error"] and "2026-06-05" in failure["error"]

        # Export a .tidoc bindle from src containing the same invoice + a new invoice
        src_dup_eid = src.entries.create(
            src_pid,
            parsed=ParsedInvoice(seller="重复测试店", invoice_no="INV-REIMB-888", invoice_date="2026-05-01", total="88.00"),
        )
        src.attachments.add(src_dup_eid, str(inv_pdf), "invoice_pdf")
        src.update_field(src_dup_eid, "paid_amount", "77.00")
        src_new_eid = src.entries.create(
            src_pid,
            parsed=ParsedInvoice(seller="新商店", invoice_no="INV-NEW-999", invoice_date="2026-05-02", total="19.00"),
        )
        src.attachments.add(src_new_eid, str(new_pdf), "invoice_pdf")
        pkg_path = src.export_bindle([src_dup_eid, src_new_eid], "转交包")["data"]["path"]

        # Importing bindle targeting a reimbursed batch is rejected
        rejected = api.import_bindle(
            pkg_path, pid, options={"batch_id": reimb_bid, "move_existing_entries": True}
        )
        assert not rejected["ok"] and "已报销封口" in rejected["error"]

        # Importing bindle normally skips overwriting/moving the reimbursed entry while importing new entry
        org_bid = api.batches.create("新整理批次")["id"]
        imported = api.import_bindle(
            pkg_path, pid, options={"batch_id": org_bid, "move_existing_entries": True}
        )
        assert imported["ok"]
        data = imported["data"]
        assert data["imported"] == 1
        assert data["updated"] == 0
        assert data["skipped_reimbursed"] == 1
        assert any(s.get("reimbursed") and "报销过" in s.get("reason", "") for s in data["skipped"])
        # Reimbursed entry stayed in reimb_bid and kept original paid_amount (88.00, not overwritten with 77.00)
        assert api.batches.batches_of_entry(reimb_eid)[0]["id"] == reimb_bid
        assert api.entries.get(reimb_eid)["fields"]["paid_amount"]["current"] == "88.00"
    finally:
        api.db.close()
        src.db.close()


def test_shared_batch_reimbursement_rbac_archive_locks_and_sync_rescue(hub_env, monkeypatch):
    admin_api: Api = hub_env["admin_api"]
    member_api: Api = hub_env["member_api"]
    base = hub_env["base"]
    server = hub_env["server"]

    sp = admin_api.hub_create_space("五月共创", "统一报销")["data"]["space"]
    space_id = sp["id"]

    # Member attaches batch and uploads entry; Admin cannot mark empty space reimbursed before sync
    m_pid = member_api.profiles.create("队员", "管理员", is_default=True)["id"]
    m_bid = member_api.batches.create("五月队员")["id"]
    assert member_api.hub_link_batch(m_bid, space_id)["ok"]

    a_bid = admin_api.batches.create("五月管理员")["id"]
    assert admin_api.hub_link_batch(a_bid, space_id)["ok"]
    assert admin_api.hub_sync_batch(a_bid)["ok"]
    _wait_batch_settled(admin_api, a_bid)

    empty_hub = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-10", "空空间")
    assert not empty_hub["ok"] and "空批次" in empty_hub["error"]

    m_eid = member_api.entries.create(m_pid, parsed=ParsedInvoice(seller="五金店", invoice_no="NO-501", total="45.00"))
    member_api.batches.set_entries_batch([m_eid], m_bid)
    assert member_api.hub_sync_batch(m_bid)["ok"]
    _wait_batch_settled(member_api, m_bid)

    assert admin_api.hub_sync_batch(a_bid)["ok"]
    _wait_batch_settled(admin_api, a_bid)
    pulled_id = admin_api.batches.get(a_bid)["entry_ids"][0]
    assert admin_api.hub_review_entry(pulled_id, "locked", "单条核验锁定")["ok"]
    assert server.db.get_space(space_id)["reimbursement_stage"] == "organizing"

    # Member cannot update locally OR on server (403)
    denied_local = member_api.update_batch_reimbursement(m_bid, "reimbursed", "", "")
    assert not denied_local["ok"]
    denied_hub = member_api.hub_update_batch_reimbursement(m_bid, "reimbursed", "", "")
    assert not denied_hub["ok"] and "管理员" in denied_hub["error"]
    st, _ = _http(base + f"/api/v1/spaces/{space_id}/reimbursement", "POST", {"stage": "reimbursed", "expected_revision": 0}, hub_env["member_tok"])
    assert st == 403

    # Offline member adds an unlinked local invoice to m_bid before admin seals it
    m_unlinked_eid = member_api.entries.create(
        m_pid, parsed=ParsedInvoice(seller="离线漏传店", invoice_no="NO-UNLINKED-502", total="18.00")
    )
    member_api.batches.set_entries_batch([m_unlinked_eid], m_bid)

    # Admin marks reimbursed with also_archive=True -> server space becomes reimbursed + archived, admin local archived=True
    up1 = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-25", "已打款", also_archive=True)
    assert up1["ok"]
    assert up1["data"]["batch"]["reimbursement_stage"] == "reimbursed"
    assert up1["data"]["batch"]["archived"] is True
    assert up1["data"]["space"]["reimbursement_stage"] == "reimbursed"
    assert up1["data"]["space"]["status"] == "archived"
    assert up1["data"]["space"]["reimbursement_revision"] == 1

    # Optimistic concurrency conflict (wrong expected_revision) leaves server and local untouched
    conflict_status, conflict_body = _http(
        base + f"/api/v1/spaces/{space_id}/reimbursement",
        "POST",
        {"stage": "organizing", "expected_revision": 0, "unarchive_if_needed": True},
        hub_env["admin_tok"],
    )
    assert conflict_status == 409 and conflict_body["code"] == "reimbursement_conflict"
    assert server.db.get_space(space_id)["reimbursement_revision"] == 1

    # Member syncs: receives reimbursed + auto-archives + rescues unlinked local entry to 未进批次
    assert member_api.hub_sync_batch(m_bid)["ok"]
    _wait_batch_settled(member_api, m_bid)
    m_batch = member_api.batches.get(m_bid)
    assert m_batch["reimbursement_stage"] == "reimbursed"
    assert m_batch["reimbursement_date"] == "2026-05-25"
    assert m_batch["archived"] is True
    assert member_api.batches.batches_of_entry(m_unlinked_eid) == []
    assert m_unlinked_eid not in m_batch["entry_ids"]
    m_hist = member_api.hub_batch_reimbursement_history(m_bid)
    assert m_hist["ok"] and m_hist["data"]["source"] == "hub" and len(m_hist["data"]["history"]) == 1

    # Server locks reimbursed space for ALL users (including admin): push/upsert, withdraw, review return 423 space_reimbursed
    sp_entries = server.db.list_space_entries(hub_env["admin"], space_id)
    remote_entry_id = sp_entries[0]["id"]
    for tok in (hub_env["admin_tok"], hub_env["member_tok"]):
        st_push, body_push = _http(
            base + f"/api/v1/spaces/{space_id}/entries/push",
            "POST",
            {
                "snapshot_digest": "a" * 64,
                "invoice_no": "NO-501",
                "payload": {"seller": "五金店", "invoice_no": "NO-501", "total": "45.00"},
            },
            tok,
        )
        assert st_push == 423 and body_push["code"] == "space_reimbursed"
        st_wd, body_wd = _http(
            base + f"/api/v1/spaces/{space_id}/entries/{remote_entry_id}/withdraw",
            "POST",
            {},
            tok,
        )
        assert st_wd == 423 and body_wd["code"] == "space_reimbursed"
    st_rev, body_rev = _http(
        base + f"/api/v1/spaces/{space_id}/entries/{remote_entry_id}/review",
        "POST",
        {"review_state": "submitted", "review_note": "尝试解锁"},
        hub_env["admin_tok"],
    )
    assert st_rev == 423 and body_rev["code"] == "space_reimbursed"

    # Uploading same invoice to another shared space returns 409 duplicate_invoice with 已报销 + date
    sp2 = admin_api.hub_create_space("六月新空间", "")["data"]["space"]
    st_dup, body_dup = _http(
        base + f"/api/v1/spaces/{sp2['id']}/entries/push",
        "POST",
        {
            "snapshot_digest": "b" * 64,
            "invoice_no": "NO-501",
            "payload": {"seller": "五金店", "invoice_no": "NO-501", "total": "45.00"},
        },
        hub_env["member_tok"],
    )
    assert st_dup == 409 and body_dup["code"] == "duplicate_invoice"
    assert "报销过" in body_dup["error"] and "2026-05-25" in body_dup["error"]

    # Editing local notes / tags on synced reimbursed shared entry succeeds and does not cause sync error
    assert member_api.update_field(m_eid, "notes", "队员本地备注")["ok"]
    assert member_api.add_tag([m_eid], "已留档")["ok"]
    assert member_api.archive_batch(m_bid, False)["ok"]
    assert member_api.hub_sync_batch(m_bid)["ok"]
    settled_info, _ = _wait_batch_settled(member_api, m_bid)
    assert settled_info["state"] != "error"

    # Network failure on admin revoke leaves local and server unchanged
    a_client = admin_api._hub_client()
    orig_update = a_client.update_space_reimbursement
    monkeypatch.setattr(a_client, "update_space_reimbursement", lambda *a, **kw: (_ for _ in ()).throw(HubError("连接失败", status=503)))
    net_fail = admin_api.hub_update_batch_reimbursement(
        a_bid, "organizing", "", "失败不应落库", unarchive_if_needed=True
    )
    assert not net_fail["ok"]
    assert admin_api.batches.get(a_bid)["reimbursement_stage"] == "reimbursed"
    assert admin_api.batches.get(a_bid)["archived"] is True
    monkeypatch.setattr(a_client, "update_space_reimbursement", orig_update)

    # One-step admin revoke from archived reimbursed shared batch reopens space and unarchives locally
    revoked = admin_api.hub_update_batch_reimbursement(
        a_bid, "organizing", "", "退回补图", unarchive_if_needed=True
    )
    assert revoked["ok"]
    assert revoked["data"]["batch"]["reimbursement_stage"] == "organizing"
    assert revoked["data"]["batch"]["archived"] is False
    assert revoked["data"]["space"]["reimbursement_stage"] == "organizing"
    assert revoked["data"]["space"]["status"] == "active"

    # Old server compatibility: missing space.reimbursement_stage / route disables remote update while offline works
    orig_sync_state = server.db.sync_state

    def legacy_sync_state(actor, sid, *args, **kwargs):
        res = orig_sync_state(actor, sid, *args, **kwargs)
        if res.get("space"):
            sp_copy = dict(res["space"])
            for k in list(sp_copy):
                if k.startswith("reimbursement_"):
                    sp_copy.pop(k, None)
            res = {**res, "space": sp_copy}
        return res

    monkeypatch.setattr(server.db, "sync_state", legacy_sync_state)
    monkeypatch.setattr(a_client, "update_space_reimbursement", lambda *a, **kw: (_ for _ in ()).throw(HubError("Not Found", status=404, code="not_found")))
    up_old = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-26", "旧服务端应拒绝")
    assert not up_old["ok"] and "升级服务端" in up_old["error"]
    assert admin_api.hub_sync_batch(a_bid)["ok"]
    _wait_batch_settled(admin_api, a_bid)
    links = admin_api.hub_batch_links()["data"]["batches"]
    assert links[a_bid]["reimbursement_needs_upgrade"] is True

    offline_bid = admin_api.batches.create("纯本机离线批次")["id"]
    offline_eid = admin_api.entries.create(
        admin_api.profiles.create("管理员", "老师", is_default=True)["id"],
        parsed=ParsedInvoice(seller="离线店", invoice_no="OFF-1", total="10.00"),
    )
    admin_api.batches.set_entries_batch([offline_eid], offline_bid)
    assert admin_api.update_batch_reimbursement(offline_bid, "reimbursed", "2026-05-30", "本机可改")["ok"]


def test_count_archived_matches(tmp_path):
    api = Api(data_root=tmp_path / "archived-search")
    try:
        p1 = api.profiles.create("张三", "队长", is_default=True)["id"]
        p2 = api.profiles.create("李四", "队长")["id"]

        e_active = api.entries.create(p1, parsed=ParsedInvoice(seller="示波器商店", invoice_no="S-1", total="100.00"))
        e_arch_1 = api.entries.create(p1, parsed=ParsedInvoice(seller="示波器专营", invoice_no="S-2", total="200.00"))
        e_arch_2 = api.entries.create(p2, parsed=ParsedInvoice(seller="示波器配件", invoice_no="S-3", total="50.00"))
        e_arch_other = api.entries.create(p1, parsed=ParsedInvoice(seller="快递费", invoice_no="K-1", total="15.00"))
        api.add_tag([e_arch_1], "设备")

        b_active = api.batches.create("在办批次")["id"]
        b_arch = api.batches.create("已归档批次")["id"]
        api.batches.set_entries_batch([e_active], b_active)
        api.batches.set_entries_batch([e_arch_1, e_arch_2, e_arch_other], b_arch)
        assert api.archive_batch(b_arch, True)["ok"]

        res_p1 = api.count_archived_matches({"keyword": "示波器", "profile_id": p1, "batch_id": b_active, "active_only": True})
        assert res_p1["ok"]
        assert res_p1["data"] == {"matched_with_filters": 1, "matched_keyword_only": 2}

        res_tag = api.count_archived_matches({"keyword": "示波器", "tags": ["设备"]})
        assert res_tag["ok"]
        assert res_tag["data"] == {"matched_with_filters": 1, "matched_keyword_only": 2}

        res_miss = api.count_archived_matches({"keyword": "示波器", "tags": ["不存在标签"]})
        assert res_miss["ok"]
        assert res_miss["data"] == {"matched_with_filters": 0, "matched_keyword_only": 2}
    finally:
        api.db.close()
