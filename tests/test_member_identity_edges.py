"""Recovery from deleted identities and explicit unbinding stays predictable."""

import pytest

from tests.test_member_management import _LocalHub
from tidoc.api import Api
from tidoc.services.hub_sync import get_member_link_by_profile
from tidoc_hub.db import HubDbError


@pytest.mark.parametrize("replace_account", [False, True])
def test_roster_recovers_local_link_after_another_admin_deletes_account(tmp_path, replace_account):
    hub = _LocalHub(tmp_path)
    api = Api(data_root=tmp_path / "local")
    db = hub.server.db
    old, _ = db.create_user("误建同名", reviewer="队长")
    try:
        assert api.hub_connect_token(hub.base_url, hub.admin_token)["ok"]
        assert api.hub_preview_roster_sync()["ok"]
        assert api.hub_apply_roster_sync()["ok"]
        profile = api.profiles.list()[0]
        assert get_member_link_by_profile(api.db.conn, profile["id"], hub.base_url)["user_id"] == old["id"]
        db.delete_user(hub.admin, old["id"])
        if replace_account:
            replacement, _ = db.create_user("误建同名", reviewer="队长")
        preview = api.hub_preview_roster_sync()
        assert preview["ok"] and preview["data"]["stale_profiles"][0]["id"] == profile["id"]
        if replace_account:
            row = next(row for row in preview["data"]["rows"] if row["user"]["id"] == replacement["id"])
            assert row["choice"] == f"bind:{profile['id']}"
        result = api.hub_apply_roster_sync()
        assert result["ok"], result
        assert len(api.profiles.list()) == 1
        link = get_member_link_by_profile(api.db.conn, profile["id"], hub.base_url)
        assert link["user_id"] == replacement["id"] if replace_account else link is None
    finally:
        api.db.close()
        hub.close()


def test_unbound_profile_requires_explicit_confirmation_and_disabled_code_is_rejected(tmp_path):
    hub = _LocalHub(tmp_path)
    db = hub.server.db
    member, _ = db.create_user("待停用")
    try:
        db.save_member_bindings(hub.admin, [{"profile_id": "p1", "user_id": member["id"]}])
        db.save_member_bindings(hub.admin, [{"profile_id": "p1", "user_id": ""}], force=True)
        with pytest.raises(HubDbError) as err:
            db.save_member_bindings(hub.admin, [{"profile_id": "p1", "user_id": member["id"]}])
        assert err.value.code == "profile_binding_conflict"
        db.save_member_bindings(hub.admin, [{"profile_id": "p1", "user_id": member["id"]}], force=True)
        db.update_user(hub.admin, member["id"], disabled=True)
        with pytest.raises(HubDbError) as err:
            db.reset_member_code(hub.admin, member["id"])
        assert err.value.code == "member_disabled"
    finally:
        hub.close()
