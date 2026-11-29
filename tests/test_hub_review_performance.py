"""Performance, concurrency, safe retry, and review-state count tests for Hub review."""

from __future__ import annotations

import threading
import time
from pathlib import Path

import pytest

from tidoc.api import Api
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import HubClient, HubError
from tidoc_hub.server import HubConfig, create_server


@pytest.fixture()
def review_env(tmp_path):
    hub = create_server(HubConfig(port=0, data_dir=str(tmp_path / "hub")))
    thread = threading.Thread(target=hub.serve_forever, daemon=True)
    thread.start()

    requests: list[tuple[str, str]] = []
    orig_dispatch = hub.RequestHandlerClass._dispatch

    def spy_dispatch(self, method):
        route, _ = self._route_path()
        requests.append((method, route))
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
    space_id = admin_api.hub_create_space("11 月报账")["data"]["space"]["id"]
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


def _write_blob(root: Path, name: str, content: bytes) -> Path:
    path = root / name
    path.write_bytes(content)
    return path


def _settle_batch(api: Api, batch_id: str, timeout: float = 5.0) -> dict:
    assert api.hub_sync_batch(batch_id)["ok"]
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        tick = api.hub_sync_tick()["data"]
        info = tick["batches"][batch_id]
        if not info["checking"] and info["last_sync"]:
            return info
        time.sleep(0.05)
    raise AssertionError("批次同步未在预期时间内完成")


def test_unchanged_review_skips_blob_reupload_and_incremental_push_reuses_bound_shas(review_env):
    env = review_env
    tmp = env["tmp_path"]
    admin: Api = env["admin_api"]
    member: Api = env["member_a_api"]
    space_id = env["space_id"]
    reqs: list[tuple[str, str]] = env["requests"]

    # Linked shared batch setup for admin
    admin_batch = admin.create_batch("11 月报账")["data"]["id"]
    admin.hub_link_batch(admin_batch, space_id, False)

    eid = member.entries.create(
        env["member_a_pid"],
        parsed=ParsedInvoice(invoice_no="26999000000000000901", seller="测试配件店", total="120.00"),
    )
    for i in range(3):
        member.attachments.add(eid, _write_blob(tmp, f"m_{i}.pdf", f"%PDF-1.4 blob-{i}".encode() * 200), "other")
    assert member.hub_push_entries(space_id, [eid])["data"]["pushed"]

    _settle_batch(admin, admin_batch)
    admin_eid = admin.entries.list()[0]["id"]

    # 1. Linked batch with unchanged local entry: 1 single POST /review, 0 blob/presign/push calls.
    reqs.clear()
    res = admin.hub_review_entry(admin_eid, "needs_fix", "请补付款截图", push_local=True)
    assert res["ok"]
    assert res["data"]["link"]["review_state"] == "needs_fix"
    assert len(reqs) == 1
    assert reqs[0][0] == "POST" and reqs[0][1].endswith("/review")

    # 2. Unlinked entry (no cached entry_sync_state) with no local changes: upload-state + POST /review, 0 blob PUTs.
    assert admin.hub_unlink_batch(admin_batch)["ok"]
    eid2 = member.entries.create(
        env["member_a_pid"],
        parsed=ParsedInvoice(invoice_no="26999000000000000902", seller="测试耗材店", total="50.00"),
    )
    for i in range(2):
        member.attachments.add(eid2, _write_blob(tmp, f"m2_{i}.pdf", f"%PDF-1.4 b2-{i}".encode() * 200), "other")
    assert member.hub_push_entries(space_id, [eid2])["data"]["pushed"]
    admin_eid2 = admin.hub_apply_pull(space_id, env["admin_pid"])["data"]["entry_ids"][0]

    reqs.clear()
    res2 = admin.hub_review_entry(admin_eid2, "locked", "核对无误", push_local=True)
    assert res2["ok"]
    assert [r[1].rsplit("/", 1)[-1] for r in reqs] == ["upload-state", "review"]

    # 3. Admin adds 1 new inspection PDF: skips all 3 existing member blobs, uploads ONLY the 1 new PDF.
    insp = _write_blob(tmp, "insp_new.pdf", b"%PDF-1.4 new-inspection")
    admin.attachments.add(admin_eid, insp, "inspection_pdf")
    reqs.clear()
    res3 = admin.hub_review_entry(admin_eid, "submitted", "已补查验单", push_local=True)
    assert res3["ok"]
    assert res3["data"]["link"]["review_state"] == "submitted"
    put_routes = [r for r in reqs if r[0] == "PUT"]
    assert len(put_routes) == 1
    assert [r[1].rsplit("/", 1)[-1] for r in reqs if r[0] == "POST"] == ["upload-state", "presign-upload", "confirm", "push"]


def test_review_preserves_optimistic_lock_and_does_not_drop_concurrent_local_edit(review_env):
    env = review_env
    admin: Api = env["admin_api"]
    member: Api = env["member_a_api"]
    space_id = env["space_id"]

    eid = member.entries.create(
        env["member_a_pid"],
        parsed=ParsedInvoice(invoice_no="26999000000000000903", seller="并发商行", total="88.00"),
    )
    assert member.hub_push_entries(space_id, [eid])["data"]["pushed"]
    admin_batch = admin.create_batch("11 月报账")["data"]["id"]
    admin.hub_link_batch(admin_batch, space_id, False)
    _settle_batch(admin, admin_batch)
    admin_eid = admin.entries.list()[0]["id"]

    # Member updates remote revision behind admin's back -> admin review MUST hit revision_conflict.
    member.entries.update_field(eid, "notes", "队员已更新", env["member_a_pid"])
    assert member.hub_push_entries(space_id, [eid])["data"]["pushed"]
    conflict_res = admin.hub_review_entry(admin_eid, "needs_fix", "退回", push_local=True)
    assert not conflict_res["ok"]
    assert conflict_res.get("code") == "revision_conflict"

    # Admin syncs to v2, then starts slow review while editing notes locally mid-flight.
    _settle_batch(admin, admin_batch)
    orig_review = env["hub"].db.review_entry
    entered = threading.Event()
    release = threading.Event()

    def slow_review(*args, **kwargs):
        entered.set()
        release.wait(3.0)
        return orig_review(*args, **kwargs)

    env["hub"].db.review_entry = slow_review
    holder: dict = {}
    t = threading.Thread(
        target=lambda: holder.setdefault(
            "res", admin.hub_review_entry(admin_eid, "needs_fix", "请补材料", push_local=True)
        )
    )
    t.start()
    assert entered.wait(3.0)

    # Local UI read & local edit MUST NOT block behind network, and the local edit must NOT be marked synced.
    t0 = time.perf_counter()
    fetched = admin.get_entry(admin_eid)
    read_ms = (time.perf_counter() - t0) * 1000
    assert fetched["ok"] and read_ms < 500.0
    admin.entries.update_field(admin_eid, "notes", "审核中补充本机备注", env["admin_pid"])
    release.set()
    t.join(3.0)
    assert holder["res"]["ok"]

    # Next batch sync must still detect the mid-flight local note edit and push it rather than skipping it.
    _settle_batch(admin, admin_batch)
    remote = admin._hub_client().get_space_entry(space_id, admin.entries.get(admin_eid)["hub"]["remote_entry_id"])
    assert "审核中补充本机备注" in remote["payload"]["fields"]["notes"]["current"]


def test_slow_review_does_not_block_concurrent_hub_client_calls_and_close_interrupts(review_env):
    env = review_env
    admin: Api = env["admin_api"]
    member: Api = env["member_a_api"]
    space_id = env["space_id"]

    eid = member.entries.create(
        env["member_a_pid"],
        parsed=ParsedInvoice(invoice_no="26999000000000000904", seller="通道测试", total="30.00"),
    )
    assert member.hub_push_entries(space_id, [eid])["data"]["pushed"]
    admin_eid = admin.hub_apply_pull(space_id, env["admin_pid"])["data"]["entry_ids"][0]

    orig_review = env["hub"].db.review_entry
    entered = threading.Event()
    release = threading.Event()

    def blocked_review(*args, **kwargs):
        entered.set()
        release.wait(3.0)
        return orig_review(*args, **kwargs)

    env["hub"].db.review_entry = blocked_review
    holder: dict = {}
    t = threading.Thread(
        target=lambda: holder.setdefault(
            "res", admin.hub_review_entry(admin_eid, "needs_fix", "慢请求测试", push_local=False)
        )
    )
    t.start()
    assert entered.wait(3.0)

    # Another HubClient call (list_spaces) on the same shared foreground client must NOT serialize behind review.
    t0 = time.perf_counter()
    spaces_res = admin.hub_list_spaces()
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert spaces_res["ok"] and elapsed_ms < 500.0

    # Disconnecting / closing client interrupts the blocked call cleanly.
    client = admin._hub_client()
    client.close()
    release.set()
    t.join(3.0)
    assert holder["res"]["ok"] is False


def test_lost_response_is_distinguished_and_retry_with_same_submission_id_is_idempotent(review_env, monkeypatch):
    env = review_env
    admin: Api = env["admin_api"]
    member: Api = env["member_a_api"]
    space_id = env["space_id"]

    eid = member.entries.create(
        env["member_a_pid"],
        parsed=ParsedInvoice(invoice_no="26999000000000000905", seller="重试测试", total="45.00"),
    )
    assert member.hub_push_entries(space_id, [eid])["data"]["pushed"]
    admin_eid = admin.hub_apply_pull(space_id, env["admin_pid"])["data"]["entry_ids"][0]

    # 1. Pre-connect failure is a definite failure (NOT review_unconfirmed).
    bad_client = HubClient("http://127.0.0.1:1/tidoc-hub", env["admin_token"])
    try:
        with pytest.raises(HubError) as exc_info:
            bad_client.review_entry(space_id, "missing", review_state="needs_fix", review_note="x", base_revision=1)
        assert exc_info.value.code == "connect_failed"
        assert not exc_info.value.payload.get("unconfirmed")
    finally:
        bad_client.close()

    # 2. Lost response after server commit returns review_unconfirmed, does NOT auto-retry blindly,
    #    and retrying with the same submission_id succeeds idempotently at revision 2.
    client = admin._hub_client()
    orig_exchange = client._hub_exchange
    post_calls = 0

    def drop_review_response(method, route, data, headers, timeout):
        nonlocal post_calls
        if method == "POST" and route.endswith("/review"):
            post_calls += 1
            orig_exchange(method, route, data, headers, timeout)
            raise HubError("连接断开", code="request_unconfirmed", payload={"unconfirmed": True})
        return orig_exchange(method, route, data, headers, timeout)

    sub_id = "rev_sub_123456"
    with monkeypatch.context() as patch:
        patch.setattr(client, "_hub_exchange", drop_review_response)
        res_lost = admin.hub_review_entry(
            admin_eid, "needs_fix", "请补发票", push_local=False, submission_id=sub_id
        )
    assert not res_lost["ok"]
    assert res_lost.get("code") == "review_unconfirmed"
    assert post_calls == 1  # Non-idempotent POST must NOT be blindly retried inside _hub_exchange!
    assert admin.entries.get(admin_eid)["hub"]["review_state"] == "submitted"

    retry_res = admin.hub_review_entry(
        admin_eid, "needs_fix", "请补发票", push_local=False, submission_id=sub_id
    )
    assert retry_res["ok"]
    assert retry_res["data"]["link"]["review_state"] == "needs_fix"
    assert retry_res["data"]["link"]["remote_revision"] == 2

    # If the entry moved on the server AFTER that committed submission, replaying old submission_id is rejected (409).
    assert admin.hub_review_entry(admin_eid, "locked", "锁定", push_local=False)["ok"]
    with pytest.raises(HubError) as conflict_exc:
        client.review_entry(
            space_id,
            admin.entries.get(admin_eid)["hub"]["remote_entry_id"],
            review_state="needs_fix",
            review_note="请补发票",
            base_revision=1,
            submission_id=sub_id,
        )
    assert conflict_exc.value.status == 409 and conflict_exc.value.code == "revision_conflict"


def test_review_counts_and_member_permission_isolation_across_ticks(review_env):
    env = review_env
    admin: Api = env["admin_api"]
    member_a: Api = env["member_a_api"]
    member_b: Api = env["member_b_api"]
    space_id = env["space_id"]

    admin_batch = admin.create_batch("11 月报账")["data"]["id"]
    admin.hub_link_batch(admin_batch, space_id, False)
    batch_a = member_a.hub_link_batch("", space_id, False)["data"]["batch_id"]
    batch_b = member_b.hub_link_batch("", space_id, False)["data"]["batch_id"]

    ea1 = member_a.entries.create(env["member_a_pid"], parsed=ParsedInvoice(invoice_no="26999000000000000911"))
    ea2 = member_a.entries.create(env["member_a_pid"], parsed=ParsedInvoice(invoice_no="26999000000000000912"))
    eb1 = member_b.entries.create(env["member_b_pid"], parsed=ParsedInvoice(invoice_no="26999000000000000913"))
    member_a.add_entries_to_batch(batch_a, [ea1, ea2])
    member_b.add_entries_to_batch(batch_b, [eb1])

    _settle_batch(member_a, batch_a)
    _settle_batch(member_b, batch_b)
    _settle_batch(admin, admin_batch)

    admin_by_inv = {e["invoice_no"]: e["id"] for e in admin.entries.list()}
    assert admin.hub_review_entry(admin_by_inv["26999000000000000911"], "needs_fix", "退回A1", push_local=False)["ok"]
    assert admin.hub_review_entry(admin_by_inv["26999000000000000912"], "locked", "锁定A2", push_local=False)["ok"]
    assert admin.hub_review_entry(admin_by_inv["26999000000000000913"], "needs_fix", "退回B1", push_local=False)["ok"]

    # Member A fixes ea1 -> state becomes updated (待复核)
    _settle_batch(member_a, batch_a)
    _settle_batch(member_b, batch_b)
    member_a.entries.update_field(ea1, "notes", "A1 已修改", env["member_a_pid"])
    _settle_batch(member_a, batch_a)
    _settle_batch(admin, admin_batch)

    # Admin sees team-wide counts; member B sees ONLY member B's own counts (never team's updated/locked).
    for _ in range(3):
        a_links = admin.hub_batch_links()["data"]["batches"][admin_batch]
        assert a_links["updated_count"] == 1
        assert a_links["needs_fix_count"] == 1
        assert a_links["locked_count"] == 1
        assert a_links["submitted_count"] == 0

        b_tick = member_b.hub_sync_tick()["data"]["batches"][batch_b]
        assert b_tick["needs_fix_count"] == 1
        assert b_tick["updated_count"] == 0
        assert b_tick["locked_count"] == 0

        # Server space listing also enforces member isolation on updated_count / locked_count.
        b_space = next(s for s in member_b.hub_list_spaces()["data"]["spaces"] if s["id"] == space_id)
        assert b_space["entry_count"] == 1
        assert b_space["needs_fix_count"] == 1
        assert b_space["updated_count"] == 0
        assert b_space["locked_count"] == 0

    # Admin clears updated -> submitted immediately reflects in batch_links without re-syncing.
    assert admin.hub_review_entry(admin_by_inv["26999000000000000911"], "submitted", "", push_local=False)["ok"]
    a_links_after = admin.hub_batch_links()["data"]["batches"][admin_batch]
    assert a_links_after["updated_count"] == 0
    assert a_links_after["submitted_count"] == 1

    # Disconnecting zeros exposed counts.
    assert admin.hub_disconnect()["ok"]
    disc_links = admin.hub_batch_links()["data"]["batches"][admin_batch]
    assert disc_links["updated_count"] == 0
    assert disc_links["needs_fix_count"] == 0
    assert disc_links["submitted_count"] == 0
    assert disc_links["locked_count"] == 0
