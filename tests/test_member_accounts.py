"""Fixed personal logins and changing shared batches against a real local hub."""

import json
import sqlite3
import time
import zipfile

import pytest

from tidoc.api import Api
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import HubClient
from tidoc_hub.db import HubDB, HubDbError, SCHEMA, _token_hash
from tests.test_shared_batches import env, _wait_batch_settled
from tests.test_tidoc_hub_server import _http_json


def _wait_for(api, predicate, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = api.hub_sync_tick()
        assert result["ok"], result
        value = predicate(result["data"])
        if value:
            return value
        time.sleep(0.03)
    raise AssertionError("Personal batches did not settle")


def _entry(api, number):
    return next((e for e in api.entries.list(keyword=number) if e["invoice_no"] == number), None)


def _init_one(admin, profile_id):
    preview = admin.hub_initialize_members()
    assert preview["ok"], preview
    choices = {p["id"]: (p["user_id"] if p["id"] == profile_id else "skip") for p in preview["data"]["profiles"]}
    result = admin.hub_initialize_members(True, choices)
    assert result["ok"], result
    return result["data"], next(p for p in result["data"]["profiles"] if p["id"] == profile_id)


def _publish(admin, batch_id, profile_id, number):
    eid = admin.entries.create(profile_id, parsed=ParsedInvoice(invoice_no=number, total="22.00"))
    admin.add_entries_to_batch(batch_id, [eid])
    assert admin.hub_sync_batch(batch_id)["ok"]
    _wait_batch_settled(admin, batch_id)
    return eid


def test_personal_code_survives_new_batches_renames_and_two_computers(env):
    admin, a, b = env["admin_api"], env["member_a_api"], env["member_b_api"]
    assert admin.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
    profile = admin.profiles.create("示例报账人", "示例审核人")["id"]
    batch = admin.create_batch("11 月报账")["data"]["id"]
    sid = admin.hub_link_batch(batch, "", False)["data"]["shared"]["space_id"]
    eid = _publish(admin, batch, profile, "26999000000000000001")
    attachment = env["tmp_path"] / "测试发票.pdf"
    attachment.write_bytes(b"%PDF-1.4 fictional attachment")
    admin.attachments.add(eid, attachment, "invoice_pdf")
    assert admin.hub_sync_batch(batch)["ok"]
    _wait_batch_settled(admin, batch)
    assert admin.hub_review_entry(eid, "needs_fix", "请补付款截图", False)["ok"]

    initialized, person = _init_one(admin, profile)
    assert initialized["assigned_count"] == 1
    code, uid = person["login_code"], person["user_id"]
    assert code.startswith("TD-")
    remote_id = admin.entries.get(eid)["hub"]["remote_entry_id"]
    remote = admin._hub_client().get_space_entry(sid, remote_id)
    assert remote["owner_user_id"] == uid
    assert remote["uploaded_by_user_id"] == env["hub"].server.db.authenticate(env["admin_token"])["id"]
    assert remote["review_state"] == "needs_fix"
    assert remote["review_note"] == "请补付款截图"

    for device in (a, b):
        device._hub_sync_manager()._interval_seconds = 5.0
        login = device.hub_login(env["base_url"], "示例报账人", code)
        assert login["ok"], login
        assert login["data"]["hub"]["user_id"] == uid
        entry = _wait_for(device, lambda _: _entry(device, "26999000000000000001"))
        entry = device.entries.get(entry["id"])
        assert entry["hub"]["review_state"] == "needs_fix"
        assert entry["hub"]["review_note"] == "请补付款截图"
        assert device.attachments.list(entry["id"])[0]["sha256"]
    assert a._hub_token() != b._hub_token()

    local_batch = _wait_for(a, lambda tick: next((bid for bid, info in tick["batches"].items()
                                                 if info["space_id"] == sid and info["needs_fix_count"] == 1), None))
    assert a.entries.list(hub_review_state="needs_fix")[0]["invoice_no"] == "26999000000000000001"
    # Repeat initialization/export keeps the code, account, receipt history and revision stable.
    again, same = _init_one(admin, profile)
    assert same["user_id"] == uid and same["login_code"] == ""
    assert again["assigned_count"] == 0
    exported = admin.hub_export_member_accounts()
    assert exported["ok"], exported
    assert exported["data"]["missing_codes"] == 0
    with zipfile.ZipFile(exported["data"]["path"]) as z:
        assert code in z.read("xl/worksheets/sheet1.xml").decode()

    # Renaming a shared batch updates an automatically received local batch.
    assert admin.hub_update_space(sid, {"name": "11 月材料汇总"})["ok"]
    assert a.hub_sync_batch(local_batch)["ok"]
    _wait_batch_settled(a, local_batch)
    assert a.batches.get(local_batch)["name"] == "11 月材料汇总"
    # A local custom name is respected on later shared renames.
    a.batches.update(local_batch, name="我的 11 月材料")
    assert admin.hub_update_space(sid, {"name": "11 月审核"})["ok"]
    assert a.hub_sync_batch(local_batch)["ok"]
    _wait_batch_settled(a, local_batch)
    assert a.batches.get(local_batch)["name"] == "我的 11 月材料"

    # A later batch uses the saved profile mapping; the same logged-in account discovers it.
    batch2 = admin.create_batch("12 月报账")["data"]["id"]
    sid2 = admin.hub_link_batch(batch2, "", False)["data"]["shared"]["space_id"]
    later = _publish(admin, batch2, profile, "26999000000000000002")
    remote2 = admin._hub_client().get_space_entry(sid2, admin.entries.get(later)["hub"]["remote_entry_id"])
    assert remote2["owner_user_id"] == uid
    assert a.hub_set_auto_receive_batches(False)["ok"]
    a._hub_sync_manager()._discovery_due_at = 0
    a.hub_sync_tick()
    assert not any(info["space_id"] == sid2 for info in a.hub_batch_links()["data"]["batches"].values())
    assert a.hub_set_auto_receive_batches(True)["ok"]
    _wait_for(a, lambda _: _entry(a, "26999000000000000002"))
    second_batch = next(bid for bid, info in a.hub_batch_links()["data"]["batches"].items() if info["space_id"] == sid2)
    _wait_batch_settled(a, second_batch)
    assert a.hub_unlink_batch(second_batch)["ok"]
    a._hub_sync_manager()._run_member_discovery()
    assert not any(info["space_id"] == sid2 for info in a.hub_batch_links()["data"]["batches"].values())
    # The code and other device remain valid after multiple batch changes.
    login_client = HubClient(env["base_url"])
    try:
        login = login_client.login_member("示例报账人", code)
    finally:
        login_client.close()
    assert login["user"]["id"] == uid
    assert b.hub_refresh_me()["ok"]

    member_entry = _entry(a, "26999000000000000001")
    a.entries.update_field(member_entry["id"], "notes", "已补充说明", env["member_a_pid"])
    assert a.hub_sync_batch(local_batch)["ok"]
    info, _ = _wait_batch_settled(a, local_batch)
    assert a.entries.get(member_entry["id"])["hub"]["review_state"] == "updated"
    assert info["needs_fix_count"] == 0
    # Archival preserves history and pauses synchronization rather than deleting materials.
    assert admin.hub_update_space(sid, {"status": "archived"})["ok"]
    assert a.hub_sync_batch(local_batch)["ok"]
    info, _ = _wait_batch_settled(a, local_batch)
    assert info["state"] == "paused"
    assert a.entries.get(member_entry["id"])
    assert admin.hub_update_space(sid, {"status": "active"})["ok"]
    a._hub_sync_manager()._discovery_due_at = 0
    _wait_for(a, lambda tick: tick["batches"][local_batch]["auto_sync"])
    _wait_batch_settled(a, local_batch)

    reset = admin.hub_reset_member_code(uid)
    assert reset["ok"]
    assert not a.hub_refresh_me()["ok"] and not b.hub_refresh_me()["ok"]
    assert not a.hub_login(env["base_url"], "示例报账人", code)["ok"]
    assert a.hub_login(env["base_url"], "示例报账人", reset["data"]["login_code"], False)["ok"]
    # A reset drains the HTTP body so subsequent calls can reuse the admin connection.
    exported = admin.hub_export_member_accounts()
    assert exported["ok"], exported
    with zipfile.ZipFile(exported["data"]["path"]) as z:
        assert reset["data"]["login_code"] in z.read("xl/worksheets/sheet1.xml").decode()
    # Codes reset elsewhere must not be exported from a stale local cache.
    db = env["hub"].server.db
    db.reset_member_code(db.authenticate(env["admin_token"]), uid)
    stale_export = admin.hub_export_member_accounts()
    assert stale_export["ok"] and stale_export["data"]["missing_codes"] == 1
    with zipfile.ZipFile(stale_export["data"]["path"]) as z:
        assert reset["data"]["login_code"] not in z.read("xl/worksheets/sheet1.xml").decode()


def test_auto_receive_preserves_existing_archived_local_entries(env):
    admin, member = env["admin_api"], env["member_a_api"]
    assert admin.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
    profile = admin.profiles.create("归档示例成员", "审核人")["id"]
    batch = admin.create_batch("新的共享批次")["data"]["id"]
    sid = admin.hub_link_batch(batch, "", False)["data"]["shared"]["space_id"]
    number = "26999000000000000888"
    _publish(admin, batch, profile, number)
    _, person = _init_one(admin, profile)
    local = member.entries.create(env["member_a_pid"], parsed=ParsedInvoice(invoice_no=number, total="22.00"))
    archived = member.create_batch("已归档的本机记录", "", [local])["data"]["id"]
    assert member.archive_batch(archived, True)["ok"]
    member._hub_sync_manager()._interval_seconds = 5.0
    assert member.hub_login(env["base_url"], person["name"], person["login_code"])["ok"]
    received = _wait_for(member, lambda tick: next((bid for bid, info in tick["batches"].items()
                                                   if info["space_id"] == sid and info["state"] == "conflict"), None))
    assert member.batches.get(archived)["entry_ids"] == [local]
    assert member.batches.get(received)["entry_ids"] == []
    report = member.hub_batch_sync_report(received)["data"]["report"]
    assert "已归档批次" in report["items"][0]["message"]


def test_member_account_ambiguity_permissions_atomicity_and_migration(tmp_path):
    path = tmp_path / "hub.sqlite"
    db = HubDB(path)
    admin, token = db.create_user("示例管理员", role="admin")
    first, _ = db.create_user("同名队员", reviewer="审核人")
    second, _ = db.create_user("同名队员", reviewer="审核人")
    profiles = [{"id": "profile", "name": "同名队员", "reviewer": "审核人", "entry_ids": []}]
    preview = db.initialize_members(admin, profiles)
    assert preview["profiles"][0]["user_id"] == ""
    assert len(preview["profiles"][0]["candidates"]) == 2
    with pytest.raises(HubDbError, match="同名"):
        db.initialize_members(admin, profiles, apply=True)
    with pytest.raises(HubDbError) as forbidden:
        db.initialize_members(first, profiles, apply=True)
    assert forbidden.value.status == 403
    with pytest.raises(HubDbError):
        db.reset_member_code(first, second["id"])
    result = db.initialize_members(admin, [{**profiles[0], "user_id": first["id"]}], apply=True)
    code = result["profiles"][0]["login_code"]
    assert db.login_member("同名队员", code.lower().replace("-", " "))[0]["id"] == first["id"]
    with pytest.raises(HubDbError):
        db.login_member("其他姓名", code)
    with pytest.raises(HubDbError):
        db.login_member("同名队员", "wrong")
    assert "login_code_hash" not in json.dumps(db.list_users())
    assert code not in path.read_bytes().decode("latin1")
    retry_profiles = [{"id": "retry", "name": "重试成员", "user_id": "new"}]
    first_try = db.initialize_members(admin, retry_profiles, apply=True, operation_id="same-request")
    again = db.initialize_members(admin, retry_profiles, apply=True, operation_id="same-request")
    assert again["replayed"] is True
    assert again["profiles"][0]["user_id"] == first_try["profiles"][0]["user_id"]
    assert "login_code" not in again["profiles"][0]
    assert len([u for u in db.list_users() if u["name"] == "重试成员"]) == 1
    assert db.login_member("重试成员", first_try["profiles"][0]["login_code"])
    assert first_try["profiles"][0]["login_code"] not in db.conn.execute(
        "SELECT result_json FROM member_account_operations WHERE operation_id='same-request'"
    ).fetchone()[0]
    with pytest.raises(HubDbError, match="选项已变化"):
        db.initialize_members(admin, [{**retry_profiles[0], "name": "改名"}], apply=True, operation_id="same-request")
    # A later invalid row rolls the entire initialization back.
    before = len(db.list_users())
    with pytest.raises(HubDbError):
        db.initialize_members(admin, [
            {"id": "new1", "name": "新队员", "user_id": "new"},
            {"id": "new2", "name": "另一个队员", "entry_ids": ["missing"]},
        ], apply=True)
    assert len(db.list_users()) == before
    db.close()
    # Existing bearer access and fixed personal codes both survive a server restart.
    db = HubDB(path)
    assert db.authenticate(token)["id"] == admin["id"]
    assert db.login_member("同名队员", code)[0]["id"] == first["id"]
    db.update_user(admin, first["id"], disabled=True)
    with pytest.raises(HubDbError):
        db.login_member("同名队员", code)
    db.close()


def test_old_hub_database_keeps_legacy_access_after_account_migration(tmp_path):
    path = tmp_path / "legacy.sqlite"
    old = sqlite3.connect(path)
    old.executescript(SCHEMA)
    old.execute("INSERT INTO users(id,name,role,token_hash,created_at) VALUES('old','老成员','member',?,'2026-01-01')",
                (_token_hash("legacy-token"),))
    old.commit()
    old.close()
    db = HubDB(path)
    try:
        user = db.authenticate("legacy-token")
        assert user["id"] == "old" and not user["has_login_code"]
        assert "uploaded_by_user_id" in {r["name"] for r in db.conn.execute("PRAGMA table_info(space_entries)")}
    finally:
        db.close()


def test_login_and_account_admin_endpoints_enforce_roles(env):
    hub, base = env["hub"].server.db, env["base_url"]
    _, member_token = hub.create_user("普通成员")
    status, denied = _http_json(base + "/api/v1/admin/member-profiles", "POST", {"profiles": []}, member_token)
    assert status == 403
    status, preview = _http_json(base + "/api/v1/admin/member-profiles", "POST",
                                 {"profiles": [{"id": "p", "name": "新成员"}], "apply": False}, env["admin_token"])
    assert status == 200 and preview["profiles"][0]["user_id"] == "new"
    status, result = _http_json(base + "/api/v1/admin/member-profiles", "POST",
                               {"profiles": [{"id": "p", "name": "新成员"}], "apply": True}, env["admin_token"])
    assert status == 200
    person = result["profiles"][0]
    status, login = _http_json(base + "/api/v1/login", "POST", {"name": "新成员", "login_code": person["login_code"]})
    assert status == 200 and login["user"]["id"] == person["user_id"]
    assert "login_code" not in login and "login_code_hash" not in login["user"]
    fresh = Api(data_root=env["tmp_path"] / "fresh-device")
    try:
        assert fresh.profiles.list() == []
        connected = fresh.hub_login(base, "新成员", person["login_code"], False)
        assert connected["ok"], connected
        assert fresh.profiles.get_default()["name"] == "新成员"
        assert fresh.hub_refresh_me()["ok"]
    finally:
        fresh.db.close()
    route = base + f"/api/v1/admin/users/{person['user_id']}/login-code"
    assert _http_json(route, "POST", {}, login["token"])[0] == 403
    status, reset = _http_json(route, "POST", {}, env["admin_token"])
    assert status == 200 and reset["login_code"] != person["login_code"]
    assert _http_json(base + "/api/v1/me", token=login["token"])[0] == 401
