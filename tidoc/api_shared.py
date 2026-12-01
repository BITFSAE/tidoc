"""Bridge envelopes, preference keys and filesystem containment helpers."""
import functools
import sys
from pathlib import Path

AUTO_UPDATE_PREF_KEY = "tidoc.update.autoCheck"
UPDATE_CHANNEL_PREF_KEY = "tidoc.update.channel"  # stable（默认）或 beta
PAYMENT_OCR_PREF_KEY = "tidoc.paymentScreenshotOcr"
OCR_ACCESS_KEY_ID_PREF_KEY = "tidoc.ocr.accessKeyId"
OCR_ACCESS_KEY_SECRET_PREF_KEY = "tidoc.ocr.accessKeySecret"
DEFAULT_PAID_TO_INVOICE_PREF_KEY = "tidoc.defaultPaidToInvoiceTotal"
DEFAULT_ENTRY_TITLE_PREF_KEY = "tidoc.defaultEntryTitle"
TITLE_PROFILES_PREF_KEY = "tidoc.titleProfiles"
BINDLE_INCLUDE_NOTES_PREF_KEY = "tidoc.bindle.includeNotes"
BINDLE_INCLUDE_TAGS_PREF_KEY = "tidoc.bindle.includeTags"
SHOW_CREATED_AT_PREF_KEY = "tidoc.cards.showCreatedAt"
INVOICE_VERIFICATION_WATCH_DIR_PREF_KEY = (
    "tidoc.invoiceVerification.watchDirectory"
)
INVOICE_VERIFICATION_TRASH_SOURCE_PREF_KEY = (
    "tidoc.invoiceVerification.trashSourceAfterArchive"
)
INVOICE_VERIFICATION_AUTO_CAPTCHA_PREF_KEY = "tidoc.invoiceVerification.autoCaptcha"
INVOICE_VERIFICATION_CAPTCHA_USAGE_PREF_KEY = "tidoc.invoiceVerification.captchaUsage"
UPDATE_LAST_CHECK_KEY = "tidoc.update.lastCheck"
UPDATE_LAST_RESULT_KEY = "tidoc.update.lastResult"
APP_LAST_SEEN_VERSION_KEY = "tidoc.update.lastSeenVersion"
AUTO_UPDATE_INTERVAL_SECONDS = 60 * 60
MAX_DROPPED_FILE_BYTES = 100 * 1024 * 1024
MAX_DROPPED_TOTAL_BYTES = 500 * 1024 * 1024


def activate_main_window(window) -> None:
    """Restore a minimized main window and bring it to the foreground."""
    try:
        if sys.platform == "darwin":
            # Cocoa's deminiaturize is harmless when the window is not minimized.
            window.restore()
        elif sys.platform == "win32":
            state = str(getattr(getattr(window, "native", None), "WindowState", ""))
            if state.lower().endswith("minimized"):
                window.restore()
        window.show()
    except Exception:  # noqa: BLE001 - activation is best-effort across native backends
        try:
            window.show()
        except Exception:
            pass


def mask_secret(value: str) -> str:
    """密钥展示用：跳过人人相同的开头（sk-、sk-proj-、阿里云的 LTAI），
    露出其后两位和末尾四位，足够分辨是哪一把 Key，又不显示整串。"""
    import re
    text = str(value or "").strip()
    if not text:
        return ""
    prefix = re.match(r"(sk-proj-|sk-|LTAI)?", text).group(0)
    rest = text[len(prefix):]
    if len(rest) < 10:
        return prefix + rest[:1] + "****"
    return f"{prefix}{rest[:2]}****{rest[-4:]}"


class InspectionConflictError(ValueError):
    """新增查验单前，要求调用方确认处理已有材料的方式。"""

    code = "inspection_conflict"

    def __init__(self, entry_id, attachments):
        self.detail = {
            "entry_id": entry_id,
            "existing_ids": [att["id"] for att in attachments],
            "attachments": [{key: att.get(key, "") for key in ("id", "original_name", "added_at")}
                            for att in attachments],
        }
        super().__init__(f"当前条目已有 {len(attachments)} 份查验单，请确认是否替换。")


class DuplicateInvoiceError(ValueError):
    """导入命中了已有发票，携带可供前端定位原条目的结构化信息。"""

    def __init__(self, existing: dict):
        self.existing = existing
        invoice_no = existing.get("invoice_no") or ""
        seller = existing.get("seller") or "未识别销售方"
        claimant = existing.get("profile_name") or "未识别报账人"
        identity = f"发票号 {invoice_no} 已存在" if invoice_no else "相同发票文件已存在"
        if existing.get("batch_reimbursed"):
            batch_name = existing.get("batch_name") or ""
            date = existing.get("batch_reimbursement_date") or ""
            archived_suffix = "（已归档）" if existing.get("batch_archived") else ""
            date_part = f"于 {date} " if date else ""
            msg = (
                f"{identity}，已{date_part}在批次「{batch_name}」报销过{archived_suffix}"
                f"（{seller}，报账人：{claimant}），请勿重复报销。"
            )
        else:
            location = f"批次：{existing['batch_name']}" if existing.get("batch_name") else "未进批次"
            if existing.get("batch_archived"):
                location += "（已归档）"
            msg = (
                f"{identity}（{seller}，报账人：{claimant}，{location}）。"
                "所有报账人和批次（含已归档）共用查重。"
                "请在已有条目中补充材料或调整归属。"
            )
        super().__init__(msg)


def _guard(func):
    """把返回值包成 {ok:True,...}，异常包成 {ok:False,error:...}。"""
    @functools.wraps(func)
    def wrapper(self, *args, **kwargs):
        try:
            with self._api_lock:
                result = func(self, *args, **kwargs)
            # 已经是 {ok, data|error} 形式的结果原样返回；但预检计划这类业务数据本身带一个
            # ok 字段（有阻断项时为 False，且没有 error），必须作为数据交给前端，否则前端会把
            # 它当成调用失败，只显示「未知错误」，看不到阻断原因。
            if isinstance(result, dict) and "ok" in result and (result["ok"] or "error" in result):
                return result
            return {"ok": True, "data": result}
        except Exception as exc:  # noqa: BLE001 — 桥不能抛，统一转错误
            error = {"ok": False, "error": str(exc)}
            if getattr(exc, "diagnostics", None):
                error["diagnostics"] = exc.diagnostics
            if getattr(exc, "code", None):
                error["code"] = exc.code
            if getattr(exc, "detail", None):
                error["detail"] = exc.detail
            return error
    return wrapper


def _is_inside(root: Path, path: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def _remove_empty_dropped_parent(root: Path, folder: Path) -> None:
    if folder.resolve() == root.resolve() or not _is_inside(root, folder):
        return
    try:
        folder.rmdir()
    except OSError:
        pass


def _bridge(func):
    """与 _guard 相同的返回格式，但不持有全局调用锁。

    用于要联网或长时间等待的调用：方法自己只在读写本地状态时短暂加锁，
    等待期间界面上的其他调用（如打开设置）不必排队。
    """
    @functools.wraps(func)
    def wrapper(self, *args, **kwargs):
        try:
            return {"ok": True, "data": func(self, *args, **kwargs)}
        except Exception as exc:  # noqa: BLE001 — 桥不能抛，统一转错误
            return {"ok": False, "error": str(exc)}
    return wrapper
