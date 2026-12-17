"""设置里的抬头与税号配置 + 双击 .tidoc 启动的回归测试。"""

import sys
import tempfile
from pathlib import Path

from tidoc.api import Api

DEFAULT_PROFILES = [
    {"name": "北京理工大学", "tax_id": "12100000400009127B"},
    {"name": "北京理工大学教育基金会", "tax_id": "53100000500021676K"},
]


def test_title_profiles_are_neutral_until_first_scheme_choice():
    api = Api(tempfile.mkdtemp())

    assert api.title_profiles()["data"]["profiles"] == []
    assert api.adapter_setup_state()["data"]["needs_selection"] is True


def test_set_title_profiles_persists_and_applies_to_new_api():
    root = tempfile.mkdtemp()
    api = Api(root)

    saved = api.set_title_profiles([
        {"name": " 复旦大学 ", "tax_id": "1210 0000-4000 0000 0a"},
        {"name": "复旦大学", "tax_id": "12100000400000000A"},
        {"name": "", "tax_id": "x"},
        {"name": "无税号大学"},
    ])
    assert saved["data"]["profiles"] == [
        {"name": "复旦大学", "tax_id": "12100000400000000A"},
        {"name": "无税号大学", "tax_id": ""},
    ]

    fresh = Api(root)
    assert fresh.title_profiles()["data"]["profiles"] == saved["data"]["profiles"]

    cleared = fresh.set_title_profiles([])
    assert cleared["data"]["profiles"] == []
    assert Api(root).title_profiles()["data"]["profiles"] == []


def test_take_launch_file_is_consumed_once():
    api = Api(tempfile.mkdtemp(), launch_file="C:/下载/报账.tidoc")

    assert api.take_launch_file()["data"]["path"] == "C:/下载/报账.tidoc"
    assert api.take_launch_file()["data"]["path"] == ""


def test_secondary_launch_files_are_queued_without_duplicates():
    api = Api(tempfile.mkdtemp())

    api.queue_launch_file("C:/下载/一.tidoc")
    api.queue_launch_file("C:/下载/一.tidoc")
    api.queue_launch_file("C:/下载/二.tidoc")

    assert api.take_launch_file()["data"]["path"] == "C:/下载/一.tidoc"
    assert api.take_launch_file()["data"]["path"] == "C:/下载/二.tidoc"
    assert api.take_launch_file()["data"]["path"] == ""


def test_launch_bindle_path_picked_from_argv(monkeypatch, tmp_path):
    from tidoc.app import _launch_bindle_path, _launch_bindle_paths

    bindle = tmp_path / "材料包.tidoc"
    second = tmp_path / "第二份.tidoc"
    bindle.write_bytes(b"x")
    second.write_bytes(b"y")

    monkeypatch.setattr(sys, "argv", ["tidoc.exe", str(bindle), "--debug", str(second), str(bindle)])
    assert _launch_bindle_path() == str(bindle)
    assert _launch_bindle_paths() == [str(bindle), str(second)]

    monkeypatch.setattr(sys, "argv", ["tidoc.exe", "--debug", str(tmp_path / "缺失.tidoc")])
    assert _launch_bindle_path() == ""
    assert _launch_bindle_paths() == []


def test_web_api_surface_has_title_profile_methods():
    import json
    from tests.frontend_helper import run_node_script

    script = r"""
const path = require('node:path');
const { createTsSandbox, FRONTEND_SRC } = require(process.argv[1]);
const calls = [];
const bridge = new Proxy({}, {
  get: (_, name) => async (...args) => {
    calls.push([String(name), args]);
    return { ok: true, data: null };
  },
});
const ctx = createTsSandbox({ window: { pywebview: { api: bridge }, addEventListener() {}, setInterval, clearInterval } });
ctx.loadTsFile(path.join(FRONTEND_SRC, 'api.ts'));
(async () => {
  await ctx.run('Api.titleProfiles()');
  await ctx.run("Api.updateScheme('s1', 'r1')");
  await ctx.run("Api.updateScheme('s1', 'r1', { titles: [] })");
  await ctx.run('Api.takeLaunchFile()');
  const hasSetTitleProfiles = ctx.run("'setTitleProfiles' in Api");
  console.log(JSON.stringify({ calls, hasSetTitleProfiles }));
})().catch((e) => { console.error(e); process.exitCode = 1; });
"""
    result = run_node_script(script)
    data = json.loads(result.stdout)
    assert data["calls"] == [
        ["title_profiles", []],
        ["update_scheme", ["s1", "r1", {}]],
        ["update_scheme", ["s1", "r1", {"titles": []}]],
        ["take_launch_file", []],
    ]
    # 抬头随方案一起保存（updateScheme），界面不再单独保存抬头。
    assert data["hasSetTitleProfiles"] is False
