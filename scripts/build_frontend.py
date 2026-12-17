#!/usr/bin/env python3
"""Build the Tidoc Vue 3 + TypeScript frontend bundle via Vite."""

from __future__ import annotations

import argparse
import shutil
import subprocess
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
FRONTEND_DIR = ROOT_DIR / "frontend"
DIST_BUNDLE = ROOT_DIR / "tidoc" / "web" / "dist" / "tidoc.js"


def build_frontend(*, typecheck: bool = False, frontend_dir: Path = FRONTEND_DIR) -> Path:
    """Build ``frontend/src/main.ts`` into ``tidoc/web/dist/tidoc.js`` and ``tidoc.css``."""
    package_json = frontend_dir / "package.json"
    entry_file = frontend_dir / "src" / "main.ts"
    if not package_json.is_file():
        raise RuntimeError(f"missing frontend package.json: {package_json}")
    if not entry_file.is_file():
        raise RuntimeError(f"missing frontend entrypoint: {entry_file}")
    if not (frontend_dir / "node_modules").is_dir():
        raise RuntimeError(
            f"missing frontend dependencies in {frontend_dir / 'node_modules'}; "
            "run 'npm ci' or 'npm install' in frontend/ first."
        )
    npm = shutil.which("npm")
    if not npm:
        raise RuntimeError("npm executable not found on PATH; Node.js >= 20 is required.")
    if typecheck:
        subprocess.run([npm, "run", "typecheck"], cwd=frontend_dir, check=True)
    subprocess.run([npm, "run", "build"], cwd=frontend_dir, check=True)
    dist_dir = frontend_dir.parent / "tidoc" / "web" / "dist"
    dist_bundle = dist_dir / "tidoc.js"
    dist_css = dist_dir / "tidoc.css"
    if not dist_bundle.is_file() or not dist_bundle.stat().st_size:
        raise RuntimeError(f"frontend build did not emit {dist_bundle}")
    if not dist_css.is_file() or not dist_css.stat().st_size:
        raise RuntimeError(f"frontend build did not emit {dist_css}")
    return dist_bundle


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the Tidoc frontend bundle")
    parser.add_argument("--typecheck", action="store_true", help="Run npm run typecheck before building")
    args = parser.parse_args(argv)
    bundle = build_frontend(typecheck=args.typecheck)
    print(f"built {bundle}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
