#!/bin/bash
set -euo pipefail
trap 'echo "Desktop smoke failed at $LINENO: $BASH_COMMAND"' ERR
HOME=$(mktemp -d)
export HOME
export XDG_DATA_HOME=$HOME/data
export LANG=C.UTF-8
trap 'rm -rf "$HOME"' EXIT
tidoc --self-test
python=/usr/lib/tidoc/python/bin/python3
"$python" -IB -m tidoc_print --self-test
"$python" -IB -m tidoc_ocr --self-test
echo sample > "$HOME/测试.tidoc"
smoke() {
    echo "Starting $*"
    rm -f "$HOME/ready"
    "$@" --update-health-file "$HOME/ready" &
    pid=$!
    for i in {1..35}; do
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
# First run blocks on interactive scheme selection before mark_frontend_ready.
"$python" -IB - <<'PYTHON'
from tidoc.api import Api
from tidoc.db.paths import resolve_data_root
api = Api(resolve_data_root())
scheme = next(s for s in api.adapters.list_schemes() if s["package_id"] == "org.tidoc.generic")
api.adapters.complete_adapter_setup(scheme["id"])
assert api.create_profile("测试报账人", "测试审核人")["ok"]

from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
from tidoc.services.folder_import import extract_pdf_invoice_no
number = "26952000001672381651"
scan = Image.new("RGB", (1600, 1100), "white")
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 54)
ImageDraw.Draw(scan).text((140, 200), number, font=font, fill="black")
path = Path.home() / "查验单扫描件.pdf"
scan.save(path, quality=95)
actual = extract_pdf_invoice_no(path)
assert actual == number, actual
PYTHON
smoke tidoc
chmod +x release/*.AppImage
release/*.AppImage --appimage-extract >/dev/null
squashfs-root/AppRun --self-test
smoke squashfs-root/AppRun
gio info -a standard::content-type "$HOME/测试.tidoc" | grep application/x-tidoc
gio mime application/x-tidoc | grep tidoc.desktop
timeout 75 "$python" -IB /src/packaging/linux/check_print.py
