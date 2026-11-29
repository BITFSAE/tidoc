"""Tests for orthogonal batch reimbursement lifecycle (offline + shared + migrations)."""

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
from tidoc_hub.db import HubDB, SCHEMA as HUB_SCHEMA, _token_hash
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


def test_offline_batch_reimbursement_lifecycle_is_orthogonal_to_archive_and_entry_state(tmp_path):
    api = Api(data_root=tmp_path / "offline")
    try:
        pid = api.profiles.create("李四", "组长", is_default=True)["id"]
        eid = api.entries.create(pid, parsed=ParsedInvoice(seller="器材店", total="120.00"))
        bid = api.batches.create("四月离线批次")["id"]
        api.batches.set_entries_batch([eid], bid)

        # Transition forward & back with explicit date and note
        r1 = api.update_batch_reimbursement(bid, "submitted_finance", "2026-04-10", "整批已交财务")
        assert r1["ok"] and r1["data"]["reimbursement_stage"] == "submitted_finance"
        assert r1["data"]["reimbursement_date"] == "2026-04-10"

        r2 = api.update_batch_reimbursement(bid, "reimbursed", "2026-04-18", "到账")
        assert r2["ok"] and r2["data"]["reimbursement_stage"] == "reimbursed"

        # Explicit correction back to organizing preserves immutable history
        r3 = api.update_batch_reimbursement(bid, "organizing", "", "财务退单补一张支付截图")
        assert r3["ok"] and r3["data"]["reimbursement_stage"] == "organizing"

        hist = api.batch_reimbursement_history(bid)["data"]["history"]
        assert [h["to_stage"] for h in hist] == ["organizing", "reimbursed", "submitted_finance"]
        assert [h["from_stage"] for h in hist] == ["reimbursed", "submitted_finance", "organizing"]

        # Archiving makes batch reimbursement read-only without erasing stage; unarchive preserves stage
        assert api.update_batch_reimbursement(bid, "submitted_finance", "2026-04-20", "送审")["ok"]
        assert api.archive_batch(bid, True)["ok"]
        blocked = api.update_batch_reimbursement(bid, "reimbursed", "2026-04-22", "不应写入")
        assert not blocked["ok"] and "归档" in blocked["error"]
        assert api.batches.get(bid)["reimbursement_stage"] == "submitted_finance"

        # Rename & unarchive retain stage
        api.batches.update(bid, name="四月重命名批次")
        assert api.archive_batch(bid, False)["ok"]
        b_after = api.batches.get(bid)
        assert b_after["reimbursement_stage"] == "submitted_finance"
        assert b_after["reimbursement_date"] == "2026-04-20"
    finally:
        api.db.close()


def test_shared_batch_reimbursement_rbac_concurrency_sync_and_old_server_fallback(hub_env, monkeypatch):
    admin_api: Api = hub_env["admin_api"]
    member_api: Api = hub_env["member_api"]
    base = hub_env["base"]
    server = hub_env["server"]

    sp = admin_api.hub_create_space("五月共创", "统一报销")["data"]["space"]
    space_id = sp["id"]

    # Member attaches batch and uploads entry; Admin locks entry on server -> must NOT auto-set reimbursed.
    m_pid = member_api.profiles.create("队员", "管理员", is_default=True)["id"]
    m_bid = member_api.batches.create("五月队员")["id"]
    assert member_api.hub_link_batch(m_bid, space_id)["ok"]
    m_eid = member_api.entries.create(m_pid, parsed=ParsedInvoice(seller="五金店", invoice_no="NO-501", total="45.00"))
    member_api.batches.set_entries_batch([m_eid], m_bid)
    assert member_api.hub_sync_batch(m_bid)["ok"]
    _wait_batch_settled(member_api, m_bid)

    a_bid = admin_api.batches.create("五月管理员")["id"]
    assert admin_api.hub_link_batch(a_bid, space_id)["ok"]
    assert admin_api.hub_sync_batch(a_bid)["ok"]
    _wait_batch_settled(admin_api, a_bid)
    pulled_id = admin_api.batches.get(a_bid)["entry_ids"][0]
    assert admin_api.hub_review_entry(pulled_id, "locked", "单条核验锁定")["ok"]
    assert server.db.get_space(space_id)["reimbursement_stage"] == "organizing"

    # Member cannot update locally OR on server
    denied_local = member_api.update_batch_reimbursement(m_bid, "submitted_finance", "", "")
    assert not denied_local["ok"]
    denied_hub = member_api.hub_update_batch_reimbursement(m_bid, "submitted_finance", "", "")
    assert not denied_hub["ok"] and "管理员" in denied_hub["error"]
    st, _ = _http(base + f"/api/v1/spaces/{space_id}/reimbursement", "POST", {"stage": "submitted_finance"}, hub_env["member_tok"])
    assert st == 403

    # Admin updates cleanly with revision check
    up1 = admin_api.hub_update_batch_reimbursement(a_bid, "submitted_finance", "2026-05-12", "交财务处")
    assert up1["ok"] and up1["data"]["batch"]["reimbursement_stage"] == "submitted_finance"
    assert up1["data"]["space"]["reimbursement_revision"] == 1

    # Optimistic concurrency conflict leaves server and local untouched
    conflict = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-20", "过期版本", expected_revision=0)
    assert not conflict["ok"]
    assert admin_api.batches.get(a_bid)["reimbursement_stage"] == "submitted_finance"
    assert server.db.get_space(space_id)["reimbursement_revision"] == 1

    # Member receives update + server history via sync
    assert member_api.hub_sync_batch(m_bid)["ok"]
    _wait_batch_settled(member_api, m_bid)
    assert member_api.batches.get(m_bid)["reimbursement_stage"] == "submitted_finance"
    assert member_api.batches.get(m_bid)["reimbursement_date"] == "2026-05-12"
    m_hist = member_api.hub_batch_reimbursement_history(m_bid)
    assert m_hist["ok"] and m_hist["data"]["source"] == "hub" and len(m_hist["data"]["history"]) == 1

    # Network failure leaves local record unchanged
    a_client = admin_api._hub_client()
    orig_update = a_client.update_space_reimbursement
    monkeypatch.setattr(a_client, "update_space_reimbursement", lambda *a, **kw: (_ for _ in ()).throw(HubError("连接失败", status=503)))
    net_fail = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-25", "失败不应落库")
    assert not net_fail["ok"]
    assert admin_api.batches.get(a_bid)["reimbursement_stage"] == "submitted_finance"
    monkeypatch.setattr(a_client, "update_space_reimbursement", orig_update)

    # Server archived status blocks edits until reopened; reopening preserves stage
    server.db.update_space(space_id, status="archived")
    archived_err = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "", "")
    assert not archived_err["ok"]
    server.db.update_space(space_id, status="active")
    up2 = admin_api.hub_update_batch_reimbursement(a_bid, "reimbursed", "2026-05-25", "已打款")
    assert up2["ok"] and up2["data"]["batch"]["reimbursement_stage"] == "reimbursed"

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
    up_old = admin_api.hub_update_batch_reimbursement(a_bid, "organizing", "", "旧服务端应拒绝")
    assert not up_old["ok"] and "升级服务端" in up_old["error"]
    assert admin_api.hub_sync_batch(a_bid)["ok"]
    _wait_batch_settled(admin_api, a_bid)
    links = admin_api.hub_batch_links()["data"]["batches"]
    assert links[a_bid]["reimbursement_needs_upgrade"] is True

    offline_bid = admin_api.batches.create("纯本机离线批次")["id"]
    assert admin_api.update_batch_reimbursement(offline_bid, "reimbursed", "2026-05-30", "本机可改")["ok"]
