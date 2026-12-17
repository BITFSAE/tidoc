import { toast } from './common';
import { init } from './startup';

window.addEventListener('error', (e) => {
  const msg = e.error ? e.error.message : e.message;
  if (msg && !/TSMMenuKey|NSSoftLinking/i.test(msg)) toast('JS 错误：' + msg, 'err');
});
window.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason && (e.reason.message || String(e.reason));
  if (msg) toast(msg, 'err');
});

// ------------------------------------------------------------------ 启动
window.addEventListener('DOMContentLoaded', init);
