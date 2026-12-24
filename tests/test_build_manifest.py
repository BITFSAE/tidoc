import json
import subprocess
import sys
from pathlib import Path

import pytest


def test_build_manifest_script(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-linux-v0.3.0.deb").write_bytes(b"deb")
    (release / "tidoc-core-linux-appimage-v0.3.0.AppImage").write_bytes(b"appimage")
    (release / "tidoc-core-windows-v0.3.0.exe").write_bytes(b"core-win")
    (release / "tidoc-core-windows-v0.3.0-update.zip").write_bytes(b"core-win-update")
    (release / "tidoc-core-macos-v0.3.0.dmg").write_bytes(b"core-mac")
    (release / "tidoc-core-macos-v0.3.0-update.zip").write_bytes(b"core-mac-update")
    (release / "tidoc-print-windows-v0.3.0.exe").write_bytes(b"print-win")

    script = Path(__file__).resolve().parents[1] / "scripts" / "build_manifest.py"
    subprocess.run(
        [sys.executable, str(script), "--release-dir", str(release), "--version", "0.3.0"],
        check=True,
    )

    manifest = json.loads((release / "manifest.json").read_text("utf-8"))
    assert manifest["components"]["core"]["latest"] == "0.3.0"
    assert "windows" in manifest["components"]["core"]["platforms"]
    assert "macos" in manifest["components"]["core"]["platforms"]
    assert manifest["components"]["core"]["platforms"]["windows"]["auto_update"]["root_name"] == "tidoc"
    assert manifest["components"]["core"]["platforms"]["macos"]["auto_update"]["root_name"] == "tidoc.app"
    assert manifest["components"]["print"]["platforms"]["windows"]["key"].startswith("tidoc/print/windows/")
    platforms = manifest["components"]["core"]["platforms"]
    assert platforms["linux"]["format"] == "deb"
    assert platforms["linux-appimage"]["format"] == "appimage"
    assert (release / "upload_plan.tsv").read_text("utf-8").count("\n") == 7


def test_build_manifest_keeps_print_version_independent_from_core(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.4.0.exe").write_bytes(b"core-win")
    (release / "tidoc-print-windows-v0.2.1.exe").write_bytes(b"print-win")
    (release / "tidoc-print-macos-v0.2.1.zip").write_bytes(b"print-mac")

    script = Path(__file__).resolve().parents[1] / "scripts" / "build_manifest.py"
    subprocess.run(
        [sys.executable, str(script), "--release-dir", str(release), "--version", "0.4.0"],
        check=True,
    )

    manifest = json.loads((release / "manifest.json").read_text("utf-8"))
    assert manifest["components"]["core"]["latest"] == "0.4.0"
    assert manifest["components"]["print"]["latest"] == "0.2.1"


def test_build_manifest_uses_structured_release_notes(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.4.0.exe").write_bytes(b"core")
    notes = tmp_path / "notes.json"
    notes.write_text(json.dumps(["更新界面", "减少启动检查频率"], ensure_ascii=False), "utf-8")

    script = Path(__file__).resolve().parents[1] / "scripts" / "build_manifest.py"
    subprocess.run(
        [
            sys.executable,
            str(script),
            "--release-dir",
            str(release),
            "--version",
            "0.4.0",
            "--notes-file",
            str(notes),
        ],
        check=True,
    )

    manifest = json.loads((release / "manifest.json").read_text("utf-8"))
    assert manifest["components"]["core"]["notes"] == ["更新界面", "减少启动检查频率"]


def test_set_version_updates_frontend_asset_cache_keys(tmp_path):
    (tmp_path / "tidoc" / "web").mkdir(parents=True)
    (tmp_path / "tidoc_print").mkdir()
    (tmp_path / "tidoc" / "__init__.py").write_text('__version__ = "0.1.0"\n', "utf-8")
    (tmp_path / "tidoc_print" / "__init__.py").write_text('__version__ = "0.1.0"\n', "utf-8")
    (tmp_path / "CHANGELOG.md").write_text(
        "# Changelog\n\n## 2026-09-13 · v9.8.7\n\n### Fixed\n\n- 修复更新说明。\n",
        "utf-8",
    )
    index = tmp_path / "tidoc" / "web" / "index.html"
    index.write_text(
        '<link href="styles.css?v=0.1.0"><script src="api.js?v=0.1.0"></script>'
        '<script src="schema-form.js?v=0.1.0"></script>'
        '<script src="adapter-ui.js?v=0.1.0"></script>'
        '<script src="dist/tidoc.js?v=0.1.0"></script>',
        "utf-8",
    )
    script = Path(__file__).resolve().parents[1] / "scripts" / "set_version.py"

    subprocess.run([sys.executable, str(script), "9.8.7"], cwd=tmp_path, check=True)

    assert '__version__ = "9.8.7"' in (tmp_path / "tidoc" / "__init__.py").read_text("utf-8")
    assert '__version__ = "0.1.0"' in (tmp_path / "tidoc_print" / "__init__.py").read_text("utf-8")
    updated = index.read_text("utf-8")
    assert "styles.css?v=9.8.7" in updated
    assert "api.js?v=9.8.7" in updated
    assert "schema-form.js?v=9.8.7" in updated
    assert "adapter-ui.js?v=9.8.7" in updated
    assert "dist/tidoc.js?v=9.8.7" in updated
    release_info = (tmp_path / "tidoc" / "release_info.py").read_text("utf-8")
    assert "RELEASE_VERSION = '9.8.7'" in release_info
    assert '"修复更新说明。"' in release_info


def _run_manifest(release, *args, check=True):
    script = Path(__file__).resolve().parents[1] / "scripts" / "build_manifest.py"
    return subprocess.run(
        [sys.executable, str(script), "--release-dir", str(release), *args],
        check=check, capture_output=True, text=True, encoding="utf-8",
    )


def _stable_manifest(tmp_path, **latest):
    path = tmp_path / "stable.json"
    path.write_text(json.dumps({"components": {name: {"latest": version} for name, version in latest.items()}}), "utf-8")
    return str(path)


def test_prerelease_goes_to_the_beta_manifest_and_leaves_the_stable_one_alone(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.1.exe").write_bytes(b"core-win")
    (release / "tidoc-core-windows-v0.5.0-beta.1-update.zip").write_bytes(b"core-win-update")
    (release / "tidoc-core-macos-v0.5.0-beta.1.dmg").write_bytes(b"core-mac")
    (release / "tidoc-core-macos-v0.5.0-beta.1-update.zip").write_bytes(b"core-mac-update")
    # 0.2.1 is newer than anything the stable channel serves, so it ships with the beta.
    (release / "tidoc-print-windows-v0.2.1.exe").write_bytes(b"print-win")

    _run_manifest(release, "--version", "0.5.0-beta.1", "--stable-manifest", _stable_manifest(tmp_path, core="0.4.0", print="0.2.0"))

    assert not (release / "manifest.json").exists()      # 稳定版清单只由正式版发布改写
    manifest = json.loads((release / "manifest-beta.json").read_text("utf-8"))
    core = manifest["components"]["core"]
    assert manifest["channel"] == "beta" and core["latest"] == "0.5.0-beta.1"
    windows = core["platforms"]["windows"]
    assert windows["filename"] == "tidoc-core-windows-v0.5.0-beta.1.exe"
    assert windows["auto_update"]["filename"] == "tidoc-core-windows-v0.5.0-beta.1-update.zip"
    assert core["platforms"]["macos"]["auto_update"]["filename"] == "tidoc-core-macos-v0.5.0-beta.1-update.zip"
    assert manifest["components"]["print"]["latest"] == "0.2.1"


def test_prerelease_never_republishes_a_component_version_the_stable_channel_serves(tmp_path):
    # Components are rebuilt on every tag and PyInstaller output is not reproducible. Uploading the
    # same file name again would change the bytes behind the stable manifest's sha256.
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.1.exe").write_bytes(b"core-win")
    (release / "tidoc-print-windows-v0.2.0.exe").write_bytes(b"print-win")
    (release / "tidoc-ocr-macos-v0.3.0.zip").write_bytes(b"ocr-mac")

    _run_manifest(release, "--version", "0.5.0-beta.1", "--stable-manifest", _stable_manifest(tmp_path, core="0.4.0", print="0.2.0", ocr="0.3.0"))

    manifest = json.loads((release / "manifest-beta.json").read_text("utf-8"))
    assert set(manifest["components"]) == {"core"}
    plan = (release / "upload_plan.tsv").read_text("utf-8")
    assert "tidoc-core-windows-v0.5.0-beta.1.exe" in plan
    assert "tidoc-print" not in plan and "tidoc-ocr" not in plan


def test_prerelease_refuses_to_run_without_the_stable_manifest(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.1.exe").write_bytes(b"core-win")

    missing = _run_manifest(release, "--version", "0.5.0-beta.1", check=False)
    assert missing.returncode != 0 and "--stable-manifest" in missing.stderr
    unreadable = _run_manifest(release, "--version", "0.5.0-beta.1", "--stable-manifest", str(tmp_path / "nope.json"), check=False)
    assert unreadable.returncode != 0 and "Cannot read the stable manifest" in unreadable.stderr
    assert not (release / "manifest-beta.json").exists()


def test_stable_release_still_writes_the_stable_manifest_with_every_component(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0.exe").write_bytes(b"core-win")
    (release / "tidoc-print-windows-v0.2.0.exe").write_bytes(b"print-win")
    _run_manifest(release, "--version", "0.5.0")
    manifest = json.loads((release / "manifest.json").read_text("utf-8"))
    assert manifest["channel"] == "stable" and set(manifest["components"]) == {"core", "print"}
    assert not (release / "manifest-beta.json").exists()


def test_release_versions_must_be_dotted_alphanumeric():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    from release_version import validate_version

    for good in ("0.1.39", "0.1.39-beta.1", "1.0.0-rc.2", "1.0.0-alpha"):
        assert validate_version(good) == good
    for bad in ("0.1", "v0.1.39", "0.1.39-", "0.1.39-rc-1", "0.1.39-beta..1", "0.1.39+build", "1.2.3.4"):
        with pytest.raises(ValueError):
            validate_version(bad)


def test_workflow_rejects_a_malformed_tag_before_building_anything():
    script = Path(__file__).resolve().parents[1] / "scripts" / "release_version.py"
    assert subprocess.run([sys.executable, str(script), "v0.1.39-beta.1"]).returncode == 0
    assert subprocess.run([sys.executable, str(script), "0.1.39-rc-1"], capture_output=True).returncode == 1


def _published_manifest(tmp_path, filename, components):
    path = tmp_path / filename
    path.write_text(json.dumps({"components": components}, ensure_ascii=False), "utf-8")
    return str(path)


def test_prerelease_reuses_existing_beta_component_metadata_without_reuploading(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.2.exe").write_bytes(b"core-win-b2")
    # Rebuilt PyInstaller bytes differ from beta.1, simulating non-reproducible builds.
    (release / "tidoc-print-windows-v0.2.1.exe").write_bytes(b"print-win-rebuilt-bytes")
    (release / "tidoc-print-macos-v0.2.1.zip").write_bytes(b"print-mac-rebuilt-bytes")
    (release / "tidoc-ocr-windows-v0.3.0.exe").write_bytes(b"ocr-win-rebuilt-bytes")

    stable = _published_manifest(
        tmp_path,
        "stable.json",
        {
            "core": {"latest": "0.4.0"},
            "print": {"latest": "0.2.0"},
            "ocr": {"latest": "0.3.0"},
        },
    )
    beta_print_win_sha = "a" * 64
    beta_print_mac_sha = "b" * 64
    beta = _published_manifest(
        tmp_path,
        "beta.json",
        {
            "core": {"latest": "0.5.0-beta.1"},
            "print": {
                "latest": "0.2.1",
                "release_date": "2026-11-28",
                "platforms": {
                    "windows": {
                        "filename": "tidoc-print-windows-v0.2.1.exe",
                        "url": "https://img.bitfsae.com/tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "key": "tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "sha256": beta_print_win_sha,
                        "size": 12345,
                        "format": "exe",
                        "executable_name": "tidoc_print.exe",
                    },
                    "macos": {
                        "filename": "tidoc-print-macos-v0.2.1.zip",
                        "url": "https://img.bitfsae.com/tidoc/print/macos/tidoc-print-macos-v0.2.1.zip",
                        "key": "tidoc/print/macos/tidoc-print-macos-v0.2.1.zip",
                        "sha256": beta_print_mac_sha,
                        "size": 23456,
                        "format": "zip",
                        "executable_name": "tidoc_print",
                    },
                },
            },
        },
    )

    _run_manifest(
        release,
        "--version",
        "0.5.0-beta.2",
        "--stable-manifest",
        stable,
        "--beta-manifest",
        beta,
    )

    manifest = json.loads((release / "manifest-beta.json").read_text("utf-8"))
    assert set(manifest["components"]) == {"core", "print"}
    reused_print = manifest["components"]["print"]
    assert reused_print["latest"] == "0.2.1"
    assert reused_print["release_date"] == "2026-11-28"
    assert reused_print["platforms"]["windows"]["sha256"] == beta_print_win_sha
    assert reused_print["platforms"]["windows"]["size"] == 12345
    assert reused_print["platforms"]["macos"]["sha256"] == beta_print_mac_sha
    assert reused_print["platforms"]["macos"]["size"] == 23456
    plan = (release / "upload_plan.tsv").read_text("utf-8")
    assert "tidoc-core-windows-v0.5.0-beta.2.exe" in plan
    assert "tidoc-print" not in plan
    assert "tidoc-ocr" not in plan


def test_stable_release_reuses_published_stable_and_beta_components(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0.exe").write_bytes(b"core-win-050")
    (release / "tidoc-print-windows-v0.2.1.exe").write_bytes(b"print-rebuilt")
    (release / "tidoc-ocr-windows-v0.3.0.exe").write_bytes(b"ocr-rebuilt")

    ocr_sha = "c" * 64
    print_sha = "d" * 64
    stable = _published_manifest(
        tmp_path,
        "stable.json",
        {
            "core": {"latest": "0.4.0"},
            "print": {"latest": "0.2.0"},
            "ocr": {
                "latest": "0.3.0",
                "release_date": "2026-10-01",
                "platforms": {
                    "windows": {
                        "filename": "tidoc-ocr-windows-v0.3.0.exe",
                        "url": "https://img.bitfsae.com/tidoc/ocr/windows/tidoc-ocr-windows-v0.3.0.exe",
                        "key": "tidoc/ocr/windows/tidoc-ocr-windows-v0.3.0.exe",
                        "sha256": ocr_sha,
                        "size": 34567,
                        "format": "exe",
                        "executable_name": "tidoc_ocr.exe",
                    },
                },
            },
        },
    )
    beta = _published_manifest(
        tmp_path,
        "beta.json",
        {
            "core": {"latest": "0.5.0-beta.2"},
            "print": {
                "latest": "0.2.1",
                "release_date": "2026-11-29",
                "platforms": {
                    "windows": {
                        "filename": "tidoc-print-windows-v0.2.1.exe",
                        "url": "https://img.bitfsae.com/tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "key": "tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "sha256": print_sha,
                        "size": 45678,
                        "format": "exe",
                        "executable_name": "tidoc_print.exe",
                    },
                },
            },
        },
    )

    _run_manifest(
        release,
        "--version",
        "0.5.0",
        "--stable-manifest",
        stable,
        "--beta-manifest",
        beta,
    )

    manifest = json.loads((release / "manifest.json").read_text("utf-8"))
    assert manifest["channel"] == "stable"
    assert set(manifest["components"]) == {"core", "print", "ocr"}
    assert manifest["components"]["print"]["platforms"]["windows"]["sha256"] == print_sha
    assert manifest["components"]["print"]["platforms"]["windows"]["size"] == 45678
    assert manifest["components"]["ocr"]["platforms"]["windows"]["sha256"] == ocr_sha
    assert manifest["components"]["ocr"]["platforms"]["windows"]["size"] == 34567
    plan = (release / "upload_plan.tsv").read_text("utf-8")
    assert "tidoc-core-windows-v0.5.0.exe" in plan
    assert "tidoc-print" not in plan
    assert "tidoc-ocr" not in plan


def test_build_manifest_rejects_component_version_downgrade(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.3.exe").write_bytes(b"core-win")
    (release / "tidoc-print-windows-v0.2.0.exe").write_bytes(b"print-old")

    stable = _published_manifest(tmp_path, "stable.json", {"core": {"latest": "0.4.0"}, "print": {"latest": "0.2.0"}})
    beta = _published_manifest(tmp_path, "beta.json", {"core": {"latest": "0.5.0-beta.2"}, "print": {"latest": "0.2.1"}})
    result = _run_manifest(
        release,
        "--version",
        "0.5.0-beta.3",
        "--stable-manifest",
        stable,
        "--beta-manifest",
        beta,
        check=False,
    )
    assert result.returncode != 0
    assert "older than the published beta version" in result.stderr


def test_build_manifest_rejects_corrupt_published_platform_metadata(tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    (release / "tidoc-core-windows-v0.5.0-beta.2.exe").write_bytes(b"core-win")
    (release / "tidoc-print-windows-v0.2.1.exe").write_bytes(b"print-win")

    stable = _published_manifest(tmp_path, "stable.json", {"core": {"latest": "0.4.0"}, "print": {"latest": "0.2.0"}})
    beta = _published_manifest(
        tmp_path,
        "beta.json",
        {
            "print": {
                "latest": "0.2.1",
                "platforms": {
                    "windows": {
                        "filename": "tidoc-print-windows-v0.2.1.exe",
                        "url": "https://img.bitfsae.com/tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "key": "tidoc/print/windows/tidoc-print-windows-v0.2.1.exe",
                        "sha256": "not-a-sha",
                        "size": 100,
                    }
                },
            }
        },
    )
    result = _run_manifest(
        release,
        "--version",
        "0.5.0-beta.2",
        "--stable-manifest",
        stable,
        "--beta-manifest",
        beta,
        check=False,
    )
    assert result.returncode != 0
    assert "incomplete or mismatched metadata" in result.stderr


def test_verify_manifest_assets_and_cos_immutability(tmp_path):
    import hashlib
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import verify_manifest

    core_bytes = b"core-installer-bytes"
    auto_bytes = b"core-update-zip-bytes"
    print_bytes = b"print-v0.1.25-bytes"
    routes = {
        "/tidoc/core/windows/tidoc-core-windows-v0.5.0-beta.1.exe": core_bytes,
        "/tidoc/core/windows/tidoc-core-windows-v0.5.0-beta.1-update.zip": auto_bytes,
        "/tidoc/print/windows/tidoc-print-windows-v0.1.25.exe": print_bytes,
    }

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            payload = routes.get(self.path)
            if payload is None:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format, *args):
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_address[1]}/tidoc"
        manifest_path = tmp_path / "manifest-beta.json"
        manifest = {
            "schema": 1,
            "components": {
                "core": {
                    "latest": "0.5.0-beta.1",
                    "platforms": {
                        "windows": {
                            "url": f"{base}/core/windows/tidoc-core-windows-v0.5.0-beta.1.exe",
                            "size": len(core_bytes),
                            "sha256": hashlib.sha256(core_bytes).hexdigest(),
                            "auto_update": {
                                "url": f"{base}/core/windows/tidoc-core-windows-v0.5.0-beta.1-update.zip",
                                "size": len(auto_bytes),
                                "sha256": hashlib.sha256(auto_bytes).hexdigest(),
                            },
                        }
                    },
                },
                "print": {
                    "latest": "0.1.25",
                    "platforms": {
                        "windows": {
                            "url": f"{base}/print/windows/tidoc-print-windows-v0.1.25.exe",
                            "size": len(print_bytes),
                            "sha256": hashlib.sha256(print_bytes).hexdigest(),
                        }
                    },
                },
            },
        }
        manifest_path.write_text(json.dumps(manifest), "utf-8")

        verified = verify_manifest.verify_manifest_assets(manifest_path, retries=1, retry_delay=0.0)
        assert len(verified) == 3

        # Simulate stale CDN cache serving different bytes for the print URL.
        routes["/tidoc/print/windows/tidoc-print-windows-v0.1.25.exe"] = b"stale-beta6-bytes"
        with pytest.raises(RuntimeError, match="Asset mismatch for print.windows.installer"):
            verify_manifest.verify_manifest_assets(manifest_path, retries=1, retry_delay=0.0)

        # Simulate missing URL.
        del routes["/tidoc/print/windows/tidoc-print-windows-v0.1.25.exe"]
        with pytest.raises(RuntimeError, match="Failed to GET"):
            verify_manifest.verify_manifest_assets(manifest_path, retries=1, retry_delay=0.0)
    finally:
        server.shutdown()
        server.server_close()

    plan_path = tmp_path / "upload_plan.tsv"
    plan_path.write_text(
        "release/tidoc-core-windows-v0.5.0-beta.1.exe\ttidoc/core/windows/tidoc-core-windows-v0.5.0-beta.1.exe\n"
        "release/tidoc-print-windows-v0.1.25.exe\ttidoc/print/windows/tidoc-print-windows-v0.1.25.exe\n",
        "utf-8",
    )
    existing = {"tidoc/core/windows/tidoc-core-windows-v0.5.0-beta.1.exe"}
    checked = verify_manifest.check_upload_plan_immutable(
        plan_path,
        coscli_bin="coscli",
        bucket_alias="my-cos",
        exists_fn=lambda _bin, _alias, key: key in existing,
    )
    assert checked == ["tidoc/print/windows/tidoc-print-windows-v0.1.25.exe"]

    existing.add("tidoc/print/windows/tidoc-print-windows-v0.1.25.exe")
    with pytest.raises(RuntimeError, match="Refusing to overwrite already-published component object in COS"):
        verify_manifest.check_upload_plan_immutable(
            plan_path,
            coscli_bin="coscli",
            bucket_alias="my-cos",
            exists_fn=lambda _bin, _alias, key: key in existing,
        )


def test_release_workflow_enforces_manifest_reuse_and_verification_order():
    workflow = (Path(__file__).resolve().parents[1] / ".github" / "workflows" / "release.yml").read_text("utf-8")
    assert '--stable-manifest "https://img.bitfsae.com/tidoc/manifest.json"' in workflow
    assert '--beta-manifest "https://img.bitfsae.com/tidoc/manifest-beta.json"' in workflow
    immutable_pos = workflow.index("scripts/verify_manifest.py cos-immutable")
    upload_pos = workflow.index("Upload release files")
    assets_pos = workflow.index("scripts/verify_manifest.py assets")
    manifest_pos = workflow.index("Upload manifest last")
    manifest_url_pos = workflow.index("scripts/verify_manifest.py manifest-url")
    assert immutable_pos < upload_pos < assets_pos < manifest_pos < manifest_url_pos
