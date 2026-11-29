#!/usr/bin/env python3
"""Verify release upload immutability and live manifest asset hashes."""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

IMMUTABLE_PREFIXES = ("tidoc/print/", "tidoc/ocr/")


def iter_manifest_assets(manifest: dict) -> list[tuple[str, str, str, dict]]:
    """Return (component, platform, kind, asset_dict) entries for every asset in manifest."""
    rows: list[tuple[str, str, str, dict]] = []
    components = manifest.get("components") or {}
    if not isinstance(components, dict) or not components:
        raise ValueError("Manifest contains no components.")
    for comp_name, comp in components.items():
        if not isinstance(comp, dict):
            raise ValueError(f"Invalid component block for {comp_name!r}.")
        platforms = comp.get("platforms") or {}
        if not isinstance(platforms, dict) or not platforms:
            raise ValueError(f"Component {comp_name!r} has no platforms.")
        for plat_name, asset in platforms.items():
            if not isinstance(asset, dict):
                raise ValueError(f"Invalid asset block for {comp_name}.{plat_name}.")
            rows.append((comp_name, plat_name, "installer", asset))
            auto = asset.get("auto_update")
            if isinstance(auto, dict):
                rows.append((comp_name, plat_name, "auto_update", auto))
    return rows


def download_and_hash(url: str, *, timeout: float = 120.0) -> tuple[int, str]:
    """GET the full URL body and return (byte_size, lowercase_sha256)."""
    request = urllib.request.Request(url, headers={"User-Agent": "tidoc-release-verify"})
    digest = hashlib.sha256()
    total = 0
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if getattr(response, "status", 200) != 200:
            raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
            total += len(chunk)
    return total, digest.hexdigest()


def verify_manifest_assets(
    manifest_path: Path,
    *,
    timeout: float = 120.0,
    retries: int = 3,
    retry_delay: float = 2.0,
) -> list[dict]:
    """GET every URL referenced in manifest_path and check exact size and sha256."""
    manifest = json.loads(manifest_path.read_text("utf-8"))
    results: list[dict] = []
    for comp, plat, kind, asset in iter_manifest_assets(manifest):
        url = asset.get("url")
        expected_sha = str(asset.get("sha256") or "").lower()
        expected_size = asset.get("size")
        if not isinstance(url, str) or not url:
            raise RuntimeError(f"{comp}.{plat}.{kind} is missing url")
        if not isinstance(expected_size, int) or isinstance(expected_size, bool) or expected_size <= 0:
            raise RuntimeError(f"{comp}.{plat}.{kind} has invalid size: {expected_size!r}")
        if len(expected_sha) != 64:
            raise RuntimeError(f"{comp}.{plat}.{kind} has invalid sha256: {expected_sha!r}")

        last_exc: Exception | None = None
        for attempt in range(1, max(1, retries) + 1):
            try:
                actual_size, actual_sha = download_and_hash(url, timeout=timeout)
                break
            except (urllib.error.URLError, OSError, RuntimeError) as exc:
                last_exc = exc
                if attempt >= max(1, retries):
                    raise RuntimeError(f"Failed to GET {url} after {attempt} attempts: {exc}") from exc
                time.sleep(retry_delay)
        else:
            raise RuntimeError(f"Failed to GET {url}: {last_exc}")

        if actual_size != expected_size or actual_sha != expected_sha:
            raise RuntimeError(
                f"Asset mismatch for {comp}.{plat}.{kind} ({url}): "
                f"expected size={expected_size} sha256={expected_sha}, "
                f"got size={actual_size} sha256={actual_sha}"
            )
        results.append(
            {
                "component": comp,
                "platform": plat,
                "kind": kind,
                "url": url,
                "size": actual_size,
                "sha256": actual_sha,
            }
        )
    return results


def verify_remote_manifest(manifest_path: Path, remote_url: str, *, timeout: float = 30.0) -> str:
    """Confirm the uploaded remote manifest matches the exact local file SHA256."""
    local_bytes = manifest_path.read_bytes()
    local_sha = hashlib.sha256(local_bytes).hexdigest()
    remote_size, remote_sha = download_and_hash(remote_url, timeout=timeout)
    if remote_size != len(local_bytes) or remote_sha != local_sha:
        raise RuntimeError(
            f"Remote manifest mismatch for {remote_url}: "
            f"expected size={len(local_bytes)} sha256={local_sha}, "
            f"got size={remote_size} sha256={remote_sha}"
        )
    return remote_sha


def coscli_key_exists(coscli_bin: str, bucket_alias: str, cos_key: str) -> bool:
    """Return True if coscli ls reports cos_key already exists in COS."""
    target = f"cos://{bucket_alias}/{cos_key}"
    proc = subprocess.run(
        [coscli_bin, "ls", target],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"coscli ls failed for {target} (rc={proc.returncode}): {proc.stderr.strip()}")
    for line in proc.stdout.splitlines():
        first_col = line.split("|", 1)[0].strip()
        if first_col == cos_key:
            return True
    return False


def check_upload_plan_immutable(
    upload_plan_path: Path,
    *,
    coscli_bin: str,
    bucket_alias: str,
    exists_fn=coscli_key_exists,
) -> list[str]:
    """Ensure no immutable component key (print/OCR) in upload_plan.tsv already exists in COS."""
    checked: list[str] = []
    for raw_line in upload_plan_path.read_text("utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) != 2:
            raise RuntimeError(f"Invalid upload_plan.tsv line: {raw_line!r}")
        _, cos_key = parts
        if not cos_key.startswith(IMMUTABLE_PREFIXES):
            continue
        checked.append(cos_key)
        if exists_fn(coscli_bin, bucket_alias, cos_key):
            raise RuntimeError(
                f"Refusing to overwrite already-published component object in COS: {cos_key}. "
                "Bump the component version or reuse the published manifest entry."
            )
    return checked


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)

    p_assets = sub.add_parser("assets", help="GET and verify every asset URL in a manifest")
    p_assets.add_argument("--manifest", required=True, type=Path)
    p_assets.add_argument("--timeout", type=float, default=120.0)
    p_assets.add_argument("--retries", type=int, default=3)
    p_assets.add_argument("--retry-delay", type=float, default=2.0)

    p_manifest = sub.add_parser("manifest-url", help="Verify remote manifest URL matches local file")
    p_manifest.add_argument("--manifest", required=True, type=Path)
    p_manifest.add_argument("--url", required=True)
    p_manifest.add_argument("--timeout", type=float, default=30.0)

    p_cos = sub.add_parser("cos-immutable", help="Refuse uploading already-existing component keys")
    p_cos.add_argument("--upload-plan", required=True, type=Path)
    p_cos.add_argument("--coscli", default="./coscli")
    p_cos.add_argument("--bucket-alias", required=True)

    args = parser.parse_args()
    try:
        if args.command == "assets":
            verified = verify_manifest_assets(
                args.manifest,
                timeout=args.timeout,
                retries=args.retries,
                retry_delay=args.retry_delay,
            )
            for item in verified:
                print(
                    f"OK {item['component']}.{item['platform']}.{item['kind']}: "
                    f"size={item['size']} sha256={item['sha256']}"
                )
            return 0
        if args.command == "manifest-url":
            sha = verify_remote_manifest(args.manifest, args.url, timeout=args.timeout)
            print(f"OK {args.url}: sha256={sha}")
            return 0
        if args.command == "cos-immutable":
            checked = check_upload_plan_immutable(
                args.upload_plan,
                coscli_bin=args.coscli,
                bucket_alias=args.bucket_alias,
            )
            print(f"OK {len(checked)} component upload key(s) do not exist in COS yet")
            return 0
    except RuntimeError as exc:
        print(f"::error::{exc}")
        raise SystemExit(1) from exc
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
