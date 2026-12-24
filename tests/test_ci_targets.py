import subprocess
from pathlib import Path

import pytest

from scripts.ci_targets import changed_paths, targets


@pytest.mark.parametrize(("paths", "expected"), [
    (["docs/index.md", "frontend/src/workspace/WorkspaceTips.vue", "frontend/tests/ui.test.ts"], (False, False)),
    (["packaging/windows/tidoc.iss", "tidoc/services/verification_windows.py"], (False, False)),
    (["CHANGELOG.md", "tidoc/services/macos_documents.py"], (True, False)),
    (["packaging/linux/build.sh", "docs/start/install.md"], (False, True)),
    (["icon/macos/icon.icns", "tidoc/services/verification_linux.py"], (True, True)),
    (["frontend/src/workspace/startup.ts"], (True, True)),
    (["frontend/src/api.ts"], (True, True)),
    (["tidoc/app.py"], (True, True)),
    (["frontend/package-lock.json"], (True, True)),
    ([".github/workflows/ci.yml"], (True, True)),
    (["README.md", "unknown"], (True, True)),
    ([], (True, True)),
])
def test_optional_platforms(paths, expected):
    assert targets(paths) == expected


def test_manual_new_branch_and_missing_base_run_everything(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert targets(changed_paths("workflow_dispatch", "base", "head")) == (True, True)
    assert targets(changed_paths("push", "0" * 40, "head")) == (True, True)
    assert targets(changed_paths("push", "missing", "head")) == (True, True)


def test_push_and_pr_ranges_include_both_sides_of_rename(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)

    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "user.name=CI", "-c", "user.email=ci@example.invalid",
             "-c", "commit.gpgsign=false", *args], text=True,
        ).strip()

    def commit():
        git("add", "-A")
        git("commit", "-qm", "fixture")
        return git("rev-parse", "HEAD")

    git("init", "-q")
    Path("app.py").write_text("original")
    base = commit()
    Path("other.py").write_text("base branch only")
    upstream = commit()
    git("checkout", "--detach", "-q", base)
    Path("docs").mkdir()
    Path("app.py").rename("docs/old app.md")
    commit()
    Path("README.md").write_text("second commit")
    head = commit()
    expected = {"app.py", "docs/old app.md", "README.md"}
    assert set(changed_paths("push", base, head)) == expected
    assert set(changed_paths("pull_request", upstream, head)) == expected
