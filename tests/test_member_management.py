"""Comprehensive tests for member code visibility, deletion, and roster sync safety."""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from tidoc.api import Api
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import HubClient, HubError
from tidoc_hub.db import HubDB, HubDbError
from tidoc_hub.server import HubConfig, create_server
from tests.test_shared_batches import _wait_batch_settled
from tests.test_tidoc_hub_server import _http_json


class _LocalHub:
    def __init__(self, tmp_path: Path, name: str = "hub"):
        cfg = HubConfig(
            host="127.0.0.1",
            port=0,
            prefix="/tidoc-hub",
            data_dir=str(tmp_path / name),
            storage="local",
        )
        self.server = create_server(cfg)
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}/tidoc-hub"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.admin, self.admin_token = self.server.db.create_user("主管理员", role="admin", reviewer="队长")

    def close(self):
        self.server.shutdown()
        self.server.close_resources()
        self.thread.join(timeout=5)


def test_roster_sync_remote_first_refuses_old_server_and_disabled_accounts(tmp_path):
    hub = _LocalHub(tmp_path)
    active_u, _ = hub.server.db.create_user("正常队员", role="member", reviewer="队长")
    disabled_u, _ = hub.server.db.create_user("已停用队员", role="member", reviewer="队长")
    hub.server.db.update_user(hub.admin, disabled_u["id"], disabled=True)

    api = Api(data_root=tmp_path / "admin-api")
    try:
        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        p_disabled = api.profiles.create("已停用队员", "队长")["id"]

        preview = api.hub_preview_roster_sync()
        assert preview["ok"], preview
        pid = preview["data"]["preview_id"]

        # Disabled member cannot be bound or created in roster sync.
        bad_bind = api.hub_apply_roster_sync(
            {active_u["id"]: "skip", disabled_u["id"]: f"bind:{p_disabled}"},
            pid,
        )
        assert not bad_bind["ok"] and "已停用" in bad_bind["error"]
        bad_create = api.hub_apply_roster_sync(
            {active_u["id"]: "skip", disabled_u["id"]: "create"},
            pid,
        )
        assert not bad_create["ok"] and "已停用" in bad_create["error"]
        assert api.hub_member_links()["data"]["links"] == {}

        # Remote failure (e.g., HubError) must abort before any local profile/link write.
        client = api._hub_client()
        orig_save = client.save_member_bindings
        client.save_member_bindings = lambda *_args, **_kwargs: (_ for _ in ()).throw(HubError("远端保存失败", status=500))
        profiles_before = api.profiles.list()
        err_res = api.hub_apply_roster_sync({active_u["id"]: "create", disabled_u["id"]: "skip"}, pid)
        assert not err_res["ok"] and "远端保存失败" in err_res["error"]
        assert api.profiles.list() == profiles_before
        assert api.hub_member_links()["data"]["links"] == {}

        # Old server returning None on save_member_bindings must not silently succeed locally.
        client.save_member_bindings = lambda *_args, **_kwargs: None
        old_res = api.hub_apply_roster_sync({active_u["id"]: "create", disabled_u["id"]: "skip"}, pid)
        assert not old_res["ok"] and "升级服务端" in old_res["error"]
        assert api.profiles.list() == profiles_before
        assert api.hub_member_links()["data"]["links"] == {}

        client.save_member_bindings = orig_save
        ok_res = api.hub_apply_roster_sync({active_u["id"]: "create", disabled_u["id"]: "skip"}, pid)
        assert ok_res["ok"] and ok_res["data"]["created"] == 1
    finally:
        api.db.close()
        hub.close()


def test_unbind_tombstone_and_conflict_priority_prevent_stale_reauthorization(tmp_path):
    hub = _LocalHub(tmp_path)
    _, admin2_tok = hub.server.db.create_user("副管理员", role="admin")
    u1, _ = hub.server.db.create_user("张三", role="member", reviewer="队长")
    u2, _ = hub.server.db.create_user("李四", role="member", reviewer="队长")

    admin1 = Api(data_root=tmp_path / "admin1")
    admin2 = Api(data_root=tmp_path / "admin2")
    try:
        assert admin1.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        assert admin2.hub_connect_token(hub.base_url, admin2_tok)["ok"]

        sp = admin1.hub_create_space("十一月")
        space_id = sp["data"]["space"]["id"]

        # Admin2 creates local profile p2 bound to u1; then Admin1 unbinds p2 on server.
        pv2 = admin2.hub_preview_roster_sync()["data"]
        assert admin2.hub_apply_roster_sync({u1["id"]: "create", u2["id"]: "skip"}, pv2["preview_id"])["ok"]
        p2 = next(iter(admin2.hub_member_links()["data"]["links"].keys()))

        # Admin1 unbinds p2 on the server; server records tombstone in team_profile_unbound.
        hub.server.db.save_member_bindings(hub.admin, [{"profile_id": p2, "user_id": ""}])

        # Stale Admin2 pushes an entry with stale hub_user_id=u1: server MUST reject!
        b2 = admin2.batches.create("十一月-副")["id"]
        assert admin2.hub_link_batch(b2, space_id)["ok"]
        e_stale = admin2.entries.create(p2, parsed=ParsedInvoice(invoice_no="26999000000000009901", total="30.00"))
        admin2.batches.set_entries_batch([e_stale], b2)
        push_res = admin2.hub_push_entries(space_id, [e_stale], "十一月")
        assert push_res["ok"]
        assert push_res["data"]["failed"] and "解除关联" in push_res["data"]["failed"][0]["error"]

        # Stale Admin2 previewing initialize_members must see conflict instead of trusting stale hub_user_id.
        init2 = admin2.hub_initialize_members(False)["data"]
        row_p2 = next(r for r in init2["profiles"] if r["id"] == p2)
        assert row_p2["binding_conflict"] is True and row_p2["user_id"] == ""

        # Stale Admin2 previewing roster_sync must prioritize conflict over bound_profile!
        roster2 = admin2.hub_preview_roster_sync()["data"]
        row_u1 = next(r for r in roster2["rows"] if r["user"]["id"] == u1["id"])
        assert row_u1["action"] == "conflict" and row_u1["choice"] == ""
        assert "解除关联" in row_u1["conflict_reason"]

        # Also test multi-admin legacy conflict on an already-bound local profile.
        admin2.db.conn.execute("DELETE FROM hub_member_links")
        admin2.db.conn.commit()
        hub.server.db.conn.execute("DELETE FROM team_profile_unbound WHERE profile_id = ?", (p2,))
        hub.server.db.conn.execute("INSERT INTO member_profiles VALUES(?,?,?)", (hub.admin["id"], p2, u1["id"]))
        hub.server.db.conn.execute("INSERT INTO member_profiles VALUES(?,?,?)", (admin2_tok and hub.server.db.authenticate(admin2_tok)["id"], p2, u2["id"]))
        hub.server.db.conn.commit()
        from tidoc.services.hub_sync import upsert_member_link
        upsert_member_link(
            admin2.db.conn,
            profile_id=p2,
            server_url=hub.base_url,
            user_id=u1["id"],
            user_name=u1["name"],
            reviewer=u1["reviewer"],
        )
        admin2.db.conn.commit()
        roster_legacy = admin2.hub_preview_roster_sync()["data"]
        row_legacy = next(r for r in roster_legacy["rows"] if r["user"]["id"] == u1["id"])
        assert row_legacy["action"] == "conflict" and row_legacy["choice"] == ""

        # Resolving conflict explicitly via keep/update writes team_profile_links on server.
        resolved = admin2.hub_apply_roster_sync({u1["id"]: "keep", u2["id"]: "skip"}, roster_legacy["preview_id"])
        assert resolved["ok"]
        bindings = hub.server.db.list_member_bindings(hub.admin)
        assert any(b["profile_id"] == p2 and b["user_id"] == u1["id"] for b in bindings["bindings"])
    finally:
        admin1.db.close()
        admin2.db.close()
        hub.close()


def test_list_users_cross_device_codes_permissions_and_server_isolation(tmp_path):
    hub_a = _LocalHub(tmp_path, "hub-a")
    hub_b = _LocalHub(tmp_path, "hub-b")
    admin2_a, admin2_a_tok = hub_a.server.db.create_user("副管理员", role="admin", reviewer="队长")
    member_a, _ = hub_a.server.db.create_user("队员甲", role="member", reviewer="队长")
    no_code_a, _ = hub_a.server.db.create_user("无码队员", role="member", reviewer="队长")
    member_b, _ = hub_b.server.db.create_user("B服队员", role="member")

    api = Api(data_root=tmp_path / "client")
    mem_api = Api(data_root=tmp_path / "member-client")
    try:
        assert api.hub_connect_token(hub_a.base_url, hub_a.admin_token)["ok"]

        # Admin generates codes for member_a AND for self (hub_a.admin).
        res_m = api.hub_reset_member_code(member_a["id"])
        res_self = api.hub_reset_member_code(hub_a.admin["id"])
        assert res_m["ok"] and res_self["ok"]
        code_m = res_m["data"]["login_code"]
        code_self = res_self["data"]["login_code"]

        # Only the authenticated admin list exposes codes; member requests are denied.
        st_raw, raw_users = _http_json(hub_a.base_url + "/api/v1/admin/users?include_login_codes=1", token=api._hub_token())
        assert st_raw == 200 and code_m in json.dumps(raw_users) and code_self in json.dumps(raw_users)
        assert "login_code_hash" not in json.dumps(raw_users)
        metadata = _http_json(hub_a.base_url + "/api/v1/admin/users", token=api._hub_token())[1]
        assert code_m not in json.dumps(metadata) and code_self not in json.dumps(metadata)
        me = _http_json(hub_a.base_url + "/api/v1/me", token=api._hub_token())[1]
        assert code_m not in json.dumps(me) and code_self not in json.dumps(me)

        # Real member login & permission denial.
        assert mem_api.hub_login(hub_a.base_url, "队员甲", code_m, False)["ok"]
        assert _http_json(hub_a.base_url + "/api/v1/admin/users", token=mem_api._hub_token())[0] == 403
        assert _http_json(hub_a.base_url + "/api/v1/admin/users?include_login_codes=1", token=mem_api._hub_token())[0] == 403
        denied_list = mem_api.hub_list_users()
        assert not denied_list["ok"]

        # Admin sees available codes for member_a AND self, and not_generated for no_code_a.
        listed = api.hub_list_users()["data"]
        assert listed["supports_user_delete"] is True
        by_id = {u["id"]: u for u in listed["users"]}
        assert by_id[member_a["id"]]["local_login_code"] == code_m
        assert by_id[member_a["id"]]["local_login_code_status"] == "available"
        assert by_id[hub_a.admin["id"]]["local_login_code"] == code_self
        assert by_id[hub_a.admin["id"]]["local_login_code_status"] == "available"
        assert by_id[no_code_a["id"]]["local_login_code"] == ""
        assert by_id[no_code_a["id"]]["local_login_code_status"] == "not_generated"

        # A reset elsewhere replaces the cached code with the current server code.
        new_code = hub_a.server.db.reset_member_code(admin2_a, member_a["id"])["login_code"]
        stale_list = api.hub_list_users()["data"]
        stale_u = next(u for u in stale_list["users"] if u["id"] == member_a["id"])
        assert stale_u["local_login_code"] == new_code and stale_u["local_login_code_status"] == "available"

        # A different administrator can retrieve current codes without resetting.
        assert api.hub_connect_token(hub_a.base_url, admin2_a_tok)["ok"]
        admin2_list = api.hub_list_users()["data"]
        by_id_2 = {u["id"]: u for u in admin2_list["users"]}
        assert by_id_2[hub_a.admin["id"]]["local_login_code"] == code_self
        assert by_id_2[member_a["id"]]["local_login_code"] == new_code

        # Switching to another server isolates cached codes too!
        assert api.hub_connect_token(hub_b.base_url, hub_b.admin_token)["ok"]
        list_b = api.hub_list_users()["data"]
        assert all(u["local_login_code"] == "" for u in list_b["users"])
        assert code_self not in json.dumps(list_b) and code_m not in json.dumps(list_b)

        # Self rename & reviewer update syncs hub_settings() immediately.
        assert api.hub_update_user(hub_b.admin["id"], {"name": "主管理员改", "reviewer": "新复核人"})["ok"]
        pub = api.hub_settings()["data"]
        assert pub["name"] == "主管理员改" and pub["reviewer"] == "新复核人"
    finally:
        api.db.close()
        mem_api.db.close()
        hub_a.close()
        hub_b.close()


def test_legacy_codes_backfill_across_computers_without_reset_and_reject_stale(tmp_path):
    hub = _LocalHub(tmp_path)
    second_admin, second_token = hub.server.db.create_user("另一管理员", role="admin")
    member, _ = hub.server.db.create_user("旧版成员")
    original = Api(data_root=tmp_path / "original-admin")
    fresh = Api(data_root=tmp_path / "fresh-admin")
    try:
        assert original.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        code = original.hub_reset_member_code(member["id"])["data"]["login_code"]
        # Model an upgrade: hashes and versions survive, raw codes only exist on old PC.
        hub.server.db.conn.execute("UPDATE users SET login_code = '' WHERE id = ?", (member["id"],))
        hub.server.db.conn.commit()
        session = hub.server.db.login_member(member["name"], code)[1]
        assert fresh.hub_connect_token(hub.base_url, second_token)["ok"]
        before = fresh.hub_list_users()["data"]["users"]
        assert next(u for u in before if u["id"] == member["id"])["local_login_code"] == ""
        listed = original.hub_list_users()["data"]["users"]
        assert next(u for u in listed if u["id"] == member["id"])["local_login_code"] == code
        after = fresh.hub_list_users()["data"]["users"]
        person = next(u for u in after if u["id"] == member["id"])
        assert person["local_login_code"] == code
        assert hub.server.db.authenticate(session)["id"] == member["id"]
        old_version = person["login_code_version"]
        # Migration cannot restore a code invalidated by a concurrent reset.
        replacement = hub.server.db.reset_member_code(second_admin, member["id"])["login_code"]
        hub.server.db.conn.execute("UPDATE users SET login_code = '' WHERE id = ?", (member["id"],))
        hub.server.db.conn.commit()
        stale = [{"user_id": member["id"], "login_code": code, "login_code_version": old_version}]
        assert hub.server.db.store_member_codes(hub.admin, stale)["stored"] == 0
        new_version = next(u for u in hub.server.db.list_users() if u["id"] == member["id"])["login_code_version"]
        forged = [{**stale[0], "login_code_version": new_version}]
        assert hub.server.db.store_member_codes(hub.admin, forged)["stored"] == 0
        assert _http_json(hub.base_url + "/api/v1/admin/login-codes", "POST", {"codes": stale})[0] == 401
        # Old member token has been revoked by reset; use a current member session.
        member_session = hub.server.db.login_member(member["name"], replacement)[1]
        assert _http_json(hub.base_url + "/api/v1/admin/login-codes", "POST", {"codes": stale}, token=member_session)[0] == 403
        with pytest.raises(HubDbError) as denied:
            hub.server.db.list_users(member)
        assert denied.value.status == 403
        exported = fresh.hub_export_member_accounts()
        assert exported["ok"] and exported["data"]["missing_codes"] == 1
        # Promotion preserves existing login digest; demotion clears both the login digest and recoverable code.
        before_promo = hub.server.db.conn.execute(
            "SELECT login_code, login_code_hash FROM users WHERE id = ?",
            (member["id"],),
        ).fetchone()
        hub.server.db.update_user(hub.admin, member["id"], role="admin")
        after_promo = hub.server.db.conn.execute(
            "SELECT login_code, login_code_hash FROM users WHERE id = ?",
            (member["id"],),
        ).fetchone()
        assert after_promo["login_code_hash"] == before_promo["login_code_hash"] and after_promo["login_code_hash"]
        hub.server.db.update_user(hub.admin, member["id"], role="member")
        stored = hub.server.db.conn.execute("SELECT login_code, login_code_hash FROM users WHERE id = ?", (member["id"],)).fetchone()
        assert stored["login_code"] == stored["login_code_hash"] == ""
    finally:
        original.db.close()
        fresh.db.close()
        hub.close()


@pytest.mark.parametrize("method", ["hub_refresh_me", "hub_list_spaces"])
def test_account_switch_discards_old_identity_and_space_responses(tmp_path, monkeypatch, method):
    hub = _LocalHub(tmp_path)
    next_admin, next_token = hub.server.db.create_user("新管理员", role="admin")
    api = Api(data_root=tmp_path / "switch-response")
    try:
        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        client = api._hub_client()
        client_method = "me" if method == "hub_refresh_me" else "list_spaces"
        original = getattr(client, client_method)

        def switch_before_response(*args, **kwargs):
            response = original(*args, **kwargs)
            assert api.hub_connect_token(hub.base_url, next_token)["ok"]
            return response

        monkeypatch.setattr(client, client_method, switch_before_response)
        result = getattr(api, method)()
        assert not result["ok"] and "切换" in result["error"]
        state = api.hub_settings()["data"]
        assert state["user_id"] == next_admin["id"] and state["name"] == next_admin["name"]
    finally:
        api.db.close()
        hub.close()


def test_account_switch_mid_flight_blocks_list_reset_and_delete(tmp_path, monkeypatch):
    hub = _LocalHub(tmp_path)
    admin2, admin2_tok = hub.server.db.create_user("副管理员", role="admin")
    victim, _ = hub.server.db.create_user("待删空号", role="member")
    api = Api(data_root=tmp_path / "switch-api")
    try:
        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        client = api._hub_client()
        orig_list = client.list_users

        def switch_during_list(**kwargs):
            res = orig_list(**kwargs)
            api.hub_connect_token(hub.base_url, admin2_tok)
            return res

        monkeypatch.setattr(client, "list_users", switch_during_list)
        r_list = api.hub_list_users()
        assert not r_list["ok"] and "切换" in r_list["error"]

        # Switch back to admin1 and test mid-flight switch during reset & delete.
        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        client2 = api._hub_client()
        orig_reset = client2.reset_member_code

        def switch_during_reset(uid):
            res = orig_reset(uid)
            api.hub_connect_token(hub.base_url, admin2_tok)
            return res

        monkeypatch.setattr(client2, "reset_member_code", switch_during_reset)
        r_reset = api.hub_reset_member_code(victim["id"])
        assert not r_reset["ok"] and "切换" in r_reset["error"]
        # Admin2's local cache must NOT receive admin1's reset code.
        assert api._hub_read_member_codes() == {}

        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        client3 = api._hub_client()
        orig_del = client3.delete_user

        def switch_during_delete(uid):
            res = orig_del(uid)
            api.hub_connect_token(hub.base_url, admin2_tok)
            return res

        monkeypatch.setattr(client3, "delete_user", switch_during_delete)
        r_del = api.hub_delete_user(victim["id"])
        assert not r_del["ok"] and "切换" in r_del["error"]
    finally:
        api.db.close()
        hub.close()


def test_delete_user_permissions_history_protection_and_empty_cleanup(tmp_path):
    hub = _LocalHub(tmp_path)
    db = hub.server.db
    admin2, admin2_tok = db.create_user("副管理员", role="admin")
    empty_u, empty_tok = db.create_user("误建空号", role="member", reviewer="队长")
    entry_u, entry_tok = db.create_user("有票队员", role="member", reviewer="队长")
    reviewer_admin, _ = db.create_user("审单管理员", role="admin")
    space_creator, _ = db.create_user("建批管理员", role="admin")
    invite_creator, _ = db.create_user("建码管理员", role="admin")

    admin_api = Api(data_root=tmp_path / "adm")
    mem_api = Api(data_root=tmp_path / "mem")
    try:
        assert admin_api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        assert mem_api.hub_connect_token(hub.base_url, entry_tok)["ok"]

        # 1. Permission denials: member 403, self-delete 400, last-admin 400.
        assert _http_json(hub.base_url + f"/api/v1/admin/users/{empty_u['id']}", "DELETE", token=entry_tok)[0] == 403
        assert not mem_api.hub_delete_user(empty_u["id"])["ok"]
        assert not admin_api.hub_delete_user(hub.admin["id"])["ok"]

        # 2. Empty user with code, session, profile link, and operation receipt CAN be deleted cleanly.
        reset_res = admin_api.hub_reset_member_code(empty_u["id"])
        assert reset_res["ok"]
        empty_code = reset_res["data"]["login_code"]
        _, empty_sess_tok = db.login_member("误建空号", empty_code)
        p_empty = admin_api.profiles.create("误建空号", "队长")["id"]
        assert admin_api.hub_initialize_members(False)["ok"]
        assert admin_api.hub_initialize_members(True, {p_empty: empty_u["id"]})["ok"]
        assert p_empty in admin_api.hub_member_links()["data"]["links"]

        del_ok = admin_api.hub_delete_user(empty_u["id"])
        assert del_ok["ok"] and del_ok["data"]["deleted"] is True
        assert empty_u["id"] not in {u["id"] for u in db.list_users()}
        assert _http_json(hub.base_url + "/api/v1/me", token=empty_tok)[0] == 401
        assert _http_json(hub.base_url + "/api/v1/me", token=empty_sess_tok)[0] == 401
        assert _http_json(hub.base_url + "/api/v1/login", "POST", {"name": "误建空号", "login_code": empty_code})[0] == 401
        assert empty_u["id"] not in admin_api._hub_read_member_codes()
        assert p_empty not in admin_api.hub_member_links()["data"]["links"]

        # 3. Users with space/reimbursement/invite/entry/review history MUST be rejected (409) without deleting data.
        sp = db.create_space("十二月", created_by=space_creator["id"])
        inv = db.create_invite(created_by=invite_creator["id"])
        assert inv["code"]
        eid = mem_api.entries.create(
            mem_api.profiles.create("有票队员", "队长", is_default=True)["id"],
            parsed=ParsedInvoice(invoice_no="26999000000000007701", total="66.00"),
        )
        batch_id = mem_api.create_batch("十二月", "", [eid])["data"]["id"]
        assert mem_api.hub_link_batch(batch_id, sp["id"])["ok"]
        assert mem_api.hub_sync_batch(batch_id)["ok"]
        _wait_batch_settled(mem_api, batch_id)

        remote_entries = db.list_space_entries(hub.admin, sp["id"])[1]
        assert len(remote_entries) == 1
        db.review_entry(reviewer_admin, sp["id"], remote_entries[0]["id"], review_state="needs_fix", review_note="补图")

        for protected_uid in (entry_u["id"], reviewer_admin["id"], space_creator["id"], invite_creator["id"]):
            st, body = _http_json(
                hub.base_url + f"/api/v1/admin/users/{protected_uid}",
                "DELETE",
                token=hub.admin_token,
            )
            assert st == 409 and body.get("code") == "user_has_history"
            assert body.get("can_disable") is True
            api_res = admin_api.hub_delete_user(protected_uid)
            assert not api_res["ok"] and "停用" in api_res["error"]

        # All data & users remain completely intact.
        assert {entry_u["id"], reviewer_admin["id"], space_creator["id"], invite_creator["id"]}.issubset(
            {u["id"] for u in db.list_users()}
        )
        assert len(db.list_space_entries(hub.admin, sp["id"])[1]) == 1

        # 4. Last active admin protection vs deleting extra empty admin.
        assert db.delete_user(hub.admin, admin2["id"])["deleted"] is True
        # Now hub.admin is the only active admin; demote/disable/delete all rejected.
        disabled_adm, _ = db.create_user("已停用管理员", role="admin")
        db.update_user(hub.admin, disabled_adm["id"], disabled=True)
        # Disabled admin is NOT the last active admin -> can be deleted when empty.
        assert db.delete_user(hub.admin, disabled_adm["id"])["deleted"] is True
        # Self-delete still blocked.
        with pytest.raises(HubDbError) as exc:
            db.delete_user(hub.admin, hub.admin["id"])
        assert exc.value.code == "cannot_delete_self"
    finally:
        admin_api.db.close()
        mem_api.db.close()
        hub.close()


def test_old_server_compatibility_never_falsely_reports_delete_success(tmp_path):
    posted = []
    class LegacyHandler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            return

        def _send(self, code, data):
            raw = json.dumps(data).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            if self.path.endswith("/api/v1/info"):
                self._send(200, {"ok": True, "features": ["member_accounts", "roster_sync"]})
            elif self.path.endswith("/api/v1/me"):
                self._send(200, {"ok": True, "user": {"id": "adm1", "name": "管理员", "role": "admin"}})
            elif self.path.split("?", 1)[0].endswith("/api/v1/admin/users"):
                self._send(200, {"ok": True, "users": [{"id": "u1", "name": "队员", "role": "member", "has_login_code": True, "login_code_version": "legacy-v1"}]})
            else:
                self._send(404, {"ok": False, "error": "接口不存在。", "code": "not_found"})

        def do_POST(self):
            posted.append(self.path)
            self._send(404, {"ok": False, "error": "旧服务器没有此接口"})

        def do_DELETE(self):
            # Even if an old proxy returns 200 without deleted=True, or 404/501, client must fail!
            if "proxy-200" in self.path:
                self._send(200, {"ok": True})
            else:
                self._send(501, {"ok": False, "error": "Not implemented"})

    srv = ThreadingHTTPServer(("127.0.0.1", 0), LegacyHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}/tidoc-hub"
    api = Api(data_root=tmp_path / "legacy-client")
    try:
        assert api.hub_connect_token(base, "tok")["ok"]
        api._hub_save_member_codes([{"user_id":"u1", "login_code":"TD-LEGACY-EXAMPLE", "login_code_version":"legacy-v1"}])
        listed = api.hub_list_users()
        assert listed["ok"] and listed["data"]["supports_user_delete"] is False
        assert listed["data"]["supports_shared_login_codes"] is False
        assert listed["data"]["users"][0]["local_login_code"] == "TD-LEGACY-EXAMPLE"
        exported = api.hub_export_member_accounts()
        assert exported["ok"] and exported["data"]["missing_codes"] == 0
        with zipfile.ZipFile(exported["data"]["path"]) as archive:
            assert "TD-LEGACY-EXAMPLE" in archive.read("xl/worksheets/sheet1.xml").decode()
        assert posted == []

        del_res = api.hub_delete_user("u1")
        assert not del_res["ok"] and "升级服务端" in del_res["error"]

        c = HubClient(base, "tok")
        try:
            with pytest.raises(HubError) as exc:
                c.delete_user("proxy-200")
            assert exc.value.code == "upgrade_required"
        finally:
            c.close()
    finally:
        api.db.close()
        srv.shutdown()
        srv.server_close()


def test_member_management_ui_code_copy_filter_inplace_reset_and_delete(tmp_path):
    node = shutil.which("node")
    if not node:
        pytest.skip("需要 Node 执行前端源码")
    source = Path(__file__).resolve().parents[1] / "tidoc/web/hub-ui.js"
    harness = r"""
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
let dialog, userListCalls = 0;
const notices = [], copied = [];
let settings = {connected: true, server_url: 'http://local.test', user_id: 'adm1', name: '主管理员', reviewer: '队长', role: 'admin', token_masked: 'th_***'};
let users = [
  {id: 'adm1', name: '主管理员', reviewer: '队长', role: 'admin', disabled: false, has_login_code: true, login_code_version: 'v1', local_login_code: 'TD-ADMN-1111-2222-3333', local_login_code_status: 'available', created_at: '2026-11-01T00:00:00Z'},
  {id: 'u1', name: '张敏', reviewer: '王队长', role: 'member', disabled: false, has_login_code: true, login_code_version: 'v2', local_login_code: 'TD-MEMB-AAAA-BBBB-CCCC', local_login_code_status: 'available', created_at: '2026-11-02T00:00:00Z'},
  {id: 'u2', name: '李华', reviewer: '赵审核', role: 'member', disabled: false, has_login_code: true, login_code_version: 'v3', local_login_code: '', local_login_code_status: 'missing_local', created_at: '2026-11-03T00:00:00Z'},
  {id: 'u3', name: '空号甲', reviewer: '', role: 'member', disabled: true, has_login_code: false, login_code_version: '', local_login_code: '', local_login_code_status: 'not_generated', created_at: '2026-11-04T00:00:00Z'},
  {id: 'u4', name: '新队员', reviewer: '队长', role: 'member', disabled: false, has_login_code: false, login_code_version: '', local_login_code: '', local_login_code_status: 'not_generated', created_at: '2026-11-05T00:00:00Z'},
];
function makeNode(tag = 'div', className = '', html = '') {
  const attrs = new Map();
  let _html = html;
  const node = {
    tagName: tag.toUpperCase(), className, dataset: {}, style: {}, disabled: false, checked: false, value: '',
    textContent: '', open: false, scrollTop: 0, isConnected: true, children: [],
    classList: {
      _set: new Set(String(className || '').split(/\s+/).filter(Boolean)),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, f) { if (f === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    appendChild(child) { this.children.push(child); return child; },
    focus() {},
    addEventListener() {},
    closest() { return modalBody; },
    getBoundingClientRect() { return {left: 100, bottom: 120}; },
    set innerHTML(val) {
      _html = String(val || '');
      this._nodes = null;
    },
    get innerHTML() { return _html; },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      if (sel === 'details[data-hub-section]') return this._sections || [];
      if (sel === '[data-user-row]') return this._rows || [];
      if (sel === '[data-copy-member-code]') return this._copyBtns || [];
      if (sel === '[data-reset-member-code]') return this._resetBtns || [];
      if (sel === '[data-user-more]') return this._moreBtns || [];
      if (sel.startsWith('#')) {
        const id = sel.slice(1);
        this._byId ||= new Map();
        if (!this._byId.has(id)) {
          const child = makeNode('div');
          if (id === 'hubMemberList') {
            Object.defineProperty(child, 'innerHTML', {
              get() { return child._listHtml || ''; },
              set(v) {
                child._listHtml = String(v || '');
                const matches = [...child._listHtml.matchAll(/data-user-row="([^"]+)"/g)];
                child._rows = matches.map((m) => {
                  const row = makeNode('div');
                  row.dataset.userRow = m[1];
                  const nextIdx = child._listHtml.indexOf(m[0]);
                  row._rowHtml = child._listHtml.slice(nextIdx, nextIdx + 800);
                  Object.defineProperty(row, 'innerHTML', {
                    get() { return row._rowHtml; },
                    set(rv) { row._rowHtml = String(rv || ''); row._copyBtns = null; row._resetBtns = null; row._moreBtns = null; },
                  });
                  row.querySelectorAll = (rsel) => {
                    if (rsel === '[data-copy-member-code]') {
                      if (!row._copyBtns) {
                        row._copyBtns = [...row._rowHtml.matchAll(/data-copy-member-code="([^"]+)"/g)].map((cm) => {
                          const b = makeNode('button'); b.dataset.copyMemberCode = cm[1]; return b;
                        });
                      }
                      return row._copyBtns;
                    }
                    if (rsel === '[data-reset-member-code]') {
                      if (!row._resetBtns) {
                        row._resetBtns = [...row._rowHtml.matchAll(/data-reset-member-code="([^"]+)"/g)].map((rm) => {
                          const b = makeNode('button'); b.dataset.resetMemberCode = rm[1]; return b;
                        });
                      }
                      return row._resetBtns;
                    }
                    if (rsel === '[data-user-more]') {
                      if (!row._moreBtns) {
                        row._moreBtns = [...row._rowHtml.matchAll(/data-user-more="([^"]+)"/g)].map((mm) => {
                          const b = makeNode('button'); b.dataset.userMore = mm[1]; return b;
                        });
                      }
                      return row._moreBtns;
                    }
                    return [];
                  };
                  return row;
                });
              },
            });
          }
          this._byId.set(id, child);
        }
        return [this._byId.get(id)];
      }
      return [];
    },
  };
  return node;
}
const modalBody = makeNode('div', 'modal-body');
const context = vm.createContext({
  assert, console, el: makeNode, esc: (v) => String(v ?? ''), uiIcon: () => '<svg></svg>',
  navigator: { clipboard: { writeText: async (text) => { copied.push(text); } } },
  window: { TidocUI: { setBusy(btn, busy, label) { btn.disabled = !!busy; if (label) btn.textContent = label; } } },
  $: () => null, document: { querySelectorAll: () => [] },
  State: { batches: [], profiles: [] },
  setTimeout, clearTimeout,
  toast: (msg, kind) => notices.push({msg, kind}),
  confirm: () => true,
  taskProgress: () => ({close() {}}),
  refreshEntries: async () => {}, loadProfiles: async () => {},
  mkBtn: (textContent, style, onclick) => Object.assign(makeNode('button'), {textContent, style, onclick}),
  modal(opts) { dialog = {...opts, mask: {isConnected: true}, close() {this.closed = true;}}; return dialog; },
  Api: {
    hubSettings: async () => settings,
    hubBatchLinks: async () => ({batches: {}}),
    hubListSpaces: async () => ({spaces: []}),
    hubListInvites: async () => ({invites: []}),
    hubListUsers: async () => { userListCalls++; return {users: users.map(u => ({...u})), supports_user_delete: true}; },
    hubResetMemberCode: async (uid) => {
      const code = 'TD-NEW1-2222-3333-4444';
      const target = users.find(u => u.id === uid);
      target.has_login_code = true;
      target.login_code_version = 'v9';
      target.local_login_code = code;
      target.local_login_code_status = 'available';
      return {user: {...target}, login_code: code};
    },
    hubUpdateUser: async (uid, fields) => {
      const target = users.find(u => u.id === uid);
      Object.assign(target, fields);
      if (uid === settings.user_id) { settings.name = target.name; settings.reviewer = target.reviewer; }
      return {user: {...target}, credentials_revoked: false, hub: uid === settings.user_id ? {...settings} : undefined};
    },
    hubDeleteUser: async (uid) => {
      if (uid === 'u1') throw new Error('该账号已有业务或审核历史，不能彻底删除，请改用「停用」');
      users = users.filter(u => u.id !== uid);
      return {deleted: true, user_id: uid};
    },
  },
});
vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), context);
(async () => {
  await vm.runInContext('HubUI.openSettings()', context);
  const panel = dialog.body.querySelector('#hubAdminPanel');
  const listEl = panel.querySelector('#hubMemberList');
  assert.equal(userListCalls, 1);
  // 1. Admin self and u1 show inline login codes; u2 shows missing_local reason; u3 shows not_generated.
  assert.match(listEl.innerHTML, /TD-ADMN-1111-2222-3333/);
  assert.match(listEl.innerHTML, /TD-MEMB-AAAA-BBBB-CCCC/);
  assert.match(listEl.innerHTML, /旧版登录码尚未补存/);
  assert.match(listEl.innerHTML, /aria-haspopup="menu">管理/);
  assert.match(listEl.innerHTML, /账号已停用，启用后可生成或使用登录码/);
  assert.match(listEl.innerHTML, /尚未生成个人登录码/);

  // 2. Copy button copies to clipboard without leaking plaintext code into toast!
  const rowU1 = listEl.querySelectorAll('[data-user-row]')[1];
  await rowU1.querySelectorAll('[data-copy-member-code]')[0].onclick();
  assert.deepEqual(copied, ['TD-MEMB-AAAA-BBBB-CCCC']);
  assert.equal(notices.some(n => n.msg.includes('TD-MEMB')), false);

  // Even when clipboard rejects, toast must NOT contain the plaintext login code.
  context.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  await rowU1.querySelectorAll('[data-copy-member-code]')[0].onclick();
  assert.equal(notices.some(n => n.msg.includes('TD-MEMB')), false);
  assert.match(notices.at(-1).msg, /未能写入剪贴板/);
  context.navigator.clipboard.writeText = async (text) => { copied.push(text); };

  // 3. Search & role/status filters run locally with zero extra network calls.
  const roleFilterEl = panel.querySelector('#hubMemberRoleFilter');
  roleFilterEl.value = 'admin';
  roleFilterEl.onchange();
  assert.equal(listEl.querySelectorAll('[data-user-row]').length, 1);
  assert.match(listEl.innerHTML, /主管理员/);
  roleFilterEl.value = 'all';
  roleFilterEl.onchange();

  const statusFilterEl = panel.querySelector('#hubMemberStatusFilter');
  statusFilterEl.value = 'disabled';
  statusFilterEl.onchange();
  assert.equal(listEl.querySelectorAll('[data-user-row]').length, 1);
  assert.match(listEl.innerHTML, /空号甲/);
  statusFilterEl.value = 'all';
  statusFilterEl.onchange();

  const searchEl = panel.querySelector('#hubMemberSearch');
  searchEl.value = '赵审核';
  searchEl.oninput();
  assert.equal(userListCalls, 1);
  assert.equal(listEl.querySelectorAll('[data-user-row]').length, 1);
  assert.match(listEl.innerHTML, /李华/);

  // 4. Resetting u2's code updates that exact row in-place immediately without leaking code to toast.
  const rowU2 = listEl.querySelectorAll('[data-user-row]')[0];
  await rowU2.querySelectorAll('[data-reset-member-code]')[0].onclick();
  assert.match(rowU2.innerHTML, /TD-NEW1-2222-3333-4444/);
  assert.equal(notices.some(n => n.msg.includes('TD-NEW1')), false);
  assert.equal(userListCalls, 1);

  // 5. More menu exposes edit / reset / toggle / delete, and self-edit updates connected header.
  rowU2.querySelectorAll('[data-user-more]')[0].onclick();
  assert.ok(panel.__lastUserMenu);
  const actions = panel.__lastUserMenu.children.map(c => c.dataset?.userAction).filter(Boolean);
  assert.deepEqual(actions, ['edit', 'reset-code', 'toggle-disabled', 'delete']);

  searchEl.value = '';
  searchEl.oninput();
  const rowAdm = listEl.querySelectorAll('[data-user-row]')[0];
  rowAdm.querySelectorAll('[data-user-more]')[0].onclick();
  const admActions = panel.__lastUserMenu.children.map(c => c.dataset?.userAction).filter(Boolean);
  assert.deepEqual(admActions, ['edit', 'reset-code']);
  await panel.__lastUserMenu.children[0].onclick();
  dialog.body.querySelector('#hubEditUserName').value = '主管理员改';
  await dialog.footer[1].onclick();
  assert.equal(settings.name, '主管理员改');

  // 6. Delete dialog shows name/irreversibility, refuses u1 with history and offers 改用停用, succeeds on u3.
  vm.runInContext(`HubUI.openDeleteUserDialog(${JSON.stringify(users[1])}, {supportsDelete: true})`, context);
  assert.match(dialog.body.innerHTML, /张敏/);
  assert.match(dialog.body.innerHTML, /不可恢复/);
  const errEl = dialog.body.querySelector('#hubDeleteUserError');
  const disableBtn = dialog.footer[1];
  const delBtn = dialog.footer[2];
  assert.equal(disableBtn.classList.contains('hidden'), true);
  await delBtn.onclick();
  assert.match(errEl.textContent, /停用/);
  assert.equal(disableBtn.classList.contains('hidden'), false);
  await disableBtn.onclick();
  assert.equal(users.find(u => u.id === 'u1').disabled, true);

  vm.runInContext(`HubUI.openDeleteUserDialog(${JSON.stringify(users[3])}, {supportsDelete: true})`, context);
  await dialog.footer[1].onclick();
  assert.equal(users.some(u => u.id === 'u3'), false);
})().catch(e => { console.error(e); process.exitCode = 1; });
"""
    res = subprocess.run(
        [node, "-e", harness, str(source)],
        capture_output=True, text=True, encoding="utf-8", timeout=15,
    )
    assert res.returncode == 0, res.stderr
