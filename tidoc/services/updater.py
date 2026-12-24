"""联网更新服务（腾讯云 COS manifest）。

客户端只读取公开 manifest 和更新包；腾讯云密钥只存在于 GitHub Actions。
核心程序第一版只负责下载并校验安装包，可选组件支持下载安装到数据目录。
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from tidoc import __version__ as CORE_VERSION

MANIFEST_URL = "https://img.bitfsae.com/tidoc/manifest.json"
# 测试版（预发布）单独发布清单；稳定版用户永远只读上面的 manifest.json。
BETA_MANIFEST_URL = "https://img.bitfsae.com/tidoc/manifest-beta.json"
CHANNEL_STABLE = "stable"
CHANNEL_BETA = "beta"
USER_AGENT = f"tidoc/{CORE_VERSION}"
COMPONENT_PRINT = "print"
COMPONENT_OCR = "ocr"
COMPONENT_CORE = "core"
# 更新对话框逐行展示的可选组件（核心不在其中，单独渲染）
INSTALLABLE_COMPONENTS = (COMPONENT_PRINT, COMPONENT_OCR)
CORE_APP_NAMES = {"windows": "tidoc.exe", "macos": "tidoc.app"}
WINDOWS_DOWNLOAD_PARTS = 4
SEGMENTED_DOWNLOAD_MIN_BYTES = 4 * 1024 * 1024
DOWNLOAD_CHUNK_BYTES = 1024 * 1024


class SegmentedDownloadUnavailable(RuntimeError):
    """The server cannot safely satisfy a multi-range download."""


WINDOWS_INSTALLER_SCRIPT = r'''
param(
    [Parameter(Mandatory=$true)][string]$AppDir,
    [Parameter(Mandatory=$true)][string]$StagedDir,
    [Parameter(Mandatory=$true)][string]$WorkDir,
    [Parameter(Mandatory=$true)][string]$ExpectedVersion,
    [Parameter(Mandatory=$true)][string]$HealthFile,
    [int]$OldPid = 0,
    [int]$HealthTimeoutSeconds = 45,
    [int]$ProbeTimeoutMs = 15000
)
$ErrorActionPreference = "Stop"
function Start-Tidoc([string]$Directory, [bool]$WithHealth, [bool]$Recovery = $false) {
    $target = Join-Path $Directory "tidoc.exe"
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "tidoc.exe missing" }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $target
    $psi.WorkingDirectory = $Directory
    $psi.UseShellExecute = $true
    if ($WithHealth) { $psi.Arguments = "--update-health-file `"$HealthFile`"" }
    if ($Recovery) { $psi.Arguments = "--update-recovery" }
    return [System.Diagnostics.Process]::Start($psi)
}
function Test-OldDataCompatibility([string]$Directory) {
    # Anything other than a clean "compatible" exit keeps the new build in place. An older
    # app that predates this switch opens its own window instead of answering, so the probe
    # is killed at the deadline and reported as incompatible.
    $probe = $null
    try {
        $target = Join-Path $Directory "tidoc.exe"
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { return $false }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $target
        $psi.WorkingDirectory = $Directory
        $psi.Arguments = "--check-data-compatibility"
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $probe = [System.Diagnostics.Process]::Start($psi)
        if (-not $probe.WaitForExit($ProbeTimeoutMs)) {
            try { $probe.Kill() } catch {}
            try { $probe.WaitForExit(5000) | Out-Null } catch {}
            return $false
        }
        return $probe.ExitCode -eq 0
    } catch { return $false }
    finally { if ($probe) { $probe.Dispose() } }
}
function Move-OldTidoc([string]$Source, [string]$DestinationLeaf) {
    $attempt = 0
    while ($attempt -lt 30) {
        try {
            Rename-Item -LiteralPath $Source -NewName $DestinationLeaf -ErrorAction Stop
            return
        } catch {
            $attempt += 1
            if ($attempt -ge 30) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
}
if ($OldPid -gt 0) {
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline -and (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 250
    }
    if (Get-Process -Id $OldPid -ErrorAction SilentlyContinue) {
        Stop-Process -Id $OldPid -Force -ErrorAction SilentlyContinue
        try { Wait-Process -Id $OldPid -Timeout 10 -ErrorAction SilentlyContinue } catch {}
    }
}
$backup = "$AppDir.old-$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))"
$movedOld = $false
$new = $null
try {
    Move-OldTidoc $AppDir (Split-Path $backup -Leaf)
    $movedOld = $true
    try {
        Move-Item -LiteralPath $StagedDir -Destination $AppDir -ErrorAction Stop
    } catch {
        # The data root and the program folder may sit on different volumes; a directory
        # rename cannot cross them, so copy the staged build and drop the source.
        Copy-Item -LiteralPath $StagedDir -Destination $AppDir -Recurse -Force -ErrorAction Stop
        Remove-Item -LiteralPath $StagedDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    foreach ($unins in @("unins000.exe", "unins000.dat")) {
        $src = Join-Path $backup $unins
        if (Test-Path -LiteralPath $src -PathType Leaf) {
            Copy-Item -LiteralPath $src -Destination (Join-Path $AppDir $unins) -Force
        }
    }
    Remove-Item -LiteralPath $HealthFile -Force -ErrorAction SilentlyContinue
    $new = Start-Tidoc $AppDir $true
    $deadline = (Get-Date).AddSeconds($HealthTimeoutSeconds)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        $new.Refresh()
        if ($new.HasExited) { break }
        if (Test-Path -LiteralPath $HealthFile -PathType Leaf) {
            try {
                $health = Get-Content -LiteralPath $HealthFile -Raw | ConvertFrom-Json
                if ([int]$health.pid -eq $new.Id -and [string]$health.version -eq $ExpectedVersion) {
                    $healthy = $true
                    break
                }
            } catch {
                # A partially visible or malformed file is retried until the deadline; the
                # app writes it atomically, so the next read is complete.
            }
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $healthy) { throw "new Tidoc did not report healthy" }
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
    if ($new) { try { $new.Dispose() } catch {} }
    exit 0
} catch {
    if ($new -and -not $new.HasExited) {
        Stop-Process -Id $new.Id -Force -ErrorAction SilentlyContinue
        try { $new.WaitForExit(10000) | Out-Null } catch {}
    }
    $startedNew = [bool]$new
    $newStopped = -not $new -or $new.HasExited
    if ($new) { try { $new.Dispose() } catch {} }
    if ($movedOld -and (Test-Path -LiteralPath $backup)) {
        if (-not $newStopped) {
            # The replacement did not stop; leave both builds untouched instead of racing it.
            exit 24
        }
        # Never downgrade the program over data it can no longer read. Keep both apps and
        # show a database-free recovery window; do not restore a stale database backup.
        if (-not (Test-OldDataCompatibility $backup)) {
            try { Start-Tidoc $AppDir $false $true | Out-Null } catch {}
            exit 24
        }
        $parked = "$AppDir.failed-$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))"
        $parkedNew = $false
        try {
            if (Test-Path -LiteralPath $AppDir) {
                Rename-Item -LiteralPath $AppDir -NewName (Split-Path $parked -Leaf) -ErrorAction Stop
                $parkedNew = $true
            }
            Move-Item -LiteralPath $backup -Destination $AppDir -ErrorAction Stop
        } catch {
            # Put the new build back so the rejected install still leaves a runnable app.
            if ($parkedNew) {
                try { Rename-Item -LiteralPath $parked -NewName (Split-Path $AppDir -Leaf) -ErrorAction Stop } catch {}
            }
            try { Start-Tidoc $AppDir $false $true | Out-Null } catch {}
            exit 24
        }
        if ($parkedNew) { Remove-Item -LiteralPath $parked -Recurse -Force -ErrorAction SilentlyContinue }
        try { Start-Tidoc $AppDir $false | Out-Null } catch {}
    } elseif (Test-Path -LiteralPath $AppDir) {
        if ($startedNew) {
            # The backup disappeared after the replacement started; only the new build is left.
            try { Start-Tidoc $AppDir $false $true | Out-Null } catch {}
            exit 24
        }
        try { Start-Tidoc $AppDir $false | Out-Null } catch {}
    }
    exit 23
}
'''


MACOS_INSTALLER_SCRIPT = r'''#!/bin/sh
set -eu
APP_DIR="$1"
STAGED_DIR="$2"
WORK_DIR="$3"
EXPECTED_VERSION="$4"
HEALTH_FILE="$5"
OLD_PID="$6"
# Tests pass shorter values; the app always uses the defaults.
PROBE_TIMEOUT="${7:-15}"
HEALTH_TICKS="${8:-180}"
BACKUP_DIR="${APP_DIR}.old-$(date -u +%Y%m%d%H%M%S)"
PARKED_DIR="${APP_DIR}.failed-$(date -u +%Y%m%d%H%M%S)"
NEW_PID=""

# A background child that already exited still answers kill -0 until it is reaped.
process_alive() {
  pid="$1"
  kill -0 "$pid" 2>/dev/null || return 1
  state="$(ps -p "$pid" -o stat= 2>/dev/null)" || state=""
  case "$state" in
    Z*) return 1 ;;
  esac
  return 0
}

wait_for_exit() {
  pid="$1"
  ticks="$2"
  i=0
  while process_alive "$pid" && [ "$i" -lt "$ticks" ]; do
    sleep 0.25
    i=$((i + 1))
  done
  ! process_alive "$pid"
}

stop_process() {
  pid="$1"
  process_alive "$pid" || return 0
  kill -9 "$pid" 2>/dev/null || true
  wait_for_exit "$pid" 80 || true
  wait "$pid" 2>/dev/null || true
}

launch_app() {
  if ! open -n "$1" >/dev/null 2>&1; then
    "$1/Contents/MacOS/tidoc" >/dev/null 2>&1 </dev/null &
  fi
}

launch_recovery() {
  if ! open -n "$APP_DIR" --args --update-recovery >/dev/null 2>&1; then
    "$APP_DIR/Contents/MacOS/tidoc" --update-recovery >/dev/null 2>&1 </dev/null &
  fi
}

# Fail closed: only a clean exit 0 from the previous build allows a downgrade. An older
# build without this switch shows its own window instead of answering, so the deadline
# kills the probe and the newer program stays installed.
probe_old_app() {
  [ -x "$BACKUP_DIR/Contents/MacOS/tidoc" ] || return 1
  "$BACKUP_DIR/Contents/MacOS/tidoc" --check-data-compatibility >/dev/null 2>&1 </dev/null &
  probe_pid=$!
  if wait_for_exit "$probe_pid" "$((PROBE_TIMEOUT * 4))"; then
    if wait "$probe_pid"; then return 0; fi
    return 1
  fi
  stop_process "$probe_pid"
  return 1
}

rollback() {
  trap - EXIT HUP INT TERM
  if [ -n "$NEW_PID" ]; then
    stop_process "$NEW_PID"
    if [ ! -d "$BACKUP_DIR" ] || ! probe_old_app; then
      # Without the previous build there is nothing safe to restore; keep the new one.
      launch_recovery
      exit 24
    fi
  fi
  if [ -d "$BACKUP_DIR" ]; then
    if [ -e "$APP_DIR" ]; then
      # Park the failed build instead of deleting it, so a failed restore can be undone.
      if ! mv "$APP_DIR" "$PARKED_DIR"; then
        launch_recovery
        exit 24
      fi
    fi
    if ! mv "$BACKUP_DIR" "$APP_DIR"; then
      if [ -d "$PARKED_DIR" ]; then mv "$PARKED_DIR" "$APP_DIR" 2>/dev/null || true; fi
      launch_recovery
      exit 24
    fi
    rm -rf "$PARKED_DIR" 2>/dev/null || true
    launch_app "$APP_DIR"
  elif [ -d "$APP_DIR" ]; then
    launch_app "$APP_DIR"
  fi
  exit 23
}

i=0
while process_alive "$OLD_PID" && [ "$i" -lt 80 ]; do sleep 0.25; i=$((i + 1)); done
if process_alive "$OLD_PID"; then
  kill -9 "$OLD_PID" 2>/dev/null || true
  wait_for_exit "$OLD_PID" 80 || true   # The single-instance lock must be free before probing.
fi
# Install the traps before touching the install, and let rollback inspect the
# filesystem: a signal between the rename and the next statement must still restore.
trap 'exit 23' HUP INT TERM
trap rollback EXIT
mv "$APP_DIR" "$BACKUP_DIR"
mv "$STAGED_DIR" "$APP_DIR"
rm -f "$HEALTH_FILE"
"$APP_DIR/Contents/MacOS/tidoc" --update-health-file "$HEALTH_FILE" >/dev/null 2>&1 </dev/null &
NEW_PID=$!
i=0
while [ "$i" -lt "$HEALTH_TICKS" ]; do
  if ! process_alive "$NEW_PID"; then exit 23; fi
  if [ -f "$HEALTH_FILE" ] \
     && grep -Fq "\"pid\": $NEW_PID" "$HEALTH_FILE" 2>/dev/null \
     && grep -Fq "\"version\": \"$EXPECTED_VERSION\"" "$HEALTH_FILE" 2>/dev/null; then
    trap - EXIT HUP INT TERM
    rm -rf "$BACKUP_DIR" "$WORK_DIR" 2>/dev/null || true
    exit 0
  fi
  sleep 0.25
  i=$((i + 1))
done
exit 23
'''


@dataclass(frozen=True)
class DownloadResult:
    component: str
    version: str
    platform: str
    file_path: Path
    sha256: str
    size: int
    installed_path: Path | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "component": self.component,
            "version": self.version,
            "platform": self.platform,
            "file_path": str(self.file_path),
            "sha256": self.sha256,
            "size": self.size,
            "installed_path": str(self.installed_path) if self.installed_path else "",
        }


def current_platform() -> str:
    if sys.platform == "darwin":
        return "macos"
    if sys.platform.startswith("win"):
        return "windows"
    if sys.platform == "linux" and os.environ.get("TIDOC_LINUX_PACKAGE") == "appimage":
        return "linux-appimage"
    return "linux"


def parse_version(version: str) -> tuple[int, ...]:
    """解析简单 semver 的数字部分；预发布后缀（-beta.1）和构建信息被忽略。"""
    cleaned = version.strip().lstrip("v").split("+", 1)[0].split("-", 1)[0]
    nums = []
    for part in cleaned.split("."):
        digits = []
        for ch in part:
            if ch.isdigit():
                digits.append(ch)
            else:
                break
        nums.append(int("".join(digits) or "0"))
    return tuple(nums or [0])


def is_prerelease(version: str) -> bool:
    """0.1.39-beta.1 这类带预发布后缀的版本是测试版。"""
    return "-" in str(version).strip().lstrip("v").split("+", 1)[0]


def version_key(version: str) -> tuple:
    """按 semver 优先级排序：0.1.39-beta.1 < 0.1.39-beta.2 < 0.1.39 < 0.1.40-beta.1。"""
    core = parse_version(version)
    while len(core) > 1 and core[-1] == 0:
        core = core[:-1]
    text = str(version).strip().lstrip("v").split("+", 1)[0]
    if "-" not in text:
        return (core, 1, ())
    identifiers = []
    for part in text.split("-", 1)[1].split("."):
        # 数字标识符按数值比较，并且小于字母标识符。
        identifiers.append((0, int(part), "") if part.isascii() and part.isdigit() else (1, 0, part))
    return (core, 0, tuple(identifiers))


def version_gt(left: str, right: str) -> bool:
    return version_key(left) > version_key(right)


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


_DIGEST_CACHE: dict[str, tuple[tuple[int, int, int], str]] = {}
_DIGEST_CACHE_LOCK = threading.Lock()


def cached_sha256_file(path: str | Path) -> str:
    """SHA-256 of an installed executable, reused while its size and mtime are unchanged.

    Component status is read whenever settings or export dialogs open; rehashing
    tens of megabytes each time made those dialogs wait on disk reads.
    """
    path = Path(path)
    stat = path.stat()
    identity = (stat.st_size, stat.st_mtime_ns, stat.st_ino)
    key = str(path)
    with _DIGEST_CACHE_LOCK:
        cached = _DIGEST_CACHE.get(key)
    if cached and cached[0] == identity:
        return cached[1]
    digest = sha256_file(path)
    with _DIGEST_CACHE_LOCK:
        if len(_DIGEST_CACHE) >= 16:
            _DIGEST_CACHE.clear()
        _DIGEST_CACHE[key] = (identity, digest)
    return digest


def load_manifest(url: str = MANIFEST_URL, timeout: int = 12) -> dict[str, Any]:
    try:
        raw = _read_url(url, timeout)
    except (OSError, http.client.HTTPException, RuntimeError) as exc:
        # URLError 也是 OSError；读取中途的超时、连接重置、IncompleteRead 不是 URLError，
        # 统一成 RuntimeError，调用方（含测试版清单的回退）才能一致处理。
        raise RuntimeError(f"无法读取更新清单：{exc}") from exc
    try:
        return json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise RuntimeError("更新清单不是有效 JSON。") from exc


def load_update_manifest(channel: str = CHANNEL_STABLE, timeout: int = 12) -> dict[str, Any]:
    """读取更新清单。测试版通道同时读稳定版和测试版清单，每个组件取其中较新的一份。

    这样稳定版发布后，测试版用户会自然收到更高的正式版；测试版清单不存在或暂时读不到时，
    退回稳定版清单，不影响更新。"""
    if channel != CHANNEL_BETA:
        return load_manifest(MANIFEST_URL, timeout)
    # 两份清单同时读取，网络慢时等待时间不叠加。
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="tidoc-manifest") as pool:
        stable_job = pool.submit(load_manifest, MANIFEST_URL, timeout)
        beta_job = pool.submit(load_manifest, BETA_MANIFEST_URL, timeout)
    stable: dict[str, Any] | None
    stable_error: RuntimeError | None = None
    try:
        stable = stable_job.result()
    except RuntimeError as exc:
        stable, stable_error = None, exc
    try:
        beta: dict[str, Any] | None = beta_job.result()
    except RuntimeError:
        beta = None
    if beta is None and stable is None:
        raise stable_error or RuntimeError("无法读取更新清单。")
    if beta is None or stable is None:
        return stable or beta  # type: ignore[return-value]
    merged = dict(stable)
    components = dict(stable.get("components") or {})
    for name, candidate in (beta.get("components") or {}).items():
        if not isinstance(candidate, dict):
            continue
        current = components.get(name)
        if not isinstance(current, dict) or version_gt(str(candidate.get("latest") or ""), str(current.get("latest") or "")):
            components[name] = candidate
    merged["components"] = components
    merged["channel"] = CHANNEL_BETA
    return merged


def get_component(manifest: dict[str, Any], name: str) -> dict[str, Any]:
    components = manifest.get("components") or {}
    comp = components.get(name)
    if not isinstance(comp, dict):
        raise KeyError(f"更新清单缺少组件：{name}")
    return comp


def get_platform_asset(manifest: dict[str, Any], component: str, plat: str | None = None) -> dict[str, Any]:
    plat = plat or current_platform()
    comp = get_component(manifest, component)
    platforms = comp.get("platforms") or {}
    asset = platforms.get(plat)
    if not isinstance(asset, dict):
        raise KeyError(f"{component} 没有 {plat} 更新包。")
    out = dict(asset)
    out.setdefault("component", component)
    out.setdefault("version", comp.get("latest") or "")
    out.setdefault("platform", plat)
    out.setdefault("name", comp.get("name") or component)
    out.setdefault("notes", comp.get("notes") or [])
    out.setdefault("force_update", bool(comp.get("force_update")))
    return out


def installed_component_version(components_dir: str | Path, component: str, plat: str | None = None) -> str:
    """Return the installed version only when its recorded executable is usable."""
    info = installed_component_info(components_dir, component, plat)
    return info["version"] if info["valid"] else ""


def installed_component_info(
    components_dir: str | Path,
    component: str,
    plat: str | None = None,
) -> dict[str, Any]:
    """Inspect a component marker and verify the installed executable.

    A marker on its own is not proof of an installation: users may remove the
    version directory, security software may quarantine the executable, or a
    previous install may have stopped halfway through.
    """
    marker = _component_root(components_dir, component, plat) / "current.json"
    if not marker.exists():
        return {
            "marker_exists": False,
            "valid": False,
            "needs_repair": False,
            "version": "",
            "executable": "",
            "issue": "not_installed",
        }
    try:
        data = json.loads(marker.read_text("utf-8"))
    except (OSError, ValueError, UnicodeError):
        return {
            "marker_exists": True,
            "valid": False,
            "needs_repair": True,
            "version": "",
            "executable": "",
            "issue": "invalid_marker",
        }

    version = data.get("version") or ""
    executable_value = data.get("executable") or ""
    executable = Path(executable_value) if executable_value else None
    if not version or executable is None or not executable.is_file():
        return {
            "marker_exists": True,
            "valid": False,
            "needs_repair": True,
            "version": version,
            "executable": executable_value,
            "issue": "missing_executable",
        }

    expected_installed_hash = (data.get("installed_sha256") or "").lower()
    if expected_installed_hash:
        try:
            actual_installed_hash = cached_sha256_file(executable).lower()
        except OSError:
            actual_installed_hash = ""
        if actual_installed_hash != expected_installed_hash:
            return {
                "marker_exists": True,
                "valid": False,
                "needs_repair": True,
                "version": version,
                "executable": str(executable),
                "issue": "checksum_mismatch",
            }

    return {
        "marker_exists": True,
        "valid": True,
        "needs_repair": False,
        "version": version,
        "executable": str(executable),
        "issue": "",
    }


def downloaded_core_update_info(updates_dir: str | Path, plat: str | None = None) -> dict[str, Any]:
    marker = _core_update_marker(updates_dir, plat)
    if not marker.exists():
        return {}
    try:
        info = json.loads(marker.read_text("utf-8"))
    except (OSError, ValueError, UnicodeError):
        return {}
    file_value = str(info.get("file_path") or "")
    file_path = Path(file_value) if file_value else None
    if file_path is None or not file_path.is_file():
        return {}
    info["file_path"] = str(file_path)
    return info


def check_updates(
    components_dir: str | Path,
    manifest_url: str | None = None,
    plat: str | None = None,
    updates_dir: str | Path | None = None,
    channel: str = CHANNEL_STABLE,
) -> dict[str, Any]:
    plat = plat or current_platform()
    # 明确给出清单地址（测试、自定义源）时只读该清单；否则按通道读取。
    manifest = load_manifest(manifest_url) if manifest_url else load_update_manifest(channel)
    manifest_url = manifest_url or (BETA_MANIFEST_URL if channel == CHANNEL_BETA else MANIFEST_URL)
    result: dict[str, Any] = {
        "channel": channel,
        "manifest_url": manifest_url,
        "platform": plat,
        "current_core_version": CORE_VERSION,
        "updates": [],
        "components": manifest.get("components") or {},
    }
    for name in (COMPONENT_CORE, *INSTALLABLE_COMPONENTS):
        # Both Linux distributions ship the Python components with the core.
        if plat in {"linux", "linux-appimage"} and name != COMPONENT_CORE and os.environ.get("TIDOC_LINUX_PACKAGE"):
            continue
        manifest_missing = False
        try:
            asset = get_platform_asset(manifest, name, plat)
        except KeyError:
            if name == COMPONENT_CORE:
                continue
            if name != COMPONENT_OCR:
                continue
            # OCR 组件刚随本版本新增、线上 manifest 可能还未发布时，
            # 也在更新页显示一行，避免用户看不到入口。
            asset = {}
            manifest_missing = True
        latest = asset.get("version") or ""
        if name == COMPONENT_CORE:
            current = CORE_VERSION
            available = bool(latest and version_gt(latest, current))
            component_state: dict[str, Any] = {"current_version": current}
        else:
            component_state = component_update_state(components_dir, name, latest, plat)
            available = component_state["available"]
        downloaded: dict[str, Any] = {}
        if name == COMPONENT_CORE and updates_dir is not None:
            candidate = downloaded_core_update_info(updates_dir, plat)
            if candidate.get("version") == latest:
                downloaded = candidate
        result["updates"].append({
            "component": name,
            "name": asset.get("name") or (
                "OCR 识别组件" if name == COMPONENT_OCR
                else "打印导出组件" if name == COMPONENT_PRINT else name
            ),
            "installed_valid": True,
            "needs_repair": False,
            "install_issue": "",
            **component_state,
            "latest_version": latest,
            "available": available,
            "manifest_missing": manifest_missing,
            "downloaded": bool(downloaded),
            "downloaded_path": downloaded.get("file_path", ""),
            "state": "current" if not available else ("downloaded" if downloaded else "available"),
            "asset": asset,
        })
    return result


def component_update_state(
    components_dir: str | Path,
    component: str,
    latest: str,
    plat: str | None = None,
) -> dict[str, Any]:
    """本机安装状态与清单版本比较的结果；只读本地文件，不联网。

    检查更新和显示上次检查结果共用它，组件装好或被删掉后，旧结果也能立即反映本机状态。
    """
    info = installed_component_info(components_dir, component, plat)
    current = info["version"] if info["valid"] else ""
    return {
        "current_version": info.get("version", current),
        "available": bool(
            latest
            and (not current or version_gt(latest, current) or info.get("needs_repair", False))
        ),
        "installed_valid": info.get("valid", True),
        "needs_repair": info.get("needs_repair", False),
        "install_issue": info.get("issue", ""),
    }


def download_asset(
    asset: dict[str, Any],
    updates_dir: str | Path,
    timeout: int = 60,
) -> Path:
    url = asset.get("url")
    expected = (asset.get("sha256") or "").lower()
    if not url or not expected:
        raise ValueError("更新包缺少 url 或 sha256。")
    updates_dir = Path(updates_dir)
    updates_dir.mkdir(parents=True, exist_ok=True)
    filename = asset.get("filename") or url.rsplit("/", 1)[-1] or "update.bin"
    final = updates_dir / filename
    tmp_fd, tmp_name = tempfile.mkstemp(prefix=filename + ".", suffix=".part", dir=updates_dir)
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    try:
        _download_url(url, tmp_path, timeout)
        actual = sha256_file(tmp_path)
        if actual.lower() != expected:
            raise RuntimeError(f"SHA256 校验失败：期望 {expected}，实际 {actual}")
        if asset.get("platform") == "linux-appimage":
            tmp_path.chmod(0o700)
        tmp_path.replace(final)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()
    return final


def download_update(
    manifest: dict[str, Any],
    component: str,
    updates_dir: str | Path,
    plat: str | None = None,
) -> DownloadResult:
    asset = get_platform_asset(manifest, component, plat)
    path = download_asset(asset, updates_dir)
    if component == COMPONENT_CORE:
        _write_core_update_marker(updates_dir, asset, path)
    return DownloadResult(
        component=component,
        version=asset.get("version") or "",
        platform=asset.get("platform") or current_platform(),
        file_path=path,
        sha256=asset.get("sha256") or "",
        size=path.stat().st_size,
    )


def open_downloaded_core_update(updates_dir: str | Path, plat: str | None = None) -> dict[str, Any]:
    info = downloaded_core_update_info(updates_dir, plat)
    file_path = info.get("file_path")
    if not file_path:
        raise FileNotFoundError("没有已下载的核心更新包。")
    launch_core_update_package(file_path)
    return info


def launch_core_update_package(path: str | Path) -> None:
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"更新包不存在：{p}")
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(p)])
    elif sys.platform.startswith("win"):
        os.startfile(str(p))  # type: ignore[attr-defined]
    else:
        # Do not launch a second instance from the download cache.
        subprocess.Popen(["xdg-open", str(p.parent if p.suffix == ".AppImage" else p)])


def silent_core_update_supported(asset: dict[str, Any] | None = None) -> bool:
    """Whether this build can replace itself without showing an installer."""
    if not getattr(sys, "frozen", False) or current_platform() not in {"windows", "macos"}:
        return False
    if asset is not None and not isinstance(asset.get("auto_update"), dict):
        return False
    if current_platform() == "macos":
        try:
            if not os.access(installed_app_dir().parent, os.W_OK):
                return False
        except RuntimeError:
            return False
    return True


def installed_app_dir() -> Path:
    executable = Path(sys.executable).resolve()
    if sys.platform == "darwin":
        for parent in executable.parents:
            if parent.suffix.lower() == ".app":
                return parent
        raise RuntimeError("无法定位 Tidoc 应用包。")
    return executable.parent


def _safe_archive_member(
    member: zipfile.ZipInfo,
    root_name: str,
    *,
    allow_macos_metadata: bool = False,
) -> None:
    raw = member.filename.replace("\\", "/")
    if raw.startswith("/") or "//" in raw:
        raise ValueError(f"更新包包含不安全路径：{member.filename}")
    parts = PurePosixPath(raw.rstrip("/")).parts
    if not parts or any(part in {"", ".."} for part in parts):
        raise ValueError(f"更新包包含不安全路径：{member.filename}")
    # ditto --sequesterRsrc stores macOS extended attributes under __MACOSX.
    # Accept only metadata tied to the one expected application root.
    expected_root = parts[0] == root_name
    expected_macos_metadata = (
        allow_macos_metadata
        and parts[0] == "__MACOSX"
        and (len(parts) == 1 or parts[1] in {root_name, f"._{root_name}"})
    )
    if not expected_root and not expected_macos_metadata:
        raise ValueError(f"更新包包含不安全路径：{member.filename}")


def extract_core_update_archive(
    archive_path: str | Path,
    destination: str | Path,
    *,
    root_name: str,
    plat: str | None = None,
) -> Path:
    """Validate and extract a one-root core update archive."""
    plat = plat or current_platform()
    archive_path = Path(archive_path)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive_path) as archive:
        for member in archive.infolist():
            _safe_archive_member(
                member,
                root_name,
                allow_macos_metadata=plat == "macos",
            )
        if plat == "macos" and Path("/usr/bin/ditto").exists():
            proc = subprocess.run(
                ["/usr/bin/ditto", "-x", "-k", str(archive_path), str(destination)],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode:
                raise RuntimeError(proc.stderr.strip() or "无法解压更新包。")
        else:
            archive.extractall(destination)
    staged = destination / root_name
    required = staged / CORE_APP_NAMES.get(plat, "")
    if plat == "macos":
        required = staged / "Contents" / "MacOS" / "tidoc"
    if not required.is_file():
        raise ValueError(f"更新包缺少 {required.name}。")
    if plat != "windows":
        required.chmod(required.stat().st_mode | 0o755)
    return staged


def launch_silent_core_update(
    stage_dir: str | Path,
    work_dir: str | Path,
    expected_version: str,
    *,
    app_dir: str | Path | None = None,
    current_pid: int | None = None,
) -> Path:
    """Hand a verified staged app to a detached platform helper."""
    if not silent_core_update_supported():
        raise RuntimeError("当前运行方式不支持静默更新，请使用安装包更新。")
    app = Path(app_dir).resolve() if app_dir else installed_app_dir()
    stage = Path(stage_dir).resolve()
    work = Path(work_dir).resolve()
    if not app.is_absolute() or not stage.is_absolute() or not work.is_absolute():
        raise ValueError("更新路径必须是绝对路径。")
    expected_name = "tidoc.exe" if current_platform() == "windows" else "tidoc"
    expected_path = stage / expected_name
    if current_platform() == "macos":
        expected_path = stage / "Contents" / "MacOS" / expected_name
    if not expected_path.is_file():
        raise FileNotFoundError("已下载的更新目录不完整，请重新下载。")

    health_file = work / "update-health.json"
    if current_platform() == "windows":
        script = work / "install-helper.ps1"
        script.write_text(WINDOWS_INSTALLER_SCRIPT, "utf-8")
        powershell = Path(os.environ.get("SystemRoot") or r"C:\Windows") / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
        command = [
            str(powershell), "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden",
            "-ExecutionPolicy", "Bypass", "-File", str(script),
            "-AppDir", str(app), "-StagedDir", str(stage), "-WorkDir", str(work),
            "-ExpectedVersion", expected_version, "-HealthFile", str(health_file),
            "-OldPid", str(current_pid or os.getpid()),
        ]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, close_fds=True, cwd=str(work.parent),
            creationflags=flags,
        )
    else:
        script = work / "install-helper.sh"
        script.write_text(MACOS_INSTALLER_SCRIPT, "utf-8")
        script.chmod(0o700)
        subprocess.Popen(
            [str(script), str(app), str(stage), str(work), expected_version,
             str(health_file), str(current_pid or os.getpid())],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            close_fds=True, cwd=str(work.parent), start_new_session=True,
        )
    return script


class CoreUpdateManager:
    """Background download, verification and staging for a clean restart update."""

    def __init__(self, updates_dir: str | Path):
        self.updates_dir = Path(updates_dir)
        self._lock = threading.RLock()
        self._thread: threading.Thread | None = None
        # 用户在下载过程中退出了测试版通道：这次下载完成后丢弃，不再提示安装。
        self._discard_when_done = False
        self._state: dict[str, Any] = {
            "state": "idle", "version": "", "progress": 0.0,
            "downloaded_bytes": 0, "total_bytes": 0, "speed_bps": 0.0,
            "stage": "", "download_mode": "", "stage_dir": "", "file_path": "", "error": "",
            "install_supported": silent_core_update_supported(),
        }
        self._restore_ready_state()

    def discard_prerelease(self) -> dict[str, Any]:
        """退出测试版通道后，丢掉已下载但还没安装的测试版更新包。

        已经开始安装的撤不回；正在下载的让它下载完时自行丢弃。"""
        with self._lock:
            state = self._state.get("state")
            version = str(self._state.get("version") or "")
            if state == "installing":
                return dict(self._state)
            if state == "downloading":
                self._discard_when_done = is_prerelease(version)
                return dict(self._state)
        info = downloaded_core_update_info(self.updates_dir)
        if is_prerelease(str(info.get("version") or "")):
            self._remove_download(info)
        with self._lock:
            if is_prerelease(str(self._state.get("version") or "")):
                self._reset_idle()
            return dict(self._state)

    def _reset_idle(self) -> None:
        self._state.update({
            "state": "idle", "version": "", "progress": 0.0,
            "downloaded_bytes": 0, "total_bytes": 0, "speed_bps": 0.0,
            "stage": "", "download_mode": "", "stage_dir": "", "file_path": "", "error": "",
        })

    def _remove_download(self, info: dict[str, Any]) -> None:
        try:
            _core_update_marker(self.updates_dir).unlink()
        except OSError:
            pass
        file_value = str(info.get("file_path") or "")
        if not file_value:
            return
        folder = Path(file_value).parent
        try:
            inside = folder.resolve().is_relative_to(self.updates_dir.resolve())
        except OSError:
            inside = False
        if inside and folder.resolve() != self.updates_dir.resolve():
            shutil.rmtree(folder, ignore_errors=True)

    def _restore_ready_state(self) -> None:
        info = downloaded_core_update_info(self.updates_dir)
        version = str(info.get("version") or "")
        stage_value = str(info.get("stage_dir") or "")
        stage = Path(stage_value) if stage_value else None
        if version and not version_gt(version, CORE_VERSION):
            try:
                _core_update_marker(self.updates_dir).unlink()
            except OSError:
                pass
            return
        if version and stage and stage.is_dir() and info.get("package_kind") == "silent":
            self._state.update({
                "state": "ready", "version": version, "progress": 1.0,
                "downloaded_bytes": int(info.get("size") or 0),
                "total_bytes": int(info.get("size") or 0),
                "stage": "ready", "download_mode": "", "stage_dir": str(stage),
                "file_path": str(info.get("file_path") or ""),
            })

    def status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def start(self, asset: dict[str, Any]) -> dict[str, Any]:
        auto_asset = asset.get("auto_update") or {}
        version = str(asset.get("version") or auto_asset.get("version") or "")
        if not isinstance(auto_asset, dict) or not auto_asset.get("url"):
            raise RuntimeError("此版本没有适用于本机的一键更新包。")
        if not silent_core_update_supported(asset):
            raise RuntimeError("当前运行方式不支持一键更新，请使用安装包更新。")
        if not version_gt(version, CORE_VERSION):
            raise RuntimeError("当前已是最新版本。")
        with self._lock:
            if self._thread and self._thread.is_alive():
                return self.status()
            if self._state.get("state") == "ready" and self._state.get("version") == version:
                return self.status()
            self._discard_when_done = False
            self._state.update({
                "state": "downloading", "version": version, "progress": 0.0,
                "downloaded_bytes": 0, "total_bytes": int(auto_asset.get("size") or 0),
                "speed_bps": 0.0, "stage": "download", "download_mode": "starting", "stage_dir": "",
                "file_path": "", "error": "", "install_supported": True,
            })
            self._thread = threading.Thread(
                target=self._download_worker,
                args=(dict(auto_asset), version),
                name="tidoc-core-update-download",
                daemon=True,
            )
            self._thread.start()
        return self.status()

    def _set(self, **changes: Any) -> None:
        with self._lock:
            self._state.update(changes)

    def _download_worker(self, asset: dict[str, Any], version: str) -> None:
        try:
            root = self.updates_dir / COMPONENT_CORE / current_platform() / version
            root.mkdir(parents=True, exist_ok=True)
            filename = str(asset.get("filename") or "tidoc-update.zip")
            archive = root / filename
            partial = archive.with_suffix(archive.suffix + ".part")

            def on_progress(done: int, total: int, speed_bps: float) -> None:
                expected_total = total or int(asset.get("size") or 0)
                self._set(
                    progress=min(1.0, done / expected_total) if expected_total else 0.0,
                    downloaded_bytes=done,
                    total_bytes=expected_total,
                    speed_bps=speed_bps,
                )

            expected = str(asset.get("sha256") or "").lower()
            downloaded_path = partial
            cached_hash = ""
            if archive.is_file() and expected:
                self._set(stage="verify")
                cached_hash = sha256_file(archive).lower()
            if cached_hash and cached_hash == expected:
                downloaded_path = archive
                size = archive.stat().st_size
                on_progress(size, int(asset.get("size") or size), 0.0)
            else:
                if archive.exists():
                    archive.unlink()
                self._set(stage="download")
                _download_core_archive(
                    str(asset.get("url") or ""),
                    partial,
                    int(asset.get("size") or 0),
                    180,
                    on_progress,
                    mode_changed=lambda mode: self._set(download_mode=mode),
                )
            self._set(stage="verify")
            actual = cached_hash if downloaded_path == archive else sha256_file(downloaded_path).lower()
            if not expected or actual != expected:
                if downloaded_path == partial:
                    try:
                        partial.unlink()
                    except FileNotFoundError:
                        pass
                _remove_segment_files(partial, WINDOWS_DOWNLOAD_PARTS)
                raise RuntimeError("更新包完整性校验失败。")
            if downloaded_path == partial:
                partial.replace(archive)
            with self._lock:
                discard = self._discard_when_done
                self._discard_when_done = False
            if discard:
                self._remove_download({"file_path": str(archive)})
                with self._lock:
                    self._reset_idle()
                return
            self._set(stage="extract")
            extract_root = root / "staged"
            if extract_root.exists():
                shutil.rmtree(extract_root)
            staged = extract_core_update_archive(
                archive, extract_root,
                root_name=str(asset.get("root_name") or ("tidoc.app" if current_platform() == "macos" else "tidoc")),
            )
            info = {
                "component": COMPONENT_CORE, "version": version,
                "platform": current_platform(), "file_path": str(archive),
                "stage_dir": str(staged), "package_kind": "silent",
                "sha256": actual, "size": archive.stat().st_size,
            }
            marker = _core_update_marker(self.updates_dir)
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text(json.dumps(info, ensure_ascii=False, indent=2), "utf-8")
            self._set(
                state="ready", progress=1.0, downloaded_bytes=info["size"],
                total_bytes=info["size"], speed_bps=0.0, stage="ready", download_mode="",
                stage_dir=str(staged), file_path=str(archive), error="",
            )
        except Exception as exc:
            self._set(state="failed", speed_bps=0.0, stage="", download_mode="", error=str(exc))
        finally:
            with self._lock:
                self._thread = None

    def install(self) -> dict[str, Any]:
        with self._lock:
            state = dict(self._state)
        if state.get("state") != "ready":
            raise RuntimeError("更新包尚未准备好。")
        stage = Path(str(state.get("stage_dir") or ""))
        launch_silent_core_update(
            stage, stage.parents[1], str(state.get("version") or ""),
            current_pid=os.getpid(),
        )
        self._set(state="installing", stage="install")
        return self.status()


def install_print_component(
    manifest: dict[str, Any],
    components_dir: str | Path,
    updates_dir: str | Path,
    plat: str | None = None,
) -> DownloadResult:
    return install_component(manifest, components_dir, updates_dir, COMPONENT_PRINT, plat)


def install_ocr_component(
    manifest: dict[str, Any],
    components_dir: str | Path,
    updates_dir: str | Path,
    plat: str | None = None,
) -> DownloadResult:
    return install_component(manifest, components_dir, updates_dir, COMPONENT_OCR, plat)


def install_component(
    manifest: dict[str, Any],
    components_dir: str | Path,
    updates_dir: str | Path,
    component: str,
    plat: str | None = None,
    downloaded: Path | None = None,
) -> DownloadResult:
    """下载、校验并安装一个可选组件（打印导出 / OCR 识别共用）。

    已用 download_asset 下载好的安装包可经 downloaded 传入，此时只做解压和登记。
    """
    asset = get_platform_asset(manifest, component, plat)
    if downloaded is None:
        downloaded = download_asset(asset, updates_dir)
    install_dir = _component_version_dir(
        components_dir, component, asset.get("version") or "unknown", asset.get("platform") or current_platform()
    )
    if install_dir.exists():
        shutil.rmtree(install_dir)
    install_dir.mkdir(parents=True, exist_ok=True)

    fmt = asset.get("format") or downloaded.suffix.lower().lstrip(".")
    if fmt == "zip":
        with zipfile.ZipFile(downloaded) as zf:
            zf.extractall(install_dir)
    else:
        target = install_dir / (asset.get("executable_name") or downloaded.name)
        shutil.copy2(downloaded, target)
        if asset.get("platform") != "windows":
            target.chmod(target.stat().st_mode | 0o755)

    executable = _find_executable(install_dir, asset)
    if not executable:
        raise RuntimeError("组件已下载，但没有找到可执行文件。")
    if asset.get("platform") != "windows":
        executable.chmod(executable.stat().st_mode | 0o755)

    marker = {
        "component": component,
        "version": asset.get("version") or "",
        "platform": asset.get("platform") or current_platform(),
        "executable": str(executable),
        "source": asset.get("url") or "",
        "sha256": asset.get("sha256") or "",
        "installed_sha256": sha256_file(executable),
    }
    marker_path = _component_root(components_dir, component, asset.get("platform")).joinpath("current.json")
    marker_path.parent.mkdir(parents=True, exist_ok=True)
    marker_path.write_text(json.dumps(marker, ensure_ascii=False, indent=2), "utf-8")
    _prune_old_component_versions(
        components_dir, component, marker["platform"], install_dir.name
    )
    return DownloadResult(
        component=component,
        version=marker["version"],
        platform=marker["platform"],
        file_path=downloaded,
        sha256=marker["sha256"],
        size=downloaded.stat().st_size,
        installed_path=executable,
    )


def _component_root(components_dir: str | Path, component: str, plat: str | None = None) -> Path:
    return Path(components_dir) / component / (plat or current_platform())


def _component_version_dir(components_dir: str | Path, component: str, version: str, plat: str) -> Path:
    return _component_root(components_dir, component, plat) / version


def _prune_old_component_versions(
    components_dir: str | Path, component: str, plat: str, keep_version: str
) -> None:
    """安装成功后清掉同平台其他版本目录，避免历史版本随更新无限累积占磁盘。

    清理尽力而为：个别目录删不掉（如正被占用）时忽略，不影响安装结果；
    残留目录等下次安装再试。
    """
    if not keep_version:
        # 安装目录 fallback 是 unknown/，空 keep 对不上，继续会把刚装上的目录删掉。
        return
    root = _component_root(components_dir, component, plat)
    if not root.is_dir():
        return
    for child in root.iterdir():
        if child.name == keep_version or not child.is_dir():
            continue
        shutil.rmtree(child, ignore_errors=True)


def _core_update_marker(updates_dir: str | Path, plat: str | None = None) -> Path:
    return Path(updates_dir) / COMPONENT_CORE / (plat or current_platform()) / "current.json"


def _write_core_update_marker(updates_dir: str | Path, asset: dict[str, Any], file_path: Path) -> None:
    marker = _core_update_marker(updates_dir, asset.get("platform"))
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(json.dumps({
        "component": COMPONENT_CORE,
        "version": asset.get("version") or "",
        "platform": asset.get("platform") or current_platform(),
        "file_path": str(file_path),
        "filename": file_path.name,
        "source": asset.get("url") or "",
        "sha256": asset.get("sha256") or "",
    }, ensure_ascii=False, indent=2), "utf-8")


def _find_executable(root: Path, asset: dict[str, Any]) -> Path | None:
    preferred = asset.get("executable_name")
    if preferred:
        matches = list(root.rglob(preferred))
        if matches:
            return matches[0]
    suffix = ".exe" if asset.get("platform") == "windows" else ""
    for path in root.rglob("*"):
        if path.is_file() and (suffix and path.name.endswith(suffix) or not suffix and os.access(path, os.X_OK)):
            return path
    files = [p for p in root.rglob("*") if p.is_file()]
    return files[0] if len(files) == 1 else None


def _read_url(url: str, timeout: int) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.URLError as exc:
        if _is_certificate_error(exc):
            return _read_url_with_system_trust(url, timeout, exc)
        raise


def _download_core_archive(
    url: str,
    out_path: Path,
    total_size: int,
    timeout: int,
    progress=None,
    mode_changed=None,
) -> None:
    """Download a core archive with Windows acceleration and safe fallback."""
    scheme = urllib.parse.urlparse(url).scheme.lower()
    use_segments = (
        current_platform() == "windows"
        and scheme in {"http", "https"}
        and total_size >= SEGMENTED_DOWNLOAD_MIN_BYTES
    )
    if use_segments:
        if mode_changed:
            mode_changed("segmented")
        try:
            _download_url_segmented(
                url,
                out_path,
                total_size,
                timeout,
                progress,
                part_count=WINDOWS_DOWNLOAD_PARTS,
            )
            return
        except Exception as segmented_error:  # noqa: BLE001 - safe single-stream fallback
            _prepare_linear_partial(out_path, total_size, WINDOWS_DOWNLOAD_PARTS)
            if mode_changed:
                mode_changed("single")
            try:
                _download_url_resumable(url, out_path, total_size, timeout, progress)
            except Exception as single_error:
                raise RuntimeError(
                    "加速下载和普通下载均未完成："
                    f"{single_error}（加速连接：{segmented_error}）"
                ) from single_error
            _remove_segment_files(out_path, WINDOWS_DOWNLOAD_PARTS)
            return

    if mode_changed:
        mode_changed("single")
    _download_url_resumable(url, out_path, total_size, timeout, progress)


def _download_url_segmented(
    url: str,
    out_path: Path,
    total_size: int,
    timeout: int,
    progress=None,
    *,
    part_count: int = WINDOWS_DOWNLOAD_PARTS,
) -> None:
    """Download fixed byte ranges in parallel and keep each range resumable."""
    if total_size <= 0 or part_count < 2:
        raise SegmentedDownloadUnavailable("更新服务器没有提供可分段的文件大小。")
    ranges = _segment_ranges(total_size, part_count)
    paths = _segment_paths(out_path, part_count)
    existing = []
    for path, (start, end) in zip(paths, ranges):
        expected = end - start + 1
        size = path.stat().st_size if path.is_file() else 0
        if size > expected:
            path.unlink()
            size = 0
        existing.append(size)
    if (
        any(size < end - start + 1 for size, (start, end) in zip(existing, ranges))
        and not any(existing)
        and not _server_supports_ranges(url, total_size, timeout)
    ):
        raise SegmentedDownloadUnavailable("更新服务器暂不支持分段下载。")

    progress_lock = threading.Lock()
    stop_event = threading.Event()
    done_by_part = list(existing)
    resumed_bytes = sum(existing)
    started = time.monotonic()

    def report() -> None:
        if not progress:
            return
        done = sum(done_by_part)
        elapsed = max(time.monotonic() - started, 0.001)
        progress(done, total_size, max(0, done - resumed_bytes) / elapsed)

    def download_part(index: int) -> None:
        part_path = paths[index]
        range_start, range_end = ranges[index]
        have = done_by_part[index]
        request_start = range_start + have
        if request_start > range_end:
            return
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Encoding": "identity",
                "Range": f"bytes={request_start}-{range_end}",
            },
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if not _valid_range_response(resp, request_start, range_end, total_size):
                raise SegmentedDownloadUnavailable("更新服务器返回了不完整的分段响应。")
            with part_path.open("ab" if have else "wb") as out:
                while not stop_event.is_set():
                    chunk = resp.read(DOWNLOAD_CHUNK_BYTES)
                    if not chunk:
                        break
                    out.write(chunk)
                    with progress_lock:
                        done_by_part[index] += len(chunk)
                        report()
        expected_part_size = range_end - range_start + 1
        if part_path.stat().st_size != expected_part_size:
            raise RuntimeError("更新包分段下载不完整。")

    report()
    first_error: Exception | None = None
    with ThreadPoolExecutor(max_workers=part_count, thread_name_prefix="tidoc-update") as pool:
        futures = [pool.submit(download_part, index) for index in range(part_count)]
        for future in as_completed(futures):
            try:
                future.result()
            except Exception as exc:  # noqa: BLE001 - fallback handles all worker failures
                if first_error is None:
                    first_error = exc
                    stop_event.set()
    if first_error is not None:
        raise first_error

    with out_path.open("wb") as out:
        for part_path in paths:
            with part_path.open("rb") as part:
                shutil.copyfileobj(part, out, DOWNLOAD_CHUNK_BYTES)
    if out_path.stat().st_size != total_size:
        raise RuntimeError("更新包合并后的大小不正确。")
    _remove_segment_files(out_path, part_count)
    if progress:
        elapsed = max(time.monotonic() - started, 0.001)
        progress(total_size, total_size, max(0, total_size - resumed_bytes) / elapsed)


def _download_url_resumable(
    url: str,
    out_path: Path,
    total_size: int,
    timeout: int,
    progress=None,
) -> None:
    """Continue a linear partial download when the server accepts Range."""
    existing = out_path.stat().st_size if out_path.is_file() else 0
    if total_size and existing > total_size:
        out_path.unlink()
        existing = 0
    if total_size and existing == total_size:
        if progress:
            progress(existing, total_size, 0.0)
        return

    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "identity"}
    if existing:
        headers["Range"] = f"bytes={existing}-"
    req = urllib.request.Request(url, headers=headers)
    started = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            append = bool(existing and _response_status(resp) == 206)
            if append and not _content_range_starts_at(resp, existing):
                append = False
            base = existing if append else 0
            response_total = _response_total_size(resp, base)
            expected_total = total_size or response_total
            read_chunk = getattr(resp, "read1", resp.read)
            with out_path.open("ab" if append else "wb") as out:
                done = base
                while True:
                    chunk = read_chunk(DOWNLOAD_CHUNK_BYTES)
                    if not chunk:
                        break
                    out.write(chunk)
                    done += len(chunk)
                    if progress:
                        elapsed = max(time.monotonic() - started, 0.001)
                        progress(done, expected_total, max(0, done - base) / elapsed)
    except urllib.error.URLError as exc:
        if _is_certificate_error(exc):
            _download_url_with_system_trust(
                url, out_path, timeout, exc, progress=progress, total_size=total_size,
            )
        else:
            raise
    final_size = out_path.stat().st_size
    if total_size and final_size != total_size:
        raise RuntimeError(f"更新包下载不完整：应为 {total_size} 字节，实际为 {final_size} 字节。")


def _server_supports_ranges(url: str, total_size: int, timeout: int) -> bool:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept-Encoding": "identity",
            "Range": "bytes=0-0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return _valid_range_response(resp, 0, 0, total_size) and len(resp.read(2)) == 1
    except (OSError, urllib.error.URLError):
        return False


def _response_status(response) -> int:
    status = getattr(response, "status", None)
    if status is None:
        try:
            status = response.getcode()
        except AttributeError:
            status = 0
    return int(status or 0)


def _content_range(response) -> tuple[int, int, int] | None:
    value = str(response.headers.get("Content-Range") or "")
    match = re.fullmatch(r"bytes\s+(\d+)-(\d+)/(\d+)", value, flags=re.IGNORECASE)
    return tuple(map(int, match.groups())) if match else None


def _valid_range_response(response, start: int, end: int, total: int) -> bool:
    parsed = _content_range(response)
    return _response_status(response) == 206 and parsed == (start, end, total)


def _content_range_starts_at(response, start: int) -> bool:
    parsed = _content_range(response)
    return bool(parsed and parsed[0] == start)


def _response_total_size(response, base: int = 0) -> int:
    parsed = _content_range(response)
    if parsed:
        return parsed[2]
    return base + int(response.headers.get("Content-Length") or 0)


def _segment_ranges(total_size: int, part_count: int) -> list[tuple[int, int]]:
    return [
        (total_size * index // part_count, total_size * (index + 1) // part_count - 1)
        for index in range(part_count)
    ]


def _segment_paths(out_path: Path, part_count: int) -> list[Path]:
    return [out_path.with_name(f"{out_path.name}.{index}") for index in range(part_count)]


def _prepare_linear_partial(out_path: Path, total_size: int, part_count: int) -> None:
    """Reuse the contiguous prefix of failed range downloads for single-stream fallback."""
    ranges = _segment_ranges(total_size, part_count)
    paths = _segment_paths(out_path, part_count)
    prefix: list[Path] = []
    prefix_size = 0
    for part_path, (start, end) in zip(paths, ranges):
        if not part_path.is_file():
            break
        size = min(part_path.stat().st_size, end - start + 1)
        if not size:
            break
        prefix.append(part_path)
        prefix_size += size
        if size != end - start + 1:
            break
    existing = out_path.stat().st_size if out_path.is_file() else 0
    if existing <= total_size and existing >= prefix_size:
        return
    with out_path.open("wb") as out:
        for part_path, (start, end) in zip(prefix, ranges):
            remaining = min(part_path.stat().st_size, end - start + 1)
            with part_path.open("rb") as part:
                while remaining:
                    chunk = part.read(min(DOWNLOAD_CHUNK_BYTES, remaining))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)


def _remove_segment_files(out_path: Path, part_count: int) -> None:
    for path in _segment_paths(out_path, part_count):
        try:
            path.unlink()
        except FileNotFoundError:
            pass


def _download_url(url: str, out_path: Path, timeout: int, progress=None) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, out_path.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            done = 0
            started = time.monotonic()
            read_chunk = getattr(resp, "read1", resp.read)
            while True:
                chunk = read_chunk(DOWNLOAD_CHUNK_BYTES)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                if progress:
                    elapsed = max(time.monotonic() - started, 0.001)
                    progress(done, total, done / elapsed)
    except urllib.error.URLError as exc:
        if _is_certificate_error(exc):
            _download_url_with_system_trust(url, out_path, timeout, exc, progress=progress)
            return
        raise


def _is_certificate_error(exc: BaseException) -> bool:
    current: BaseException | None = exc
    while current:
        if isinstance(current, ssl.SSLCertVerificationError):
            return True
        if isinstance(current, ssl.SSLError) and "CERTIFICATE_VERIFY_FAILED" in str(current):
            return True
        reason = getattr(current, "reason", None)
        if isinstance(reason, BaseException):
            current = reason
            continue
        return "CERTIFICATE_VERIFY_FAILED" in str(current)
    return False


def _read_url_with_system_trust(url: str, timeout: int, original: BaseException) -> bytes:
    if sys.platform == "darwin":
        cmd = _curl_command(url, timeout)
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout + 5, check=False)
        except Exception as exc:
            raise RuntimeError(_cert_fallback_message(original, exc)) from exc
        if proc.returncode == 0:
            return proc.stdout
        err = (proc.stderr or b"").decode("utf-8", errors="ignore").strip()
        raise RuntimeError(_cert_fallback_message(original, err or f"curl exit {proc.returncode}"))
    raise original


def _download_url_with_system_trust(
    url: str,
    out_path: Path,
    timeout: int,
    original: BaseException,
    *,
    progress=None,
    total_size: int = 0,
) -> None:
    if sys.platform == "darwin":
        # Stream curl's body instead of waiting for it to write the whole file.
        # Keep stderr off a pipe so an error response cannot block the download.
        cmd = _curl_command(url, timeout) + ["--output", "-"]
        started = time.monotonic()
        done = 0
        with tempfile.TemporaryFile() as stderr:
            try:
                with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=stderr) as proc:
                    try:
                        with out_path.open("wb") as out:
                            while chunk := proc.stdout.read1(64 * 1024):
                                out.write(chunk)
                                done += len(chunk)
                                if progress:
                                    elapsed = max(time.monotonic() - started, 0.001)
                                    progress(done, total_size, done / elapsed)
                        proc.wait(timeout=timeout + 5)
                    except BaseException:
                        proc.kill()
                        proc.wait()
                        raise
            except Exception as exc:
                raise RuntimeError(_cert_fallback_message(original, exc)) from exc
            if proc.returncode == 0:
                if progress:
                    elapsed = max(time.monotonic() - started, 0.001)
                    progress(done, total_size or done, done / elapsed)
                return
            stderr.seek(0)
            err = stderr.read().decode("utf-8", errors="ignore").strip()
        raise RuntimeError(_cert_fallback_message(original, err or f"curl exit {proc.returncode}"))
    raise original


def _curl_command(url: str, timeout: int) -> list[str]:
    curl = "/usr/bin/curl" if Path("/usr/bin/curl").exists() else "curl"
    return [
        curl,
        "--fail",
        "--location",
        "--silent",
        "--show-error",
        "--max-time",
        str(timeout),
        "--user-agent",
        USER_AGENT,
        url,
    ]


def _cert_fallback_message(original: BaseException, fallback_error: object) -> str:
    return (
        "证书校验失败，已尝试使用系统信任链重新连接但仍失败。"
        f"原始错误：{original}；系统下载错误：{fallback_error}"
    )
