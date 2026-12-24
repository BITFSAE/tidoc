"""PyWebView JS↔Python 桥暴露的 API（设计文档第 4 节）。

前端通过 window.pywebview.api.<method> 调用。所有方法返回可 JSON 序列化的 dict / list，
统一用 {"ok": bool, ...} 包裹，异常转成 {"ok": False, "error": msg}，避免桥抛异常。
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import sqlite3
import re
import shutil
import subprocess
import sys
import time
import threading
import webbrowser
import uuid
from decimal import Decimal, InvalidOperation
from pathlib import Path

from tidoc import __version__

from .db import (
    AttachmentRepo,
    BatchRepo,
    Database,
    DataRoot,
    EntryRepo,
    OcrRepo,
    ProfileRepo,
)

from .api_shared import (
    AUTO_UPDATE_PREF_KEY,
    mask_secret,
    OCR_ACCESS_KEY_ID_PREF_KEY,
    OCR_ACCESS_KEY_SECRET_PREF_KEY,
    DEFAULT_PAID_TO_INVOICE_PREF_KEY,
    DEFAULT_ENTRY_TITLE_PREF_KEY,
    BINDLE_INCLUDE_NOTES_PREF_KEY,
    BINDLE_INCLUDE_TAGS_PREF_KEY,
    SHOW_CREATED_AT_PREF_KEY,
    INVOICE_VERIFICATION_WATCH_DIR_PREF_KEY,
    INVOICE_VERIFICATION_TRASH_SOURCE_PREF_KEY,
    INVOICE_VERIFICATION_AUTO_CAPTCHA_PREF_KEY,
    INVOICE_VERIFICATION_CAPTCHA_USAGE_PREF_KEY,
    UPDATE_LAST_CHECK_KEY,
    UPDATE_LAST_RESULT_KEY,
    MAX_DROPPED_FILE_BYTES,
    MAX_DROPPED_TOTAL_BYTES,
    DuplicateInvoiceError,
    _guard,
    _is_inside,
    _remove_empty_dropped_parent
)
from .api_schemes import SchemeApi
from .api_verification import InvoiceVerificationApi, supports_pdf_print
from .api_updates import UpdateApi
from .api_qr import QrTicketApi
from .api_payment_ai import PaymentAiApi, payment_result_current
from .api_hub import HubApi


class Api(SchemeApi, InvoiceVerificationApi, UpdateApi, QrTicketApi, PaymentAiApi, HubApi):
    def __init__(
        self,
        data_root: str | Path | None = None,
        launch_file: str = "",
        update_health_path: str | Path | None = None,
    ):
        self._api_lock = threading.RLock()
        from .services.payment_ai import PaymentClient
        self._payment_ai_lock = threading.Lock()
        self._payment_ai_jobs = {}
        self.data_root = DataRoot(data_root, manage_pointer=True)
        self._payment_ai_client = PaymentClient(self.data_root.root / "payment-ai-cache")
        self.db = Database(self.data_root.db_path)
        self.profiles = ProfileRepo(self.db)
        self.entries = EntryRepo(self.db)
        self.attachments = AttachmentRepo(self.db, self.data_root)
        self.batches = BatchRepo(self.db)
        self.ocr = OcrRepo(self.db)
        from .adapters.service import AdapterService
        self.adapters = AdapterService(self.db,self.data_root)
        self.adapters.bootstrap()
        self.db.adapter_service = self.adapters
        self._export_planner_instance = None
        self._window = None
        self._update_health_path = Path(update_health_path) if update_health_path else None
        self._verification_sessions: dict[str, dict] = {}
        self._verification_window_lock = threading.Lock()
        self._verification_batch_jobs: dict[str, dict] = {}
        self._qr_fetch_lock = threading.Lock()
        self._qr_fetch_jobs = {}
        self._update_check_lock = threading.Lock()
        self._update_check_jobs = {}
        self._bindle_inspection_cache: dict | None = None
        self._hub_pull_cache: dict | None = None
        self._launch_files = [launch_file] if launch_file else []
        from .services.native_drop import NativeDropRegistry
        self._native_drops = NativeDropRegistry()
        _cleanup_old_dropped_files(self.data_root.dropped_dir)
        self._sync_entry_statuses()
        self._sync_payment_checks()
        self._init_hub_sync()
        from .services.updater import CoreUpdateManager
        self._core_updater = CoreUpdateManager(self.data_root.updates_dir)

    def __dir__(self):
        """只向 pywebview 暴露 Api 及其职责类定义的公开方法。

        pywebview 6.x 会用 dir() 枚举并递归进入公开属性，若不限制，会把
        self.db / self.profiles / self.data_root 等仓储对象（乃至 Path.unlink
        等文件系统方法）全部当成 JS API 暴露：既有安全隐患，又让注入体积暴涨、
        拖慢桥就绪，导致前端首个调用报「后端方法不存在」。
        """
        internal = {"bind_window", "queue_launch_file", "enable_native_drop"}
        return list(dict.fromkeys(
            name for base in type(self).__mro__ for name in vars(base)
            if not name.startswith("_")
            and name not in internal
            and callable(getattr(type(self), name))
        ))

    def _ensure_entries_not_reimbursed(self, entry_ids, action: str = "修改") -> None:
        reimbursed = self.batches.reimbursed_batches_of_entries(list(entry_ids or []))
        if reimbursed:
            batch = next(iter(reimbursed.values()))
            raise ValueError(
                f"该条目所属批次「{batch['name']}」已报销锁定，无法{action}；仅可修改备注和标签，如需调整请先撤回已报销。"
            )

    def bind_window(self, window) -> None:
        self._window = window

    def enable_native_drop(self, window) -> None:
        """让原生层把拖入文件的真实路径交给后端，页面不必再读取文件内容回传。"""
        from webview.dom import DOMEventHandler

        handler = DOMEventHandler(self._native_drops.record)

        def attach() -> None:
            try:
                window.dom.document.events.drop += handler
            except Exception:  # noqa: BLE001 - 失败时拖入仍走读取文件内容的老流程
                self._native_drops.enabled = False
            else:
                self._native_drops.enabled = True

        # 页面重新载入后原有的监听会丢失，所以每次载入完成都登记一次。
        window.events.loaded += attach

    def queue_launch_file(self, path: str) -> None:
        """Queue a .tidoc path handed off by a secondary application launch."""
        value = str(path or "")
        if not value:
            return
        with self._api_lock:
            if value not in self._launch_files:
                self._launch_files.append(value)


    def _invoice_verification_preferences(self) -> dict:
        return {
            "watch_directory": self._preference_value(
                INVOICE_VERIFICATION_WATCH_DIR_PREF_KEY
            ),
            "trash_source_after_archive": self._preference_value(
                INVOICE_VERIFICATION_TRASH_SOURCE_PREF_KEY, "0"
            ) == "1",
            "auto_captcha": self._verification_auto_captcha_enabled(),
            "auto_captcha_supported": supports_pdf_print(),
            **self._verification_captcha_usage(),
        }

    @staticmethod
    def _preference_flag(value) -> bool:
        if isinstance(value, bool):
            return value
        return str(value).strip().lower() in {"1", "true", "yes", "on"}

    def _verification_auto_captcha_enabled(self) -> bool:
        """「用 AI 自动填写验证码」总开关；没有保存过时默认开启。"""
        return self._preference_value(INVOICE_VERIFICATION_AUTO_CAPTCHA_PREF_KEY, "1") != "0"

    def _verification_captcha_usage(self) -> dict:
        """验证码识别的累计次数和估算费用，只在本机统计，设置里显示。"""
        try:
            stats = json.loads(self._preference_value(
                INVOICE_VERIFICATION_CAPTCHA_USAGE_PREF_KEY, "{}"))
            return {
                "captcha_calls": int(stats.get("count") or 0),
                "captcha_cost": float(stats.get("cost") or 0),
            }
        except (TypeError, ValueError, AttributeError):
            return {"captcha_calls": 0, "captcha_cost": 0.0}

    # ------------------------------------------------------------ 身份
    @_guard
    def list_profiles(self):
        profiles = self.profiles.list()
        cfg = self._hub_config()
        server_url = str(cfg.get("server_url") or "").strip()
        if server_url and self._hub_token():
            from .services import hub_sync
            links = hub_sync.list_member_links(self.db.conn, server_url)
            for p in profiles:
                lnk = links.get(p["id"])
                if lnk:
                    p["hub"] = {
                        "user_id": lnk["user_id"],
                        "user_name": lnk["user_name"],
                        "disabled": bool(lnk["disabled"]),
                    }
        return profiles

    @_guard
    def create_profile(self, name, reviewer, is_default=False, optional=None):
        if self.adapters.get_scheme()["definition"].get("effective_settings",{}).get("profile.reviewer_required") and not str(reviewer or "").strip():
            raise ValueError("当前报账方案要求填写审核人。")
        return self.profiles.create(name, reviewer, is_default, **(optional or {}))

    @_guard
    def update_profile(self, profile_id, fields=None):
        result=self.profiles.update(profile_id, **(fields or {}))
        for row in self.db.conn.execute("SELECT id FROM entries WHERE profile_id=?",(profile_id,)).fetchall():
            self.entries.recompute_status(row["id"])
        return result

    @_guard
    def set_default_profile(self, profile_id):
        self.profiles.set_default(profile_id)
        return {"profile_id": profile_id}

    @_guard
    def delete_profile(self, profile_id):
        self.profiles.delete(profile_id)
        return {"deleted": profile_id}

    # ------------------------------------------------------------ 应用偏好
    @_guard
    def app_preference(self, key, default=""):
        scheme=self.adapters.get_scheme()
        setting_aliases={DEFAULT_PAID_TO_INVOICE_PREF_KEY:"entry.default_paid_to_invoice",BINDLE_INCLUDE_NOTES_PREF_KEY:"transfer.include_notes",BINDLE_INCLUDE_TAGS_PREF_KEY:"transfer.include_tags"}
        if str(key) in setting_aliases:
            result=scheme["definition"]["effective_settings"].get(setting_aliases[str(key)])
            return "1" if result is True else "0"
        if str(key)==DEFAULT_ENTRY_TITLE_PREF_KEY:
            return self._default_entry_title()
        if str(key).startswith("tidoc.operator."):
            selected=self.adapters.payees.get_default(scheme["id"]) or {}
            field={"name":"name","student_id":"personnel_id","contact":"contact","bank_name":"bank_name","bank_card":"account_number"}.get(str(key).split(".")[-1])
            return selected.get(field,"") if field else ""
        return self._preference_value(str(key), str(default))

    @_guard
    def set_app_preference(self, key, value):
        from .adapters.service import LEGACY_KEYS
        if str(key) in LEGACY_KEYS:
            self.adapters.update_legacy_preference(str(key),str(value))
        self._set_preference_value(str(key), str(value))
        return {"key": str(key), "value": str(value)}

    @_guard
    def material_requirements(self):
        return self.adapters.material_requirements()

    @_guard
    def set_material_requirements(self, requirements=None):
        values = self.adapters.update_material_requirements(requirements or {})
        return values

    # ------------------------------------------------------------ 抬头与税号
    def _recognition_context(self, scheme_id=None, entry_id=None):
        from .engine import RecognitionContext
        if entry_id:
            return self.entries.recognition_context(entry_id)
        return RecognitionContext.from_definition(self.adapters.get_scheme(scheme_id)["definition"])

    def _policy_context(self, scheme_id=None, entry_id=None):
        from .engine import PolicyContext
        if entry_id:
            return self.entries.policy_context(entry_id)
        return PolicyContext.from_definition(self.adapters.get_scheme(scheme_id)["definition"])

    def _require_adapter_ready(self):
        if not self.adapters.setup_state().get("ready"):
            raise ValueError("请先完成报账方案选择或原有设置迁移。")

    @_guard
    def title_profiles(self):
        titles = self.adapters.get_scheme()["definition"].get("scheme",{}).get("titles",[])
        return {"profiles":[{"name":t["name"],"tax_id":t.get("tax_id","")} for t in titles],"titles":titles}

    @_guard
    def set_title_profiles(self, profiles=None):
        self.adapters.update_titles([p for p in (profiles or []) if str(p.get("name","")).strip()])
        return self.title_profiles()["data"]


    @_guard
    def take_launch_file(self):
        """返回启动或后续双击 .tidoc 时携带的下一个路径。"""
        path = self._launch_files.pop(0) if self._launch_files else ""
        return {"path": path or ""}

    @_guard
    def invoice_verification_preferences(self):
        return self._invoice_verification_preferences()

    @_guard
    def set_invoice_verification_preferences(self, options=None):
        values = dict(options or {})
        current = self._invoice_verification_preferences()
        watch_directory = current["watch_directory"]
        trash_source = current["trash_source_after_archive"]
        auto_captcha = current["auto_captcha"]

        if "watch_directory" in values:
            watch_directory = str(values.get("watch_directory") or "").strip()
            if watch_directory:
                path = Path(watch_directory).expanduser()
                if not path.is_dir():
                    raise ValueError("选择的查验单归档目录不存在。")
                path = path.resolve()
                if _is_inside(self.data_root.root, path):
                    raise ValueError("查验单归档目录不能位于 tidoc 数据目录内。")
                watch_directory = str(path)
        if "trash_source_after_archive" in values:
            trash_source = self._preference_flag(values["trash_source_after_archive"])
        if "auto_captcha" in values:
            auto_captcha = self._preference_flag(values["auto_captcha"])

        self.db.conn.executemany(
            "INSERT INTO meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (
                (INVOICE_VERIFICATION_WATCH_DIR_PREF_KEY, watch_directory),
                (
                    INVOICE_VERIFICATION_TRASH_SOURCE_PREF_KEY,
                    "1" if trash_source else "0",
                ),
                (
                    INVOICE_VERIFICATION_AUTO_CAPTCHA_PREF_KEY,
                    "1" if auto_captcha else "0",
                ),
            ),
        )
        self.db.conn.commit()
        return self._invoice_verification_preferences()

    @_guard
    def app_info(self):
        repository = "https://github.com/totok22/tidoc"
        return {
            "name": "tidoc",
            "version": __version__,
            "author": "totok22",
            "repository": repository,
            "releases": f"{repository}/releases/latest",
        }

    @_guard
    def settings_data(self):
        """Read local settings in one bridge call, without scanning directories."""
        paths = self._data_root_info()
        defaults = {
            "tidoc.multiClaimantMode": "",
            AUTO_UPDATE_PREF_KEY: "1",
            SHOW_CREATED_AT_PREF_KEY: "0",
        }
        return {
            "paths": paths,
            "app_info": self.app_info()["data"],
            "preferences": {key: self._preference_value(key, default) for key, default in defaults.items()},
            "payment_ai": self.payment_ai_settings()["data"],
            "verification": self._invoice_verification_preferences(),
            "channel": self._update_channel(),
        }

    @_guard
    def mark_frontend_ready(self):
        """Signal a replacement helper only after the main interface is usable."""
        if self._update_health_path is None:
            return {"required": False}
        target = self._update_health_path.resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        pending = target.with_name(f".{target.name}-{os.getpid()}.tmp")
        pending.write_text(
            json.dumps({"pid": os.getpid(), "version": __version__}, ensure_ascii=False),
            "utf-8",
        )
        os.replace(pending, target)
        return {"required": True}

    # ------------------------------------------------------------ 录入 / 识别
    @_guard
    def parse_files(self, xml_path=None, pdf_path=None, scheme_id=None):
        """先解析、不落库，供前端预览识别结果与校验。"""
        from .engine import check_invoice, parse_invoice_files

        parsed = parse_invoice_files(xml_path, pdf_path,context=self._recognition_context(scheme_id))
        check = check_invoice(parsed,context=self._policy_context(scheme_id))
        return {"parsed": parsed.to_dict(), "check": check.to_dict()}

    @_guard
    def reparse_entries(self, entry_ids):
        """用原始发票附件刷新明细、已核实的购销方信息和识别提醒。"""
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML
        from .engine import check_invoice, parse_invoice_files
        from .engine.models import FIELD_AGREE, FIELD_VERIFIED
        from .engine.money import d

        self._ensure_entries_not_reimbursed(entry_ids, "重新识别")
        results = []
        seen = set()
        for entry_id in entry_ids or []:
            if not entry_id or entry_id in seen:
                continue
            seen.add(entry_id)
            entry = self.entries.get(entry_id)
            if not entry:
                results.append({"entry_id": entry_id, "ok": False, "error": "条目不存在"})
                continue
            try:
                xml_attachment = next(
                    (a for a in entry["attachments"] if a["type"] == TYPE_INVOICE_XML),
                    None,
                )
                pdf_attachment = next(
                    (a for a in entry["attachments"] if a["type"] == TYPE_INVOICE_PDF),
                    None,
                )
                if not xml_attachment and not pdf_attachment:
                    raise ValueError("缺少原始发票 PDF 或 XML")

                xml_path = (
                    self.data_root.attachments_dir / xml_attachment["stored_path"]
                    if xml_attachment else None
                )
                pdf_path = (
                    self.data_root.attachments_dir / pdf_attachment["stored_path"]
                    if pdf_attachment else None
                )
                parsed = parse_invoice_files(xml_path, pdf_path,context=self._recognition_context(entry_id=entry_id))
                if (
                    entry.get("invoice_no")
                    and parsed.invoice_no
                    and parsed.invoice_no != entry["invoice_no"]
                    and parsed.invoice_type != "railway"
                ):
                    raise ValueError("附件中的发票号码与当前条目不一致")

                # 条目中已锁定或人工修正的发票总额仍是校验权威值；重新识别
                # 不静默覆盖实付、备注或人工修正过的关键字段。购销方名称经
                # 两种读取方式一致或独立校验后可更新，税号沿用本地纠正并留痕。
                # 单条发票的全部写入在同一事务内完成：任何一步失败都回滚，
                # 不会留下半套明细或提前标成最新识别结果。
                with self.db.transaction():
                    self.entries.set_invoice_evidence(entry_id, parsed, commit=False)
                    manual_fields = self.entries.human_modified_locked_fields(entry_id)
                    total_check = parsed.field_checks.get("total")
                    if (parsed.total_present and total_check
                            and total_check.state in {FIELD_AGREE, FIELD_VERIFIED}
                            and self.entries.fill_recognized_total(
                                entry_id, parsed.total, commit=False)):
                        entry["total"] = str(parsed.total)
                    for field in ("invoice_no", "invoice_date"):
                        candidate = getattr(parsed, field)
                        evidence = parsed.field_checks.get(field)
                        if field in manual_fields:
                            setattr(parsed, field, entry.get(field) or "")
                        elif (
                            getattr(parsed, "invoice_type", "general") == "railway"
                            and candidate
                            and evidence
                            and evidence.state in {FIELD_AGREE, FIELD_VERIFIED}
                        ):
                            if self.entries.update_recognized_invoice_field(
                                entry_id, field, candidate, commit=False
                            ):
                                entry[field] = candidate
                    for field in ("seller", "buyer_name"):
                        candidate = getattr(parsed, field)
                        evidence = parsed.field_checks.get(field)
                        if field in manual_fields:
                            setattr(parsed, field, entry.get(field) or "")
                        elif candidate and evidence and evidence.state in {FIELD_AGREE, FIELD_VERIFIED}:
                            self.entries.update_recognized_party_field(
                                entry_id, field, candidate, commit=False)
                    parsed.total_present = bool(str(entry.get("total") or "").strip())
                    parsed.total = d(entry.get("total"))
                    for field in ("seller_tax_id", "buyer_tax_id"):
                        if field in manual_fields:
                            setattr(parsed, field, entry.get(field) or "")
                        else:
                            self.entries.update_recognized_party_field(
                                entry_id, field, getattr(parsed, field), commit=False)
                    buyer_check = parsed.field_checks.get("buyer_name")
                    if (buyer_check and buyer_check.state in {FIELD_AGREE, FIELD_VERIFIED}
                            and self.entries.repair_recognized_title(
                                entry_id, parsed.buyer_name, commit=False)):
                        entry["title"] = parsed.buyer_name
                    from .db.manual_changes import current_manual_fields
                    protect_manual_items = "items" in current_manual_fields(entry, ["items"])
                    check_parsed = self.entries.parsed_for_check(entry_id) if protect_manual_items else parsed
                    check = check_invoice(check_parsed, expected_title=entry.get("title", ""),context=self._policy_context(entry_id=entry_id))
                    self.entries.replace_recognized_items(
                        entry_id,
                        parsed.items,
                        parsed.source,
                        check.status,
                        check.message,
                        commit=False,
                        protect_manual_items=protect_manual_items,
                    )
                    self.entries.mark_invoice_recognized(entry_id, commit=False)
                refreshed = self.entries.get(entry_id) or {}
                results.append({
                    "entry_id": entry_id,
                    "ok": True,
                    "check_status": refreshed.get("check_status", check.status),
                    "check_message": refreshed.get("check_message", check.message),
                    "item_count": len(refreshed.get("items") or parsed.items),
                })
            except Exception as exc:  # noqa: BLE001 — 单条失败不阻断其余批量任务
                results.append({"entry_id": entry_id, "ok": False, "error": str(exc)})

        succeeded = [result for result in results if result.get("ok")]
        return {
            "processed": len(results),
            "resolved": sum(result["check_status"] == "pass" for result in succeeded),
            "remaining": sum(result["check_status"] != "pass" for result in succeeded),
            "failed": [result for result in results if not result.get("ok")],
            "results": results,
        }

    @_guard
    def create_entry(self, profile_id, title="", xml_path=None, pdf_path=None,
                     payment_paths=None, inspection_path=None, status="draft",
                     physical_paths=None,scheme_id=None,batch_id=None,payment_ai_job_id=None):
        """从上传文件创建条目：解析 → 校验 → 落库 → 复制附件。"""
        from .engine import check_invoice, parse_invoice_files

        self._require_adapter_ready()
        scheme = self.adapters.get_scheme(scheme_id)
        if batch_id:
            batch = self.batches.get(batch_id)
            if batch and batch.get("reimbursement_stage") == "reimbursed":
                raise ValueError(f"批次「{batch['name']}」已报销锁定，无法调入条目；如需调整请先撤回已报销。")
            if not scheme_id and batch and batch.get("default_scheme_id"):
                scheme = self.adapters.get_scheme(batch["default_scheme_id"])
                scheme["current_revision_id"] = batch["default_revision_id"]
                scheme["definition"] = self.adapters.get_revision(batch["default_revision_id"])
        from .engine import RecognitionContext, PolicyContext
        recognition = RecognitionContext.from_definition(scheme["definition"])
        policy = PolicyContext.from_definition(scheme["definition"])
        parsed = None
        if xml_path or pdf_path:
            parsed = parse_invoice_files(xml_path, pdf_path,context=recognition)
            self._ensure_invoice_not_duplicate(parsed, [xml_path, pdf_path])

        entry_id = None
        settings=scheme["definition"].get("effective_settings",{})
        default_title_id=settings.get("entry.default_title_id")
        title = title or next((item["name"] for item in scheme["definition"]["scheme"].get("titles",[]) if item["id"]==default_title_id),"")
        try:
            entry_id = self.entries.create(
                profile_id,
                title=title,
                parsed=parsed,
                status=status,
                default_paid_to_total=settings.get("entry.default_paid_to_invoice",True),
                scheme_id=scheme["id"],scheme_revision_id=scheme["current_revision_id"],
            )

            if parsed:
                check = check_invoice(parsed, expected_title=title,context=policy)
                self.entries.set_check(entry_id, check.status, check.message)

            from .db import (
                TYPE_INSPECTION,
                TYPE_INVOICE_PDF,
                TYPE_INVOICE_XML,
                TYPE_PAYMENT,
                TYPE_PHYSICAL_IMAGE,
            )
            if xml_path:
                self.attachments.add(entry_id, xml_path, TYPE_INVOICE_XML)
            if pdf_path:
                self.attachments.add(entry_id, pdf_path, TYPE_INVOICE_PDF)
            if parsed:
                self.entries.mark_invoice_recognized(entry_id)
            for pp in (payment_paths or []):
                attachment = self.attachments.add(entry_id, pp, TYPE_PAYMENT)
                self._maybe_apply_payment_ai_amount(entry_id, attachment, apply=False, job_id=payment_ai_job_id)
            for physical_path in (physical_paths or []):
                self._validate_attachment_for_entry(entry_id, physical_path, TYPE_PHYSICAL_IMAGE)
                self.attachments.add(entry_id, physical_path, TYPE_PHYSICAL_IMAGE)
            if inspection_path:
                self._validate_attachment_for_entry(entry_id, inspection_path, TYPE_INSPECTION)
                self.attachments.add(entry_id, inspection_path, TYPE_INSPECTION)

            if batch_id:
                self.batches.add_entries(batch_id,[entry_id])
            self.entries.recompute_status(entry_id)
            return self.entries.get(entry_id)
        except Exception as exc:
            if entry_id:
                cleanup_error = self._discard_incomplete_entry(entry_id)
                if cleanup_error:
                    raise RuntimeError(
                        f"{exc}；失败后的临时数据清理未完成：{cleanup_error}"
                    ) from exc
            raise

    # ------------------------------------------------------------ 文件夹批量导入
    @_guard
    def scan_folder(self, folder):
        """扫描目录，按发票 PDF 生成批量导入预览。"""
        from .services.folder_import import scan_folder

        return scan_folder(folder)

    @_guard
    def scan_files(self, paths):
        """扫描多选或拖入的发票文件，按发票 PDF 生成批量导入预览。"""
        from .services.folder_import import scan_files

        return scan_files(paths or [])

    def _staged_drop_path(self, name: str) -> Path:
        dest_dir = self.data_root.dropped_dir / uuid.uuid4().hex[:8]
        dest_dir.mkdir(parents=True, exist_ok=True)
        return dest_dir / name

    def _discard_staged_drop(self, paths):
        for path in paths:
            dest = Path(path)
            dest.unlink(missing_ok=True)
            _remove_empty_dropped_parent(self.data_root.dropped_dir, dest.parent)

    @_guard
    def take_dropped_paths(self, files):
        """拖入文件的真实位置已由原生层报给后端时，直接从磁盘复制到中转区（流式，不占内存）。

        没有原生路径（监听没登记上、文件在受保护位置等）时返回 None，由前端改为读取文件内容。
        """
        requested = [
            {"name": str(item.get("name") or ""), "size": item.get("size")}
            for item in (files or []) if isinstance(item, dict)
        ]
        sources = self._native_drops.claim(requested)
        if sources is None:
            return {"paths": None}
        self.data_root.dropped_dir.mkdir(parents=True, exist_ok=True)
        out: list[str] = []
        total_bytes = 0
        try:
            for source, item in zip(sources, requested):
                name = _safe_filename(item["name"] or Path(source).name or "dropped-file")
                size = Path(source).stat().st_size
                if size > MAX_DROPPED_FILE_BYTES:
                    raise ValueError(f"文件过大：{name}（单个文件不能超过 100 MB）")
                if total_bytes + size > MAX_DROPPED_TOTAL_BYTES:
                    raise ValueError("拖入文件总大小不能超过 500 MB")
                total_bytes += size
                dest = self._staged_drop_path(name)
                out.append(str(dest))
                shutil.copyfile(source, dest)
        except BaseException:
            self._discard_staged_drop(out)
            raise
        return {"paths": out}

    @_guard
    def save_dropped_files(self, files):
        """保存前端拖入但拿不到本机路径的文件，返回临时路径列表。"""
        self.data_root.dropped_dir.mkdir(parents=True, exist_ok=True)
        out = []
        total_bytes = 0
        try:
            for item in (files or []):
                name = _safe_filename(item.get("name") or "dropped-file")
                data_url = item.get("data_url") or ""
                if "," in data_url:
                    data_url = data_url.split(",", 1)[1]
                if not data_url:
                    raise ValueError(f"文件内容为空：{name}")
                estimated_bytes = len(data_url.rstrip("=")) * 3 // 4
                if estimated_bytes > MAX_DROPPED_FILE_BYTES:
                    raise ValueError(f"文件过大：{name}（单个文件不能超过 100 MB）")
                if total_bytes + estimated_bytes > MAX_DROPPED_TOTAL_BYTES:
                    raise ValueError("拖入文件总大小不能超过 500 MB")
                try:
                    raw = base64.b64decode(data_url, validate=True)
                except (binascii.Error, ValueError) as exc:
                    raise ValueError(f"文件内容无效：{name}") from exc
                total_bytes += len(raw)
                dest = self._staged_drop_path(name)
                out.append(str(dest))
                dest.write_bytes(raw)
        except BaseException:
            self._discard_staged_drop(out)
            raise
        return {"paths": out}

    @_guard
    def cleanup_dropped_files(self, paths):
        """删除拖拽中转区里的临时文件。只允许删除 dropped/ 内的文件。"""
        deleted = 0
        for path in (paths or []):
            p = Path(path)
            if _is_inside(self.data_root.dropped_dir, p) and p.is_file():
                p.unlink()
                _remove_empty_dropped_parent(self.data_root.dropped_dir, p.parent)
                deleted += 1
        return {"deleted": deleted}

    @_guard
    def classify_material_files(self, paths):
        """识别拖拽/粘贴材料的类型，并尽量提取发票号用于自动绑定。"""
        from .db import TYPE_INSPECTION, TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PAYMENT
        from .engine import parse_invoice_files
        from .services.folder_import import (
            classify_pdf_attachment_type,
            extract_pdf_invoice_no,
        )

        image_ext = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"}
        out = []
        for raw in (paths or []):
            path = Path(raw)
            suffix = path.suffix.lower()
            att_type = "other"
            invoice_no = ""
            paid_amount = ""
            warning = ""
            try:
                if suffix == ".tidoc-preset":
                    att_type = "adapter_package"
                elif suffix == ".tidoc":
                    att_type = "bindle_package"
                elif suffix == ".xml":
                    att_type = TYPE_INVOICE_XML
                    invoice_no = parse_invoice_files(xml_path=path).invoice_no or ""
                elif suffix == ".pdf":
                    att_type = classify_pdf_attachment_type(path)
                    if att_type == TYPE_INSPECTION:
                        invoice_no = extract_pdf_invoice_no(path)
                        if not invoice_no:
                            warning = "未识别到发票号码"
                elif suffix in image_ext:
                    att_type = TYPE_PAYMENT
            except Exception as exc:  # noqa: BLE001 - 分类阶段只提示，后续添加时仍会校验
                warning = str(exc)
            out.append({
                "path": str(path),
                "name": path.name,
                "type": att_type,
                "type_label": {
                    TYPE_INVOICE_PDF: "发票 PDF",
                    TYPE_INVOICE_XML: "发票 XML",
                    TYPE_INSPECTION: "查验单 PDF",
                    TYPE_PAYMENT: "付款截图",
                    "bindle_package": "绑定包",
                    "physical_image": "实物图",
                    "other": "其他",
                }.get(att_type, att_type),
                "invoice_no": invoice_no,
                "paid_amount": paid_amount,
                "warning": warning,
            })
        return out

    @_guard
    def suggest_material_bindings(self, infos, candidate_entry_ids=None):
        """按发票号或付款金额给出唯一匹配；不唯一时由前端逐份手动绑定。"""
        from .services.folder_import import suggest_material_bindings

        entries = self.entries.list()
        candidate_ids = {str(value) for value in (candidate_entry_ids or []) if value}
        if candidate_ids:
            entries = [entry for entry in entries if entry.get("id") in candidate_ids]
        entries = [
            entry for entry in entries
            if not any(b.get("reimbursement_stage") == "reimbursed" for b in (entry.get("batches") or []))
        ]
        return suggest_material_bindings(
            infos or [], entries, payment_ai_enabled=self._payment_ai_enabled()
        )

    @_guard
    def batch_create_entries(self, profile_id, groups, title="",scheme_id=None,batch_id=None):
        """按前端确认后的分组批量创建条目。

        groups: [{"files": [{"path", "type"}...]}...]
        每组必须有发票 PDF，可附带 XML。付款截图 / 实物图 / 查验单在条目内添加。
        """
        from .engine import check_invoice, parse_invoice_files
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML

        created, created_entries, failed = [], [], []
        self._require_adapter_ready()
        scheme = self.adapters.get_scheme(scheme_id)
        if batch_id:
            batch = self.batches.get(batch_id)
            if batch and batch.get("reimbursement_stage") == "reimbursed":
                raise ValueError(f"批次「{batch['name']}」已报销锁定，无法调入条目；如需调整请先撤回已报销。")
            if not scheme_id and batch and batch.get("default_scheme_id"):
                scheme = self.adapters.get_scheme(batch["default_scheme_id"])
                scheme["current_revision_id"] = batch["default_revision_id"]
                scheme["definition"] = self.adapters.get_revision(batch["default_revision_id"])
        from .engine import RecognitionContext,PolicyContext
        recognition = RecognitionContext.from_definition(scheme["definition"])
        policy = PolicyContext.from_definition(scheme["definition"])
        settings=scheme["definition"].get("effective_settings",{})
        default_title_id=settings.get("entry.default_title_id")
        title = title or next((item["name"] for item in scheme["definition"]["scheme"].get("titles",[]) if item["id"]==default_title_id),"")
        for g in (groups or []):
            files = g.get("files") or []
            invoice_files = [f for f in files if f.get("type") == TYPE_INVOICE_PDF]
            xml_files = [f for f in files if f.get("type") == TYPE_INVOICE_XML]
            pdf_path = next((f["path"] for f in files if f.get("type") == TYPE_INVOICE_PDF), None)
            xml_path = next((f["path"] for f in xml_files), None)
            entry_id = None
            try:
                if not pdf_path and not xml_path:
                    raise ValueError("缺少发票 PDF 或 XML")
                parsed = parse_invoice_files(xml_path, pdf_path,context=recognition)
                self._ensure_invoice_not_duplicate(parsed, [xml_path, pdf_path])
                entry_id = self.entries.create(
                    profile_id,
                    title=title,
                    parsed=parsed,
                    status="draft",
                    default_paid_to_total=settings.get("entry.default_paid_to_invoice",True),
                    scheme_id=scheme["id"],scheme_revision_id=scheme["current_revision_id"],
                )
                check = check_invoice(parsed, expected_title=title,context=policy)
                self.entries.set_check(entry_id, check.status, check.message)
                for f in invoice_files:
                    self.attachments.add(entry_id, f["path"], TYPE_INVOICE_PDF)
                for f in xml_files:
                    self.attachments.add(entry_id, f["path"], TYPE_INVOICE_XML)
                self.entries.mark_invoice_recognized(entry_id)
                if batch_id:
                    self.batches.add_entries(batch_id,[entry_id])
                self.entries.recompute_status(entry_id)
                created.append(entry_id)
                created_entries.append({
                    "group": g.get("key") or g.get("label") or "",
                    "label": g.get("label") or "",
                    "entry_id": entry_id,
                    "invoice_no": parsed.invoice_no or "",
                })
            except DuplicateInvoiceError as exc:
                failed.append({
                    "key": g.get("key") or "",
                    "group": g.get("label") or g.get("key") or "?",
                    "code": "duplicate_invoice",
                    "error": str(exc),
                    "existing_entry_id": exc.existing.get("id") or "",
                    "existing_batch_id": exc.existing.get("batch_id"),
                    "existing_batch_name": exc.existing.get("batch_name") or "",
                    "existing_batch_archived": bool(exc.existing.get("batch_archived")),
                    "existing_batch_reimbursed": bool(exc.existing.get("batch_reimbursed")),
                    "existing_batch_reimbursement_date": exc.existing.get("batch_reimbursement_date") or "",
                    "invoice_no": exc.existing.get("invoice_no") or "",
                })
            except Exception as exc:  # noqa: BLE001 — 单组失败不阻断其余
                cleanup_error = ""
                if entry_id:
                    cleanup_error = self._discard_incomplete_entry(entry_id)
                error = str(exc) or "导入过程中发生未知错误"
                if cleanup_error:
                    error += f"；失败后的临时数据清理未完成：{cleanup_error}"
                failed.append({
                    "key": g.get("key") or "",
                    "group": g.get("label") or g.get("key") or "?",
                    "code": "import_failed",
                    "error": error,
                })
        return {"created": len(created), "entry_ids": created, "created_entries": created_entries, "failed": failed}

    # ------------------------------------------------------------ 条目管理
    def _list_entries_filtered(self, filters=None) -> list[dict]:
        filters = dict(filters or {})
        if filters.get("hub_review_state"):
            cfg = self._hub_config()
            token = self._hub_token()
            server_url = str(cfg.get("server_url") or "").strip()
            user_id = str(cfg.get("user_id") or "").strip()
            role = str(cfg.get("role") or "").strip()
            if not server_url or not token:
                return []
            filters.setdefault("hub_server_url", server_url)
            if role != "admin" and user_id:
                filters.setdefault("hub_owner_user_id", user_id)
            batch_id = str(filters.get("batch_id") or "").strip()
            if batch_id and not filters.get("hub_space_id"):
                from .services.hub_batch_sync import _read_batch_links
                links, _ = _read_batch_links(self.db.conn)
                rec = links.get(batch_id)
                if isinstance(rec, dict):
                    if (
                        str(rec.get("server_url") or "") == server_url
                        and str(rec.get("user_id") or "") == user_id
                        and rec.get("space_id")
                    ):
                        filters["hub_space_id"] = str(rec["space_id"])
                    else:
                        return []
        entries = self.entries.list(**filters)
        from .services.ocr import sync_ocr_states
        pending_ids, recognized_ids = sync_ocr_states(self.entries, self.ocr, entries)
        if filters.get("ocr_pending"):
            entries = [entry for entry in entries if entry["id"] in pending_ids]
        elif filters.get("ocr_recognized"):
            entries = [entry for entry in entries if entry["id"] in recognized_ids]
        for entry in entries:
            entry["ocr_pending"] = entry["id"] in pending_ids
            entry["ocr_recognized"] = entry["id"] in recognized_ids
        return entries

    @_guard
    def list_entries(self, filters=None):
        return self._list_entries_filtered(filters)

    @_guard
    def count_archived_matches(self, filters=None):
        archived_filters = dict(filters or {})
        for key in (
            "batch_id",
            "exclude_batch_id",
            "not_in_batch_id",
            "active_only",
            "archived_only",
            "unbatched",
            "unbatched_only",
        ):
            archived_filters.pop(key, None)
        archived_filters["archived_only"] = True
        matched_with_filters = len(self._list_entries_filtered(archived_filters))
        keyword = str(archived_filters.get("keyword") or "").strip()
        matched_keyword_only = (
            len(self._list_entries_filtered({"keyword": keyword, "archived_only": True}))
            if keyword
            else 0
        )
        return {
            "matched_with_filters": matched_with_filters,
            "matched_keyword_only": matched_keyword_only,
        }

    @_guard
    def railway_filter_options(self, filters=None):
        return self.entries.railway_filter_options(**(filters or {}))

    @_guard
    def scope_filter_options(self, filters=None):
        return self.entries.scope_filter_options(**(filters or {}))

    @_guard
    def list_titles(self):
        return self.entries.all_titles()

    @_guard
    def get_entry(self, entry_id):
        entry = self.entries.get(entry_id)
        if entry:
            from .services.ocr import sync_ocr_states
            pending_ids, recognized_ids = sync_ocr_states(self.entries, self.ocr, [entry])
            entry["ocr_pending"] = entry_id in pending_ids
            entry["ocr_recognized"] = entry_id in recognized_ids
        return entry

    @_guard
    def update_field(self, entry_id, field, value, profile_id=""):
        if field != "notes":
            self._ensure_entries_not_reimbursed([entry_id], "修改字段")
        result = self.entries.update_field(entry_id, field, value, profile_id)
        if not (field == "paid_amount" and self._refresh_paid_comparison(entry_id)):
            self.entries.recompute_status(entry_id)
        return result

    def _refresh_paid_comparison(self, entry_id) -> bool:
        """实付改了以后，付款截图识别合计要重新和它比对。"""
        has_payment = self.db.conn.execute(
            "SELECT 1 FROM attachments WHERE entry_id = ? AND type = 'payment_screenshot' LIMIT 1",
            (entry_id,),
        ).fetchone()
        if has_payment:
            self._refresh_payment_ai_check(entry_id)
            return True
        return False

    @_guard
    def set_recognized_paid_amount(self, entry_id, value):
        from .db.entries import VALUE_SOURCE_PAYMENT_AI

        self._ensure_entries_not_reimbursed([entry_id], "修改实付金额")
        result = self.entries.update_field(
            entry_id,
            "paid_amount",
            value,
            "",
            value_source=VALUE_SOURCE_PAYMENT_AI,
        )
        if not self._refresh_paid_comparison(entry_id):
            self.entries.recompute_status(entry_id)
        return result

    @_guard
    def correct_locked_field(self, entry_id, field, value, profile_id=""):
        from .services.ocr import refresh_entry_check

        self._ensure_entries_not_reimbursed([entry_id], "修正关键信息")
        self.entries.correct_locked_field(entry_id, field, value, profile_id)
        refresh_entry_check(self.entries, entry_id)
        return self.entries.get(entry_id)

    @_guard
    def review_check_lines(self, entry_id, texts, reviewed=True, operator_profile_id=""):
        """把条目的识别提醒标为已核对或撤销，返回刷新后的条目。"""
        self._ensure_entries_not_reimbursed([entry_id], "核对识别提醒")
        self.entries.review_check_lines(entry_id, texts or [], bool(reviewed), operator_profile_id)
        return self.get_entry(entry_id)

    @_guard
    def review_all_check_lines(self, entry_ids, operator_profile_id=""):
        """批量把所选条目的识别提醒全部标为已核对，返回涉及的条目数和提醒条数。"""
        self._ensure_entries_not_reimbursed(entry_ids, "核对识别提醒")
        return self.entries.review_all_check_lines(entry_ids or [], operator_profile_id)

    @_guard
    def update_entry_profile(self, entry_id, profile_id, operator_profile_id=""):
        self._ensure_entries_not_reimbursed([entry_id], "更换报账人")
        return self.entries.set_profile(entry_id, profile_id, operator_profile_id)

    @_guard
    def update_entry_profiles(self, entry_ids, profile_id, operator_profile_id=""):
        self._ensure_entries_not_reimbursed(entry_ids, "更换报账人")
        return {
            "changed": self.entries.set_profiles(
                entry_ids or [], profile_id, operator_profile_id
            )
        }

    @_guard
    def set_meta(self, entry_id, category=None, tags=None):
        if isinstance(category, dict):
            tags = category.get("tags")
            category = category.get("category")
        self.entries.set_meta(entry_id, category=category, tags=tags)
        return self.entries.get(entry_id)

    @_guard
    def delete_entry(self, entry_id):
        self._ensure_entries_not_reimbursed([entry_id], "删除条目")
        deleted, cleanup_warning = self._delete_entries_with_files([entry_id])
        return {
            "deleted": entry_id if deleted else "",
            "cleanup_warning": cleanup_warning,
        }

    @_guard
    def delete_entries(self, entry_ids):
        self._ensure_entries_not_reimbursed(entry_ids, "删除条目")
        deleted, cleanup_warning = self._delete_entries_with_files(entry_ids or [])
        return {"deleted": deleted, "cleanup_warning": cleanup_warning}

    # ------------------------------------------------------------ 标签（批量）
    @_guard
    def add_tag(self, entry_ids, tag):
        return {"changed": self.entries.add_tag(entry_ids or [], tag)}

    @_guard
    def remove_tag(self, entry_ids, tag):
        return {"changed": self.entries.remove_tag(entry_ids or [], tag)}

    @_guard
    def list_tags(self):
        return self.entries.all_tags()

    @_guard
    def rename_tag(self, old_tag, new_tag):
        return {"changed": self.entries.rename_tag(old_tag, new_tag)}

    @_guard
    def delete_tag(self, tag):
        return {"changed": self.entries.delete_tag(tag)}

    # ------------------------------------------------------------ 批次（运营组工作单元）
    @_guard
    def list_batches(self, include_archived=False):
        batches = self._attach_shared_batches(self.batches.list(include_archived=include_archived))
        return {
            "batches": batches,
            "unbatched_count": self.batches.unbatched_count(),
        }

    @_guard
    def reorder_batches(self, batch_ids=None):
        self.batches.set_order(batch_ids or [])
        batches = self._attach_shared_batches(self.batches.list(include_archived=True))
        return {
            "batches": batches,
            "unbatched_count": self.batches.unbatched_count(),
        }

    @_guard
    def get_batch(self, batch_id):
        batch = self.batches.get(batch_id)
        if batch is not None:
            self._attach_shared_batches([batch])
        return batch

    @_guard
    def create_batch(self, name, note="", entry_ids=None):
        return self.batches.create(name, note or "", entry_ids or [])

    @_guard
    def update_batch(self, batch_id, fields=None):
        return self.batches.update(batch_id, **(fields or {}))

    @_guard
    def archive_batch(self, batch_id, archived=True):
        return self.batches.set_archived(batch_id, archived)

    @_guard
    def update_batch_reimbursement(
        self,
        batch_id,
        stage,
        stage_date="",
        note="",
        also_archive=False,
        unarchive_if_needed=False,
    ):
        active = self._hub_active_batch_link(batch_id)
        if active is not None:
            _rec, _url, _uid, role = active
            if role != "admin":
                raise ValueError("共享批次的报销进度由管理员统一更新，队员只读。")
            raise ValueError("该批次已关联共享区，请通过共享报销进度接口更新。")
        default_profile = self.profiles.get_default() or {}
        actor_name = str(default_profile.get("name") or "").strip() or "本机"
        actor_id = str(default_profile.get("id") or "")
        return self.batches.update_reimbursement(
            batch_id,
            stage,
            stage_date,
            note,
            actor_name=actor_name,
            actor_id=actor_id,
            source="local",
            also_archive=bool(also_archive),
            unarchive_if_needed=bool(unarchive_if_needed),
        )

    @_guard
    def batch_reimbursement_history(self, batch_id):
        if not self.batches.get(batch_id):
            raise ValueError("批次不存在。")
        return {"history": self.batches.reimbursement_history(batch_id), "source": "local", "needs_upgrade": False}

    @_guard
    def delete_batch(self, batch_id, delete_entries=False):
        batch = self.batches.get(batch_id)
        if not batch:
            raise ValueError("批次不存在。")
        if batch.get("reimbursement_stage") == "reimbursed":
            raise ValueError(f"批次「{batch['name']}」已报销锁定，无法删除；如需删除请先撤回已报销。")
        self._hub_sync_manager().unlink_batch(self.db.conn, batch_id)
        if not delete_entries:
            self.batches.delete(batch_id)
            return {"deleted": batch_id, "deleted_entries": 0, "cleanup_warning": ""}
        deleted, cleanup_warning = self._delete_entries_with_files(
            batch.get("entry_ids") or [], delete_batch_id=batch_id
        )
        return {
            "deleted": batch_id,
            "deleted_entries": deleted,
            "cleanup_warning": cleanup_warning,
        }

    @_guard
    def add_entries_to_batch(self, batch_id, entry_ids):
        return {"added": self.batches.add_entries(batch_id, entry_ids or [])}

    @_guard
    def remove_entries_from_batch(self, batch_id, entry_ids):
        return {"removed": self.batches.remove_entries(batch_id, entry_ids or [])}

    @_guard
    def move_entries_between_batches(self, source_batch_id, target_batch_id, entry_ids):
        return self.batches.move_entries(source_batch_id, target_batch_id, entry_ids or [])

    @_guard
    def set_entry_batch(self, entry_id, batch_id=""):
        return self.batches.set_entry_batch(entry_id, batch_id or None)

    @_guard
    def set_entries_batch(self, entry_ids, batch_id=""):
        return self.batches.set_entries_batch(entry_ids or [], batch_id or None)

    @_guard
    def set_batch_entry_note(self, batch_id, entry_id, note):
        return self.batches.set_entry_note(batch_id, entry_id, note or "")

    @_guard
    def batches_of_entry(self, entry_id):
        return self.batches.batches_of_entry(entry_id)

    # ------------------------------------------------------------ 明细行
    @_guard
    def add_item(self, entry_id, fields=None):
        self._ensure_entries_not_reimbursed([entry_id], "修改明细")
        return self.entries.add_item(entry_id, **(fields or {}))

    @_guard
    def update_item(self, item_id, fields=None):
        row = self.db.conn.execute("SELECT entry_id FROM items WHERE id = ?", (item_id,)).fetchone()
        if row:
            self._ensure_entries_not_reimbursed([row["entry_id"]], "修改明细")
        return self.entries.update_item(item_id, fields or {})

    @_guard
    def delete_item(self, item_id):
        row = self.db.conn.execute("SELECT entry_id FROM items WHERE id = ?", (item_id,)).fetchone()
        if row:
            self._ensure_entries_not_reimbursed([row["entry_id"]], "删除明细")
        entry_id = self.entries.delete_item(item_id)
        return {"deleted": item_id, "entry_id": entry_id}

    # ------------------------------------------------------------ 附件
    @_guard
    def add_attachment(self, entry_id, src_path, att_type, note="", options=None,role_id=None):
        from .db import TYPE_INSPECTION, TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PAYMENT

        self._ensure_entries_not_reimbursed([entry_id], "添加材料")
        options = options or {}
        self._validate_attachment_for_entry(entry_id, src_path, att_type)
        if att_type == TYPE_INSPECTION:
            att = self._add_inspection_attachment(
                entry_id, src_path, note, options, role_id=role_id or options.get("role_id")
            )
        else:
            att = self.attachments.add(entry_id, src_path, att_type, note,role_id=role_id or options.get("role_id"))
        if att_type in {TYPE_INVOICE_PDF, TYPE_INVOICE_XML}:
            self.entries.clear_invoice_recognition(entry_id)
        if att_type == TYPE_PAYMENT and not options.get("skip_payment_ai", False):
            amount, applied = self._maybe_apply_payment_ai_amount(
                entry_id, att, apply=options.get("apply_payment_ai", True),
                job_id=options.get("payment_ai_job_id"))
            att = self.attachments.get(att["id"])
            if amount:
                att["payment_ai"] = {"paid_amount": amount, "applied": applied,
                                     "needs_review": att.get("recognition_status") == "review"}
        elif att_type == TYPE_PAYMENT:
            self.entries.clear_payment_check(entry_id)
        else:
            self.entries.recompute_status(entry_id)
        return att

    @_guard
    def reclassify_attachment(self,attachment_id,role_id,actor_id="",payment_ai_job_id=None):
        previous = self.attachments.get(attachment_id)
        if previous and previous.get("entry_id"):
            self._ensure_entries_not_reimbursed([previous["entry_id"]], "调整材料类型")
        result = self.attachments.reclassify(attachment_id,role_id,actor_id)
        if previous.get("type") == "payment_screenshot" and result.get("type") != "payment_screenshot":
            self.entries.restore_paid_amount_after_last_payment(result["entry_id"],previous.get("added_at") or "")
            self._refresh_payment_ai_check(result["entry_id"])
        elif previous.get("type") != "payment_screenshot" and result.get("type") == "payment_screenshot":
            self._maybe_apply_payment_ai_amount(result["entry_id"], result, apply=False, job_id=payment_ai_job_id)
        return result

    @_guard
    def delete_attachment(self, att_id):
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PAYMENT

        att = self.attachments.get(att_id)
        if att and att.get("entry_id"):
            self._ensure_entries_not_reimbursed([att["entry_id"]], "删除材料")
        result = self.attachments.delete(att_id)
        paid_reset = {"reset": False, "value": ""}
        if att and att.get("entry_id"):
            if att.get("type") == TYPE_PAYMENT:
                paid_reset = self.entries.restore_paid_amount_after_last_payment(
                    att["entry_id"], att.get("added_at") or ""
                )
                self._refresh_payment_ai_check(att["entry_id"])
            else:
                if att.get("type") in {TYPE_INVOICE_PDF, TYPE_INVOICE_XML}:
                    self.entries.clear_invoice_recognition(att["entry_id"])
                self.entries.recompute_status(att["entry_id"])
        return {"deleted": att_id, "paid_amount_reset": paid_reset, **result}

    @_guard
    def set_attachment_note(self, att_id, note):
        return self.attachments.set_note(att_id, note)

    @_guard
    def update_attachment(self, att_id, fields=None):
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PAYMENT

        fields = fields or {}
        current = self.attachments.get(att_id)
        if not current:
            raise FileNotFoundError(f"附件不存在：{att_id}")
        new_type = fields.get("type") or current["type"]
        new_path = fields.get("src_path") or current["abs_path"]
        if fields.get("type") or fields.get("src_path"):
            self._ensure_entries_not_reimbursed([current["entry_id"]], "修改材料")
            self._validate_attachment_for_entry(current["entry_id"], new_path, new_type)
        att = self.attachments.update(
            att_id,
            att_type=fields.get("type"),
            src_path=fields.get("src_path"),
            note=fields.get("note"),
        )
        paid_reset = {"reset": False, "value": ""}
        if att and att.get("entry_id"):
            payment_touched = (
                current.get("type") == TYPE_PAYMENT or att.get("type") == TYPE_PAYMENT
            )
            invoice_touched = (
                current.get("type") in {TYPE_INVOICE_PDF, TYPE_INVOICE_XML}
                or att.get("type") in {TYPE_INVOICE_PDF, TYPE_INVOICE_XML}
            )
            if current.get("type") == TYPE_PAYMENT and att.get("type") != TYPE_PAYMENT:
                paid_reset = self.entries.restore_paid_amount_after_last_payment(
                    att["entry_id"], current.get("added_at") or ""
                )
            if payment_touched:
                if att.get("type") == TYPE_PAYMENT and (
                    fields.get("src_path") or current.get("type") != TYPE_PAYMENT
                ):
                    self._maybe_apply_payment_ai_amount(
                        att["entry_id"], att, apply=False, job_id=fields.get("payment_ai_job_id"))
                else:
                    self._refresh_payment_ai_check(att["entry_id"])
            if invoice_touched:
                self.entries.clear_invoice_recognition(att["entry_id"])
            if not payment_touched or invoice_touched:
                self.entries.recompute_status(att["entry_id"])
            att["paid_amount_reset"] = paid_reset
        return att

    def _validate_attachment_for_entry(self, entry_id, src_path, att_type) -> None:
        from .db import TYPE_INSPECTION, TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PHYSICAL_IMAGE
        from .engine import parse_invoice_files
        from .services.folder_import import classify_pdf_attachment_type, extract_pdf_invoice_no

        path = Path(src_path)
        suffix = path.suffix.lower()
        entry = self.entries.get(entry_id)
        if not entry:
            raise FileNotFoundError(f"条目不存在：{entry_id}")

        if att_type == TYPE_PHYSICAL_IMAGE:
            if suffix not in {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}:
                raise ValueError("实物图只能添加图片文件。")
            return

        if att_type == TYPE_INVOICE_XML:
            if suffix != ".xml":
                raise ValueError("发票 XML 只能添加 .xml 文件。")
            parsed = parse_invoice_files(xml_path=path,context=self._recognition_context(entry_id=entry_id))
            is_railway = (
                getattr(parsed, "invoice_type", "general") == "railway"
                and bool(getattr(parsed, "railway", None))
            )
            if not parsed.invoice_no or not (parsed.seller or parsed.buyer_name or is_railway):
                raise ValueError("这个 XML 不是可识别的官方电子发票 XML。")
            _validate_same_invoice(entry, parsed.invoice_no, path.name)
            return

        if att_type == TYPE_INVOICE_PDF:
            if suffix != ".pdf":
                raise ValueError("发票 PDF 只能添加 .pdf 文件。")
            detected = classify_pdf_attachment_type(path)
            if detected == TYPE_INSPECTION:
                raise ValueError("这个 PDF 像是发票查验单，请作为“查验单 PDF”添加。")
            parsed = parse_invoice_files(pdf_path=path,context=self._recognition_context(entry_id=entry_id))
            if not parsed.invoice_no:
                raise ValueError("无法从这个 PDF 识别发票号，请确认它是原始发票 PDF。")
            _validate_same_invoice(entry, parsed.invoice_no, path.name)
            return

        if att_type == TYPE_INSPECTION:
            if suffix != ".pdf":
                raise ValueError("查验单只能添加 PDF 文件。")
            detected = classify_pdf_attachment_type(path)
            if detected != TYPE_INSPECTION:
                try:
                    parsed = parse_invoice_files(pdf_path=path,context=self._recognition_context(entry_id=entry_id))
                except Exception:
                    parsed = None
                if parsed and parsed.invoice_no:
                    raise ValueError("这个 PDF 像是发票 PDF，请作为“发票 PDF”添加。")
                raise ValueError("无法确认这个 PDF 是发票查验单。")
            invoice_no = extract_pdf_invoice_no(path)
            if invoice_no:
                _validate_same_invoice(entry, invoice_no, path.name)

    def _maybe_apply_payment_ai_amount(self, entry_id, attachment, apply: bool = True, job_id=None) -> tuple[str, bool]:
        """采用后台任务或本机缓存里的结果；这里不联网，没有结果时留待「云识别」处理。"""
        from .db.entries import VALUE_SOURCE_PAYMENT_AI
        if not self._payment_ai_enabled():
            self._refresh_payment_ai_check(entry_id)
            return "", False
        att = attachment if isinstance(attachment, dict) else None
        if not att:
            raise ValueError("付款截图附件不存在")
        value = self._prepared_payment_ai_value(job_id, att) or self._payment_ai_cached(att["abs_path"])
        if value is None:
            self._refresh_payment_ai_check(entry_id)
            return "", False
        amount = self._save_payment_ai_result(entry_id, att, value)
        if not amount or not apply or (value.get("result") or {}).get("needs_review"):
            return amount, False
        entry = self.entries.get(entry_id)
        current = (((entry or {}).get("fields", {}).get("paid_amount") or {}).get("current") or "").strip()
        total = str((entry or {}).get("total") or "").strip()
        paid_field = (entry or {}).get("fields", {}).get("paid_amount") or {}
        if not entry or (current and paid_field.get("value_source") == "manual") or (current and total and not _same_money(current, total)):
            return amount, False
        self.entries.update_field(entry_id, "paid_amount", amount, "", value_source=VALUE_SOURCE_PAYMENT_AI)
        self._refresh_payment_ai_check(entry_id)
        return amount, True

    @_guard
    def invoice_recognition_notice(self):
        """Return the local parser notice state without parsing or changing invoices."""
        from .db.entries import LOCAL_INVOICE_RECOGNITION_VERSION
        return {
            "version": LOCAL_INVOICE_RECOGNITION_VERSION,
            "dismissed": self._preference_value("tidoc.invoiceRecognitionNoticeDismissed")
            == LOCAL_INVOICE_RECOGNITION_VERSION,
        }

    @_guard
    def dismiss_invoice_recognition_notice(self, version):
        from .db.entries import LOCAL_INVOICE_RECOGNITION_VERSION
        if version != LOCAL_INVOICE_RECOGNITION_VERSION:
            raise ValueError("识别方法已变化，请刷新列表后再操作。")
        self._set_preference_value("tidoc.invoiceRecognitionNoticeDismissed", version)
        return {"version": version, "dismissed": True}

    @_guard
    def recognition_preview(self, entry_ids):
        """预览重新识别任务；已由当前规则处理的材料会自动跳过。"""
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML, TYPE_PAYMENT
        from .db.entries import (
            INVOICE_RECOGNITION_STATE_CHANGED,
            INVOICE_RECOGNITION_STATE_CURRENT,
            INVOICE_RECOGNITION_STATE_NEWER,
            INVOICE_RECOGNITION_STATE_OLDER,
            INVOICE_RECOGNITION_STATE_UNKNOWN,
            OUTDATED_INVOICE_RECOGNITION_STATES,
        )

        invoice_total = payment_total = payment_pending = 0
        invoice_states = {state: 0 for state in (
            INVOICE_RECOGNITION_STATE_CURRENT,
            INVOICE_RECOGNITION_STATE_OLDER,
            INVOICE_RECOGNITION_STATE_NEWER,
            INVOICE_RECOGNITION_STATE_UNKNOWN,
            INVOICE_RECOGNITION_STATE_CHANGED,
        )}
        pending_ids = []
        payment_enabled = self._payment_ai_available()
        payment_version = self._payment_ai_version()
        seen = set()
        for entry_id in entry_ids or []:
            if not entry_id or entry_id in seen:
                continue
            seen.add(entry_id)
            entry = self.entries.get(entry_id)
            if not entry:
                continue
            attachments = entry.get("attachments") or []
            if any(a["type"] in {TYPE_INVOICE_PDF, TYPE_INVOICE_XML} for a in attachments):
                invoice_total += 1
                state = self.entries.invoice_recognition_state(entry_id)
                invoice_states[state] = invoice_states.get(state, 0) + 1
                if state in OUTDATED_INVOICE_RECOGNITION_STATES:
                    pending_ids.append(entry_id)
            payments = [a for a in attachments if a["type"] == TYPE_PAYMENT]
            payment_total += len(payments)
            payment_pending += sum(not payment_result_current(a, payment_version) for a in payments)
        invoice_current = invoice_states[INVOICE_RECOGNITION_STATE_CURRENT]
        return {
            "invoice": {
                "total": invoice_total,
                "pending": len(pending_ids),
                "current": invoice_current,
                "older": invoice_states[INVOICE_RECOGNITION_STATE_OLDER],
                "newer": invoice_states[INVOICE_RECOGNITION_STATE_NEWER],
                "unknown": invoice_states[INVOICE_RECOGNITION_STATE_UNKNOWN],
                "changed": invoice_states[INVOICE_RECOGNITION_STATE_CHANGED],
                "pending_ids": pending_ids,
            },
            "payment": {
                "total": payment_total,
                "pending": payment_pending,
                "current": payment_total - payment_pending,
                "enabled": payment_enabled,
            },
        }

    @_guard
    def rerecognize_materials(self, entry_ids, kinds=None, force_newer=False):
        """按当前规则重新解析发票，同版且文件未变的条目自动跳过。

        较新的识别版本默认保留（可能来自更高版本的 Tidoc），force_newer=True 时
        才用本机规则覆盖。付款截图需要联网，走后台任务 start_payment_ai，不在这里处理。
        """
        from .db.entries import (
            INVOICE_RECOGNITION_STATE_CURRENT,
            INVOICE_RECOGNITION_STATE_NEWER,
            OUTDATED_INVOICE_RECOGNITION_STATES,
        )

        requested = set(kinds or []) & {"invoice"}
        ids = list(dict.fromkeys(entry_id for entry_id in (entry_ids or []) if entry_id))
        result = {"invoice": None, "payment": None}
        if "invoice" in requested:
            targets, skipped_current, skipped_newer = [], 0, 0
            for entry_id in ids:
                state = self.entries.invoice_recognition_state(entry_id)
                if state == INVOICE_RECOGNITION_STATE_CURRENT:
                    skipped_current += 1
                elif state == INVOICE_RECOGNITION_STATE_NEWER and not force_newer:
                    skipped_newer += 1
                elif state in OUTDATED_INVOICE_RECOGNITION_STATES or (
                        state == INVOICE_RECOGNITION_STATE_NEWER and force_newer):
                    targets.append(entry_id)
            if targets:
                self._ensure_entries_not_reimbursed(targets, "重新识别")
            invoice_result = self.reparse_entries(targets)["data"] if targets else {
                "processed": 0, "resolved": 0, "remaining": 0, "failed": [], "results": []
            }
            invoice_result["skipped_current"] = skipped_current
            invoice_result["skipped_newer"] = skipped_newer
            result["invoice"] = invoice_result
        return result

    @_guard
    def open_attachment(self, att_id):
        att = self.attachments.get(att_id)
        if not att:
            raise FileNotFoundError(f"附件不存在：{att_id}")
        _open_local_path(att["abs_path"])
        return {"opened": att["abs_path"]}

    @_guard
    def reveal_attachment(self, att_id):
        att = self.attachments.get(att_id)
        if not att:
            raise FileNotFoundError(f"附件不存在：{att_id}")
        _reveal_local_path(att["abs_path"])
        return {"revealed": att["abs_path"]}

    # ------------------------------------------------------------ 汇总 / 绑定包
    @_guard
    def build_summary(self, entry_ids):
        from .services.summary import build_summary

        return build_summary(self.entries, entry_ids)

    @_guard
    def preview_bindle_transfer(self,entry_ids):
        from .services.bindle import preview_bindle_transfer
        return preview_bindle_transfer(self.entries,entry_ids,self.adapters)

    @_guard
    def export_bindle(self, entry_ids, out_name=None,options=None):
        from .services.bindle import export_bindle

        name = out_name or "绑定包"
        from .services.export_names import export_path
        out_path = export_path(self.data_root.exports_dir, name, ".tidoc")
        lookup = {p["id"]: p for p in self.profiles.list()}
        result = export_bindle(
            self.entries,
            self.attachments,
            entry_ids,
            out_path,
            lookup,
            include_notes=(options or {}).get('include_notes'),
            include_tags=(options or {}).get('include_tags'),
            adapter_service=self.adapters,include_ask_fields=(options or {}).get("include_ask_fields",[]),
        )
        return {"path": str(result), "count": len(entry_ids)}

    @_guard
    def export_overview_excel(self, entry_ids, out_name=None):
        from .services.exports import export_overview_xlsx

        name = out_name or "报账总览"
        from .services.export_names import export_path
        out_path = export_path(self.data_root.exports_dir, name, ".xlsx")
        lookup = {p["id"]: p for p in self.profiles.list()}
        result = export_overview_xlsx(self.entries, lookup, entry_ids, out_path)
        return {"path": str(result), "count": len(entry_ids)}

    @_guard
    def export_attachment_archive(self, entry_ids, out_name=None):
        from .services.exports import export_attachment_zip

        name = out_name or "附件整理包"
        from .services.export_names import export_path
        out_path = export_path(self.data_root.exports_dir, name, ".zip")
        lookup = {p["id"]: p for p in self.profiles.list()}
        result = export_attachment_zip(
            self.entries, self.data_root.attachments_dir, lookup, entry_ids, out_path
        )
        return {"path": str(result), "count": len(entry_ids)}

    @_guard
    def inspect_bindle(self, path, scheme_id=None):
        from .services.bindle import inspect_bindle

        package = Path(path).resolve()
        before = package.stat()
        result = inspect_bindle(package, self.entries,adapter_service=self.adapters,target_scheme_id=scheme_id)
        after = package.stat()
        before_fingerprint = (before.st_size, before.st_mtime_ns)
        after_fingerprint = (after.st_size, after.st_mtime_ns)
        if before_fingerprint != after_fingerprint:
            raise ValueError("绑定包在检查期间发生了变化，请重新导入。")
        self._bindle_inspection_cache = {
            "path": str(package),
            "fingerprint": after_fingerprint,
            "result": result,
        }
        return result

    @_guard
    def import_bindle(self, path, profile_id, allow_tampered=False, options=None):
        from .services.bindle import import_bindle

        package = Path(path).resolve()
        stat = package.stat()
        fingerprint = (stat.st_size, stat.st_mtime_ns)
        cached = self._bindle_inspection_cache
        inspected = (
            cached["result"]
            if cached
            and cached["path"] == str(package)
            and cached["fingerprint"] == fingerprint
            else None
        )
        try:
            result = import_bindle(
                self.entries,
                self.attachments,
                package,
                profile_id,
                allow_tampered,
                options,
                inspected=inspected,
            )
        finally:
            self._bindle_inspection_cache = None
        if result.get("imported") or result.get("updated"):
            # 付款截图提醒按本机识别设置和导入结论重算（包括付款截图被替换或移除的情形）。
            for entry_id in [*(result.get("entry_ids") or []), *(result.get("updated_entry_ids") or [])]:
                self._refresh_payment_ai_check(entry_id)
            self._sync_entry_statuses()
        return result

    # ------------------------------------------------------------ 打印导出组件（可选）
    def print_component_status(self):
        """Probe the component without holding the API lock; the first probe can take seconds."""
        from .services.printing import component_status
        try:
            with self._api_lock:
                components_dir = self.data_root.components_dir
            return {"ok": True, "data": component_status(components_dir)}
        except Exception as exc:  # noqa: BLE001 — 桥不能抛，统一转错误
            return {"ok": False, "error": str(exc)}

    @_guard
    def delete_export_job(self,job_id,delete_files=False):
        job=self.adapters.jobs.get(job_id)
        if job["status"] in ("running","planned"):
            raise ValueError("请先取消正在执行的任务。")
        directories=[]
        if delete_files:
            from .services.exports import resource_digest
            verified=[]
            for result in job["files"]:
                if not isinstance(result,dict) or not result.get("path") or not result.get("sha256"):
                    raise ValueError("导出记录缺少文件校验信息，无法删除实际文件。")
                path=Path(result["path"]).resolve()
                if path.parent.name!=job_id or path.name!=result.get("filename"):
                    raise ValueError("导出记录的文件位置无效。")
                if path.is_file():
                    if resource_digest(path)!=result["sha256"]:
                        raise ValueError("导出文件已被修改，请手动处理后再删除记录。")
                    verified.append(path)
            for path in verified:
                path.unlink()
                directories.append(path.parent)
        self.adapters.jobs.delete(job_id)
        if delete_files:
            shutil.rmtree(self.data_root.job_dir(job_id),ignore_errors=True)
        for directory in set(directories):
            try: directory.rmdir()
            except OSError: pass
        return {"deleted":job_id,"files_deleted":bool(delete_files)}

    # ------------------------------------------------------------ OCR 识别组件（可选）
    def _ocr_status_data(self) -> dict:
        """组件安装状态 + 密钥配置 + 累计调用次数（供入口置灰与设置展示）。"""
        from .services.ocr import component_status
        status = component_status(self.data_root.components_dir)
        key_id = self._preference_value(OCR_ACCESS_KEY_ID_PREF_KEY).strip()
        status.update({
            "credentials_configured": bool(key_id and self._preference_value(OCR_ACCESS_KEY_SECRET_PREF_KEY).strip()),
            "access_key_id_masked": mask_secret(key_id),
            "total_calls": self.ocr.count_calls(),
        })
        return status

    @_guard
    def ocr_component_status(self):
        return self._ocr_status_data()

    @_guard
    def save_ocr_credentials(self, access_key_id, access_key_secret):
        """保存阿里云 AccessKey。仅存本机设置，不导出、不进绑定包。"""
        key_id = str(access_key_id or "").strip()
        secret = str(access_key_secret or "").strip()
        if not key_id or not secret:
            raise ValueError("AccessKey ID 和 AccessKey Secret 都需要填写。")
        self._set_preference_value(OCR_ACCESS_KEY_ID_PREF_KEY, key_id)
        self._set_preference_value(OCR_ACCESS_KEY_SECRET_PREF_KEY, secret)
        return {
            "configured": True,
            "access_key_id_masked": mask_secret(key_id),
        }

    @_guard
    def clear_ocr_credentials(self):
        self._set_preference_value(OCR_ACCESS_KEY_ID_PREF_KEY, "")
        self._set_preference_value(OCR_ACCESS_KEY_SECRET_PREF_KEY, "")
        return {"configured": False}

    @_guard
    def ocr_preview(self, entry_ids):
        """批量识别前的预检：哪些会调用、哪些跳过及原因（不联网、不计费）。"""
        from .db import TYPE_INVOICE_PDF, TYPE_INVOICE_XML
        from .services.ocr import pdf_page_count
        preview = []
        seen = set()
        for entry_id in entry_ids or []:
            if not entry_id or entry_id in seen:
                continue
            seen.add(entry_id)
            entry = self.entries.get(entry_id)
            if not entry:
                preview.append({"entry_id": entry_id, "has_invoice_pdf": False, "has_invoice_xml": False,
                                "is_railway": False, "existing_result": False, "pending_count": 0})
                continue
            attachments = entry.get("attachments") or []
            pdf = next((a for a in attachments if a["type"] == TYPE_INVOICE_PDF), None)
            has_pdf = pdf is not None
            page_count = (
                pdf_page_count(self.data_root.attachments_dir / pdf["stored_path"])
                if pdf else 0
            )
            has_xml = any(a["type"] == TYPE_INVOICE_XML for a in attachments)
            pending = self.ocr.pending_fields(entry_id)
            existing = self.ocr.latest(entry_id)
            existing_current = bool(
                existing
                and pdf
                and pdf.get("sha256")
                and existing.get("file_sha256") == pdf.get("sha256")
                and int(existing.get("api_calls") or 1) >= page_count
            )
            preview.append({
                "entry_id": entry_id,
                "invoice_no": entry.get("invoice_no") or "",
                "seller": entry.get("seller") or "",
                "is_railway": entry.get("invoice_type") == "railway",
                "has_invoice_pdf": has_pdf,
                "page_count": page_count,
                "has_invoice_xml": has_xml,
                "existing_result": existing is not None,
                "existing_current_result": existing_current,
                "pending_count": len(pending),
            })
        return {"entries": preview}

    @_guard
    def run_ocr_recognition(self, entry_ids, options=None):
        """对条目调用阿里云 OCR（用户明确触发才调用，按量计费）。"""
        from .services.ocr import run_ocr_for_entries

        self._ensure_entries_not_reimbursed(entry_ids, "OCR 识别")
        options = options or {}
        include_xml = bool(options.get("include_xml"))
        skip_existing = bool(options.get("skip_existing"))
        status = self._ocr_status_data()
        if not status.get("available"):
            missing = ", ".join(status.get("missing") or ["OCR 识别组件"])
            raise RuntimeError(f"OCR 识别组件未安装或缺少依赖：{missing}。")
        if not status.get("credentials_configured"):
            raise RuntimeError("尚未配置阿里云 AccessKey，请先在「设置 › 开发者选项」中填写。")

        credentials = {
            "access_key_id": self._preference_value(OCR_ACCESS_KEY_ID_PREF_KEY).strip(),
            "access_key_secret": self._preference_value(OCR_ACCESS_KEY_SECRET_PREF_KEY).strip(),
        }
        result = run_ocr_for_entries(
            self.entries,
            self.ocr,
            self.data_root.attachments_dir,
            entry_ids or [],
            credentials,
            self.data_root.components_dir,
            include_xml=include_xml,
            skip_existing=skip_existing,
        )
        result["total_calls"] = self.ocr.count_calls()
        return result

    @_guard
    def get_ocr_result(self, entry_id):
        """详情页 OCR 区块：最新结果 + 基于当前值的实时差异与决策。"""
        from .services.ocr import result_view
        return result_view(
            self.entries, self.ocr, entry_id, self.data_root.attachments_dir
        )

    @_guard
    def apply_ocr_field(self, entry_id, field):
        from .services.ocr import apply_ocr_field as _apply

        self._ensure_entries_not_reimbursed([entry_id], "采用 OCR 识别结果")
        return _apply(self.entries, self.ocr, entry_id, str(field))

    @_guard
    def apply_ocr_items(self, entry_id):
        from .services.ocr import apply_ocr_items as _apply

        self._ensure_entries_not_reimbursed([entry_id], "采用 OCR 明细")
        return _apply(self.entries, self.ocr, entry_id)

    @_guard
    def apply_rebind(self, preview_id, operation_id=None):
        preview = self.adapters._rebind_previews.get(preview_id)
        if preview and getattr(preview, "snapshots", None):
            self._ensure_entries_not_reimbursed(list(preview.snapshots.keys()), "更改报账方案")
        return super().apply_rebind(preview_id, operation_id=operation_id)

    @_guard
    def save_extension_values(self, scope, owner_id, values, scheme_id=None, expected_version=None, revision_id=None):
        if scope == "entry":
            self._ensure_entries_not_reimbursed([owner_id], "修改附加信息")
        return super().save_extension_values(
            scope,
            owner_id,
            values,
            scheme_id=scheme_id,
            expected_version=expected_version,
            revision_id=revision_id,
        )

    @_guard
    def batch_save_extension_values(self, entry_ids, field_id, value):
        self._ensure_entries_not_reimbursed(entry_ids, "修改附加信息")
        return super().batch_save_extension_values(entry_ids, field_id, value)

    @_guard
    def apply_payment_ai_total(self, entry_id):
        self._ensure_entries_not_reimbursed([entry_id], "采用付款截图金额")
        return super().apply_payment_ai_total(entry_id)

    @_guard
    def start_payment_ai(self, paths=None, entry_ids=None):
        if entry_ids is not None:
            self._ensure_entries_not_reimbursed(entry_ids, "识别付款截图")
        return super().start_payment_ai(paths=paths, entry_ids=entry_ids)

    @_guard
    def start_invoice_verification(self, entry_id, fields=None, auto=False, save=None):
        self._ensure_entries_not_reimbursed([entry_id], "查验发票")
        return super().start_invoice_verification(entry_id, fields=fields, auto=auto, save=save)

    @_guard
    def start_invoice_verification_batch(self, entry_ids=None, concurrency=None, replace_existing=False):
        if entry_ids:
            self._ensure_entries_not_reimbursed(entry_ids, "批量查验发票")
        return super().start_invoice_verification_batch(
            entry_ids=entry_ids,
            concurrency=concurrency,
            replace_existing=replace_existing,
        )

    # ------------------------------------------------------------ 临时文件维护
    def storage_maintenance_status(self):
        """Scan a captured data root without holding the database/API lock."""
        from .db.backups import BACKUP_KEEP, list_backups
        try:
            with self._api_lock:
                root = self.data_root
            files = self._cache_cleanup_candidates(root)
            backups = list_backups(root.backups_dir)
            older = backups[BACKUP_KEEP:]
            return {"ok": True, "data": {
                "files": len(files),
                "size": sum(_file_size(path) for path in files),
                "exports_size": _directory_size(root.exports_dir),
                "backups": len(backups),
                "old_backups": len(older),
                "old_backups_size": sum(item["size"] for item in older),
            }}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    @_guard
    def cleanup_old_backups(self):
        """删除较早的升级前数据库备份，保留最近几份（用户在设置里确认后才调用）。"""
        from .db.backups import prune_backups
        return prune_backups(self.data_root.backups_dir)

    @_guard
    def cleanup_app_cache(self):
        files = self._cache_cleanup_candidates()
        removed = 0
        released = 0
        for path in files:
            try:
                size = path.stat().st_size
                path.unlink()
                removed += 1
                released += size
            except FileNotFoundError:
                continue
        for root in (self.data_root.dropped_dir, self.data_root.updates_dir):
            for folder in sorted((p for p in root.rglob("*") if p.is_dir()), reverse=True):
                try:
                    folder.rmdir()
                except OSError:
                    pass
        return {"files": removed, "size": released}

    # ------------------------------------------------------------ 文件对话框
    @_guard
    def pick_files(self, multiple=True, file_types=None):
        """调系统文件选择框，返回路径列表。前端拿不到本地路径，必须走这里。"""
        import webview
        dialog_type = _file_dialog_kind(webview, "OPEN", "OPEN_DIALOG")
        types = tuple(file_types) if file_types else ()
        result = self._window.create_file_dialog(
            dialog_type, allow_multiple=multiple, file_types=types
        )
        return {"paths": list(result) if result else []}

    @_guard
    def pick_folder(self):
        """调系统文件夹选择框，返回目录路径。"""
        import webview
        result = self._window.create_file_dialog(_file_dialog_kind(webview, "FOLDER", "FOLDER_DIALOG"))
        path = (list(result)[0] if result else "") if result else ""
        return {"path": path}

    @_guard
    def data_root_path(self):
        return self._data_root_info()

    def _data_root_info(self) -> dict:
        from .db.paths import default_data_root
        info = self._paths_dict()
        info["is_default"] = self.data_root.root == Path(default_data_root())
        return info

    @_guard
    def choose_and_migrate_data_root(self):
        """弹出文件夹选择框，把数据迁到用户选的空目录，并热重建各仓库。

        选中目录后：关闭当前 DB 连接 → 移动全部数据 → 用新根重开连接与仓库。
        返回新的路径清单，供前端刷新设置页显示。
        """
        self._ensure_payment_ai_idle()
        import webview
        result = self._window.create_file_dialog(
            _file_dialog_kind(webview, "FOLDER", "FOLDER_DIALOG")
        )
        target = (list(result)[0] if result else "") if result else ""
        if not target:
            return {"ok": True, "data": {"changed": False}}
        old_root = self.data_root
        # 先断开 DB（释放 sqlite 文件句柄），再搬运，避免 Windows 下占用无法移动。
        self.db.close()
        try:
            new_root_path = old_root.migrate_to(target)
        except Exception:
            # 迁移失败：用原根恢复连接，保证应用可继续用。
            self._rebuild_repos(old_root.root)
            raise
        self._rebuild_repos(new_root_path)
        return {"ok": True, "data": {"changed": True, **self._paths_dict()}}

    @_guard
    def reset_data_root_to_default(self):
        """把数据迁回系统默认目录（清除迁移指针）。"""
        self._ensure_payment_ai_idle()
        from .db.paths import default_data_root
        default = default_data_root()
        if str(self.data_root.root) == str(default):
            return {"changed": False}
        old_root = self.data_root
        self.db.close()
        try:
            new_root_path = old_root.migrate_to(default)
        except Exception:
            self._rebuild_repos(old_root.root)
            raise
        self._rebuild_repos(new_root_path)
        return {"changed": True, **self._paths_dict()}

    def _rebuild_repos(self, root) -> None:
        """用给定数据根重建 DataRoot / Database 及各仓库（迁移后热切换）。"""
        self.data_root = DataRoot(root, manage_pointer=True)
        self._payment_ai_client.cache_dir = self.data_root.root / "payment-ai-cache"
        self.db = Database(self.data_root.db_path)
        self.profiles = ProfileRepo(self.db)
        self.entries = EntryRepo(self.db)
        self.attachments = AttachmentRepo(self.db, self.data_root)
        self.batches = BatchRepo(self.db)
        self.ocr = OcrRepo(self.db)
        from .adapters.service import AdapterService
        self.adapters = AdapterService(self.db,self.data_root)
        self.adapters.bootstrap()
        self.db.adapter_service = self.adapters
        self._export_planner_instance = None
        from .services.updater import CoreUpdateManager
        self._core_updater = CoreUpdateManager(self.data_root.updates_dir)
        self._sync_entry_statuses()
        self._sync_payment_checks()

    def _sync_entry_statuses(self) -> None:
        """Recompute only outdated engine caches, always using the bound revision."""
        from .services.inspection_pdf import INSPECTION_RECOGNITION_VERSION

        rows = self.db.conn.execute(
            "SELECT id FROM entries WHERE status_engine_version<>? OR id IN "
            "(SELECT entry_id FROM attachments WHERE type='inspection_pdf' AND recognition_version<>?) OR id IN "
            "(SELECT entry_id FROM attachments WHERE type='inspection_pdf' GROUP BY entry_id HAVING COUNT(*)>1)",
            ("adapter-policy-1", INSPECTION_RECOGNITION_VERSION),
        ).fetchall()
        for row in rows:
            self.entries.recompute_status(row["id"])

    def _paths_dict(self) -> dict:
        return {
            "root": str(self.data_root.root),
            "attachments": str(self.data_root.attachments_dir),
            "exports": str(self.data_root.exports_dir),
            "db": str(self.data_root.db_path),
            "components": str(self.data_root.components_dir),
            "updates": str(self.data_root.updates_dir),
        }

    def _preference_value(self, key: str, default: str = "") -> str:
        row = self.db.conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default

    def _default_paid_to_invoice(self,scheme_id=None) -> bool:
        return self.adapters.get_scheme(scheme_id)["definition"].get("effective_settings",{}).get("entry.default_paid_to_invoice",True)

    def _default_entry_title(self,scheme_id=None) -> str:
        definition = self.adapters.get_scheme(scheme_id)["definition"]
        title_id = definition.get("effective_settings",{}).get("entry.default_title_id")
        return next((t["name"] for t in definition.get("scheme",{}).get("titles",[]) if t["id"]==title_id),"")

    def _ensure_invoice_not_duplicate(self, parsed, source_paths) -> None:
        """按发票号优先、文件摘要兜底，在全库阻止同一发票重复建条目。"""
        invoice_no = str(getattr(parsed, "invoice_no", "") or "").strip()
        row = None
        if invoice_no:
            row = self.db.conn.execute(
                """SELECT e.id, e.invoice_no, e.seller, p.name AS profile_name
                     FROM entries e
                     LEFT JOIN profiles p ON p.id = e.profile_id
                    WHERE e.invoice_no = ?
                    ORDER BY e.created_at
                    LIMIT 1""",
                (invoice_no,),
            ).fetchone()

        if row is None:
            for raw_path in source_paths or []:
                if not raw_path:
                    continue
                path = Path(raw_path)
                if not path.is_file():
                    continue
                sha256 = _file_sha256(path)
                row = self.db.conn.execute(
                    """SELECT e.id, e.invoice_no, e.seller, p.name AS profile_name
                         FROM attachments a
                         JOIN entries e ON e.id = a.entry_id
                         LEFT JOIN profiles p ON p.id = e.profile_id
                        WHERE a.sha256 = ?
                          AND a.type IN ('invoice_pdf', 'invoice_xml')
                        ORDER BY e.created_at
                        LIMIT 1""",
                    (sha256,),
                ).fetchone()
                if row is not None:
                    break

        if row is not None:
            from .db.batches import VALID_REIMBURSEMENT_STAGES

            existing = dict(row)
            batch = self.db.conn.execute(
                """SELECT b.id, b.name, b.archived, b.reimbursement_stage, b.reimbursement_date
                   FROM batches b
                   JOIN batch_entries be ON be.batch_id = b.id
                   WHERE be.entry_id = ? LIMIT 1""", (existing["id"],)
            ).fetchone()
            raw_stage = str(batch["reimbursement_stage"] or "").strip() if batch else ""
            stage = raw_stage if raw_stage in VALID_REIMBURSEMENT_STAGES else "organizing"
            existing.update(
                batch_id=batch["id"] if batch else None,
                batch_name=batch["name"] if batch else "",
                batch_archived=bool(batch["archived"]) if batch else False,
                batch_reimbursed=bool(batch and stage == "reimbursed"),
                batch_reimbursement_date=str(batch["reimbursement_date"] or "") if batch else "",
            )
            raise DuplicateInvoiceError(existing)

    def _discard_incomplete_entry(self, entry_id: str) -> str:
        """导入失败时清掉已落库的半成品记录和已复制附件。"""
        errors = []
        try:
            self.db.conn.execute("DELETE FROM entries WHERE id = ?", (entry_id,))
            self.db.conn.commit()
        except sqlite3.Error as exc:
            errors.append(f"记录未删除：{exc}")
        entry_dir = self.data_root.attachments_dir / entry_id
        try:
            if entry_dir.is_dir():
                shutil.rmtree(entry_dir)
        except OSError as exc:
            errors.append(f"附件未删除：{exc}")
        return "；".join(errors)

    def _delete_entries_with_files(
        self, entry_ids, *, delete_batch_id: str = ""
    ) -> tuple[int, str]:
        """先暂存附件，再原子删除条目和可选批次；失败时恢复附件。"""
        ids = list(dict.fromkeys(str(value) for value in (entry_ids or []) if value))
        if not ids:
            if delete_batch_id:
                self.batches.delete(delete_batch_id)
            return 0, ""
        placeholders = ",".join("?" * len(ids))
        rows = self.db.conn.execute(
            f"SELECT id FROM entries WHERE id IN ({placeholders})", ids
        ).fetchall()
        existing_ids = [row["id"] for row in rows]
        if not existing_ids:
            if delete_batch_id:
                self.batches.delete(delete_batch_id)
            return 0, ""

        moved: list[tuple[Path, Path]] = []
        try:
            for entry_id in existing_ids:
                source = self.data_root.attachments_dir / entry_id
                if not source.is_dir():
                    continue
                quarantine = self.data_root.attachments_dir / (
                    f".deleting-{entry_id}-{uuid.uuid4().hex[:8]}"
                )
                source.rename(quarantine)
                moved.append((source, quarantine))
        except BaseException:  # Restore staged files even if the operation is interrupted.
            for source, quarantine in reversed(moved):
                if quarantine.exists() and not source.exists():
                    quarantine.rename(source)
            raise

        try:
            from .services.hub_batch_sync import linked_batches_for_entries

            affected_shared_batches = linked_batches_for_entries(self.db.conn, existing_ids)
            if affected_shared_batches:
                self._hub_sync_manager().on_entries_deleted(affected_shared_batches)
            if delete_batch_id:
                deleted = self.entries.delete_many(existing_ids, commit=False)
                self.batches.delete(delete_batch_id, commit=False)
                self.db.conn.commit()
            else:
                deleted = self.entries.delete_many(existing_ids)
        except BaseException:  # Keep database and attachment paths in sync on cancellation.
            self.db.conn.rollback()
            restore_errors = []
            for source, quarantine in reversed(moved):
                try:
                    if quarantine.exists() and not source.exists():
                        quarantine.rename(source)
                except OSError as exc:
                    restore_errors.append(str(exc))
            if restore_errors:
                raise RuntimeError(
                    "条目删除失败，且附件目录恢复未完成：" + "；".join(restore_errors)
                )
            raise

        cleanup_errors = []
        for _source, quarantine in moved:
            try:
                shutil.rmtree(quarantine)
            except OSError as exc:
                cleanup_errors.append(str(exc))
        warning = (
            f"条目已删除，但有 {len(cleanup_errors)} 个附件目录清理失败："
            + "；".join(cleanup_errors)
            if cleanup_errors else ""
        )
        return deleted, warning

    def _set_preference_value(self, key: str, value: str) -> None:
        self.db.conn.execute(
            "INSERT INTO meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        self.db.conn.commit()

    def _record_update_check(self, status: dict, checked_at: int | None = None) -> dict:
        checked_at = checked_at or int(time.time())
        result = {**status, "checked_at": checked_at}
        self._set_preference_value(UPDATE_LAST_CHECK_KEY, str(checked_at))
        self._set_preference_value(
            UPDATE_LAST_RESULT_KEY,
            json.dumps(result, ensure_ascii=False, separators=(",", ":")),
        )
        return result

    def _cached_update_result(self) -> dict:
        raw = self._preference_value(UPDATE_LAST_RESULT_KEY, "")
        if not raw:
            return {"updates": []}
        try:
            result = json.loads(raw)
        except (TypeError, json.JSONDecodeError):
            return {"updates": []}
        if not isinstance(result, dict):
            return {"updates": []}
        return self._normalize_cached_update_result(result)

    @staticmethod
    def _normalize_cached_update_result(result: dict) -> dict:
        """Re-evaluate cached core availability against the running version."""
        from .services.updater import version_gt

        normalized = dict(result)
        updates = []
        for raw_item in result.get("updates") or []:
            item = dict(raw_item)
            if item.get("component") == "core":
                latest = str(item.get("latest_version") or "")
                available = bool(latest and version_gt(latest, __version__))
                item["available"] = available
                if not available:
                    item.update({
                        "current_version": __version__, "downloaded": False,
                        "downloaded_path": "", "state": "current",
                    })
            updates.append(item)
        normalized["updates"] = updates
        normalized["current_core_version"] = __version__
        return normalized

    def _cache_cleanup_candidates(self, root=None) -> list[Path]:
        """只返回可重建的临时文件，保留待安装核心包和所有业务数据。"""
        from .services.updater import downloaded_core_update_info

        root = root or self.data_root
        pending = downloaded_core_update_info(root.updates_dir)
        pending_path = Path(pending.get("file_path") or "") if pending else None
        pending_resolved = pending_path.resolve() if pending_path and pending_path.exists() else None
        stage_value = str(pending.get("stage_dir") or "") if pending else ""
        stage_path = Path(stage_value) if stage_value else None
        stage_resolved = stage_path.resolve() if stage_path and stage_path.exists() else None
        files: list[Path] = []
        for path in root.dropped_dir.rglob("*"):
            if path.is_file():
                files.append(path)
        for path in root.updates_dir.rglob("*"):
            if not path.is_file() or path.name == "current.json":
                continue
            if pending_resolved and path.resolve() == pending_resolved:
                continue
            if stage_resolved and _is_inside(stage_resolved, path):
                continue
            files.append(path)
        return files

    @_guard
    def open_path(self, path):
        _open_local_path(path)
        return {"opened": str(path)}

    @_guard
    def open_external_url(self, url):
        text = str(url)
        if not (text.startswith("https://") or text.startswith("http://")):
            raise ValueError("只能打开网页链接。")
        webbrowser.open(text)
        return {"opened": text}


def _file_dialog_kind(webview_module, modern_name: str, legacy_name: str):
    file_dialog = getattr(webview_module, "FileDialog", None)
    if file_dialog is not None and hasattr(file_dialog, modern_name):
        return getattr(file_dialog, modern_name)
    return getattr(webview_module, legacy_name)


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[/\\:\0]+", "_", name).strip()
    return cleaned or "dropped-file"


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _file_size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return 0


def _directory_size(folder: Path) -> int:
    """Return the current size of regular files, tolerating concurrent changes."""
    total = 0
    for path in folder.rglob("*"):
        try:
            if path.is_file():
                total += path.stat().st_size
        except OSError:
            continue
    return total


def _cleanup_old_dropped_files(folder: Path, max_age_seconds: int = 24 * 60 * 60) -> None:
    if not folder.exists():
        return
    cutoff = time.time() - max_age_seconds
    for path in folder.rglob("*"):
        if path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink()
            _remove_empty_dropped_parent(folder, path.parent)


def _open_local_path(path: str | Path) -> None:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"文件不存在：{p}")
    if sys.platform == "darwin":
        if p.suffix.lower() in {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"}:
            # 材料文件在 macOS 上优先交给系统预览，保持原生的多页/缩放体验。
            subprocess.Popen(["open", "-a", "Preview", str(p)])
        else:
            subprocess.Popen(["open", str(p)])
    elif os.name == "nt":
        os.startfile(str(p))  # type: ignore[attr-defined]
    else:
        subprocess.Popen(["xdg-open", str(p)])


def _validate_same_invoice(entry: dict, invoice_no: str, filename: str) -> None:
    expected = entry.get("invoice_no") or ""
    if expected and invoice_no and invoice_no != expected:
        raise ValueError(f"这份材料不属于当前条目：{filename}。识别到发票号 {invoice_no}，当前条目是 {expected}。")


def _same_money(a: str, b: str) -> bool:
    try:
        return Decimal(str(a)).quantize(Decimal("0.01")) == Decimal(str(b)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        return str(a).strip() == str(b).strip()


def _reveal_local_path(path: str | Path) -> None:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"文件不存在：{p}")
    if sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(p)])
    elif os.name == "nt":
        subprocess.Popen(["explorer", "/select,", str(p)])
    else:
        _open_local_path(p.parent)
