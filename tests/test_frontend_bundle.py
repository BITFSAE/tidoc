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
    api.set_app_preference("tidoc.palette", "grove")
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


def _read_ts_bridge_spec(frontend: Path) -> dict:
    """Parse PywebviewBridgeContracts in bridge.d.ts and Api bindings in api.ts."""
    script = r"""
const ts = require('typescript');
const fs = require('node:fs');

const bridgeFile = ts.createSourceFile(
  'bridge.d.ts',
  fs.readFileSync('src/bridge.d.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);
const contracts = {};
for (const stmt of bridgeFile.statements) {
  if (ts.isInterfaceDeclaration(stmt) && stmt.name.text === 'PywebviewBridgeContracts') {
    for (const member of stmt.members) {
      if (ts.isPropertySignature(member) && member.name && member.type && ts.isFunctionTypeNode(member.type)) {
        contracts[member.name.text] = member.type.parameters.map((param) => ({
          name: param.name.getText(bridgeFile),
          optional: Boolean(param.questionToken),
          type: param.type ? param.type.getText(bridgeFile).replace(/\s+/g, ' ') : '',
        }));
      }
    }
  }
}

const apiFile = ts.createSourceFile(
  'api.ts',
  fs.readFileSync('src/api.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);
const bindings = [];
const helpers = new Set(['bridge', 'bridgeWith', 'bridgeNullable', 'bridgeAdapt']);
function visit(node, currentBinding) {
  if (ts.isCallExpression(node)) {
    const callee = node.expression.getText(apiFile);
    if (helpers.has(callee) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      const entry = { helper: callee, method: node.arguments[0].text, invokeArities: [] };
      bindings.push(entry);
      for (const arg of node.arguments.slice(1)) visit(arg, entry);
      return;
    }
    if (callee === 'invoke' && currentBinding) {
      currentBinding.invokeArities.push(node.arguments.length);
    }
    if (callee === 'call' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      bindings.push({
        helper: 'call',
        method: node.arguments[0].text,
        invokeArities: [node.arguments.length - 1],
      });
    }
  }
  ts.forEachChild(node, (child) => visit(child, currentBinding));
}
visit(apiFile, null);
console.log(JSON.stringify({ contracts, bindings }));
"""
    return json.loads(subprocess.check_output(["node", "-e", script], cwd=frontend))


def _assert_ts_type_compatible(method: str, param_name: str, annotation: str, ts_type: str) -> None:
    """Verify reliable Python parameter annotations match the declared TS bridge parameter."""
    if "None" in annotation:
        assert "null" in ts_type, f"{method}.{param_name}: Python '{annotation}' requires null in TS '{ts_type}'"
    base = annotation.replace("| None", "").strip()
    expected = {
        "bool": ("boolean",),
        "int": ("number",),
        "str": ("string",),
        "list[str]": ("string[]",),
        "dict": ("Record<", "ApiRecord", "Partial<"),
    }.get(base)
    if expected:
        assert any(token in ts_type for token in expected), (
            f"{method}.{param_name}: Python '{annotation}' incompatible with TS '{ts_type}'"
        )


def test_bridge_calls_match_python_method_signatures():
    """Verify TS bridge contracts, Api bindings, and Python Api signatures stay aligned."""
    frontend = Path(__file__).resolve().parents[1] / "frontend"
    spec = _read_ts_bridge_spec(frontend)
    contracts: dict[str, list[dict]] = spec["contracts"]
    bindings: list[dict] = spec["bindings"]
    assert contracts
    assert bindings

    bound_methods = [entry["method"] for entry in bindings]
    assert len(bound_methods) == len(set(bound_methods)), "Duplicate bridge bindings in api.ts"
    assert set(contracts) == set(bound_methods)

    for name, ts_params in contracts.items():
        method = getattr(Api, name, None)
        assert callable(method), f"Declared bridge method Api.{name} missing in Python"
        sig = inspect.signature(method)
        py_params = [p for p in sig.parameters.values() if p.name != "self"]
        assert len(ts_params) == len(py_params), (
            f"Api.{name} arity mismatch: TS={len(ts_params)} vs Python={len(py_params)}"
        )
        for ts_param, py_param in zip(ts_params, py_params):
            py_optional = py_param.default is not inspect.Parameter.empty
            assert ts_param["optional"] == py_optional, (
                f"Api.{name}.{ts_param['name']} optionality mismatch: "
                f"TS={ts_param['optional']} vs Python={py_optional}"
            )
            if py_param.default is None:
                assert "null" in ts_param["type"], (
                    f"Api.{name}.{ts_param['name']} defaults to None in Python but TS is '{ts_param['type']}'"
                )
            if py_param.annotation is not inspect.Parameter.empty:
                _assert_ts_type_compatible(name, ts_param["name"], str(py_param.annotation), ts_param["type"])

    for entry in bindings:
        name = entry["method"]
        sig = inspect.signature(getattr(Api, name))
        if entry["helper"] == "bridge":
            arities = [len(contracts[name])]
        else:
            arities = entry["invokeArities"]
            assert arities, f"Api wrapper for '{name}' never invokes bridge"
        for count in arities:
            try:
                sig.bind(None, *([None] * count))
            except TypeError as error:
                pytest.fail(f"Api.{name} called with {count} arguments: {error}")
