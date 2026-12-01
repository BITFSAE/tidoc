"""团队协同共享区客户端同步服务（显式用户触发，不产生后台自动联网）。

复用 bindle.py / bindle_import.py / entry_merge.py 的规范条目序列化、三方合并规划与原子落库，
把原本需要反复互传 .tidoc 绑定包的流程变成基于共享区 + 对象存储的按需同步。
"""

from __future__ import annotations

import contextlib
import copy
import hashlib
import json
import mimetypes
import re
import shutil
import _socket
import socket
import sys
import tempfile
import threading
import time
import uuid
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPDefaultErrorHandler, HTTPErrorProcessor, HTTPHandler, HTTPSHandler, OpenerDirector, Request

from ..db.attachments import AttachmentRepo
from ..db.entries import EntryRepo
from . import bindle as storage
from . import bindle_import
from .entry_merge import (
    BATCH_NOTE_PREFIX,
    build_entry_snapshot,
    known_ancestors,
    load_exchange_bases,
    merge_text,
    plan_entry_merge,
    record_exchange_base,
    snapshot_digest,
)
from .payment_ai import NoRedirect, ssl_context

MAX_HUB_BLOB_BYTES = 50 * 1024 * 1024
DEFAULT_TIMEOUT = 25
BLOB_TIMEOUT = 120
HUB_BLOB_BATCH_SIZE = 8
HUB_UPLOAD_WORKERS = 3
HUB_DOWNLOAD_WORKERS = 3
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def _http_only_opener() -> OpenerDirector:
    """Build an opener that ONLY speaks HTTP/HTTPS (never file:// or ftp://) and never follows redirects."""
    opener = OpenerDirector()
    opener.add_handler(HTTPHandler())
    opener.add_handler(HTTPSHandler(context=ssl_context()))
    opener.add_handler(NoRedirect())
    opener.add_handler(HTTPErrorProcessor())
    opener.add_handler(HTTPDefaultErrorHandler())
    return opener


def _validate_http_url(url: str, label: str = "链接") -> str:
    value = str(url or "").strip()
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HubError(f"无效的{label}地址。")
    return value


def _validate_sha256(sha: str) -> str:
    cleaned = str(sha or "").strip().lower()
    if not _SHA256_RE.match(cleaned):
        raise HubError("附件文件摘要格式无效。")
    return cleaned


class HubError(RuntimeError):
    """共享区服务端返回的明确错误或网络错误。"""

    def __init__(self, message: str, *, status: int = 0, code: str = "", payload: dict | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.payload = payload or {}


def normalize_server_url(url: str) -> str:
    value = str(url or "").strip().rstrip("/")
    if not value:
        raise HubError("请填写共享区服务器地址。")
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HubError("服务器地址格式不正确，请以 https:// 或 http:// 开头。")
    return value


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


class HubClient:
    """面向 tidoc_hub REST API 的轻量纯标准库客户端。"""

    _IDLE_POOL_MAX = 4
    _IDLE_POOL_TTL = 20.0

    def __init__(self, base_url: str, token: str = ""):
        self.base_url = normalize_server_url(base_url)
        self.token = str(token or "").strip()
        self._opener = _http_only_opener()
        self._supports_blob_batch = True
        self._supports_download_batch: bool | None = None
        self._supports_member_delete: bool | None = None
        self.last_current_user: dict | None = None
        self._endpoint = urlsplit(self.base_url)
        self._ssl_ctx = ssl_context() if self._endpoint.scheme == "https" else None
        self._hub_pool: list[tuple[HTTPConnection, float]] = []
        self._hub_pool_lock = threading.Lock()
        self._in_flight: dict[int, tuple[HTTPConnection, socket.socket | None]] = {}
        self._closed = threading.Event()

    def _new_connection(self, timeout: int) -> HTTPConnection:
        if self._endpoint.scheme == "https":
            return HTTPSConnection(self._endpoint.hostname, self._endpoint.port, timeout=timeout, context=self._ssl_ctx)
        return HTTPConnection(self._endpoint.hostname, self._endpoint.port, timeout=timeout)

    @staticmethod
    def _interrupt_socket(sock: socket.socket | None) -> None:
        if sock is None:
            return
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        if sys.platform == "win32":
            # Winsock shutdown(SD_BOTH) does not wake a blocked recv() while
            # the peer stays open, and sock.close() defers closesocket() while
            # HTTPResponse.fp holds _io_refs. Close the underlying C socket directly
            # so the blocked read aborts immediately without touching SSLSocket state.
            try:
                _socket.socket.close(sock)
            except OSError:
                pass

    def close(self) -> None:
        # Disconnect is a UI action: do not wait behind a stalled HTTP response. Interrupt
        # the active sockets now (including after HTTPConnection hands it off to HTTPResponse
        # for HTTP/1.0 or Connection: close); the request owner closes its connection on exit.
        self._closed.set()
        with self._hub_pool_lock:
            pooled = [conn for conn, _ts in self._hub_pool]
            self._hub_pool.clear()
            active = list(self._in_flight.values())
        seen: set[int] = set()
        for connection, active_sock in active:
            for sock in (active_sock, getattr(connection, "sock", None)):
                if sock is not None and id(sock) not in seen:
                    seen.add(id(sock))
                    self._interrupt_socket(sock)
        for connection in pooled:
            try:
                connection.close()
            except Exception:
                pass

    def _acquire_connection(self, timeout: int) -> tuple[HTTPConnection, bool]:
        now = time.monotonic()
        stale: list[HTTPConnection] = []
        chosen: HTTPConnection | None = None
        with self._hub_pool_lock:
            if self._closed.is_set():
                raise OSError("共享区连接已关闭")
            while self._hub_pool:
                conn, ts = self._hub_pool.pop()
                if (now - ts) > self._IDLE_POOL_TTL or conn.sock is None:
                    stale.append(conn)
                else:
                    chosen = conn
                    break
        for conn in stale:
            try:
                conn.close()
            except Exception:
                pass
        if chosen is not None:
            return chosen, True
        return self._new_connection(timeout), False

    def _release_connection(self, connection: HTTPConnection, reusable: bool) -> None:
        evicted: list[HTTPConnection] = []
        if reusable and not self._closed.is_set() and connection.sock is not None:
            with self._hub_pool_lock:
                if not self._closed.is_set():
                    self._hub_pool.append((connection, time.monotonic()))
                    while len(self._hub_pool) > self._IDLE_POOL_MAX:
                        old_conn, _ts = self._hub_pool.pop(0)
                        evicted.append(old_conn)
                    connection = None  # type: ignore[assignment]
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass
        for conn in evicted:
            try:
                conn.close()
            except Exception:
                pass

    def _hub_exchange(self, method: str, route: str, data: bytes | None, headers: dict, timeout: int):
        tid = threading.get_ident()
        for attempt in range(2):
            connection, reuse = self._acquire_connection(timeout)
            sent = False
            reusable = False
            with self._hub_pool_lock:
                if self._closed.is_set():
                    try:
                        connection.close()
                    except Exception:
                        pass
                    raise OSError("共享区连接已关闭")
                self._in_flight[tid] = (connection, getattr(connection, "sock", None))
            try:
                connection.timeout = timeout
                if connection.sock is None:
                    connection.connect()
                with self._hub_pool_lock:
                    self._in_flight[tid] = (connection, getattr(connection, "sock", None))
                if self._closed.is_set():
                    connection.close()
                    raise OSError("共享区连接已关闭")
                if connection.sock is not None:
                    connection.sock.settimeout(timeout)
                sent = True
                connection.request(method, route, body=data, headers=headers)
                if self._closed.is_set():
                    raise OSError("共享区连接已关闭")
                with connection.getresponse() as response:
                    conn_hdr = str(response.getheader("Connection") or "").lower()
                    will_close = bool(getattr(response, "will_close", False))
                    body = response.read()
                    if self._closed.is_set():
                        raise OSError("共享区连接已关闭")
                    reusable = (not will_close) and (conn_hdr != "close") and (connection.sock is not None)
                    return response.status, body
            except (HTTPException, OSError) as exc:
                try:
                    connection.close()
                except Exception:
                    pass
                reusable = False
                if attempt == 0 and reuse and method == "GET" and not self._closed.is_set():
                    continue
                if method != "GET":
                    raise HubError(
                        f"无法连接共享区服务器：{exc}",
                        code="request_unconfirmed" if sent else "connect_failed",
                        payload={"unconfirmed": sent},
                    ) from exc
                raise
            finally:
                with self._hub_pool_lock:
                    self._in_flight.pop(tid, None)
                self._release_connection(connection, reusable)

    def _request_json(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        *,
        query: dict[str, Any] | None = None,
        auth: bool = True,
        timeout: int = DEFAULT_TIMEOUT,
    ) -> dict:
        url = f"{self.base_url}{path}"
        if query:
            qs = urlencode({k: v for k, v in query.items() if v is not None and v != ""})
            if qs:
                url = f"{url}?{qs}"
        headers = {
            "Accept": "application/json",
            "User-Agent": "Tidoc-HubClient/1",
        }
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"
        if auth and self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        endpoint = urlsplit(url)
        route = endpoint.path + ("?" + endpoint.query if endpoint.query else "")
        try:
            status, raw = self._hub_exchange(method.upper(), route, data, headers, timeout)
        except HubError:
            raise
        except (HTTPException, OSError) as exc:
            raise HubError(f"无法连接共享区服务器：{exc}") from exc
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError as exc:
            if 200 <= status < 300:
                raise HubError("共享区服务器返回了无法解析的响应。") from exc
            payload = {}
        if not 200 <= status < 300:
            if not isinstance(payload, dict):
                payload = {}
            msg = str(payload.get("error") or "").strip()
            code = str(payload.get("code") or "").strip()
            if not msg:
                if status == 401:
                    msg = "共享区登录凭证已失效或被停用，请重新加入。"
                elif status == 403:
                    msg = "当前账号没有执行该操作的权限。"
                elif status == 404:
                    msg = "共享区中未找到对应记录或接口。"
                elif status == 429:
                    msg = "请求过于频繁，请稍后再试。"
                else:
                    msg = f"共享区服务返回错误（HTTP {status}）。"
            raise HubError(msg, status=status, code=code, payload=payload)

        if not isinstance(payload, dict):
            raise HubError("共享区服务器返回格式异常。")
        if payload.get("ok") is False:
            raise HubError(
                str(payload.get("error") or "共享区请求失败。"),
                code=str(payload.get("code") or ""),
                payload=payload,
            )
        return payload

    def upload_blob(
        self,
        upload_url: str,
        file_path: Path,
        headers: dict[str, str] | None = None,
        *,
        timeout: int = BLOB_TIMEOUT,
    ) -> None:
        safe_url = _validate_http_url(upload_url, "上传")
        size = file_path.stat().st_size
        if size <= 0 or size > MAX_HUB_BLOB_BYTES:
            raise HubError(f"附件 {file_path.name} 大小超出限制（上限 {MAX_HUB_BLOB_BYTES // (1024 * 1024)} MB）。")
        req_headers = dict(headers or {})
        req_headers.setdefault("Content-Type", mimetypes.guess_type(file_path.name)[0] or "application/octet-stream")
        req_headers["Content-Length"] = str(size)
        # Never attach Hub Bearer token to COS/storage presigned PUT requests.
        try:
            with file_path.open("rb") as data:
                req = Request(safe_url, data=data, headers=req_headers, method="PUT")
                with self._opener.open(req, timeout=timeout) as resp:
                    resp.read()
        except HTTPError as exc:
            raise HubError(f"上传附件 {file_path.name} 失败（HTTP {exc.code}）。", status=exc.code) from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise HubError(f"上传附件 {file_path.name} 失败：{exc}") from exc

    def download_blob(
        self,
        download_url: str,
        dest_path: Path,
        *,
        expected_sha256: str = "",
        timeout: int = BLOB_TIMEOUT,
        cancel_check=None,
    ) -> str:
        safe_url = _validate_http_url(download_url, "下载")
        req = Request(safe_url, headers={"User-Agent": "Tidoc-HubClient/1"}, method="GET")
        digest = hashlib.sha256()
        total = 0
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        part_path = dest_path.parent / f".{dest_path.name}.{uuid.uuid4().hex[:8]}.part"
        try:
            if self._closed.is_set() or (cancel_check is not None and cancel_check()):
                raise HubError("同步已取消。", code="cancelled")
            with self._opener.open(req, timeout=timeout) as resp, part_path.open("wb") as out:
                while True:
                    if self._closed.is_set() or (cancel_check is not None and cancel_check()):
                        raise HubError("同步已取消。", code="cancelled")
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_HUB_BLOB_BYTES:
                        raise HubError("下载的附件超过大小上限。")
                    digest.update(chunk)
                    out.write(chunk)
            actual = digest.hexdigest()
            if expected_sha256 and actual != expected_sha256.lower():
                raise HubError("下载的附件完整性校验失败，已中止同步。")
            part_path.replace(dest_path)
            return actual
        except HubError:
            raise
        except HTTPError as exc:
            raise HubError(f"下载附件失败（HTTP {exc.code}）。", status=exc.code) from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise HubError(f"下载附件失败：{exc}") from exc
        finally:
            part_path.unlink(missing_ok=True)

    # --- API endpoints ---
    def info(self) -> dict:
        res = self._request_json("GET", "/api/v1/info", auth=False)
        features = res.get("features") or []
        self._supports_member_delete = "member_delete" in features
        self._supports_download_batch = "batch_blob_download" in features
        return res

    def supports_member_delete(self, *, refresh: bool = False) -> bool:
        if not refresh and self._supports_member_delete is not None:
            return self._supports_member_delete
        try:
            res = self.info()
            self._supports_member_delete = "member_delete" in (res.get("features") or [])
        except HubError as exc:
            if exc.status in (404, 405, 501) and exc.code in ("", "not_found", "method_not_allowed"):
                self._supports_member_delete = False
            else:
                raise
        return bool(self._supports_member_delete)

    def join(self, invite_code: str, name: str, reviewer: str = "", device_name: str = "") -> dict:
        return self._request_json(
            "POST",
            "/api/v1/join",
            {
                "invite_code": str(invite_code or "").strip(),
                "name": str(name or "").strip(),
                "reviewer": str(reviewer or "").strip(),
                "device_name": str(device_name or "").strip(),
            },
            auth=False,
        )

    def _record_current_user(self, res: dict | None) -> None:
        user = res.get("current_user") if isinstance(res, dict) else None
        if not isinstance(user, dict) and isinstance(res, dict):
            user = res.get("user")
        if isinstance(user, dict) and user.get("id") and user.get("role"):
            self.last_current_user = dict(user)

    def me(self) -> dict:
        res = self._request_json("GET", "/api/v1/me")
        self._record_current_user(res)
        return res

    def list_spaces(self, include_archived: bool = False) -> list[dict]:
        res = self._request_json(
            "GET",
            "/api/v1/spaces",
            query={"include_archived": "1"} if include_archived else None,
        )
        self._record_current_user(res)
        features = res.get("features") or []
        self._supports_blob_batch = "batch_blob_upload" in features
        if features:
            self._supports_member_delete = "member_delete" in features
            self._supports_download_batch = "batch_blob_download" in features
        return list(res.get("spaces") or [])

    def create_space(
        self,
        name: str,
        description: str = "",
        *,
        reimbursement_stage: str = "",
        reimbursement_date: str = "",
        reimbursement_note: str = "",
    ) -> dict:
        body: dict[str, Any] = {"name": str(name or "").strip(), "description": str(description or "").strip()}
        if reimbursement_stage and reimbursement_stage != "organizing":
            body["reimbursement_stage"] = reimbursement_stage
        if reimbursement_date:
            body["reimbursement_date"] = reimbursement_date
        if reimbursement_note:
            body["reimbursement_note"] = reimbursement_note
        res = self._request_json("POST", "/api/v1/spaces", body)
        return res["space"]

    def update_space(self, space_id: str, **fields) -> dict:
        res = self._request_json("PATCH", f"/api/v1/spaces/{space_id}", fields)
        return res["space"]

    def update_space_reimbursement(
        self,
        space_id: str,
        *,
        stage: str,
        stage_date: str = "",
        note: str = "",
        expected_revision: int,
        also_archive: bool = False,
        unarchive_if_needed: bool = False,
    ) -> dict:
        body: dict[str, Any] = {
            "stage": stage,
            "stage_date": str(stage_date or "").strip(),
            "note": str(note or "").strip(),
            "expected_revision": int(expected_revision),
        }
        if also_archive:
            body["also_archive"] = True
        if unarchive_if_needed:
            body["unarchive_if_needed"] = True
        res = self._request_json(
            "POST",
            f"/api/v1/spaces/{space_id}/reimbursement",
            body,
        )
        return res["space"]

    def list_space_reimbursement_history(self, space_id: str) -> dict | None:
        try:
            return self._request_json("GET", f"/api/v1/spaces/{space_id}/reimbursement-history")
        except HubError as exc:
            if exc.status in (404, 405) and exc.code in ("", "not_found", "method_not_allowed"):
                return None
            raise

    def list_member_bindings(self) -> dict | None:
        try:
            return self._request_json("GET", "/api/v1/admin/member-bindings")
        except HubError as exc:
            if exc.status in (404, 405) and exc.code in ("", "not_found", "method_not_allowed"):
                return None
            raise

    def save_member_bindings(self, bindings: list[dict], *, force: bool = False) -> dict | None:
        try:
            return self._request_json(
                "POST",
                "/api/v1/admin/member-bindings",
                {"bindings": bindings, "force": bool(force)},
            )
        except HubError as exc:
            if exc.status in (404, 405) and exc.code in ("", "not_found", "method_not_allowed"):
                return None
            raise

    def list_invites(self) -> list[dict]:
        res = self._request_json("GET", "/api/v1/admin/invites")
        return list(res.get("invites") or [])

    def create_invite(
        self,
        *,
        role: str = "member",
        max_uses: int = 20,
        expires_days: int = 30,
        note: str = "",
    ) -> dict:
        res = self._request_json(
            "POST",
            "/api/v1/admin/invites",
            {
                "role": role,
                "max_uses": int(max_uses),
                "expires_days": int(expires_days),
                "note": str(note or "").strip(),
            },
        )
        return res["invite"]

    def revoke_invite(self, code: str) -> None:
        self._request_json("POST", f"/api/v1/admin/invites/{code}/revoke", {})

    def list_users(self, *, include_login_codes: bool = False) -> list[dict]:
        res = self._request_json("GET", "/api/v1/admin/users",
                                 query={"include_login_codes": "1"} if include_login_codes else None)
        return list(res.get("users") or [])

    def store_member_codes(self, codes: list[dict]) -> dict:
        return self._request_json("POST", "/api/v1/admin/login-codes", {"codes": codes})

    def update_user(self, user_id: str, **fields) -> dict:
        res = self._request_json("PATCH", f"/api/v1/admin/users/{user_id}", fields)
        return res["user"]

    def update_user_with_meta(self, user_id: str, **fields) -> dict:
        return self._request_json("PATCH", f"/api/v1/admin/users/{user_id}", fields)

    def delete_user(self, user_id: str) -> dict:
        uid = str(user_id or "").strip()
        if not uid:
            raise HubError("缺少成员账号标识。", status=400, code="invalid_user")
        if self._supports_member_delete is False:
            raise HubError(
                "团队服务器版本较旧，尚未支持删除成员账号，请先升级服务端（未执行删除，可改用「停用」）。",
                status=501,
                code="upgrade_required",
            )
        try:
            res = self._request_json("DELETE", f"/api/v1/admin/users/{uid}")
        except HubError as exc:
            if exc.status in (405, 501) or (
                exc.status == 404 and exc.code in ("", "not_found", "method_not_allowed")
            ):
                if exc.status == 404 and exc.code == "not_found" and self.supports_member_delete(refresh=True):
                    raise
                self._supports_member_delete = False
                raise HubError(
                    "团队服务器版本较旧，尚未支持删除成员账号，请先升级服务端（未执行删除，可改用「停用」）。",
                    status=exc.status,
                    code="upgrade_required",
                ) from exc
            raise
        if not res.get("deleted"):
            raise HubError("团队服务器未确认删除结果，未执行删除，请升级服务端后重试。", code="upgrade_required")
        return res

    def presign_upload(self, sha256: str, size_bytes: int, content_type: str, original_name: str = "") -> dict:
        return self._request_json(
            "POST",
            "/api/v1/blobs/presign-upload",
            {
                "sha256": sha256.lower(),
                "size_bytes": int(size_bytes),
                "content_type": content_type or "application/octet-stream",
                "original_name": original_name,
            },
        )

    def confirm_blob(self, sha256: str) -> dict:
        return self._request_json("POST", "/api/v1/blobs/confirm", {"sha256": sha256.lower()})

    def presign_upload_batch(self, blobs: list[dict]) -> dict[str, dict] | None:
        if not self._supports_blob_batch:
            return None
        try:
            res = self._request_json(
                "POST", "/api/v1/blobs/presign-upload-batch", {"blobs": blobs}, timeout=BLOB_TIMEOUT,
            )
        except HubError as exc:
            if exc.status not in (404, 405) or exc.code not in ("", "not_found", "method_not_allowed"):
                raise
            self._supports_blob_batch = False
            return None
        signed = {str(item.get("sha256")): item for item in (res.get("blobs") or []) if isinstance(item, dict)}
        if signed.keys() != {blob["sha256"] for blob in blobs}:
            raise HubError("共享区未返回完整的附件上传信息，请重试。")
        return signed

    def confirm_blob_batch(self, sha256s: list[str]) -> None:
        blobs = [{"sha256": sha} for sha in sha256s]
        res = self._request_json("POST", "/api/v1/blobs/confirm-batch", {"blobs": blobs}, timeout=BLOB_TIMEOUT)
        confirmed = {item.get("sha256") for item in (res.get("blobs") or []) if isinstance(item, dict)}
        if confirmed != set(sha256s):
            raise HubError("共享区未返回完整的附件确认结果，请重试。")

    def presign_download(self, sha256: str, space_id: str, entry_id: str) -> dict:
        return self._request_json(
            "POST",
            "/api/v1/blobs/presign-download",
            {"sha256": sha256.lower(), "space_id": space_id, "entry_id": entry_id},
        )

    def presign_download_batch(self, blobs: list[dict]) -> dict[str, dict] | None:
        if self._supports_download_batch is False:
            return None
        payload_items = [
            {
                "sha256": _validate_sha256(item["sha256"]),
                "space_id": str(item["space_id"]),
                "entry_id": str(item["entry_id"]),
            }
            for item in blobs
        ]
        try:
            res = self._request_json(
                "POST",
                "/api/v1/blobs/presign-download-batch",
                {"blobs": payload_items},
                timeout=BLOB_TIMEOUT,
            )
        except HubError as exc:
            if exc.status not in (404, 405) or exc.code not in ("", "not_found", "method_not_allowed"):
                raise
            if exc.status == 404 and self._supports_download_batch is True:
                raise
            self._supports_download_batch = False
            return None
        signed: dict[str, dict] = {}
        for item in (res.get("blobs") or []):
            if not isinstance(item, dict):
                continue
            sha = str(item.get("sha256") or "").strip().lower()
            if sha and item.get("download_url"):
                signed[sha] = item
        if signed.keys() != {item["sha256"] for item in payload_items}:
            raise HubError("共享区未返回完整的附件下载信息，请重试。")
        self._supports_download_batch = True
        return signed

    def list_space_entries(self, space_id: str, *, include_withdrawn: bool = True, summary: bool = False) -> dict:
        return self._request_json(
            "GET",
            f"/api/v1/spaces/{space_id}/entries",
            query={"include_withdrawn": "1" if include_withdrawn else "0", "view": "summary" if summary else ""},
        )

    def sync_state(self, space_id: str) -> dict:
        res = self._request_json("GET", f"/api/v1/spaces/{space_id}/sync-state")
        self._record_current_user(res)
        return res

    def login_member(self, name: str, login_code: str) -> dict:
        return self._request_json("POST", "/api/v1/login", {"name": name, "login_code": login_code})

    def initialize_members(self, profiles: list[dict], *, apply: bool = False, operation_id: str = "") -> dict:
        return self._request_json("POST", "/api/v1/admin/member-profiles",
                                  {"profiles": profiles, "apply": apply, "operation_id": operation_id})

    def reset_member_code(self, user_id: str) -> dict:
        return self._request_json("POST", f"/api/v1/admin/users/{user_id}/login-code", {})

    def get_space_entry(self, space_id: str, entry_id: str) -> dict:
        res = self._request_json("GET", f"/api/v1/spaces/{space_id}/entries/{entry_id}")
        return res["entry"]

    def upload_state(self, space_id: str, remote_ids: list[str]) -> dict | None:
        states: dict = {}
        for start in range(0, len(remote_ids), 500):
            try:
                result = self._request_json(
                    "POST", f"/api/v1/spaces/{space_id}/entries/upload-state",
                    {"entry_ids": remote_ids[start:start + 500]},
                )
            except HubError as exc:
                if exc.status in (404, 405) and exc.code in ("", "not_found", "method_not_allowed"):
                    return None
                raise
            states.update(result["entries"])
        return states

    def push_entry(self, space_id: str, body: dict) -> dict:
        return self._request_json("POST", f"/api/v1/spaces/{space_id}/entries/push", body)

    def review_entry(
        self,
        space_id: str,
        entry_id: str,
        *,
        review_state: str,
        review_note: str = "",
        base_revision: int = 0,
        submission_id: str = "",
    ) -> dict:
        body: dict[str, Any] = {
            "review_state": review_state,
            "review_note": str(review_note or "").strip(),
            "base_revision": int(base_revision or 0),
        }
        sub_id = str(submission_id or "").strip()
        if sub_id:
            body["submission_id"] = sub_id
        res = self._request_json(
            "POST",
            f"/api/v1/spaces/{space_id}/entries/{entry_id}/review",
            body,
        )
        return res["entry"]

    def withdraw_entry(self, space_id: str, entry_id: str, *, base_revision: int = 0) -> dict:
        res = self._request_json(
            "POST",
            f"/api/v1/spaces/{space_id}/entries/{entry_id}/withdraw",
            {"base_revision": int(base_revision or 0)},
        )
        return res["entry"]


# ---------------------------------------------------------------------------
# Local DB hub_entry_links helpers
# ---------------------------------------------------------------------------


def get_hub_link(conn, entry_id: str) -> dict | None:
    row = conn.execute(
        """SELECT entry_id, server_url, space_id, space_name, remote_entry_id,
                  remote_revision, owner_user_id, owner_name, review_state,
                  review_note, last_synced_at
             FROM hub_entry_links
            WHERE entry_id = ?""",
        (entry_id,),
    ).fetchone()
    return dict(row) if row else None


def upsert_hub_link(
    conn,
    entry_id: str,
    *,
    server_url: str,
    space_id: str,
    space_name: str,
    remote_entry: dict,
    synced_at: str,
) -> dict:
    record = {
        "entry_id": entry_id,
        "server_url": server_url,
        "space_id": space_id,
        "space_name": space_name,
        "remote_entry_id": str(remote_entry.get("id") or ""),
        "remote_revision": int(remote_entry.get("revision") or 0),
        "owner_user_id": str(remote_entry.get("owner_user_id") or ""),
        "owner_name": str(remote_entry.get("owner_name") or ""),
        "review_state": str(remote_entry.get("review_state") or ""),
        "review_note": str(remote_entry.get("review_note") or ""),
        "last_synced_at": synced_at,
    }
    conn.execute(
        """INSERT INTO hub_entry_links(
               entry_id, server_url, space_id, space_name, remote_entry_id,
               remote_revision, owner_user_id, owner_name, review_state,
               review_note, last_synced_at
           ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(entry_id) DO UPDATE SET
               server_url = excluded.server_url,
               space_id = excluded.space_id,
               space_name = excluded.space_name,
               remote_entry_id = excluded.remote_entry_id,
               remote_revision = excluded.remote_revision,
               owner_user_id = excluded.owner_user_id,
               owner_name = excluded.owner_name,
               review_state = excluded.review_state,
               review_note = excluded.review_note,
               last_synced_at = excluded.last_synced_at""",
        (
            record["entry_id"], record["server_url"], record["space_id"],
            record["space_name"], record["remote_entry_id"], record["remote_revision"],
            record["owner_user_id"], record["owner_name"], record["review_state"],
            record["review_note"], record["last_synced_at"],
        ),
    )
    return record


# ---------------------------------------------------------------------------
# Local DB hub_member_links helpers
# ---------------------------------------------------------------------------


def _has_hub_member_links_table(conn) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='hub_member_links'"
        ).fetchone()
        is not None
    )


def apply_remote_user_to_hub_config(
    conn,
    remote_user: dict | None,
    *,
    expected_url: str,
    expected_uid: str,
    config_meta_key: str = "tidoc.hub.config",
    commit: bool = False,
) -> dict:
    """Sync latest server role/name/reviewer into local hub_config when the active account matches."""
    empty = {
        "changed": False,
        "role_changed": False,
        "name_changed": False,
        "old_name": "",
        "new_name": "",
        "role": "",
    }
    if not isinstance(remote_user, dict):
        return empty
    new_uid = str(remote_user.get("id") or "")
    new_role = str(remote_user.get("role") or "")
    if not new_uid or not new_role or (expected_uid and new_uid != expected_uid):
        return empty
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (config_meta_key,)).fetchone()
    try:
        cfg = json.loads(str(row["value"] or "")) if row and row["value"] else {}
    except ValueError:
        cfg = {}
    if (
        not isinstance(cfg, dict)
        or str(cfg.get("server_url") or "").strip() != expected_url
        or str(cfg.get("user_id") or "").strip() != expected_uid
    ):
        return empty
    prev_name = str(cfg.get("name") or "")
    prev_reviewer = str(cfg.get("reviewer") or "")
    prev_role = str(cfg.get("role") or "")
    next_name = str(remote_user.get("name") or prev_name)
    next_reviewer = str(remote_user.get("reviewer") if remote_user.get("reviewer") is not None else prev_reviewer)
    name_changed = bool(prev_name and next_name and prev_name != next_name)
    role_changed = bool(prev_role and new_role and prev_role != new_role)
    changed = (next_name != prev_name) or (next_reviewer != prev_reviewer) or (new_role != prev_role)
    if changed:
        cfg.update({
            "user_id": new_uid,
            "name": next_name,
            "reviewer": next_reviewer,
            "role": new_role,
        })
        conn.execute(
            "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (config_meta_key, json.dumps(cfg, ensure_ascii=False)),
        )
        if commit:
            conn.commit()
    return {
        "changed": changed,
        "role_changed": role_changed,
        "name_changed": name_changed,
        "old_name": prev_name if name_changed else "",
        "new_name": next_name,
        "role": new_role,
    }


def list_member_links(conn, server_url: str) -> dict[str, dict]:
    if not server_url or not _has_hub_member_links_table(conn):
        return {}
    rows = conn.execute(
        """SELECT profile_id, server_url, user_id, user_name, reviewer, role, disabled, bound_at, updated_at
             FROM hub_member_links
            WHERE server_url = ?""",
        (server_url,),
    ).fetchall()
    return {str(r["profile_id"]): dict(r) for r in rows}


def get_member_link_by_profile(conn, profile_id: str, server_url: str) -> dict | None:
    if not profile_id or not server_url or not _has_hub_member_links_table(conn):
        return None
    row = conn.execute(
        """SELECT profile_id, server_url, user_id, user_name, reviewer, role, disabled, bound_at, updated_at
             FROM hub_member_links
            WHERE profile_id = ? AND server_url = ?""",
        (profile_id, server_url),
    ).fetchone()
    return dict(row) if row else None


def get_member_link_by_user(conn, server_url: str, user_id: str) -> dict | None:
    if not server_url or not user_id or not _has_hub_member_links_table(conn):
        return None
    row = conn.execute(
        """SELECT profile_id, server_url, user_id, user_name, reviewer, role, disabled, bound_at, updated_at
             FROM hub_member_links
            WHERE server_url = ? AND user_id = ?""",
        (server_url, user_id),
    ).fetchone()
    return dict(row) if row else None


def upsert_member_link(
    conn,
    *,
    profile_id: str,
    server_url: str,
    user_id: str,
    user_name: str = "",
    reviewer: str = "",
    role: str = "member",
    disabled: bool = False,
    now: str = "",
) -> dict:
    stamp = now or datetime.now().isoformat(timespec="seconds")
    conn.execute(
        """INSERT INTO hub_member_links(
               profile_id, server_url, user_id, user_name, reviewer, role, disabled, bound_at, updated_at
           ) VALUES(?,?,?,?,?,?,?,?,?)
           ON CONFLICT(profile_id, server_url) DO UPDATE SET
               user_id = excluded.user_id,
               user_name = excluded.user_name,
               reviewer = excluded.reviewer,
               role = excluded.role,
               disabled = excluded.disabled,
               updated_at = excluded.updated_at""",
        (
            profile_id,
            server_url,
            user_id,
            str(user_name or ""),
            str(reviewer or ""),
            str(role or "member"),
            int(bool(disabled)),
            stamp,
            stamp,
        ),
    )
    return {
        "profile_id": profile_id,
        "server_url": server_url,
        "user_id": user_id,
        "user_name": str(user_name or ""),
        "reviewer": str(reviewer or ""),
        "role": str(role or "member"),
        "disabled": bool(disabled),
        "updated_at": stamp,
    }


def delete_member_link(conn, profile_id: str, server_url: str) -> None:
    if not profile_id or not server_url or not _has_hub_member_links_table(conn):
        return
    conn.execute(
        "DELETE FROM hub_member_links WHERE profile_id = ? AND server_url = ?",
        (profile_id, server_url),
    )


# ---------------------------------------------------------------------------
# Virtual blob archive adapter for bindle_import / bindle._merge_existing_entry
# ---------------------------------------------------------------------------


class _DownloadedBlobArchive:
    """Duck-typed zipfile-compatible view backed by downloaded temp blob files."""

    def __init__(self, member_paths: dict[str, Path]):
        self._member_paths = member_paths

    def getinfo(self, name: str):
        if name not in self._member_paths:
            raise KeyError(name)
        return self._member_paths[name]

    def open(self, name: str):
        if name not in self._member_paths:
            raise KeyError(name)
        return self._member_paths[name].open("rb")


# ---------------------------------------------------------------------------
# Entry canonical serialization for Hub push
# ---------------------------------------------------------------------------


def _build_hub_entry_bundle(
    entries_repo: EntryRepo,
    attachments_repo: AttachmentRepo,
    entry_id: str,
    *,
    adapter_service=None,
    server_url: str = "",
) -> tuple[dict, dict, list[tuple[str, Path, str, int, str]], dict, list[str], str]:
    """Serialize one local entry into the canonical shared-space representation.

    Always includes canonical notes/tags and excludes payees / local secrets.
    Returns (payload, snapshot, blob_files, profile_dict, ancestors, invoice_sha256).
    """
    entry = entries_repo.get(entry_id)
    if not entry:
        raise HubError("条目不存在或已被删除。")
    conn = entries_repo.db.conn
    service = storage._adapter_service(entries_repo, adapter_service)

    profile_row = conn.execute(
        "SELECT id, name, reviewer, is_default FROM profiles WHERE id = ?",
        (entry.get("profile_id") or "",),
    ).fetchone()
    profile_dict = storage._serialize_profile(dict(profile_row)) if profile_row else {
        "id": entry.get("profile_id") or "",
        "name": "",
        "reviewer": "",
        "is_default": False,
    }
    if server_url and profile_dict.get("id"):
        member_link = get_member_link_by_profile(conn, str(profile_dict["id"]), server_url)
        if member_link and member_link.get("user_id"):
            profile_dict["hub_user_id"] = str(member_link["user_id"])
    entry["_profile_name"] = profile_dict["name"]
    entry["_reviewer"] = profile_dict["reviewer"]

    ocr_rows = conn.execute(
        """SELECT provider, file_sha256, file_name, raw_json, normalized,
                  closure_pass, applied_at, pending, applied_changes,
                  api_calls, status, error, created_at
             FROM ocr_results WHERE entry_id = ? ORDER BY id""",
        (entry_id,),
    ).fetchall()
    entry["_ocr_results"] = [dict(r) for r in ocr_rows]

    batch_note_row = conn.execute(
        "SELECT note FROM batch_entries WHERE entry_id = ? LIMIT 1",
        (entry_id,),
    ).fetchone()
    entry["_batch_note"] = str(batch_note_row["note"] or "").strip() if batch_note_row else ""

    # Adapter public projection (same boundary as bindle export; ask/sensitive fields excluded)
    def _clean_adapter_source(src: dict) -> dict | None:
        if not isinstance(src, dict) or not isinstance(src.get("definition"), dict):
            return None
        from ..adapters.transfer import project_extension_data, public_rule_projection
        clean_def = public_rule_projection(src["definition"], include_ask_fields=set())
        clean_vals, clean_hist = project_extension_data(
            clean_def,
            src.get("extension_values") or [],
            src.get("extension_history") or [],
            include_ask_fields=set(),
        )
        return {
            "source_revision_id": str(src.get("source_revision_id") or ""),
            "source_revision_digest": str(src.get("source_revision_digest") or ""),
            "definition": clean_def,
            "extension_values": clean_vals,
            "extension_history": clean_hist,
            "sources": [],
        }

    sanitized_sources = [
        cleaned for cleaned in (_clean_adapter_source(s) for s in (entry.get("adapter_sources") or []))
        if cleaned is not None
    ]
    adapter_payload = None
    revision_id = entry.get("scheme_revision_id") or ""
    if revision_id and service:
        definition, values, history = storage._extension_records(service, entry_id, revision_id)
        if definition:
            from ..adapters.transfer import project_extension_data, public_rule_projection
            clean_def = public_rule_projection(definition, include_ask_fields=set())
            clean_values, clean_history = project_extension_data(
                clean_def, values, history, include_ask_fields=set()
            )
            adapter_payload = {
                "source_revision_id": revision_id,
                "source_revision_digest": str(definition.get("digest") or ""),
                "definition": clean_def,
                "extension_values": clean_values,
                "extension_history": clean_history,
                "sources": sanitized_sources,
            }
    entry["_adapter"] = adapter_payload

    # Collect local attachment files and make sure sha256 matches actual file bytes.
    blob_files: list[tuple[str, Path, str, int, str]] = []
    seen_shas: set[str] = set()
    invoice_sha256 = ""
    valid_attachments: list[dict] = []
    for att in entry.get("attachments") or []:
        stored_path = str(att.get("stored_path") or "")
        if not stored_path:
            continue
        file_path = attachments_repo.data_root.attachments_dir / stored_path
        if not file_path.is_file():
            raise HubError(f"附件文件缺失：{att.get('original_name') or stored_path}，请先补齐后再上传。")
        sha = str(att.get("sha256") or "").strip().lower()
        if not sha or len(sha) != 64:
            sha = _file_sha256(file_path)
            att = {**att, "sha256": sha}
        size = file_path.stat().st_size
        if size <= 0 or size > MAX_HUB_BLOB_BYTES:
            raise HubError(f"附件 {att.get('original_name') or file_path.name} 大小超出限制。")
        if not invoice_sha256 and att.get("type") in {"invoice_pdf", "invoice_xml"}:
            invoice_sha256 = sha
        if sha not in seen_shas:
            seen_shas.add(sha)
            ctype = mimetypes.guess_type(att.get("original_name") or file_path.name)[0] or "application/octet-stream"
            blob_files.append((sha, file_path, str(att.get("original_name") or file_path.name), size, ctype))
        valid_attachments.append(att)
    entry["attachments"] = valid_attachments

    payload = storage._serialize_entry(entry, include_notes=True, include_tags=True)
    payload.pop("payees", None)
    snap = build_entry_snapshot(payload)
    ancestors = known_ancestors(conn, entry_id)
    return payload, snap, blob_files, profile_dict, ancestors, invoice_sha256


# ---------------------------------------------------------------------------
# Push to shared space
# ---------------------------------------------------------------------------


def _upload_entry_blobs(
    client: HubClient, blob_files: list[tuple[str, Path, str, int, str]], confirmed_shas: set[str],
    *, bound_shas: set[str],
) -> list[str]:
    pending = [blob for blob in blob_files if blob[0] not in confirmed_shas and blob[0] not in bound_shas]

    def upload(blob, signed):
        _sha, path, _name, _size, ctype = blob
        client.upload_blob(signed["upload_url"], path, headers=signed.get("headers") or {"Content-Type": ctype})

    for start in range(0, len(pending), HUB_BLOB_BATCH_SIZE):
        group = pending[start:start + HUB_BLOB_BATCH_SIZE]
        signed_batch = None
        if len(group) > 1:
            signed_batch = client.presign_upload_batch([
                {"sha256": sha, "size_bytes": size, "content_type": ctype, "original_name": name}
                for sha, _path, name, size, ctype in group
            ])
        if signed_batch is None:
            for blob in group:
                sha, _path, name, size, ctype = blob
                signed = client.presign_upload(sha, size, ctype, name)
                if not signed.get("exists"):
                    upload(blob, signed)
                    client.confirm_blob(sha)
                confirmed_shas.add(sha)
            continue

        missing = []
        for blob in group:
            sha = blob[0]
            if signed_batch[sha].get("exists"):
                confirmed_shas.add(sha)
            else:
                missing.append(blob)
        if not missing:
            continue

        uploaded = []
        first_error = None
        with ThreadPoolExecutor(max_workers=min(HUB_UPLOAD_WORKERS, len(missing))) as executor:
            futures = [(blob[0], executor.submit(upload, blob, signed_batch[blob[0]])) for blob in missing]
            for sha, future in futures:
                try:
                    future.result()
                except Exception as exc:
                    if first_error is None:
                        first_error = exc
                else:
                    uploaded.append(sha)
        if uploaded:
            try:
                if len(uploaded) == 1:
                    client.confirm_blob(uploaded[0])
                else:
                    client.confirm_blob_batch(uploaded)
                confirmed_shas.update(uploaded)
            except HubError:
                if first_error is None:
                    raise
        if first_error is not None:
            raise first_error
    return [blob[0] for blob in blob_files]


def push_entries(
    client: HubClient,
    entries_repo: EntryRepo,
    attachments_repo: AttachmentRepo,
    space_id: str,
    entry_ids: list[str],
    *,
    space_name: str = "",
    adapter_service=None,
    review_state: str | None = None,
    review_note: str | None = None,
    upload_state: dict | None = None,
) -> dict:
    if not entry_ids:
        raise HubError("请先选择要上传到共享区的条目。")
    conn = entries_repo.db.conn
    now = datetime.now().isoformat(timespec="seconds")
    confirmed_shas: set[str] = set()

    pushed: list[dict] = []
    unchanged: list[dict] = []
    conflicts: list[dict] = []
    duplicates: list[dict] = []
    locked: list[dict] = []
    failed: list[dict] = []

    for entry_id in dict.fromkeys(str(eid) for eid in entry_ids if str(eid)):
        try:
            payload, snap, blob_files, profile_dict, ancestors, invoice_sha256 = _build_hub_entry_bundle(
                entries_repo, attachments_repo, entry_id, adapter_service=adapter_service, server_url=client.base_url
            )
            existing_link = get_hub_link(conn, entry_id)
            remote_entry_id = ""
            base_revision = 0
            if (
                existing_link
                and existing_link["server_url"] == client.base_url
                and existing_link["space_id"] == space_id
            ):
                remote_entry_id = existing_link["remote_entry_id"]
                base_revision = int(existing_link["remote_revision"] or 0)

            bound_shas: set[str] = set()
            if upload_state is not None and remote_entry_id:
                remote = upload_state.get(remote_entry_id)
                if not remote:
                    raise HubError("共享区中未找到对应条目，请先核对当前空间。", status=404, code="not_found")
                bound_shas = set(remote["blob_shas"])

            blob_shas = _upload_entry_blobs(client, blob_files, confirmed_shas, bound_shas=bound_shas)
            digest = snapshot_digest(snap)
            push_body = {
                "remote_entry_id": remote_entry_id,
                "base_revision": base_revision,
                "invoice_no": str(payload.get("invoice_no") or "").strip(),
                "invoice_sha256": invoice_sha256,
                "snapshot_digest": digest,
                "ancestors": ancestors,
                "profile": profile_dict,
                "payload": payload,
                "blob_shas": blob_shas,
            }
            if review_state is not None:
                push_body["review_state"] = review_state
            if review_note is not None:
                push_body["review_note"] = str(review_note)
            if upload_state is not None:
                push_body["skip_unchanged"] = True
            push_body["submission_id"] = snapshot_digest(push_body)

            res = client.push_entry(space_id, push_body)
            remote_entry = res["entry"]
            record_exchange_base(conn, entry_id, snap, "export", now)
            link = upsert_hub_link(
                conn,
                entry_id,
                server_url=client.base_url,
                space_id=space_id,
                space_name=space_name or (existing_link["space_name"] if existing_link else ""),
                remote_entry=remote_entry,
                synced_at=now,
            )
            conn.commit()
            outcome = unchanged if res.get("unchanged") else pushed
            outcome.append({
                "entry_id": entry_id,
                "remote_entry_id": remote_entry["id"],
                "revision": remote_entry["revision"],
                "created": bool(res.get("created")),
                "invoice_no": payload.get("invoice_no") or "",
                "seller": payload.get("seller") or "",
                "review_state": remote_entry.get("review_state") or "",
                "link": link,
            })
        except HubError as exc:
            item = {
                "entry_id": entry_id,
                "error": str(exc),
                "code": exc.code,
                "payload": exc.payload,
            }
            if exc.code == "revision_conflict":
                conflicts.append(item)
            elif exc.code == "duplicate_invoice":
                duplicates.append(item)
            elif exc.code == "entry_locked":
                locked.append(item)
            else:
                failed.append(item)
        except Exception as exc:  # noqa: BLE001
            failed.append({"entry_id": entry_id, "error": str(exc), "code": "local_error", "payload": {}})

    parts = []
    if pushed:
        parts.append(f"已上传 {len(pushed)} 条")
    if unchanged:
        parts.append(f"无需上传 {len(unchanged)} 条")
    if conflicts:
        parts.append(f"{len(conflicts)} 条远端已有更新，请先拉取合并后再上传")
    if duplicates:
        parts.append(f"{len(duplicates)} 条发票已存在于共享区（已拦截重复提交）")
    if locked:
        parts.append(f"{len(locked)} 条已被审核锁定")
    if failed:
        parts.append(f"{len(failed)} 条失败")
    message = "；".join(parts) + "。" if parts else "没有条目被上传。"
    return {
        "pushed": pushed,
        "unchanged": unchanged,
        "conflicts": conflicts,
        "duplicates": duplicates,
        "locked": locked,
        "failed": failed,
        "message": message,
    }


# ---------------------------------------------------------------------------
# Pull preview & apply (reusing Phase 1 entry_merge + bindle_import)
# ---------------------------------------------------------------------------


def _hub_link_by_remote(conn, server_url: str, space_id: str) -> dict[str, dict]:
    rows = conn.execute(
        """SELECT h.entry_id, h.server_url, h.space_id, h.space_name, h.remote_entry_id,
                  h.remote_revision, h.owner_user_id, h.owner_name, h.review_state,
                  h.review_note, h.last_synced_at
             FROM hub_entry_links h
             JOIN entries e ON e.id = h.entry_id
            WHERE h.server_url = ? AND h.space_id = ?""",
        (server_url, space_id),
    ).fetchall()
    return {str(r["remote_entry_id"]): dict(r) for r in rows if r["remote_entry_id"]}


def preview_pull(
    client: HubClient,
    entries_repo: EntryRepo,
    space_id: str,
    *,
    adapter_service=None,
    target_scheme_id: str | None = None,
    listing: dict | None = None,
    remote_listing: dict | None = None,
) -> dict:
    prefetched = remote_listing if remote_listing is not None else listing
    listing = prefetched if prefetched is not None else client.list_space_entries(space_id, include_withdrawn=True)
    space = listing.get("space") or {"id": space_id, "name": ""}
    space_name = str(space.get("name") or "")
    remote_entries = list(listing.get("entries") or [])

    conn = entries_repo.db.conn
    service = storage._adapter_service(entries_repo, adapter_service)
    links_by_remote = _hub_link_by_remote(conn, client.base_url, space_id)
    by_number, by_hash = storage._entry_identity_maps(conn)

    active_remotes: list[tuple[dict, dict, str]] = []
    withdrawn_local: list[dict] = []

    for remote in remote_entries:
        raw_payload = copy.deepcopy(remote.get("payload") or {})
        raw_payload.pop("payees", None)
        storage._sanitize_exchange_entry(raw_payload)
        remote_id = str(remote.get("id") or "")
        link = links_by_remote.get(remote_id)
        matched_id = link["entry_id"] if link else storage._matching_entry_id(raw_payload, by_number, by_hash)

        if remote.get("review_state") == "withdrawn":
            if matched_id:
                already_acked = (
                    link is not None
                    and str(link.get("review_state") or "") == "withdrawn"
                    and int(link.get("remote_revision") or 0) >= int(remote.get("revision") or 0)
                )
                if not already_acked:
                    withdrawn_local.append({
                        "local_entry_id": matched_id,
                        "remote_entry_id": remote_id,
                        "invoice_no": str(remote.get("invoice_no") or raw_payload.get("invoice_no") or ""),
                        "seller": str(raw_payload.get("seller") or ""),
                        "owner_name": str(remote.get("owner_name") or ""),
                        "updated_at": str(remote.get("updated_at") or ""),
                        "revision": int(remote.get("revision") or 0),
                    })
            continue

        # Normalize untrusted attachment stored_path to safe, unique per-entry virtual paths
        # so '..' or colliding stored_paths across entries can never cause path traversal or clobbering.
        safe_attachments = []
        for att_idx, att in enumerate(raw_payload.get("attachments") or []):
            if not isinstance(att, dict):
                continue
            cleaned_att = dict(att)
            raw_orig = Path(str(cleaned_att.get("original_name") or cleaned_att.get("stored_path") or f"file_{att_idx}")).name
            safe_name = re.sub(r"[^a-zA-Z0-9._\-\u4e00-\u9fff]", "_", raw_orig)[:120] or f"file_{att_idx}"
            cleaned_att["stored_path"] = f"hub_{remote_id}/{att_idx}_{safe_name}"
            safe_attachments.append(cleaned_att)
        raw_payload["attachments"] = safe_attachments

        # Server stores ancestors newest-first; keep newest-first for entry_merge.find_common_base.
        ancestors = list(dict.fromkeys([
            *(str(a) for a in (remote.get("ancestors") or []) if str(a)),
            *(str(a) for a in (raw_payload.get("exchange_ancestors") or []) if str(a)),
        ]))
        raw_payload["exchange_ancestors"] = ancestors
        profile = remote.get("profile") or {}
        if profile.get("id") and not raw_payload.get("profile_id"):
            raw_payload["profile_id"] = profile["id"]
        if profile.get("name") and not raw_payload.get("profile_name"):
            raw_payload["profile_name"] = profile["name"]
        if profile.get("reviewer") and not raw_payload.get("reviewer"):
            raw_payload["reviewer"] = profile["reviewer"]
        active_remotes.append((remote, raw_payload, matched_id))

    matched_ids = {m for _, _, m in active_remotes if m}
    snapshots = storage._import_preview_snapshots(entries_repo, matched_ids)
    exchange_bases = load_exchange_bases(conn, matched_ids)
    profiles_list = [dict(r) for r in conn.execute("SELECT id, name, reviewer FROM profiles").fetchall()]
    profile_by_id = {p["id"]: p for p in profiles_list}

    target_revision_id = ""
    if target_scheme_id and service:
        target = service.get_scheme(target_scheme_id)
        target_revision_id = target.get("current_revision_id") or target.get("revision_id") or ""

    counts = {"new": 0, "merge": 0, "conflict": 0, "unchanged": 0}
    preview_entries: list[dict] = []
    declared_profiles: dict[str, dict] = {}
    profile_owners: dict[str, set[str]] = defaultdict(set)

    for remote, entry, matched_id in active_remotes:
        remote_id = str(remote.get("id") or "")
        link = links_by_remote.get(remote_id)
        hub_meta = {
            "remote_entry_id": remote_id,
            "space_id": space_id,
            "space_name": space_name,
            "revision": int(remote.get("revision") or 0),
            "owner_user_id": str(remote.get("owner_user_id") or ""),
            "owner_name": str(remote.get("owner_name") or ""),
            "review_state": str(remote.get("review_state") or ""),
            "review_note": str(remote.get("review_note") or ""),
            "updated_by_name": str(remote.get("updated_by_name") or ""),
            "updated_at": str(remote.get("updated_at") or ""),
        }
        entry["hub_meta"] = hub_meta
        profile = remote.get("profile") or {}
        pid = str(entry.get("profile_id") or profile.get("id") or "__fallback__")
        if hub_meta["owner_user_id"]:
            profile_owners[pid].add(hub_meta["owner_user_id"])
        if pid not in declared_profiles:
            declared_profiles[pid] = {
                "id": pid,
                "name": str(profile.get("name") or entry.get("profile_name") or remote.get("owner_name") or ""),
                "reviewer": str(profile.get("reviewer") or entry.get("reviewer") or ""),
                "is_default": False,
            }

        local_review = link or {}
        review_changed = (
            str(local_review.get("review_state") or "") != hub_meta["review_state"]
            or str(local_review.get("review_note") or "") != hub_meta["review_note"]
            or str(local_review.get("owner_user_id") or "") != hub_meta["owner_user_id"]
            or int(local_review.get("remote_revision") or 0) != hub_meta["revision"]
        )
        entry["hub_review_changed"] = bool(matched_id and review_changed)
        source_adapter = entry.get("adapter") or {}
        entry["adapter_compatibility"] = {
            "available": bool(source_adapter.get("definition")),
            "source_revision_digest": source_adapter.get("source_revision_digest", ""),
            "required_capabilities": [],
            "missing_capabilities": [],
        }
        if source_adapter.get("definition"):
            try:
                from ..adapters.transfer import supported_rule_capabilities
                required, missing = supported_rule_capabilities(source_adapter["definition"])
                entry["adapter_compatibility"].update(
                    required_capabilities=required,
                    missing_capabilities=missing,
                    available=not missing,
                )
            except (ValueError, TypeError, KeyError) as exc:
                entry["adapter_compatibility"].update(available=False, missing_capabilities=[str(exc)])
        if source_adapter:
            public_package = source_adapter.get("definition", {}).get("manifest", {}).get("package_id", "")
            entry["extension_merge_preview"] = storage._extension_merge_preview(
                entries_repo, matched_id, source_adapter, public_package
            )
        revision_id = (snapshots.get(matched_id) or {}).get("scheme_revision_id") if matched_id else target_revision_id
        entry["role_mapping_preview"] = storage._role_mapping_preview(entries_repo, entry, revision_id)

        if matched_id:
            existing = snapshots.get(matched_id) or {}
            plan = plan_entry_merge(
                existing,
                entry,
                local_bases=exchange_bases.get(matched_id, {}),
                local_batch_note=str(existing.get("_batch_note") or ""),
                local_extension_values=existing.get("_extension_values"),
                extension_preview=entry.get("extension_merge_preview"),
                include_notes=True,
                include_tags=True,
            )
            entry["existing_entry_id"] = matched_id
            entry["existing_batches"] = existing.get("batches") or []
            entry["existing_profile"] = profile_by_id.get(existing.get("profile_id")) or {}
            entry["merge_preview"] = plan
            entry["merge_changes"] = list(plan.get("summary") or [])
            if plan.get("has_conflicts"):
                action = "conflict"
            elif plan.get("items") or plan.get("has_changes") or review_changed:
                action = "merge"
            else:
                action = "unchanged"
            entry["import_action"] = action
            counts[action] += 1
        else:
            entry["existing_entry_id"] = ""
            entry["existing_batches"] = []
            entry["merge_preview"] = None
            entry["merge_changes"] = []
            entry["import_action"] = "new"
            counts["new"] += 1
        preview_entries.append(entry)

    by_name = defaultdict(list)
    for profile in profiles_list:
        by_name[str(profile.get("name") or "").strip()].append(profile)
    profile_choices = {}
    member_links = list_member_links(conn, client.base_url)
    for source_profile in declared_profiles.values():
        source_id = str(source_profile.get("id") or "")
        if not source_id or str(source_profile.get("reviewer") or "").strip():
            continue
        candidates = by_name.get(str(source_profile.get("name") or "").strip(), [])
        owners = profile_owners.get(source_id, set())
        if owners:
            candidates = [p for p in candidates if not member_links.get(p["id"])
                          or member_links[p["id"]]["user_id"] in owners]
        if len(candidates) > 1:
            profile_choices[source_id] = {"status": "ambiguous", "candidates": candidates}
        elif len(candidates) == 1:
            profile_choices[source_id] = {"status": "unique", "candidates": candidates}

    return {
        "space": space,
        "entries": preview_entries,
        "profiles": list(declared_profiles.values()),
        "counts": counts,
        "import_plan": counts,
        "profile_mapping_preview": profile_choices,
        "target_scheme_id": target_scheme_id or "",
        "withdrawn_local": withdrawn_local,
        "verified": True,
        "tampered": False,
        "tampered_files": [],
        "options": {"include_notes": True, "include_tags": True},
        "preview_version": storage._local_preview_version(entries_repo, matched_ids, snapshots=snapshots),
    }


def _selected_entry_indexes(opts: dict, total: int) -> set[int] | None:
    if "selected_entry_indexes" not in opts or opts.get("selected_entry_indexes") is None:
        return None
    out: set[int] = set()
    for val in opts.get("selected_entry_indexes") or []:
        idx = int(val)
        if 0 <= idx < total:
            out.add(idx)
    return out


def _selected_profile_ids(opts: dict) -> set[str] | None:
    if "selected_profile_ids" not in opts or opts.get("selected_profile_ids") is None:
        return None
    return {str(v or "") for v in (opts.get("selected_profile_ids") or [])}


def _parse_entry_batch_overrides(opts: dict) -> dict[int, dict]:
    overrides: dict[int, dict] = {}
    for raw_idx, raw_ov in (opts.get("entry_batch_overrides") or {}).items():
        idx = int(raw_idx)
        ov = dict(raw_ov or {})
        mode = str(ov.get("mode") or "default")
        if mode == "default":
            continue
        if mode not in {"keep", "none", "existing", "new"}:
            raise HubError("单条批次设置无效，请重新选择。")
        norm = {"mode": mode}
        if mode == "existing":
            norm["batch_id"] = str(ov.get("batch_id") or "").strip()
            if not norm["batch_id"]:
                raise HubError("请为单条设置选择报账批次。")
        elif mode == "new":
            norm["batch_name"] = str(ov.get("batch_name") or "").strip()
            if not norm["batch_name"]:
                raise HubError("请填写单条设置的新批次名称。")
        overrides[idx] = norm
    return overrides


def _download_needed_blobs(
    client: HubClient,
    space_id: str,
    needed_downloads: dict[str, tuple[str, str]],
    tmp_root: Path,
    *,
    cancel_check=None,
) -> dict[str, Path]:
    """Download deduplicated blobs via batch presigning and bounded worker threads."""
    items = [(_validate_sha256(sha), remote_id) for sha, (remote_id, _orig_name) in needed_downloads.items()]
    downloaded_paths: dict[str, Path] = {}
    abort_event = threading.Event()
    pass_cancel = getattr(client.download_blob, "__func__", None) is HubClient.download_blob

    def is_aborted() -> bool:
        return abort_event.is_set() or client._closed.is_set() or (cancel_check is not None and cancel_check())

    def download_one(sha: str, download_url: str) -> tuple[str, Path]:
        if is_aborted():
            raise HubError("同步已取消。", code="cancelled")
        dest = tmp_root / sha
        kwargs: dict[str, Any] = {"expected_sha256": sha}
        if pass_cancel:
            kwargs["cancel_check"] = is_aborted
        client.download_blob(download_url, dest, **kwargs)
        return sha, dest

    for start in range(0, len(items), HUB_BLOB_BATCH_SIZE):
        if is_aborted():
            raise HubError("同步已取消。", code="cancelled")
        group = items[start:start + HUB_BLOB_BATCH_SIZE]
        signed_batch: dict[str, dict] | None = None
        if len(group) > 1:
            signed_batch = client.presign_download_batch([
                {"sha256": sha, "space_id": space_id, "entry_id": remote_id}
                for sha, remote_id in group
            ])
        if signed_batch is None:
            signed_batch = {}
            for sha, remote_id in group:
                if is_aborted():
                    raise HubError("同步已取消。", code="cancelled")
                signed_batch[sha] = client.presign_download(sha, space_id, remote_id)

        first_error: BaseException | None = None
        workers = min(HUB_DOWNLOAD_WORKERS, len(group))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            futures = [
                executor.submit(download_one, sha, signed_batch[sha]["download_url"])
                for sha, _remote_id in group
            ]
            for future in as_completed(futures):
                try:
                    sha, dest = future.result()
                    downloaded_paths[sha] = dest
                except BaseException as exc:
                    if first_error is None:
                        first_error = exc
                    abort_event.set()
                    for pending in futures:
                        pending.cancel()
        if first_error is not None:
            for path in downloaded_paths.values():
                path.unlink(missing_ok=True)
            raise first_error
    return downloaded_paths


def apply_pull(
    client: HubClient,
    entries_repo: EntryRepo,
    attachments_repo: AttachmentRepo,
    space_id: str,
    profile_id: str,
    options: dict | None = None,
    *,
    preview: dict | None = None,
    listing: dict | None = None,
    remote_listing: dict | None = None,
    adapter_service=None,
    cancel_check=None,
    on_before_commit=None,
    local_lock=None,
) -> dict:
    opts = options if isinstance(options, dict) else {}
    service = storage._adapter_service(entries_repo, adapter_service)
    requested_scheme_id = str(opts.get("scheme_id") or "").strip() or None
    has_positional_opts = any(
        opts.get(k) for k in ("selected_entry_indexes", "entry_merge_decisions", "entry_batch_overrides", "role_mappings")
    )
    if preview is None and has_positional_opts:
        raise HubError("同步预览已过期，请重新点击「拉取合并」后再确认。")

    prefetched = remote_listing if remote_listing is not None else listing
    if preview is None and prefetched is None:
        if cancel_check is not None and cancel_check():
            raise HubError("同步已取消。", code="cancelled")
        prefetched = client.list_space_entries(space_id, include_withdrawn=True)

    conn = entries_repo.db.conn
    lock_ctx = local_lock if local_lock is not None else contextlib.nullcontext()

    # Phase 1: Read local state and plan downloads under local_lock (no network I/O).
    with lock_ctx:
        if cancel_check is not None and cancel_check():
            raise HubError("同步已取消。", code="cancelled")
        if on_before_commit is not None:
            on_before_commit(conn)
        inspected = copy.deepcopy(preview) if preview is not None else preview_pull(
            client,
            entries_repo,
            space_id,
            adapter_service=service,
            target_scheme_id=requested_scheme_id,
            remote_listing=prefetched,
        )
        space = inspected.get("space") or {"id": space_id, "name": ""}
        space_name = str(space.get("name") or "")
        entries = inspected.get("entries") or []

        if preview is not None and inspected.get("preview_version"):
            preview_matched = {str(e.get("existing_entry_id") or "") for e in entries if e.get("existing_entry_id")}
            current_version = storage._local_preview_version(entries_repo, preview_matched)
            if current_version != inspected["preview_version"]:
                raise HubError("预览后本机条目已发生变化，请重新打开「拉取合并」核对。")
        selected_entry_indexes = _selected_entry_indexes(opts, len(entries))
        selected_profile_ids = _selected_profile_ids(opts)
        profile_overrides = opts.get("profile_overrides") or {}
        profile_mappings = opts.get("profile_mappings") or {}
        role_mappings_by_entry = opts.get("role_mappings") or {}
        raw_merge_decisions = opts.get("entry_merge_decisions") or {}
        import_tags = [str(tag).strip() for tag in (opts.get("tags") or []) if str(tag).strip()]
        target_batch_id = str(opts.get("batch_id") or "").strip()
        new_batch_name = str(opts.get("batch_name") or "").strip()
        move_existing_entries = bool(opts.get("move_existing_entries"))
        entry_batch_overrides = _parse_entry_batch_overrides(opts)

        if target_batch_id and new_batch_name:
            raise HubError("已有批次和新建批次不能同时指定。")
        if target_batch_id:
            row = conn.execute("SELECT id FROM batches WHERE id = ?", (target_batch_id,)).fetchone()
            if not row:
                raise HubError("所选报账批次不存在。")

        # Re-plan merge against current local DB right before downloading blobs / writing.
        by_number, by_hash = storage._entry_identity_maps(conn)
        links_by_remote = _hub_link_by_remote(conn, client.base_url, space_id)

        # Determine which blobs need downloading from COS/hub.
        selected_rows: list[tuple[int, dict, str]] = []
        existing_ids_needed: set[str] = set()
        for idx, entry in enumerate(entries):
            if selected_entry_indexes is not None and idx not in selected_entry_indexes:
                continue
            source_pid = str(entry.get("profile_id") or "__fallback__")
            if selected_profile_ids is not None and source_pid not in selected_profile_ids:
                continue
            remote_id = str((entry.get("hub_meta") or {}).get("remote_entry_id") or "")
            link = links_by_remote.get(remote_id)
            matched_id = link["entry_id"] if link else storage._matching_entry_id(entry, by_number, by_hash)
            if preview is not None and matched_id != str(entry.get("existing_entry_id") or ""):
                raise HubError("预览后本机条目已发生变化，请重新打开「拉取合并」核对。", code="local_changed")
            selected_rows.append((idx, entry, matched_id))
            if matched_id:
                existing_ids_needed.add(matched_id)

        local_snapshots = storage._import_preview_snapshots(entries_repo, existing_ids_needed)
        local_bases_map = load_exchange_bases(conn, existing_ids_needed)
        pre_download_matched = set(existing_ids_needed)
        pre_download_version = (
            storage._local_preview_version(entries_repo, pre_download_matched, snapshots=local_snapshots)
            if pre_download_matched
            else ""
        )

        # Collect (sha256, remote_entry_id, arcname) for only the missing files actually needed.
        needed_downloads: dict[str, tuple[str, str]] = {}  # sha -> (remote_entry_id, original_name)
        member_by_sha: dict[str, list[str]] = defaultdict(list)

        for idx, entry, matched_id in selected_rows:
            remote_id = str((entry.get("hub_meta") or {}).get("remote_entry_id") or "")
            if not matched_id:
                for att in entry.get("attachments") or []:
                    sha = str(att.get("sha256") or "").strip().lower()
                    stored_path = str(att.get("stored_path") or "")
                    if sha and stored_path:
                        member_by_sha[sha].append(f"attachments/{stored_path}")
                        needed_downloads.setdefault(sha, (remote_id, str(att.get("original_name") or "")))
                continue

            existing = local_snapshots.get(matched_id) or {}
            local_shas = {str(a.get("sha256") or "").lower() for a in (existing.get("attachments") or []) if a.get("sha256")}
            src_adapter = entry.get("adapter") or {}
            pub_pkg = src_adapter.get("definition", {}).get("manifest", {}).get("package_id", "") if src_adapter else ""
            ext_preview = storage._extension_merge_preview(entries_repo, matched_id, src_adapter, pub_pkg) if src_adapter else None
            plan = plan_entry_merge(
                existing,
                entry,
                local_bases=local_bases_map.get(matched_id, {}),
                local_batch_note=str(existing.get("_batch_note") or ""),
                local_extension_values=existing.get("_extension_values"),
                extension_preview=ext_preview,
                include_notes=True,
                include_tags=True,
            )
            entry_decisions = storage.validate_entry_decisions(
                plan,
                raw_merge_decisions.get(str(idx)) if isinstance(raw_merge_decisions, dict) else None,
            )
            for item in plan.get("items") or []:
                if item.get("kind") != "attachment_group":
                    continue
                choice = entry_decisions.get(item["key"], "keep_local")
                if choice == "keep_local":
                    continue
                group_key = item["group_key"]
                target_shas = (
                    set(item.get("three_way_shas") or [])
                    if choice == "three_way"
                    else None
                )
                for att in entry.get("attachments") or []:
                    if storage.attachment_group_key(att) != group_key:
                        continue
                    sha = str(att.get("sha256") or "").strip().lower()
                    stored_path = str(att.get("stored_path") or "")
                    if not sha or not stored_path or sha in local_shas:
                        continue
                    if target_shas is not None and sha not in target_shas:
                        continue
                    member_by_sha[sha].append(f"attachments/{stored_path}")
                    needed_downloads.setdefault(sha, (remote_id, str(att.get("original_name") or "")))

    # Phase 2: Download missing blobs outside local_lock and outside any DB transaction.
    with tempfile.TemporaryDirectory(prefix="tidoc-hub-pull-") as tmp_dir:
        tmp_root = Path(tmp_dir)
        member_paths: dict[str, Path] = {}
        if needed_downloads:
            downloaded_paths = _download_needed_blobs(
                client, space_id, needed_downloads, tmp_root, cancel_check=cancel_check
            )
            for sha, path in downloaded_paths.items():
                for arcname in member_by_sha.get(sha, []):
                    member_paths[arcname] = path

        archive = _DownloadedBlobArchive(member_paths)
        now = datetime.now().isoformat(timespec="seconds")
        package_profiles = {str(p.get("id") or ""): p for p in (inspected.get("profiles") or []) if p.get("id")}
        created_files: list[Path] = []
        created_dirs: list[Path] = []
        removed_files: list[Path] = []
        imported_ids: list[str] = []
        updated_ids: list[str] = []
        status_updated_ids: list[str] = []
        withdrawn_updated = 0
        merged_details: list[dict] = []
        skipped: list[dict] = []
        destination_by_entry_index: dict[int, str] = {}
        default_batch_entry_indexes: set[int] = set()
        pending_batch_notes: list[tuple[str, str, bool]] = []
        imported_exchange_records: list[tuple[str, dict]] = []

        # Phase 3: Re-validate local state & context guard, then write atomically under local_lock.
        with lock_ctx:
            if cancel_check is not None and cancel_check():
                raise HubError("同步已取消。", code="cancelled")
            try:
                if not conn.in_transaction:
                    conn.execute("BEGIN IMMEDIATE")

                if on_before_commit is not None:
                    on_before_commit(conn)
                if pre_download_matched:
                    live_version = storage._local_preview_version(entries_repo, pre_download_matched)
                    if live_version != pre_download_version:
                        raise HubError("同步下载期间本机条目已发生变化，请重试。", code="local_changed")
                live_by_number, live_by_hash = storage._entry_identity_maps(conn)
                live_links_by_remote = _hub_link_by_remote(conn, client.base_url, space_id)
                for _idx, entry, expected_matched in selected_rows:
                    rid = str((entry.get("hub_meta") or {}).get("remote_entry_id") or "")
                    live_link = live_links_by_remote.get(rid)
                    live_matched = live_link["entry_id"] if live_link else storage._matching_entry_id(entry, live_by_number, live_by_hash)
                    if live_matched != expected_matched:
                        raise HubError("同步下载期间本机条目已发生变化，请重试。", code="local_changed")
                if target_batch_id and not conn.execute("SELECT 1 FROM batches WHERE id = ?", (target_batch_id,)).fetchone():
                    raise HubError("所选报账批次不存在。", code="local_changed")

                existing_profiles = [dict(r) for r in conn.execute("SELECT id, name, reviewer FROM profiles").fetchall()]
                profile_count_before = len(existing_profiles)
                created_profile_ids: list[str] = []
                source_profile_map: dict[str, str] = {}
                for src_id, dst_id in (profile_mappings.items() if isinstance(profile_mappings, dict) else []):
                    if str(dst_id or "").strip():
                        source_profile_map[str(src_id)] = str(dst_id).strip()
                explicit_profile_map = dict(source_profile_map)
                resolved_profiles: dict[tuple[str, str], str] = {}
                member_links = list_member_links(conn, client.base_url)

                def resolve_profile(source_profile: dict | None, source_id: str, owner_user_id: str = "") -> str:
                    name = str((source_profile or {}).get("name") or "").strip()
                    reviewer = str((source_profile or {}).get("reviewer") or "").strip()

                    def available(p):
                        link = member_links.get(p["id"])
                        return not owner_user_id or not link or link["user_id"] == owner_user_id

                    def remember(pid):
                        if not any(p["id"] == pid and available(p) for p in existing_profiles):
                            raise HubError("所选报账人不存在或已关联另一位团队成员，请先核对人员关联。", code="profile_binding_conflict")
                        if owner_user_id and client.base_url:
                            bound = get_member_link_by_user(conn, client.base_url, owner_user_id)
                            if bound and bound["profile_id"] != pid:
                                raise HubError("该成员已关联其他本机报账人，请先在团队名册中调整关联。", code="profile_binding_conflict")
                            if not member_links.get(pid):
                                member_links[pid] = upsert_member_link(
                                    conn, profile_id=pid, server_url=client.base_url,
                                    user_id=owner_user_id, user_name=name, reviewer=reviewer, now=now,
                                )
                        if source_id:
                            source_profile_map[source_id] = pid
                        resolved_profiles[(source_id, owner_user_id)] = pid
                        return pid

                    if source_id and source_id in explicit_profile_map:
                        return remember(explicit_profile_map[source_id])
                    if (source_id, owner_user_id) in resolved_profiles:
                        return resolved_profiles[(source_id, owner_user_id)]
                    if owner_user_id and client.base_url:
                        bound = get_member_link_by_user(conn, client.base_url, owner_user_id)
                        if bound and any(p["id"] == bound["profile_id"] for p in existing_profiles):
                            return remember(bound["profile_id"])
                    if not name:
                        return remember(profile_id)
                    candidates = [p for p in existing_profiles if available(p) and p["name"] == name
                                  and (not reviewer or str(p.get("reviewer") or "").strip() == reviewer)]
                    if len(candidates) == 1:
                        return remember(candidates[0]["id"])
                    if len(candidates) > 1:
                        raise HubError(f"本机存在多位名为「{name}」的报账人，请先在预览中指定对应身份。")
                    import uuid
                    new_pid = uuid.uuid4().hex
                    conn.execute(
                        """INSERT INTO profiles(id, name, reviewer, is_default, created_at)
                           VALUES(?,?,?,0,?)""",
                        (new_pid, name, reviewer, now),
                    )
                    created_profile_ids.append(new_pid)
                    existing_profiles.append({"id": new_pid, "name": name, "reviewer": reviewer})
                    return remember(new_pid)

                restorer = bindle_import._EntryRestorer(
                    entries_repo=entries_repo,
                    attachments_repo=attachments_repo,
                    requested_scheme_id=requested_scheme_id,
                    adapter_service=service,
                    inspected=inspected,
                    import_tags=import_tags,
                    package_profiles=package_profiles,
                    resolve_profile=resolve_profile,
                    source_profile_map=source_profile_map,
                    created_files=created_files,
                    created_dirs=created_dirs,
                    role_mappings_by_entry=role_mappings_by_entry if isinstance(role_mappings_by_entry, dict) else {},
                    now=now,
                )
                for idx, entry, matched_id in selected_rows:
                    hub_meta = entry.get("hub_meta") or {}
                    remote_link_payload = {
                        "id": hub_meta.get("remote_entry_id") or "",
                        "revision": hub_meta.get("revision") or 0,
                        "owner_user_id": hub_meta.get("owner_user_id") or "",
                        "owner_name": hub_meta.get("owner_name") or "",
                        "review_state": hub_meta.get("review_state") or "",
                        "review_note": hub_meta.get("review_note") or "",
                    }
                    invoice_no = str(entry.get("invoice_no") or "").strip()
                    source_pid = str(entry.get("profile_id") or "__fallback__")
                    if matched_id:
                        destination_by_entry_index[idx] = matched_id
                        if move_existing_entries:
                            default_batch_entry_indexes.add(idx)
                        role_map = role_mappings_by_entry.get(str(idx), {}) if isinstance(role_mappings_by_entry, dict) else {}
                        entry_decisions = (
                            raw_merge_decisions.get(str(idx))
                            if isinstance(raw_merge_decisions, dict)
                            else None
                        )
                        changes, _applied = storage._merge_existing_entry(
                            conn,
                            entries_repo,
                            attachments_repo,
                            archive,
                            matched_id,
                            entry,
                            import_tags,
                            now,
                            created_files,
                            False,
                            role_mappings=role_map if isinstance(role_map, dict) else {},
                            merge_decisions=entry_decisions,
                            removed_files=removed_files,
                            package_options={"include_notes": True, "include_tags": True},
                        )
                        incoming_batch_note = str(entry.get("batch_note") or "").strip()
                        if incoming_batch_note and _applied.get("batch_note") != "keep_local":
                            pending_batch_notes.append((matched_id, incoming_batch_note, False))
                        imported_exchange_records.append((matched_id, entry))
                        upsert_hub_link(
                            conn,
                            matched_id,
                            server_url=client.base_url,
                            space_id=space_id,
                            space_name=space_name,
                            remote_entry=remote_link_payload,
                            synced_at=now,
                        )
                        if changes:
                            updated_ids.append(matched_id)
                            merged_details.append({
                                "entry_id": matched_id,
                                "invoice_no": invoice_no,
                                "seller": entry.get("seller", ""),
                                "changes": changes,
                            })
                        elif entry.get("hub_review_changed"):
                            status_updated_ids.append(matched_id)
                        else:
                            skipped.append({
                                "_entry_id": matched_id,
                                "invoice_no": invoice_no,
                                "seller": entry.get("seller", ""),
                            })
                        continue

                    lookup_pid = "" if source_pid == "__fallback__" else source_pid
                    source_profile = package_profiles.get(lookup_pid) or {
                        "name": entry.get("profile_name") or hub_meta.get("owner_name") or "",
                        "reviewer": entry.get("reviewer") or "",
                    }
                    override = profile_overrides.get(source_pid) or profile_overrides.get("__fallback__")
                    if override:
                        source_profile = dict(source_profile)
                        for k in ("name", "reviewer"):
                            if k in override:
                                source_profile[k] = str(override.get(k) or "").strip()
                    dest_pid = resolve_profile(source_profile, lookup_pid, owner_user_id=str(hub_meta.get("owner_user_id") or ""))
                    new_id = restorer.restore(entry, idx, dest_pid, invoice_no, archive)
                    imported_ids.append(new_id)
                    destination_by_entry_index[idx] = new_id
                    default_batch_entry_indexes.add(idx)
                    incoming_batch_note = str(entry.get("batch_note") or "").strip()
                    if incoming_batch_note:
                        pending_batch_notes.append((new_id, incoming_batch_note, True))
                    imported_exchange_records.append((new_id, entry))
                    upsert_hub_link(
                        conn,
                        new_id,
                        server_url=client.base_url,
                        space_id=space_id,
                        space_name=space_name,
                        remote_entry=remote_link_payload,
                        synced_at=now,
                    )

                # Also update local hub_entry_links for withdrawn remote entries if matched locally
                for w in inspected.get("withdrawn_local") or []:
                    local_id = w.get("local_entry_id")
                    if local_id:
                        cur = conn.execute(
                            """UPDATE hub_entry_links
                                  SET review_state = 'withdrawn', remote_revision = ?, last_synced_at = ?
                                WHERE entry_id = ? AND server_url = ? AND space_id = ?""",
                            (int(w.get("revision") or 0), now, local_id, client.base_url, space_id),
                        )
                        withdrawn_updated += int(cur.rowcount or 0)

                (target_batch_id, batch_created, global_batch_created,
                 individually_assigned, globally_assigned) = bindle_import._assign_batches(
                    conn, now, default_batch_entry_indexes, entry_batch_overrides,
                    destination_by_entry_index, target_batch_id, new_batch_name,
                )

                for note_entry_id, incoming_note, is_new in pending_batch_notes:
                    batch_row = conn.execute(
                        "SELECT batch_id, note FROM batch_entries WHERE entry_id = ? LIMIT 1",
                        (note_entry_id,),
                    ).fetchone()
                    note_applied = False
                    if batch_row:
                        merged_bnote = merge_text(str(batch_row["note"] or ""), incoming_note)
                        if merged_bnote != str(batch_row["note"] or ""):
                            conn.execute(
                                "UPDATE batch_entries SET note = ? WHERE batch_id = ? AND entry_id = ?",
                                (merged_bnote, batch_row["batch_id"], note_entry_id),
                            )
                            note_applied = True
                    else:
                        field_row = conn.execute(
                            "SELECT current FROM entry_fields WHERE entry_id = ? AND field = 'notes'",
                            (note_entry_id,),
                        ).fetchone()
                        current_notes = str(field_row["current"] or "") if field_row else ""
                        if incoming_note not in current_notes:
                            tagged = incoming_note if incoming_note.startswith(BATCH_NOTE_PREFIX.strip()) else f"{BATCH_NOTE_PREFIX}{incoming_note}"
                            next_notes = merge_text(current_notes, tagged)
                            if field_row is None:
                                conn.execute(
                                    """INSERT INTO entry_fields(entry_id, field, origin, current, modified, value_source)
                                       VALUES(?, 'notes', '', ?, 0, '')""",
                                    (note_entry_id, next_notes),
                                )
                            else:
                                conn.execute(
                                    "UPDATE entry_fields SET current = ? WHERE entry_id = ? AND field = 'notes'",
                                    (next_notes, note_entry_id),
                                )
                            if not is_new:
                                conn.execute(
                                    """INSERT INTO field_history(entry_id, field, old_value, new_value, profile_id, changed_at)
                                       VALUES(?, 'notes', ?, ?, '', ?)""",
                                    (note_entry_id, current_notes, next_notes, now),
                                )
                            note_applied = True
                    if note_applied and not is_new:
                        conn.execute("UPDATE entries SET updated_at = ? WHERE id = ?", (now, note_entry_id))
                        if note_entry_id not in updated_ids:
                            updated_ids.append(note_entry_id)
                        skipped = [item for item in skipped if item.get("_entry_id") != note_entry_id]

                for item in skipped:
                    item.pop("_entry_id", None)

                affected_ids = list(dict.fromkeys(imported_ids + updated_ids))
                if affected_ids and created_profile_ids:
                    has_default = conn.execute("SELECT 1 FROM profiles WHERE is_default = 1 LIMIT 1").fetchone()
                    if not has_default:
                        conn.execute("UPDATE profiles SET is_default = 1 WHERE id = ?", (created_profile_ids[0],))
                    profile_count_after = conn.execute("SELECT COUNT(*) c FROM profiles").fetchone()["c"]
                    if profile_count_before < 2 <= profile_count_after:
                        conn.execute(
                            """INSERT INTO meta(key, value) VALUES('tidoc.multiClaimantMode', '1')
                               ON CONFLICT(key) DO UPDATE SET value = excluded.value"""
                        )

                for affected_id in affected_ids:
                    entries_repo.recompute_status(affected_id, commit=False)
                    if entries_repo.has_imported_payment_recognition(affected_id):
                        entries_repo.refresh_payment_check(
                            affected_id, commit=False, remind_pending=False, imported_only=True
                        )
                    else:
                        has_local_pay_rec = conn.execute(
                            """SELECT 1 FROM attachments
                                WHERE entry_id = ? AND type = 'payment_screenshot'
                                  AND COALESCE(recognition_status, '') <> ''
                                  AND recognition_version NOT LIKE '%:imported'
                                LIMIT 1""",
                            (affected_id,),
                        ).fetchone() is not None
                        if not has_local_pay_rec:
                            entries_repo.clear_payment_check(affected_id, commit=False)

                remote_snapshot_digests: dict[str, str] = {}
                if imported_exchange_records:
                    post_snapshots = storage._import_preview_snapshots(
                        entries_repo, {entry_id for entry_id, _ in imported_exchange_records}
                    )
                    for rec_entry_id, incoming_entry in imported_exchange_records:
                        inc_snap = build_entry_snapshot(incoming_entry)
                        remote_snapshot_digests[rec_entry_id] = record_exchange_base(
                            conn, rec_entry_id, inc_snap, "import", now
                        )
                        post_local = post_snapshots.get(rec_entry_id)
                        if post_local is not None:
                            local_snap = build_entry_snapshot(
                                post_local,
                                batch_note=str(post_local.get("_batch_note") or ""),
                                extension_values=post_local.get("_extension_values"),
                            )
                            record_exchange_base(conn, rec_entry_id, local_snap, "import", now)

                conn.commit()
            except BaseException:
                conn.rollback()
                for file_path in reversed(created_files):
                    try:
                        file_path.unlink(missing_ok=True)
                    except OSError:
                        pass
                for folder in created_dirs:
                    if folder.is_dir():
                        try:
                            shutil.rmtree(folder)
                        except OSError:
                            pass
                raise

    for old_path in removed_files:
        try:
            old_path.unlink(missing_ok=True)
        except OSError:
            pass

    parts = []
    if imported_ids:
        parts.append(f"拉取新增 {len(imported_ids)} 条")
    if updated_ids:
        parts.append(f"更新 {len(updated_ids)} 条")
    if status_updated_ids:
        parts.append(f"同步审核状态 {len(status_updated_ids)} 条")
    if skipped and not (imported_ids or updated_ids or status_updated_ids):
        parts.append(f"{len(skipped)} 条无变化")
    if inspected.get("withdrawn_local"):
        parts.append(f"发现 {len(inspected['withdrawn_local'])} 条已被撤回")
    message = "；".join(parts) + "。" if parts else "没有条目需要同步。"

    return {
        "imported": len(imported_ids),
        "updated": len(updated_ids),
        "status_updated": len(status_updated_ids),
        "withdrawn_updated": withdrawn_updated,
        "entry_ids": imported_ids,
        "updated_entry_ids": updated_ids,
        "status_updated_entry_ids": status_updated_ids,
        "remote_snapshot_digests": remote_snapshot_digests,
        "merged": merged_details,
        "skipped": skipped,
        "withdrawn_local": inspected.get("withdrawn_local") or [],
        "batch_id": target_batch_id if globally_assigned else "",
        "batch_created": batch_created,
        "message": message,
    }


def _entry_bundle_digest(
    payload: dict,
    snap: dict,
    profile_dict: dict,
    invoice_no: str,
    invoice_sha256: str,
) -> str:
    att_meta = [
        [
            str(att.get("sha256") or ""),
            str(att.get("type") or ""),
            str(att.get("role_id") or ""),
            str(att.get("recognition_version") or ""),
            str(att.get("recognition_status") or ""),
            str(att.get("recognized_value") or ""),
            str(att.get("recognition_message") or ""),
        ]
        for att in (payload.get("attachments") or [])
    ]
    material = {
        "snapshot": snap,
        "profile": {
            "id": str(profile_dict.get("id") or ""),
            "name": str(profile_dict.get("name") or ""),
            "reviewer": str(profile_dict.get("reviewer") or ""),
            "hub_user_id": str(profile_dict.get("hub_user_id") or ""),
        },
        "invoice_no": str(invoice_no or ""),
        "invoice_sha256": str(invoice_sha256 or ""),
        "att_meta": att_meta,
        "check_message": str(payload.get("check_message") or ""),
    }
    encoded = json.dumps(material, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _entry_att_meta_digest(
    payload: dict,
    snap_digest: str,
    invoice_no: str,
    invoice_sha256: str,
    profile_dict: dict,
    owner_user_id: str,
) -> str:
    att_meta = [
        [
            str(att.get("sha256") or ""),
            str(att.get("type") or ""),
            str(att.get("role_id") or ""),
            str(att.get("recognition_version") or ""),
            str(att.get("recognition_status") or ""),
            str(att.get("recognized_value") or ""),
            str(att.get("recognition_message") or ""),
        ]
        for att in (payload.get("attachments") or [])
    ]
    meta_material = {
        "snapshot_digest": snap_digest,
        # Local profile IDs differ across computers; compare the stable owner and display fields.
        "profile": {"name": str(profile_dict.get("name") or ""),
                    "reviewer": str(profile_dict.get("reviewer") or ""),
                    "hub_user_id": str(profile_dict.get("hub_user_id") or owner_user_id or "")},
        "invoice_no": str(invoice_no or ""),
        "invoice_sha256": str(invoice_sha256 or ""),
        "att_meta": att_meta,
        "check_message": str(payload.get("check_message") or ""),
    }
    return hashlib.sha256(
        json.dumps(meta_material, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def prepare_review_context(
    conn,
    entries_repo: EntryRepo,
    attachments_repo: AttachmentRepo,
    base_url: str,
    entry_id: str,
    *,
    push_local: bool = True,
    adapter_service=None,
    entry_sync_state: dict | None = None,
) -> dict:
    link = get_hub_link(conn, entry_id)
    if not link or link["server_url"] != base_url or not link["remote_entry_id"]:
        raise HubError("该条目尚未关联到当前共享区。")
    ctx: dict[str, Any] = {
        "entry_id": entry_id,
        "link": link,
        "push_local": bool(push_local),
        "base_revision": int(link.get("remote_revision") or 0),
        "local_unchanged_hint": False,
    }
    if push_local:
        payload, snap, blob_files, profile_dict, ancestors, invoice_sha256 = _build_hub_entry_bundle(
            entries_repo, attachments_repo, entry_id, adapter_service=adapter_service, server_url=base_url
        )
        inv_no = str(payload.get("invoice_no") or "").strip()
        snap_digest = snapshot_digest(snap)
        bundle_digest = _entry_bundle_digest(payload, snap, profile_dict, inv_no, invoice_sha256)
        att_meta_digest = _entry_att_meta_digest(payload, snap_digest, inv_no, invoice_sha256,
                                                 profile_dict, str(link.get("owner_user_id") or ""))
        local_unchanged = bool(
            entry_sync_state
            and int(entry_sync_state.get("remote_revision") or 0) == ctx["base_revision"]
            and entry_sync_state.get("bundle_digest") == bundle_digest
        )
        ctx.update({
            "payload": payload,
            "snap": snap,
            "blob_files": blob_files,
            "profile_dict": profile_dict,
            "ancestors": ancestors,
            "invoice_no": inv_no,
            "invoice_sha256": invoice_sha256,
            "snap_digest": snap_digest,
            "bundle_digest": bundle_digest,
            "att_meta_digest": att_meta_digest,
            "local_unchanged_hint": local_unchanged,
        })
    return ctx


def execute_review_network(
    client: HubClient,
    ctx: dict,
    *,
    review_state: str,
    review_note: str = "",
    submission_id: str = "",
) -> dict:
    link = ctx["link"]
    space_id = str(link["space_id"])
    remote_entry_id = str(link["remote_entry_id"])
    base_revision = int(ctx["base_revision"] or 0)
    sub_id = str(submission_id or "").strip()

    try:
        use_direct_review = (not ctx["push_local"]) or bool(ctx.get("local_unchanged_hint"))
        bound_shas: set[str] = set()
        upload_states: dict | None = None

        if not use_direct_review:
            upload_states = client.upload_state(space_id, [remote_entry_id])
            if upload_states is not None:
                remote = upload_states.get(remote_entry_id)
                if not remote:
                    raise HubError("共享区中未找到对应条目，请先核对当前空间。", status=404, code="not_found")
                r_rev = int(remote.get("revision") or 0)
                revision_changed = bool(base_revision and r_rev != base_revision)
                if revision_changed and not sub_id:
                    raise HubError(
                        f"共享区已有更新（当前版本 v{r_rev}，你的基线为 v{base_revision}），请先拉取合并后再提交审核结果。",
                        status=409,
                        code="revision_conflict",
                    )
                if (
                    not revision_changed
                    and remote.get("att_meta_digest")
                    and remote.get("att_meta_digest") == ctx.get("att_meta_digest")
                    and remote.get("snapshot_digest") == ctx.get("snap_digest")
                ):
                    use_direct_review = True
                else:
                    # A confirmed prior push may already have advanced the revision. Replay the
                    # exact body without transferring files; the server checks receipts first,
                    # then rejects a real conflict under the write lock before checking blobs.
                    bound_shas = ({blob[0] for blob in ctx["blob_files"]} if revision_changed
                                  else set(remote.get("blob_shas") or []))

        if use_direct_review:
            remote_entry = client.review_entry(
                space_id,
                remote_entry_id,
                review_state=review_state,
                review_note=review_note,
                base_revision=base_revision,
                submission_id=sub_id,
            )
            return {"mode": "review", "remote_entry": remote_entry}

        blob_shas = _upload_entry_blobs(client, ctx["blob_files"], set(), bound_shas=bound_shas)
        push_body = {
            "remote_entry_id": remote_entry_id,
            "base_revision": base_revision,
            "invoice_no": ctx["invoice_no"],
            "invoice_sha256": ctx["invoice_sha256"],
            "snapshot_digest": ctx["snap_digest"],
            "ancestors": ctx["ancestors"],
            "profile": ctx["profile_dict"],
            "payload": ctx["payload"],
            "blob_shas": blob_shas,
            "review_state": review_state,
            "review_note": str(review_note or ""),
        }
        if upload_states is not None:
            push_body["skip_unchanged"] = True
        push_body["submission_id"] = snapshot_digest(push_body)
        res = client.push_entry(space_id, push_body)
        return {"mode": "push", "remote_entry": res["entry"]}
    except HubError as exc:
        if exc.code == "request_unconfirmed" or exc.payload.get("unconfirmed"):
            raise HubError(
                "审核提交结果未确认（网络连接超时或中断，服务器可能已保存）。请点击重试以核对结果，勿重复切换状态。",
                code="review_unconfirmed",
                payload={"unconfirmed": True, "submission_id": sub_id},
            ) from exc
        raise


def commit_review_result(
    conn,
    entry_id: str,
    base_url: str,
    ctx: dict,
    net_res: dict,
    now: str,
) -> dict:
    link = ctx["link"]
    remote_entry = net_res["remote_entry"]
    pushed_changes = net_res["mode"] == "push"
    if pushed_changes:
        record_exchange_base(conn, entry_id, ctx["snap"], "export", now)
    updated_link = upsert_hub_link(
        conn,
        entry_id,
        server_url=base_url,
        space_id=link["space_id"],
        space_name=link["space_name"],
        remote_entry=remote_entry,
        synced_at=now,
    )
    msg = "已更新共享区审核状态并同步本机修改。" if pushed_changes else "已更新共享区审核状态。"
    return {"entry": remote_entry, "link": updated_link, "message": msg, "pushed": pushed_changes}


def review_entry(
    client: HubClient,
    entries_repo: EntryRepo,
    attachments_repo: AttachmentRepo,
    entry_id: str,
    *,
    review_state: str,
    review_note: str = "",
    push_local: bool = True,
    adapter_service=None,
    submission_id: str = "",
) -> dict:
    conn = entries_repo.db.conn
    ctx = prepare_review_context(
        conn,
        entries_repo,
        attachments_repo,
        client.base_url,
        entry_id,
        push_local=push_local,
        adapter_service=adapter_service,
    )
    net_res = execute_review_network(
        client,
        ctx,
        review_state=review_state,
        review_note=review_note,
        submission_id=submission_id,
    )
    now = datetime.now().isoformat(timespec="seconds")
    result = commit_review_result(conn, entry_id, client.base_url, ctx, net_res, now)
    conn.commit()
    return {"entry": result["entry"], "link": result["link"], "message": result["message"]}


def withdraw_entry(client: HubClient, entries_repo: EntryRepo, entry_id: str) -> dict:
    conn = entries_repo.db.conn
    link = get_hub_link(conn, entry_id)
    if not link or link["server_url"] != client.base_url or not link["remote_entry_id"]:
        raise HubError("该条目尚未关联到当前共享区。")
    remote_entry = client.withdraw_entry(
        link["space_id"],
        link["remote_entry_id"],
        base_revision=int(link["remote_revision"] or 0),
    )
    now = datetime.now().isoformat(timespec="seconds")
    updated_link = upsert_hub_link(
        conn,
        entry_id,
        server_url=client.base_url,
        space_id=link["space_id"],
        space_name=link["space_name"],
        remote_entry=remote_entry,
        synced_at=now,
    )
    conn.commit()
    return {"entry": remote_entry, "link": updated_link, "message": "已从共享区撤回该条目（本机数据不受影响）。"}
