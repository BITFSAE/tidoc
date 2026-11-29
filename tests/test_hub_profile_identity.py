"""Shared identities must take precedence over matching display names."""

import pytest

from tests.test_hub_sync import sync_env
from tidoc.engine.models import ParsedInvoice
from tidoc.services.hub_sync import get_member_link_by_user, upsert_member_link


@pytest.mark.parametrize("reviewer", ["", "同一审核人"])
def test_pull_keeps_same_named_accounts_separate(sync_env, reviewer):
    admin = sync_env["admin_api"]
    member = sync_env["member_api"]
    hub = sync_env["server"].db
    base = sync_env["base_url"]
    first, _ = hub.create_user("同名队员", reviewer=reviewer)
    second, token = hub.create_user("同名队员", reviewer=reviewer)
    assert admin.hub_connect_token(base, sync_env["admin_token"])["ok"]
    assert member.hub_connect_token(base, token)["ok"]
    existing = admin.profiles.create("同名队员", reviewer)["id"]
    upsert_member_link(admin.db.conn, profile_id=existing, server_url=base, user_id=first["id"])
    admin.db.conn.commit()
    member.profiles.update(sync_env["member_pid"], name="同名队员", reviewer=reviewer)
    sid = admin.hub_create_space("同名身份核对")["data"]["space"]["id"]
    eid = member.entries.create(sync_env["member_pid"], parsed=ParsedInvoice(invoice_no="SAME-NAME-1", total="22.00"))
    assert member.hub_push_entries(sid, [eid])["data"]["pushed"]

    preview = admin.hub_preview_pull(sid)
    assert preview["ok"]
    choices = preview["data"].get("profile_mapping_preview", {})
    for choice in choices.values():
        assert existing not in {p["id"] for p in choice["candidates"]}

    # Even an explicit mapping must not overwrite another person's stable identity.
    rejected = admin.hub_apply_pull(sid, sync_env["admin_pid"], {
        "profile_mappings": {sync_env["member_pid"]: existing},
    })
    assert not rejected["ok"]
    assert not admin.entries.list(keyword="SAME-NAME-1")
    result = admin.hub_apply_pull(sid, sync_env["admin_pid"])
    assert result["ok"], result
    imported = admin.entries.get(result["data"]["entry_ids"][0])
    assert imported["profile_id"] != existing
    assert get_member_link_by_user(admin.db.conn, base, first["id"])["profile_id"] == existing
    assert get_member_link_by_user(admin.db.conn, base, second["id"])["profile_id"] == imported["profile_id"]

