"""Performance, concurrency, RBAC, safety, and auth-throttle tests for Hub pull & download."""

from __future__ import annotations

import hashlib
import io
import json
import sqlite3
import threading
import time
from pathlib import Path
from urllib.request import Request

import pytest

from tidoc.api import Api
from tidoc.engine.models import ParsedInvoice
from tidoc.services import hub_sync
from tidoc.services.hub_sync import HUB_DOWNLOAD_WORKERS, HubClient, HubError
from tidoc_hub.server import HubConfig, create_server


@pytest.mark.parametrize("failure", ["checksum", "cancelled", "network"])
def test_failed_blob_download_preserves_existing_destination(tmp_path, monkeypatch, failure):
    client = HubClient("http://127.0.0.1")
    dest = tmp_path / "material.pdf"
    dest.write_bytes(b"existing-material")

    def open_response(*args, **kwargs):
        if failure == "network":
            raise OSError("connection lost")
        return io.BytesIO(b"invalid-download")

    monkeypatch.setattr(client._opener, "open", open_response)
    try:
        with pytest.raises(HubError):
            client.download_blob(
                "http://127.0.0.1/material.pdf", dest,
                expected_sha256="0" * 64,
                cancel_check=lambda: failure == "cancelled",
            )
        assert dest.read_bytes() == b"existing-material"
        assert list(tmp_path.iterdir()) == [dest]
    finally:
        client.close()


@pytest.fixture()
def pull_env(tmp_path):
    hub = create_server(HubConfig(port=0, data_dir=str(tmp_path / "hub")))
    thread = threading.Thread(target=hub.serve_forever, daemon=True)
    thread.start()

    req_lock = threading.Lock()
    requests: list[tuple[str, str]] = []
    orig_dispatch = hub.RequestHandlerClass._dispatch

    def spy_dispatch(self, method):
        route, _ = self._route_path()
        with req_lock:
            requests.append((method, route or ""))
        return orig_dispatch(self, method)

    hub.RequestHandlerClass._dispatch = spy_dispatch

    admin_api = Api(str(tmp_path / "admin"))
    member_a_api = Api(str(tmp_path / "member_a"))
    member_b_api = Api(str(tmp_path / "member_b"))
    admin_pid = admin_api.profiles.create("审核人", "复核人", is_default=True)["id"]
    member_a_pid = member_a_api.profiles.create("队员甲", "审核人", is_default=True)["id"]
    member_b_pid = member_b_api.profiles.create("队员乙", "审核人", is_default=True)["id"]

    _, admin_token = hub.db.create_user("审核人", role="admin")
    base_url = f"http://127.0.0.1:{hub.server_port}/tidoc-hub"
    assert admin_api.hub_connect_token(base_url, admin_token)["ok"]
    space_id = admin_api.hub_create_space("性能与并发测试")["data"]["space"]["id"]
    inv_a = admin_api.hub_create_invite("member", 1)["data"]["invite"]["code"]
    inv_b = admin_api.hub_create_invite("member", 1)["data"]["invite"]["code"]
    assert member_a_api.hub_join(base_url, inv_a, "队员甲", "审核人")["ok"]
    assert member_b_api.hub_join(base_url, inv_b, "队员乙", "审核人")["ok"]

    try:
        yield {
            "tmp_path": tmp_path,
            "hub": hub,
            "base_url": base_url,
            "requests": requests,
            "req_lock": req_lock,
            "admin_api": admin_api,
            "member_a_api": member_a_api,
            "member_b_api": member_b_api,
            "admin_pid": admin_pid,
            "member_a_pid": member_a_pid,
            "member_b_pid": member_b_pid,
            "space_id": space_id,
            "admin_token": admin_token,
        }
    finally:
        admin_api.db.close()
        member_a_api.db.close()
        member_b_api.db.close()
        hub.shutdown()
        hub.close_resources()


def test_known_batch_download_missing_entry_preserves_capability(monkeypatch):
    client = HubClient("http://127.0.0.1")
    client._supports_download_batch = True

    def missing_entry(*args, **kwargs):
        raise HubError("条目不存在", status=404, code="not_found")

    monkeypatch.setattr(client, "_request_json", missing_entry)
    try:
        with pytest.raises(HubError) as exc:
            client.presign_download_batch([{"sha256": "a" * 64, "space_id": "s", "entry_id": "e"}])
        assert exc.value.code == "not_found"
        assert client._supports_download_batch is True
    finally:
        client.close()


def test_new_invoice_after_preview_requires_fresh_preview(pull_env):
    env = pull_env
    admin = env["admin_api"]
    member = env["member_a_api"]
    invoice_no = "26999900000000000001"
    _push_entry_with_blobs(member, env["member_a_pid"], env["space_id"], invoice_no, [])
    preview = admin.hub_preview_pull(env["space_id"])
    assert preview["ok"] and preview["data"]["entries"][0]["existing_entry_id"] == ""
    local_id = admin.entries.create(env["admin_pid"], parsed=ParsedInvoice(invoice_no=invoice_no, total="100.00"))
    result = admin.hub_apply_pull(env["space_id"], env["admin_pid"], {"selected_entry_indexes": [0]})
    assert not result["ok"] and result["code"] == "local_changed"
    assert [e["id"] for e in admin.entries.list()] == [local_id]
    assert admin.db.conn.execute("SELECT COUNT(*) FROM hub_entry_links").fetchone()[0] == 0


def _write_blob(root: Path, name: str, content: bytes) -> tuple[Path, str]:
    path = root / name
    path.write_bytes(content)
    return path, hashlib.sha256(content).hexdigest()


def _push_entry_with_blobs(api: Api, profile_id: str, space_id: str, inv_no: str, files: list[tuple[Path, str]]):
    eid = api.entries.create(profile_id, parsed=ParsedInvoice(invoice_no=inv_no, seller="测试商行", total="100.00"))
    for idx, (path, _) in enumerate(files):
        kind = "invoice_pdf" if idx == 0 else "other"
        api.attachments.add(eid, path, kind)
    res = api.hub_push_entries(space_id, [eid])
    assert res["ok"] and len(res["data"]["pushed"]) == 1
    return eid, res["data"]["pushed"][0]["remote_entry_id"]


def test_presign_download_batch_rbac_isolation_and_old_server_fallback(pull_env, monkeypatch):
    env = pull_env
    tmp = env["tmp_path"]
    admin: Api = env["admin_api"]
    member_a: Api = env["member_a_api"]
    member_b: Api = env["member_b_api"]
    space_id = env["space_id"]

    fa1, sha_a1 = _write_blob(tmp, "a1.pdf", b"%PDF-1.4 a1-secret-payload")
    fa2, sha_a2 = _write_blob(tmp, "a2.pdf", b"%PDF-1.4 a2-secret-payload")
    fb1, sha_b1 = _write_blob(tmp, "b1.pdf", b"%PDF-1.4 b1-payload")
    _, rid_a = _push_entry_with_blobs(member_a, env["member_a_pid"], space_id, "26991000000000000001", [(fa1, sha_a1), (fa2, sha_a2)])
    _, rid_b = _push_entry_with_blobs(member_b, env["member_b_pid"], space_id, "26991000000000000002", [(fb1, sha_b1)])

    # 1. Admin batch presign across A & B succeeds and does not expose invalid batches > 8.
    adm_client = admin._hub_client()
    signed_adm = adm_client.presign_download_batch([
        {"sha256": sha_a1, "space_id": space_id, "entry_id": rid_a},
        {"sha256": sha_b1, "space_id": space_id, "entry_id": rid_b},
    ])
    assert signed_adm is not None and set(signed_adm.keys()) == {sha_a1, sha_b1}

    with pytest.raises(HubError) as too_many:
        adm_client.presign_download_batch([
            {"sha256": sha_a1, "space_id": space_id, "entry_id": rid_a} for _ in range(9)
        ])
    assert too_many.value.status == 400 and too_many.value.code == "invalid_blob_batch"

    # 2. Member B attempting a mixed batch (own blob + A's blob) is rejected as a whole (403, no partial URLs).
    b_client = member_b._hub_client()
    with pytest.raises(HubError) as mixed_err:
        b_client.presign_download_batch([
            {"sha256": sha_b1, "space_id": space_id, "entry_id": rid_b},
            {"sha256": sha_a1, "space_id": space_id, "entry_id": rid_a},
        ])
    assert mixed_err.value.status == 403 and mixed_err.value.code == "forbidden"
    assert "download_url" not in mixed_err.value.payload and "blobs" not in mixed_err.value.payload

    # 3. Member B attempting to reference A's SHA under B's own entry_id is rejected (403 blob_not_in_entry).
    with pytest.raises(HubError) as hijack_err:
        b_client.presign_download_batch([
            {"sha256": sha_b1, "space_id": space_id, "entry_id": rid_b},
            {"sha256": sha_a1, "space_id": space_id, "entry_id": rid_b},
        ])
    assert hijack_err.value.status == 403 and hijack_err.value.code == "blob_not_in_entry"

    # 4. Old server missing capability flag in /api/v1/spaces falls back cleanly without calling batch endpoint.
    old_client = HubClient(env["base_url"], env["admin_token"])
    try:
        orig_req = old_client._request_json

        def spaces_without_download_batch(method, path, *args, **kwargs):
            res = orig_req(method, path, *args, **kwargs)
            if path == "/api/v1/spaces":
                res["features"] = ["batch_blob_upload", "incremental_push"]
            return res

        with monkeypatch.context() as patch:
            patch.setattr(old_client, "_request_json", spaces_without_download_batch)
            old_client.list_spaces()
            assert old_client._supports_download_batch is False
            env["requests"].clear()
            assert old_client.presign_download_batch([
                {"sha256": sha_a1, "space_id": space_id, "entry_id": rid_a},
                {"sha256": sha_a2, "space_id": space_id, "entry_id": rid_a},
            ]) is None
            assert env["requests"] == []
    finally:
        old_client.close()

    # 5. Old server returning 404/405 for presign-download-batch falls back to single presign-download.
    for status_code, err_code in ((404, "not_found"), (405, "method_not_allowed")):
        fallback_api = Api(str(tmp / f"fallback_{status_code}"))
        try:
            fallback_pid = fallback_api.profiles.create("回退测试", "复核", is_default=True)["id"]
            assert fallback_api.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
            f_client = fallback_api._hub_client()
            f_client._supports_download_batch = None
            orig_req = f_client._request_json

            def reject_batch(method, path, *args, **kwargs):
                if path == "/api/v1/blobs/presign-download-batch":
                    raise HubError("不支持批量下载签名", status=status_code, code=err_code)
                return orig_req(method, path, *args, **kwargs)

            with monkeypatch.context() as patch:
                patch.setattr(f_client, "_request_json", reject_batch)
                env["requests"].clear()
                pull_res = fallback_api.hub_apply_pull(space_id, fallback_pid)
                assert pull_res["ok"] and pull_res["data"]["imported"] == 2
                assert f_client._supports_download_batch is False
                single_presigns = [r for r in env["requests"] if r[1].endswith("/api/v1/blobs/presign-download")]
                assert len(single_presigns) == 3
        finally:
            fallback_api.db.close()


def test_pull_dedup_bounded_concurrency_and_request_reduction(pull_env, monkeypatch):
    env = pull_env
    tmp = env["tmp_path"]
    admin: Api = env["admin_api"]
    member_a: Api = env["member_a_api"]
    space_id = env["space_id"]

    # Create 6 entries totaling 19 attachments: 15 unique + 1 shared across 4 entries = 16 unique SHA256s.
    shared_file = _write_blob(tmp, "shared_receipt.pdf", b"%PDF-1.4 shared-attachment-bytes")
    unique_idx = 0
    for e_idx in range(6):
        files = []
        count_for_entry = 3 if e_idx < 5 else 0
        for _ in range(count_for_entry):
            unique_idx += 1
            files.append(_write_blob(tmp, f"u_{unique_idx}.pdf", f"%PDF-1.4 unique-{unique_idx}".encode() * 50))
        if e_idx >= 2:
            files.append(shared_file)
        _push_entry_with_blobs(
            member_a,
            env["member_a_pid"],
            space_id,
            f"26992000000000000{e_idx:03d}",
            files,
        )

    adm_client = admin._hub_client()
    orig_download = adm_client.download_blob
    active_lock = threading.Lock()
    active_count = 0
    max_active = 0

    def tracked_download(url, dest_path, **kwargs):
        nonlocal active_count, max_active
        with active_lock:
            active_count += 1
            if active_count > max_active:
                max_active = active_count
        try:
            time.sleep(0.03)
            return orig_download(url, dest_path, **kwargs)
        finally:
            with active_lock:
                active_count -= 1

    env["requests"].clear()
    with monkeypatch.context() as patch:
        patch.setattr(adm_client, "download_blob", tracked_download)
        res = admin.hub_apply_pull(space_id, env["admin_pid"])
    assert res["ok"] and res["data"]["imported"] == 6

    # 16 unique blobs -> ceil(16 / 8) = 2 batch presign calls, 0 single presign calls, 16 blob GETs.
    routes = [r[1] for r in env["requests"]]
    batch_presigns = [r for r in routes if r.endswith("/api/v1/blobs/presign-download-batch")]
    single_presigns = [r for r in routes if r.endswith("/api/v1/blobs/presign-download")]
    blob_gets = [r for r in routes if "/_local_blobs/" in r]
    assert len(batch_presigns) == 2
    assert len(single_presigns) == 0
    assert len(blob_gets) == 16
    assert 2 <= max_active <= HUB_DOWNLOAD_WORKERS == 3


def test_corrupt_failed_or_cancelled_download_leaves_no_partial_db_or_files(pull_env, monkeypatch):
    env = pull_env
    tmp = env["tmp_path"]
    member_a: Api = env["member_a_api"]
    space_id = env["space_id"]

    f1, sha1 = _write_blob(tmp, "ok1.pdf", b"%PDF-1.4 valid-blob-1" * 20)
    f2, sha2 = _write_blob(tmp, "ok2.pdf", b"%PDF-1.4 valid-blob-2" * 20)
    _push_entry_with_blobs(member_a, env["member_a_pid"], space_id, "26993000000000000001", [(f1, sha1), (f2, sha2)])

    # Case A: Corrupted payload on second blob -> SHA256 mismatch aborts entire pull cleanly.
    corrupt_api = Api(str(tmp / "corrupt_client"))
    try:
        corrupt_pid = corrupt_api.profiles.create("校验失败", "复核", is_default=True)["id"]
        assert corrupt_api.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
        c_client = corrupt_api._hub_client()
        orig_open = c_client._opener.open

        class _CorruptResp:
            def __init__(self, data: bytes):
                self._buf = data
                self._pos = 0

            def read(self, n=-1):
                if self._pos >= len(self._buf):
                    return b""
                end = len(self._buf) if n < 0 else min(len(self._buf), self._pos + n)
                chunk = self._buf[self._pos:end]
                self._pos = end
                return chunk

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def corrupt_open(req: Request, timeout=None):
            if sha2 in req.full_url:
                return _CorruptResp(b"corrupted-bytes-not-matching-sha256")
            return orig_open(req, timeout=timeout)

        with monkeypatch.context() as patch:
            patch.setattr(c_client._opener, "open", corrupt_open)
            res = corrupt_api.hub_apply_pull(space_id, corrupt_pid)
        assert not res["ok"]
        assert "完整性" in res["error"]
        assert corrupt_api.entries.list() == []
        assert corrupt_api.db.conn.execute("SELECT COUNT(*) FROM hub_entry_links").fetchone()[0] == 0
        assert list(corrupt_api.data_root.attachments_dir.iterdir()) == []
    finally:
        corrupt_api.db.close()

    # Case B: Cancelled download mid-flight -> aborts with code='cancelled', zero DB/disk writes.
    cancel_api = Api(str(tmp / "cancel_client"))
    try:
        cancel_pid = cancel_api.profiles.create("取消测试", "复核", is_default=True)["id"]
        assert cancel_api.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
        client = cancel_api._hub_client()
        cancelled = False
        orig_dl = client.download_blob

        def cancel_after_first(url, dest_path, **kwargs):
            nonlocal cancelled
            res_sha = orig_dl(url, dest_path, **kwargs)
            cancelled = True
            return res_sha

        with monkeypatch.context() as patch:
            patch.setattr(client, "download_blob", cancel_after_first)
            with pytest.raises(HubError) as exc_info:
                hub_sync.apply_pull(
                    client,
                    cancel_api.entries,
                    cancel_api.attachments,
                    space_id,
                    cancel_pid,
                    cancel_check=lambda: cancelled,
                )
        assert exc_info.value.code == "cancelled"
        assert cancel_api.entries.list() == []
        assert cancel_api.db.conn.execute("SELECT COUNT(*) FROM hub_entry_links").fetchone()[0] == 0
        assert list(cancel_api.data_root.attachments_dir.iterdir()) == []
    finally:
        cancel_api.db.close()


@pytest.mark.parametrize("round_idx", [1, 2, 3])
def test_slow_preview_and_apply_pull_do_not_block_local_reads_or_tick(pull_env, monkeypatch, round_idx):
    env = pull_env
    tmp = env["tmp_path"]
    admin: Api = env["admin_api"]
    member_a: Api = env["member_a_api"]
    space_id = env["space_id"]

    local_eid = admin.entries.create(env["admin_pid"], parsed=ParsedInvoice(invoice_no=f"26994000000000000{round_idx:03d}"))
    f1, sha1 = _write_blob(tmp, f"slow_{round_idx}.pdf", f"%PDF-1.4 slow-pull-{round_idx}".encode() * 30)
    _push_entry_with_blobs(member_a, env["member_a_pid"], space_id, f"26994100000000000{round_idx:03d}", [(f1, sha1)])

    # 1. Slow hub_preview_pull network wait must NOT block get_entry or hub_sync_tick.
    adm_client = admin._hub_client()
    orig_list = adm_client.list_space_entries
    prev_entered = threading.Event()
    prev_release = threading.Event()

    def slow_list(*args, **kwargs):
        prev_entered.set()
        assert prev_release.wait(timeout=5.0)
        return orig_list(*args, **kwargs)

    prev_holder: dict = {}
    with monkeypatch.context() as patch:
        patch.setattr(adm_client, "list_space_entries", slow_list)
        t_prev = threading.Thread(target=lambda: prev_holder.setdefault("res", admin.hub_preview_pull(space_id)))
        t_prev.start()
        assert prev_entered.wait(timeout=5.0)

        t0 = time.monotonic()
        assert admin.get_entry(local_eid)["ok"]
        assert admin.hub_sync_tick()["ok"]
        assert (time.monotonic() - t0) < 0.5

        prev_release.set()
        t_prev.join(timeout=5.0)
    assert prev_holder["res"]["ok"]

    # 2. Slow hub_apply_pull download wait must NOT block get_entry or hub_sync_tick.
    orig_dl = adm_client.download_blob
    dl_entered = threading.Event()
    dl_release = threading.Event()

    def slow_dl(url, dest_path, **kwargs):
        dl_entered.set()
        assert dl_release.wait(timeout=5.0)
        return orig_dl(url, dest_path, **kwargs)

    apply_holder: dict = {}
    with monkeypatch.context() as patch:
        patch.setattr(adm_client, "download_blob", slow_dl)
        t_apply = threading.Thread(
            target=lambda: apply_holder.setdefault("res", admin.hub_apply_pull(space_id, env["admin_pid"]))
        )
        t_apply.start()
        assert dl_entered.wait(timeout=5.0)

        t0 = time.monotonic()
        assert admin.get_entry(local_eid)["ok"]
        assert admin.hub_sync_tick()["ok"]
        assert (time.monotonic() - t0) < 0.5

        dl_release.set()
        t_apply.join(timeout=5.0)
    assert apply_holder["res"]["ok"] and apply_holder["res"]["data"]["imported"] == 1


@pytest.mark.parametrize("round_idx", [1, 2, 3])
def test_account_switch_inflight_local_edit_and_stale_preview_index_protection(pull_env, monkeypatch, round_idx):
    env = pull_env
    tmp = env["tmp_path"]
    admin: Api = env["admin_api"]
    member_a: Api = env["member_a_api"]
    space_id = env["space_id"]

    f1, sha1 = _write_blob(tmp, f"race1_{round_idx}.pdf", f"%PDF-1.4 race-v1-{round_idx}".encode() * 20)
    m_eid, _ = _push_entry_with_blobs(
        member_a, env["member_a_pid"], space_id, f"26995000000000000{round_idx:03d}", [(f1, sha1)]
    )
    assert admin.hub_apply_pull(space_id, env["admin_pid"])["ok"]
    a_eid = next(e["id"] for e in admin.entries.list() if e["invoice_no"] == f"26995000000000000{round_idx:03d}")

    # Member pushes rev 2 with a new attachment.
    f2, _ = _write_blob(tmp, f"race2_{round_idx}.pdf", f"%PDF-1.4 race-v2-{round_idx}".encode() * 20)
    member_a.attachments.add(m_eid, f2, "other")
    assert member_a.hub_push_entries(space_id, [m_eid])["ok"]

    # 1. In-flight local edit during slow download cancels commit with code='local_changed' and preserves local edit.
    adm_client = admin._hub_client()
    orig_dl = adm_client.download_blob
    dl_entered = threading.Event()
    dl_release = threading.Event()

    def pause_dl(url, dest_path, **kwargs):
        dl_entered.set()
        assert dl_release.wait(timeout=5.0)
        return orig_dl(url, dest_path, **kwargs)

    holder: dict = {}
    with monkeypatch.context() as patch:
        patch.setattr(adm_client, "download_blob", pause_dl)
        t = threading.Thread(target=lambda: holder.setdefault("res", admin.hub_apply_pull(space_id, env["admin_pid"])))
        t.start()
        assert dl_entered.wait(timeout=5.0)

        with admin._api_lock:
            admin.entries.update_field(a_eid, "notes", f"下载中本机修改_{round_idx}", env["admin_pid"])

        dl_release.set()
        t.join(timeout=5.0)
    assert not holder["res"]["ok"]
    assert holder["res"].get("code") == "local_changed"
    assert admin.entries.get(a_eid)["fields"]["notes"]["current"] == f"下载中本机修改_{round_idx}"
    assert not any(a["original_name"] == f"race2_{round_idx}.pdf" for a in admin.entries.get(a_eid)["attachments"])

    # 2. Stale preview / positional selection protection:
    # Preview before local edit, then edit locally -> apply with selected_entry_indexes rejects!
    assert admin.hub_preview_pull(space_id)["ok"]
    with admin._api_lock:
        admin.entries.update_field(a_eid, "notes", f"预览后本地改动_{round_idx}", env["admin_pid"])
    stale_res = admin.hub_apply_pull(space_id, env["admin_pid"], {"selected_entry_indexes": [0]})
    assert not stale_res["ok"]
    assert "发生变化" in stale_res["error"]

    # Switching space or missing preview rejects positional selection.
    space_2 = admin.hub_create_space(f"另一空间_{round_idx}")["data"]["space"]["id"]
    assert admin.hub_preview_pull(space_2)["ok"]
    wrong_space_res = admin.hub_apply_pull(space_id, env["admin_pid"], {"selected_entry_indexes": [0]})
    assert not wrong_space_res["ok"]
    assert "过期" in wrong_space_res["error"]

    # 3. Account switch / disconnect during slow download cancels commit without writing into new/disconnected state.
    switch_api = Api(str(tmp / f"switch_{round_idx}"))
    try:
        switch_pid = switch_api.profiles.create("切换测试", "复核", is_default=True)["id"]
        assert switch_api.hub_connect_token(env["base_url"], env["admin_token"])["ok"]
        sw_client = switch_api._hub_client()
        orig_sw_dl = sw_client.download_blob
        sw_entered = threading.Event()
        sw_release = threading.Event()

        def slow_sw_dl(url, dest_path, **kwargs):
            sw_entered.set()
            assert sw_release.wait(timeout=5.0)
            return orig_sw_dl(url, dest_path, **kwargs)

        sw_holder: dict = {}
        with monkeypatch.context() as patch:
            patch.setattr(sw_client, "download_blob", slow_sw_dl)
            t_sw = threading.Thread(
                target=lambda: sw_holder.setdefault("res", switch_api.hub_apply_pull(space_id, switch_pid))
            )
            t_sw.start()
            assert sw_entered.wait(timeout=5.0)
            assert switch_api.hub_disconnect()["ok"]
            sw_release.set()
            t_sw.join(timeout=5.0)
        assert not sw_holder["res"]["ok"]
        assert switch_api.entries.list() == []
        assert switch_api.db.conn.execute("SELECT COUNT(*) FROM hub_entry_links").fetchone()[0] == 0
    finally:
        switch_api.db.close()


def test_authenticate_last_seen_throttle_and_immediate_revocation(pull_env, monkeypatch):
    env = pull_env
    hub = env["hub"]
    db = hub.db
    member_a: Api = env["member_a_api"]
    member_b: Api = env["member_b_api"]

    # Create a fresh user to test from clean initial authenticate state.
    user, token = db.create_user("认证节流测试", role="member", reviewer="审核人")

    update_calls: list[str] = []

    def trace(stmt: str) -> None:
        norm = " ".join(stmt.strip().split())
        if norm.upper().startswith("UPDATE USERS SET LAST_SEEN_AT"):
            update_calls.append(norm)

    fake_mono = 1000.0
    monkeypatch.setattr("tidoc_hub.db.time.monotonic", lambda: fake_mono)
    db.conn.set_trace_callback(trace)
    try:
        # 1. First authenticate writes last_seen_at once.
        u1 = db.authenticate(token)
        assert u1 is not None and u1["id"] == user["id"]
        assert len(update_calls) == 1

        # 2. Repeated authentications within 60s perform ZERO extra last_seen_at writes.
        fake_mono = 1059.0
        for _ in range(15):
            assert db.authenticate(token) is not None
        assert len(update_calls) == 1

        # 3. Once >= 60s elapses, next authenticate updates last_seen_at once again.
        fake_mono = 1060.5
        assert db.authenticate(token) is not None
        assert len(update_calls) == 2

        # 4. Monotonic clock moving backwards recovers cleanly instead of suppressing forever.
        fake_mono = 500.0
        assert db.authenticate(token) is not None
        assert len(update_calls) == 3

        # 5. Disabling, code resets and demotion take effect within the throttle window.
        admin_user = {"id": "admin-actor", "name": "审核人", "role": "admin"}
        fake_mono = 505.0
        db.update_user(admin_user, user["id"], disabled=True)
        assert db.authenticate(token) is None

        db.update_user(admin_user, user["id"], disabled=False)
        assert db.authenticate(token) is not None
        # Promotion keeps the login code/session and immediately exposes the new role.
        reset_res = db.reset_member_code(admin_user, user["id"])
        _, session_tok = db.login_member("认证节流测试", reset_res["login_code"])
        assert db.authenticate(session_tok) is not None
        db.update_user(admin_user, user["id"], role="admin")
        assert db.authenticate(session_tok)["role"] == "admin"
        _, promoted_session = db.login_member("认证节流测试", reset_res["login_code"])
        assert db.authenticate(promoted_session)["role"] == "admin"
        assert db.authenticate(token) is None
        # Demotion invalidates both existing sessions immediately.
        db.update_user(admin_user, user["id"], role="member")
        assert db.authenticate(session_tok) is None
        assert db.authenticate(promoted_session) is None

        # 6. Also verify HTTP requests under Member A & B throttle SQLite writes without losing auth isolation.
        update_calls.clear()
        a_client = member_a._hub_client()
        b_client = member_b._hub_client()
        for _ in range(5):
            assert a_client.me()["user"]["name"] == "队员甲"
            assert b_client.me()["user"]["name"] == "队员乙"
        # First call for A and B writes once each (at most 2 total across 10 calls).
        assert len(update_calls) <= 2

        # 7. Bounded memory for _last_seen_persisted cache.
        db._last_seen_max_entries = 4
        for idx in range(10):
            _, tok = db.create_user(f"有界测试_{idx}", role="member")
            assert db.authenticate(tok) is not None
        assert len(db._last_seen_persisted) <= 4
    finally:
        db.conn.set_trace_callback(None)
