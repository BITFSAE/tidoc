#!/bin/bash
set -xeuo pipefail
export HOME=$(mktemp -d)
export XDG_DATA_HOME=$HOME/data
export LANG=C.UTF-8
trap 'rm -rf "$HOME"' EXIT
tidoc --self-test
python=/usr/lib/tidoc/python/bin/python3
"$python" -IB -m tidoc_print --self-test
"$python" -IB -m tidoc_ocr --self-test
echo sample > "$HOME/测试.tidoc"
smoke() {
    rm -f "$HOME/ready"
    "$@" --update-health-file "$HOME/ready" &
    pid=$!
    for i in {1..90}; do
        if test -s "$HOME/ready"; then
            cat "$HOME/ready"
            kill "$pid"
            wait "$pid" || true
            return
        fi
        kill -0 "$pid" || return 1
        sleep 1
    done
    echo "Desktop did not signal readiness"
    kill "$pid"
    return 1
}
smoke tidoc
chmod +x release/*.AppImage
release/*.AppImage --appimage-extract >/dev/null
squashfs-root/AppRun --self-test
smoke squashfs-root/AppRun
gio info -a standard::content-type "$HOME/测试.tidoc" | grep application/x-tidoc
gio mime application/x-tidoc | grep tidoc.desktop
timeout 75 "$python" -IB /src/packaging/linux/check_print.py
