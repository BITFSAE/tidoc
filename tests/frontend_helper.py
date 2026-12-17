"""Test-only helper for loading and running migrated TypeScript frontend sources in Node."""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIR = ROOT / "frontend"
FRONTEND_SRC = FRONTEND_DIR / "src"
WEB_DIR = ROOT / "tidoc" / "web"
TS_VM = Path(__file__).resolve().with_name("ts_vm.cjs")


def require_node_and_ts() -> str:
    """Return the Node executable path or skip if Node/TypeScript frontend deps are missing."""
    node = shutil.which("node")
    if not node:
        pytest.skip("需要 Node 执行前端源码")
    if not (FRONTEND_DIR / "node_modules" / "typescript").exists() or not (FRONTEND_DIR / "node_modules" / "jsdom").exists():
        pytest.skip("需要 frontend/node_modules (typescript, jsdom) 才能执行 TypeScript 前端测试")
    return node


def run_node_script(script: str, *args: str, timeout: int = 15, check: bool = True) -> subprocess.CompletedProcess[str]:
    """Execute a Node script with TS_VM_PATH injected as the first argument."""
    node = require_node_and_ts()
    return subprocess.run(
        [node, "-e", script, str(TS_VM), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout,
        check=check,
    )


def style_files() -> list[Path]:
    """Return frontend/src/styles/*.css paths in the exact @import order declared in index.css."""
    styles_dir = FRONTEND_SRC / "styles"
    index_css = (styles_dir / "index.css").read_text("utf-8")
    imports = re.findall(r"@import\s+['\"]\.\/([^'\"]+)['\"]\s*;", index_css)
    return [styles_dir / name for name in imports]


def read_styles_source() -> str:
    """Concatenate raw CSS source of all modules in frontend/src/styles/index.css order."""
    return "\n".join(path.read_text("utf-8") for path in style_files())
