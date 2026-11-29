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
            CREATE TABLE IF NOT EXISTS member_account_operations (
                admin_user_id TEXT NOT NULL REFERENCES users(id),
                operation_id TEXT NOT NULL,
                request_digest TEXT NOT NULL,
                result_json TEXT NOT NULL,
                PRIMARY KEY(admin_user_id, operation_id)
            );
        """)

    def login_member(self, name, login_code):
        from .db import HubDbError, _now_iso, _token_hash

        digest = _code_hash(login_code)
        with self._lock, self.conn:
            rows = self.conn.execute(
                "SELECT * FROM users WHERE name = ? AND role = 'member' AND disabled = 0",
                (str(name or "").strip(),),
            ).fetchall()
            user = next((r for r in rows if r["login_code_hash"] and hmac.compare_digest(r["login_code_hash"], digest)), None)
            if user is None:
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
        self.conn.execute("UPDATE users SET login_code_hash = ?, login_code_version = ? WHERE id = ?", (_code_hash(code), uuid.uuid4().hex, user_id))
        if revoke:
            self.conn.execute("DELETE FROM member_sessions WHERE user_id = ?", (user_id,))
            self.conn.execute("UPDATE users SET token_hash = ? WHERE id = ?", (_token_hash(secrets.token_urlsafe(32)), user_id))
        return code

    def reset_member_code(self, actor, user_id):
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以重置登录码。", status=403, code="forbidden")
        with self._lock, self.conn:
            row = self.conn.execute("SELECT * FROM users WHERE id = ? AND role = 'member'", (user_id,)).fetchone()
            if row is None:
                raise HubDbError("队员账号不存在。", status=404, code="not_found")
            code = self._new_login_code(user_id, revoke=True)
            row = self.conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return {"user": self._public_user(row), "login_code": code}

    def _profile_account_rows(self, actor, profiles):
        from .db import HubDbError

        if actor["role"] != "admin":
            raise HubDbError("仅管理员可以分配报账人账号。", status=403, code="forbidden")
        if not isinstance(profiles, list) or len(profiles) > 1000:
            raise HubDbError("一次最多初始化 1000 位报账人。", code="invalid_profiles")
        members = [dict(r) for r in self.conn.execute("SELECT * FROM users WHERE role = 'member' AND disabled = 0")]
        mapped = {r["profile_id"]: r["user_id"] for r in self.conn.execute(
            "SELECT * FROM member_profiles WHERE admin_user_id = ?", (actor["id"],))}
        rows, seen, assignments = [], set(), {}
        for profile in profiles:
            if not isinstance(profile, dict) or not isinstance(profile.get("entry_ids", []), list):
                raise HubDbError("报账人数据格式无效。", code="invalid_profiles")
            pid, name = str(profile.get("id") or "").strip(), str(profile.get("name") or "").strip()
            reviewer = str(profile.get("reviewer") or "").strip()
            if not pid or not name or pid in seen or len(name) > 120 or len(reviewer) > 120:
                raise HubDbError("报账人编号、姓名无效或重复。", code="invalid_profiles")
            seen.add(pid)
            candidates = [u for u in members if u["name"] == name]
            exact = [u for u in candidates if u["reviewer"] == reviewer]
            preferred = exact if exact else candidates
            choice = str(profile.get("user_id") or mapped.get(pid) or "")
            if choice in ("new", "skip"):
                uid = choice
            elif choice:
                if not any(u["id"] == choice for u in members):
                    raise HubDbError("所选队员账号不存在或已停用，请重新预览。", code="invalid_member")
                uid = choice
            else:
                uid = preferred[0]["id"] if len(preferred) == 1 else ("" if preferred else "new")
            if uid not in ("", "new", "skip") and not any(u["id"] == uid for u in candidates):
                candidates.extend(u for u in members if u["id"] == uid)
            entry_ids = list(dict.fromkeys(str(x) for x in profile.get("entry_ids", [])))
            if len(entry_ids) > 10000:
                raise HubDbError("单个报账人的共享条目过多，请分批处理。", code="invalid_profiles")
            for eid in entry_ids:
                if eid in assignments and assignments[eid] != pid:
                    raise HubDbError("同一共享条目不能同时交给多位报账人。", code="invalid_profiles")
                assignments[eid] = pid
                if not self.conn.execute("SELECT 1 FROM space_entries WHERE id = ?", (eid,)).fetchone():
                    raise HubDbError("共享条目已变化，请重新预览。", code="entry_missing")
            rows.append({"id": pid, "name": name, "reviewer": reviewer, "user_id": uid,
                         "entry_ids": entry_ids, "entry_count": len(entry_ids),
                         "candidates": [self._public_user(u) for u in candidates]})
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
                raise HubDbError("有同名账号，请先选择对应成员。", code="ambiguous_member")
            now, credentials, assigned = _now_iso(), {}, 0
            for row in rows:
                uid = row["user_id"]
                if uid == "skip":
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
        if actor["role"] != "admin":
            return None
        row = self.conn.execute(
            "SELECT u.* FROM member_profiles p JOIN users u ON u.id=p.user_id WHERE p.admin_user_id=? AND p.profile_id=?",
            (actor["id"], str(profile.get("id") or "")),
        ).fetchone()
        if row is not None and row["disabled"]:
            from .db import HubDbError
            raise HubDbError("该报账人对应的共享账号已停用，请先在成员管理中调整。", status=403, code="member_disabled")
        return row
