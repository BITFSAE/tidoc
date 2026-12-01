"""共享区协同 PyWebView 桥接 API。

显式用户触发：未配置时不发起任何网络请求，已配置时也只在用户点击按钮时联网。
设备会话凭证保存在本机数据库 meta，绝不随绑定包导出；个人登录码由团队服务器保存，供管理员查看。
"""

from __future__ import annotations

import hashlib
import json
import socket
from datetime import datetime
from uuid import uuid4

from .api_shared import _bridge, _guard, mask_secret
from .services import hub_sync
from .services.hub_batch_sync import (
    HUB_BATCH_LINKS_META_KEY,
    HubBatchSyncManager,
    _read_batch_links,
    _read_hub_credentials,
    _write_batch_links,
)

HUB_CONFIG_META_KEY = "tidoc.hub.config"
HUB_TOKEN_META_KEY = "tidoc.hub.token"
HUB_DEFAULT_URL = "https://www.bitfsae.com/tidoc-hub"


def _review_bridge(func):
    """Non-blocking bridge wrapper preserving structured HubError code/payload."""
    import functools

    @functools.wraps(func)
    def wrapper(self, *args, **kwargs):
        try:
            return {"ok": True, "data": func(self, *args, **kwargs)}
        except Exception as exc:  # noqa: BLE001 — 桥不能抛，统一转错误
            error: dict = {"ok": False, "error": str(exc)}
            if getattr(exc, "code", None):
                error["code"] = exc.code
            if getattr(exc, "payload", None):
                error["payload"] = exc.payload
            return error
    return wrapper


class HubApi:
    """Mixin for Api exposing shared-space sync and admin operations."""

    def _hub_sync_manager(self) -> HubBatchSyncManager:
        with self._api_lock:
            mgr = getattr(self, "_hub_sync_mgr", None)
            db_id = getattr(self, "_hub_sync_db_id", None)
            if mgr is None or db_id != id(self.db):
                if mgr is not None:
                    mgr.stop()
                mgr = HubBatchSyncManager(
                    self.data_root.db_path,
                    self.data_root,
                    payment_ai_flags_getter=self._hub_payment_ai_flags,
                )
                self._hub_sync_mgr = mgr
                self._hub_sync_db_id = id(self.db)
                self.db.add_close_listener(self._stop_hub_sync)
            return mgr

    def _hub_payment_ai_flags(self) -> tuple[bool, bool]:
        with self._api_lock:
            return self._payment_ai_available(), self._payment_ai_enabled()

    def _init_hub_sync(self) -> None:
        self._hub_sync_manager()

    def _stop_hub_sync(self) -> None:
        mgr = getattr(self, "_hub_sync_mgr", None)
        if mgr is not None:
            mgr.stop()
        transport = getattr(self, "_hub_transport", None)
        self._hub_transport = None
        if transport is not None:
            transport.close()

    def _attach_shared_batches(self, batches: list[dict]) -> list[dict]:
        return self._hub_sync_manager().attach_to_batches(self.db.conn, batches)

    def _hub_meta_get(self, key: str) -> str:
        with self._api_lock:
            row = self.db.conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
            return str(row["value"] or "") if row else ""

    def _hub_meta_set(self, key: str, value: str) -> None:
        with self._api_lock:
            self.db.conn.execute(
                "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )
            self.db.conn.commit()

    def _hub_config(self) -> dict:
        raw = self._hub_meta_get(HUB_CONFIG_META_KEY)
        try:
            data = json.loads(raw) if raw else {}
        except ValueError:
            data = {}
        return data if isinstance(data, dict) else {}

    def _save_hub_config(self, config: dict) -> None:
        self._hub_meta_set(HUB_CONFIG_META_KEY, json.dumps(config, ensure_ascii=False))

    def _hub_token(self) -> str:
        return self._hub_meta_get(HUB_TOKEN_META_KEY).strip()

    def _save_hub_token(self, token: str) -> None:
        self._hub_meta_set(HUB_TOKEN_META_KEY, str(token or "").strip())

    def _hub_client(self) -> hub_sync.HubClient:
        with self._api_lock:
            cfg = self._hub_config()
            token = self._hub_token()
            url = str(cfg.get("server_url") or "").strip()
            if not url or not token:
                raise ValueError("尚未连接到团队共享区，请先在「设置 → 协同共享区」中填写服务器地址与邀请码。")
            client = getattr(self, "_hub_transport", None)
            if client is None or client.base_url != url or client.token != token:
                client = self._hub_transport = hub_sync.HubClient(url, token)
            return client

    def _hub_public_state(self) -> dict:
        with self._api_lock:
            cfg = self._hub_config()
            token = self._hub_token()
        connected = bool(cfg.get("server_url") and token)
        return {
            "connected": connected,
            "default_url": HUB_DEFAULT_URL,
            "server_url": str(cfg.get("server_url") or ""),
            "user_id": str(cfg.get("user_id") or ""),
            "name": str(cfg.get("name") or ""),
            "reviewer": str(cfg.get("reviewer") or ""),
            "role": str(cfg.get("role") or ""),
            "last_space_id": str(cfg.get("last_space_id") or ""),
            "token_masked": mask_secret(token) if token else "",
            "auto_receive_batches": bool(cfg.get("auto_receive_batches")),
        }

    @_guard
    def hub_settings(self):
        return self._hub_public_state()

    @_bridge
    def hub_login(self, server_url: str, name: str, login_code: str, auto_receive: bool = True):
        client = hub_sync.HubClient(hub_sync.normalize_server_url(server_url))
        try:
            result = client.login_member(str(name or "").strip(), str(login_code or "").strip())
        except hub_sync.HubError as exc:
            if exc.status == 404:
                raise ValueError("团队服务器尚未支持个人登录码，请联系管理员升级服务端。") from exc
            raise
        finally:
            client.close()
        connected = self.hub_connect_token(server_url, result["token"])
        if not connected["ok"]:
            raise ValueError(connected["error"])
        user = result["user"]
        name_updated = False
        old_name = ""
        with self._api_lock:
            cfg = self._hub_config()
            norm_url = str(cfg.get("server_url") or "")
            existing_link = hub_sync.get_member_link_by_user(self.db.conn, norm_url, str(user.get("id") or ""))
            if existing_link and existing_link.get("user_name") and existing_link["user_name"] != user.get("name"):
                name_updated = True
                old_name = str(existing_link["user_name"])
                hub_sync.upsert_member_link(
                    self.db.conn,
                    profile_id=existing_link["profile_id"],
                    server_url=norm_url,
                    user_id=str(user.get("id") or ""),
                    user_name=str(user.get("name") or ""),
                    reviewer=str(user.get("reviewer") or ""),
                    role=str(user.get("role") or "member"),
                    disabled=bool(user.get("disabled")),
                )
                self.db.conn.commit()
            if not self.profiles.list():
                created_prof = self.profiles.create(user["name"], user.get("reviewer", ""), is_default=True)
                hub_sync.upsert_member_link(
                    self.db.conn,
                    profile_id=created_prof["id"],
                    server_url=norm_url,
                    user_id=str(user.get("id") or ""),
                    user_name=str(user.get("name") or ""),
                    reviewer=str(user.get("reviewer") or ""),
                    role=str(user.get("role") or "member"),
                    disabled=bool(user.get("disabled")),
                )
                self.db.conn.commit()
            if user.get("role") == "member":
                cfg["auto_receive_batches"] = bool(auto_receive)
                self._save_hub_config(cfg)
                self._hub_sync_manager().tick(self.db.conn)
            else:
                cfg["auto_receive_batches"] = False
                self._save_hub_config(cfg)
        if name_updated:
            msg = f"已登录，账号显示姓名已更新为「{user['name']}」（原「{old_name}」）。"
        elif user.get("role") == "admin":
            msg = f"已登录管理员账号（{user['name']}）。"
        else:
            msg = "已登录，正在接收本人共享批次。" if auto_receive else "已登录。"
        return {
            "hub": self._hub_public_state(),
            "message": msg,
            "name_updated": name_updated,
            "old_name": old_name,
            "new_name": str(user.get("name") or ""),
        }

    @_guard
    def hub_set_auto_receive_batches(self, enabled: bool):
        cfg = self._hub_config()
        if cfg.get("role") != "member" or not self._hub_token():
            raise ValueError("请先登录队员账号。")
        cfg["auto_receive_batches"] = bool(enabled)
        self._save_hub_config(cfg)
        self._hub_sync_manager()._discovery_due_at = 0.0
        return {"hub": self._hub_public_state()}

    def _hub_member_codes_key(self, server_url: str | None = None, user_id: str | None = None):
        if server_url is None or user_id is None:
            cfg = self._hub_config()
            if server_url is None:
                server_url = str(cfg.get("server_url") or "")
            if user_id is None:
                user_id = str(cfg.get("user_id") or "")
        identity = str(server_url or "") + "\0" + str(user_id or "")
        return "tidoc.hub.memberCodes." + hashlib.sha256(identity.encode()).hexdigest()

    def _hub_read_member_codes(self, server_url: str | None = None, user_id: str | None = None) -> dict:
        raw = self._hub_meta_get(self._hub_member_codes_key(server_url, user_id))
        try:
            codes = json.loads(raw) if raw else {}
        except (TypeError, ValueError):
            codes = {}
        return codes if isinstance(codes, dict) else {}

    def _hub_save_member_codes(self, rows, *, server_url: str | None = None, user_id: str | None = None):
        key = self._hub_member_codes_key(server_url, user_id)
        codes = self._hub_read_member_codes(server_url, user_id)
        for row in rows:
            if row.get("login_code"):
                codes[row["user_id"]] = {"login_code": row["login_code"], "version": row["login_code_version"]}
        self._hub_meta_set(key, json.dumps(codes, ensure_ascii=False))

    def _hub_remove_member_code(self, target_user_id: str, *, server_url: str | None = None, user_id: str | None = None):
        key = self._hub_member_codes_key(server_url, user_id)
        codes = self._hub_read_member_codes(server_url, user_id)
        if target_user_id in codes:
            codes.pop(target_user_id, None)
            self._hub_meta_set(key, json.dumps(codes, ensure_ascii=False))

    def _hub_local_member_profiles(self, server_url):
        with self._api_lock:
            links = hub_sync.list_member_links(self.db.conn, server_url)
            profiles = [
                {
                    "id": p["id"],
                    "name": p["name"],
                    "reviewer": p["reviewer"],
                    "hub_user_id": str((links.get(p["id"]) or {}).get("user_id") or ""),
                    "entry_ids": [],
                }
                for p in self.profiles.list()
            ]
            by_id = {p["id"]: p for p in profiles}
            rows = self.db.conn.execute(
                "SELECT e.profile_id,h.remote_entry_id FROM entries e JOIN hub_entry_links h ON h.entry_id=e.id WHERE h.server_url=?",
                (server_url,),
            ).fetchall()
            for row in rows:
                if row["profile_id"] in by_id and row["remote_entry_id"]:
                    by_id[row["profile_id"]]["entry_ids"].append(row["remote_entry_id"])
            for profile in profiles:
                profile["entry_ids"] = sorted(set(profile["entry_ids"]))
            return profiles

    @_bridge
    def hub_initialize_members(self, apply: bool = False, choices: dict | None = None):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            if cfg.get("role") != "admin":
                raise ValueError("仅管理员可以初始化报账人账号。")
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        profiles = self._hub_local_member_profiles(client.base_url)
        if apply:
            cached = getattr(self, "_hub_member_preview", None)
            if not cached or cached[0] is not client or cached[1] != profiles:
                raise ValueError("本机报账人或条目已变化，请重新预览账号分配。")
            requested = [{**p, "user_id": str((choices or {}).get(p["id"]) or "")} for p in profiles]
        else:
            requested = profiles
        try:
            result = client.initialize_members(requested, apply=bool(apply), operation_id=cached[2] if apply else "")
        except hub_sync.HubError as exc:
            if exc.status == 404:
                raise ValueError("团队服务器尚未支持报账人账号初始化，请先升级服务端。") from exc
            raise
        if apply:
            with self._api_lock:
                cur_cfg = self._hub_config()
                if (
                    self._hub_client() is not client
                    or str(cur_cfg.get("server_url") or "") != snap_url
                    or str(cur_cfg.get("user_id") or "") != snap_uid
                    or self._hub_sync_manager()._account_epoch != epoch
                ):
                    raise ValueError("共享区账号已切换，请使用原管理员账号重新查看结果。")
                self._hub_save_member_codes(result["profiles"], server_url=snap_url, user_id=snap_uid)
                for row in result["profiles"]:
                    pid = str(row.get("id") or "")
                    uid = str(row.get("user_id") or "")
                    if row.get("unbound"):
                        hub_sync.delete_member_link(self.db.conn, pid, snap_url)
                    elif uid and uid not in ("new", "skip", "unbind"):
                        self.db.conn.execute(
                            "DELETE FROM hub_member_links WHERE server_url = ? AND user_id = ? AND profile_id <> ?",
                            (snap_url, uid, pid),
                        )
                        hub_sync.upsert_member_link(
                            self.db.conn,
                            profile_id=pid,
                            server_url=snap_url,
                            user_id=uid,
                            user_name=str(row.get("name") or ""),
                            reviewer=str(row.get("reviewer") or ""),
                        )
                self.db.conn.commit()
                self._hub_member_preview = None
                self._hub_pull_cache = None
                self._hub_push_plan = None
            # Ownership revisions must be pulled, rather than patched into local links.
            self._hub_sync_manager().bump_generation()
        else:
            self._hub_member_preview = (client, profiles, uuid4().hex)
        return result

    @_bridge
    def hub_preview_roster_sync(self):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            if cfg.get("role") != "admin":
                raise ValueError("仅管理员可以同步团队成员到本机报账人。")
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch

        users = client.list_users()
        raw_bindings_info = client.list_member_bindings()
        supports_bindings = raw_bindings_info is not None
        bindings_info = raw_bindings_info or {"bindings": [], "conflicts": [], "unbound": []}

        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新打开成员同步。")
            local_profiles = self.profiles.list()
            local_links = hub_sync.list_member_links(self.db.conn, snap_url)

        known_user_ids = {str(u["id"]) for u in users}
        stale_links = [lnk for lnk in local_links.values() if lnk["user_id"] not in known_user_ids]
        local_links = {pid: lnk for pid, lnk in local_links.items() if lnk["user_id"] in known_user_ids}
        profile_by_id = {p["id"]: p for p in local_profiles}
        link_by_uid = {lnk["user_id"]: lnk for lnk in local_links.values()}
        server_binding_by_uid: dict[str, list[str]] = {}
        server_binding_by_pid: dict[str, str] = {}
        for item in bindings_info.get("bindings") or []:
            pid, uid = str(item.get("profile_id") or ""), str(item.get("user_id") or "")
            if pid and uid:
                server_binding_by_pid[pid] = uid
            if pid in profile_by_id and uid:
                server_binding_by_uid.setdefault(uid, []).append(pid)
        conflict_pids = {str(c.get("profile_id") or "") for c in (bindings_info.get("conflicts") or [])}
        unbound_pids = {
            str(item.get("profile_id") or "")
            for item in (bindings_info.get("unbound") or [])
            if isinstance(item, dict) and item.get("profile_id")
        }

        # Include all members + any bound admin so renames/disablements propagate cleanly.
        target_users = [u for u in users if u.get("role") == "member" or u.get("id") in link_by_uid]
        name_counts: dict[str, int] = {}
        for u in target_users:
            if not u.get("disabled"):
                uname = str(u.get("name") or "").strip()
                name_counts[uname] = name_counts.get(uname, 0) + 1

        unbound_profiles = [p for p in local_profiles if p["id"] not in local_links]
        rows = []
        for u in target_users:
            uid = str(u["id"])
            uname = str(u.get("name") or "").strip()
            urev = str(u.get("reviewer") or "").strip()
            disabled = bool(u.get("disabled"))
            bound_link = link_by_uid.get(uid)
            bound_profile = profile_by_id.get(bound_link["profile_id"]) if bound_link else None
            pid_bound = bound_profile["id"] if bound_profile else ""
            same_name_local = [p for p in unbound_profiles if str(p.get("name") or "").strip() == uname]
            srv_pids = [pid for pid in server_binding_by_uid.get(uid, []) if pid not in local_links]
            server_unbound_conflict = bool(pid_bound and pid_bound in unbound_pids)
            server_rebound_conflict = bool(
                pid_bound and pid_bound in server_binding_by_pid and server_binding_by_pid[pid_bound] != uid
            )
            has_conflict = (
                server_unbound_conflict
                or server_rebound_conflict
                or any(pid in conflict_pids for pid in ([pid_bound] if pid_bound else []) + srv_pids)
            )
            conflict_reason = ""

            if has_conflict:
                action = "conflict"
                choice = ""
                if server_unbound_conflict:
                    conflict_reason = "该本机报账人在服务端已被其他管理员解除关联，请确认解除本机关联或重新绑定。"
                elif server_rebound_conflict:
                    conflict_reason = "该本机报账人在服务端已关联其他成员账号，请手动确认或解除关联。"
                else:
                    conflict_reason = "服务端存在多管理员历史映射冲突，请手动选择对应本机报账人。"
            elif bound_profile is not None:
                changed = (
                    bound_profile["name"] != uname
                    or str(bound_profile.get("reviewer") or "").strip() != urev
                )
                if disabled:
                    action = "disabled"
                    choice = "update" if changed else "keep"
                elif changed:
                    action = "update"
                    choice = "update"
                else:
                    action = "unchanged"
                    choice = "keep"
            elif disabled:
                action = "skip_disabled"
                choice = "skip"
            elif len(srv_pids) == 1 and name_counts.get(uname, 0) <= 1:
                action = "bind"
                choice = f"bind:{srv_pids[0]}"
            elif len(srv_pids) > 1 or name_counts.get(uname, 0) > 1 or len(same_name_local) > 1:
                action = "conflict"
                choice = ""
                conflict_reason = (
                    "存在同名团队成员或多名同姓名的本机报账人，请手动确认。"
                )
            elif len(same_name_local) == 1:
                action = "bind"
                choice = f"bind:{same_name_local[0]['id']}"
            else:
                action = "create"
                choice = "create"

            rows.append({
                "user": u,
                "bound_profile": bound_profile,
                "action": action,
                "choice": choice,
                "conflict_reason": conflict_reason,
                "local_candidates": unbound_profiles,
            })

        token_id = uuid4().hex
        self._hub_roster_preview = {
            "id": token_id,
            "client": client,
            "server_url": snap_url,
            "user_id": snap_uid,
            "epoch": epoch,
            "supports_bindings": supports_bindings,
            "rows": rows,
            "users_by_id": {str(u["id"]): u for u in target_users},
            "known_user_ids": known_user_ids,
            "stale_links": stale_links,
        }
        return {
            "preview_id": token_id,
            "rows": rows,
            "local_profiles": local_profiles,
            "supports_bindings": supports_bindings,
            "stale_profiles": [profile_by_id[lnk["profile_id"]] for lnk in stale_links if lnk["profile_id"] in profile_by_id],
        }

    @_bridge
    def hub_apply_roster_sync(self, choices: dict | None = None, preview_id: str = ""):
        cached = getattr(self, "_hub_roster_preview", None)
        if not cached or (preview_id and cached["id"] != preview_id):
            raise ValueError("成员同步预览已过期，请重新打开预览。")
        client = cached["client"]
        snap_url = cached["server_url"]
        snap_uid = cached["user_id"]
        epoch = cached["epoch"]
        supports_bindings = bool(cached.get("supports_bindings", True))
        choice_map = dict(choices or {})

        # Validate selections and build remote binding mutations before touching local DB.
        selected_bind_pids: set[str] = set()
        actions: list[tuple[dict, str, str]] = []
        server_bindings_to_save: list[dict] = []
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，已取消同步本机报账人。")
            for row in cached["rows"]:
                u = row["user"]
                uid = str(u["id"])
                uname = str(u.get("name") or "").strip()
                disabled = bool(u.get("disabled"))
                bound_prof = row.get("bound_profile")
                sel = str(choice_map.get(uid, row.get("choice") or "")).strip()
                if not sel:
                    raise ValueError(f"成员「{u['name']}」存在同名或关联冲突，请先明确选择处理方式。")
                if sel not in ("skip", "keep", "unbind", "update", "create") and not sel.startswith("bind:"):
                    raise ValueError("无效的成员同步操作。")
                if disabled and (sel == "create" or sel.startswith("bind:")):
                    raise ValueError(f"成员「{uname}」已停用，不能新建或关联为当前报账人。")
                if sel == "update" and not bound_prof:
                    raise ValueError(f"成员「{uname}」尚未绑定本机报账人。")
                if sel == "create" and bound_prof:
                    raise ValueError(f"成员「{uname}」已关联本机报账人，无需重复新建。")
                new_pid = ""
                if sel == "create":
                    new_pid = uuid4().hex
                    server_bindings_to_save.append({"profile_id": new_pid, "user_id": uid})
                elif sel == "unbind" and bound_prof:
                    server_bindings_to_save.append({"profile_id": bound_prof["id"], "user_id": ""})
                elif sel in ("update", "keep") and bound_prof and row.get("action") == "conflict":
                    server_bindings_to_save.append({"profile_id": bound_prof["id"], "user_id": uid})
                elif sel.startswith("bind:"):
                    pid = sel[5:]
                    if not pid or pid in selected_bind_pids:
                        raise ValueError("不能将两位团队成员绑定到同一个本机报账人。")
                    prof = self.profiles.get(pid)
                    if not prof:
                        raise ValueError("所选本机报账人不存在，请重新预览。")
                    existing_other = hub_sync.get_member_link_by_profile(self.db.conn, pid, snap_url)
                    if (existing_other and existing_other["user_id"] != uid
                            and existing_other["user_id"] in cached.get("known_user_ids", cached["users_by_id"])):
                        raise ValueError(f"本机报账人「{prof['name']}」已关联其他共享账号，请先解除关联。")
                    selected_bind_pids.add(pid)
                    server_bindings_to_save.append({"profile_id": pid, "user_id": uid})
                actions.append((row, sel, new_pid))

        # Confirm remote member bindings first so old servers or remote rejections never leave local half-committed.
        if server_bindings_to_save:
            if not supports_bindings:
                raise ValueError("团队服务器版本较旧，尚未支持统一成员映射同步，请先升级服务端（本机未做修改）。")
            sync_res = client.save_member_bindings(server_bindings_to_save, force=True)
            if sync_res is None:
                raise ValueError("团队服务器版本较旧，尚未支持统一成员映射同步，请先升级服务端（本机未做修改）。")

        created_count = updated_count = bound_count = unbound_count = 0
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，已取消同步本机报账人。")
            with self.db.transaction():
                for stale in cached.get("stale_links", []):
                    self.db.conn.execute(
                        "DELETE FROM hub_member_links WHERE profile_id = ? AND server_url = ? AND user_id = ?",
                        (stale["profile_id"], snap_url, stale["user_id"]),
                    )
                    unbound_count += 1
                for row, sel, new_pid in actions:
                    u = row["user"]
                    uid = str(u["id"])
                    uname = str(u.get("name") or "").strip()
                    urev = str(u.get("reviewer") or "").strip()
                    disabled = bool(u.get("disabled"))
                    bound_prof = row.get("bound_profile")
                    if sel in ("skip", "keep"):
                        if bound_prof and sel == "keep":
                            hub_sync.upsert_member_link(
                                self.db.conn,
                                profile_id=bound_prof["id"],
                                server_url=snap_url,
                                user_id=uid,
                                user_name=uname,
                                reviewer=urev,
                                role=str(u.get("role") or "member"),
                                disabled=disabled,
                            )
                        continue
                    if sel == "unbind":
                        if bound_prof:
                            hub_sync.delete_member_link(self.db.conn, bound_prof["id"], snap_url)
                            unbound_count += 1
                        continue
                    if sel == "update":
                        self.db.conn.execute(
                            "UPDATE profiles SET name = ?, reviewer = ? WHERE id = ?",
                            (uname, urev, bound_prof["id"]),
                        )
                        hub_sync.upsert_member_link(
                            self.db.conn,
                            profile_id=bound_prof["id"],
                            server_url=snap_url,
                            user_id=uid,
                            user_name=uname,
                            reviewer=urev,
                            role=str(u.get("role") or "member"),
                            disabled=disabled,
                        )
                        for erow in self.db.conn.execute(
                            "SELECT id FROM entries WHERE profile_id = ?", (bound_prof["id"],)
                        ).fetchall():
                            self.entries.recompute_status(erow["id"], commit=False)
                        updated_count += 1
                        continue
                    if sel == "create":
                        has_any = self.db.conn.execute("SELECT 1 FROM profiles LIMIT 1").fetchone() is not None
                        is_def = 0 if has_any else 1
                        self.db.conn.execute(
                            """INSERT INTO profiles(id, name, reviewer, is_default, created_at)
                               VALUES(?,?,?,?,?)""",
                            (new_pid, uname, urev, is_def, datetime.now().isoformat(timespec="seconds")),
                        )
                        if self.db.conn.execute("SELECT COUNT(*) FROM profiles").fetchone()[0] >= 2:
                            self.db.conn.execute(
                                """INSERT INTO meta(key, value) VALUES('tidoc.multiClaimantMode', '1')
                                   ON CONFLICT(key) DO UPDATE SET value = excluded.value"""
                            )
                        hub_sync.upsert_member_link(
                            self.db.conn,
                            profile_id=new_pid,
                            server_url=snap_url,
                            user_id=uid,
                            user_name=uname,
                            reviewer=urev,
                            role=str(u.get("role") or "member"),
                            disabled=disabled,
                        )
                        created_count += 1
                        continue
                    if sel.startswith("bind:"):
                        pid = sel[5:]
                        self.db.conn.execute(
                            "DELETE FROM hub_member_links WHERE server_url = ? AND user_id = ? AND profile_id <> ?",
                            (snap_url, uid, pid),
                        )
                        self.db.conn.execute(
                            "UPDATE profiles SET name = ?, reviewer = ? WHERE id = ?",
                            (uname, urev, pid),
                        )
                        hub_sync.upsert_member_link(
                            self.db.conn,
                            profile_id=pid,
                            server_url=snap_url,
                            user_id=uid,
                            user_name=uname,
                            reviewer=urev,
                            role=str(u.get("role") or "member"),
                            disabled=disabled,
                        )
                        for erow in self.db.conn.execute(
                            "SELECT id FROM entries WHERE profile_id = ?", (pid,)
                        ).fetchall():
                            self.entries.recompute_status(erow["id"], commit=False)
                        bound_count += 1
                        continue
            self._hub_roster_preview = None

        return {
            "created": created_count,
            "updated": updated_count,
            "bound": bound_count,
            "unbound": unbound_count,
        }

    @_bridge
    def hub_reset_member_code(self, user_id: str):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        result = client.reset_member_code(user_id)
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请使用原管理员账号重置登录码。")
            self._hub_save_member_codes([{
                "user_id": user_id,
                "login_code": result["login_code"],
                "login_code_version": result["user"]["login_code_version"],
            }], server_url=snap_url, user_id=snap_uid)
            new_tok = result.pop("token", None)
            if new_tok and user_id == snap_uid:
                old_transport = getattr(self, "_hub_transport", None)
                self._hub_transport = None
                self._save_hub_token(new_tok)
                if old_transport is not None:
                    old_transport.close()
        return result

    @_bridge
    def hub_export_member_accounts(self):
        from .services.export_names import export_path
        from .services.exports import write_xlsx

        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        users = self._hub_fetch_member_accounts(client, snap_url, snap_uid)
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新导出账号表格。")
            codes = self._hub_read_member_codes(snap_url, snap_uid) if cur_cfg.get("role") == "admin" else {}
        rows, missing = [], 0
        for user in users:
            saved = codes.get(user["id"], {})
            if not isinstance(saved, dict):
                saved = {}
            code = (user.get("login_code") or "") if "login_code" in user else (
                saved.get("login_code", "") if saved.get("version") == user.get("login_code_version") else "")
            if user.get("disabled"):
                note = "账号已停用"
            elif code:
                note = ""
            elif user.get("role") == "admin" and not user.get("has_login_code"):
                note = "可使用管理员令牌，或按需生成管理员登录码"
            elif not user.get("has_login_code"):
                missing += 1
                note = "尚未生成个人登录码，可在成员管理中生成"
            else:
                missing += 1
                note = "旧版登录码尚未补存；可在原管理员电脑打开成员列表补存，或重置登录码"
            rows.append({
                "entry": {"invoice": {}, "claimant": {}, "title": {}},
                "name": user["name"],
                "role": "管理员" if user.get("role") == "admin" else "队员",
                "status": "已停用" if user.get("disabled") else "启用",
                "reviewer": user.get("reviewer") or "",
                "member_id": user["id"],
                "code": code,
                "server": client.base_url,
                "note": note,
            })
        if not rows:
            raise ValueError("尚无可导出的团队账号，请先初始化报账人账号。")
        columns = [{"id": key, "source": "row." + key, "label": label, "width": width} for key, label, width in (
            ("name", "姓名", 16), ("role", "角色", 10), ("status", "状态", 10),
            ("reviewer", "对应审核人", 16), ("code", "个人登录码", 30),
            ("server", "服务器地址", 44), ("member_id", "固定账号编号", 36), ("note", "说明", 62))]
        filename = "共享区成员账号_" + datetime.now().strftime("%Y%m%d_%H%M%S_%f")
        path = export_path(self.data_root.exports_dir, filename, ".xlsx")
        write_xlsx({"rows": rows}, {"columns": columns, "xlsx": {"totals": False, "filter": True, "freeze_header": True}}, path)
        return {"path": str(path), "count": len(rows), "missing_codes": missing}

    @_bridge
    def hub_join(self, server_url: str, invite_code: str, name: str = "", reviewer: str = ""):
        url = hub_sync.normalize_server_url(server_url)
        client = hub_sync.HubClient(url)
        display_name = str(name or "").strip()
        display_reviewer = str(reviewer or "").strip()
        if not display_name:
            with self._api_lock:
                default_profile = self.profiles.get_default()
            if default_profile:
                display_name = str(default_profile.get("name") or "").strip()
                display_reviewer = display_reviewer or str(default_profile.get("reviewer") or "").strip()
        if not display_name:
            raise ValueError("请填写姓名后再加入共享区。")
        device_name = ""
        try:
            device_name = socket.gethostname()
        except OSError:
            pass
        res = client.join(invite_code, display_name, display_reviewer, device_name)
        user = res["user"]
        token = str(res["token"])
        with self._api_lock:
            self._hub_pull_cache = None
            self._hub_push_plan = None
            old_transport = getattr(self, "_hub_transport", None)
            self._hub_transport = None
            self._save_hub_token(token)
            self._save_hub_config({
                "server_url": url,
                "user_id": user.get("id", ""),
                "name": user.get("name", display_name),
                "reviewer": user.get("reviewer", display_reviewer),
                "role": user.get("role", "member"),
                "last_space_id": "",
            })
            self._hub_sync_manager().on_account_changed(self.db.conn, url, str(user.get("id", "")))
        if old_transport is not None:
            old_transport.close()
        return {"hub": self._hub_public_state(), "message": f"已加入共享区（{user.get('name')}）。"}

    @_bridge
    def hub_connect_token(self, server_url: str, token: str):
        """供首次初始化的管理员直接凭 CLI 生成的一次性令牌接入共享区。"""
        url = hub_sync.normalize_server_url(server_url)
        tok = str(token or "").strip()
        if not tok:
            raise ValueError("请填写访问令牌。")
        client = hub_sync.HubClient(url, tok)
        try:
            res = client.me()
        finally:
            client.close()
        user = res["user"]
        with self._api_lock:
            self._hub_pull_cache = None
            self._hub_push_plan = None
            old_transport = getattr(self, "_hub_transport", None)
            self._hub_transport = None
            self._save_hub_token(tok)
            self._save_hub_config({
                "server_url": url,
                "user_id": user.get("id", ""),
                "name": user.get("name", ""),
                "reviewer": user.get("reviewer", ""),
                "role": user.get("role", "member"),
                "last_space_id": "",
            })
            self._hub_sync_manager().on_account_changed(self.db.conn, url, str(user.get("id", "")))
        if old_transport is not None:
            old_transport.close()
        return {"hub": self._hub_public_state(), "message": f"已连接到共享区（{user.get('name')}）。"}

    @_bridge
    def hub_refresh_me(self):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        res = client.me()
        with self._api_lock:
            cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cfg.get("server_url") or "") != snap_url
                or str(cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新验证连接。")
            synced = hub_sync.apply_remote_user_to_hub_config(
                self.db.conn, res["user"], expected_url=snap_url, expected_uid=snap_uid, commit=True,
            )
        return {
            "hub": self._hub_public_state(),
            "name_changed": synced["name_changed"],
            "old_name": synced["old_name"],
            "new_name": synced["new_name"],
            "role_changed": synced["role_changed"],
        }

    @_guard
    def hub_disconnect(self):
        self._hub_pull_cache = None
        self._hub_push_plan = None
        transport = getattr(self, "_hub_transport", None)
        self._hub_transport = None
        if transport is not None:
            transport.close()
        self._save_hub_token("")
        self._save_hub_config({})
        self._hub_sync_manager().on_disconnected(self.db.conn)
        return {"hub": self._hub_public_state(), "message": "已断开共享区连接（本机数据不受影响）。"}

    @_bridge
    def hub_list_spaces(self, include_archived: bool = False):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        spaces = client.list_spaces(include_archived=bool(include_archived))
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新加载共享批次。")
            hub_sync.apply_remote_user_to_hub_config(
                self.db.conn, client.last_current_user,
                expected_url=snap_url, expected_uid=snap_uid, commit=True,
            )
        return {"spaces": spaces, "hub": self._hub_public_state()}

    @_bridge
    def hub_list_space_entries(self, space_id: str):
        result = self._hub_client().list_space_entries(space_id, include_withdrawn=False, summary=True)
        rows = []
        for entry in result.get("entries", []):
            # Older servers ignore the summary parameter and return the existing full shape.
            payload = entry.get("payload") or entry
            rows.append({
                "invoice_no": entry.get("invoice_no") or payload.get("invoice_no") or "",
                "seller": payload.get("seller") or "",
                "title": payload.get("title") or "",
                "total": payload.get("total", ""),
                "owner_name": entry.get("owner_name") or "",
                "review_state": entry.get("review_state") or "",
                "review_note": entry.get("review_note") or "",
            })
        return {"entries": rows}

    @_bridge
    def hub_create_space(self, name: str, description: str = ""):
        client = self._hub_client()
        space = client.create_space(name, description)
        return {"space": space}

    @_bridge
    def hub_update_space(self, space_id: str, fields: dict | None = None):
        client = self._hub_client()
        space = client.update_space(space_id, **(fields or {}))
        return {"space": space}

    @_bridge
    def hub_list_invites(self):
        client = self._hub_client()
        return {"invites": client.list_invites()}

    @_bridge
    def hub_create_invite(self, role: str = "member", max_uses: int = 20, expires_days: int = 30, note: str = ""):
        client = self._hub_client()
        return {"invite": client.create_invite(role=role, max_uses=max_uses, expires_days=expires_days, note=note)}

    @_bridge
    def hub_revoke_invite(self, code: str):
        client = self._hub_client()
        client.revoke_invite(code)
        return {"revoked": True}

    def _hub_fetch_member_accounts(self, client, server_url, user_id):
        users = client.list_users(include_login_codes=True)
        with self._api_lock:
            cfg = self._hub_config()
            if (self._hub_client() is not client or cfg.get("role") != "admin"
                    or str(cfg.get("server_url") or "") != server_url
                    or str(cfg.get("user_id") or "") != user_id):
                raise ValueError("共享区账号已切换，请重新加载成员列表。")
            codes = self._hub_read_member_codes(server_url, user_id)
        # Presence of login_code signals a server supporting cross-device code storage.
        legacy = []
        for user in users:
            saved = codes.get(user["id"], {})
            if not isinstance(saved, dict):
                continue
            if ("login_code" in user and not user["login_code"] and user.get("has_login_code")
                    and saved.get("login_code") and saved.get("version") == user.get("login_code_version")):
                legacy.append({"user_id": user["id"], "login_code": saved["login_code"],
                               "login_code_version": saved["version"]})
        if legacy:
            for start in range(0, len(legacy), 1000):
                client.store_member_codes(legacy[start:start + 1000])
            # Re-read so a concurrent reset cannot be replaced by an older cached code.
            users = client.list_users(include_login_codes=True)
        return users

    @_bridge
    def hub_list_users(self):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        users = self._hub_fetch_member_accounts(client, snap_url, snap_uid)
        try:
            supports_delete = client.supports_member_delete() if hasattr(client, "supports_member_delete") else False
        except hub_sync.HubError:
            supports_delete = bool(getattr(client, "_supports_member_delete", False))
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新加载成员列表。")
            is_admin = str(cur_cfg.get("role") or "") == "admin"
            codes = self._hub_read_member_codes(snap_url, snap_uid) if is_admin else {}
        enriched = []
        for u in users:
            item = dict(u)
            uid = str(item.get("id") or "")
            has_code = bool(item.get("has_login_code"))
            srv_ver = str(item.get("login_code_version") or "")
            saved = codes.get(uid) if (is_admin and isinstance(codes, dict)) else None
            saved_code = str(saved.get("login_code") or "") if isinstance(saved, dict) else ""
            saved_ver = str(saved.get("version") or "") if isinstance(saved, dict) else ""
            has_server_storage = "login_code" in item
            server_code = str(item.pop("login_code", "") or "") if is_admin else ""
            if is_admin and has_code and server_code:
                item["local_login_code"] = server_code
                item["local_login_code_status"] = "available"
            elif is_admin and not has_server_storage and has_code and srv_ver and saved_code and saved_ver == srv_ver:
                item["local_login_code"] = saved_code
                item["local_login_code_status"] = "available"
            elif not has_code:
                item["local_login_code"] = ""
                item["local_login_code_status"] = "not_generated"
            elif is_admin and saved_code:
                item["local_login_code"] = ""
                item["local_login_code_status"] = "stale"
            else:
                item["local_login_code"] = ""
                item["local_login_code_status"] = "missing_local"
            enriched.append(item)
        return {"users": enriched, "supports_user_delete": bool(supports_delete),
                "supports_shared_login_codes": all("login_code" in user for user in users)}

    @_bridge
    def hub_update_user(self, user_id: str, fields: dict | None = None):
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        res = client.update_user_with_meta(user_id, **(fields or {}))
        updated = res["user"]
        hub_state = None
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is client
                and str(cur_cfg.get("server_url") or "") == snap_url
                and str(cur_cfg.get("user_id") or "") == snap_uid
                and self._hub_sync_manager()._account_epoch == epoch
            ):
                if user_id == snap_uid:
                    cur_cfg["name"] = str(updated.get("name") or cur_cfg.get("name") or "")
                    cur_cfg["reviewer"] = str(updated.get("reviewer") or "")
                    self._save_hub_config(cur_cfg)
                    hub_state = self._hub_public_state()
                if res.get("credentials_revoked"):
                    self._hub_remove_member_code(user_id, server_url=snap_url, user_id=snap_uid)
                lnk = hub_sync.get_member_link_by_user(self.db.conn, snap_url, user_id)
                if lnk:
                    hub_sync.upsert_member_link(
                        self.db.conn,
                        profile_id=lnk["profile_id"],
                        server_url=snap_url,
                        user_id=user_id,
                        user_name=str(updated.get("name") or ""),
                        reviewer=str(updated.get("reviewer") or ""),
                        role=str(updated.get("role") or "member"),
                        disabled=bool(updated.get("disabled")),
                    )
                    self.db.conn.commit()
        result = {"user": updated, "credentials_revoked": bool(res.get("credentials_revoked"))}
        if hub_state is not None:
            result["hub"] = hub_state
        return result

    @_bridge
    def hub_delete_user(self, user_id: str):
        uid = str(user_id or "").strip()
        if not uid:
            raise ValueError("缺少成员账号标识。")
        client = self._hub_client()
        with self._api_lock:
            cfg = self._hub_config()
            if cfg.get("role") != "admin":
                raise ValueError("仅管理员可以删除成员账号。")
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        res = client.delete_user(uid)
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，已取消清理当前账号的本地缓存。")
            self._hub_remove_member_code(uid, server_url=snap_url, user_id=snap_uid)
            self.db.conn.execute(
                "DELETE FROM hub_member_links WHERE server_url = ? AND user_id = ?",
                (snap_url, uid),
            )
            self.db.conn.commit()
            self._hub_roster_preview = None
            self._hub_member_preview = None
        return {"deleted": True, "user_id": uid, "name": str(res.get("name") or "")}

    @_guard
    def hub_prepare_push(self, space_id: str, entry_ids: list[str]):
        client = self._hub_client()
        remote_ids = set()
        for entry_id in dict.fromkeys(entry_ids):
            link = hub_sync.get_hub_link(self.db.conn, entry_id)
            if link and link["server_url"] == client.base_url and link["space_id"] == space_id:
                remote_ids.add(link["remote_entry_id"])
        states = client.upload_state(space_id, sorted(remote_ids)) if remote_ids else None
        plan_id = uuid4().hex
        self._hub_push_plan = (plan_id, client, space_id, states)
        return {"plan_id": plan_id}

    @_guard
    def hub_push_entries(self, space_id: str, entry_ids: list[str], space_name: str = "", plan_id: str = ""):
        if self.batches.reimbursed_batches_of_entries(list(entry_ids or [])):
            raise ValueError("该共享批次已报销封口，无法上传或修改条目；如需调整请先撤回已报销。")
        client = self._hub_client()
        cfg = self._hub_config()
        cur_url = str(cfg.get("server_url") or "")
        cur_uid = str(cfg.get("user_id") or "")
        links, _ = _read_batch_links(self.db.conn)
        for bid, rec in links.items():
            if (
                rec.get("server_url") == cur_url
                and rec.get("user_id") == cur_uid
                and rec.get("space_id") == space_id
                and self.batches.is_reimbursed(bid)
            ):
                raise ValueError("该共享批次已报销封口，无法上传或修改条目；如需调整请先撤回已报销。")
        states = None
        if plan_id:
            plan = getattr(self, "_hub_push_plan", None)
            if not plan or plan[:3] != (plan_id, client, space_id):
                raise ValueError("上传检查已过期，请重试。")
            states = plan[3]
        result = hub_sync.push_entries(
            client,
            self.entries,
            self.attachments,
            space_id,
            entry_ids,
            space_name=space_name,
            adapter_service=self.adapters,
            upload_state=states,
        )
        cfg = self._hub_config()
        if space_id and cfg.get("last_space_id") != space_id:
            cfg["last_space_id"] = space_id
            self._save_hub_config(cfg)
        self._hub_sync_manager().on_manual_push_applied(
            self.entries,
            self.attachments,
            self.adapters,
            client.base_url,
            str(cfg.get("user_id") or ""),
            space_id,
            result.get("pushed") or [],
        )
        return result

    @_review_bridge
    def hub_preview_pull(self, space_id: str, scheme_id: str | None = None):
        with self._api_lock:
            client = self._hub_client()
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
        norm_scheme = str(scheme_id or "").strip() or None
        remote_listing = client.list_space_entries(space_id, include_withdrawn=True)
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                getattr(self, "_hub_transport", None) is not client
                or not self._hub_token()
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号已切换，请重新打开拉取预览。")
            preview = hub_sync.preview_pull(
                client,
                self.entries,
                space_id,
                adapter_service=self.adapters,
                target_scheme_id=norm_scheme,
                remote_listing=remote_listing,
            )
            if space_id and cur_cfg.get("last_space_id") != space_id:
                cur_cfg["last_space_id"] = space_id
                self._save_hub_config(cur_cfg)
            self._hub_pull_cache = {
                "client": client,
                "server_url": client.base_url,
                "user_id": snap_uid,
                "epoch": epoch,
                "space_id": space_id,
                "scheme_id": norm_scheme,
                "preview": preview,
            }
            return preview

    @_review_bridge
    def hub_apply_pull(self, space_id: str, profile_id: str = "", options: dict | None = None):
        with self._api_lock:
            client = self._hub_client()
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            mgr = self._hub_sync_manager()
            epoch = mgr._account_epoch
            pid = str(profile_id or "").strip()
            if not pid:
                default_profile = self.profiles.get_default()
                pid = default_profile["id"] if default_profile else ""
            cached = getattr(self, "_hub_pull_cache", None)
            norm_scheme = str((options or {}).get("scheme_id") or "").strip() or None
            cached_preview = (
                cached["preview"]
                if cached
                and ("client" not in cached or cached.get("client") is client)
                and cached.get("server_url") == snap_url
                and ("user_id" not in cached or cached.get("user_id") == snap_uid)
                and ("epoch" not in cached or cached.get("epoch") == epoch)
                and cached.get("space_id") == space_id
                and (norm_scheme is None or cached.get("scheme_id") in (None, norm_scheme))
                else None
            )

        def cancel_check() -> bool:
            if getattr(client, "_closed", None) is not None and client._closed.is_set():
                return True
            with mgr._lock:
                return mgr._account_epoch != epoch

        def context_guard(_conn=None) -> None:
            cur_cfg = self._hub_config()
            if (
                getattr(self, "_hub_transport", None) is not client
                or not self._hub_token()
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or mgr._account_epoch != epoch
            ):
                raise hub_sync.HubError("共享区账号状态已变更，已取消写入本机数据，请重新核对。", code="cancelled")

        result = hub_sync.apply_pull(
            client,
            self.entries,
            self.attachments,
            space_id,
            pid,
            options=options,
            preview=cached_preview,
            adapter_service=self.adapters,
            cancel_check=cancel_check,
            on_before_commit=context_guard,
            local_lock=self._api_lock,
        )
        with self._api_lock:
            for entry_id in list(dict.fromkeys((result.get("entry_ids") or []) + (result.get("updated_entry_ids") or []))):
                self._refresh_payment_ai_check(entry_id)
            cur_cfg = self._hub_config()
            if (
                getattr(self, "_hub_transport", None) is client
                and self._hub_token()
                and str(cur_cfg.get("server_url") or "") == snap_url
                and str(cur_cfg.get("user_id") or "") == snap_uid
                and mgr._account_epoch == epoch
            ):
                self._hub_pull_cache = None
                mgr.on_manual_pull_applied(
                    self.entries,
                    self.attachments,
                    self.adapters,
                    client.base_url,
                    str(cur_cfg.get("user_id") or ""),
                    space_id,
                    result,
                )
        return result

    @_review_bridge
    def hub_review_entry(
        self,
        entry_id: str,
        review_state: str,
        review_note: str = "",
        push_local: bool = True,
        submission_id: str = "",
    ):
        client = self._hub_client()
        # Step 1: Read local state & build bundle under _api_lock (no network I/O).
        with self._api_lock:
            if self.batches.reimbursed_batch_of_entry(entry_id):
                raise hub_sync.HubError(
                    "该共享批次已报销封口，无法修改审核状态；如需调整请先撤回已报销。",
                    status=423,
                    code="space_reimbursed",
                )
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            mgr = self._hub_sync_manager()
            epoch = mgr._account_epoch
            links, _ = _read_batch_links(self.db.conn)
            entry_link = hub_sync.get_hub_link(self.db.conn, entry_id) or {}
            entry_sync_state = None
            for rec in links.values():
                if (
                    rec.get("server_url") == snap_url
                    and rec.get("user_id") == snap_uid
                    and rec.get("space_id") == entry_link.get("space_id")
                ):
                    st = (rec.get("entry_sync_states") or {}).get(entry_id)
                    if isinstance(st, dict):
                        entry_sync_state = dict(st)
                        break
            ctx = hub_sync.prepare_review_context(
                self.db.conn,
                self.entries,
                self.attachments,
                client.base_url,
                entry_id,
                push_local=bool(push_local),
                adapter_service=self.adapters,
                entry_sync_state=entry_sync_state,
            )

        # Step 2: Explicit network request outside _api_lock.
        net_res = hub_sync.execute_review_network(
            client,
            ctx,
            review_state=review_state,
            review_note=review_note,
            submission_id=submission_id,
        )

        # Step 3: Re-validate account epoch & commit locally under _api_lock.
        now = datetime.now().isoformat(timespec="seconds")
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号状态已变更，本地视图未更新，请重新核对。")
            result = hub_sync.commit_review_result(
                self.db.conn,
                entry_id,
                client.base_url,
                ctx,
                net_res,
                now,
            )
            self.db.conn.commit()
            lnk = result.get("link") or {}
            precomputed_states = {}
            if ctx.get("push_local") and ctx.get("bundle_digest"):
                # Only cache bundle_digest if local entry didn't change during network I/O.
                try:
                    p2, s2, _b2, prof2, _a2, inv_sha2 = hub_sync._build_hub_entry_bundle(
                        self.entries,
                        self.attachments,
                        entry_id,
                        adapter_service=self.adapters,
                        server_url=client.base_url,
                    )
                    cur_bd = hub_sync._entry_bundle_digest(
                        p2, s2, prof2, str(p2.get("invoice_no") or "").strip(), inv_sha2
                    )
                    if cur_bd == ctx["bundle_digest"]:
                        precomputed_states = {
                            entry_id: {
                                "bundle_digest": cur_bd,
                                "remote_revision": int(lnk.get("remote_revision") or 0),
                            }
                        }
                except hub_sync.HubError:
                    precomputed_states = {}
            if lnk.get("space_id"):
                self._hub_sync_manager().on_manual_push_applied(
                    self.entries,
                    self.attachments,
                    self.adapters,
                    client.base_url,
                    snap_uid,
                    str(lnk["space_id"]),
                    [{
                        "entry_id": entry_id,
                        "remote_entry_id": str(lnk.get("remote_entry_id") or ""),
                        "revision": int(lnk.get("remote_revision") or 0),
                    }],
                    precomputed_sync_states=precomputed_states,
                )
        return {
            "entry": result["entry"],
            "link": result["link"],
            "message": result["message"],
        }

    def _refresh_link_review_state(
        self, client, entry_id: str, link: dict, server_entry: dict, *,
        server_url: str, user_id: str, epoch: int,
    ) -> None:
        """Store the server's review state without adopting its content revision.

        Keeping the old remote_revision means the next automatic sync still refuses to push
        over an unseen revision, while the user sees the real review state and a clear
        lock/permission message instead of a stale "please refresh" loop.
        """
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or not self._hub_token()
                or str(cur_cfg.get("server_url") or "") != server_url
                or str(cur_cfg.get("user_id") or "") != user_id
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                return
            cur = hub_sync.get_hub_link(self.db.conn, entry_id)
            if (
                not cur
                or cur["server_url"] != client.base_url
                or cur["space_id"] != link["space_id"]
                or cur["remote_entry_id"] != link["remote_entry_id"]
                or cur["remote_revision"] != link["remote_revision"]
            ):
                return
            before = (
                str(cur.get("review_state") or ""),
                str(cur.get("review_note") or ""),
                str(cur.get("owner_user_id") or ""),
            )
            after = (
                str(server_entry.get("review_state") or ""),
                str(server_entry.get("review_note") or ""),
                str(server_entry.get("owner_user_id") or ""),
            )
            self.db.conn.execute(
                """UPDATE hub_entry_links
                      SET owner_user_id = ?, owner_name = ?, review_state = ?,
                          review_note = ?, last_synced_at = ?
                    WHERE entry_id = ? AND server_url = ? AND space_id = ? AND remote_entry_id = ?""",
                (
                    after[2], str(server_entry.get("owner_name") or ""), after[0], after[1],
                    datetime.now().isoformat(timespec="seconds"),
                    entry_id, client.base_url, link["space_id"], link["remote_entry_id"],
                ),
            )
            self.db.conn.commit()
            if after != before:
                self._hub_sync_manager().bump_generation()

    def _withdraw_remote_entry(
        self, client, entry_id: str, link: dict, *,
        server_url: str, user_id: str, epoch: int,
    ) -> dict:
        """Refresh visible review information on failure without withdrawing unseen changes."""
        try:
            return client.withdraw_entry(
                link["space_id"],
                link["remote_entry_id"],
                base_revision=int(link["remote_revision"] or 0),
            )
        except hub_sync.HubError as exc:
            payload = exc.payload if isinstance(exc.payload, dict) else {}
            server_entry = payload.get("server_entry")
            if exc.code == "entry_locked" and not isinstance(server_entry, dict):
                try:
                    server_entry = client.get_space_entry(link["space_id"], link["remote_entry_id"])
                except hub_sync.HubError:
                    server_entry = None
            if isinstance(server_entry, dict):
                self._refresh_link_review_state(
                    client, entry_id, link, server_entry,
                    server_url=server_url, user_id=user_id, epoch=epoch,
                )
            if exc.code == "revision_conflict":
                raise hub_sync.HubError(
                    "共享条目已变化，请先同步原共享批次并核对，再撤回或移动。",
                    status=exc.status, code=exc.code, payload=payload,
                ) from exc
            raise

    @_review_bridge
    def hub_withdraw_entry(self, entry_id: str):
        client = self._hub_client()
        with self._api_lock:
            if self.batches.reimbursed_batch_of_entry(entry_id):
                raise hub_sync.HubError(
                    "该共享批次已报销封口，无法撤回条目；如需调整请先撤回已报销。",
                    status=423,
                    code="space_reimbursed",
                )
            cfg = self._hub_config()
            snap_url = str(cfg.get("server_url") or "")
            snap_uid = str(cfg.get("user_id") or "")
            epoch = self._hub_sync_manager()._account_epoch
            link = hub_sync.get_hub_link(self.db.conn, entry_id)
            if not link or link["server_url"] != client.base_url or not link["remote_entry_id"]:
                raise hub_sync.HubError("该条目尚未关联到当前共享区。")
        remote_entry = self._withdraw_remote_entry(
            client, entry_id, link,
            server_url=snap_url, user_id=snap_uid, epoch=epoch,
        )
        now = datetime.now().isoformat(timespec="seconds")
        with self._api_lock:
            cur_cfg = self._hub_config()
            if (
                self._hub_client() is not client
                or str(cur_cfg.get("server_url") or "") != snap_url
                or str(cur_cfg.get("user_id") or "") != snap_uid
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号状态已变更，本地视图未更新，请重新核对。")
            updated_link = hub_sync.upsert_hub_link(
                self.db.conn,
                entry_id,
                server_url=client.base_url,
                space_id=link["space_id"],
                space_name=link["space_name"],
                remote_entry=remote_entry,
                synced_at=now,
            )
            self.db.conn.commit()
            if updated_link.get("space_id"):
                self._hub_sync_manager().on_manual_push_applied(
                    self.entries,
                    self.attachments,
                    self.adapters,
                    client.base_url,
                    snap_uid,
                    str(updated_link["space_id"]),
                    [{
                        "entry_id": entry_id,
                        "remote_entry_id": str(updated_link.get("remote_entry_id") or ""),
                        "revision": int(updated_link.get("remote_revision") or 0),
                    }],
                )
            self._hub_sync_manager().on_entry_withdrawn(self.db.conn, client.base_url, snap_uid, entry_id)
        return {
            "entry": remote_entry,
            "link": updated_link,
            "message": "已从共享区撤回该条目（本机数据不受影响）。",
        }

    # ------------------------------------------------------------------ Shared batches & auto-sync
    @_guard
    def hub_batch_links(self):
        return self._hub_sync_manager().batch_links(self.db.conn)

    @_bridge
    def hub_link_batch(self, batch_id: str = "", space_id: str = "", auto_sync: bool = False):
        return self._hub_sync_manager().link_batch(
            self, batch_id=batch_id, space_id=space_id, auto_sync=bool(auto_sync)
        )

    @_guard
    def hub_unlink_batch(self, batch_id: str):
        return self._hub_sync_manager().unlink_batch(self.db.conn, batch_id)

    @_guard
    def hub_set_batch_auto_sync(self, batch_id: str, enabled: bool):
        return self._hub_sync_manager().set_batch_auto_sync(self.db.conn, batch_id, bool(enabled))

    @_guard
    def hub_sync_batch(self, batch_id: str):
        return self._hub_sync_manager().sync_batch(self.db.conn, batch_id)

    @_guard
    def hub_stop_batch_sync(self, batch_id: str):
        return self._hub_sync_manager().stop_batch_sync(self.db.conn, batch_id)

    @_guard
    def hub_batch_sync_report(self, batch_id: str):
        return self._hub_sync_manager().batch_sync_report(self.db.conn, batch_id)

    @_guard
    def hub_detach_other_space_entries(self, batch_id: str):
        return self._hub_sync_manager().detach_other_space_entries(self.db.conn, batch_id)

    @_guard
    def hub_sync_tick(self):
        return self._hub_sync_manager().tick(self.db.conn)

    def _hub_active_batch_link(self, batch_id: str):
        connected, cur_url, cur_uid, _tok, role = _read_hub_credentials(self.db.conn)
        if not connected:
            return None
        links, _ = _read_batch_links(self.db.conn)
        rec = links.get(str(batch_id or "").strip())
        if not rec or rec.get("server_url") != cur_url or rec.get("user_id") != cur_uid:
            return None
        return rec, cur_url, cur_uid, role

    @_guard
    def hub_member_links(self):
        cfg = self._hub_config()
        url = str(cfg.get("server_url") or "").strip()
        if not url or not self._hub_token():
            return {"links": {}}
        return {"links": hub_sync.list_member_links(self.db.conn, url)}

    @_bridge
    def hub_update_batch_reimbursement(
        self,
        batch_id: str,
        stage: str,
        stage_date: str = "",
        note: str = "",
        expected_revision: int | None = None,
        also_archive: bool = False,
        unarchive_if_needed: bool = False,
    ):
        bid = str(batch_id or "").strip()
        next_stage = str(stage or "").strip()
        also_archive_flag = bool(also_archive)
        unarchive_flag = bool(unarchive_if_needed)
        client = self._hub_client()
        with self._api_lock:
            active = self._hub_active_batch_link(bid)
            if active is None:
                raise ValueError("该批次尚未关联当前共享区账号。")
            rec, snap_url, snap_uid, role = active
            if role != "admin":
                raise ValueError("共享批次的报销进度由管理员统一更新，队员只读。")
            batch = self.batches.get(bid)
            if not batch:
                raise ValueError("报账批次不存在。")
            if batch.get("archived") and not (next_stage == "organizing" and unarchive_flag):
                raise ValueError("已归档批次默认只读，请恢复到在办后再更正报销状态。")
            space_id = str(rec.get("space_id") or "")
            rev = int(rec.get("reimbursement_revision") or 0) if expected_revision is None else int(expected_revision)
            epoch = self._hub_sync_manager()._account_epoch

        try:
            space = client.update_space_reimbursement(
                space_id,
                stage=stage,
                stage_date=stage_date,
                note=note,
                expected_revision=rev,
                also_archive=also_archive_flag,
                unarchive_if_needed=unarchive_flag,
            )
        except hub_sync.HubError as exc:
            if exc.status in (404, 405) and exc.code in ("", "not_found", "method_not_allowed"):
                raise ValueError("共享区服务端版本较旧，尚未支持共享报销进度同步，请升级服务端（本机记录未改）。") from exc
            if unarchive_flag and next_stage == "organizing" and exc.status == 423 and exc.code == "space_archived":
                client.update_space(space_id, status="active")
                space = client.update_space_reimbursement(
                    space_id,
                    stage=stage,
                    stage_date=stage_date,
                    note=note,
                    expected_revision=rev,
                )
            else:
                raise

        if also_archive_flag and space.get("reimbursement_stage") == "reimbursed" and space.get("status") != "archived":
            space = client.update_space(space_id, status="archived")

        now = datetime.now().isoformat(timespec="seconds")
        with self._api_lock:
            cur_active = self._hub_active_batch_link(bid)
            if (
                self._hub_client() is not client
                or cur_active is None
                or cur_active[1] != snap_url
                or cur_active[2] != snap_uid
                or str(cur_active[0].get("space_id") or "") != space_id
                or self._hub_sync_manager()._account_epoch != epoch
            ):
                raise ValueError("共享区账号或批次关联已变更，已放弃写入本机状态。")
            with self.db.transaction():
                self.batches.sync_reimbursement_from_hub(
                    bid,
                    stage=str(space.get("reimbursement_stage") or "organizing"),
                    stage_date=str(space.get("reimbursement_date") or ""),
                    note=str(space.get("reimbursement_note") or ""),
                    updated_at=str(space.get("reimbursement_updated_at") or ""),
                    updated_by=str(space.get("reimbursement_updated_by_name") or ""),
                    commit=False,
                )
                links, _ = _read_batch_links(self.db.conn)
                if space.get("status") == "archived":
                    self.db.conn.execute(
                        "UPDATE batches SET archived = 1, updated_at = ? WHERE id = ?",
                        (now, bid),
                    )
                    if bid in links:
                        links[bid]["space_archived"] = True
                        links[bid]["auto_sync"] = False
                elif unarchive_flag and space.get("status") == "active":
                    self.db.conn.execute(
                        "UPDATE batches SET archived = 0, updated_at = ? WHERE id = ?",
                        (now, bid),
                    )
                    if bid in links:
                        links[bid]["space_archived"] = False
                if bid in links:
                    links[bid]["reimbursement_revision"] = int(space.get("reimbursement_revision") or 0)
                    links[bid]["reimbursement_needs_upgrade"] = False
                    _write_batch_links(self.db.conn, links, commit=False)
            self._hub_sync_manager().bump_generation()
            return {"batch": self.batches.get(bid), "space": space}

    @_bridge
    def hub_batch_reimbursement_history(self, batch_id: str):
        bid = str(batch_id or "").strip()
        with self._api_lock:
            batch = self.batches.get(bid)
            if not batch:
                raise ValueError("报账批次不存在。")
            active = self._hub_active_batch_link(bid)
            if active is None:
                return {"history": self.batches.reimbursement_history(bid), "source": "local", "needs_upgrade": False}
        rec, _url, _uid, _role = active
        space_id = str(rec.get("space_id") or "")
        client = self._hub_client()
        res = client.list_space_reimbursement_history(space_id)
        if res is None:
            with self._api_lock:
                local_history = self.batches.reimbursement_history(bid)
            return {
                "history": local_history,
                "source": "local",
                "needs_upgrade": True,
            }
        return {
            "history": list(res.get("history") or []),
            "space": res.get("space"),
            "source": "hub",
            "needs_upgrade": False,
        }
