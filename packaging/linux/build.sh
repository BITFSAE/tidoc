#!/bin/bash
set -euo pipefail
version=${1:?version required}
python scripts/set_version.py "$version"
npm --prefix frontend ci
npm --prefix frontend run build
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
app=$root/AppDir
usr=$app/usr
lib=$usr/lib/tidoc
mkdir -p "$lib" "$usr/bin" release
uv python install 3.12 --install-dir "$root/runtime" --no-bin
mv "$root"/runtime/cpython-3.12.*-linux-x86_64-gnu "$lib/python"
site=$lib/python/lib/python3.12/site-packages
uv pip install --python "$lib/python/bin/python3" --target "$site" \
    -r requirements.txt -r requirements-print.txt -r requirements-ocr.txt 'PyGObject==3.48.2'
cp -a tidoc tidoc_print tidoc_ocr schemas "$site/"
find "$lib" -type d -name __pycache__ -prune -exec rm -rf {} +
cat > "$usr/bin/tidoc" <<'RUN'
#!/bin/sh
base=$(dirname "$(readlink -f "$0")")/../lib/tidoc
export TIDOC_LINUX_PACKAGE=deb
if [ -f "$base/appimage" ]; then export TIDOC_LINUX_PACKAGE=appimage; fi
exec "$base/python/bin/python3" -IB -m tidoc "$@"
RUN
chmod +x "$usr/bin/tidoc"
install -Dm644 packaging/linux/tidoc.desktop "$usr/share/applications/tidoc.desktop"
install -Dm644 packaging/linux/tidoc.xml "$usr/share/mime/packages/tidoc.xml"
icon=$usr/share/icons/hicolor/256x256/apps/tidoc.png
mkdir -p "$(dirname "$icon")"
"$lib/python/bin/python3" -I -c 'from PIL import Image; import sys; Image.open("icon/source/icon-master.png").resize((256,256)).save(sys.argv[1])' "$icon"
desktop-file-validate "$usr/share/applications/tidoc.desktop"
mkdir "$app/DEBIAN"
cat > "$app/DEBIAN/control" <<DEB
Package: tidoc
Version: ${version/-beta./~beta.}
Architecture: amd64
Maintainer: BITFSAE <noreply@github.com>
Depends: gir1.2-webkit2-4.1, gir1.2-gtk-3.0, libgirepository-1.0-1, xdg-utils, shared-mime-info, desktop-file-utils
Recommends: fonts-noto-cjk, poppler-utils, tesseract-ocr, tesseract-ocr-eng
Description: Tidoc invoice and reimbursement manager
DEB
dpkg-deb --root-owner-group --build "$app" "release/tidoc-core-linux-v$version.deb"
rm -r "$app/DEBIAN"
touch "$lib/appimage"
cp "$icon" "$app/tidoc.png"
cp packaging/linux/tidoc.desktop "$app/"
ln -s usr/bin/tidoc "$app/AppRun"
curl -fsSL --retry 3 https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage -o "$root/tool"
chmod +x "$root/tool"
ARCH=x86_64 "$root/tool" --appimage-extract-and-run "$app" "release/tidoc-core-linux-appimage-v$version.AppImage"
