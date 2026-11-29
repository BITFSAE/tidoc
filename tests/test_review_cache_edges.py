"""Review shortcuts must retain unpushed edits and confirm lost push responses."""

import pytest

from tests.test_hub_review_performance import review_env, _settle_batch
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import HubError, upsert_member_link


def _linked_entry(env):
    member, admin = env["member_a_api"], env["admin_api"]
    eid = member.entries.create(env["member_a_pid"], parsed=ParsedInvoice(invoice_no="CACHE-EDGE-1", total="22.00"))
    assert member.hub_push_entries(env["space_id"], [eid])["data"]["pushed"]
    bid = admin.create_batch("缓存回归")["data"]["id"]
    assert admin.hub_link_batch(bid, env["space_id"], False)["ok"]
    _settle_batch(admin, bid)
    return admin, admin.entries.list()[0]["id"], bid


@pytest.mark.parametrize("when", ["review_only", "during_network"])
def test_next_review_still_pushes_unpublished_local_edits(review_env, monkeypatch, when):
    env = review_env
    admin, eid, _ = _linked_entry(env)
    client = admin._hub_client()
    text = "尚未上传的本机备注"
    original = client.review_entry
    if when == "review_only":
        admin.entries.update_field(eid, "notes", text)
    else:
        def edit_during_review(*args, **kwargs):
            result = original(*args, **kwargs)
            with admin._api_lock:
                admin.entries.update_field(eid, "notes", text)
            return result
        monkeypatch.setattr(client, "review_entry", edit_during_review)
    result = admin.hub_review_entry(eid, "needs_fix", "先退回", push_local=when != "review_only")
    assert result["ok"], result
    monkeypatch.setattr(client, "review_entry", original)
    result = admin.hub_review_entry(eid, "submitted", "补充已上传", push_local=True)
    assert result["ok"], result
    link = admin.entries.get(eid)["hub"]
    remote = client.get_space_entry(env["space_id"], link["remote_entry_id"])
    assert remote["payload"]["fields"]["notes"]["current"] == text


def test_lost_modified_review_push_can_confirm_without_creating_another_revision(review_env, monkeypatch):
    env = review_env
    admin, eid, _ = _linked_entry(env)
    admin.entries.update_field(eid, "notes", "本次提交的备注")
    client = admin._hub_client()
    original = client.push_entry
    def lost_response(*args, **kwargs):
        original(*args, **kwargs)
        raise HubError("回复丢失", code="request_unconfirmed", payload={"unconfirmed": True})
    monkeypatch.setattr(client, "push_entry", lost_response)
    first = admin.hub_review_entry(eid, "needs_fix", "请补材料", True, "same-review-attempt")
    assert not first["ok"] and first["code"] == "review_unconfirmed"
    remote_id = admin.entries.get(eid)["hub"]["remote_entry_id"]
    committed = client.get_space_entry(env["space_id"], remote_id)
    monkeypatch.setattr(client, "push_entry", original)
    retry = admin.hub_review_entry(eid, "needs_fix", "请补材料", True, "same-review-attempt")
    assert retry["ok"], retry
    confirmed = client.get_space_entry(env["space_id"], remote_id)
    assert confirmed["revision"] == committed["revision"]
    assert admin.entries.get(eid)["hub"]["remote_revision"] == committed["revision"]


def test_review_upload_state_detects_changed_member_identity(review_env):
    env = review_env
    admin, eid, bid = _linked_entry(env)
    assert admin.hub_unlink_batch(bid)["ok"]
    other_pid = admin.profiles.create("另一位报账人", "另一位审核人")["id"]
    db = env["hub"].db
    other, _ = db.create_user("另一位报账人", reviewer="另一位审核人")
    actor = db.authenticate(env["admin_token"])
    db.save_member_bindings(actor, [{"profile_id": other_pid, "user_id": other["id"]}])
    upsert_member_link(admin.db.conn, profile_id=other_pid, server_url=env["base_url"], user_id=other["id"])
    admin.db.conn.commit()
    assert admin.update_entry_profile(eid, other_pid, env["admin_pid"])["ok"]
    result = admin.hub_review_entry(eid, "submitted", "核对新的报账人", True)
    assert result["ok"], result
    remote = admin._hub_client().get_space_entry(env["space_id"], admin.entries.get(eid)["hub"]["remote_entry_id"])
    assert remote["profile"]["name"] == "另一位报账人"
    assert remote["owner_user_id"] == other["id"]


def test_background_sync_receives_review_only_changes_after_manual_pull(review_env):
    env = review_env
    admin, eid, bid = _linked_entry(env)
    link = admin.entries.get(eid)["hub"]
    db = env["hub"].db
    db.review_entry(db.authenticate(env["admin_token"]), env["space_id"], link["remote_entry_id"],
                    review_state="needs_fix", review_note="仅审核意见变化", base_revision=link["remote_revision"])
    state = _settle_batch(admin, bid)
    assert state["state"] != "error", state
    updated = admin.entries.get(eid)["hub"]
    assert updated["review_state"] == "needs_fix"
    assert updated["review_note"] == "仅审核意见变化"
