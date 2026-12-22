"""报账条目（Entry）仓库。设计文档第 5、6、8 节。

职责：
- 从解析结果创建条目，写入识别字段（只读）、明细、可改字段的 origin 值。
- 可改字段更新走 update_field：current != origin 即永久打标记 + 写 field_history。
- 关键信息（发票号、总额、抬头、税号）默认只读；确需修正走 correct_locked_field 留痕。
- 列表 / 筛选 / 搜索、状态机、删除。
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

from ..engine.check_lines import (
    INSPECTION_CHECK_PREFIX, PAYMENT_CHECK_PREFIX, check_lines, open_categories, reviewed_texts,
)
from ..engine.models import (
    INVOICE_TYPE_GENERAL, INVOICE_TYPE_RAILWAY, RAILWAY_FIELDS,
    VALID_RAILWAY_BUSINESS_TYPES, ParsedInvoice,
)
from ..engine.money import d, money
from .batches import VALID_REIMBURSEMENT_STAGES
from .database import Database
from .manual_changes import current_manual_fields, item_snapshot

# 可自由修改的字段（设计文档 8.5）
EDITABLE_FIELDS = ("paid_amount", "actual_item_name", "notes")
VALUE_SOURCE_PAYMENT_OCR = "payment_ocr"
VALUE_SOURCE_PAYMENT_AI = "payment_ai"
VALUE_SOURCE_MANUAL = "manual"
# These versions describe recognition rules, not the Tidoc release. Keep them
# unchanged for ordinary app releases and bump only the affected value when its
# local recognition logic or result contract changes.
LOCAL_INVOICE_RECOGNITION_VERSION = "invoice-local-2026-12-22-1"
RAILWAY_FIELD_SET = frozenset(RAILWAY_FIELDS)
_JSON_OBJ_OK = "json_valid(e.recognition_data) = 1 AND json_type(e.recognition_data) = 'object'"
_SQL_INVOICE_TYPE = (
    f"(CASE WHEN {_JSON_OBJ_OK} "
    "AND json_extract(e.recognition_data, '$.invoice_type') = 'railway' "
    "THEN 'railway' ELSE 'general' END)"
)
_SQL_RAILWAY_JSON = (
    f"(CASE WHEN {_JSON_OBJ_OK} "
    "AND json_extract(e.recognition_data, '$.invoice_type') = 'railway' "
    "AND json_type(e.recognition_data, '$.railway') = 'object' "
    "THEN json_extract(e.recognition_data, '$.railway') "
    "ELSE '{}' END)"
)
PAYMENT_AI_RECOGNITION_VERSION = "payment-ai-2026-10-24"
INVOICE_RECOGNITION_STATE_CURRENT = "current"
INVOICE_RECOGNITION_STATE_OLDER = "older"
INVOICE_RECOGNITION_STATE_NEWER = "newer"
INVOICE_RECOGNITION_STATE_UNKNOWN = "unknown"
INVOICE_RECOGNITION_STATE_CHANGED = "changed"
INVOICE_RECOGNITION_STATE_MISSING = "missing"
OUTDATED_INVOICE_RECOGNITION_STATES = frozenset({
    INVOICE_RECOGNITION_STATE_OLDER,
    INVOICE_RECOGNITION_STATE_UNKNOWN,
    INVOICE_RECOGNITION_STATE_CHANGED,
})
_INVOICE_RECOGNITION_VERSION_PATTERN = re.compile(
    r"^invoice-local-(\d{4})-(\d{2})-(\d{2})(?:-(\d+))?$"
)


def invoice_recognition_version_key(version: str) -> tuple[int, int, int, int] | None:
    """日期 + 序号的可比较键；无法判断时返回 None，不把未知版本当作过期。"""
    match = _INVOICE_RECOGNITION_VERSION_PATTERN.fullmatch(str(version or "").strip())
    if not match:
        return None
    year, month, day, sequence = match.groups()
    month_value, day_value = int(month), int(day)
    try:
        datetime(int(year), month_value, day_value)
    except ValueError:
        return None
    return (int(year), month_value, day_value, int(sequence or 0))


def compare_invoice_recognition_versions(
    version: str, current: str | None = None
) -> int | None:
    """返回 -1 较旧 / 0 同版 / 1 较新；任一版本无法比较时返回 None。"""
    left = invoice_recognition_version_key(version)
    right = invoice_recognition_version_key(current if current is not None else LOCAL_INVOICE_RECOGNITION_VERSION)
    if left is None or right is None:
        return None
    return (left > right) - (left < right)


def invoice_recognition_state_for(
    version: str,
    fingerprint: str,
    *,
    has_invoice: bool,
    current_fingerprint: str | None = None,
    current_version: str | None = None,
) -> str:
    """按文件、版本和识别上下文判定条目的发票识别状态。

    current_fingerprint 只在版本与当前规则同版时使用；调用方拿不到时按已变化处理，
    宁可提示重新识别也不把来源不明的结果当成最新。
    """
    if not has_invoice:
        return INVOICE_RECOGNITION_STATE_MISSING
    value = str(version or "").strip()
    if not value:
        return INVOICE_RECOGNITION_STATE_UNKNOWN
    comparison = compare_invoice_recognition_versions(value, current_version)
    if comparison is None:
        return INVOICE_RECOGNITION_STATE_UNKNOWN
    if comparison < 0:
        return INVOICE_RECOGNITION_STATE_OLDER
    if comparison > 0:
        return INVOICE_RECOGNITION_STATE_NEWER
    if current_fingerprint is None or str(fingerprint or "") != current_fingerprint:
        return INVOICE_RECOGNITION_STATE_CHANGED
    return INVOICE_RECOGNITION_STATE_CURRENT
# 关键信息，软件内默认只读；确需修正走特殊留痕流程（设计文档 8.5、第 6 节）
LOCKED_FIELDS = ("invoice_no", "total", "buyer_name", "buyer_tax_id", "title", "seller", "seller_tax_id", "invoice_date")
# 阿里云 OCR 采用值写入关键信息时的留痕前缀（区别于人工修正）
OCR_HISTORY_LABEL = "[阿里云OCR]"
LOCAL_RECOGNITION_HISTORY_LABEL = "[本地重新识别]"
MANUAL_HISTORY_PREFIX = "[人工修正]"

STATUS_DRAFT = "draft"
STATUS_PARTIAL = "partial"
STATUS_COMPLETE = "complete"
VALID_STATUS = (STATUS_DRAFT, STATUS_PARTIAL, STATUS_COMPLETE)
QUERY_BATCH_SIZE = 900
MATERIAL_REQUIREMENTS_META_KEY = "tidoc.materialRequirements"
MATERIAL_REQUIREMENT_KEYS = (
    "invoice",
    "payment_screenshot",
    "physical_image",
    "inspection_pdf",
    "paid_amount",
)
DEFAULT_MATERIAL_REQUIREMENTS = {
    "invoice": True,
    "payment_screenshot": True,
    "physical_image": False,
    "inspection_pdf": True,
    "paid_amount": True,
}
def _sql_railway_field(key: str) -> str:
    """Build a malformed-JSON-safe SQLite expression for one railway text field."""
    if key not in RAILWAY_FIELD_SET:
        raise ValueError(f"不支持的铁路字段：{key}")
    path = f"$.railway.{key}"
    return (
        f"(CASE WHEN {_JSON_OBJ_OK} "
        "AND json_extract(e.recognition_data, '$.invoice_type') = 'railway' "
        "AND json_type(e.recognition_data, '$.railway') = 'object' "
        f"AND json_type(e.recognition_data, '{path}') = 'text' "
        f"THEN CAST(json_extract(e.recognition_data, '{path}') AS TEXT) "
        "ELSE '' END)"
    )


def _parse_recognition_dict(recognition_data: str | dict | None) -> dict | None:
    if isinstance(recognition_data, dict):
        return recognition_data
    if not isinstance(recognition_data, str) or not recognition_data.strip():
        return None
    try:
        decoded = json.loads(recognition_data)
    except (TypeError, ValueError):
        return None
    return decoded if isinstance(decoded, dict) else None


def normalize_railway_dict(raw: dict | None) -> dict[str, str]:
    """Read only the engine's known string fields from persisted metadata."""
    if not isinstance(raw, dict):
        return {}
    out = {key: val for key, val in raw.items()
           if key in RAILWAY_FIELD_SET and isinstance(val, str)}
    if "business_type" in out and out["business_type"] not in VALID_RAILWAY_BUSINESS_TYPES:
        out["business_type"] = "unknown"
    return out


def extract_railway_metadata(source: dict | None) -> tuple[str, dict[str, str]]:
    """Safely extract (invoice_type, railway) from an entry dict or recognition payload."""
    if not isinstance(source, dict):
        return INVOICE_TYPE_GENERAL, {}
    rec = _parse_recognition_dict(source.get("recognition_data"))
    if rec is not None:
        if rec.get("invoice_type") == INVOICE_TYPE_RAILWAY:
            return INVOICE_TYPE_RAILWAY, normalize_railway_dict(rec.get("railway"))
        return INVOICE_TYPE_GENERAL, {}
    if source.get("invoice_type") == INVOICE_TYPE_RAILWAY:
        return INVOICE_TYPE_RAILWAY, normalize_railway_dict(source.get("railway"))
    return INVOICE_TYPE_GENERAL, {}


def is_railway_entry(source: dict | None) -> bool:
    """Return True when the entry or recognition payload represents a railway ticket."""
    return extract_railway_metadata(source)[0] == INVOICE_TYPE_RAILWAY


# 列表排序字段 -> (排序表达式, 缺省方向)
SORT_COLUMNS = {
    "updated": ("e.updated_at", "desc"),
    "created": ("e.created_at", "desc"),
    "date": ("e.invoice_date", "desc"),
    "amount": ("CAST(NULLIF(REPLACE(e.total, ',', ''), '') AS REAL)", "desc"),
    "seller": ("e.seller", "asc"),
    "travel_date": (_sql_railway_field("travel_date"), "asc"),
}
# Historical flags only identify candidates. Current values and recognition
# evidence decide which manual differences still exist.
MANUAL_MODIFICATIONS_SQL = f"""
SELECT entry_id, field FROM entry_fields
 WHERE modified = 1 AND field IN ('paid_amount', 'actual_item_name')
UNION ALL
SELECT entry_id, SUBSTR(field, {len(MANUAL_HISTORY_PREFIX) + 1}) AS field
  FROM field_history
 WHERE field IN ({", ".join(repr(MANUAL_HISTORY_PREFIX + field) for field in (*LOCKED_FIELDS, "items"))})
"""


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _row_to_dict(row) -> dict:
    return {k: row[k] for k in row.keys()} if row else {}


def _decorate_check(entry: dict) -> dict:
    """附上逐条识别提醒（类别、是否已核对）和仍需核对的类别。"""
    entry["check_lines"] = check_lines(entry.get("check_message"), entry.pop("check_reviewed", ""))
    entry["check_open"] = open_categories(entry.get("check_status") or "", entry["check_lines"])
    return entry


class EntryRepo:
    def __init__(self, db: Database):
        self.db = db
        self._material_requirements = self._read_material_requirements()
        self._revision_cache = {}
        self._policy_cache = {}

    # ------------------------------------------------------------------ 创建
    def create(
        self,
        profile_id: str,
        title: str = "",
        parsed: ParsedInvoice | None = None,
        status: str = STATUS_DRAFT,
        default_paid_to_total: bool = True,
        scheme_id: str | None = None,
        scheme_revision_id: str | None = None,
        title_profile_id: str | None = None,
    ) -> str:
        entry_id = uuid.uuid4().hex
        now = _now()
        p = parsed or ParsedInvoice()
        if not scheme_id and not scheme_revision_id:
            binding = self.db.conn.execute("SELECT id,current_revision_id FROM schemes WHERE is_default=1 AND disabled=0").fetchone()
            if binding:
                scheme_id, scheme_revision_id = binding["id"], binding["current_revision_id"]
        if bool(scheme_id) != bool(scheme_revision_id):
            raise ValueError("方案与修订必须同时指定。")
        definition = self._definition(scheme_revision_id) if scheme_revision_id else None
        if definition:
            settings = definition.get("effective_settings", {})
            default_paid_to_total = settings.get("entry.default_paid_to_invoice", default_paid_to_total)
            candidates = [t for t in definition.get("scheme", {}).get("titles", [])
                          if t["name"] == (title or p.buyer_name)
                          and (not t.get("tax_id") or not p.buyer_tax_id or t.get("tax_id") == p.buyer_tax_id)]
            if not title_profile_id and len(candidates) == 1:
                title_profile_id = candidates[0]["id"]
        try:
            self.db.conn.execute(
                """INSERT INTO entries(id, profile_id, title, invoice_no, invoice_date,
                   seller, total, buyer_name, buyer_tax_id, status, check_status,
                   source, created_at, updated_at,scheme_id,scheme_revision_id,title_profile_id,seller_tax_id,recognition_data)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (entry_id, profile_id, title or p.buyer_name, p.invoice_no, p.invoice_date,
                 p.seller, str(p.total) if parsed is not None and p.total_present is not False else "", p.buyer_name,
                 p.buyer_tax_id, status, "warning", p.source, now, now,
                 scheme_id,scheme_revision_id,title_profile_id,p.seller_tax_id,
                 json.dumps(p.to_dict(), ensure_ascii=False) if parsed else ""),
            )
            suggested_tags=(definition or {}).get('effective_settings',{}).get('entry.suggested_tags',[])
            if suggested_tags:
                self.db.conn.execute('UPDATE entries SET tags=? WHERE id=?',(json.dumps(suggested_tags,ensure_ascii=False),entry_id))
            # 可改字段初始化：origin = current；实付是否默认按发票总额由应用偏好决定。
            for field in EDITABLE_FIELDS:
                origin = self._initial_editable(field, p, default_paid_to_total)
                self.db.conn.execute(
                    "INSERT INTO entry_fields(entry_id, field, origin, current, modified) VALUES(?,?,?,?,0)",
                    (entry_id, field, origin, origin),
                )
            # 明细
            for i, item in enumerate(p.items):
                self.db.conn.execute(
                    """INSERT INTO items(entry_id, name, actual_name, unit, quantity,
                       unit_price, total, spec, ordinal) VALUES(?,?,?,?,?,?,?,?,?)""",
                    (entry_id, item.name, item.actual_name, item.unit,
                     str(item.quantity) if item.quantity is not None else "",
                     str(money(item.unit_price)), str(money(item.total)), item.spec, i),
                )
            self.db.conn.commit()
        except BaseException:  # Restore the transaction on cancellation as well.
            self.db.conn.rollback()
            raise
        return entry_id

    @staticmethod
    def _initial_editable(
        field: str, p: ParsedInvoice, default_paid_to_total: bool = True
    ) -> str:
        if field == "paid_amount":
            return str(p.total) if p.total_present is not False and (p.source or p.total != 0 or p.total_present is True) and default_paid_to_total else ""
        if field == "actual_item_name":
            return p.items[0].actual_name if p.items else ""
        return ""

    def material_requirements(self) -> dict[str, bool]:
        return dict(self._material_requirements)

    def _read_material_requirements(self) -> dict[str, bool]:
        row = self.db.conn.execute(
            "SELECT value FROM meta WHERE key = ?", (MATERIAL_REQUIREMENTS_META_KEY,)
        ).fetchone()
        values = dict(DEFAULT_MATERIAL_REQUIREMENTS)
        if row:
            try:
                raw = json.loads(row["value"] or "{}")
                if isinstance(raw, dict):
                    for key in MATERIAL_REQUIREMENT_KEYS:
                        if key in raw:
                            values[key] = bool(raw[key])
            except (TypeError, ValueError, json.JSONDecodeError):
                pass
        # 发票是工作单元的根材料，不允许被设置为可选。
        values["invoice"] = True
        return values

    def set_material_requirements(self, requirements: dict | None = None) -> dict[str, bool]:
        values = dict(DEFAULT_MATERIAL_REQUIREMENTS)
        requirements = requirements if isinstance(requirements, dict) else {}
        for key in MATERIAL_REQUIREMENT_KEYS:
            if key in requirements:
                values[key] = bool(requirements[key])
        values["invoice"] = True
        self.db.conn.execute(
            "INSERT INTO meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (MATERIAL_REQUIREMENTS_META_KEY, json.dumps(values, ensure_ascii=False, sort_keys=True)),
        )
        self.db.conn.commit()
        self._material_requirements = values
        return values

    # ------------------------------------------------------------------ 读取
    def get(self, entry_id: str) -> dict | None:
        row = self.db.conn.execute("SELECT * FROM entries WHERE id = ?", (entry_id,)).fetchone()
        if not row:
            return None
        entry = _decorate_check(_row_to_dict(row))
        entry["invoice_type"], entry["railway"] = extract_railway_metadata(entry)
        entry["tags"] = json.loads(entry.get("tags") or "[]")
        entry["fields"] = self._fields(entry_id)
        entry["items"] = self._items(entry_id)
        entry["attachments"] = self._attachments(entry_id)
        entry["inspection"] = self._inspection_overview(entry.get("invoice_no") or "", [
            (att, att["inspection"]) for att in entry["attachments"] if att["type"] == "inspection_pdf"])
        entry["batches"] = self._batches(entry_id)
        entry["batch_id"] = entry["batches"][0]["id"] if entry["batches"] else None
        entry["batch_name"] = entry["batches"][0]["name"] if entry["batches"] else ""
        entry["history"] = self.history(entry_id)
        entry['adapter_sources']=[json.loads(r[0]) for r in self.db.conn.execute('SELECT payload_json FROM entry_adapter_sources WHERE entry_id=? ORDER BY received_at,source_digest',(entry_id,))]
        # 按类型汇总附件在场情况，供完整度派生（与 list 保持一致）
        types = {a["type"] for a in entry["attachments"]}
        entry["has_invoice"] = bool({"invoice_pdf", "invoice_xml"} & types)
        entry["has_payment"] = "payment_screenshot" in types
        entry["has_physical"] = "physical_image" in types
        entry["has_inspection"] = "inspection_pdf" in types
        entry["completeness"], required_roles, paid_required = self._entry_policy_and_requirements(entry, entry["fields"])
        entry['diagnostics']=entry['completeness'].get('diagnostics',[])
        entry["paid_required"] = paid_required
        if entry.get("scheme_revision_id"):
            self._decorate_policy(entry, required_roles=required_roles)
        entry["modified_fields"] = self._modified_fields_map([entry_id])[entry_id]
        entry["hub"] = self._hub_links_map([entry_id]).get(entry_id)
        return entry

    def _hub_links_map(self, entry_ids: list[str]) -> dict[str, dict]:
        if not entry_ids:
            return {}
        has_table = self.db.conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='hub_entry_links'"
        ).fetchone()
        if not has_table:
            return {}
        out: dict[str, dict] = {}
        for offset in range(0, len(entry_ids), QUERY_BATCH_SIZE):
            batch_ids = entry_ids[offset:offset + QUERY_BATCH_SIZE]
            placeholders = ",".join("?" for _ in batch_ids)
            for row in self.db.conn.execute(
                f"""SELECT entry_id, server_url, space_id, space_name, remote_entry_id,
                           remote_revision, owner_user_id, owner_name, review_state,
                           review_note, last_synced_at
                      FROM hub_entry_links
                     WHERE entry_id IN ({placeholders})""",
                batch_ids,
            ).fetchall():
                out[row["entry_id"]] = {
                    "server_url": row["server_url"] or "",
                    "space_id": row["space_id"] or "",
                    "space_name": row["space_name"] or "",
                    "remote_entry_id": row["remote_entry_id"] or "",
                    "remote_revision": int(row["remote_revision"] or 0),
                    "owner_user_id": row["owner_user_id"] or "",
                    "owner_name": row["owner_name"] or "",
                    "review_state": row["review_state"] or "",
                    "review_note": row["review_note"] or "",
                    "last_synced_at": row["last_synced_at"] or "",
                }
        return out

    def _definition(self, revision_id):
        if not revision_id:
            return None
        if revision_id not in self._revision_cache:
            row = self.db.conn.execute("SELECT definition_json FROM scheme_revisions WHERE revision_id=?", (revision_id,)).fetchone()
            if not row:
                raise ValueError("条目的方案修订不存在。")
            self._revision_cache[revision_id] = json.loads(row[0])
        return self._revision_cache[revision_id]

    def policy_context(self, entry_id):
        row = self.db.conn.execute("SELECT scheme_revision_id FROM entries WHERE id=?", (entry_id,)).fetchone()
        return self._policy_context_for_revision(row[0] if row else "")

    def _policy_context_for_revision(self, revision_id):
        from ..engine.models import PolicyContext
        definition = self._definition(revision_id) if revision_id else None
        if definition is None:
            from ..engine.validator import title_profiles
            return PolicyContext(tuple({"name":name,"tax_id":tax} for name,tax in title_profiles()))
        return PolicyContext.from_definition(definition)

    def recognition_context(self, entry_id):
        from ..engine.models import RecognitionContext
        return RecognitionContext(self.policy_context(entry_id).titles)

    def recognition_context_for_revision(self, revision_id):
        from ..engine.models import RecognitionContext
        return RecognitionContext(self._policy_context_for_revision(revision_id).titles)

    @staticmethod
    def _material_roles(definition, required_roles=None):
        declared = definition.get("declared_materials")
        roles = definition.get("materials", [])
        if isinstance(declared, list):
            declared_set = set(declared)
            roles = [
                role for role in roles
                if role.get("id") == "invoice" or role.get("id") in declared_set or (role.get("min_count") or 0) > 0
            ]
        return [
            {
                **role,
                "required": (role.get("id") in required_roles) if required_roles is not None else ((role.get("min_count") or 0) > 0),
            }
            for role in roles
        ]

    def _decorate_policy(self, entry, *, required_roles=None):
        definition = self._definition(entry.get("scheme_revision_id"))
        row = self.db.conn.execute("SELECT name FROM schemes WHERE id=?", (entry.get("scheme_id"),)).fetchone()
        entry["adapter"] = {"scheme_name": row[0] if row else "", "revision_id": entry["scheme_revision_id"], "definition": definition}
        entry["material_roles"] = self._material_roles(definition, required_roles=required_roles)
        entry["verification_visible"] = definition.get("effective_settings", {}).get("assist.verification_visible", True)
        entry["diagnostics"] = entry["completeness"].get("diagnostics", [])
        entry["extension_history"] = [dict(r) for r in self.db.conn.execute("SELECT * FROM extension_history WHERE scope='entry' AND owner_id=? ORDER BY id", (entry["id"],))]

    def _extensions(self, entry):
        rows = self.db.conn.execute("SELECT field_id,value_json,package_id,definition_revision_id FROM extension_values WHERE scope='entry' AND owner_id=? AND scheme_id=?", (entry["id"],entry.get("scheme_id"))).fetchall()
        definition = self._definition(entry.get("scheme_revision_id")) or {}
        defined = {f["id"]:f for f in definition.get("fields",[]) if f["scope"] == "entry"}
        values = {f["id"]:f.get("default") for f in defined.values()}
        history = []
        for row in rows:
            source=self._definition(row["definition_revision_id"]) or {}
            source_field=next((f for f in source.get("fields",[]) if f["scope"]=="entry" and f["id"]==row["field_id"]),None)
            if row["field_id"] in defined and source_field and source_field["type"]==defined[row["field_id"]]["type"] and row["package_id"] == definition.get("manifest",{}).get("package_id"):
                values[row["field_id"]] = json.loads(row["value_json"])
            else:
                history.append(dict(row))
        return values, history

    def _fields(self, entry_id: str) -> dict:
        rows = self.db.conn.execute(
            "SELECT field, origin, current, modified, value_source "
            "FROM entry_fields WHERE entry_id = ?",
            (entry_id,),
        ).fetchall()
        return {
            r["field"]: {
                "origin": r["origin"],
                "current": r["current"],
                "modified": bool(r["modified"]),
                "value_source": r["value_source"] or "",
            }
            for r in rows
        }

    def _items(self, entry_id: str) -> list[dict]:
        rows = self.db.conn.execute(
            "SELECT * FROM items WHERE entry_id = ? ORDER BY ordinal", (entry_id,)
        ).fetchall()
        return [_row_to_dict(r) for r in rows]

    def _attachments(self, entry_id: str) -> list[dict]:
        rows = self.db.conn.execute(
            "SELECT * FROM attachments WHERE entry_id = ? ORDER BY added_at", (entry_id,)
        ).fetchall()
        attachments = [_row_to_dict(r) for r in rows]
        for attachment in attachments:
            if attachment["type"] == "inspection_pdf":
                attachment["inspection"] = self._inspection_summary(attachment)
        return attachments

    @staticmethod
    def _inspection_overview(invoice_no: str, items: list) -> dict | None:
        from ..services.inspection_pdf import inspection_overview

        return inspection_overview(invoice_no, items)

    def _cached_inspection_overview(self, invoice_no: str, rows: list[dict]) -> dict | None:
        from ..services.inspection_pdf import cached_inspection_info

        return self._inspection_overview(invoice_no, [
            (row, cached_inspection_info(row["recognition_version"], row["recognized_value"], row["sha256"]))
            for row in rows])

    def _inspection_summary(self, attachment: dict) -> dict:
        """详情里显示第几次查验。缓存缺失（旧版本留下的材料）时临时读取正文，不写库。"""
        from ..services.inspection_pdf import (
            cached_inspection_info, inspection_summary, read_inspection_pdf,
        )

        info = cached_inspection_info(
            attachment.get("recognition_version"), attachment.get("recognized_value"),
            attachment.get("sha256"),
        )
        if info is None:
            path = Path(self.db.db_path).parent / "attachments" / attachment["stored_path"]
            info = read_inspection_pdf(path) if path.is_file() else None
        return inspection_summary(info)

    def inspection_info(self, entry_id: str, attachment_id: str) -> dict | None:
        """一份查验单的次数与查验时间；材料不存在或不是查验单时返回 None。"""
        return next((attachment["inspection"] for attachment in self._attachments(entry_id)
                     if attachment["id"] == attachment_id and "inspection" in attachment), None)

    def _batches(self, entry_id: str) -> list[dict]:
        rows = self.db.conn.execute(
            """SELECT b.id, b.name, b.archived, b.reimbursement_stage, b.reimbursement_date
                 FROM batch_entries be
                 JOIN batches b ON b.id = be.batch_id
                WHERE be.entry_id = ?
                ORDER BY b.archived ASC, b.updated_at DESC""",
            (entry_id,),
        ).fetchall()
        out = []
        for row in rows:
            stage = str(row["reimbursement_stage"] or "organizing").strip()
            if stage not in VALID_REIMBURSEMENT_STAGES:
                stage = "organizing"
            out.append({
                "id": row["id"],
                "name": row["name"],
                "archived": bool(row["archived"]),
                "reimbursement_stage": stage,
                "reimbursement_date": str(row["reimbursement_date"] or ""),
            })
        return out

    def history(self, entry_id: str) -> list[dict]:
        rows = self.db.conn.execute(
            "SELECT * FROM field_history WHERE entry_id = ? ORDER BY changed_at, id", (entry_id,)
        ).fetchall()
        return [_row_to_dict(r) for r in rows]

    # ------------------------------------------------------------------ 列表 / 筛选
    def _modified_fields_map(self, entry_ids: list[str]) -> dict[str, list[str]]:
        result = {entry_id: [] for entry_id in entry_ids}
        for offset in range(0, len(entry_ids), QUERY_BATCH_SIZE):
            ids = entry_ids[offset:offset + QUERY_BATCH_SIZE]
            placeholders = ",".join("?" for _ in ids)
            candidates = {}
            for row in self.db.conn.execute(
                f"SELECT entry_id, field FROM ({MANUAL_MODIFICATIONS_SQL}) "
                f"WHERE entry_id IN ({placeholders})", ids,
            ):
                candidates.setdefault(row["entry_id"], set()).add(row["field"])
            if not candidates:
                continue
            ids = list(candidates)
            placeholders = ",".join("?" for _ in ids)
            entries = {row["id"]: {**dict(row), "fields": {}, "history": [], "items": [],
                                   "software_results": [], "recognized_payments": []}
                       for row in self.db.conn.execute(f"SELECT * FROM entries WHERE id IN ({placeholders})", ids)}
            for row in self.db.conn.execute(f"SELECT * FROM entry_fields WHERE entry_id IN ({placeholders})", ids):
                entries[row["entry_id"]]["fields"][row["field"]] = dict(row)
            for row in self.db.conn.execute(f"SELECT * FROM field_history WHERE entry_id IN ({placeholders}) ORDER BY changed_at, id", ids):
                entries[row["entry_id"]]["history"].append(dict(row))
            for row in self.db.conn.execute(f"SELECT * FROM items WHERE entry_id IN ({placeholders}) ORDER BY ordinal, id", ids):
                entries[row["entry_id"]]["items"].append(dict(row))
            # Only use saved OCR evidence for invoice files still attached here.
            seen_ocr = set()
            for row in self.db.conn.execute(
                f"SELECT r.entry_id, r.normalized FROM ocr_results r "
                f"WHERE r.entry_id IN ({placeholders}) AND r.status = 'ok' "
                "AND EXISTS (SELECT 1 FROM attachments a WHERE a.entry_id=r.entry_id "
                "AND a.type IN ('invoice_pdf', 'invoice_xml') AND a.sha256=r.file_sha256) "
                "ORDER BY r.created_at DESC, r.id DESC", ids,
            ):
                if row["entry_id"] not in seen_ocr:
                    seen_ocr.add(row["entry_id"])
                    entries[row["entry_id"]]["software_results"].append(row["normalized"])
            payments = {}
            for row in self.db.conn.execute(
                f"SELECT entry_id, recognition_version, recognition_status, recognized_value "
                f"FROM attachments WHERE type='payment_screenshot' AND entry_id IN ({placeholders})", ids,
            ):
                payments.setdefault(row["entry_id"], []).append(dict(row))
            for entry_id, rows in payments.items():
                if all(row["recognition_status"] == "recognized" and row["recognized_value"]
                       and row["recognition_version"].startswith(PAYMENT_AI_RECOGNITION_VERSION) for row in rows):
                    entries[entry_id]["recognized_payments"] = [row["recognized_value"] for row in rows]
            for entry_id, entry in entries.items():
                result[entry_id] = current_manual_fields(entry, candidates[entry_id])
        return result

    @staticmethod
    def _scope_where_clauses(filters: dict) -> tuple[list[str], list]:
        """Build batch/archive scope SQL clauses shared by list() and railway_filter_options()."""
        where: list[str] = []
        params: list = []
        if filters.get("batch_id"):
            where.append("EXISTS (SELECT 1 FROM batch_entries be WHERE be.entry_id = e.id AND be.batch_id = ?)")
            params.append(filters["batch_id"])
        if filters.get("not_in_batch_id"):
            where.append("NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.entry_id = e.id AND be.batch_id = ?)")
            params.append(filters["not_in_batch_id"])
        if filters.get("unbatched"):
            where.append("NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.entry_id = e.id)")
        # 在办：未进批次，或至少还属于一个未归档批次。
        # 已归档：有批次归属，且全部所属批次都已归档。
        if filters.get("active_only"):
            where.append(
                """(
                    NOT EXISTS (
                        SELECT 1 FROM batch_entries be WHERE be.entry_id = e.id
                    )
                    OR EXISTS (
                        SELECT 1 FROM batch_entries be
                        JOIN batches b ON b.id = be.batch_id
                        WHERE be.entry_id = e.id AND COALESCE(b.archived, 0) = 0
                    )
                )"""
            )
        if filters.get("archived_only"):
            where.append(
                """(
                    EXISTS (
                        SELECT 1 FROM batch_entries be WHERE be.entry_id = e.id
                    )
                    AND NOT EXISTS (
                        SELECT 1 FROM batch_entries be
                        JOIN batches b ON b.id = be.batch_id
                        WHERE be.entry_id = e.id AND COALESCE(b.archived, 0) = 0
                    )
                )"""
            )
        return where, params

    def _railway_scope_stats(self, scope_where: list[str], params: list) -> dict:
        railway_where = [f"{_SQL_INVOICE_TYPE} = 'railway'", *scope_where]
        passenger_expr = _sql_railway_field("passenger_name")
        departure_expr = _sql_railway_field("departure_station")
        arrival_expr = _sql_railway_field("arrival_station")
        business_expr = _sql_railway_field("business_type")
        sql = (
            f"SELECT DISTINCT TRIM({passenger_expr}) AS passenger_name, "
            f"TRIM({departure_expr}) AS departure_station, "
            f"TRIM({arrival_expr}) AS arrival_station, "
            f"TRIM({business_expr}) AS business_type "
            "FROM entries e WHERE " + " AND ".join(railway_where)
        )
        rows = self.db.conn.execute(sql, params).fetchall()
        general_where = [f"NOT ({_SQL_INVOICE_TYPE} = 'railway')", *scope_where]
        has_general = self.db.conn.execute(
            "SELECT 1 FROM entries e WHERE " + " AND ".join(general_where) + " LIMIT 1",
            params,
        ).fetchone() is not None
        passengers: set[str] = set()
        departures: set[str] = set()
        arrivals: set[str] = set()
        business_types: set[str] = set()
        has_missing_passenger = False
        for row in rows:
            if row["passenger_name"]:
                passengers.add(row["passenger_name"])
            else:
                has_missing_passenger = True
            if row["departure_station"]:
                departures.add(row["departure_station"])
            if row["arrival_station"]:
                arrivals.add(row["arrival_station"])
            btype = row["business_type"] or "unknown"
            business_types.add(btype if btype in VALID_RAILWAY_BUSINESS_TYPES else "unknown")
        return {
            "has_railway": bool(rows),
            "has_general": has_general,
            "has_missing_passenger": has_missing_passenger,
            "business_types": sorted(business_types),
            "passenger_names": sorted(passengers),
            "departure_stations": sorted(departures),
            "arrival_stations": sorted(arrivals),
        }

    def railway_filter_options(self, **filters) -> dict:
        """Return railway filter candidates scoped strictly by batch/archive filters."""
        scope_where, params = self._scope_where_clauses(filters)
        stats = self._railway_scope_stats(scope_where, params)
        return {
            "has_railway": stats["has_railway"],
            "has_general": stats["has_general"],
            "passenger_names": stats["passenger_names"],
            "departure_stations": stats["departure_stations"],
            "arrival_stations": stats["arrival_stations"],
        }

    def scope_filter_options(self, **filters) -> dict:
        """Return titles, profiles, tags, and railway filter candidates for the active batch/archive scope."""
        scope_where, params = self._scope_where_clauses(filters)
        stats = self._railway_scope_stats(scope_where, params)
        where_sql = (" WHERE " + " AND ".join(scope_where)) if scope_where else ""
        title_rows = self.db.conn.execute(
            f"SELECT DISTINCT TRIM(COALESCE(e.title, '')) AS title FROM entries e{where_sql}",
            params,
        ).fetchall()
        profile_rows = self.db.conn.execute(
            f"SELECT DISTINCT COALESCE(e.profile_id, '') AS profile_id FROM entries e{where_sql}",
            params,
        ).fetchall()
        tag_rows = self.db.conn.execute(
            f"SELECT DISTINCT e.tags FROM entries e{where_sql}",
            params,
        ).fetchall()
        tags: set[str] = set()
        for row in tag_rows:
            if not row["tags"] or row["tags"] == "[]":
                continue
            try:
                for tag in json.loads(row["tags"] or "[]"):
                    if tag:
                        tags.add(tag)
            except (TypeError, ValueError):
                pass
        return {
            **stats,
            "titles": sorted(r["title"] for r in title_rows if r["title"]),
            "profile_ids": sorted(r["profile_id"] for r in profile_rows if r["profile_id"]),
            "tags": sorted(tags),
        }

    def list(self, **filters) -> list[dict]:
        """按抬头、报账人、状态、材料数量、关键词、金额、日期和归档状态过滤（设计文档 8.7）。"""
        where, params = [], []
        if filters.get("title"):
            where.append("title = ?"); params.append(filters["title"])
        if filters.get("scheme_id"):
            where.append("e.scheme_id = ?"); params.append(filters["scheme_id"])
        if filters.get("profile_id"):
            where.append("profile_id = ?"); params.append(filters["profile_id"])
        if filters.get("hub_review_state"):
            hub_clauses = ["hr.entry_id=e.id", "hr.review_state=?"]
            params.append(filters["hub_review_state"])
            if filters.get("hub_server_url"):
                hub_clauses.append("hr.server_url=?")
                params.append(filters["hub_server_url"])
            if filters.get("hub_space_id"):
                hub_clauses.append("hr.space_id=?")
                params.append(filters["hub_space_id"])
            if filters.get("hub_owner_user_id"):
                hub_clauses.append("(hr.owner_user_id='' OR hr.owner_user_id=?)")
                params.append(filters["hub_owner_user_id"])
            where.append(f"EXISTS (SELECT 1 FROM hub_entry_links hr WHERE {' AND '.join(hub_clauses)})")
        if filters.get("status"):
            where.append("status = ?"); params.append(filters["status"])
        if filters.get("check_status"):
            where.append("check_status = ?"); params.append(filters["check_status"])
        if filters.get("category"):
            where.append("category = ?"); params.append(filters["category"])
        if filters.get("seller"):
            where.append("e.seller LIKE ?"); params.append(f"%{filters['seller']}%")
        invoice_type = filters.get("invoice_type")
        if invoice_type and invoice_type != "all":
            where.append(f"{_SQL_INVOICE_TYPE} = ?")
            params.append(str(invoice_type).strip())
        if filters.get("passenger_name"):
            pname = str(filters["passenger_name"]).strip()
            pexpr = _sql_railway_field("passenger_name")
            if pname == "__missing__":
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({pexpr}) = '')")
            elif pname:
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({pexpr}) = ?)")
                params.append(pname)
        if filters.get("railway_business_type"):
            btype = str(filters["railway_business_type"]).strip()
            bexpr = _sql_railway_field("business_type")
            if btype == "unknown":
                where.append(
                    f"({_SQL_INVOICE_TYPE} = 'railway' "
                    f"AND TRIM({bexpr}) NOT IN ('sale', 'refund'))"
                )
            elif btype:
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({bexpr}) = ?)")
                params.append(btype)
        if filters.get("departure_station"):
            dep = str(filters["departure_station"]).strip()
            if dep:
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({_sql_railway_field('departure_station')}) = ?)")
                params.append(dep)
        if filters.get("arrival_station"):
            arr = str(filters["arrival_station"]).strip()
            if arr:
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({_sql_railway_field('arrival_station')}) = ?)")
                params.append(arr)
        if filters.get("travel_date_from"):
            tfrom = str(filters["travel_date_from"]).strip()
            if tfrom:
                texpr = _sql_railway_field("travel_date")
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({texpr}) <> '' AND TRIM({texpr}) >= ?)")
                params.append(tfrom)
        if filters.get("travel_date_to"):
            tto = str(filters["travel_date_to"]).strip()
            if tto:
                texpr = _sql_railway_field("travel_date")
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND TRIM({texpr}) <> '' AND TRIM({texpr}) <= ?)")
                params.append(tto)
        if filters.get("train_number"):
            train = str(filters["train_number"]).strip()
            if train:
                where.append(f"({_SQL_INVOICE_TYPE} = 'railway' AND LOWER({_sql_railway_field('train_number')}) LIKE LOWER(?))")
                params.append(f"%{train}%")
        if filters.get("keyword"):
            keyword = str(filters["keyword"]).strip()
            if keyword:
                kw = f"%{keyword}%"
                amount_kw = f"%{keyword.replace(',', '').replace('¥', '').replace('￥', '').strip()}%"
                # 关键词检索覆盖：发票号 / 销售方 / 购买方抬头 / 金额 / 实付 / 备注 / 物资 / 明细 / 分类 / 铁路乘车人·车站·车次·票号
                where.append(f"""(
                    e.invoice_no LIKE ? OR e.seller LIKE ? OR e.buyer_name LIKE ?
                    OR e.category LIKE ? OR REPLACE(e.total, ',', '') LIKE ?
                    OR LOWER({_sql_railway_field('passenger_name')}) LIKE LOWER(?)
                    OR LOWER({_sql_railway_field('departure_station')}) LIKE LOWER(?)
                    OR LOWER({_sql_railway_field('arrival_station')}) LIKE LOWER(?)
                    OR LOWER({_sql_railway_field('train_number')}) LIKE LOWER(?)
                    OR LOWER({_sql_railway_field('ticket_number')}) LIKE LOWER(?)
                    OR EXISTS (SELECT 1 FROM entry_fields ef
                               WHERE ef.entry_id = e.id AND ef.field IN ('notes','actual_item_name')
                                 AND ef.current LIKE ?)
                    OR EXISTS (SELECT 1 FROM entry_fields ef
                               WHERE ef.entry_id = e.id AND ef.field = 'paid_amount'
                                 AND REPLACE(ef.current, ',', '') LIKE ?)
                    OR EXISTS (SELECT 1 FROM items it
                               WHERE it.entry_id = e.id
                                 AND (it.name LIKE ? OR it.actual_name LIKE ?))
                )""")
                params += [kw, kw, kw, kw, amount_kw, kw, kw, kw, kw, kw, kw, amount_kw, kw, kw]
        if filters.get("date_from"):
            where.append("e.invoice_date >= ?"); params.append(filters["date_from"])
        if filters.get("date_to"):
            where.append("e.invoice_date <= ?"); params.append(filters["date_to"])
        if filters.get("modified_only"):
            where.append(
                f"EXISTS (SELECT 1 FROM ({MANUAL_MODIFICATIONS_SQL}) changes "
                f"WHERE changes.entry_id = e.id)"
            )
        # 备注维度：有备注 / 无备注（记账备注即 entry_fields.notes 有非空当前值）
        has_notes = filters.get("has_notes")
        if has_notes is True or has_notes == "yes":
            where.append("EXISTS (SELECT 1 FROM entry_fields ef WHERE ef.entry_id = e.id AND ef.field='notes' AND TRIM(ef.current) <> '')")
        elif has_notes is False or has_notes == "no":
            where.append("NOT EXISTS (SELECT 1 FROM entry_fields ef WHERE ef.entry_id = e.id AND ef.field='notes' AND TRIM(ef.current) <> '')")
        payment_count = {"none": "= 0", "multiple": ">= 2"}.get(filters.get("payment_count"))
        if payment_count:
            where.append(
                "(SELECT COUNT(*) FROM attachments a "
                f"WHERE a.entry_id = e.id AND a.type = 'payment_screenshot') {payment_count}"
            )
        # 标签维度：命中任一标签即可（tags 以 JSON 数组字符串存，用 LIKE 粗匹配带引号的标签值）
        tags = filters.get("tags")
        if isinstance(tags, str):
            tags = [tags]
        if tags:
            tag_clauses = []
            for t in tags:
                tag_clauses.append("e.tags LIKE ?")
                params.append(f'%"{t}"%')
            where.append("(" + " OR ".join(tag_clauses) + ")")
        # 批次与归档 scope 维度
        scope_where, scope_params = self._scope_where_clauses(filters)
        where.extend(scope_where)
        params.extend(scope_params)
        for key, operator in (("amount_min", ">="), ("amount_max", "<=")):
            value = filters.get(key)
            if value is None or value == "":
                continue
            try:
                normalized = str(money(Decimal(str(value).replace(",", "").strip())))
            except (InvalidOperation, ValueError) as exc:
                raise ValueError("金额筛选条件无效") from exc
            where.append(f"CAST(NULLIF(e.total, '') AS REAL) {operator} CAST(? AS REAL)")
            params.append(normalized)

        # Evidence belongs to detail/rechecking, not every card in a large list.
        # Project only invoice_type and the compact railway object safely via SQLite JSON1.
        columns = [row[1] for row in self.db.conn.execute("PRAGMA table_info(entries)")
                   if row[1] != "recognition_data"]
        hub_cols = (
            ", h.server_url AS _hub_server_url, h.space_id AS _hub_space_id"
            ", h.space_name AS _hub_space_name, h.remote_entry_id AS _hub_remote_entry_id"
            ", h.remote_revision AS _hub_remote_revision, h.owner_user_id AS _hub_owner_user_id"
            ", h.owner_name AS _hub_owner_name, h.review_state AS _hub_review_state"
            ", h.review_note AS _hub_review_note, h.last_synced_at AS _hub_last_synced_at"
        )
        railway_cols = (
            f", {_SQL_INVOICE_TYPE} AS _proj_invoice_type"
            f", {_SQL_RAILWAY_JSON} AS _proj_railway_json"
        )
        sql = (
            "SELECT " + ",".join(f'e."{name}"' for name in columns) + hub_cols + railway_cols
            + " FROM entries e LEFT JOIN hub_entry_links h ON h.entry_id = e.id"
        )
        if where:
            sql += " WHERE " + " AND ".join(where)
        # 排序：sort_dir 缺省时用各字段的常用方向；空值总排在最后，同值按最近更新排，列表顺序稳定。
        sort_key = filters.get("sort") or "updated"
        if sort_key == "travel_date":
            direction = "ASC" if (filters.get("sort_dir") or "asc") == "asc" else "DESC"
            travel_date_expr = _sql_railway_field("travel_date")
            departure_time_expr = _sql_railway_field("departure_time")
            norm_time_expr = (
                f"(CASE WHEN LENGTH(TRIM({departure_time_expr})) = 4 "
                f"AND INSTR(TRIM({departure_time_expr}), ':') = 2 "
                f"THEN '0' || TRIM({departure_time_expr}) "
                f"ELSE TRIM({departure_time_expr}) END)"
            )
            sql += (
                f" ORDER BY ({travel_date_expr} IS NULL OR TRIM({travel_date_expr}) = '') ASC,"
                f" TRIM({travel_date_expr}) {direction},"
                f" ({departure_time_expr} IS NULL OR TRIM({departure_time_expr}) = '') ASC,"
                f" {norm_time_expr} {direction},"
                " e.updated_at DESC, e.id"
            )
        else:
            column, default_dir = SORT_COLUMNS.get(sort_key, SORT_COLUMNS["updated"])
            direction = "ASC" if (filters.get("sort_dir") or default_dir) == "asc" else "DESC"
            sql += (f" ORDER BY ({column} IS NULL OR TRIM({column}) = '') ASC, {column} {direction},"
                    " e.updated_at DESC, e.id")
        rows = self.db.conn.execute(sql, params).fetchall()
        decorated = {}
        hub_links_by_entry: dict[str, dict | None] = {}
        for r in rows:
            drow = _row_to_dict(r)
            proj_type = drow.pop("_proj_invoice_type", INVOICE_TYPE_GENERAL)
            proj_railway_raw = drow.pop("_proj_railway_json", "{}")
            if proj_type == INVOICE_TYPE_RAILWAY:
                try:
                    decoded_rail = json.loads(proj_railway_raw) if isinstance(proj_railway_raw, str) else proj_railway_raw
                except (TypeError, ValueError):
                    decoded_rail = {}
                drow["invoice_type"] = INVOICE_TYPE_RAILWAY
                drow["railway"] = normalize_railway_dict(decoded_rail)
            else:
                drow["invoice_type"] = INVOICE_TYPE_GENERAL
                drow["railway"] = {}
            hub_remote = drow.pop("_hub_remote_entry_id", None)
            hub_server = drow.pop("_hub_server_url", None)
            hub_space = drow.pop("_hub_space_id", None)
            hub_space_name = drow.pop("_hub_space_name", None)
            hub_rev = drow.pop("_hub_remote_revision", None)
            hub_owner_id = drow.pop("_hub_owner_user_id", None)
            hub_owner_name = drow.pop("_hub_owner_name", None)
            hub_state = drow.pop("_hub_review_state", None)
            hub_note = drow.pop("_hub_review_note", None)
            hub_synced = drow.pop("_hub_last_synced_at", None)
            hub_links_by_entry[drow["id"]] = (
                {
                    "server_url": hub_server or "",
                    "space_id": hub_space or "",
                    "space_name": hub_space_name or "",
                    "remote_entry_id": hub_remote or "",
                    "remote_revision": int(hub_rev or 0),
                    "owner_user_id": hub_owner_id or "",
                    "owner_name": hub_owner_name or "",
                    "review_state": hub_state or "",
                    "review_note": hub_note or "",
                    "last_synced_at": hub_synced or "",
                }
                if hub_remote
                else None
            )
            decorated[drow["id"]] = _decorate_check(drow)

        result = []
        entry_ids = [r["id"] for r in rows]
        modified_by_entry = self._modified_fields_map(entry_ids)
        attachments_by_entry = {entry_id: {} for entry_id in entry_ids}
        inspections_by_entry = {entry_id: [] for entry_id in entry_ids}
        invoice_digests_by_entry = {entry_id: [] for entry_id in entry_ids}
        fields_by_entry = {entry_id: {} for entry_id in entry_ids}
        batches_by_entry = {entry_id: [] for entry_id in entry_ids}
        role_counts_by_entry = {entry_id: {} for entry_id in entry_ids}
        extensions_by_entry = {entry_id: {} for entry_id in entry_ids}
        sources_by_entry = {entry_id: [] for entry_id in entry_ids}
        profile_info = {r["id"]:dict(r) for r in self.db.conn.execute("SELECT id,name,reviewer FROM profiles")}
        revision_ids = {r["scheme_revision_id"] for r in rows if r["scheme_revision_id"]}
        for revision_id in revision_ids:
            self._definition(revision_id)
        for offset in range(0, len(entry_ids), QUERY_BATCH_SIZE):
            batch_ids = entry_ids[offset:offset + QUERY_BATCH_SIZE]
            placeholders = ",".join("?" for _ in batch_ids)
            for source in self.db.conn.execute(f'SELECT entry_id,payload_json FROM entry_adapter_sources WHERE entry_id IN ({placeholders})',batch_ids):
                sources_by_entry[source['entry_id']].append(json.loads(source['payload_json']))
            attachment_rows = self.db.conn.execute(
                f"SELECT entry_id, type, role_id,role_definition_revision_id, sha256, COUNT(*) c FROM attachments "
                f"WHERE entry_id IN ({placeholders}) "
                f"GROUP BY entry_id,type,role_id,role_definition_revision_id, sha256",
                batch_ids,
            ).fetchall()
            for row in self.db.conn.execute(
                "SELECT id, entry_id, added_at, sha256, recognition_version, recognized_value "
                f"FROM attachments WHERE type='inspection_pdf' AND entry_id IN ({placeholders})",
                batch_ids,
            ):
                inspections_by_entry[row["entry_id"]].append(dict(row))
            for row in attachment_rows:
                by_type = attachments_by_entry[row["entry_id"]]
                by_type[row["type"]] = by_type.get(row["type"], 0) + row["c"]
                key = (row["role_id"] or ("invoice" if row["type"] in ("invoice_pdf","invoice_xml") else row["type"]),row["role_definition_revision_id"])
                role_counts_by_entry[row["entry_id"]][key] = role_counts_by_entry[row["entry_id"]].get(key,0) + row["c"]
                if row["type"] in ("invoice_pdf", "invoice_xml"):
                    invoice_digests_by_entry[row["entry_id"]].append(
                        (row["type"], row["sha256"] or "")
                    )
            for value_row in self.db.conn.execute(f"SELECT owner_id,scheme_id,package_id,field_id,value_json FROM extension_values WHERE scope='entry' AND owner_id IN ({placeholders})", batch_ids):
                extensions_by_entry[value_row["owner_id"]][(value_row["scheme_id"],value_row["package_id"],value_row["field_id"])] = json.loads(value_row["value_json"])

            field_rows = self.db.conn.execute(
                f"SELECT entry_id, field, origin, current, modified, value_source FROM entry_fields "
                f"WHERE entry_id IN ({placeholders})",
                batch_ids,
            ).fetchall()
            for row in field_rows:
                fields_by_entry[row["entry_id"]][row["field"]] = {
                    "origin": row["origin"],
                    "current": row["current"],
                    "modified": bool(row["modified"]),
                    "value_source": row["value_source"] or "",
                }

            batch_rows = self.db.conn.execute(
                f"""SELECT be.entry_id, b.id, b.name, b.archived, b.reimbursement_stage, b.reimbursement_date
                      FROM batch_entries be
                      JOIN batches b ON b.id = be.batch_id
                     WHERE be.entry_id IN ({placeholders})
                     ORDER BY b.archived ASC, b.updated_at DESC""",
                batch_ids,
            ).fetchall()
            for row in batch_rows:
                stage = str(row["reimbursement_stage"] or "organizing").strip()
                if stage not in VALID_REIMBURSEMENT_STAGES:
                    stage = "organizing"
                batches_by_entry[row["entry_id"]].append({
                    "id": row["id"],
                    "name": row["name"],
                    "archived": bool(row["archived"]),
                    "reimbursement_stage": stage,
                    "reimbursement_date": str(row["reimbursement_date"] or ""),
                })

        for r in rows:
            entry = decorated[r["id"]]
            if filters.get("modified_only") and not modified_by_entry[entry["id"]]:
                continue
            entry["tags"] = json.loads(entry.get("tags") or "[]")
            # 历史继续保留，列表只标出当前仍存在的人工差异。
            entry["modified_fields"] = modified_by_entry[entry["id"]]
            # 按类型统计附件，供 UI 显示材料状态点
            by_type = attachments_by_entry[entry["id"]]
            entry["attachment_count"] = sum(by_type.values())
            entry["attachment_types"] = by_type
            entry["has_invoice"] = bool(by_type.get("invoice_pdf") or by_type.get("invoice_xml"))
            invoice_digests = invoice_digests_by_entry[entry["id"]]
            current_fingerprint = None
            if invoice_digests:
                current_fingerprint = (
                    self.recognition_context_for_revision(entry.get("scheme_revision_id")).fingerprint
                    + "|" + "|".join(f"{kind}:{digest}" for kind, digest in sorted(invoice_digests))
                )
            entry["invoice_recognition_state"] = invoice_recognition_state_for(
                entry.get("recognition_version") or "",
                entry.get("recognition_fingerprint") or "",
                has_invoice=bool(invoice_digests),
                current_fingerprint=current_fingerprint,
            )
            entry["invoice_recognition_outdated"] = (
                entry["invoice_recognition_state"] in OUTDATED_INVOICE_RECOGNITION_STATES
            )
            entry["has_payment"] = bool(by_type.get("payment_screenshot"))
            entry["has_physical"] = bool(by_type.get("physical_image"))
            entry["has_inspection"] = bool(by_type.get("inspection_pdf"))
            # 只读已缓存的正文信息；没有缓存的材料启动时会补读，这里不为列表逐个打开 PDF。
            entry["inspection"] = self._cached_inspection_overview(
                entry.get("invoice_no") or "", inspections_by_entry[entry["id"]])
            entry["batches"] = batches_by_entry[entry["id"]]
            # 列表附上可改字段当前值（备注 / 实付金额 / 实际物资名），供卡片预览
            ef = fields_by_entry[entry["id"]]
            entry["fields"] = ef
            entry['adapter_sources']=sources_by_entry[entry['id']]
            entry["_role_counts"] = {}
            for (role,revision),count in role_counts_by_entry[entry["id"]].items():
                if not revision or revision == entry.get("scheme_revision_id"):
                    entry["_role_counts"][role] = entry["_role_counts"].get(role,0)+count
            definition = self._definition(entry.get("scheme_revision_id")) or {}
            entry["extension_values"] = {f["id"]:extensions_by_entry[entry["id"]].get((entry.get("scheme_id"),definition.get("manifest",{}).get("package_id"),f["id"]),f.get("default")) for f in definition.get("fields",[]) if f["scope"] == "entry"}
            entry["_claimant"] = profile_info.get(entry["profile_id"],{})
            entry["completeness"], required_roles, paid_required = self._entry_policy_and_requirements(entry, ef)
            entry['diagnostics']=entry['completeness'].get('diagnostics',[])
            entry["paid_required"] = paid_required
            if definition:
                entry["material_roles"] = self._material_roles(definition, required_roles=required_roles)
                entry["verification_visible"] = definition.get("effective_settings",{}).get("assist.verification_visible",True)
                entry["diagnostics"] = entry["completeness"].get("diagnostics",[])
                matches = [t for t in definition.get("scheme",{}).get("titles",[]) if t.get("id") == entry.get("title_profile_id")]
                entry["title_profile"] = matches[0] if matches else None
            # 卡片按材料角色显示"已添加"状态，自定义角色没有独立的附件类型，需要角色计数。
            entry["role_counts"] = dict(entry.pop("_role_counts", None) or {})
            entry["hub"] = hub_links_by_entry.get(entry["id"])
            entry.pop("_claimant",None)
            result.append(entry)
        return result

    def _completeness(self, entry: dict, fields: dict) -> dict:
        """按设置派生完整度；发票固定必需，其余材料可分别设为必需。

        状态自动推导（不再纯手动）：
        - complete：所有设置为必需的材料齐全 + 校验未 blocked。
        - draft：什么材料都还没有。
        - partial：介于两者之间。
        返回 {ready, status, missing:[中文缺项...]}。
        """
        return self._entry_policy_and_requirements(entry, fields)[0]

    def _entry_policy_and_requirements(self, entry: dict, fields: dict) -> tuple[dict, frozenset[str], bool]:
        if not entry.get('scheme_revision_id') and entry.get('adapter_sources'):
            diagnostic={'code':'EXTERNAL_SCHEME_PENDING','stage':'complete','severity':'required','target':'scheme','message':'来源方案尚未应用，请核对后选择本机报账方案。'}
            return {'ready':False,'status':'partial' if entry.get('attachments') or entry.get('attachment_count') else 'draft','missing':[diagnostic['message']],'diagnostics':[diagnostic]}, frozenset({'invoice'}), False
        if entry.get("scheme_revision_id"):
            from ..adapters.policy import entry_requirements, evaluate_policy
            definition = self._definition(entry["scheme_revision_id"])
            if "extension_values" not in entry:
                entry["extension_values"], entry["historical_extension_values"] = self._extensions(entry)
            counts = entry.get("_role_counts")
            if counts is None:
                counts = {}
                for att in entry.get("attachments",[]):
                    if att.get("role_definition_revision_id") and att["role_definition_revision_id"] != entry["scheme_revision_id"]:
                        continue
                    role = att.get("role_id") or ("invoice" if att["type"] in ("invoice_pdf","invoice_xml") else att["type"])
                    counts[role] = counts.get(role,0) + 1
            claimant = entry.get("_claimant")
            if claimant is None:
                row = self.db.conn.execute("SELECT id,name,reviewer FROM profiles WHERE id=?", (entry.get("profile_id"),)).fetchone()
                claimant = dict(row) if row else {}
            paid = (fields.get("paid_amount") or {}).get("current")
            invoice_type = entry.get("invoice_type") or extract_railway_metadata(entry)[0]
            any_material = bool(sum(counts.values()) or entry.get("attachment_count") or entry.get("attachments"))
            # Policy may only read these bounded business inputs. Reuse equivalent
            # inputs within a page instead of evaluating every rule on every card.
            cache_key = (entry["scheme_revision_id"], invoice_type, entry.get("total"), paid,
                         entry.get("title_profile_id"), entry.get("check_status")=="blocked",
                         claimant.get("reviewer") if definition.get("effective_settings",{}).get("profile.reviewer_required") else None,
                         tuple(sorted(counts.items())),
                         json.dumps(entry["extension_values"],sort_keys=True,separators=(",",":")),any_material)
            cached = self._policy_cache.get(cache_key)
            if cached is not None:
                comp, req_roles, paid_req = cached
                return ({**comp,"missing":list(comp["missing"]),"diagnostics":[dict(d) for d in comp["diagnostics"]]}, req_roles, paid_req)
            context = {"invoice":{"total":entry.get("total") or None,"paid_amount":paid,"title_id":entry.get("title_profile_id"),"buyer_name":entry.get("buyer_name"),"buyer_tax_id":entry.get("buyer_tax_id"),"type":invoice_type},
                       "entry":{**entry,"invoice_type":invoice_type,"fields":entry["extension_values"],"paid_amount":paid,"title_id":entry.get("title_profile_id"),"claimant":claimant},
                       "title":{"id":entry.get("title_profile_id")}}
            diagnostics = evaluate_policy(definition,context,counts,stage="complete")
            req_roles, paid_req = entry_requirements(definition, context)
            if entry.get("check_status") == "blocked":
                diagnostics.append({"code":"INVOICE_BLOCKED","severity":"required","stage":"complete","target":"invoice","message":"校验未通过"})
            missing = [d["message"] for d in diagnostics if d.get("severity") in ("required","blocked")]
            result = {"ready":not missing,"status":"complete" if not missing else ("partial" if any_material else "draft"),"missing":missing,"diagnostics":diagnostics}
            if len(self._policy_cache)>=512:
                self._policy_cache.clear()
            self._policy_cache[cache_key]=(result, req_roles, paid_req)
            return ({**result,"missing":list(missing),"diagnostics":[dict(d) for d in diagnostics]}, req_roles, paid_req)
        requirements = self.material_requirements()
        missing = []
        if requirements["invoice"] and not entry.get("has_invoice"):
            missing.append("发票")
        if requirements["payment_screenshot"] and not entry.get("has_payment"):
            missing.append("付款截图")
        if requirements["physical_image"] and not entry.get("has_physical"):
            missing.append("实物图")
        if requirements["inspection_pdf"] and not entry.get("has_inspection"):
            missing.append("查验单")
        paid = (fields.get("paid_amount") or {}).get("current") or ""
        if requirements["paid_amount"] and not str(paid).strip():
            missing.append("实付金额")
        if entry.get("check_status") == "blocked":
            missing.append("校验未通过")
        ready = not missing
        any_material = (
            entry.get("has_invoice") or entry.get("has_payment")
            or entry.get("has_physical") or entry.get("has_inspection")
        )
        status = "complete" if ready else ("partial" if any_material else "draft")
        req_roles = frozenset(k for k in ("invoice", "payment_screenshot", "physical_image", "inspection_pdf") if requirements.get(k))
        return {"ready": ready, "status": status, "missing": missing}, req_roles, bool(requirements.get("paid_amount"))

    # ------------------------------------------------------------------ 可改字段更新
    def update_field(
        self,
        entry_id: str,
        field: str,
        value: str,
        profile_id: str = "",
        value_source: str | None = None,
    ) -> dict:
        """更新一个可改字段。current != origin 即永久打人工修改标记并写历史。"""
        if field not in EDITABLE_FIELDS:
            raise ValueError(f"字段「{field}」不是可自由修改的字段。")
        row = self.db.conn.execute(
            "SELECT origin, current, modified, value_source FROM entry_fields "
            "WHERE entry_id = ? AND field = ?",
            (entry_id, field),
        ).fetchone()
        if row is None:
            raise ValueError("条目或字段不存在。")
        old_value = row["current"]
        new_value = str(value) if value is not None else ""
        if new_value == old_value:
            same_source = VALUE_SOURCE_MANUAL if value_source is None else value_source
            if field == "paid_amount" and row["value_source"] != same_source:
                self.db.conn.execute(
                    "UPDATE entry_fields SET value_source = ? WHERE entry_id = ? AND field = ?",
                    (same_source, entry_id, field),
                )
                self.db.conn.commit()
            return self._fields(entry_id)
        source = ""
        if field == "paid_amount":
            source = VALUE_SOURCE_MANUAL if value_source is None else value_source
        # 一旦 current != origin 就永久标记（即使之后改回，标记不擦除）
        if source in {VALUE_SOURCE_PAYMENT_OCR, VALUE_SOURCE_PAYMENT_AI}:
            modified = row["modified"]
        else:
            modified = 1 if new_value != row["origin"] else row["modified"]
        self.db.conn.execute(
            "UPDATE entry_fields SET current = ?, modified = ?, value_source = ? "
            "WHERE entry_id = ? AND field = ?",
            (new_value, modified, source, entry_id, field),
        )
        # 识别填写的实付在修改记录里标明来源，与人工修改区分开。
        history_field = f"{PAYMENT_CHECK_PREFIX}{field}" if source == VALUE_SOURCE_PAYMENT_AI else field
        self._log_history(entry_id, history_field, old_value, new_value, profile_id)
        self._touch(entry_id)
        self.db.conn.commit()
        return self._fields(entry_id)

    def restore_paid_amount_after_last_payment(
        self, entry_id: str, removed_attachment_added_at: str = "", *, commit: bool = True
    ) -> dict:
        """最后一张付款截图移除后，仅撤销仍由付款识别控制的实付金额。"""
        has_payment = self.db.conn.execute(
            "SELECT 1 FROM attachments WHERE entry_id = ? "
            "AND type = 'payment_screenshot' LIMIT 1",
            (entry_id,),
        ).fetchone()
        if has_payment:
            return {"reset": False, "value": ""}
        row = self.db.conn.execute(
            """SELECT e.total, ef.current, ef.value_source
                 FROM entries e
                 JOIN entry_fields ef ON ef.entry_id = e.id AND ef.field = 'paid_amount'
                WHERE e.id = ?""",
            (entry_id,),
        ).fetchone()
        if row is None:
            return {"reset": False, "value": ""}

        source = row["value_source"] or ""
        should_reset = source in {VALUE_SOURCE_PAYMENT_OCR, VALUE_SOURCE_PAYMENT_AI}
        if not should_reset and not source and removed_attachment_added_at:
            # v4 之前没有来源列。旧版 OCR 只会在附件写入后数秒内从
            # 空值/发票默认值自动改写；用时间与旧值条件保守识别已有自动值。
            latest = self.db.conn.execute(
                """SELECT old_value, new_value, changed_at
                     FROM field_history
                    WHERE entry_id = ? AND field = 'paid_amount'
                    ORDER BY id DESC LIMIT 1""",
                (entry_id,),
            ).fetchone()
            timing_matches = False
            if latest:
                try:
                    timing_matches = abs(
                        (
                            datetime.fromisoformat(latest["changed_at"])
                            - datetime.fromisoformat(removed_attachment_added_at)
                        ).total_seconds()
                    ) <= 5
                except (TypeError, ValueError):
                    timing_matches = latest["changed_at"] == removed_attachment_added_at
            should_reset = bool(
                latest
                and latest["new_value"] == row["current"]
                and timing_matches
                and (not latest["old_value"] or latest["old_value"] == (row["total"] or ""))
            )
        if not should_reset:
            return {"reset": False, "value": row["current"] or ""}

        old_value = row["current"] or ""
        restored = row["total"] or ""
        self.db.conn.execute(
            "UPDATE entry_fields SET current = ?, value_source = '' "
            "WHERE entry_id = ? AND field = 'paid_amount'",
            (restored, entry_id),
        )
        if restored != old_value:
            self._log_history(entry_id, "paid_amount", old_value, restored, "")
            self._touch(entry_id)
        if commit:
            self.db.conn.commit()
        return {"reset": restored != old_value, "value": restored}

    def correct_locked_field(self, entry_id: str, field: str, value: str, profile_id: str = "") -> dict:
        """对关键信息的『标记为人工修正』特殊流程：更新列值 + 强制留痕（第 6 节、8.5）。"""
        if field not in LOCKED_FIELDS:
            raise ValueError(f"字段「{field}」不属于关键信息修正范围。")
        row = self.db.conn.execute(f"SELECT {field} v FROM entries WHERE id = ?", (entry_id,)).fetchone()
        if row is None:
            raise ValueError("条目不存在。")
        old_value = row["v"] or ""
        new_value = str(value) if value is not None else ""
        if new_value == old_value:
            return self.get(entry_id)
        self.db.conn.execute(f"UPDATE entries SET {field} = ? WHERE id = ?", (new_value, entry_id))
        self._log_history(entry_id, f"[人工修正]{field}", old_value, new_value, profile_id)
        self._touch(entry_id)
        self.db.conn.commit()
        return self.get(entry_id)

    def ocr_update_locked_field(self, entry_id: str, field: str, value: str) -> dict:
        """阿里云 OCR 采用值写入关键信息：更新列值 + 留痕，但不打人工修正标记。

        仅限 OCR 可参与的发票字段；抬头（title）关系到分区隔离，绝不自动改。
        """
        allowed = ("invoice_no", "invoice_date", "seller", "total", "buyer_name", "buyer_tax_id")
        if field not in allowed:
            raise ValueError(f"字段「{field}」不在阿里云 OCR 采用范围内。")
        row = self.db.conn.execute(f"SELECT {field} v FROM entries WHERE id = ?", (entry_id,)).fetchone()
        if row is None:
            raise ValueError("条目不存在。")
        old_value = row["v"] or ""
        new_value = str(value) if value is not None else ""
        if new_value == old_value:
            return self.get(entry_id)
        self.db.conn.execute(f"UPDATE entries SET {field} = ? WHERE id = ?", (new_value, entry_id))
        self._log_history(entry_id, f"{OCR_HISTORY_LABEL}{field}", old_value, new_value, "")
        self._touch(entry_id)
        self.db.conn.commit()
        return self.get(entry_id)

    def update_recognized_buyer_tax_id(self, entry_id: str, value: str, *, field="buyer_tax_id") -> bool:
        """Apply a corrected local parser result unless the user edited this field."""
        if field not in {"buyer_tax_id", "seller_tax_id"}:
            raise ValueError("不支持的税号字段。")
        return self.update_recognized_party_field(entry_id, field, value)

    def update_recognized_party_field(
        self, entry_id: str, field: str, value: str, *, commit: bool = True
    ) -> bool:
        """Refresh locally recognized party data while preserving manual corrections."""
        if field not in {"buyer_name", "seller", "buyer_tax_id", "seller_tax_id"}:
            raise ValueError("不支持的购销方字段。")
        return self._update_recognized_field(entry_id, field, value, commit=commit)

    def update_recognized_invoice_field(
        self, entry_id: str, field: str, value: str, *, commit: bool = True
    ) -> bool:
        """Refresh locally recognized locked invoice fields while preserving manual corrections."""
        if field not in {"invoice_no", "invoice_date", "buyer_name", "seller", "buyer_tax_id", "seller_tax_id"}:
            raise ValueError("不支持的本地识别更新字段。")
        return self._update_recognized_field(entry_id, field, value, commit=commit)

    def _update_recognized_field(
        self, entry_id: str, field: str, value: str, *, commit: bool = True
    ) -> bool:
        if field in self.human_modified_locked_fields(entry_id):
            return False
        row = self.db.conn.execute(
            f"SELECT {field} FROM entries WHERE id = ?", (entry_id,)
        ).fetchone()
        if row is None:
            raise ValueError("条目不存在。")
        old_value = row[field] or ""
        new_value = str(value or "")
        if new_value == old_value:
            return False
        self.db.conn.execute(
            f"UPDATE entries SET {field} = ? WHERE id = ?", (new_value, entry_id)
        )
        self._log_history(
            entry_id,
            f"{LOCAL_RECOGNITION_HISTORY_LABEL}{field}",
            old_value,
            new_value,
            "",
        )
        self._touch(entry_id)
        if commit:
            self.db.conn.commit()
        return True

    def fill_recognized_total(
        self, entry_id: str, value: Decimal, *, commit: bool = True
    ) -> bool:
        """Fill an unread total without replacing a saved or manually cleared value."""
        if "total" in self.human_modified_locked_fields(entry_id):
            return False
        row = self.db.conn.execute("SELECT total FROM entries WHERE id = ?", (entry_id,)).fetchone()
        if row is None:
            raise ValueError("条目不存在。")
        if str(row["total"] or "").strip():
            return False
        new_value = str(money(value))
        self.db.conn.execute("UPDATE entries SET total = ? WHERE id = ?", (new_value, entry_id))
        self._log_history(entry_id, f"{LOCAL_RECOGNITION_HISTORY_LABEL}total", row["total"] or "", new_value, "")
        self._touch(entry_id)
        if commit:
            self.db.conn.commit()
        return True

    def repair_recognized_title(
        self, entry_id: str, buyer_name: str, *, commit: bool = True
    ) -> bool:
        """Repair product rows or detached punctuation copied into an old title."""
        entry = self.db.conn.execute(
            "SELECT title, title_profile_id, buyer_name, buyer_tax_id, scheme_revision_id "
            "FROM entries WHERE id = ?", (entry_id,),
        ).fetchone()
        if entry is None:
            raise ValueError("条目不存在。")
        title = entry["title"] or ""
        invalid_title = (title.startswith("*") and "*" in title[1:]) or bool(
            title and re.fullmatch(r"[\W_]+", title)
        ) or title == "下载次数" or bool(re.fullmatch(r"小\s*计", title))
        # A configured or manually chosen title is a grouping decision. Only
        # repair invalid values traceable to the old buyer recognition.
        if (not buyer_name or entry["title_profile_id"] or not invalid_title or title == buyer_name
                or {"title", "buyer_name"} & self.human_modified_locked_fields(entry_id)):
            return False
        if title != entry["buyer_name"]:
            recognized = self.db.conn.execute(
                "SELECT 1 FROM field_history WHERE entry_id = ? "
                "AND field IN (?, ?) AND old_value = ? LIMIT 1",
                (entry_id, f"{LOCAL_RECOGNITION_HISTORY_LABEL}buyer_name",
                 f"{OCR_HISTORY_LABEL}buyer_name", title),
            ).fetchone()
            if not recognized:
                return False
        definition = self._definition(entry["scheme_revision_id"]) or {}
        candidates = [t for t in definition.get("scheme", {}).get("titles", [])
                      if t["name"] == buyer_name
                      and (not t.get("tax_id") or not entry["buyer_tax_id"]
                           or t["tax_id"] == entry["buyer_tax_id"])]
        title_id = candidates[0]["id"] if len(candidates) == 1 else ""
        self.db.conn.execute(
            "UPDATE entries SET title = ?, title_profile_id = ? WHERE id = ?",
            (buyer_name, title_id, entry_id),
        )
        self._log_history(entry_id, f"{LOCAL_RECOGNITION_HISTORY_LABEL}title", title, buyer_name, "")
        self._touch(entry_id)
        if commit:
            self.db.conn.commit()
        return True

    def human_modified_locked_fields(self, entry_id: str) -> set[str]:
        """被人工修正过的关键信息字段集合；OCR 不静默覆盖这些值。"""
        rows = self.db.conn.execute(
            "SELECT field FROM field_history WHERE entry_id = ? AND field LIKE ?",
            (entry_id, f"{MANUAL_HISTORY_PREFIX}%"),
        ).fetchall()
        return {row["field"][len(MANUAL_HISTORY_PREFIX):] for row in rows}

    def human_modified_locked_fields_map(self, entry_ids: list[str]) -> dict[str, set[str]]:
        """批量版 human_modified_locked_fields（OCR 徽标批量重算用）。"""
        out: dict[str, set[str]] = {entry_id: set() for entry_id in entry_ids}
        for offset in range(0, len(entry_ids), QUERY_BATCH_SIZE):
            batch = entry_ids[offset:offset + QUERY_BATCH_SIZE]
            placeholders = ",".join("?" for _ in batch)
            rows = self.db.conn.execute(
                f"SELECT entry_id, field FROM field_history "
                f"WHERE field LIKE ? AND entry_id IN ({placeholders})",
                [f"{MANUAL_HISTORY_PREFIX}%"] + batch,
            ).fetchall()
            for row in rows:
                out[row["entry_id"]].add(row["field"][len(MANUAL_HISTORY_PREFIX):])
        return out

    def items_by_entry(self, entry_ids: list[str]) -> dict[str, list[dict]]:
        """批量取条目明细（OCR 徽标批量比对用），键为条目 id。"""
        out: dict[str, list[dict]] = {entry_id: [] for entry_id in entry_ids}
        for offset in range(0, len(entry_ids), QUERY_BATCH_SIZE):
            batch = entry_ids[offset:offset + QUERY_BATCH_SIZE]
            placeholders = ",".join("?" for _ in batch)
            rows = self.db.conn.execute(
                f"SELECT * FROM items WHERE entry_id IN ({placeholders}) "
                f"ORDER BY entry_id, ordinal",
                batch,
            ).fetchall()
            for row in rows:
                out[row["entry_id"]].append(_row_to_dict(row))
        return out

    def _apply_profile_change(
        self,
        entry_id: str,
        new_profile_id: str,
        old_profile_id: str,
        old_name: str | None,
        old_reviewer: str | None,
        new_value: str,
        operator_profile_id: str,
    ) -> None:
        old_value = " → ".join([x for x in (old_name, old_reviewer) if x]) or old_profile_id
        self.db.conn.execute(
            "UPDATE entries SET profile_id = ? WHERE id = ?",
            (new_profile_id, entry_id),
        )
        self._log_history(entry_id, "报账人", old_value, new_value, operator_profile_id)
        self._touch(entry_id)
        self.recompute_status(entry_id, commit=False)

    def set_profile(self, entry_id: str, new_profile_id: str, operator_profile_id: str = "") -> dict:
        """修改条目归属的报账人。"""
        row = self.db.conn.execute(
            """SELECT e.profile_id, old_p.name AS old_name, old_p.reviewer AS old_reviewer
                 FROM entries e
                 LEFT JOIN profiles old_p ON old_p.id = e.profile_id
                WHERE e.id = ?""",
            (entry_id,),
        ).fetchone()
        if row is None:
            raise ValueError("条目不存在。")
        prof = self.db.conn.execute(
            "SELECT name, reviewer FROM profiles WHERE id = ?", (new_profile_id,)
        ).fetchone()
        if prof is None:
            raise ValueError("报账人不存在。")
        old_profile_id = row["profile_id"] or ""
        if new_profile_id == old_profile_id:
            return self.get(entry_id)
        new_value = " → ".join([x for x in (prof["name"], prof["reviewer"]) if x]) or new_profile_id
        with self.db.transaction():
            self._apply_profile_change(
                entry_id, new_profile_id, old_profile_id,
                row["old_name"], row["old_reviewer"], new_value, operator_profile_id,
            )
        return self.get(entry_id)

    def set_profiles(
        self,
        entry_ids: list[str],
        new_profile_id: str,
        operator_profile_id: str = "",
    ) -> int:
        """批量修改条目归属，统一提交并为每个实际变化的条目保留历史。"""
        prof = self.db.conn.execute(
            "SELECT name, reviewer FROM profiles WHERE id = ?", (new_profile_id,)
        ).fetchone()
        if prof is None:
            raise ValueError("报账人不存在。")

        changed = 0
        seen: set[str] = set()
        new_value = " → ".join([x for x in (prof["name"], prof["reviewer"]) if x]) or new_profile_id
        with self.db.transaction():
            for entry_id in (entry_ids or []):
                if not entry_id or entry_id in seen:
                    continue
                seen.add(entry_id)
                row = self.db.conn.execute(
                    """SELECT e.profile_id, old_p.name AS old_name, old_p.reviewer AS old_reviewer
                         FROM entries e
                         LEFT JOIN profiles old_p ON old_p.id = e.profile_id
                        WHERE e.id = ?""",
                    (entry_id,),
                ).fetchone()
                if row is None or row["profile_id"] == new_profile_id:
                    continue
                self._apply_profile_change(
                    entry_id, new_profile_id, row["profile_id"] or "",
                    row["old_name"], row["old_reviewer"], new_value, operator_profile_id,
                )
                changed += 1
        return changed

    def _log_history(self, entry_id, field, old_value, new_value, profile_id) -> None:
        self.db.conn.execute(
            """INSERT INTO field_history(entry_id, field, old_value, new_value, profile_id, changed_at)
               VALUES(?,?,?,?,?,?)""",
            (entry_id, field, old_value, new_value, profile_id, _now()),
        )

    # ------------------------------------------------------------------ 元数据 / 状态
    def set_status(self, entry_id: str, status: str) -> None:
        if status not in VALID_STATUS:
            raise ValueError(f"非法状态：{status}")
        self.db.conn.execute("UPDATE entries SET status = ? WHERE id = ?", (status, entry_id))
        self._touch(entry_id)
        self.db.conn.commit()

    def recompute_status(self, entry_id: str, *, commit: bool = True) -> str:
        """Only this entry's frozen revision participates in status updates."""
        self._refresh_inspection_check(entry_id)
        entry = self.get(entry_id)
        if not entry:
            return ""
        status = entry["completeness"]["status"]
        self.db.conn.execute("UPDATE entries SET status=?,status_engine_version=? WHERE id=?", (status,"adapter-policy-1",entry_id))
        if commit:
            self.db.conn.commit()
        return status

    def review_check_lines(self, entry_id: str, texts: list, reviewed: bool = True,
                           operator_profile_id: str = "") -> dict:
        """把识别提醒标为已核对或撤销。只认当前仍存在的提醒，已消失的记录一并清掉。"""
        row = self._check_row(entry_id)
        if not row:
            raise ValueError("条目不存在")
        if row["check_status"] == "blocked":
            raise ValueError("条目有严重问题，请先处理严重问题再核对提醒。")
        changed = self._apply_review(entry_id, row, texts, reviewed, operator_profile_id)
        self.db.conn.commit()
        return {"changed": len(changed)}

    def review_all_check_lines(self, entry_ids: list, operator_profile_id: str = "") -> dict:
        """把多个条目当前的识别提醒全部标为已核对；有严重问题或没有提醒的条目跳过。"""
        entries = lines = 0
        for entry_id in dict.fromkeys(entry_ids):
            row = self._check_row(entry_id)
            if not row or row["check_status"] != "warning":
                continue
            changed = self._apply_review(entry_id, row, None, True, operator_profile_id)
            if changed:
                entries += 1
                lines += len(changed)
        self.db.conn.commit()
        return {"entries": entries, "lines": lines}

    def _check_row(self, entry_id: str):
        return self.db.conn.execute(
            "SELECT check_status, check_message, check_reviewed FROM entries WHERE id = ?", (entry_id,)
        ).fetchone()

    def _apply_review(self, entry_id: str, row, texts, reviewed: bool, operator_profile_id: str) -> list:
        """texts 为 None 时处理当前全部提醒。不提交事务，由调用方提交。"""
        current = [line["text"] for line in check_lines(row["check_message"])]
        before = set(reviewed_texts(row["check_reviewed"])) & set(current)
        wanted = set(current) if texts is None else {str(text) for text in texts} & set(current)
        after = (before | wanted) if reviewed else (before - wanted)
        changed = [text for text in current if (text in after) != (text in before)]
        self.db.conn.execute(
            "UPDATE entries SET check_reviewed = ? WHERE id = ?",
            (json.dumps([text for text in current if text in after], ensure_ascii=False), entry_id),
        )
        for text in changed:
            self._log_history(
                entry_id, "识别提醒已核对" if reviewed else "识别提醒撤销核对",
                "", text, operator_profile_id,
            )
        # 核对不改条目内容，不动更新时间，免得列表按「最近更新」排序时跳位。
        return changed

    def set_check(self, entry_id: str, check_status: str, message: str = "") -> None:
        material_messages = self._payment_check_messages(entry_id)
        row = self.db.conn.execute("SELECT check_message FROM entries WHERE id=?", (entry_id,)).fetchone()
        material_messages.extend(part for part in str(row[0] if row else "").split("；")
                                 if part.startswith(INSPECTION_CHECK_PREFIX))
        combined_message = "；".join(filter(None, [message, *material_messages]))
        combined_status = check_status
        if material_messages and check_status != "blocked":
            combined_status = "warning"
        self.db.conn.execute(
            "UPDATE entries SET check_status = ?, check_message = ? WHERE id = ?",
            (combined_status, combined_message, entry_id),
        )
        self._touch(entry_id)
        self.db.conn.commit()

    def _refresh_inspection_check(self, entry_id: str) -> None:
        """缓存每份查验单的正文信息，随材料变化更新识别提醒。"""
        from ..services.inspection_pdf import (
            INSPECTION_RECOGNITION_VERSION, cached_inspection_info, latest_inspection_message,
            read_inspection_pdf,
        )

        entry = self.db.conn.execute(
            "SELECT invoice_no, check_status, check_message FROM entries WHERE id=?", (entry_id,)
        ).fetchone()
        if not entry:
            return
        rows = self.db.conn.execute(
            "SELECT * FROM attachments WHERE entry_id=? AND type='inspection_pdf'", (entry_id,)
        ).fetchall()
        results = []
        other_numbers = []
        for row in rows:
            path = Path(self.db.db_path).parent / "attachments" / row["stored_path"]
            if not path.is_file():
                continue
            info = cached_inspection_info(
                row["recognition_version"], row["recognized_value"], row["sha256"])
            if info is None:
                info = {**read_inspection_pdf(path), "sha256": row["sha256"]}
                self.db.conn.execute(
                    "UPDATE attachments SET recognition_version=?, recognition_status=?, "
                    "recognized_value=?, recognition_message='' WHERE id=?",
                    (INSPECTION_RECOGNITION_VERSION,
                     "recognized" if info.get("count") is not None else "unrecognized",
                     json.dumps(info, ensure_ascii=False), row["id"]),
                )
            # 正文里的发票号码与条目不同，多半是放错了材料：提醒出来，也不拿它的查验次数提示。
            if info.get("invoice_no") and entry["invoice_no"] and info["invoice_no"] != entry["invoice_no"]:
                other_numbers.append(info["invoice_no"])
                continue
            results.append({**info, "added_at": row["added_at"], "attachment_id": row["id"]})
        base = [part for part in str(entry["check_message"] or "").split("；")
                if part and not part.startswith(INSPECTION_CHECK_PREFIX)]
        duplicate_message = (
            f"{INSPECTION_CHECK_PREFIX} 当前条目有 {len(rows)} 份查验单，请核对并删除不需要的材料。"
            if len(rows) > 1 else ""
        )
        mismatch_messages = [
            f"{INSPECTION_CHECK_PREFIX} 查验单上的发票号码 {number} 与当前条目的发票号码 {entry['invoice_no']} 不一致，"
            "可能放错了材料，请核对。"
            for number in dict.fromkeys(other_numbers)
        ]
        message = "；".join(filter(None, [
            *base, *mismatch_messages, duplicate_message, latest_inspection_message(results),
        ]))
        if message != (entry["check_message"] or ""):
            status = "blocked" if entry["check_status"] == "blocked" else ("warning" if message else "pass")
            self.db.conn.execute("UPDATE entries SET check_status=?, check_message=? WHERE id=?",
                                 (status, message, entry_id))

    def replace_recognized_items(
        self,
        entry_id: str,
        items: list,
        source: str,
        check_status: str,
        check_message: str = "",
        *,
        commit: bool = True,
        protect_manual_items: bool = False,
    ) -> None:
        """用重新识别结果原子替换明细，同时保留用户修改过的条目级字段。

        protect_manual_items=True 时，人工改过明细的条目保留现有明细，只更新
        识别依据和校验结果，避免重新识别覆盖人工核对过的内容。
        """
        exists = self.db.conn.execute(
            "SELECT check_message, EXISTS (SELECT 1 FROM field_history "
            "WHERE entry_id=entries.id AND field=?) AS manual_items "
            "FROM entries WHERE id = ?", (f"{MANUAL_HISTORY_PREFIX}items", entry_id)
        ).fetchone()
        if not exists:
            raise ValueError("条目不存在。")

        def apply() -> None:
            manual_items = bool(exists["manual_items"])
            keep_items = protect_manual_items and manual_items
            before_items = self._items(entry_id) if manual_items and not keep_items else None
            if not keep_items:
                self.db.conn.execute("DELETE FROM items WHERE entry_id = ?", (entry_id,))
                for ordinal, item in enumerate(items):
                    self.db.conn.execute(
                        """INSERT INTO items(entry_id, name, actual_name, unit, quantity,
                           unit_price, total, spec, ordinal) VALUES(?,?,?,?,?,?,?,?,?)""",
                        (
                            entry_id,
                            item.name,
                            item.actual_name,
                            item.unit,
                            str(item.quantity) if item.quantity is not None else "",
                            str(money(item.unit_price)),
                            str(money(item.total)),
                            item.spec,
                            ordinal,
                        ),
                    )

                if before_items is not None:
                    self._log_history(entry_id, "[识别结果]items", item_snapshot(before_items),
                                      item_snapshot(self._items(entry_id)), "")

                # “实际物资名称”一旦被用户修改就不覆盖；仍为识别默认值时，
                # 跟随新的第一条明细更新 origin/current。
                first_name = items[0].actual_name if items else ""
                self.db.conn.execute(
                    """UPDATE entry_fields
                          SET origin = ?, current = ?
                        WHERE entry_id = ? AND field = 'actual_item_name' AND modified = 0""",
                    (first_name, first_name, entry_id),
                )
            payment_messages = self._payment_messages_from_text(exists["check_message"])
            combined_message = "；".join(filter(None, [check_message, *payment_messages]))
            combined_status = (
                "warning" if payment_messages and check_status != "blocked" else check_status
            )
            self.db.conn.execute(
                """UPDATE entries
                      SET source = ?, check_status = ?, check_message = ?, updated_at = ?
                    WHERE id = ?""",
                (source, combined_status, combined_message, _now(), entry_id),
            )

        if commit:
            with self.db.conn:
                apply()
        else:
            apply()
        self.recompute_status(entry_id, commit=commit)

    @staticmethod
    def _payment_messages_from_text(message: str) -> list[str]:
        return [
            part for part in str(message or "").split("；")
            if part.startswith(PAYMENT_CHECK_PREFIX)
        ]

    def _payment_check_messages(self, entry_id: str) -> list[str]:
        row = self.db.conn.execute(
            "SELECT check_message FROM entries WHERE id = ?", (entry_id,)
        ).fetchone()
        return self._payment_messages_from_text(row["check_message"] if row else "")

    def set_invoice_evidence(
        self, entry_id: str, parsed: ParsedInvoice, *, commit: bool = True
    ) -> None:
        """Replace evidence only after reading the original invoice again."""
        self.db.conn.execute(
            "UPDATE entries SET recognition_data = ? WHERE id = ?",
            (json.dumps(parsed.to_dict(), ensure_ascii=False), entry_id),
        )
        if commit:
            self.db.conn.commit()

    def parsed_for_check(self, entry_id: str, *, items=None) -> ParsedInvoice:
        """Combine current authoritative values with the original parser evidence."""
        entry = self.get(entry_id)
        if not entry:
            raise ValueError("条目不存在。")
        parsed = ParsedInvoice()
        if entry.get("recognition_data"):
            try:
                decoded = json.loads(entry["recognition_data"])
                if isinstance(decoded, dict):
                    parsed = ParsedInvoice.from_dict(decoded)
            except (ValueError, TypeError, KeyError, AttributeError, ArithmeticError):
                parsed = ParsedInvoice()
        for name in ("invoice_no", "invoice_date", "seller", "seller_tax_id", "buyer_name", "buyer_tax_id"):
            setattr(parsed, name, entry.get(name) or "")
        parsed.total = d(entry.get("total"))
        parsed.total_present = bool(str(entry.get("total") or "").strip())
        if items is None:
            from ..engine.models import ParsedItem
            items = [ParsedItem(
                name=item.get("name") or "", actual_name=item.get("actual_name") or "",
                unit=item.get("unit") or "", quantity=d(item["quantity"]) if item.get("quantity") else None,
                total=d(item.get("total")), spec=item.get("spec") or "",
            ) for item in entry.get("items", [])]
        parsed.items = items
        return parsed

    def invoice_recognition_fingerprint(self, entry_id: str) -> str:
        rows = self.db.conn.execute(
            """SELECT type, sha256 FROM attachments
                WHERE entry_id = ? AND type IN ('invoice_pdf', 'invoice_xml')
                ORDER BY type, sha256""",
            (entry_id,),
        ).fetchall()
        return self.recognition_context(entry_id).fingerprint + "|" + "|".join(f"{row['type']}:{row['sha256'] or ''}" for row in rows)

    def invoice_recognition_state(self, entry_id: str) -> str:
        """current / older / newer / unknown / changed / missing（没有发票原件）。"""
        has_invoice = self.db.conn.execute(
            "SELECT 1 FROM attachments WHERE entry_id = ? "
            "AND type IN ('invoice_pdf', 'invoice_xml') LIMIT 1",
            (entry_id,),
        ).fetchone()
        row = self.db.conn.execute(
            "SELECT recognition_version, recognition_fingerprint FROM entries WHERE id = ?",
            (entry_id,),
        ).fetchone()
        if not row:
            return INVOICE_RECOGNITION_STATE_MISSING
        return invoice_recognition_state_for(
            row["recognition_version"] or "",
            row["recognition_fingerprint"] or "",
            has_invoice=bool(has_invoice),
            current_fingerprint=(
                self.invoice_recognition_fingerprint(entry_id) if has_invoice else None
            ),
        )

    def mark_invoice_recognized(self, entry_id: str, *, commit: bool = True) -> None:
        self.db.conn.execute(
            """UPDATE entries SET recognition_version = ?, recognition_fingerprint = ?
                WHERE id = ?""",
            (
                LOCAL_INVOICE_RECOGNITION_VERSION,
                self.invoice_recognition_fingerprint(entry_id),
                entry_id,
            ),
        )
        if commit:
            self.db.conn.commit()

    def clear_invoice_recognition(self, entry_id: str, *, commit: bool = True) -> None:
        self.db.conn.execute(
            "UPDATE entries SET recognition_version = '', recognition_fingerprint = '' WHERE id = ?",
            (entry_id,),
        )
        if commit:
            self.db.conn.commit()

    def adopt_invoice_recognition(
        self, entry_id: str, version: str, fingerprint: str, *, commit: bool = True
    ) -> bool:
        """沿用来源的识别版本与指纹；只有值确实变化时才写入。"""
        value = str(version or "").strip()
        digest = str(fingerprint or "").strip()
        if not value or not digest:
            return False
        row = self.db.conn.execute(
            "SELECT recognition_version, recognition_fingerprint FROM entries WHERE id = ?",
            (entry_id,),
        ).fetchone()
        if not row:
            return False
        if (row["recognition_version"] or "") == value and (row["recognition_fingerprint"] or "") == digest:
            return False
        self.db.conn.execute(
            "UPDATE entries SET recognition_version = ?, recognition_fingerprint = ? WHERE id = ?",
            (value, digest, entry_id),
        )
        if commit:
            self.db.conn.commit()
        return True

    def invoice_recognition_current(self, entry_id: str) -> bool:
        return self.invoice_recognition_state(entry_id) == INVOICE_RECOGNITION_STATE_CURRENT

    def has_imported_payment_recognition(self, entry_id: str) -> bool:
        """条目是否带有随绑定包导入、且与当前规则一致的付款截图识别结论。"""
        row = self.db.conn.execute(
            """SELECT 1 FROM attachments
                WHERE entry_id = ? AND type = 'payment_screenshot'
                  AND recognition_version LIKE ? AND recognition_version LIKE '%:imported'
                  AND COALESCE(recognition_status, '') <> ''
                LIMIT 1""",
            (entry_id, f"{PAYMENT_AI_RECOGNITION_VERSION}%"),
        ).fetchone()
        return row is not None

    def payment_ai_overview(self, entry_id: str, *, imported_only: bool = False) -> dict:
        """当前付款截图识别结论：逐张状态、识别合计和与实付/发票金额的比对。

        imported_only=True 用于未配置本机 AI Key 的电脑：只采纳随绑定包带来的
        `:imported` 识别结论，保留对方已发现的问题提醒，不为本机手录截图生成提醒。
        """
        entry = self.db.conn.execute(
            "SELECT total FROM entries WHERE id = ?", (entry_id,)
        ).fetchone()
        if not entry:
            return {}
        paid_row = self.db.conn.execute(
            "SELECT current, value_source FROM entry_fields WHERE entry_id = ? AND field = 'paid_amount'",
            (entry_id,),
        ).fetchone()
        rows = self.db.conn.execute(
            """SELECT id, original_name, recognition_version, recognition_status,
                      recognized_value, recognition_message
                 FROM attachments
                WHERE entry_id = ? AND type = 'payment_screenshot'
                ORDER BY added_at, id""",
            (entry_id,),
        ).fetchall()
        items = []
        has_imported = False
        for row in rows:
            version = str(row["recognition_version"] or "")
            is_imported = version.endswith(":imported")
            current = version.startswith(PAYMENT_AI_RECOGNITION_VERSION) and (not imported_only or is_imported)
            if current and is_imported and row["recognition_status"]:
                has_imported = True
            items.append({
                "attachment_id": row["id"],
                "name": row["original_name"] or "付款截图",
                "status": row["recognition_status"] if current and row["recognition_status"] else "pending",
                "amount": (row["recognized_value"] or "") if current else "",
                "message": (row["recognition_message"] or "") if current else "",
                "imported": bool(current and is_imported),
            })
        settled = bool(items) and all(
            item["status"] in {"recognized", "review"} and item["amount"] for item in items
        )
        recognized_total = None
        if settled:
            try:
                recognized_total = str(money(sum(
                    (Decimal(str(item["amount"])) for item in items), Decimal("0")
                )))
            except (InvalidOperation, ValueError):
                settled = False
        paid = (paid_row["current"] if paid_row else "") or ""
        total = str(entry["total"] or "")
        compare_to, compare_value = ("paid", paid) if paid.strip() else ("invoice", total)
        mismatch = False
        if recognized_total is not None and compare_value.strip():
            try:
                mismatch = money(Decimal(recognized_total)) != money(Decimal(compare_value))
            except (InvalidOperation, ValueError):
                mismatch = True
        return {
            "items": items,
            "settled": settled,
            "recognized_total": recognized_total,
            "paid": paid,
            "paid_source": (paid_row["value_source"] if paid_row else "") or "",
            "invoice_total": total,
            "compare_to": compare_to,
            "mismatch": mismatch,
            "needs_review": any(item["status"] == "review" for item in items),
            "has_imported": has_imported,
        }

    def refresh_payment_check(
        self,
        entry_id: str,
        *,
        commit: bool = True,
        remind_pending: bool = True,
        imported_only: bool = False,
    ) -> None:
        """把当前规则的付款截图识别结果合并进条目识别提醒。

        每张截图的问题单独写明（不是付款凭证、退款、识别失败），全部识别出金额后
        再用识别合计比对实付；实付未填时比对发票金额。
        """
        entry = self.db.conn.execute(
            "SELECT check_status, check_message FROM entries WHERE id = ?",
            (entry_id,),
        ).fetchone()
        if not entry:
            return
        overview = self.payment_ai_overview(entry_id, imported_only=imported_only)
        items = overview.get("items") or []
        base_messages = [
            part for part in str(entry["check_message"] or "").split("；")
            if part and not part.startswith(PAYMENT_CHECK_PREFIX)
        ]
        # 「；」是提醒之间的分隔符，单条提醒里改用逗号。
        clean = lambda text: str(text or "").replace("；", "，").strip("，。 ")
        payment_messages: list[str] = []
        pending = sum(item["status"] == "pending" for item in items)
        if pending and remind_pending:
            payment_messages.append(
                f"{PAYMENT_CHECK_PREFIX} {pending} 张付款截图尚未按当前规则识别，请重新识别。"
            )
        # 用顺序指代截图（与详情「付款截图识别」表格一致），不写文件名：手机截图的文件名多是一串数字。
        for index, item in enumerate(items, 1):
            label = "付款截图" if len(items) == 1 else f"第 {index} 张付款截图"
            reason = clean(item["message"])
            if item["status"] == "error":
                payment_messages.append(
                    f"{PAYMENT_CHECK_PREFIX} {label}识别失败（{reason or '原因未知'}），可稍后重新识别或手动核对。"
                )
            elif item["status"] == "unrecognized" or (item["status"] == "review" and not item["amount"]):
                description = (
                    (f"{label}：" if len(items) > 1 else "") + f"{reason}。"
                    if reason else f"{label}未识别到金额，请换成付款账单截图或手动核对。"
                )
                payment_messages.append(
                    f"{PAYMENT_CHECK_PREFIX} {description}"
                )
            elif item["status"] == "review":
                payment_messages.append(
                    f"{PAYMENT_CHECK_PREFIX} {label}识别到 {item['amount']}，但{reason or '付款信息待核对'}，请核对。"
                )
        if overview.get("mismatch"):
            target = "实付" if overview["compare_to"] == "paid" else "发票金额"
            value = overview["paid"] if overview["compare_to"] == "paid" else overview["invoice_total"]
            try:
                value = str(money(Decimal(str(value))))
            except (InvalidOperation, ValueError):
                pass
            payment_messages.append(
                f"{PAYMENT_CHECK_PREFIX} 付款截图识别合计 {overview['recognized_total']} "
                f"与{target} {value} 不一致，请核对。"
            )
        message = "；".join([*base_messages, *payment_messages])
        if entry["check_status"] == "blocked":
            status = "blocked"
        else:
            status = "warning" if message else "pass"
        self.db.conn.execute(
            "UPDATE entries SET check_status = ?, check_message = ? WHERE id = ?",
            (status, message, entry_id),
        )
        if commit:
            self.db.conn.commit()
        self.recompute_status(entry_id,commit=commit)

    def clear_payment_check(self, entry_id: str, *, commit: bool = True) -> None:
        """材料集合无法完整识别时移除旧的付款金额结论，保留发票校验结果。"""
        row = self.db.conn.execute(
            "SELECT check_status, check_message FROM entries WHERE id = ?", (entry_id,)
        ).fetchone()
        if not row:
            return
        base_messages = [
            part for part in str(row["check_message"] or "").split("；")
            if part and not part.startswith(PAYMENT_CHECK_PREFIX)
        ]
        if row["check_status"] == "blocked":
            status = "blocked"
        else:
            status = "warning" if base_messages else "pass"
        self.db.conn.execute(
            "UPDATE entries SET check_status = ?, check_message = ? WHERE id = ?",
            (status, "；".join(base_messages), entry_id),
        )
        if commit:
            self.db.conn.commit()
        self.recompute_status(entry_id, commit=commit)

    def set_meta(self, entry_id: str, category: str | None = None, tags: list | None = None) -> None:
        if category is not None:
            self.db.conn.execute("UPDATE entries SET category = ? WHERE id = ?", (category, entry_id))
        if tags is not None:
            self.db.conn.execute(
                "UPDATE entries SET tags = ? WHERE id = ?", (json.dumps(tags, ensure_ascii=False), entry_id)
            )
        self._touch(entry_id)
        self.db.conn.commit()

    def add_tag(self, entry_ids: list[str], tag: str) -> int:
        """给一批条目追加同一个标签（已有则跳过）。返回实际改动条数。"""
        tag = (tag or "").strip()
        if not tag:
            raise ValueError("标签不能为空。")
        changed = 0
        for eid in (entry_ids or []):
            row = self.db.conn.execute("SELECT tags FROM entries WHERE id = ?", (eid,)).fetchone()
            if not row:
                continue
            tags = json.loads(row["tags"] or "[]")
            if tag in tags:
                continue
            tags.append(tag)
            self.db.conn.execute(
                "UPDATE entries SET tags = ? WHERE id = ?", (json.dumps(tags, ensure_ascii=False), eid)
            )
            self._touch(eid)
            changed += 1
        self.db.conn.commit()
        return changed

    def remove_tag(self, entry_ids: list[str], tag: str) -> int:
        """从一批条目移除某标签。返回实际改动条数。"""
        tag = (tag or "").strip()
        changed = 0
        for eid in (entry_ids or []):
            row = self.db.conn.execute("SELECT tags FROM entries WHERE id = ?", (eid,)).fetchone()
            if not row:
                continue
            tags = json.loads(row["tags"] or "[]")
            if tag not in tags:
                continue
            tags = [t for t in tags if t != tag]
            self.db.conn.execute(
                "UPDATE entries SET tags = ? WHERE id = ?", (json.dumps(tags, ensure_ascii=False), eid)
            )
            self._touch(eid)
            changed += 1
        self.db.conn.commit()
        return changed

    def rename_tag(self, old_tag: str, new_tag: str) -> int:
        """全库重命名标签；若目标标签已存在则合并，返回受影响条目数。"""
        old_tag = (old_tag or "").strip()
        new_tag = (new_tag or "").strip()
        if not old_tag or not new_tag:
            raise ValueError("标签名称不能为空。")
        if old_tag == new_tag:
            return 0
        changed = 0
        rows = self.db.conn.execute("SELECT id, tags FROM entries WHERE tags <> '' AND tags <> '[]'").fetchall()
        for row in rows:
            tags = json.loads(row["tags"] or "[]")
            if old_tag not in tags:
                continue
            replaced = [new_tag if tag == old_tag else tag for tag in tags]
            # 保持原顺序，同时处理重命名后与已有标签重复的情况。
            replaced = list(dict.fromkeys(replaced))
            self.db.conn.execute(
                "UPDATE entries SET tags = ? WHERE id = ?",
                (json.dumps(replaced, ensure_ascii=False), row["id"]),
            )
            self._touch(row["id"])
            changed += 1
        self.db.conn.commit()
        return changed

    def delete_tag(self, tag: str) -> int:
        """从全库所有条目删除标签，返回受影响条目数。"""
        tag = (tag or "").strip()
        if not tag:
            raise ValueError("标签名称不能为空。")
        rows = self.db.conn.execute("SELECT id FROM entries").fetchall()
        return self.remove_tag([row["id"] for row in rows], tag)

    def all_tags(self) -> list[str]:
        """当前库里用过的全部标签（去重、按字母序），供筛选下拉与自动补全。"""
        rows = self.db.conn.execute("SELECT tags FROM entries WHERE tags <> '' AND tags <> '[]'").fetchall()
        seen: set[str] = set()
        for r in rows:
            for t in json.loads(r["tags"] or "[]"):
                if t:
                    seen.add(t)
        return sorted(seen)

    def all_titles(self) -> list[str]:
        """当前库实际使用的全部抬头，供主工具条生成可用筛选项。"""
        rows = self.db.conn.execute(
            """SELECT DISTINCT TRIM(title) AS title
                 FROM entries
                WHERE TRIM(COALESCE(title, '')) <> ''
                ORDER BY title"""
        ).fetchall()
        return [row["title"] for row in rows]

    def _touch(self, entry_id: str) -> None:
        self.db.conn.execute("UPDATE entries SET updated_at = ? WHERE id = ?", (_now(), entry_id))

    # ------------------------------------------------------------------ 明细行 CRUD
    def add_item(self, entry_id: str, name: str = "", actual_name: str = "",
                 unit: str = "", quantity: str = "", unit_price: str = "",
                 total: str = "", spec: str = "") -> dict:
        """在条目末尾追加一条明细行，返回新行 dict。"""
        before = item_snapshot(self._items(entry_id))
        max_ord = self.db.conn.execute(
            "SELECT COALESCE(MAX(ordinal), -1) FROM items WHERE entry_id = ?", (entry_id,)
        ).fetchone()[0]
        self.db.conn.execute(
            """INSERT INTO items(entry_id, name, actual_name, unit, quantity,
               unit_price, total, spec, ordinal) VALUES(?,?,?,?,?,?,?,?,?)""",
            (entry_id, name, actual_name, unit, quantity, unit_price, total, spec, max_ord + 1),
        )
        items = self._items(entry_id)
        self._log_history(entry_id, f"{MANUAL_HISTORY_PREFIX}items", before, item_snapshot(items), "")
        self._touch(entry_id)
        self.db.conn.commit()
        return items[-1]

    def update_item(self, item_id: int, fields: dict) -> dict:
        """更新一条明细行的指定字段，返回更新后的行 dict。"""
        allowed = ("name", "actual_name", "unit", "quantity", "unit_price", "total", "spec")
        sets, vals = [], []
        for k, v in fields.items():
            if k in allowed:
                sets.append(f"{k} = ?")
                vals.append(str(v) if v is not None else "")
        if not sets:
            raise ValueError("没有可更新的字段。")
        row = self.db.conn.execute("SELECT entry_id FROM items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise ValueError("明细行不存在。")
        entry_id = row["entry_id"]
        before = item_snapshot(self._items(entry_id))
        vals.append(item_id)
        self.db.conn.execute(f"UPDATE items SET {', '.join(sets)} WHERE id = ?", vals)
        updated = self.db.conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        after = item_snapshot(self._items(entry_id))
        if before != after:
            self._log_history(entry_id, f"{MANUAL_HISTORY_PREFIX}items", before, after, "")
        self._touch(entry_id)
        self.db.conn.commit()
        return _row_to_dict(updated)

    def delete_item(self, item_id: int) -> str:
        """删除一条明细行，返回所属 entry_id。"""
        row = self.db.conn.execute("SELECT entry_id FROM items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise ValueError("明细行不存在。")
        entry_id = row["entry_id"]
        before = item_snapshot(self._items(entry_id))
        self.db.conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        self._log_history(entry_id, f"{MANUAL_HISTORY_PREFIX}items", before, item_snapshot(self._items(entry_id)), "")
        self._touch(entry_id)
        self.db.conn.commit()
        return entry_id

    # ------------------------------------------------------------------ 删除
    def delete(self, entry_id: str) -> None:
        self.delete_many([entry_id], commit=True)

    def delete_many(self, entry_ids: list[str], *, commit: bool = True) -> int:
        if not entry_ids:
            return 0
        from ..services.hub_batch_sync import record_deleted_remote_entries

        record_deleted_remote_entries(self.db.conn, entry_ids)
        placeholders = ",".join("?" * len(entry_ids))
        cur = self.db.conn.execute(f"DELETE FROM entries WHERE id IN ({placeholders})", entry_ids)
        if commit:
            self.db.conn.commit()
        return cur.rowcount
