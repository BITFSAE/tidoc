"""Stable member identities, login codes and administrator profile assignments."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import uuid


def _code_hash(code):
    normalized = str(code or "").upper().replace("-", "").replace(" ", "")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


class MemberAccounts:
    def _init_accounts(self):
        for table, column, definition in (
            ("users", "login_code_hash", "TEXT NOT NULL DEFAULT ''"),
            ("users", "login_code_version", "TEXT NOT NULL DEFAULT ''"),
            ("users", "login_code", "TEXT NOT NULL DEFAULT ''"),
            ("users", "prev_names_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("space_entries", "uploaded_by_user_id", "TEXT NOT NULL DEFAULT ''"),
        ):
            if column not in {r["name"] for r in self.conn.execute(f"PRAGMA table_info({table})")}:
                self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
        self.conn.execute("UPDATE space_entries SET uploaded_by_user_id = owner_user_id WHERE uploaded_by_user_id = ''")
        self.conn.executescript("""
            CREATE TABLE IF NOT EXISTS member_sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_member_sessions_user ON member_sessions(user_id);
            CREATE TABLE IF NOT EXISTS member_profiles (
                admin_user_id TEXT NOT NULL REFERENCES users(id),
                profile_id TEXT NOT NULL,
                user_id TEXT NOT NULL REFERENCES users(id),
                PRIMARY KEY(admin_user_id, profile_id)
            );
            CREATE TABLE IF NOT EXISTS team_profile_links (
                profile_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                updated_by TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_team_profile_links_user ON team_profile_links(user_id);
            CREATE TABLE IF NOT EXISTS team_profile_unbound (
                profile_id TEXT PRIMARY KEY,
                unbound_user_id TEXT NOT NULL DEFAULT '',
                updated_by TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS member_account_operations (
                admin_user_id TEXT NOT NULL REFERENCES users(id),
                operation_id TEXT NOT NULL,
                request_digest TEXT NOT NULL,
                result_json TEXT NOT NULL,
                PRIMARY KEY(admin_user_id, operation_id)
            );
        """)
        self.conn.execute(
            """INSERT OR IGNORE INTO team_profile_links(profile_id, user_id, updated_by, updated_at)
               SELECT mp.profile_id, MIN(mp.user_id), MIN(mp.admin_user_id), ''
                 FROM member_profiles mp
                 JOIN users u ON u.id = mp.user_id
                GROUP BY mp.profile_id
               HAVING COUNT(DISTINCT mp.user_id) = 1"""
        )

    def login_member(self, name, login_code):
        from .db import HubDbError, _now_iso, _token_hash

        clean_name = str(name or "").strip()
        digest = _code_hash(login_code)
        with self._lock, self.conn:
            rows = self.conn.execute(
                "SELECT * FROM users WHERE name = ? AND disabled = 0",
                (clean_name,),
            ).fetchall()
            user = next((r for r in rows if r["login_code_hash"] and hmac.compare_digest(r["login_code_hash"], digest)), None)
            if user is None:
                if clean_name:
                    all_active = self.conn.execute(
                        "SELECT * FROM users WHERE disabled = 0 AND login_code_hash <> ''",
                    ).fetchall()
                    for r in all_active:
                        if hmac.compare_digest(r["login_code_hash"], digest):
                            try:
                                prev_names = json.loads(r["prev_names_json"] or "[]")
                            except (TypeError, ValueError):
                                prev_names = []
                            if isinstance(prev_names, list) and clean_name in prev_names:
                                raise HubDbError(
                                    f"账号显示姓名已更新为「{r['name']}」，请改用新姓名与原登录码登录。",
                                    status=401,
                                    code="name_changed",
                                    extra={"current_name": r["name"]},
                                )
                raise HubDbError("姓名或个人登录码不正确，或账号已停用。", status=401, code="invalid_login")
            token = "th_" + secrets.token_urlsafe(32)
            now = _now_iso()
            self.conn.execute("INSERT INTO member_sessions VALUES(?,?,?)", (_token_hash(token), user["id"], now))
            self.conn.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now, user["id"]))
            return self._public_user(user), token

    def _new_login_code(self, user_id, *, revoke=False):
        from .db import _token_hash

        chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
        raw = "".join(secrets.choice(chars) for _ in range(16))
        code = "TD-" + "-".join(raw[i:i + 4] for i in range(0, 16, 4))
        self.conn.execute("UPDATE users SET login_code_hash = ?, login_code_version = ?, login_code = ? WHERE id = ?", (_code_hash(code), uuid.uuid4().hex, code, user_id))
        if revoke:
            self.conn.execute("DELETE FROM member_sessions WHERE user_id = ?", (user_id,))
            self.conn.execute("UPDATE users SET token_hash = ? WHERE id = ?", (_token_hash(secrets.token_urlsafe(32)), user_id))
        return code

    def store_member_codes(self, actor, codes):
        """Backfill valid legacy codes without resetting credentials or sessions."""
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以保存登录码。", status=403, code="forbidden")
        if not isinstance(codes, list) or len(codes) > 1000 or any(not isinstance(c, dict) for c in codes):
            raise HubDbError("登录码数据格式无效。", code="invalid_codes")
        stored = 0
        with self._lock, self.conn:
            for item in codes:
                uid = str(item.get("user_id") or "")
                code = str(item.get("login_code") or "")
                version = str(item.get("login_code_version") or "")
                row = self.conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                if (row is None or row["login_code"] or not version or not code or len(code) > 100
                        or version != row["login_code_version"]
                        or not hmac.compare_digest(_code_hash(code), row["login_code_hash"])):
                    continue
                changed = self.conn.execute(
                    """UPDATE users SET login_code = ?
                         WHERE id = ? AND login_code_version = ? AND login_code_hash = ? AND login_code = ''""",
                    (code, uid, version, row["login_code_hash"]),
                )
                stored += changed.rowcount
        return {"stored": stored}

    def reset_member_code(self, actor, user_id):
        from .db import HubDbError, _now_iso, _token_hash

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以重置登录码。", status=403, code="forbidden")
        with self._lock, self.conn:
            row = self.conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise HubDbError("账号不存在。", status=404, code="not_found")
            if row["disabled"]:
                raise HubDbError("账号已停用，请先启用后再生成登录码。", status=403, code="member_disabled")
            code = self._new_login_code(user_id, revoke=True)
            result = {"user": self._public_user(self.conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()),
                      "login_code": code}
            if user_id == actor["id"]:
                fresh_token = "th_" + secrets.token_urlsafe(32)
                self.conn.execute("INSERT INTO member_sessions VALUES(?,?,?)", (_token_hash(fresh_token), user_id, _now_iso()))
                result["token"] = fresh_token
            return result

    def _profile_binding_state(self, profile_id: str) -> tuple[str, list[str], bool]:
        if not profile_id:
            return "", [], False
        team_row = self.conn.execute(
            """SELECT t.user_id
                 FROM team_profile_links t
                 JOIN users u ON u.id = t.user_id
                WHERE t.profile_id = ?""",
            (profile_id,),
        ).fetchone()
        if team_row is not None:
            return str(team_row["user_id"]), [], False
        legacy_rows = self.conn.execute(
            """SELECT DISTINCT mp.user_id
                 FROM member_profiles mp
                 JOIN users u ON u.id = mp.user_id
                WHERE mp.profile_id = ?
                ORDER BY mp.user_id""",
            (profile_id,),
        ).fetchall()
        distinct_ids = [str(r["user_id"]) for r in legacy_rows]
        if len(distinct_ids) > 1:
            return "", distinct_ids, True
        if len(distinct_ids) == 1:
            return distinct_ids[0], [], False
        return "", [], False

    def _profile_unbound_state(self, profile_id: str) -> tuple[bool, str]:
        if not profile_id:
            return False, ""
        if self.conn.execute("SELECT 1 FROM team_profile_links WHERE profile_id = ?", (profile_id,)).fetchone():
            return False, ""
        if self.conn.execute("SELECT 1 FROM member_profiles WHERE profile_id = ?", (profile_id,)).fetchone():
            return False, ""
        row = self.conn.execute(
            "SELECT unbound_user_id FROM team_profile_unbound WHERE profile_id = ?",
            (profile_id,),
        ).fetchone()
        if row is not None:
            return True, str(row["unbound_user_id"] or "")
        return False, ""

    def _profile_account_rows(self, actor, profiles):
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以分配报账人账号。", status=403, code="forbidden")
        if not isinstance(profiles, list) or len(profiles) > 1000:
            raise HubDbError("一次最多初始化 1000 位报账人。", code="invalid_profiles")
        all_users = {r["id"]: dict(r) for r in self.conn.execute("SELECT * FROM users")}
        members = [u for u in all_users.values() if u["role"] == "member" and not u["disabled"]]
        rows, seen, assignments = [], set(), {}
        for profile in profiles:
            if not isinstance(profile, dict) or not isinstance(profile.get("entry_ids", []), list):
                raise HubDbError("报账人数据格式无效。", code="invalid_profiles")
            pid, name = str(profile.get("id") or "").strip(), str(profile.get("name") or "").strip()
            reviewer = str(profile.get("reviewer") or "").strip()
            if not pid or not name or pid in seen or len(name) > 120 or len(reviewer) > 120:
                raise HubDbError("报账人编号、姓名无效或重复。", code="invalid_profiles")
            seen.add(pid)
            bound_uid, conflict_ids, has_conflict = self._profile_binding_state(pid)
            is_unbound, _unbound_uid = self._profile_unbound_state(pid)
            client_bound = str(profile.get("hub_user_id") or "").strip()
            conflict_reason = ""
            if has_conflict:
                conflict_reason = "多管理员历史关联不一致，请先确认对应成员账号。"
            elif is_unbound and client_bound:
                has_conflict = True
                conflict_ids = [client_bound] if client_bound in all_users else []
                conflict_reason = "该报账人在服务端已解除关联，本机仍有旧关联记录，请重新选择或解除关联。"
            elif client_bound and bound_uid and client_bound != bound_uid:
                has_conflict = True
                conflict_ids = list(dict.fromkeys([bound_uid, client_bound]))
                conflict_reason = "本机关联与服务端已有记录不一致，请重新选择或解绑。"
            elif client_bound and not bound_uid and client_bound not in all_users:
                has_conflict = True
                conflict_ids = []
                conflict_reason = "原关联的共享账号已不存在，请重新选择或解除关联。"

            candidates = [u for u in members if u["name"] == name]
            explicit_choice = str(profile.get("user_id") or "")
            if explicit_choice in ("new", "skip", "unbind"):
                uid = explicit_choice
            elif explicit_choice:
                target_u = all_users.get(explicit_choice)
                if not target_u or target_u["disabled"]:
                    raise HubDbError("所选共享账号不存在或已停用，请重新预览。", code="invalid_member")
                uid = explicit_choice
            elif has_conflict:
                uid = ""
            elif bound_uid or client_bound:
                target_uid = bound_uid or client_bound
                target_u = all_users.get(target_uid)
                if target_u and not target_u["disabled"]:
                    uid = target_uid
                elif target_u and target_u["disabled"]:
                    uid = ""
                    has_conflict = True
                    conflict_ids = [target_uid]
                    conflict_reason = f"原关联账号「{target_u['name']}」已停用，请改绑其他账号或解除关联。"
                else:
                    uid = ""
            else:
                # Do not silently merge homonyms by reviewer; any >1 same-name match requires explicit choice.
                uid = candidates[0]["id"] if len(candidates) == 1 else ("" if len(candidates) > 1 else "new")

            for extra_uid in [uid, bound_uid, client_bound, *conflict_ids]:
                if extra_uid and extra_uid not in ("new", "skip", "unbind"):
                    u = all_users.get(extra_uid)
                    if u and not any(c["id"] == extra_uid for c in candidates):
                        candidates.append(u)

            entry_ids = list(dict.fromkeys(str(x) for x in profile.get("entry_ids", [])))
            if len(entry_ids) > 10000:
                raise HubDbError("单个报账人的共享条目过多，请分批处理。", code="invalid_profiles")
            for eid in entry_ids:
                if eid in assignments and assignments[eid] != pid:
                    raise HubDbError("同一共享条目不能同时交给多位报账人。", code="invalid_profiles")
                assignments[eid] = pid
                if not self.conn.execute("SELECT 1 FROM space_entries WHERE id = ?", (eid,)).fetchone():
                    raise HubDbError("共享条目已变化，请重新预览。", code="entry_missing")
            rows.append({
                "id": pid,
                "name": name,
                "reviewer": reviewer,
                "user_id": uid,
                "bound_user_id": bound_uid or client_bound,
                "binding_conflict": bool(has_conflict),
                "conflict_reason": conflict_reason,
                "entry_ids": entry_ids,
                "entry_count": len(entry_ids),
                "candidates": [self._public_user(u) for u in candidates],
            })
        return rows

    def initialize_members(self, actor, profiles, *, apply=False, operation_id=""):
        from .db import HubDbError, _now_iso, _token_hash

        with self._lock, self.conn:
            # Serialize previews with account creation/assignment to avoid duplicate identities.
            self.conn.execute("BEGIN IMMEDIATE")
            operation_id = str(operation_id or "")
            if actor["role"] != "admin":
                raise HubDbError("仅管理员可以分配报账人账号。", status=403, code="forbidden")
            if len(operation_id) > 64:
                raise HubDbError("初始化请求标识无效。", code="invalid_operation")
            digest = hashlib.sha256(json.dumps(profiles, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
            if apply and operation_id:
                previous = self.conn.execute(
                    "SELECT * FROM member_account_operations WHERE admin_user_id=? AND operation_id=?",
                    (actor["id"], operation_id),
                ).fetchone()
                if previous:
                    if previous["request_digest"] != digest:
                        raise HubDbError("初始化选项已变化，请重新预览。", status=409, code="operation_changed")
                    # Codes are returned only once; retries reuse identities without storing plaintext.
                    return {**json.loads(previous["result_json"]), "replayed": True}
            rows = self._profile_account_rows(actor, profiles)
            if not apply:
                return {"profiles": rows}
            if any(not row["user_id"] for row in rows):
                raise HubDbError("有同名账号或关联冲突，请先逐一选择对应成员。", code="ambiguous_member")
            chosen_uids = [row["user_id"] for row in rows if row["user_id"] not in ("new", "skip", "unbind")]
            if len(chosen_uids) != len(set(chosen_uids)):
                raise HubDbError("同一共享账号不能同时绑定到多个本机报账人。", code="duplicate_member_binding")
            now, credentials, assigned = _now_iso(), {}, 0
            for row in rows:
                uid = row["user_id"]
                if uid == "skip":
                    continue
                if uid == "unbind":
                    prev_uid, _cids, _conf = self._profile_binding_state(row["id"])
                    self.conn.execute("DELETE FROM team_profile_links WHERE profile_id = ?", (row["id"],))
                    self.conn.execute("DELETE FROM member_profiles WHERE profile_id = ?", (row["id"],))
                    self.conn.execute(
                        """INSERT INTO team_profile_unbound(profile_id, unbound_user_id, updated_by, updated_at)
                           VALUES(?,?,?,?)
                           ON CONFLICT(profile_id) DO UPDATE SET
                               unbound_user_id=excluded.unbound_user_id,
                               updated_by=excluded.updated_by,
                               updated_at=excluded.updated_at""",
                        (row["id"], prev_uid or str(row.get("bound_user_id") or ""), actor["id"], now),
                    )
                    row.update(user_id="", unbound=True, login_code="", login_code_version="")
                    continue
                if uid == "new":
                    uid = uuid.uuid4().hex
                    self.conn.execute(
                        "INSERT INTO users(id,name,reviewer,role,token_hash,created_at) VALUES(?,?,?,'member',?,?)",
                        (uid, row["name"], row["reviewer"], _token_hash(secrets.token_urlsafe(32)), now),
                    )
                user = self.conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                if not user["login_code_hash"]:
                    credentials[uid] = self._new_login_code(uid)
                self.conn.execute("DELETE FROM team_profile_unbound WHERE profile_id = ?", (row["id"],))
                self.conn.execute(
                    """INSERT INTO team_profile_links(profile_id, user_id, updated_by, updated_at)
                       VALUES(?,?,?,?)
                       ON CONFLICT(profile_id) DO UPDATE SET
                           user_id=excluded.user_id,
                           updated_by=excluded.updated_by,
                           updated_at=excluded.updated_at""",
                    (row["id"], uid, actor["id"], now),
                )
                self.conn.execute("DELETE FROM member_profiles WHERE profile_id = ? AND user_id <> ?", (row["id"], uid))
                self.conn.execute(
                    "INSERT INTO member_profiles VALUES(?,?,?) ON CONFLICT(admin_user_id,profile_id) DO UPDATE SET user_id=excluded.user_id",
                    (actor["id"], row["id"], uid),
                )
                for eid in row["entry_ids"]:
                    assigned += self._assign_member_entry(actor, eid, uid, user["name"], now)
                version = self.conn.execute("SELECT login_code_version FROM users WHERE id = ?", (uid,)).fetchone()[0]
                row.update(user_id=uid, login_code=credentials.get(uid, ""), login_code_version=version)
            result = {"profiles": rows, "assigned_count": assigned}
            if operation_id:
                receipt = {**result, "profiles": [{k: v for k, v in row.items() if k != "login_code"} for row in rows]}
                self.conn.execute("INSERT INTO member_account_operations VALUES(?,?,?,?)",
                                  (actor["id"], operation_id, digest, json.dumps(receipt, ensure_ascii=False)))
            return result

    def list_member_bindings(self, actor):
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以查看成员绑定关系。", status=403, code="forbidden")
        with self._lock:
            bindings = [
                {
                    "profile_id": r["profile_id"],
                    "user_id": r["user_id"],
                    "updated_by": r["updated_by"],
                    "updated_at": r["updated_at"],
                }
                for r in self.conn.execute("SELECT profile_id, user_id, updated_by, updated_at FROM team_profile_links")
            ]
            conflict_rows = self.conn.execute(
                """SELECT mp.profile_id, GROUP_CONCAT(DISTINCT mp.user_id) AS uids
                     FROM member_profiles mp
                     JOIN users u ON u.id = mp.user_id
                    WHERE NOT EXISTS (SELECT 1 FROM team_profile_links t WHERE t.profile_id = mp.profile_id)
                    GROUP BY mp.profile_id
                   HAVING COUNT(DISTINCT mp.user_id) > 1"""
            ).fetchall()
            conflicts = [
                {"profile_id": r["profile_id"], "user_ids": sorted(set((r["uids"] or "").split(",")))}
                for r in conflict_rows
            ]
            unbound_rows = self.conn.execute(
                """SELECT profile_id, unbound_user_id, updated_by, updated_at
                     FROM team_profile_unbound
                    WHERE NOT EXISTS (SELECT 1 FROM team_profile_links t WHERE t.profile_id = team_profile_unbound.profile_id)"""
            ).fetchall()
            unbound = [
                {
                    "profile_id": r["profile_id"],
                    "unbound_user_id": r["unbound_user_id"],
                    "updated_by": r["updated_by"],
                    "updated_at": r["updated_at"],
                }
                for r in unbound_rows
            ]
            return {"bindings": bindings, "conflicts": conflicts, "unbound": unbound}

    def save_member_bindings(self, actor, bindings, *, force=False):
        from .db import HubDbError, _now_iso

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以保存成员绑定关系。", status=403, code="forbidden")
        if not isinstance(bindings, list) or len(bindings) > 1000:
            raise HubDbError("成员绑定数据格式无效。", code="invalid_bindings")
        now = _now_iso()
        with self._lock, self.conn:
            self.conn.execute("BEGIN IMMEDIATE")
            for item in bindings:
                if not isinstance(item, dict):
                    raise HubDbError("成员绑定项格式无效。", code="invalid_bindings")
                pid = str(item.get("profile_id") or "").strip()
                uid = str(item.get("user_id") or "").strip()
                if not pid:
                    raise HubDbError("缺少报账人编号。", code="invalid_bindings")
                if not uid:
                    cur_uid, _cids, _has_conflict = self._profile_binding_state(pid)
                    self.conn.execute("DELETE FROM team_profile_links WHERE profile_id = ?", (pid,))
                    self.conn.execute("DELETE FROM member_profiles WHERE profile_id = ?", (pid,))
                    self.conn.execute(
                        """INSERT INTO team_profile_unbound(profile_id, unbound_user_id, updated_by, updated_at)
                           VALUES(?,?,?,?)
                           ON CONFLICT(profile_id) DO UPDATE SET
                               unbound_user_id=excluded.unbound_user_id,
                               updated_by=excluded.updated_by,
                               updated_at=excluded.updated_at""",
                        (pid, cur_uid, actor["id"], now),
                    )
                    continue
                user = self.conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                if user is None:
                    raise HubDbError("所选共享账号不存在。", status=404, code="invalid_member")
                if int(user["disabled"] or 0):
                    raise HubDbError("不能绑定到已停用的共享账号。", status=403, code="member_disabled")
                cur_uid, _cids, has_conflict = self._profile_binding_state(pid)
                is_unbound, _ = self._profile_unbound_state(pid)
                if not force and (has_conflict or is_unbound or (cur_uid and cur_uid != uid)):
                    raise HubDbError(
                        "该报账人在服务端已有不同的关联记录，请在确认后覆盖或解绑。",
                        status=409,
                        code="profile_binding_conflict",
                    )
                self.conn.execute("DELETE FROM team_profile_unbound WHERE profile_id = ?", (pid,))
                self.conn.execute(
                    """INSERT INTO team_profile_links(profile_id, user_id, updated_by, updated_at)
                       VALUES(?,?,?,?)
                       ON CONFLICT(profile_id) DO UPDATE SET
                           user_id=excluded.user_id,
                           updated_by=excluded.updated_by,
                           updated_at=excluded.updated_at""",
                    (pid, uid, actor["id"], now),
                )
                self.conn.execute("DELETE FROM member_profiles WHERE profile_id = ? AND user_id <> ?", (pid, uid))
                self.conn.execute(
                    "INSERT INTO member_profiles VALUES(?,?,?) ON CONFLICT(admin_user_id,profile_id) DO UPDATE SET user_id=excluded.user_id",
                    (actor["id"], pid, uid),
                )
            return self.list_member_bindings(actor)

    def _assign_member_entry(self, actor, entry_id, user_id, name, now):
        entry = self.conn.execute("SELECT * FROM space_entries WHERE id = ?", (entry_id,)).fetchone()
        if entry["owner_user_id"] == user_id:
            return 0
        rev = entry["revision"] + 1
        self.conn.execute(
            "UPDATE space_entries SET owner_user_id=?,owner_name=?,revision=?,updated_by_user_id=?,updated_by_name=?,updated_at=? WHERE id=?",
            (user_id, name, rev, actor["id"], actor["name"], now, entry_id),
        )
        self.conn.execute("UPDATE invoice_registry SET owner_user_id=? WHERE entry_id=?", (user_id, entry_id))
        self.conn.execute(
            "INSERT INTO entry_revisions(entry_id,revision,snapshot_digest,actor_user_id,actor_name,action,review_state,review_note,created_at) VALUES(?,?,?,?,?,'assign',?,?,?)",
            (entry_id, rev, entry["snapshot_digest"], actor["id"], actor["name"], entry["review_state"], entry["review_note"], now),
        )
        self.conn.execute("UPDATE spaces SET updated_at=? WHERE id=?", (now, entry["space_id"]))
        return 1

    def _assigned_profile_user(self, actor, profile):
        from .db import HubDbError

        if actor["role"] != "admin":
            return None
        pid = str(profile.get("id") or "").strip()
        client_uid = str(profile.get("hub_user_id") or "").strip()
        bound_uid, _cids, has_conflict = self._profile_binding_state(pid)
        is_unbound, _unbound_uid = self._profile_unbound_state(pid)
        if has_conflict:
            raise HubDbError(
                "该报账人存在多管理员历史关联冲突，请先在「报账人账号」中重新核对绑定。",
                status=409,
                code="profile_binding_conflict",
            )
        if client_uid and is_unbound:
            raise HubDbError(
                "该报账人已在服务端解除关联，请先在「同步团队成员到本机」或「报账人账号」核对后再上传。",
                status=409,
                code="profile_binding_conflict",
            )
        if client_uid and bound_uid and client_uid != bound_uid:
            raise HubDbError(
                "该报账人的本机关联与服务端已有记录不一致，请先在「报账人账号」中重新核对绑定。",
                status=409,
                code="profile_binding_conflict",
            )
        target_uid = client_uid or bound_uid
        if not target_uid:
            return None
        row = self.conn.execute("SELECT * FROM users WHERE id = ?", (target_uid,)).fetchone()
        if row is None:
            raise HubDbError("该报账人关联的共享账号不存在，请先在成员管理中核对。", status=404, code="invalid_member")
        if int(row["disabled"] or 0):
            raise HubDbError("该报账人对应的共享账号已停用，请先在成员管理中调整。", status=403, code="member_disabled")
        return row

    def delete_user(self, actor, user_id):
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以删除成员账号。", status=403, code="forbidden")
        uid = str(user_id or "").strip()
        if not uid:
            raise HubDbError("缺少成员账号标识。", status=400, code="invalid_user")
        with self._lock, self.conn:
            self.conn.execute("BEGIN IMMEDIATE")
            row = self.conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
            if row is None:
                raise HubDbError("账号不存在。", status=404, code="not_found")
            if uid == actor["id"]:
                raise HubDbError("不能删除当前正在使用的管理员账号。", status=400, code="cannot_delete_self")
            if row["role"] == "admin" and not int(row["disabled"] or 0):
                other_admins = self.conn.execute(
                    "SELECT COUNT(*) c FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?",
                    (uid,),
                ).fetchone()["c"]
                if other_admins < 1:
                    raise HubDbError("至少需要保留一名启用中的管理员，不能删除最后一位管理员。", status=400, code="last_admin")

            reasons = []
            entry_count = self.conn.execute(
                """SELECT COUNT(*) c FROM space_entries
                    WHERE owner_user_id = ? OR uploaded_by_user_id = ? OR updated_by_user_id = ?""",
                (uid, uid, uid),
            ).fetchone()["c"]
            if entry_count:
                reasons.append(f"共享条目 {entry_count} 条")
            rev_count = self.conn.execute(
                "SELECT COUNT(*) c FROM entry_revisions WHERE actor_user_id = ?",
                (uid,),
            ).fetchone()["c"]
            if rev_count:
                reasons.append(f"审核/操作记录 {rev_count} 条")
            receipt_count = self.conn.execute(
                "SELECT COUNT(*) c FROM push_receipts WHERE actor_user_id = ?",
                (uid,),
            ).fetchone()["c"]
            if receipt_count:
                reasons.append(f"上传回执 {receipt_count} 条")
            review_receipts = self.conn.execute(
                "SELECT COUNT(*) FROM review_receipts WHERE actor_user_id = ?", (uid,),
            ).fetchone()[0]
            if review_receipts:
                reasons.append(f"审核回执 {review_receipts} 条")
            reg_count = self.conn.execute(
                "SELECT COUNT(*) c FROM invoice_registry WHERE owner_user_id = ?",
                (uid,),
            ).fetchone()["c"]
            if reg_count:
                reasons.append(f"发票防重记录 {reg_count} 条")
            blob_count = self.conn.execute(
                "SELECT COUNT(*) c FROM blobs WHERE owner_user_id = ?",
                (uid,),
            ).fetchone()["c"]
            if blob_count:
                reasons.append(f"附件文件 {blob_count} 份")
            space_count = self.conn.execute(
                "SELECT COUNT(*) c FROM spaces WHERE created_by = ? OR reimbursement_updated_by_user_id = ?",
                (uid, uid),
            ).fetchone()["c"]
            if space_count:
                reasons.append(f"共享批次 {space_count} 个")
            reimb_hist_count = self.conn.execute(
                "SELECT COUNT(*) c FROM space_reimbursement_history WHERE actor_user_id = ?",
                (uid,),
            ).fetchone()["c"]
            if reimb_hist_count:
                reasons.append(f"报销进度记录 {reimb_hist_count} 条")
            invite_count = self.conn.execute(
                "SELECT COUNT(*) c FROM invites WHERE created_by = ?",
                (uid,),
            ).fetchone()["c"]
            if invite_count:
                reasons.append(f"创建邀请码 {invite_count} 个")

            if reasons:
                detail = "、".join(reasons[:3])
                if len(reasons) > 3:
                    detail += "等"
                raise HubDbError(
                    f"该账号已有业务或审核历史（{detail}），不能彻底删除，请改用「停用」保留历史记录并阻止登录。",
                    status=409,
                    code="user_has_history",
                    extra={"reasons": reasons, "can_disable": True},
                )

            # Clean up ephemeral sessions and pure identity links inside the same transaction.
            self.conn.execute("DELETE FROM member_sessions WHERE user_id = ?", (uid,))
            self.conn.execute("DELETE FROM member_profiles WHERE user_id = ? OR admin_user_id = ?", (uid, uid))
            self.conn.execute("DELETE FROM team_profile_links WHERE user_id = ?", (uid,))
            self.conn.execute("DELETE FROM member_account_operations WHERE admin_user_id = ?", (uid,))
            self.conn.execute("DELETE FROM users WHERE id = ?", (uid,))
            return {"deleted": True, "user_id": uid, "name": row["name"]}
