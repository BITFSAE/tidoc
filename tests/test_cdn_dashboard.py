import gzip
import json
from collections import Counter
from pathlib import Path

import pytest


@pytest.fixture
def dashboard(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "scripts"))
    import cdn_dashboard
    return cdn_dashboard


def line(time, status=200, method="GET", path="core/windows/tidoc-core-windows-v0.1.44.exe"):
    return (f'{time} 192.0.2.8 img.bitfsae.com /tidoc/{path}?token=hidden 400 22 26 '
            f'{status} NULL 1 "test client" "0-399" {method} HTTPS hit 1234\n')


def test_offline_import(dashboard, tmp_path, monkeypatch):
    log = tmp_path / "test.gz"
    with gzip.open(log, "wt") as stream:
        stream.write(line("20261230235500", 206))
        stream.write(line("[2026-12-31 00:05:00]", 206).replace(" hit 1234", " hit"))
        stream.write(line("20261231004000"))
        stream.write(line("20261231004100", 404))
        stream.write(line("20261231004200", method="HEAD"))
        stream.write(line("20261231004300", path="manifest-beta.json"))
        stream.write(line("20261231004400").replace("img.bitfsae.com", "example.com"))
        stream.write("broken /tidoc/\n")
    stats = Counter()
    report = dashboard.report(dashboard.events([log, log], stats))
    assert stats == {"skipped": 1}
    assert report["全部"] == dict(安装包=2, 检查更新=1, ips=1, active=1, bytes=2000,
                               requests=4, errors=1, ranking=[["安装包", "windows", "0.1.44", 2]])
    assert report["月"]["2026-12-01"] == report["周"]["2026-12-28"] == report["全部"]
    assert report["日"]["2026-12-31"]["安装包"] == 2
    output = tmp_path / "dashboard.html"
    monkeypatch.setattr("sys.argv", ["script", str(tmp_path), "-o", str(output)])
    dashboard.main()
    html = output.read_text(encoding="utf8")
    assert all(s not in html for s in ("192.0.2.8", "hidden", "test client", "__DATA__"))


def test_assets(dashboard):
    assert dashboard.classify("/tidoc/core/macos/tidoc-core-macos-v1.2.3-beta.1-update.zip") == (
        "核心更新", "macos", "1.2.3-beta.1")
    assert dashboard.classify("/tidoc/ocr/windows/tidoc-ocr-windows-v1.2.3.exe")[0] == "OCR"
    assert dashboard.classify("/tidoc/print/macos/tidoc-print-macos-v1.2.3.zip")[0] == "打印导出"
    assert dashboard.classify("/tidoc/core/linux-appimage/tidoc-core-linux-appimage-v1.2.3.AppImage")[0] == "安装包"
    with pytest.raises(ValueError):
        dashboard.report([])


def test_fetch(dashboard, monkeypatch, tmp_path):
    def query(cmd):
        area = cmd[cmd.index("--Area") + 1]
        return json.dumps({"DomainLogs": [{"LogPath": f"http://example.com/{area}.gz?signature=private"}]})

    def download(url, path):
        assert url.startswith("https://")
        path.write_bytes(gzip.compress(line("20261231004000").encode()))

    monkeypatch.setattr(dashboard.subprocess, "check_output", query)
    monkeypatch.setattr(dashboard.urllib.request, "urlretrieve", download)
    dashboard.fetch(1, tmp_path)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["mainland-mainland.gz", "overseas-overseas.gz"]
