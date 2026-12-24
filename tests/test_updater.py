import hashlib
import http.server
import io
import json
import shutil
import ssl
import threading
import urllib.error
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from tidoc.services.updater import (
    WINDOWS_INSTALLER_SCRIPT,
    CoreUpdateManager,
    _download_core_archive,
    _download_url_resumable,
    _download_url_segmented,
    _prepare_linear_partial,
    _prune_old_component_versions,
    _segment_paths,
    check_updates,
    download_update,
    downloaded_core_update_info,
    extract_core_update_archive,
    install_print_component,
    installed_component_info,
    installed_component_version,
    load_manifest,
    open_downloaded_core_update,
    parse_version,
    sha256_file,
    version_gt,
)


class _MemoryResponse:
    def __init__(self, data: bytes, *, status: int = 200, headers: dict | None = None):
        self._stream = io.BytesIO(data)
        self.status = status
        self.headers = headers or {}

    def read(self, size: int = -1) -> bytes:
        return self._stream.read(size)

    def getcode(self) -> int:
        return self.status

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def _range_urlopen(payload: bytes, calls: list[str]):
    def open_request(request, timeout):
        range_value = request.get_header("Range") or ""
        calls.append(range_value)
        if not range_value:
            return _MemoryResponse(
                payload,
                headers={"Content-Length": str(len(payload))},
            )
        spec = range_value.removeprefix("bytes=")
        start_text, end_text = spec.split("-", 1)
        start = int(start_text)
        end = int(end_text) if end_text else len(payload) - 1
        return _MemoryResponse(
            payload[start:end + 1],
            status=206,
            headers={
                "Content-Length": str(end - start + 1),
                "Content-Range": f"bytes {start}-{end}/{len(payload)}",
            },
        )

    return open_request


def test_version_compare():
    assert parse_version("v1.2.3") == (1, 2, 3)
    assert version_gt("0.1.1", "0.1.0")
    assert version_gt("0.2.0", "0.1.9")
    assert not version_gt("0.1.0", "0.1.0")


def test_segmented_download_resumes_parts_and_merges_in_order(monkeypatch, tmp_path):
    from tidoc.services import updater

    payload = bytes(range(64))
    output = tmp_path / "update.zip.part"
    parts = _segment_paths(output, 4)
    parts[0].write_bytes(payload[:5])
    calls = []
    progress = []
    monkeypatch.setattr(updater.urllib.request, "urlopen", _range_urlopen(payload, calls))

    _download_url_segmented(
        "https://example.com/update.zip",
        output,
        len(payload),
        30,
        lambda done, total, speed: progress.append((done, total, speed)),
        part_count=4,
    )

    assert output.read_bytes() == payload
    assert "bytes=5-15" in calls
    assert progress[-1][0:2] == (len(payload), len(payload))
    assert not any(path.exists() for path in parts)


def test_linear_download_resumes_existing_prefix(monkeypatch, tmp_path):
    from tidoc.services import updater

    payload = b"a resumable update payload"
    output = tmp_path / "update.zip.part"
    output.write_bytes(payload[:9])
    calls = []
    monkeypatch.setattr(updater.urllib.request, "urlopen", _range_urlopen(payload, calls))

    _download_url_resumable(
        "https://example.com/update.zip", output, len(payload), 30
    )

    assert output.read_bytes() == payload
    assert calls == ["bytes=9-"]


@pytest.mark.parametrize("resumable", [False, True])
@pytest.mark.parametrize("system_trust", [False, True])
def test_download_reports_progress_before_the_server_finishes(monkeypatch, tmp_path, resumable, system_trust):
    from tidoc.services import updater

    if system_trust and not shutil.which("curl"):
        pytest.skip("需要 curl 验证系统下载的实时进度")
    payload = b"x" * (256 * 1024)
    received_progress = threading.Event()
    server_observed_progress = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload[:64 * 1024])
            self.wfile.flush()
            # The server holds back the rest until the client reports progress.
            server_observed_progress.append(received_progress.wait(3))
            self.wfile.write(payload[64 * 1024:])

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    failure = urllib.error.URLError(ssl.SSLCertVerificationError("CERTIFICATE_VERIFY_FAILED"))
    if system_trust:
        monkeypatch.setattr(updater.sys, "platform", "darwin")
        monkeypatch.setattr(updater.urllib.request, "urlopen", lambda *_a, **_kw: (_ for _ in ()).throw(failure))
    output = tmp_path / "update.zip.part"
    progress = []

    def report(done, total, speed):
        progress.append((done, total, speed))
        if 0 < done < len(payload):
            received_progress.set()

    try:
        url = f"http://127.0.0.1:{server.server_port}/update.zip"
        if resumable:
            updater._download_url_resumable(url, output, len(payload), 10, report)
        else:
            updater._download_url(url, output, 10, report)
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join()

    assert output.read_bytes() == payload
    assert server_observed_progress == [True]
    assert progress[-1][:2] == (len(payload), len(payload))
    assert all(total == (0 if system_trust and not resumable else len(payload)) for _, total, _ in progress[:-1])
    assert all(speed > 0 for _, _, speed in progress)


def test_system_trust_download_failure_does_not_report_completion(monkeypatch, tmp_path):
    from tidoc.services import updater

    class FailedCurl:
        stdout = io.BytesIO(b"partial")
        returncode = 22

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def wait(self, **_kwargs):
            return self.returncode

    def spawn(_cmd, *, stdout, stderr):
        stderr.write(b"HTTP 500")
        return FailedCurl()

    monkeypatch.setattr(updater.sys, "platform", "darwin")
    monkeypatch.setattr(updater.subprocess, "Popen", spawn)
    progress = []
    with pytest.raises(RuntimeError, match="HTTP 500"):
        updater._download_url_with_system_trust(
            "https://example.com/update.zip", tmp_path / "update.part", 10,
            ssl.SSLCertVerificationError("CERTIFICATE_VERIFY_FAILED"),
            progress=lambda done, total, speed: progress.append((done, total)),
        )
    assert progress == [(len(b"partial"), 0)]


def test_windows_segmented_download_falls_back_to_single_stream(monkeypatch, tmp_path):
    from tidoc.services import updater

    payload = b"server ignores range"
    output = tmp_path / "update.zip.part"
    calls = []
    modes = []

    def ignores_range(request, timeout):
        calls.append(request.get_header("Range") or "")
        return _MemoryResponse(payload, headers={"Content-Length": str(len(payload))})

    monkeypatch.setattr(updater, "current_platform", lambda: "windows")
    monkeypatch.setattr(updater, "SEGMENTED_DOWNLOAD_MIN_BYTES", 1)
    monkeypatch.setattr(updater.urllib.request, "urlopen", ignores_range)

    _download_core_archive(
        "https://example.com/update.zip",
        output,
        len(payload),
        30,
        mode_changed=modes.append,
    )

    assert output.read_bytes() == payload
    assert calls == ["bytes=0-0", ""]
    assert modes == ["segmented", "single"]


def test_segmented_fallback_builds_a_contiguous_linear_prefix(tmp_path):
    output = tmp_path / "update.zip.part"
    parts = _segment_paths(output, 4)
    parts[0].write_bytes(b"abcd")
    parts[1].write_bytes(b"efgh")
    parts[2].write_bytes(b"ij")
    parts[3].write_bytes(b"mnop")

    _prepare_linear_partial(output, 16, 4)

    assert output.read_bytes() == b"abcdefghij"


def test_extract_silent_windows_update_requires_one_safe_root(tmp_path):
    archive = tmp_path / "update.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("tidoc/tidoc.exe", b"new-core")
        zf.writestr("tidoc/_internal/runtime.bin", b"runtime")

    staged = extract_core_update_archive(
        archive, tmp_path / "stage", root_name="tidoc", plat="windows"
    )

    assert (staged / "tidoc.exe").read_bytes() == b"new-core"
    assert "--update-health-file" in WINDOWS_INSTALLER_SCRIPT
    assert "Move-Item -LiteralPath $StagedDir -Destination $AppDir" in WINDOWS_INSTALLER_SCRIPT


def test_extract_silent_update_rejects_path_traversal(tmp_path):
    archive = tmp_path / "bad.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("tidoc/tidoc.exe", b"new-core")
        zf.writestr("tidoc/../outside.txt", b"bad")

    with pytest.raises(ValueError, match="不安全路径"):
        extract_core_update_archive(
            archive, tmp_path / "stage", root_name="tidoc", plat="windows"
        )


def test_extract_macos_update_accepts_ditto_metadata(monkeypatch, tmp_path):
    from tidoc.services import updater

    archive = tmp_path / "update.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("tidoc.app/Contents/MacOS/tidoc", b"new-core")
        zf.writestr("__MACOSX/tidoc.app/Contents/MacOS/._tidoc", b"metadata")
    real_exists = Path.exists
    monkeypatch.setattr(
        updater.Path,
        "exists",
        lambda candidate: False
        if candidate == Path("/usr/bin/ditto")
        else real_exists(candidate),
    )

    staged = extract_core_update_archive(
        archive, tmp_path / "stage", root_name="tidoc.app", plat="macos"
    )

    assert (staged / "Contents" / "MacOS" / "tidoc").read_bytes() == b"new-core"


def test_core_update_manager_downloads_verifies_and_stages(monkeypatch, tmp_path):
    from tidoc.services import updater

    archive = tmp_path / "tidoc-core-windows-v9.9.9-update.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("tidoc/tidoc.exe", b"new-core")
    asset = {
        "version": "9.9.9",
        "auto_update": {
            "url": archive.as_uri(),
            "filename": archive.name,
            "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "size": archive.stat().st_size,
            "root_name": "tidoc",
        },
    }
    monkeypatch.setattr(updater, "current_platform", lambda: "windows")
    monkeypatch.setattr(updater, "silent_core_update_supported", lambda _asset=None: True)
    manager = CoreUpdateManager(tmp_path / "updates")

    manager._download_worker(asset["auto_update"], asset["version"])
    status = manager.status()

    assert status["state"] == "ready"
    assert status["progress"] == 1.0
    assert (Path(status["stage_dir"]) / "tidoc.exe").read_bytes() == b"new-core"
    assert downloaded_core_update_info(tmp_path / "updates", "windows")["version"] == "9.9.9"


def test_core_update_manager_discards_complete_file_with_bad_checksum(monkeypatch, tmp_path):
    from tidoc.services import updater

    root = tmp_path / "updates" / "core" / "windows" / "9.9.9"
    root.mkdir(parents=True)
    partial = root / "update.zip.part"
    partial.write_bytes(b"wrong complete payload")
    asset = {
        "filename": "update.zip",
        "url": "https://example.com/update.zip",
        "sha256": "0" * 64,
        "size": partial.stat().st_size,
        "root_name": "tidoc",
    }
    monkeypatch.setattr(updater, "current_platform", lambda: "windows")
    monkeypatch.setattr(
        updater,
        "_download_core_archive",
        lambda *_args, **_kwargs: None,
    )
    manager = CoreUpdateManager(tmp_path / "updates")

    manager._download_worker(asset, "9.9.9")

    assert manager.status()["state"] == "failed"
    assert not partial.exists()


def test_cached_archive_is_shown_as_verifying_without_downloading_or_hashing_twice(monkeypatch, tmp_path):
    from tidoc.services import updater

    monkeypatch.setattr(updater, "current_platform", lambda: "windows")
    root = tmp_path / "updates" / "core" / "windows" / "9.9.9"
    root.mkdir(parents=True)
    archive = root / "update.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("tidoc/tidoc.exe", b"new-core")
    expected = sha256_file(archive)
    manager = CoreUpdateManager(tmp_path / "updates")
    manager._set(state="downloading", stage="download", version="9.9.9")
    checked = []

    def check_hash(path):
        assert manager.status()["stage"] == "verify"
        checked.append(path)
        return sha256_file(path)

    monkeypatch.setattr(updater, "sha256_file", check_hash)
    monkeypatch.setattr(updater, "_download_core_archive", lambda *_a, **_kw: pytest.fail("不应重新下载已有完整包"))
    manager._download_worker({
        "filename": archive.name, "sha256": expected,
        "size": archive.stat().st_size, "root_name": "tidoc",
    }, "9.9.9")

    assert checked == [archive]
    assert manager.status()["state"] == "ready"


def test_check_updates_from_file_manifest(tmp_path):
    artifact = tmp_path / "tidoc-print-windows-v0.2.0.exe"
    artifact.write_bytes(b"print")
    manifest = {
        "components": {
            "core": {
                "name": "tidoc 核心",
                "latest": "0.1.0",
                "platforms": {
                    "windows": {
                        "url": "https://example.com/core.exe",
                        "sha256": "0" * 64,
                        "filename": "core.exe",
                    }
                },
            },
            "print": {
                "name": "打印导出组件",
                "latest": "0.2.0",
                "platforms": {
                    "windows": {
                        "url": artifact.as_uri(),
                        "sha256": sha256_file(artifact),
                        "filename": artifact.name,
                    }
                },
            },
        }
    }
    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), "utf-8")

    status = check_updates(tmp_path / "components", manifest_path.as_uri(), plat="windows")
    updates = {item["component"]: item for item in status["updates"]}
    assert updates["core"]["available"] is False
    assert updates["print"]["available"] is True


def test_missing_component_executable_is_reported_as_repairable(tmp_path):
    components = tmp_path / "components"
    marker = components / "print" / "windows" / "current.json"
    marker.parent.mkdir(parents=True)
    marker.write_text(json.dumps({
        "component": "print",
        "version": "0.2.0",
        "platform": "windows",
        "executable": str(marker.parent / "0.2.0" / "tidoc_print.exe"),
        "installed_sha256": "0" * 64,
    }), "utf-8")

    info = installed_component_info(components, "print", "windows")

    assert info["valid"] is False
    assert info["needs_repair"] is True
    assert info["issue"] == "missing_executable"
    assert installed_component_version(components, "print", "windows") == ""


def test_check_updates_offers_repair_when_recorded_component_is_missing(tmp_path):
    components = tmp_path / "components"
    marker = components / "print" / "windows" / "current.json"
    marker.parent.mkdir(parents=True)
    marker.write_text(json.dumps({
        "component": "print",
        "version": "0.2.0",
        "platform": "windows",
        "executable": str(marker.parent / "0.2.0" / "tidoc_print.exe"),
    }), "utf-8")
    manifest = {
        "components": {
            "print": {
                "name": "打印导出组件",
                "latest": "0.2.0",
                "platforms": {
                    "windows": {
                        "url": "https://example.com/tidoc_print.exe",
                        "sha256": "0" * 64,
                    }
                },
            }
        }
    }
    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), "utf-8")

    status = check_updates(components, manifest_path.as_uri(), plat="windows")
    item = status["updates"][0]

    assert item["current_version"] == "0.2.0"
    assert item["available"] is True
    assert item["needs_repair"] is True
    assert item["state"] == "available"


def test_component_checksum_mismatch_requires_repair(tmp_path):
    executable = tmp_path / "components" / "print" / "windows" / "0.2.0" / "tidoc_print.exe"
    executable.parent.mkdir(parents=True)
    executable.write_bytes(b"damaged")
    marker = executable.parents[1] / "current.json"
    marker.write_text(json.dumps({
        "component": "print",
        "version": "0.2.0",
        "platform": "windows",
        "executable": str(executable),
        "installed_sha256": "0" * 64,
    }), "utf-8")

    info = installed_component_info(tmp_path / "components", "print", "windows")

    assert info["valid"] is False
    assert info["needs_repair"] is True
    assert info["issue"] == "checksum_mismatch"


def test_print_install_records_and_validates_installed_executable(tmp_path):
    artifact = tmp_path / "tidoc_print.exe"
    artifact.write_bytes(b"print-component")
    manifest = {
        "components": {
            "print": {
                "name": "打印导出组件",
                "latest": "0.2.0",
                "platforms": {
                    "windows": {
                        "url": artifact.as_uri(),
                        "sha256": sha256_file(artifact),
                        "filename": artifact.name,
                        "format": "exe",
                        "executable_name": artifact.name,
                    }
                },
            }
        }
    }
    components = tmp_path / "components"

    result = install_print_component(
        manifest,
        components,
        tmp_path / "updates",
        plat="windows",
    )
    info = installed_component_info(components, "print", "windows")

    assert result.installed_path is not None
    assert info["valid"] is True
    assert info["version"] == "0.2.0"
    assert installed_component_version(components, "print", "windows") == "0.2.0"


def test_print_install_prunes_previous_version_directories(tmp_path):
    artifact = tmp_path / "tidoc_print.exe"

    def manifest_for(version: str) -> dict:
        artifact.write_bytes(f"print-component-{version}".encode("utf-8"))
        return {
            "components": {
                "print": {
                    "name": "打印导出组件",
                    "latest": version,
                    "platforms": {
                        "windows": {
                            "url": artifact.as_uri(),
                            "sha256": sha256_file(artifact),
                            "filename": artifact.name,
                            "format": "exe",
                            "executable_name": artifact.name,
                        }
                    },
                }
            }
        }

    components = tmp_path / "components"
    install_print_component(
        manifest_for("0.1.9"), components, tmp_path / "updates", plat="windows"
    )
    legacy = components / "print" / "windows" / "0.1.8"
    legacy.mkdir(parents=True)
    (legacy / "tidoc_print.exe").write_bytes(b"stale")

    install_print_component(
        manifest_for("0.2.0"), components, tmp_path / "updates", plat="windows"
    )

    platform_root = components / "print" / "windows"
    assert [p.name for p in platform_root.iterdir() if p.is_dir()] == ["0.2.0"]
    assert (platform_root / "current.json").exists()
    assert installed_component_version(components, "print", "windows") == "0.2.0"


def test_print_install_keeps_unknown_dir_when_version_missing(tmp_path):
    artifact = tmp_path / "tidoc_print.exe"
    artifact.write_bytes(b"print-component")
    manifest = {
        "components": {
            "print": {
                "name": "打印导出组件",
                "platforms": {
                    "windows": {
                        "url": artifact.as_uri(),
                        "sha256": sha256_file(artifact),
                        "filename": artifact.name,
                        "format": "exe",
                        "executable_name": artifact.name,
                    }
                },
            }
        }
    }
    components = tmp_path / "components"
    leftover = components / "print" / "windows" / "0.1.8"
    leftover.mkdir(parents=True)
    (leftover / "tidoc_print.exe").write_bytes(b"stale")

    install_print_component(
        manifest, components, tmp_path / "updates", plat="windows"
    )

    platform_root = components / "print" / "windows"
    assert sorted(p.name for p in platform_root.iterdir() if p.is_dir()) == ["unknown"]
    assert (platform_root / "unknown" / artifact.name).exists()


def test_prune_skips_when_keep_version_empty(tmp_path):
    kept = tmp_path / "print" / "windows" / "unknown"
    kept.mkdir(parents=True)
    (kept / "tidoc_print.exe").write_bytes(b"keep")

    _prune_old_component_versions(tmp_path, "print", "windows", "")

    assert kept.exists()


def test_frozen_core_does_not_treat_bundled_package_fragment_as_component(monkeypatch, tmp_path):
    from tidoc.services import printing

    monkeypatch.setattr(printing.sys, "frozen", True, raising=False)

    status = printing.component_status(tmp_path / "components")

    assert status["available"] is False
    assert status["mode"] == "missing"


def test_source_run_prefers_workspace_print_code_over_installed_component(monkeypatch, tmp_path):
    import tidoc_print
    from tidoc.services import printing

    monkeypatch.delattr(printing.sys, "frozen", raising=False)
    monkeypatch.setattr(tidoc_print, "is_available", lambda: True)
    monkeypatch.setattr(
        printing,
        "installed_component_info",
        lambda *_args, **_kwargs: {
            "valid": True,
            "version": "0.1.19",
            "executable": str(tmp_path / "old-tidoc-print"),
        },
    )

    status = printing.component_status(tmp_path / "components")

    assert status["available"] is True
    assert status["mode"] == "python"
    assert status["version"] == tidoc_print.__version__


def test_frozen_core_reports_removed_component_as_needing_repair(monkeypatch, tmp_path):
    from tidoc.services import printing

    components = tmp_path / "components"
    marker = components / "print" / "windows" / "current.json"
    marker.parent.mkdir(parents=True)
    marker.write_text(json.dumps({
        "component": "print",
        "version": "0.2.0",
        "platform": "windows",
        "executable": str(marker.parent / "0.2.0" / "tidoc_print.exe"),
    }), "utf-8")
    monkeypatch.setattr(printing.sys, "frozen", True, raising=False)
    monkeypatch.setattr(printing.sys, "platform", "win32")

    status = printing.component_status(components)

    assert status["available"] is False
    assert status["mode"] == "repair"
    assert status["needs_repair"] is True


def test_core_download_records_pending_install_state(tmp_path):
    artifact = tmp_path / "tidoc-core-windows-v0.2.0.exe"
    artifact.write_bytes(b"core")
    manifest = {
        "components": {
            "core": {
                "name": "tidoc 核心",
                "latest": "0.2.0",
                "platforms": {
                    "windows": {
                        "url": artifact.as_uri(),
                        "sha256": sha256_file(artifact),
                        "filename": artifact.name,
                    }
                },
            }
        }
    }
    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), "utf-8")

    result = download_update(manifest, "core", tmp_path / "updates", plat="windows")
    assert result.file_path.exists()

    downloaded = downloaded_core_update_info(tmp_path / "updates", plat="windows")
    assert downloaded["version"] == "0.2.0"
    assert downloaded["file_path"] == str(result.file_path)

    status = check_updates(
        tmp_path / "components",
        manifest_path.as_uri(),
        plat="windows",
        updates_dir=tmp_path / "updates",
    )
    core = status["updates"][0]
    assert core["available"] is True
    assert core["downloaded"] is True
    assert core["state"] == "downloaded"
    assert core["downloaded_path"] == str(result.file_path)


def test_open_downloaded_core_update_uses_platform_opener(monkeypatch, tmp_path):
    from tidoc.services import updater

    opened = []
    package = tmp_path / "tidoc-core-windows-v0.2.0.exe"
    package.write_bytes(b"core")
    marker = tmp_path / "updates" / "core" / "windows" / "current.json"
    marker.parent.mkdir(parents=True)
    marker.write_text(json.dumps({
        "component": "core",
        "version": "0.2.0",
        "platform": "windows",
        "file_path": str(package),
        "sha256": sha256_file(package),
    }), "utf-8")

    monkeypatch.setattr(updater.sys, "platform", "win32")
    monkeypatch.setattr(updater.os, "startfile", lambda path: opened.append(str(path)), raising=False)

    info = open_downloaded_core_update(tmp_path / "updates", plat="windows")
    assert info["version"] == "0.2.0"
    assert opened == [str(package)]


def test_load_manifest_falls_back_to_macos_system_trust(monkeypatch):
    from tidoc.services import updater

    def fail_urlopen(*args, **kwargs):
        raise urllib.error.URLError(ssl.SSLCertVerificationError("CERTIFICATE_VERIFY_FAILED"))

    def fake_run(cmd, capture_output, timeout, check):
        assert cmd[0].endswith("curl")
        assert "--fail" in cmd
        return SimpleNamespace(returncode=0, stdout=b'{"components": {}}', stderr=b"")

    monkeypatch.setattr(updater.sys, "platform", "darwin")
    monkeypatch.setattr(updater.urllib.request, "urlopen", fail_urlopen)
    monkeypatch.setattr(updater.subprocess, "run", fake_run)

    assert load_manifest("https://img.bitfsae.com/tidoc/manifest.json") == {"components": {}}


def test_load_manifest_reports_certificate_fallback_failure(monkeypatch):
    from tidoc.services import updater

    def fail_urlopen(*args, **kwargs):
        raise urllib.error.URLError(ssl.SSLCertVerificationError("CERTIFICATE_VERIFY_FAILED"))

    def fake_run(cmd, capture_output, timeout, check):
        return SimpleNamespace(returncode=60, stdout=b"", stderr=b"certificate failed")

    monkeypatch.setattr(updater.sys, "platform", "darwin")
    monkeypatch.setattr(updater.urllib.request, "urlopen", fail_urlopen)
    monkeypatch.setattr(updater.subprocess, "run", fake_run)

    with pytest.raises(RuntimeError, match="系统信任链"):
        load_manifest("https://img.bitfsae.com/tidoc/manifest.json")


# ------------------------------------------------------------------ 测试版（beta）通道
def _core_manifest(version, platform='windows'):
    return {'components': {'core': {'latest': version, 'notes': [], 'platforms': {platform: {
        'filename': f'tidoc-core-{platform}-v{version}.exe', 'url': f'https://example.test/{version}.exe',
        'sha256': 'x', 'size': 1, 'format': 'exe'}}}}}


def test_prerelease_versions_follow_semver_precedence():
    from tidoc.services.updater import is_prerelease

    assert version_gt('0.1.39', '0.1.39-beta.1')           # 正式版高于它的测试版
    assert not version_gt('0.1.39-beta.1', '0.1.39')
    assert version_gt('0.1.39-beta.2', '0.1.39-beta.1')
    assert version_gt('0.1.39-beta.10', '0.1.39-beta.9')   # 数字标识符按数值比较
    assert version_gt('0.1.39-rc.1', '0.1.39-beta.9')
    assert version_gt('0.1.40-beta.1', '0.1.39')            # 下一版的测试版高于当前正式版
    assert version_gt('0.1.39-beta.1', '0.1.38')
    assert not version_gt('0.1.39', '0.1.39.0')
    assert parse_version('0.1.39-beta.1') == (0, 1, 39)
    assert is_prerelease('0.1.39-beta.1') and not is_prerelease('0.1.39')


def test_beta_channel_uses_the_newer_of_stable_and_beta_per_component(monkeypatch):
    from tidoc.services import updater

    manifests = {updater.MANIFEST_URL: _core_manifest('0.1.38'), updater.BETA_MANIFEST_URL: _core_manifest('0.1.39-beta.1')}
    monkeypatch.setattr(updater, 'load_manifest', lambda url=updater.MANIFEST_URL, timeout=12: manifests[url])

    assert updater.load_update_manifest('stable')['components']['core']['latest'] == '0.1.38'
    assert updater.load_update_manifest('beta')['components']['core']['latest'] == '0.1.39-beta.1'
    # 正式版发布后，测试版用户收到的是更高的正式版，而不是停在旧的测试版上。
    manifests[updater.MANIFEST_URL] = _core_manifest('0.1.39')
    assert updater.load_update_manifest('beta')['components']['core']['latest'] == '0.1.39'
    # 测试版清单读不到时退回稳定版清单；稳定版用户永远不读测试版清单。
    monkeypatch.setattr(updater, 'load_manifest', lambda url=updater.MANIFEST_URL, timeout=12: (
        _core_manifest('0.1.39') if url == updater.MANIFEST_URL else (_ for _ in ()).throw(RuntimeError('404'))))
    assert updater.load_update_manifest('beta')['components']['core']['latest'] == '0.1.39'


def test_check_updates_offers_a_beta_only_on_the_beta_channel(monkeypatch, tmp_path):
    from tidoc import __version__ as CORE_VERSION
    from tidoc.services import updater

    manifests = {updater.MANIFEST_URL: _core_manifest(CORE_VERSION), updater.BETA_MANIFEST_URL: _core_manifest('99.0.0-beta.1')}
    monkeypatch.setattr(updater, 'load_manifest', lambda url=updater.MANIFEST_URL, timeout=12: manifests[url])
    stable = check_updates(tmp_path / 'components', plat='windows')
    beta = check_updates(tmp_path / 'components', plat='windows', channel='beta')
    core = lambda status: next(item for item in status['updates'] if item['component'] == 'core')
    assert stable['channel'] == 'stable' and not core(stable)['available']
    assert beta['channel'] == 'beta' and core(beta)['available'] and core(beta)['latest_version'] == '99.0.0-beta.1'


def test_a_beta_manifest_read_failing_midway_falls_back_to_the_stable_manifest(monkeypatch):
    import http.client
    import socket

    from tidoc.services import updater

    stable = json.dumps(_core_manifest('0.1.39')).encode()
    for failure in (socket.timeout('read timed out'), ConnectionResetError('reset'), http.client.IncompleteRead(b'{')):
        def read(url, timeout, _failure=failure):
            if url == updater.BETA_MANIFEST_URL:
                raise _failure
            return stable
        monkeypatch.setattr(updater, '_read_url', read)
        assert updater.load_update_manifest('beta')['components']['core']['latest'] == '0.1.39', failure
    # 两份清单都读不到时才报错，而且仍是统一的 RuntimeError。
    monkeypatch.setattr(updater, '_read_url', lambda url, timeout: (_ for _ in ()).throw(TimeoutError('slow')))
    with pytest.raises(RuntimeError, match='无法读取更新清单'):
        updater.load_update_manifest('beta')


def test_version_comparison_survives_unicode_digits_and_malformed_suffixes():
    assert version_gt('0.1.39-beta.²', '0.1.39-beta.1')      # 非 ASCII 数字按字母标识符比较，不抛异常
    assert not version_gt('0.1.39-beta.²', '0.1.39')
    assert not version_gt('1.0.0-', '1.0.0')


def _ready_core_update(tmp_path, version):
    root = tmp_path / 'updates' / 'core' / 'windows' / version
    (root / 'staged' / 'tidoc').mkdir(parents=True)
    archive = root / f'tidoc-core-windows-v{version}-update.zip'
    archive.write_bytes(b'zip')
    marker = tmp_path / 'updates' / 'core' / 'windows' / 'current.json'
    marker.write_text(json.dumps({
        'component': 'core', 'version': version, 'platform': 'windows', 'file_path': str(archive),
        'stage_dir': str(root / 'staged' / 'tidoc'), 'package_kind': 'silent', 'size': 3,
    }), 'utf-8')
    return root, marker


def test_leaving_the_beta_channel_discards_a_downloaded_beta_but_keeps_a_stable_download(monkeypatch, tmp_path):
    from tidoc.services import updater

    monkeypatch.setattr(updater, 'current_platform', lambda: 'windows')
    monkeypatch.setattr(updater, 'silent_core_update_supported', lambda _asset=None: True)
    monkeypatch.setattr(updater, 'CORE_VERSION', '0.1.38')

    root, marker = _ready_core_update(tmp_path, '0.1.39-beta.1')
    manager = CoreUpdateManager(tmp_path / 'updates')
    assert manager.status()['state'] == 'ready'
    assert manager.discard_prerelease()['state'] == 'idle'
    assert not marker.exists() and not root.exists()
    # 重启后也不会再把它当成待安装更新恢复出来。
    assert CoreUpdateManager(tmp_path / 'updates').status()['state'] == 'idle'

    root, marker = _ready_core_update(tmp_path, '0.1.39')
    manager = CoreUpdateManager(tmp_path / 'updates')
    assert manager.discard_prerelease()['state'] == 'ready'
    assert marker.exists() and root.exists()


def test_a_beta_still_downloading_when_the_channel_changes_is_dropped_when_it_finishes(monkeypatch, tmp_path):
    from tidoc.services import updater

    archive = tmp_path / 'tidoc-core-windows-v9.9.9-beta.1-update.zip'
    with zipfile.ZipFile(archive, 'w') as zf:
        zf.writestr('tidoc/tidoc.exe', b'new-core')
    asset = {
        'url': archive.as_uri(), 'filename': archive.name, 'size': archive.stat().st_size, 'root_name': 'tidoc',
        'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
    }
    monkeypatch.setattr(updater, 'current_platform', lambda: 'windows')
    monkeypatch.setattr(updater, 'silent_core_update_supported', lambda _asset=None: True)
    manager = CoreUpdateManager(tmp_path / 'updates')
    manager._set(state='downloading', version='9.9.9-beta.1')
    manager.discard_prerelease()                       # 用户此时退出了测试版通道
    manager._download_worker(asset, '9.9.9-beta.1')

    assert manager.status()['state'] == 'idle'
    assert downloaded_core_update_info(tmp_path / 'updates', 'windows') == {}
    assert not (tmp_path / 'updates' / 'core' / 'windows' / '9.9.9-beta.1').exists()


@pytest.mark.parametrize("package,platform,suffix", [
    ("deb", "linux", ".deb"),
    ("appimage", "linux-appimage", ".AppImage"),
])
def test_linux_updates_match_installed_package(monkeypatch, tmp_path, package, platform, suffix):
    from tidoc.services import updater

    monkeypatch.setattr(updater.sys, "platform", "linux")
    monkeypatch.setenv("TIDOC_LINUX_PACKAGE", package)
    source = tmp_path / ("tidoc" + suffix)
    source.write_bytes(b"linux test package")
    manifest = {"components": {"core": {"latest": "90.0.0", "platforms": {
        platform: {"filename": source.name, "sha256": sha256_file(source), "url": source.as_uri()},
    }}}}
    monkeypatch.setattr(updater, "load_update_manifest", lambda channel: manifest)
    status = updater.check_updates(tmp_path)
    assert status["platform"] == platform
    assert [item["component"] for item in status["updates"]] == ["core"]
    assert status["updates"][0]["available"]
    directory = tmp_path / "updates"
    result = download_update(manifest, "core", directory)
    assert result.file_path.read_bytes() == source.read_bytes()
    assert downloaded_core_update_info(directory)["platform"] == platform
    calls = []
    monkeypatch.setattr(updater.subprocess, "Popen", calls.append)
    open_downloaded_core_update(directory)
    target = directory if package == "appimage" else result.file_path
    assert calls == [["xdg-open", str(target)]]
