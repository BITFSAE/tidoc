"""Tests and 500-entry steady-state benchmark for Hub local entry fingerprinting."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from decimal import Decimal
from pathlib import Path

import pytest

from tidoc.api import Api
from tidoc.db.entries import PAYMENT_AI_RECOGNITION_VERSION
from tidoc.engine.models import ParsedInvoice
from tidoc.services import hub_batch_sync, hub_sync
from tidoc.services.hub_sync import HubError, delete_member_link, upsert_member_link
from tidoc_hub.server import HubConfig, create_server


def _write_file(tmp_path: Path, name: str, content: bytes) -> Path:
    p = tmp_path / name
    p.write_bytes(content)
    return p


def _wait_settled(api: Api, batch_id: str, *, timeout: float = 10.0) -> tuple[dict, dict]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        res = api.hub_sync_tick()
        assert res["ok"], res
        data = res["data"]
        info = data["batches"].get(batch_id)
        if info and info["state"] != "syncing" and not info.get("checking"):
            return info, data
        time.sleep(0.02)
    raise AssertionError(f"Batch {batch_id} did not settle within {timeout}s")


def _trigger_auto_tick_and_wait(api: Api, batch_id: str, *, timeout: float = 10.0) -> tuple[dict, dict]:
    """Wait until idle, reset next_due_at=0 once under a wide interval, and settle."""
    _wait_settled(api, batch_id, timeout=timeout)
    mgr = api._hub_sync_manager()
    with mgr._lock:
        rt = mgr._runtime.setdefault(batch_id, {})
        rt["next_due_at"] = 0.0
    return _wait_settled(api, batch_id, timeout=timeout)


@pytest.fixture
def fp_env(tmp_path: Path):
    cfg = HubConfig(
        host="127.0.0.1",
        port=0,
        prefix="/tidoc-hub",
        data_dir=str(tmp_path / "hub-server"),
        storage="local",
    )
    server = create_server(cfg)
    port = server.server_address[1]
    base_url = f"http://127.0.0.1:{port}/tidoc-hub"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    _, admin_token = server.db.create_user("李汇总", role="admin", reviewer="队长")
    admin_api = Api(data_root=tmp_path / "admin-data")
    member_api = Api(data_root=tmp_path / "member-data")

    # Wide interval avoids unintended extra periodic ticks during deterministic probes.
    admin_api._hub_sync_manager()._interval_seconds = 60.0
    member_api._hub_sync_manager()._interval_seconds = 60.0

    admin_pid = admin_api.profiles.create("李汇总", "队长", is_default=True)["id"]
    member_pid = member_api.profiles.create("张队员", "李汇总", is_default=True)["id"]

    try:
        yield {
            "server": server,
            "base_url": base_url,
            "admin_token": admin_token,
            "admin_api": admin_api,
            "member_api": member_api,
            "admin_pid": admin_pid,
            "member_pid": member_pid,
            "tmp_path": tmp_path,
        }
    finally:
        admin_api.db.close()
        member_api.db.close()
        server.shutdown()
        server.close_resources()
        thread.join(timeout=5)


def _setup_linked_admin_batch(env: dict, *, name: str = "指纹测试批次", auto_sync: bool = True) -> tuple[str, str]:
    admin_api: Api = env["admin_api"]
    assert admin_api.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
    batch_id = admin_api.create_batch(name)["data"]["id"]
    linked = admin_api.hub_link_batch(batch_id=batch_id, space_id="", auto_sync=auto_sync)
    assert linked["ok"], linked
    space_id = linked["data"]["shared"]["space_id"]
    _wait_settled(admin_api, batch_id)
    return batch_id, space_id


def _spy_bundle_and_get(monkeypatch: pytest.MonkeyPatch, api: Api) -> tuple[list[str], list[str]]:
    bundle_calls: list[str] = []
    get_calls: list[str] = []
    orig_bundle = hub_sync._build_hub_entry_bundle

    def spy_bundle(entries_repo, attachments_repo, entry_id, *args, **kwargs):
        bundle_calls.append(entry_id)
        return orig_bundle(entries_repo, attachments_repo, entry_id, *args, **kwargs)

    monkeypatch.setattr(hub_sync, "_build_hub_entry_bundle", spy_bundle)

    from tidoc.db.entries import EntryRepo

    orig_get = EntryRepo.get

    def spy_get(self, entry_id):
        get_calls.append(entry_id)
        return orig_get(self, entry_id)

    monkeypatch.setattr(EntryRepo, "get", spy_get)
    return bundle_calls, get_calls


def test_steady_state_auto_sync_skips_bundle_build_and_manual_always_checks_full(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    tmp = fp_env["tmp_path"]
    batch_id, _space_id = _setup_linked_admin_batch(fp_env, auto_sync=True)

    eids = []
    for i in range(4):
        eid = admin_api.entries.create(
            fp_env["admin_pid"],
            parsed=ParsedInvoice(invoice_no=f"2611290000000001000{i}", seller=f"商户{i}", total="50.00"),
        )
        admin_api.attachments.add(eid, _write_file(tmp, f"inv_{i}.pdf", f"%PDF-1.4 f-{i}".encode()), "invoice_pdf")
        eids.append(eid)
    admin_api.add_entries_to_batch(batch_id, eids)

    bundle_calls, get_calls = _spy_bundle_and_get(monkeypatch, admin_api)

    # First auto-sync round: empty cache -> must run full bundle build and push.
    info1, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert info1["state"] == "synced"
    assert len(bundle_calls) == 4
    assert len(get_calls) >= 4

    # Verify zero new cache persisted in meta JSON.
    raw_links = admin_api.db.conn.execute(
        "SELECT value FROM meta WHERE key = ?", (hub_batch_sync.HUB_BATCH_LINKS_META_KEY,)
    ).fetchone()["value"]
    assert "fingerprint" not in raw_links

    # Steady-state auto-sync: cache hits -> 0 _build_hub_entry_bundle and 0 EntryRepo.get calls.
    bundle_calls.clear()
    get_calls.clear()
    info2, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert info2["state"] == "synced"
    assert bundle_calls == []
    assert get_calls == []
    rep2 = admin_api.hub_batch_sync_report(batch_id)["data"]["report"]
    assert rep2["counts"]["unchanged"] == 4

    # Explicit manual sync (force_manual=True) MUST always check all entries via full bundle build.
    bundle_calls.clear()
    get_calls.clear()
    assert admin_api.hub_sync_batch(batch_id)["ok"]
    info3, _ = _wait_settled(admin_api, batch_id)
    assert info3["state"] == "synced"
    assert sorted(bundle_calls) == sorted(eids)
    assert len(get_calls) >= 4


def test_itemized_invalidation_for_every_bundle_input(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    tmp = fp_env["tmp_path"]

    # Install lab adapter so extension_values & rule rebinding can be exercised end-to-end.
    lab_src = Path(__file__).resolve().parents[1] / "examples/adapters/lab"
    preview = admin_api.inspect_adapter(str(lab_src))
    assert preview["ok"], preview
    lab_scheme = admin_api.install_adapter((preview.get("data") or preview)["preview_id"])["data"]
    generic_scheme = next(s for s in admin_api.adapters.list_schemes() if s["package_id"] == "org.tidoc.generic")
    assert admin_api.set_default_scheme(lab_scheme["id"])["ok"]

    batch_id, space_id = _setup_linked_admin_batch(fp_env, auto_sync=True)
    eid = admin_api.entries.create(
        fp_env["admin_pid"],
        title="实验室",
        parsed=ParsedInvoice(
            invoice_no="26112900000000020001",
            invoice_date="2026-11-29",
            seller="初始销售方",
            total="100.00",
        ),
    )
    inv_path = _write_file(tmp, "item_inv.pdf", b"%PDF-1.4 item-inv")
    admin_api.attachments.add(eid, inv_path, "invoice_pdf")
    pay_path = _write_file(tmp, "item_pay.png", b"\x89PNG\r\n\x1a\npay1")
    pay_att = admin_api.attachments.add(eid, pay_path, "payment_screenshot")
    admin_api.add_entries_to_batch(batch_id, [eid])

    bundle_calls, _get_calls = _spy_bundle_and_get(monkeypatch, admin_api)

    # Warm up via initial push + verify steady-state skip.
    info0, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert info0["state"] == "synced"
    bundle_calls.clear()
    _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert bundle_calls == []

    rid = admin_api.entries.get(eid)["hub"]["remote_entry_id"]
    client = admin_api._hub_client()

    def assert_invalidates_and_pushes(label: str, mutator, verifier=None) -> None:
        prev_rev = int(admin_api.entries.get(eid)["hub"]["remote_revision"])
        bundle_calls.clear()
        mutator()
        info, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
        assert info["state"] == "synced", f"{label}: unexpected state {info}"
        assert eid in bundle_calls, f"{label}: fast path failed to invalidate"
        new_rev = int(admin_api.entries.get(eid)["hub"]["remote_revision"])
        assert new_rev > prev_rev, f"{label}: change was not pushed (rev {prev_rev} -> {new_rev})"
        if verifier is not None:
            verifier(client.get_space_entry(space_id, rid))
        # Next steady-state round skips again.
        bundle_calls.clear()
        _trigger_auto_tick_and_wait(admin_api, batch_id)
        assert bundle_calls == [], f"{label}: did not return to steady-state skip"

    # 1. entry_fields (notes & paid_amount)
    assert_invalidates_and_pushes(
        "entry_fields.notes",
        lambda: admin_api.entries.update_field(eid, "notes", "变更备注", fp_env["admin_pid"]),
        lambda rem: rem["payload"]["fields"]["notes"]["current"] == "变更备注",
    )
    assert_invalidates_and_pushes(
        "entry_fields.paid_amount",
        lambda: admin_api.entries.update_field(eid, "paid_amount", "99.50", fp_env["admin_pid"]),
        lambda rem: rem["payload"]["fields"]["paid_amount"]["current"] == "99.50",
    )

    # 2. entries base field (correct_locked_field / tags / check_message)
    assert_invalidates_and_pushes(
        "entries.seller",
        lambda: admin_api.entries.correct_locked_field(eid, "seller", "新销售方", fp_env["admin_pid"]),
        lambda rem: rem["payload"]["seller"] == "新销售方",
    )
    assert_invalidates_and_pushes(
        "entries.tags",
        lambda: admin_api.entries.add_tag([eid], "加急"),
        lambda rem: "加急" in rem["payload"]["tags"],
    )

    # 3. items (line items)
    def add_line_item():
        admin_api.db.conn.execute(
            "INSERT INTO items(entry_id, name, actual_name, unit, quantity, unit_price, total, spec, ordinal) "
            "VALUES(?, '电阻', '贴片电阻', '个', '10', '10.00', '100.00', '0603', 0)",
            (eid,),
        )
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "items",
        add_line_item,
        lambda rem: len(rem["payload"]["items"]) == 1 and rem["payload"]["items"][0]["name"] == "电阻",
    )

    # 4. batch_entries.note (direct SQL without touching entries.updated_at)
    def edit_batch_note():
        admin_api.db.conn.execute(
            "UPDATE batch_entries SET note = ? WHERE batch_id = ? AND entry_id = ?",
            ("催办：请核对发票", batch_id, eid),
        )
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "batch_entries.note",
        edit_batch_note,
        lambda rem: rem["payload"].get("batch_note") == "催办：请核对发票",
    )

    # 5. attachments.note
    def edit_att_note():
        admin_api.db.conn.execute("UPDATE attachments SET note = ? WHERE id = ?", ("工行转账", pay_att["id"]))
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "attachments.note",
        edit_att_note,
        lambda rem: any(a.get("note") == "工行转账" for a in rem["payload"]["attachments"]),
    )

    # 6. attachments recognition metadata (does not touch entries.updated_at)
    def edit_att_recognition():
        admin_api.db.conn.execute(
            "UPDATE attachments SET recognition_version = ?, recognition_status = 'recognized', "
            "recognized_value = '99.50', recognition_message = '识别成功' WHERE id = ?",
            (f"{PAYMENT_AI_RECOGNITION_VERSION}:deepseek", pay_att["id"]),
        )
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "attachments.recognition",
        edit_att_recognition,
        lambda rem: any(a.get("recognized_value") == "99.50" for a in rem["payload"]["attachments"]),
    )

    # 7. Add and delete attachment
    extra_att_holder: dict = {}

    def add_extra_att():
        extra_att_holder["att"] = admin_api.attachments.add(
            eid, _write_file(tmp, "extra_phys.png", b"\x89PNG\r\n\x1a\nphys"), "physical_image"
        )

    assert_invalidates_and_pushes(
        "attachments.add",
        add_extra_att,
        lambda rem: any(a["type"] == "physical_image" for a in rem["payload"]["attachments"]),
    )
    assert_invalidates_and_pushes(
        "attachments.delete",
        lambda: admin_api.attachments.delete(extra_att_holder["att"]["id"]),
        lambda rem: not any(a["type"] == "physical_image" for a in rem["payload"]["attachments"]),
    )

    # 8. profiles rename & reviewer edit (without touching entries table)
    def rename_profile():
        admin_api.db.conn.execute(
            "UPDATE profiles SET name = ?, reviewer = ? WHERE id = ?",
            ("李汇总改名", "新队长", fp_env["admin_pid"]),
        )
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "profiles.rename_and_reviewer",
        rename_profile,
        lambda rem: rem["profile"]["name"] == "李汇总改名" and rem["profile"]["reviewer"] == "新队长",
    )

    # 9. hub_member_links bind & unbind (bind to a real server user_id)
    bound_user, _bound_tok = fp_env["server"].db.create_user("成员绑定账号", role="member", reviewer="新队长")
    bound_uid = str(bound_user["id"])

    def bind_member_link():
        upsert_member_link(
            admin_api.db.conn,
            profile_id=fp_env["admin_pid"],
            server_url=fp_env["base_url"],
            user_id=bound_uid,
            user_name="李汇总改名",
            reviewer="新队长",
        )
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "hub_member_links.bind",
        bind_member_link,
        lambda rem: rem["profile"].get("hub_user_id") == bound_uid,
    )

    def unbind_member_link():
        delete_member_link(admin_api.db.conn, fp_env["admin_pid"], fp_env["base_url"])
        admin_api.db.conn.commit()

    assert_invalidates_and_pushes(
        "hub_member_links.unbind",
        unbind_member_link,
        lambda rem: not rem["profile"].get("hub_user_id"),
    )

    # 10. extension_values update
    def edit_extension_value():
        form = admin_api.get_form_description("entry", eid)["data"]
        res = admin_api.save_extension_values("entry", eid, {"purpose": "equipment"}, expected_version=form["version"])
        assert res["ok"], res

    assert_invalidates_and_pushes(
        "extension_values",
        edit_extension_value,
        lambda rem: any(
            v.get("field_id") == "purpose" and v.get("value") == "equipment"
            for v in (rem["payload"].get("adapter") or {}).get("extension_values") or []
        ),
    )

    # 11. Rule rebinding (entries.scheme_revision_id changes)
    def rebind_scheme():
        prev_rebind = admin_api.adapters.preview_rebind([eid], generic_scheme["id"])
        admin_api.adapters.apply_rebind(prev_rebind["preview_id"])

    # Note: rebinding from lab to generic changes adapter extension_values projection (clears lab purpose),
    # which updates snapshot_digest and triggers a push.
    assert_invalidates_and_pushes(
        "scheme_rebind",
        rebind_scheme,
    )


def test_external_attachment_delete_zero_byte_replace_and_degradation(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    tmp = fp_env["tmp_path"]
    batch_id, _space_id = _setup_linked_admin_batch(fp_env, auto_sync=True)

    eid = admin_api.entries.create(
        fp_env["admin_pid"],
        parsed=ParsedInvoice(invoice_no="26112900000000030001", seller="文件异常测试", total="60.00"),
    )
    att = admin_api.attachments.add(eid, _write_file(tmp, "disk_test.pdf", b"%PDF-1.4 original-content"), "invoice_pdf")
    admin_api.add_entries_to_batch(batch_id, [eid])

    bundle_calls, _ = _spy_bundle_and_get(monkeypatch, admin_api)

    # Warm cache and verify steady-state skip.
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    bundle_calls.clear()
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert bundle_calls == []

    att_path = admin_api.data_root.attachments_dir / att["stored_path"]

    # Case A: External file replacement with different size/mtime -> cache misses & bundle runs.
    bundle_calls.clear()
    att_path.write_bytes(b"%PDF-1.4 replaced-on-disk-longer-payload")
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert eid in bundle_calls

    # Re-warm steady state.
    bundle_calls.clear()
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert bundle_calls == []

    # Case B: External truncation to 0 bytes -> degrades to _build_hub_entry_bundle -> error report.
    att_path.write_bytes(b"")
    info_zero, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert eid in bundle_calls
    rep_zero = admin_api.hub_batch_sync_report(batch_id)["data"]["report"]
    assert rep_zero["counts"]["error"] == 1
    assert info_zero["state"] == "synced" or rep_zero["items"][0]["status"] == "error"

    # Restore valid bytes and re-warm steady state.
    att_path.write_bytes(b"%PDF-1.4 restored-bytes")
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    bundle_calls.clear()
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert bundle_calls == []

    # Case C: External deletion -> degrades to _build_hub_entry_bundle -> error report ("附件文件缺失").
    att_path.unlink()
    _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert eid in bundle_calls
    rep_del = admin_api.hub_batch_sync_report(batch_id)["data"]["report"]
    assert rep_del["counts"]["error"] == 1
    assert "缺失" in rep_del["items"][0]["message"]

    # Case D: Missing table / SQL error in batch preloader degrades gracefully to _build_hub_entry_bundle.
    att_path.write_bytes(b"%PDF-1.4 restored-again")
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    orig_has_table = hub_batch_sync._has_table
    monkeypatch.setattr(hub_batch_sync, "_has_table", lambda conn, name: False if name == "hub_member_links" else orig_has_table(conn, name))
    # Even if preloader raises sqlite3.Error, sync must still succeed via fallback.
    monkeypatch.setattr(
        hub_batch_sync,
        "_load_phase4_batch_snapshot",
        lambda conn, att_dir, bid, url: ([eid], {}, None),
    )
    bundle_calls.clear()
    info_deg, _ = _trigger_auto_tick_and_wait(admin_api, batch_id)
    assert info_deg["state"] == "synced"
    assert eid in bundle_calls


def test_inflight_edit_and_snapshot_read_race_do_not_corrupt_cache(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    tmp = fp_env["tmp_path"]
    batch_id, space_id = _setup_linked_admin_batch(fp_env, auto_sync=True)

    e1 = admin_api.entries.create(
        fp_env["admin_pid"],
        parsed=ParsedInvoice(invoice_no="26112900000000040001", seller="竞态一", total="10.00"),
    )
    e2 = admin_api.entries.create(
        fp_env["admin_pid"],
        parsed=ParsedInvoice(invoice_no="26112900000000040002", seller="竞态二", total="20.00"),
    )
    admin_api.attachments.add(e1, _write_file(tmp, "r1.pdf", b"%PDF-1.4 r1"), "invoice_pdf")
    admin_api.attachments.add(e2, _write_file(tmp, "r2.pdf", b"%PDF-1.4 r2"), "invoice_pdf")
    admin_api.add_entries_to_batch(batch_id, [e1, e2])
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"

    # Part A: Edit e1 during in-flight Phase 5 push -> cache must store Phase 4 snapshot ("发送前A"),
    # NOT "发送中B", so next auto-sync tick misses cache and pushes "发送中B".
    mgr = admin_api._hub_sync_manager()
    w_client = mgr._get_worker_client(fp_env["base_url"], admin_api._hub_token())
    admin_api.entries.update_field(e1, "notes", "发送前A", fp_env["admin_pid"])

    push_entered = threading.Event()
    push_release = threading.Event()
    orig_push = w_client.push_entry

    def slow_push(sid, body):
        push_entered.set()
        assert push_release.wait(timeout=5.0)
        return orig_push(sid, body)

    with monkeypatch.context() as patch:
        patch.setattr(w_client, "push_entry", slow_push)
        with mgr._lock:
            mgr._runtime[batch_id]["next_due_at"] = 0.0
        assert admin_api.hub_sync_tick()["ok"]
        assert push_entered.wait(timeout=5.0)
        admin_api.entries.update_field(e1, "notes", "发送中B", fp_env["admin_pid"])
        push_release.set()
        assert _wait_settled(admin_api, batch_id)[0]["state"] == "synced"

    rid1 = admin_api.entries.get(e1)["hub"]["remote_entry_id"]
    assert w_client.get_space_entry(space_id, rid1)["payload"]["fields"]["notes"]["current"] == "发送前A"

    # Next auto-sync tick MUST detect "发送中B" and push it.
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert w_client.get_space_entry(space_id, rid1)["payload"]["fields"]["notes"]["current"] == "发送中B"

    # Part B: Phase 4 SQLite read-snapshot race:
    # Force cache miss on e1 & e2 (edit e1 before tick), and inside _build_hub_entry_bundle for e1,
    # commit a brand-new edit on e2 from the main Api connection!
    # Because Phase 4 holds BEGIN read snapshot, _build_hub_entry_bundle for e2 MUST still see old e2
    # (never mixing batch fingerprint T1 with bundle T2), and the next tick MUST push e2's new edit!
    admin_api.entries.update_field(e1, "notes", "触发第一条重算", fp_env["admin_pid"])
    # Invalidate e2 in cache too so _build_hub_entry_bundle runs on e2 in the same Phase 4 transaction.
    _conn_ok, _s_url, cur_uid, _tok, _role = hub_batch_sync._read_hub_credentials(admin_api.db.conn)
    with mgr._lock:
        mgr._cache_invalidate_entries_locked(fp_env["base_url"], cur_uid, space_id, [e2])

    injected = False
    orig_bundle = hub_sync._build_hub_entry_bundle

    def race_bundle(entries_repo, attachments_repo, entry_id, *args, **kwargs):
        nonlocal injected
        res = orig_bundle(entries_repo, attachments_repo, entry_id, *args, **kwargs)
        if entry_id == e1 and not injected:
            injected = True
            # Commit a concurrent edit to e2 on main connection while Phase 4 holds BEGIN snapshot!
            admin_api.entries.update_field(e2, "notes", "并发快照后修改", fp_env["admin_pid"])
        return res

    with monkeypatch.context() as patch:
        patch.setattr(hub_sync, "_build_hub_entry_bundle", race_bundle)
        assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"

    assert injected is True
    rid2 = admin_api.entries.get(e2)["hub"]["remote_entry_id"]
    # During the race round, Phase 4 saw old e2 (not yet edited), so remote e2 does NOT have "并发快照后修改" yet.
    assert w_client.get_space_entry(space_id, rid2)["payload"]["fields"].get("notes", {}).get("current", "") != "并发快照后修改"

    # Next auto-sync round MUST NOT have paired old fp with new bundle -> detects "并发快照后修改" and pushes it!
    assert _trigger_auto_tick_and_wait(admin_api, batch_id)[0]["state"] == "synced"
    assert w_client.get_space_entry(space_id, rid2)["payload"]["fields"]["notes"]["current"] == "并发快照后修改"


def test_conflict_other_space_locked_withdrawn_account_switch_and_cache_bounds(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    member_api: Api = fp_env["member_api"]
    tmp = fp_env["tmp_path"]

    assert admin_api.hub_connect_token(fp_env["base_url"], fp_env["admin_token"])["ok"]
    inv = admin_api.hub_create_invite("member", 5, 30)["data"]["invite"]["code"]
    assert member_api.hub_join(fp_env["base_url"], inv, "张队员", "李汇总")["ok"]

    admin_batch = admin_api.create_batch("边界测试-管理")["data"]["id"]
    space_id = admin_api.hub_link_batch(batch_id=admin_batch, space_id="", auto_sync=False)["data"]["shared"]["space_id"]
    member_batch = member_api.hub_link_batch(batch_id="", space_id=space_id, auto_sync=True)["data"]["batch_id"]
    _wait_settled(member_api, member_batch)

    e_locked = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050001"))
    e_withdrawn = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050002"))
    e_ok = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050003"))
    member_api.add_entries_to_batch(member_batch, [e_locked, e_withdrawn, e_ok])
    assert _trigger_auto_tick_and_wait(member_api, member_batch)[0]["state"] == "synced"

    # Admin pulls and locks e_locked; member withdraws e_withdrawn and edits e_locked locally.
    assert admin_api.hub_sync_batch(admin_batch)["ok"]
    _wait_settled(admin_api, admin_batch)
    admin_by_inv = {e["invoice_no"]: e["id"] for e in admin_api.entries.list()}
    assert admin_api.hub_review_entry(admin_by_inv["26112900000000050001"], "locked", "锁定", push_local=False)["ok"]
    assert member_api.hub_withdraw_entry(e_withdrawn)["ok"]
    member_api.entries.update_field(e_locked, "notes", "锁后编辑", fp_env["member_pid"])

    info_c, _ = _trigger_auto_tick_and_wait(member_api, member_batch)
    assert info_c["state"] == "conflict"
    rep = member_api.hub_batch_sync_report(member_batch)["data"]["report"]
    status_pairs = {(it["entry_id"], it["status"]) for it in rep["items"]}
    assert (e_locked, "locked") in status_pairs
    assert (e_withdrawn, "withdrawn") in status_pairs
    assert rep["counts"]["unchanged"] == 1  # e_ok

    # Verify steady-state: e_ok skips bundle build, while suppressed locked & withdrawn still produce exact report.
    bundle_calls, _ = _spy_bundle_and_get(monkeypatch, member_api)
    info_c2, _ = _trigger_auto_tick_and_wait(member_api, member_batch)
    assert info_c2["state"] == "conflict"
    assert e_ok not in bundle_calls
    assert e_locked in bundle_calls
    assert e_withdrawn in bundle_calls
    rep2 = member_api.hub_batch_sync_report(member_batch)["data"]["report"]
    assert rep2["counts"]["unchanged"] == 1
    assert rep2["counts"]["locked"] == 1
    assert rep2["counts"]["withdrawn"] == 1

    # Pull conflict is never fast-skipped and remains reported as pull_conflict.
    e_pconf = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050099"))
    member_api.entries.update_field(e_pconf, "paid_amount", "10.00", fp_env["member_pid"])
    member_api.add_entries_to_batch(member_batch, [e_pconf])
    assert _trigger_auto_tick_and_wait(member_api, member_batch)[0]["state"] == "conflict"
    assert admin_api.hub_sync_batch(admin_batch)["ok"]
    _wait_settled(admin_api, admin_batch)
    admin_pconf = next(e["id"] for e in admin_api.entries.list() if e["invoice_no"] == "26112900000000050099")
    admin_api.entries.update_field(admin_pconf, "paid_amount", "20.00", fp_env["admin_pid"])
    member_api.entries.update_field(e_pconf, "paid_amount", "30.00", fp_env["member_pid"])
    assert admin_api.hub_sync_batch(admin_batch)["ok"]
    _wait_settled(admin_api, admin_batch)
    info_pc, _ = _trigger_auto_tick_and_wait(member_api, member_batch)
    assert info_pc["state"] == "conflict"
    rep_pc = member_api.hub_batch_sync_report(member_batch)["data"]["report"]
    assert any(it["entry_id"] == e_pconf and it["status"] == "pull_conflict" for it in rep_pc["items"])

    # Remote unavailable (foreign owner link) is never fast-skipped and stays reported.
    admin_only_eid = admin_api.entries.create(fp_env["admin_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050088"))
    admin_api.add_entries_to_batch(admin_batch, [admin_only_eid])
    assert admin_api.hub_sync_batch(admin_batch)["ok"]
    _wait_settled(admin_api, admin_batch)
    admin_remote = admin_api._hub_client().get_space_entry(
        space_id, admin_api.entries.get(admin_only_eid)["hub"]["remote_entry_id"]
    )
    e_foreign = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050088"))
    member_api.add_entries_to_batch(member_batch, [e_foreign])
    hub_sync.upsert_hub_link(
        member_api.db.conn,
        e_foreign,
        server_url=fp_env["base_url"],
        space_id=space_id,
        space_name="边界测试-管理",
        remote_entry=admin_remote,
        synced_at="2026-11-29T12:00:00",
    )
    member_api.db.conn.commit()
    _trigger_auto_tick_and_wait(member_api, member_batch)
    rep_ru = member_api.hub_batch_sync_report(member_batch)["data"]["report"]
    assert any(it["entry_id"] == e_foreign and it["status"] == "remote_unavailable" for it in rep_ru["items"])

    # Other-space entry is never fast-skipped and remains reported as other_space.
    space_2 = admin_api.hub_create_space("第二空间")["data"]["space"]["id"]
    b2 = member_api.create_batch("第二本地批次")["data"]["id"]
    assert member_api.hub_link_batch(batch_id=b2, space_id=space_2, auto_sync=True)["ok"]
    e_other = member_api.entries.create(fp_env["member_pid"], parsed=ParsedInvoice(invoice_no="26112900000000050004"))
    member_api.add_entries_to_batch(member_batch, [e_other])
    _trigger_auto_tick_and_wait(member_api, member_batch)
    member_api.move_entries_between_batches(member_batch, b2, [e_other])
    info_b2, _ = _trigger_auto_tick_and_wait(member_api, b2)
    assert info_b2["state"] == "partial"
    assert info_b2["other_space_count"] == 1

    # Bounded cache test: cap to 3 entries and sync 6 entries -> cache size <= 3.
    mgr_m = member_api._hub_sync_manager()
    mgr_m._max_fingerprint_cache_entries = 3
    b_bound = admin_api.create_batch("有界测试")["data"]["id"]
    admin_api.hub_link_batch(batch_id=b_bound, space_id="", auto_sync=True)
    mgr_a = admin_api._hub_sync_manager()
    mgr_a._max_fingerprint_cache_entries = 3
    bound_eids = [
        admin_api.entries.create(fp_env["admin_pid"], parsed=ParsedInvoice(invoice_no=f"2611290000000006000{i}"))
        for i in range(6)
    ]
    admin_api.add_entries_to_batch(b_bound, bound_eids)
    assert _trigger_auto_tick_and_wait(admin_api, b_bound)[0]["state"] == "synced"
    with mgr_a._lock:
        assert len(mgr_a._local_fingerprint_cache) <= 3

    # Lifecycle cleanup checks: stop_batch_sync / set_batch_auto_sync(False) / unlink / disconnect / stop.
    mgr_a._max_fingerprint_cache_entries = 10_000
    assert _trigger_auto_tick_and_wait(admin_api, b_bound)[0]["state"] == "synced"
    with mgr_a._lock:
        assert any(k[3] == b_bound for k in mgr_a._local_fingerprint_cache)
    assert admin_api.hub_set_batch_auto_sync(b_bound, False)["ok"]
    with mgr_a._lock:
        assert not any(k[3] == b_bound for k in mgr_a._local_fingerprint_cache)

    assert admin_api.hub_set_batch_auto_sync(b_bound, True)["ok"]
    assert _trigger_auto_tick_and_wait(admin_api, b_bound)[0]["state"] == "synced"
    assert admin_api.delete_entry(bound_eids[0])["ok"]
    with mgr_a._lock:
        assert not any(k[3] == b_bound for k in mgr_a._local_fingerprint_cache)

    assert admin_api.hub_set_batch_auto_sync(b_bound, True)["ok"]
    assert _trigger_auto_tick_and_wait(admin_api, b_bound)[0]["state"] == "synced"
    assert admin_api.hub_unlink_batch(b_bound)["ok"]
    with mgr_a._lock:
        assert not any(k[3] == b_bound for k in mgr_a._local_fingerprint_cache)

    # Account switch clears fingerprint cache immediately.
    inv2 = admin_api.hub_create_invite("member", 1, 30)["data"]["invite"]["code"]
    b_acc = admin_api.create_batch("切号缓存测试")["data"]["id"]
    admin_api.hub_link_batch(batch_id=b_acc, space_id="", auto_sync=True)
    e_acc = admin_api.entries.create(fp_env["admin_pid"], parsed=ParsedInvoice(invoice_no="26112900000000070001"))
    admin_api.add_entries_to_batch(b_acc, [e_acc])
    assert _trigger_auto_tick_and_wait(admin_api, b_acc)[0]["state"] == "synced"
    with mgr_a._lock:
        assert len(mgr_a._local_fingerprint_cache) > 0
    mgr_a.on_account_changed(admin_api.db.conn, fp_env["base_url"], "other-user-id")
    with mgr_a._lock:
        assert len(mgr_a._local_fingerprint_cache) == 0

    assert member_api.hub_disconnect()["ok"]
    with mgr_m._lock:
        assert len(mgr_m._local_fingerprint_cache) == 0


def test_500_entries_steady_state_sql_and_latency_benchmark(fp_env, monkeypatch):
    admin_api: Api = fp_env["admin_api"]
    tmp = fp_env["tmp_path"]
    batch_id, _space_id = _setup_linked_admin_batch(fp_env, name="500条基准", auto_sync=True)

    # Seed 500 entries with attachments and notes efficiently.
    sample_pdf = _write_file(tmp, "bench_sample.pdf", b"%PDF-1.4 benchmark-invoice-content")
    eids = []
    for i in range(500):
        eid = admin_api.entries.create(
            fp_env["admin_pid"],
            parsed=ParsedInvoice(
                invoice_no=f"2611290000500{i:07d}",
                invoice_date="2026-11-29",
                seller=f"基准供应商_{i % 20}",
                total="123.45",
            ),
        )
        admin_api.attachments.add(eid, sample_pdf, "invoice_pdf")
        admin_api.entries.update_field(eid, "notes", f"备注_{i}", fp_env["admin_pid"])
        eids.append(eid)
    admin_api.add_entries_to_batch(batch_id, eids)

    # Initial sync pushes 500 entries and warms cache.
    info0, _ = _trigger_auto_tick_and_wait(admin_api, batch_id, timeout=30.0)
    assert info0["state"] == "synced"

    # Trace worker SQL counts by wrapping _WorkerDatabase.
    sql_counts: list[int] = []
    orig_worker_db = hub_batch_sync._WorkerDatabase

    class TracedWorkerDatabase(orig_worker_db):
        def __init__(self, db_path):
            super().__init__(db_path)
            self._sql_count = 0
            self.conn.set_trace_callback(self._on_sql)

        def _on_sql(self, _stmt: str) -> None:
            self._sql_count += 1

        def close(self) -> None:
            sql_counts.append(self._sql_count)
            super().close()

    monkeypatch.setattr(hub_batch_sync, "_WorkerDatabase", TracedWorkerDatabase)
    bundle_calls, get_calls = _spy_bundle_and_get(monkeypatch, admin_api)

    # Measure 1: Baseline full check (force_manual=True -> no fast-path skip).
    sql_counts.clear()
    bundle_calls.clear()
    get_calls.clear()
    t0_manual = time.perf_counter()
    assert admin_api.hub_sync_batch(batch_id)["ok"]
    info_m, _ = _wait_settled(admin_api, batch_id, timeout=30.0)
    manual_ms = (time.perf_counter() - t0_manual) * 1000.0
    assert info_m["state"] == "synced"
    manual_sqls = sum(sql_counts)
    manual_bundles = len(bundle_calls)
    assert manual_bundles == 500

    # Measure 2: Steady-state auto-sync with fingerprint cache hit.
    sql_counts.clear()
    bundle_calls.clear()
    get_calls.clear()
    t0_auto = time.perf_counter()
    info_a, _ = _trigger_auto_tick_and_wait(admin_api, batch_id, timeout=30.0)
    auto_ms = (time.perf_counter() - t0_auto) * 1000.0
    assert info_a["state"] == "synced"
    auto_sqls = sum(sql_counts)
    auto_bundles = len(bundle_calls)

    print(
        f"\n[500-entry steady-state benchmark] "
        f"manual(full): sql={manual_sqls}, bundles={manual_bundles}, time={manual_ms:.1f}ms | "
        f"auto(cached): sql={auto_sqls}, bundles={auto_bundles}, gets={len(get_calls)}, time={auto_ms:.1f}ms"
    )
    assert auto_bundles == 0
    assert len(get_calls) == 0
    assert auto_sqls < 100
    assert manual_sqls > 5000
