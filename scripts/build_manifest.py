#!/usr/bin/env python3
"""Generate tidoc COS update manifest and upload plan.

Expected release file names:
- tidoc-core-windows-v0.1.20.exe
- tidoc-core-windows-v0.1.21-beta.1.exe  (pre-release: published to manifest-beta.json only)
- tidoc-core-windows-v0.1.20-update.zip
- tidoc-core-macos-v0.1.20.dmg
- tidoc-core-macos-v0.1.20-update.zip
- tidoc-print-windows-v0.1.19.exe
- tidoc-print-macos-v0.1.19.zip
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from release_version import is_prerelease, validate_version, version_lt

BASE_URL = "https://img.bitfsae.com/tidoc"
STABLE_OUT = "manifest.json"
BETA_OUT = "manifest-beta.json"
DEFAULT_UPLOAD_PLAN = "upload_plan.tsv"
# 版本可带预发布后缀（0.1.39-beta.1）。预发布部分按「尽量短」匹配，所以稳定版的 "-update.zip" 不会被当成预发布后缀；
# 预发布标识只允许字母数字和点（见 release_version.py），否则这里无法和固定的文件后缀区分。
NAME_RE = re.compile(
    r"^tidoc-(?P<component>core|print|ocr)-(?P<platform>windows|macos|linux|linux-appimage)-v"
    r"(?P<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*?)??)"
    r"(?P<suffix>-update\.zip|\.exe|\.dmg|\.deb|\.AppImage|\.zip)$"
)

COMPONENT_META = {
    "core": {"name": "tidoc 核心", "entrypoint": "app"},
    "print": {"name": "打印导出组件", "entrypoint": "subprocess"},
    "ocr": {"name": "OCR 识别组件", "entrypoint": "subprocess"},
}

EXECUTABLES = {
    ("core", "windows"): "tidoc.exe",
    ("core", "linux"): "tidoc",
    ("core", "linux-appimage"): "tidoc",
    ("core", "macos"): "tidoc.app",
    ("print", "windows"): "tidoc_print.exe",
    ("print", "macos"): "tidoc_print",
    ("ocr", "windows"): "tidoc_ocr.exe",
    ("ocr", "macos"): "tidoc_ocr",
}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--release-dir", default="release", help="directory containing release files")
    parser.add_argument("--version", required=True, help="release version without leading v")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--out", default=None, help="default: manifest.json, or manifest-beta.json for a pre-release")
    parser.add_argument("--upload-plan", default=DEFAULT_UPLOAD_PLAN)
    parser.add_argument("--notes", default="", help="single line changelog")
    parser.add_argument("--notes-file", default="", help="JSON array of user-facing changelog entries")
    parser.add_argument(
        "--stable-manifest",
        default="",
        help="URL or path of the published stable manifest.json. Required for a pre-release: optional "
        "components (print, OCR) whose version the stable manifest already serves are not republished, "
        "and on stable releases their existing published metadata and files are reused unchanged.",
    )
    parser.add_argument(
        "--beta-manifest",
        default="",
        help="URL or path of the published beta manifest-beta.json. Optional components (print, OCR) "
        "whose version is already published there are reused without re-uploading so existing CDN/COS "
        "artifacts remain immutable.",
    )
    parser.add_argument("--min-supported-version", default="0.1.0")
    parser.add_argument("--force-update", action="store_true")
    args = parser.parse_args()

    if args.notes_file:
        notes = json.loads(Path(args.notes_file).read_text("utf-8"))
        if not isinstance(notes, list) or not all(isinstance(item, str) for item in notes):
            raise SystemExit("--notes-file must contain a JSON array of strings")
        args.release_notes = notes
    else:
        args.release_notes = [args.notes] if args.notes else []

    try:
        validate_version(args.version)
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    prerelease = is_prerelease(args.version)
    if args.out is None:
        args.out = BETA_OUT if prerelease else STABLE_OUT
    if prerelease and not args.stable_manifest:
        raise SystemExit(
            "A pre-release needs --stable-manifest so it never overwrites a component file "
            "that the stable manifest still points at."
        )
    stable_components = _published_components(args.stable_manifest, "stable") if args.stable_manifest else {}
    beta_components = _published_components(args.beta_manifest, "beta") if args.beta_manifest else {}
    release_dir = Path(args.release_dir)
    components: dict[str, dict] = {}
    upload_rows: list[tuple[Path, str]] = []

    for path in sorted(p for p in release_dir.iterdir() if p.is_file()):
        match = NAME_RE.match(path.name)
        if not match:
            continue
        info = match.groupdict()
        # The core follows the release tag. Optional components use their own
        # package versions, so an unchanged print component does not become a
        # fake update whenever the core ships.
        if info["component"] == "core" and info["version"] != args.version:
            continue
        component = info["component"]
        version = info["version"]
        platform = info["platform"]
        linux_suffix = {"linux": ".deb", "linux-appimage": ".AppImage"}.get(platform)
        if linux_suffix:
            if component != "core" or info["suffix"] != linux_suffix:
                continue
        elif info["suffix"] in {".deb", ".AppImage"}:
            continue
        key = f"tidoc/{component}/{platform}/{path.name}"
        url = f"{args.base_url.rstrip('/')}/{component}/{platform}/{path.name}"

        reused_source: tuple[str, dict] | None = None
        if component != "core":
            stable_block = stable_components.get(component)
            stable_ver = str((stable_block or {}).get("latest") or "")
            if stable_ver and version_lt(version, stable_ver):
                raise SystemExit(
                    f"Component {component} {version} is older than the published stable version {stable_ver}."
                )
            beta_block = beta_components.get(component)
            beta_ver = str((beta_block or {}).get("latest") or "")
            if prerelease and beta_ver and version_lt(version, beta_ver):
                raise SystemExit(
                    f"Component {component} {version} is older than the published beta version {beta_ver}."
                )
            if prerelease and stable_ver == version:
                # The stable channel serves this exact file, and beta clients merge both manifests.
                # Skipping it keeps manifest-beta.json minimal and prevents overwriting COS bytes.
                print(f"Skip {path.name}: already published by the stable manifest")
                continue
            reused_source = _find_reusable_source(
                component,
                version,
                [("stable", stable_block), ("beta", beta_block)],
            )

        existing_block = reused_source[1] if reused_source else None
        comp = components.setdefault(
            component,
            _component_block(component, version, args, existing=existing_block),
        )
        if comp["latest"] != version:
            raise SystemExit(
                f"Component {component} has inconsistent artifact versions: "
                f"{comp['latest']} and {version}."
            )

        reused_asset = (
            _reusable_platform_asset(reused_source[0], reused_source[1], component, version, platform, path.name, key)
            if reused_source
            else None
        )
        if reused_asset is not None:
            comp["platforms"][platform] = reused_asset
            print(f"Reuse {path.name}: already published by the {reused_source[0]} manifest")
            continue

        asset = {
            "filename": path.name,
            "url": url,
            "key": key,
            "sha256": sha256_file(path),
            "size": path.stat().st_size,
            "format": _format_for(path),
            "executable_name": EXECUTABLES.get((component, platform), ""),
        }
        if component == "core" and path.name.endswith("-update.zip"):
            asset["root_name"] = "tidoc.app" if platform == "macos" else "tidoc"
            platform_block = comp["platforms"].setdefault(platform, {})
            platform_block["auto_update"] = asset
        else:
            existing_auto = (comp["platforms"].get(platform) or {}).get("auto_update")
            comp["platforms"][platform] = asset
            if existing_auto:
                comp["platforms"][platform]["auto_update"] = existing_auto
        upload_rows.append((path, key))

    if "core" not in components:
        raise SystemExit("No core release files found.")

    manifest = {
        "schema": 1,
        "app": "tidoc",
        "channel": "beta" if prerelease else "stable",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "base_url": args.base_url.rstrip("/"),
        "components": components,
    }
    out_path = release_dir / args.out
    out_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8")
    plan_path = release_dir / args.upload_plan
    plan_lines = [f"{path}\t{key}" for path, key in upload_rows]
    plan_path.write_text("\n".join(plan_lines) + "\n", "utf-8")
    print(f"Wrote {out_path}")
    print(f"Wrote {plan_path}")
    return 0


def _published_components(source: str, label: str) -> dict[str, dict]:
    """Read component blocks from a published manifest URL or local JSON path."""
    try:
        if re.match(r"^https?://", source):
            request = urllib.request.Request(source, headers={"User-Agent": "tidoc-release"})
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
        else:
            raw = Path(source).read_bytes()
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("manifest root must be a JSON object")
        components = payload.get("components")
        if components is None:
            components = {}
        if not isinstance(components, dict):
            raise ValueError("manifest components must be a JSON object")
    except (OSError, ValueError) as exc:
        raise SystemExit(f"Cannot read the {label} manifest {source}: {exc}") from exc
    return {
        name: block
        for name, block in components.items()
        if isinstance(block, dict)
    }


def _find_reusable_source(
    component: str,
    version: str,
    candidates: list[tuple[str, dict | None]],
) -> tuple[str, dict] | None:
    for label, block in candidates:
        if isinstance(block, dict) and str(block.get("latest") or "") == version:
            return label, block
    return None


def _reusable_platform_asset(
    label: str,
    block: dict,
    component: str,
    version: str,
    platform: str,
    expected_filename: str,
    expected_key: str,
) -> dict | None:
    platforms = block.get("platforms")
    if not isinstance(platforms, dict) or platform not in platforms:
        return None
    asset = platforms.get(platform)
    if not isinstance(asset, dict):
        raise SystemExit(
            f"Published {label} manifest has invalid metadata for {component} {version} ({platform})."
        )
    sha256 = asset.get("sha256")
    size = asset.get("size")
    url = asset.get("url")
    filename = asset.get("filename")
    key = asset.get("key")
    valid_sha = isinstance(sha256, str) and bool(re.fullmatch(r"[0-9a-f]{64}", sha256.lower()))
    valid_size = isinstance(size, int) and not isinstance(size, bool) and size > 0
    if (
        filename != expected_filename
        or key != expected_key
        or not isinstance(url, str)
        or not url
        or not valid_sha
        or not valid_size
    ):
        raise SystemExit(
            f"Published {label} manifest has incomplete or mismatched metadata for "
            f"{component} {version} ({platform}): expected {expected_filename}."
        )
    return dict(asset)


def _component_block(component: str, version: str, args, *, existing: dict | None = None) -> dict:
    meta = COMPONENT_META[component]
    if existing is not None:
        release_date = str(existing.get("release_date") or datetime.now(timezone.utc).date().isoformat())
        min_supported = str(existing.get("min_supported_version") or args.min_supported_version)
        force_update = bool(existing.get("force_update", args.force_update))
        notes = list(existing.get("notes") or [])
    else:
        release_date = datetime.now(timezone.utc).date().isoformat()
        min_supported = args.min_supported_version
        force_update = bool(args.force_update)
        notes = args.release_notes if component == "core" or version == args.version else []
    return {
        "name": meta["name"],
        "latest": version,
        "min_supported_version": min_supported,
        "force_update": force_update,
        "entrypoint": meta["entrypoint"],
        "release_date": release_date,
        "notes": notes,
        "platforms": {},
    }


def _format_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".exe":
        return "exe"
    if suffix == ".dmg":
        return "dmg"
    if suffix == ".zip":
        return "zip"
    return suffix.lstrip(".") or "binary"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


if __name__ == "__main__":
    raise SystemExit(main())
