"""tidoc 应用入口。

双击即进主界面：PyWebView 原生窗口加载 web/index.html，后端 API 通过
window.pywebview.api 暴露给前端。不开本地 HTTP 端口（设计文档第 2、4 节）。
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import warnings
from pathlib import Path
from queue import Empty, SimpleQueue

import webview

from .api import Api
from .api_shared import activate_main_window
from .single_instance import SingleInstance

WEB_DIR = Path(__file__).parent / "web"
_STDERR_SUPPRESS_PATTERNS = (
    "NSSoftLinking - The function '_TSMMenuKeyTransWithModifiersBeginWithEvent'",
    "error messaging the mach port for IMKCFRunLoopWakeUpReliable",
    "Ignoring wrong pointing object",
    # 从微信等应用拖入受保护缓存文件时 WebKit 的提示；界面已给出可读的原因和处理办法。
    "sandbox_extension_issue_file",
)
_THEME_PREFERENCE_KEY = "tidoc.themeMode"
_LIGHT_WINDOW_BACKGROUND = "#f4f1ea"
_DARK_WINDOW_BACKGROUND = "#141414"


def _install_native_stderr_filter() -> None:
    """Filter known harmless macOS framework warnings emitted below Python."""
    if sys.platform != "darwin" or "--debug" in sys.argv:
        return
    read_fd, write_fd = os.pipe()
    saved_stderr = os.dup(2)
    os.dup2(write_fd, 2)
    os.close(write_fd)

    def pump() -> None:
        pending = b""
        while True:
            chunk = os.read(read_fd, 4096)
            if not chunk:
                break
            pending += chunk
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                text = line.decode("utf-8", "replace")
                if not any(pattern in text for pattern in _STDERR_SUPPRESS_PATTERNS):
                    os.write(saved_stderr, line + b"\n")
        if pending:
            text = pending.decode("utf-8", "replace")
            if not any(pattern in text for pattern in _STDERR_SUPPRESS_PATTERNS):
                os.write(saved_stderr, pending)

    threading.Thread(target=pump, daemon=True).start()


def web_dir() -> Path:
    """Return the frontend resource directory in source and PyInstaller builds."""
    candidates: list[Path] = []
    bundle_root = getattr(sys, "_MEIPASS", "")
    if bundle_root:
        root = Path(bundle_root)
        candidates.extend((root / "tidoc" / "web", root / "web"))
    candidates.extend((
        WEB_DIR,
        Path(sys.executable).resolve().parent / "tidoc" / "web",
    ))
    for path in candidates:
        if (path / "index.html").is_file():
            return path
    return candidates[0]


def web_app_url(index: Path | None = None) -> str:
    """入口必须保持纯 file URI；Windows WebView2 会把查询参数当作文件名。"""
    page = index or (web_dir() / "index.html")
    return page.as_uri()


def checked_web_entry() -> Path:
    index = web_dir() / "index.html"
    if not index.is_file():
        raise RuntimeError(f"missing frontend entrypoint: {index}")
    hint = "请重新安装 Tidoc。" if getattr(sys, "frozen", False) else (
        "请在仓库根目录运行 npm --prefix frontend ci 和 npm --prefix frontend run build。"
    )
    bundle = index.parent / "dist" / "tidoc.js"
    if not bundle.is_file() or not bundle.stat().st_size:
        raise RuntimeError(f"未找到前端脚本 {bundle}。{hint}")
    css_bundle = index.parent / "dist" / "tidoc.css"
    if not css_bundle.is_file() or not css_bundle.stat().st_size:
        raise RuntimeError(f"未找到前端样式 {css_bundle}。{hint}")
    return index


def self_test() -> None:
    """Verify that the packaged core and its frontend resources are loadable."""
    checked_web_entry()
    from .adapters.resources import verify_core_resources

    verify_core_resources()
    _verify_qr_decoder()


# 自检用的虚构链接：.invalid 保证解析不到任何真实主机；自检只做本地编码和解码，不联网。
_SELF_TEST_QR_TEXT = "https://example.invalid/x"


def _verify_qr_decoder() -> None:
    """Round-trip a fictional QR code through the packaged QR libraries.

    Encodes with zxing-cpp, saves with Pillow (PNG and JPEG, so both codecs are exercised) and
    decodes with the same function the ticket fetch uses. Failure raises, so ``--self-test``
    exits non-zero and the release build stops. Importing alone would not catch a missing
    native library, which is why the code is actually decoded.
    """
    import io

    try:
        import zxingcpp
        from PIL import Image

        from .services import qr_fetch
    except ImportError as exc:
        raise RuntimeError(f"QR decoder libraries cannot be loaded: {exc}") from exc

    barcode = zxingcpp.create_barcode(_SELF_TEST_QR_TEXT, zxingcpp.BarcodeFormat.QRCode)
    bitmap = zxingcpp.write_barcode_to_image(barcode, scale=6)
    height, width = bitmap.shape[:2]
    gray = Image.frombytes("L", (width, height), bytes(bitmap))
    for image_format in ("PNG", "JPEG"):
        buffer = io.BytesIO()
        gray.save(buffer, format=image_format)
        try:
            texts = qr_fetch.decode_qr_texts(buffer.getvalue())
        except qr_fetch.QrFetchError as exc:
            raise RuntimeError(
                f"QR decoder failed on a {image_format} round trip: {exc.code}"
            ) from exc
        if texts != [_SELF_TEST_QR_TEXT]:
            raise RuntimeError(
                f"QR decoder returned an unexpected result on a {image_format} round trip"
            )


def _configure_webview_settings() -> None:
    """在任何原生 WebView 创建前配置查验所需的全局行为。"""
    # WebView2 只会在控件初始化时根据此设置注册证书错误处理器。tidoc 的主
    # 界面是本地文件，唯一的内嵌远程页面是用户主动打开的税务查验平台。
    webview.settings["IGNORE_SSL_ERRORS"] = sys.platform != "linux"
    webview.settings["ALLOW_DOWNLOADS"] = True
    try:
        import objc

        warnings.filterwarnings(
            "ignore",
            category=objc.ObjCPointerWarning,
            module=r"webview\.platforms\.cocoa",
        )
    except (ImportError, AttributeError):
        pass


def _enable_gtk_main_storage(window) -> None:
    # pywebview disables localStorage in private mode. Keep the ephemeral
    # WebContext but allow the offline UI to use its session-local preferences.
    gtk = sys.modules.get("webview.platforms.gtk")
    if gtk is not None:
        view = gtk.BrowserView.instances[window.uid].webview
        view.get_settings().props.enable_html5_local_storage = True


def _system_uses_dark_mode() -> bool:
    """Read the OS app-theme preference before the web view paints its first frame."""
    if sys.platform == "win32":
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            ) as key:
                value, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                return int(value) == 0
        except (OSError, ValueError, TypeError):
            return False
    if sys.platform == "darwin":
        try:
            result = subprocess.run(
                ["defaults", "read", "-g", "AppleInterfaceStyle"],
                capture_output=True,
                check=False,
                text=True,
                timeout=1,
            )
            return result.stdout.strip().lower() == "dark"
        except (OSError, subprocess.SubprocessError):
            return False
    return False


def _migrate_windows_file_icon() -> bool:
    """Point Tidoc's legacy file icon registration at the packaged executable."""
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return False
    try:
        import winreg

        executable = Path(sys.executable).resolve()
        legacy_icon = executable.with_name("tidoc-file.ico")
        key_path = r"Software\Classes\Tidoc.Bindle\DefaultIcon"
        access = winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, access) as key:
            current, _ = winreg.QueryValueEx(key, "")
            icon_path = str(current).rsplit(",", 1)[0].strip().strip('"')
            if Path(icon_path).resolve() != legacy_icon:
                return False
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, f"{executable},0")
    except (ImportError, OSError, TypeError, ValueError):
        return False

    # Ask Explorer to discard its cached association metadata immediately.
    try:
        import ctypes

        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)
    except (AttributeError, OSError):
        pass
    return True


def _initial_window_background(api: Api) -> str:
    mode = api._preference_value(_THEME_PREFERENCE_KEY, "system")
    if mode == "dark" or (mode == "system" and _system_uses_dark_mode()):
        return _DARK_WINDOW_BACKGROUND
    return _LIGHT_WINDOW_BACKGROUND


def _launch_bindle_paths() -> list[str]:
    """双击或命令行传入 .tidoc 绑定包启动时，按顺序收集全部存在的 .tidoc 路径。"""
    paths: list[str] = []
    seen: set[str] = set()
    for arg in sys.argv[1:]:
        if arg.startswith("-"):
            continue
        path = Path(arg)
        if path.suffix.lower() == ".tidoc" and path.is_file():
            value = str(path)
            if value not in seen:
                seen.add(value)
                paths.append(value)
    return paths


def _launch_bindle_path() -> str:
    """双击 .tidoc 绑定包启动时，取第一个存在的 .tidoc 参数。"""
    paths = _launch_bindle_paths()
    return paths[0] if paths else ""


def _update_health_path_from_argv(argv: list[str] | None = None) -> Path | None:
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        value = args[args.index("--update-health-file") + 1]
    except (ValueError, IndexError):
        return None
    path = Path(value)
    return path.resolve() if path.is_absolute() else None


def _serve_instance_requests(instance, api, window, stop_event, document_requests=None) -> None:
    """Forward secondary launches and native file-open events to the window."""
    while not stop_event.is_set():
        requests = instance.pop_requests()
        if document_requests is not None:
            while True:
                try:
                    requests.append({"launch_file": document_requests.get_nowait()})
                except Empty:
                    break
        if requests:
            for request in requests:
                launch_file = str(request.get("launch_file") or "")
                path = Path(launch_file) if launch_file else None
                if path and path.suffix.lower() == ".tidoc" and path.is_file():
                    api.queue_launch_file(str(path))
            activate_main_window(window)
            try:
                window.evaluate_js(
                    "window.handleSecondaryLaunch && window.handleSecondaryLaunch();"
                )
            except Exception:
                # The launch path remains queued; startup or the next activation will consume it.
                pass
        stop_event.wait(0.2)


def main() -> None:
    if "--check-data-compatibility" in sys.argv:
        from .services.startup import check_data_compatibility

        try:
            compatible = check_data_compatibility()
        except Exception:
            # An unreadable or unprovable database must never authorize a downgrade.
            compatible = False
        sys.exit(0 if compatible else 1)
    if "--self-test" in sys.argv:
        try:
            self_test()
        except Exception:
            # Windowed builds show a blocking error dialog for an uncaught exception, which would
            # leave the release smoke test (Start-Process -Wait) waiting forever. Report on stderr
            # when there is one and fail through the exit status instead.
            if sys.stderr is not None:
                import traceback

                traceback.print_exc()
            sys.exit(1)
        return
    launch_files = _launch_bindle_paths()
    instance = SingleInstance()
    if not instance.acquire():
        try:
            for launch_file in (launch_files or [""]):
                instance.send_activation(launch_file)
        except OSError:
            pass
        return
    stop_event = threading.Event()
    try:
        _migrate_windows_file_icon()
        _install_native_stderr_filter()
        from .db.paths import resolve_data_root

        from .services.startup import show_startup_error

        update_health_path = _update_health_path_from_argv()

        def show_help(exc: Exception | None = None, *, recovery: bool = False) -> None:
            # The helper window must outlive this handler; if the native window cannot be
            # created, exit non-zero instead of stacking another error dialog.
            try:
                show_startup_error(exc, update_recovery=recovery)
            except Exception:
                if sys.stderr is not None:
                    import traceback

                    traceback.print_exc()
                sys.exit(1)

        if "--update-recovery" in sys.argv:
            show_help(recovery=True)
            return
        try:
            index = checked_web_entry()
            api = Api(
                resolve_data_root(),
                launch_file=launch_files[0] if launch_files else "",
                update_health_path=update_health_path,
            )
        except Exception as exc:
            if sys.stderr is not None:
                import traceback

                traceback.print_exc()
            # The installer must detect failure immediately instead of waiting for a dialog.
            if update_health_path is not None:
                sys.exit(1)
            show_help(exc)
            return
        for extra_file in launch_files[1:]:
            api.queue_launch_file(extra_file)
        _configure_webview_settings()
        from .services.macos_documents import install_document_handler

        document_requests = SimpleQueue()
        install_document_handler(document_requests.put)
        window = webview.create_window(
            "tidoc",
            url=web_app_url(index),
            js_api=api,
            width=1160,
            height=780,
            min_size=(920, 640),
            background_color=_initial_window_background(api),
        )
        if sys.platform == "linux":
            window.events.before_show += _enable_gtk_main_storage
        api.bind_window(window)
        api.enable_native_drop(window)
        window.events.closed += stop_event.set
        threading.Thread(
            target=_serve_instance_requests,
            args=(instance, api, window, stop_event, document_requests),
            daemon=True,
            name="tidoc-instance-listener",
        ).start()
        debug = "--debug" in sys.argv
        webview.start(debug=debug)
    finally:
        stop_event.set()
        instance.release()


if __name__ == "__main__":
    main()
