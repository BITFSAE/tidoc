"""Report startup errors in a disposable CI profile."""
import faulthandler
import sys
import webview
from tidoc import app
from tidoc.api import Api
from tidoc.db.paths import resolve_data_root

faulthandler.dump_traceback_later(20, exit=True)
api = Api(resolve_data_root())
api.adapters.complete_adapter_setup(api.adapters.list_schemes()[0]["id"])
print(api.create_profile("测试", "审核"), flush=True)
index = app.checked_web_entry()
index.write_text(index.read_text().replace("<head>", """<head><script>
window.failures = [];
window.addEventListener('error', e => failures.push([e.message,e.filename,e.lineno,e.colno,String(e.error?.stack)]));
window.addEventListener('unhandledrejection', e => failures.push([String(e.reason),String(e.reason?.stack)]));
</script>"""))
original = webview.start


def report():
    import time
    w = webview.windows[0]
    print("loaded", w.events.loaded.wait(5), flush=True)
    for delay in (1, 4):
        time.sleep(delay)
        print(w.evaluate_js('''JSON.stringify([location.href, window.failures,
          Object.keys(window.pywebview?.api || {}).length, document.body.innerText.slice(0,600)])'''), flush=True)
    w.destroy()


webview.start = lambda **kw: original(report, **kw)
app.main()
