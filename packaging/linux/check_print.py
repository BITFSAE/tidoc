"""Exercise the actual GTK print signal without connecting to the tax website."""
import tempfile
from pathlib import Path

import webview
from pypdf import PdfReader

from tidoc.services.verification_linux import install_pdf_print
from tidoc.api_verification import supports_pdf_print


def run():
    assert supports_pdf_print()
    window = webview.create_window("查验测试", html="<p>Tidoc 12345678 查验单</p>")
    install_pdf_print(window, session, lambda _: None)
    assert window.events.loaded.wait(20)
    window.evaluate_js("window.print()")
    from time import monotonic, sleep
    deadline = monotonic() + 30
    while not session.get("auto_save_rejected") and (
        session.get("auto_save_printing") or not output.is_file()
    ) and monotonic() < deadline:
        sleep(0.2)
    master.destroy()
    window.destroy()


with tempfile.TemporaryDirectory() as tmp:
    output = Path(tmp) / "查验单.pdf"
    session = {"auto_save_path": output}
    master = webview.create_window("Tidoc", html="<p>Local</p>")
    webview.start(run, gui="gtk")
    assert not session.get("auto_save_rejected"), session
    page = PdfReader(output).pages[0]
    assert page.mediabox.width > page.mediabox.height
    assert "12345678" in page.extract_text()
