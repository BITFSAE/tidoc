"""WebKitGTK printing for a single verification WebView."""

from __future__ import annotations


def install_pdf_print(window, session, cleanup):
    from webview.platforms.gtk import BrowserView, glib

    def connect():
        browser = BrowserView.instances.get(window.uid)
        if browser and not session.get("window_closed"):
            browser.webview.connect("print", save_pdf, session, cleanup)
        return False

    # pywebview queues creation of secondary GTK windows on this same loop.
    glib.idle_add(connect)


def save_pdf(view, operation, session, cleanup):
    from gi.repository import Gtk

    output = session.get("auto_save_path")
    if not output or session.get("auto_save_rejected"):
        return False  # let WebKit show the native dialog
    if session.get("window_closed") or session.get("auto_save_printing") or output.exists():
        return True
    session["auto_save_printing"] = True
    session["last_message"] = ""

    def failed(*args):
        session["print_error"] = str(args[-1]) if args else "missing PDF"
        session["auto_save_rejected"] = True
        session["last_message"] = "自动保存查验单失败，请点击官网“打印”另存 PDF，或上传已有查验单。"

    def finished(*args):
        if not output.is_file() and not session.get("auto_save_rejected"):
            failed()
        if session.get("auto_save_rejected"):
            output.unlink(missing_ok=True)
        session["auto_save_printing"] = False
        if session.pop("cleanup_pending", False):
            cleanup(session)

    try:
        settings = Gtk.PrintSettings.new()
        settings.set_printer("Print to File")
        settings.set(Gtk.PRINT_SETTINGS_OUTPUT_URI, output.as_uri())
        settings.set(Gtk.PRINT_SETTINGS_OUTPUT_FILE_FORMAT, "pdf")
        page = Gtk.PageSetup.new()
        page.set_paper_size(Gtk.PaperSize.new(Gtk.PAPER_NAME_A4))
        page.set_orientation(Gtk.PageOrientation.LANDSCAPE)
        operation.set_page_setup(page)
        operation.set_print_settings(settings)
        operation.connect("failed", failed)
        operation.connect("finished", finished)
        # PyGObject versions differ on escaping the former Python keyword.
        start = getattr(operation, "print_", None) or getattr(operation, "print")
        start()
    except Exception as exc:
        failed(exc)
        finished()
        return False
    return True
