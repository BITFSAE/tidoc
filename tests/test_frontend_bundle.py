"""Exercise the shipped classic script and the Python bridge together with fictional data."""
import inspect
import json
from pathlib import Path
import subprocess

import pytest

from scripts.docs_screenshots.bridge import make_server
from scripts.docs_screenshots.data import seed
from tidoc import app
from tidoc.api import Api


def test_missing_or_empty_bundle_fails_before_opening_window(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "web_dir", lambda: tmp_path)
    (tmp_path / "index.html").touch()
    with pytest.raises(RuntimeError, match="tidoc.js"):
        app.checked_web_entry()
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "tidoc.js").touch()
    with pytest.raises(RuntimeError, match="tidoc.js"):
        app.self_test()
    (tmp_path / "dist" / "tidoc.js").write_text(";", encoding="utf-8")
    with pytest.raises(RuntimeError, match="tidoc.css"):
        app.checked_web_entry()
    (tmp_path / "dist" / "tidoc.css").touch()
    with pytest.raises(RuntimeError, match="tidoc.css"):
        app.self_test()


def test_file_bundle_workflow(tmp_path, monkeypatch):
    for name in ("HOME", "USERPROFILE", "APPDATA", "XDG_DATA_HOME"):
        monkeypatch.setenv(name, str(tmp_path))
    api = Api(str(tmp_path / "data"))
    api.set_app_preference("tidoc.update.autoCheck", "0")
    api.set_app_preference("tidoc.usageGuide.seen.v2", "1")
    seed(api, tmp_path / "files")
    server = make_server(api, [], [], 0)
    try:
        script = Path(__file__).resolve().parents[1] / "frontend" / "test-bundle.cjs"
        result = subprocess.run(
            ["node", str(script), str(server.server_port)],
            capture_output=True, text=True, encoding="utf-8", timeout=45,
        )
        assert result.returncode == 0, result.stderr
    finally:
        server.shutdown()
        server.server_close()


def test_bridge_calls_match_python_method_signatures():
    """TypeScript checks the declared bridge. Verify the Python end without invoking it."""
    frontend = Path(__file__).resolve().parents[1] / "frontend"
    script = r"""
const ts = require('typescript');
const fs = require('node:fs');
const source = fs.readFileSync('src/api.ts', 'utf8');
const file = ts.createSourceFile('api.ts', source, ts.ScriptTarget.Latest, true);
const calls = [];
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(file) === 'call') {
    const [method, ...args] = node.arguments;
    calls.push([method.text, args.length]);
  }
  ts.forEachChild(node, visit);
}
visit(file);
console.log(JSON.stringify(calls));
"""
    calls = json.loads(subprocess.check_output(["node", "-e", script], cwd=frontend))
    assert calls
    for name, count in calls:
        method = getattr(Api, name)
        try:
            inspect.signature(method).bind(None, *([None] * count))
        except TypeError as error:
            pytest.fail(f"Api.{name} called with {count} arguments: {error}")
