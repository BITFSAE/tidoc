"""Select optional daily CI jobs. Release builds never use these filters."""

import json
import os
import subprocess


def targets(paths: list[str]) -> tuple[bool, bool]:
    """Return (macOS tests, Linux packages and desktop tests)."""
    if not paths:
        return True, True
    mac = linux = False
    for path in paths:
        if path.startswith(("icon/macos/", "packaging/macos/")) or path in {
            "tidoc/services/macos_documents.py", "tidoc/services/verification_macos.py",
            "tests/test_macos_documents.py", "tests/test_verification_macos.py",
        }:
            mac = True
        elif path.startswith("packaging/linux/") or path in {
            "tidoc/services/verification_linux.py", "tests/test_verification_linux.py",
        }:
            linux = True
        elif path.startswith(("docs/", "frontend/tests/", "packaging/windows/", "icon/windows/")) or path in {
            "AGENTS.md", "README.md", "CHANGELOG.md", "DESIGN.md", "CONTRIBUTING.md",
            "tidoc/services/verification_windows.py", "tests/test_verification_windows.py",
            "tests/verification_windows_smoke.py",
        }:
            continue
        elif path.startswith("frontend/src/") and path.endswith((".vue", ".css", ".ts")):
            if path.startswith(("frontend/src/api/", "frontend/src/workspace/startup/")) or path in {
                "frontend/src/App.vue", "frontend/src/main.ts", "frontend/src/app.ts",
                "frontend/src/mount.ts", "frontend/src/api.ts", "frontend/src/bridge.d.ts",
                "frontend/src/workspace/bootstrap.ts", "frontend/src/workspace/startup.ts",
                "frontend/src/workspace/help.ts", "frontend/src/workspace/drop.ts",
            }:
                return True, True
        else:
            return True, True
    return mac, linux


def changed_paths(event: str, base: str, head: str) -> list[str]:
    if event not in {"push", "pull_request"} or not base.strip("0") or not head:
        return []
    revisions = f"{base}...{head}" if event == "pull_request" else f"{base}..{head}"
    # Include both paths of a rename, even when the destination is documentation.
    diff = subprocess.run(
        ["git", "diff", "--no-renames", "--name-only", "-z", revisions, "--"],
        stdout=subprocess.PIPE,
    )
    if diff.returncode:
        print("Cannot compare revisions, running all checks.")
        return []
    return [os.fsdecode(p) for p in diff.stdout.split(b"\0") if p]


if __name__ == "__main__":
    paths = changed_paths(os.environ["GITHUB_EVENT_NAME"], os.environ["BASE_SHA"], os.environ["HEAD_SHA"])
    mac, linux = targets(paths)
    runners = ["ubuntu-latest", "windows-latest"]
    if mac:
        runners.append("macos-latest")
    print(f"Changed paths: {len(paths)}, runners: {runners}, Linux desktop: {linux}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"os={json.dumps(runners)}", file=output)
        print(f"linux={json.dumps(linux)}", file=output)
