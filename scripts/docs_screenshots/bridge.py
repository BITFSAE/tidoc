"""用本机 HTTP 服务代替 PyWebView：真实前端页面，调用同一个进程里的真实 Api。

页面里注入一段脚本，把 window.pywebview.api 的每个方法转成 POST /rpc/<方法名>。
`?dialog=` 参数决定截图前打开哪个窗口或隔离哪块界面，场景都在下面的 SHIM 里写。

截图时机由一张 /ready 图片控制：它在页面脚本报告界面就绪之前不返回，Chrome 会等 load
事件，因此不会拍到加载中或窗口还没打开的画面。只监听 127.0.0.1，随进程结束关闭；
更新检查在这里换成固定的离线结果，截图过程不联网。
"""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parents[2] / "tidoc" / "web"
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf",
}
# 1×1 透明 GIF：/ready 返回它，图片加载完成后 Chrome 才会触发 load 事件。
READY_IMAGE = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!"
    b"\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
)

# 页面加载时执行：设主题、跳过首次使用指南、接上 Api，再按 ?dialog= 打开对应界面。
# 带 sprite 参数时，把指定的几张卡片搬到一个无背景的容器里，按指定高度紧挨着叠放。
SHIM = """<script>(function () {
  function reportError(error) {
    fetch("/scene-error", { method: "POST", body: String(error?.stack || error) });
  }
  window.addEventListener("error", function (event) { reportError(event.error || event.message); });
  window.addEventListener("unhandledrejection", function (event) { reportError(event.reason); });
  var query = new URLSearchParams(location.search);
  try {
    localStorage.setItem("tidoc.palette", query.get("palette") || "paper");
    localStorage.setItem("tidoc.themeMode", query.get("theme") || "dark");
    localStorage.setItem("tidoc.usageGuide.seen.v2", "1");
    localStorage.removeItem("tidoc.settings.devOptionsOpen");
  } catch (e) {}
  // 先挂一张就绪图片：/ready 在界面准备好之前不返回，load 事件随之推迟到截图时机。
  // 用 DOM 插入而不是 document.write，避免打断 head 的解析（换图表会丢掉站内样式）。
  var readyImage = document.createElement("img");
  readyImage.src = "/ready";
  readyImage.alt = "";
  readyImage.style.cssText = "position:fixed;left:-4px;top:-4px;width:1px;height:1px;opacity:0";
  document.documentElement.appendChild(readyImage);
  var signaled = false;
  function signal() { if (!signaled) { signaled = true; fetch("/scene-ready", {cache: "no-store"}); } }
  setTimeout(signal, 20000);  // 兜底：场景长时间不就绪也先拍，交给外层重试判断

  var api = {};
  %(names)s.forEach(function (name) {
    api[name] = function () {
      return fetch("/rpc/" + name, {method: "POST", body: JSON.stringify([].slice.call(arguments))})
        .then(function (response) { return response.json(); });
    };
  });
  window.pywebview = {api: api};

  function until(test, done) {
    (function poll() {
      var value = null;
      try { value = test(); } catch (e) { value = null; }
      if (value) return done(value);
      setTimeout(poll, 80);
    })();
  }
  // 多个场景共用同一份数据，启动时可能已恢复目标批次。再次点击会取消筛选。
  async function showBatch(id) {
    if (batchState.batchFilter !== id) await focusBatch(id);
  }
  function cards() { return [].slice.call(document.querySelectorAll(".entry-card")); }
  // 关掉入场动画和过渡：截图不应停在弹窗淡入、卡片放大的中间状态。
  var noMotion = document.createElement("style");
  noMotion.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
  document.addEventListener("DOMContentLoaded", function () { document.head.appendChild(noMotion); });
  // 等字体、布局和窗口进场动画结束后再报告就绪。
  function settle(delay) { setTimeout(signal, delay || 650); }
  function pickCard(title) {
    return cards().find(function (card) { return card.textContent.indexOf(title) >= 0; });
  }
  // 把一块界面放到单色底上，裁图时只留下它。width 为空时按内容宽度。
  function isolate(node, padding, width, background) {
    var box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:99999;box-sizing:border-box;overflow:hidden;" +
      "display:flex;align-items:flex-start;justify-content:center;padding:" + padding + "px;" +
      "background:" + (background || "var(--paper)");
    var inner = document.createElement("div");
    inner.style.cssText = "flex:0 0 auto;" + (width ? "width:" + width + "px;" : "");
    inner.appendChild(node);
    box.appendChild(inner);
    document.body.appendChild(box);
  }
  function isolateCard(title) {
    // 列表在宽窗口里是两列；截图用单列宽度，卡片内容才不会挤在一起。
    isolate(pickCard(title).cloneNode(true), 20, 756);
  }

  var hubShot = %(hub_shot)s;
  function hubReady(done) {
    until(function () {
      return HubUI.isConnected() && entryState.entries.some(function (entry) { return entry.id === hubShot.entryIds[0]; });
    }, done);
  }
  function hubSpace(action, done) {
    hubReady(function () {
      document.getElementById("hubBtn").click();
      until(function () {
        return document.querySelector('[data-hub-' + action + '="' + hubShot.spaceId + '"]');
      }, done);
    });
  }
  function hubPull(done) {
    hubReady(function () {
      HubUI.openPullPreview({ id: hubShot.spaceId, name: "11 月报账" });
      until(function () { return document.querySelector(".bindle-entry-row"); }, done);
    });
  }
  function hubDetail(reviewState) {
    openEntryDetail(hubShot.entryIds[0]);
    until(function () {
      return document.querySelector(".hub-detail-bar.is-" + reviewState);
    }, function () {
      // 同步后等完成提示退场，再截本机详情。
      settle(reviewState === "needs_fix" ? 3200 : 650);
    });
  }
  function detailReturnScene(mode) {
    until(function () { return entryState.entries.length > 1 && cards().length > 1; }, async function () {
      var ids = detailEntryIds(), expected = ids[mode === "next" ? 1 : 0];
      await openEntryDetail(ids[0]);
      if (mode === "next") {
        document.querySelector('[data-detail-nav="next"]').click();
        until(function () { return entryState.activeDetailEntryId === expected; }, closeDetail);
      } else closeDetail();
      function closeDetail() {
        var mask = entryState.activeDetailModal.mask;
        if (mode === "escape") mask.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
        else if (mode === "mask") {
          mask.dispatchEvent(new MouseEvent("mousedown", {bubbles: true}));
          mask.click();
        } else if (mode === "x") mask.querySelector(".modal-close").click();
        else mask.querySelector(".modal-foot .ghost").click();
        until(function () {
          var card = document.activeElement;
          return !document.getElementById("modalRoot").lastChild && card &&
            card.dataset.entryId === expected && card.classList.contains("detail-return-focus");
        }, async function () {
          if (mode === "refresh" || mode === "relist") {
            if (mode === "refresh") await refreshEntryCard(expected);
            else await refreshEntries();
          }
          var card = document.activeElement;
          if (card.dataset.entryId === expected && card.classList.contains("detail-return-focus")) settle();
        });
      }
    });
  }

  var scenes = {
    "detail-return-close": function () { detailReturnScene("close"); },
    "detail-return-next": function () { detailReturnScene("next"); },
    "detail-return-escape": function () { detailReturnScene("escape"); },
    "detail-return-mask": function () { detailReturnScene("mask"); },
    "detail-return-x": function () { detailReturnScene("x"); },
    "detail-return-refresh": function () { detailReturnScene("refresh"); },
    "detail-return-relist": function () { detailReturnScene("relist"); },
    "hub-batch-settings": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await HubUI.openBatchSharing(batchState.currentBatch);
        until(function () { return document.querySelector("#hubBatchAutoSync"); }, settle);
      });
    },
    "hub-shared-batch": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        until(function () { return document.querySelector("[data-hub-batch-mark]"); }, settle);
      });
    },
    "hub-batch-move": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await addSelectionToBatch(hubShot.entryIds.slice(0, 2));
        until(function () { return document.querySelector('[data-batch-destination]'); }, function () {
          var target = batchState.batches.find(function (batch) { return batch.name === '12 月报账'; });
          document.querySelector('[data-batch-destination="' + target.id + '"]').click();
          settle();
        });
      });
    },
    "hub-new-batch": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        newBatchFlow([]);
        until(function () { return document.querySelector('#bShared'); }, function () {
          document.querySelector('#bName').value = '12 月报账';
          document.querySelector('#bShared').checked = true;
          settle();
        });
      });
    },
    "hub-member-login": function () {
      until(function () { return profileState.profiles.length; }, async function () {
        await HubUI.openSettings();
        until(function () { return document.querySelector("#hubLoginCode"); }, settle);
      });
    },
    "hub-member-first-run": function () {
      until(function () {
        return Array.from(document.querySelectorAll(".modal-foot button")).some(function (b) {
          return b.textContent === "用团队共享区登录码登录";
        });
      }, settle);
    },
    "hub-member-setup": function () {
      hubReady(async function () {
        await HubUI.openMemberSetup();
        until(function () { return document.querySelector("[data-member-profile]"); }, settle);
      });
    },
    "hub-roster-sync": function () {
      hubReady(async function () {
        await HubUI.openRosterSync();
        until(function () { return document.querySelector("[data-roster-user]"); }, settle);
      });
    },
    "hub-member-management": function () {
      hubReady(async function () {
        await HubUI.openSettings();
        until(function () { return document.querySelector('[data-hub-section="users"]'); }, function (usersSec) {
          document.querySelectorAll('#hubAdminPanel details[data-hub-section]').forEach(function (sec) {
            sec.open = sec.dataset.hubSection === 'users';
          });
          usersSec.open = true;
          until(function () { return document.querySelector('[data-user-row]'); }, settle);
        });
      });
    },
    "hub-member-returned": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await HubUI.syncBatch(batchState.currentBatch);
        until(function () {
          return !document.querySelector(".hub-batch-bar.is-syncing")
            && document.querySelector("[data-hub-needs-fix]")
            && document.querySelector("[data-hub-updated]")
            && entryState.entries.some(function (e) { return e.hub?.review_state === "needs_fix"; });
        }, settle);
      });
    },
    "hub-admin-review": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await HubUI.syncBatch(batchState.currentBatch);
        until(function () {
          return !document.querySelector(".hub-batch-bar.is-syncing")
            && document.querySelector('[data-card-action="hub-approve"]')
            && document.querySelector(".badge.hub-locked")
            && document.querySelector("#hubBatchBar")?.textContent.includes("已审核");
        }, settle);
      });
    },
    "hub-batch-review": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await HubUI.syncBatch(batchState.currentBatch);
        until(function () {
          return !document.querySelector(".hub-batch-bar.is-syncing")
            && entryState.entries.length >= 4
            && document.querySelector("#batchHubReviewBtn:not(.hidden)");
        }, function () {
          entryState.entries.forEach(function (entry) { selectEntryFromCard(entry.id, false); });
          until(function () {
            return document.querySelector("#batchHubReviewBtn:enabled:not(.hidden)");
          }, function () {
            document.getElementById("batchHubReviewBtn").click();
            until(function () {
              return document.querySelector("#hubBatchApproveSummary")?.textContent.includes("本次可通过");
            }, settle);
          });
        });
      });
    },
    "hub-account-mismatch": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        await HubUI.syncBatch(batchState.currentBatch);
        until(function () {
          return document.querySelector("#hubBatchBar")?.textContent.includes("审核状态未同步");
        }, function () {
          document.querySelector("[data-hub-bar-detail]")?.click();
          until(function () {
            return document.querySelector(".hub-batch-detail-row")?.textContent.includes("原上传账号");
          }, settle);
        });
      });
    },
    "hub-batch-menu": function () {
      hubReady(async function () {
        await HubUI.refreshState();
        await showBatch(hubShot.batchId);
        openBatchMenu(24, 24, batchState.currentBatch);
        until(function () { return document.querySelector(".entry-context-menu"); }, function (menu) {
          var copy = menu.cloneNode(true);
          closeEntryMenu();
          copy.style.cssText = "position:relative;left:auto;top:auto;opacity:1;transform:none";
          isolate(copy, 12);
          settle();
        });
      });
    },
    "hub-workspace": function () { hubSpace("view", settle); },
    "hub-entries": function () {
      hubSpace("view", function (button) {
        button.click();
        until(function () { return document.querySelector(".hub-entry-table tbody tr"); }, settle);
      });
    },
    "hub-before-pull": function () { hubReady(function () { hubDetail("submitted"); }); },
    "hub-pull-preview": function () {
      hubPull(function () {
        until(function () {
          return Array.from(document.querySelectorAll(".bindle-entry-row")).some(function (row) {
            return row.textContent.includes("示例五金商行") && row.textContent.includes("审核有更新") &&
              row.textContent.includes("待修改");
          });
        }, settle);
      });
    },
    "hub-item-diff": function () {
      hubPull(function (row) {
        row.querySelector("[data-bind-entry-compare]").click();
        until(function () {
          var diff = row.querySelector(".bindle-entry-merge:not(.hidden) .bindle-line-diff");
          return diff?.textContent.includes("数量") && diff.textContent.includes("¥3.60") ? diff : null;
        }, function (diff) {
          isolate(diff.closest(".bindle-merge-item").cloneNode(true), 20, 740);
          settle();
        });
      });
    },
    "hub-after-pull": function () {
      hubPull(function (row) {
        var modal = row.closest(".modal");
        var button = modal.querySelector(".modal-foot .primary");
        button.click();
        until(function () { return button.textContent.indexOf("确认") === 0 && !button.disabled; }, function () {
          button.click();
          until(function () {
            return entryState.entries.some(function (entry) {
              return entry.id === hubShot.entryIds[0] && entry.hub?.review_state === "needs_fix";
            });
          }, function () { hubDetail("needs_fix"); });
        });
      });
    },
    "check-menu": function () {
      until(function () { return pickCard("锂电池组"); }, function (card) {
        var entry = entryState.entries.find(function (item) { return item.id === card.dataset.entryId; });
        openCheckMenu(24, 24, entry);
        until(function () { return document.querySelector(".check-menu .check-line"); }, function () {
          var menu = document.querySelector(".check-menu").cloneNode(true);
          closeEntryMenu();
          menu.style.cssText = "position:relative;left:auto;top:auto;opacity:1;transform:none";
          isolate(menu, 8, null, "#202020");
          settle();
        });
      });
    },
    "grouped-entries": function () {
      until(function () { return cards().length && batchState.batches.length; }, function () {
        var batch = batchState.batches.find(function (item) { return item.name === "9 月第一批"; });
        setEntryGrouping("profile");
        showBatch(batch.id).then(function () { settle(); });
      });
    },
    "bindle-batch": function () {
      until(function () { return cards()[0]; }, function () {
        openBindleBatch(%(bindle_batch_paths)s);
        until(function () {
          var rows = document.querySelectorAll(".bindle-batch-row");
          return rows.length >= 3 && !document.querySelector(".bindle-batch-scanning");
        }, settle);
      });
    },
    bindle: function () {
      until(function () { return cards()[0]; }, function () {
        importBindleFlow(%(bindle_path)s);
        until(function () { return document.querySelector(".bindle-entry-row"); }, settle);
      });
    },
    print: function () { openPrint(false); },
    "print-columns": function () { openPrint("columns"); },
    "print-options": function () { openPrint(true); },
    detail: function () {
      until(function () { return cards()[0]; }, function () {
        openEntryDetail(cards()[0].dataset.entryId);
        until(function () { return document.querySelector(".modal .modal-body input"); }, settle);
      });
    },
    appearance: function () {
      until(function () { return cards().length; }, function () {
        document.getElementById("settingsBtn").click();
        until(function () { return document.getElementById("setAppearance"); }, function (button) {
          button.click();
          until(function () { return document.querySelector(".appearance"); }, function () { settle(); });
        });
      });
    },
    settings: function () {
      // 等条目和报账人都加载完再打开，否则「报账人」会显示 0 个，收款信息一行也不显示。
      until(function () { return cards().length && profileState.profiles.length > 1; }, function () {
        document.getElementById("settingsBtn").click();
        until(function () { return document.querySelector(".settings-shell"); }, function () {
          var dev = document.getElementById("setDevOptions");
          if (dev) dev.open = false;
          document.querySelectorAll(".settings-shell *").forEach(function (el) {
            if (el.children.length === 0 && el.textContent && el.textContent.indexOf("tidoc-shots-") >= 0) {
              el.textContent = "~/Documents/Tidoc";
            }
          });
          settle();
        });
      });
    },
    scheme: function () {
      AdapterUI.openSettings();
      until(function () {
        var page = document.querySelector(".scheme-page");
        return page && page.querySelectorAll(".settings-block").length > 2;
      }, settle);
    },
    "detail-material-delete": function () {
      until(function () { return pickCard("螺丝刀套装"); }, async function (card) {
        var id = card.dataset.entryId;
        await Api.setRecognizedPaidAmount(id, '66.00');
        var entry = await Api.getEntry(id);
        var payment = entry.attachments.find(function (attachment) { return attachment.type === 'payment_screenshot'; });
        if (!payment) throw new Error('截图场景缺少付款截图');
        await openEntryDetail(id);
        var remove = document.querySelector('[data-del-att="' + payment.id + '"]');
        remove.click();
        until(function () {
          var amount = document.querySelector('input[data-edit="paid_amount"]');
          return amount && Number(amount.value) === 90 && !document.querySelector('[data-del-att="' + payment.id + '"]');
        }, settle);
      });
    },
    "card-actions": function () {
      until(function () { return pickCard("锂电池组"); }, function () {
        isolateCard("锂电池组");
        settle();
      });
    },
    "first-run": function () {
      until(function () { return document.querySelector(".adapter-choice"); }, settle);
    },
    components: function () {
      openUpdateDialog();
      until(function () {
        return document.querySelector(".update-components .update-component") &&
          document.querySelector(".update-summary");
      }, settle);
    },
    export: function () {
      until(function () { return cards().length && batchState.batches.length; }, function () {
        var batch = batchState.batches.find(function (item) { return item.name === "9 月第一批"; });
        var ids = entryState.entries.filter(function (entry) {
          return (entry.batches || []).some(function (item) { return item.id === (batch && batch.id); });
        }).map(function (entry) { return entry.id; });
        doExport(ids);
        until(function () { return document.querySelector(".export-options"); }, settle);
      });
    },
    "batch-edit": function () {
      until(function () { return batchState.batches.length; }, function () {
        var batch = batchState.batches.find(function (item) { return item.name === "9 月第一批"; });
        renameBatchFlow(batch);
        until(function () { return document.getElementById("bNote"); }, settle);
      });
    },
    "batch-reimbursement": function () {
      until(function () { return batchState.batches.length; }, async function () {
        var batch = batchState.batches.find(function (item) { return item.name === "9 月第一批"; });
        await showBatch(batch.id);
        await openBatchReimbursementDialog(batchState.currentBatch || batch);
        until(function () { return document.getElementById("reimbHistoryDetails"); }, function (details) {
          details.open = true;
          details.dispatchEvent(new Event("toggle"));
          until(function () { return document.querySelector(".reimb-history-row"); }, settle);
        });
      });
    },
    "batch-profile": function () {
      until(function () { return cards().length >= 2; }, function () {
        cards().slice(0, 2).forEach(function (card) { selectEntryFromCard(card.dataset.entryId); });
        until(function () { return document.querySelector("#changeProfileBtn:not(:disabled)"); }, function (button) {
          button.click();
          until(function () { return document.getElementById("batchProfileSelect"); }, settle);
        });
      });
    },
    "batch-toolbar": function () {
      until(function () { return cards().length >= 3; }, function () {
        cards().slice(0, 3).forEach(function (card) { selectEntryFromCard(card.dataset.entryId); });
        until(function () {
          var count = document.getElementById("selCount");
          return count && count.textContent.indexOf("已选") >= 0;
        }, function () {
          var bar = document.getElementById("selectionBar").cloneNode(true);
          bar.classList.remove("empty");
          isolate(bar, 18);
          settle();
        });
      });
    },
    "status-views": function () {
      until(function () { return cards().length && document.getElementById("stats").children.length; }, function () {
        var head = document.querySelector(".content-head").cloneNode(true);
        var wrap = document.createElement("div");
        wrap.style.cssText = "width:1200px;background:var(--paper)";
        wrap.appendChild(document.getElementById("toolbar").cloneNode(true));
        var headWrap = document.createElement("div");
        headWrap.style.cssText = "padding:12px 24px 0";
        headWrap.appendChild(head);
        wrap.appendChild(headWrap);
        var box = document.createElement("div");
        box.style.cssText = "position:fixed;inset:0;z-index:99999;box-sizing:border-box;" +
          "overflow:hidden;background:var(--paper)";
        box.appendChild(wrap);
        document.body.appendChild(box);
        settle();
      });
    },
    "invoice-mismatch": invoiceMismatch,
    "invoice-mismatch-preview": invoiceMismatch,
    "invoice-mismatch-existing": invoiceMismatch,
    "import-preview": function () {
      until(function () { return cards().length; }, function () {
        Api.scanFiles(%(import_paths)s).then(function (scan) {
          openBatchImportPreview(scan, %(import_label)s);
          until(function () { return document.querySelector(".batch-import-summary"); }, settle);
        });
      });
    }
  };

  function invoiceMismatch() {
    var scene = query.get("dialog");
    var paths = %(import_paths)s;
    var path = scene === "invoice-mismatch-existing" ? %(existing_invoice)s : paths[0];
    api.pick_files = async function () { return {ok: true, data: {paths: [path]}}; };
    until(function () { return pickCard("超五类网线"); }, async function (card) {
      await openEntryDetail(card.dataset.entryId);
      document.querySelector('[data-add-att-type="invoice_pdf"]').click();
      function submit() {
        document.getElementById("atType").closest(".modal").querySelector(".btn.primary").click();
        until(function () { return document.querySelector(".modal.compact .btn.primary"); }, function (button) {
          if (scene !== "invoice-mismatch-preview") return settle();
          button.click();
          until(function () { return document.querySelector(".batch-import-summary"); }, settle);
        });
      }
      if (scene !== "invoice-mismatch-existing") return submit();
      document.getElementById("atType").click();
      until(function () { return document.querySelector('#selectMenu [data-value="invoice_xml"]'); }, function (option) {
        option.click();
        submit();
      });
    });
  }

  // 带识别提醒的详情：打开「锂电池组」的详情，只把「关键信息」一栏摆在深色底上，裁剪时只留下它。
  function warningDetail() {
    var opened = false;
    until(function () {
      if (!opened) {
        var card = pickCard("锂电池组");
        if (!card) return false;
        openEntryDetail(card.dataset.entryId);
        opened = true;
      }
      return document.querySelector("[data-check-block] .check-line");
    }, function (block) {
      var section = block.closest(".detail-section");
      var cover = document.createElement("div");
      cover.style.cssText = "position:fixed;inset:0;z-index:9998;background:#202020";
      var wrap = document.createElement("div");
      wrap.style.cssText = "position:fixed;top:24px;left:24px;width:620px;z-index:9999;padding:16px 20px;" +
        "border-radius:12px;background:var(--panel)";
      wrap.appendChild(section);
      document.body.append(cover, wrap);
      settle();
    });
  }
  // 付款截图 AI 设置：打开设置和开发者选项，把这一小节单独摆在深色底上，裁剪时只留下它。
  function paymentAi() {
    until(function () {
      var section = document.querySelector(".payment-ai-settings");
      if (section) return section;
      var button = document.getElementById("settingsBtn");
      if (button && !document.querySelector(".settings-shell")) button.click();
      return null;
    }, function (section) {
      var cover = document.createElement("div");
      cover.style.cssText = "position:fixed;inset:0;z-index:9998;background:#202020";
      var wrap = document.createElement("div");
      wrap.style.cssText = "position:fixed;top:24px;left:24px;width:800px;z-index:9999;padding:0 20px 8px;" +
        "border-radius:12px;background:var(--panel)";
      section.style.borderTop = "none";
      wrap.appendChild(section);
      document.body.append(cover, wrap);
      settle();
    });
  }
  function openPrint(options) {
    until(function () { return cards()[0]; }, function () {
      AdapterUI.print([cards()[0].dataset.entryId]);
      until(function () { return document.querySelector(".export-dialog"); }, function () {
        if (!options) return settle();
        if (options === "columns") {
          var box = document.querySelector('.export-dialog .overview-columns');
          if (!box) {
            var label = Array.from(document.querySelectorAll('.export-dialog .export-item'))
              .find(function (item) { return item.textContent.includes('总览 Excel'); });
            label.querySelector('input[type=checkbox]').click();
          }
          return until(function () { return document.querySelector('.overview-columns'); }, function (node) {
            node.open = true;
            node.scrollIntoView({block: 'center'});
            settle(520);
          });
        }
        until(function () {
          return Array.from(document.querySelectorAll(".export-dialog .export-more"))
            .find(function (node) { return node.querySelector("summary").textContent.trim() === "扩展选项"; });
        }, function (summary) { summary.open = true; settle(520); });
      });
    });
  }

  // 通过实际菜单选择，等待 Vue 提交选中值后再操作下一个控件。
  function chooseOption(id, label, done) {
    until(function () { return document.getElementById(id); }, function (trigger) {
      function selected() { return trigger.textContent.trim() === label; }
      if (selected()) return done();
      trigger.click();
      until(function () {
        return Array.from(document.querySelectorAll("#selectMenu:not([hidden]) [role=option]"))
          .find(function (item) { return item.textContent.trim() === label; });
      }, function (option) {
        option.click();
        until(selected, done);
      });
    });
  }
  function railwayOnly(done) {
    chooseOption("filterInvoiceType", "铁路客票", function () {
      until(function () {
        return entryState.entries.length && entryState.entries.every(function (entry) { return entry.invoice_type === "railway"; });
      }, done);
    });
  }
  function railwayGroup(label, done) {
    chooseOption("entryGroupSelect", label, function () {
      chooseOption("sortSelect", "乘车时间", function () {
        until(function () {
          return document.querySelectorAll(".entry-group").length > 1 &&
            document.querySelectorAll(".entry-card").length === entryState.entries.length;
        }, done);
      });
    });
  }
  function railwayScene(name) {
    until(function () {
      return batchState.batches.find(function (batch) { return batch.name === "11 月差旅报账"; });
    }, async function (batch) {
      await showBatch(batch.id);
      until(function () {
        return entryState.entries.some(function (entry) { return entry.invoice_type === "railway"; });
      }, function () {
        if (name === "railway-detail" || name === "railway-refund") {
          var type = name === "railway-refund" ? "refund" : "sale";
          var entry = entryState.entries.find(function (item) {
            return item.invoice_type === "railway" && item.railway.business_type === type &&
              (type === "refund" || item.railway.train_number === "G56");
          });
          if (!entry) return;
          openEntryDetail(entry.id);
          until(function () { return document.querySelector(".modal .railway-detail-summary"); },
            function () { settle(900); });
          return;
        }
        railwayOnly(function () {
          railwayGroup(name === "railway-routes" ? "往返" : "乘车人",
            function () { settle(900); });
        });
      });
    });
  }
  if (/^railway-/.test(query.get("dialog") || "")) {
    document.addEventListener("DOMContentLoaded", function () { railwayScene(query.get("dialog")); });
  }
  else if (query.get("dialog") === "warning-detail") warningDetail();
  else if (query.get("dialog") === "payment-ai") paymentAi();
  else if (query.get("sprite")) sprite();
  else if (scenes[query.get("dialog")]) {
    document.addEventListener("DOMContentLoaded", scenes[query.get("dialog")]);
  }
  else if (!query.get("dialog")) {
    // 普通页面：等条目列表出现后再留一点时间给字体和布局。
    until(function () { return cards().length; }, function () { settle(700); });
  }

  function sprite() {
    var style = document.createElement("style");
    style.textContent = "html,body{background:transparent!important}body::before,body::after{display:none!important}";
    document.addEventListener("DOMContentLoaded", function () { document.head.appendChild(style); });
    var titles = %(titles)s, heights = %(heights)s, width = %(width)s;
    function build() {
      var picked = titles.map(function (title) {
        return cards().find(function (card) { return card.textContent.indexOf(title) >= 0; });
      });
      if (picked.some(function (card) { return !card; })) return setTimeout(build, 100);
      var list = document.querySelector(".entry-list");
      var wrap = document.createElement("div");
      wrap.className = "entry-list";
      if (list && list.dataset.density) wrap.dataset.density = list.dataset.density;
      wrap.style.cssText = "position:fixed;left:0;top:0;width:" + width + "px;display:flex;flex-direction:column;" +
        "gap:0;padding:0;overflow:visible;z-index:99999;background:transparent";
      picked.forEach(function (card, index) {
        var copy = card.cloneNode(true);
        copy.style.contentVisibility = "visible";
        copy.style.boxSizing = "border-box";
        copy.style.height = heights[index] + "px";
        wrap.appendChild(copy);
      });
      document.body.innerHTML = "";
      document.body.appendChild(wrap);
      settle(180);
    }
    document.addEventListener("DOMContentLoaded", function () { setTimeout(build, 600); });
  }
})();</script>"""


def _update_status(core_version: str, print_version: str, ocr_version: str) -> dict:
    """固定的更新检查结果：核心已是最新，两个可选组件可安装；内容里没有真实下载地址。"""
    def component(name: str, label: str, version: str, available: bool, size: int) -> dict:
        return {
            "component": name,
            "name": label,
            "installed_valid": True,
            "needs_repair": False,
            "install_issue": "",
            "current_version": "" if available else version,
            "latest_version": version,
            "available": available,
            "manifest_missing": False,
            "downloaded": False,
            "downloaded_path": "",
            "state": "available" if available else "current",
            "asset": {"version": version, "size": size, "notes": [], "name": label},
        }

    return {
        "channel": "stable",
        "manifest_url": "",
        "platform": "macos",
        "current_core_version": core_version,
        "checked_at": 1790000000,
        "updates": [
            component("core", "tidoc 核心", core_version, False, 13 * 1024 * 1024),
            component("print", "打印导出组件", print_version, True, 19 * 1024 * 1024),
            component("ocr", "OCR 识别组件", ocr_version, True, 20 * 1024 * 1024),
        ],
        "components": {},
    }


def make_server(api, sprite_titles, sprite_heights, sprite_width, *, bindle_path="", bindle_batch_paths=(), import_paths=(), existing_invoice="", hub_shot=None) -> ThreadingHTTPServer:
    from tidoc import __version__
    from tidoc_ocr import __version__ as ocr_version
    from tidoc_print import __version__ as print_version

    names = sorted(name for name in dir(api) if not name.startswith("_"))
    update_status = _update_status(__version__, print_version, ocr_version)
    scene_ready = threading.Event()
    scene_errors: list[str] = []
    shim = SHIM % {
        "names": json.dumps(names),
        "titles": json.dumps(sprite_titles, ensure_ascii=False),
        "heights": json.dumps(sprite_heights),
        "width": sprite_width,
        "bindle_path": json.dumps(str(bindle_path)),
        "bindle_batch_paths": json.dumps([str(path) for path in bindle_batch_paths], ensure_ascii=False),
        "import_paths": json.dumps([str(path) for path in import_paths], ensure_ascii=False),
        "existing_invoice": json.dumps(str(existing_invoice)),
        "import_label": json.dumps(f"{len(import_paths)} 个文件", ensure_ascii=False),
        "hub_shot": json.dumps(hub_shot),
    }

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass


        def _send(self, status: int, content_type: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            route = self.path.split("?")[0]
            if route == "/ready":
                if not scene_ready.wait(120):
                    return self._send(504, "text/plain", b"")
                return self._send(200, "image/gif", READY_IMAGE)
            if route == "/scene-ready":
                scene_ready.set()
                return self._send(200, "text/plain", b"ok")
            path = (WEB_DIR / ("index.html" if route == "/" else route.lstrip("/"))).resolve()
            if not path.is_file() or WEB_DIR.resolve() not in path.parents:
                return self._send(404, "text/plain", b"")
            body = path.read_bytes()
            if path.name == "index.html":
                body = body.decode("utf-8").replace("<head>", "<head>" + shim, 1).encode("utf-8")
            self._send(200, CONTENT_TYPES.get(path.suffix, "application/octet-stream"), body)

        def do_POST(self):
            if self.path == "/scene-error":
                message = self.rfile.read(min(4096, int(self.headers.get("Content-Length", 0))))
                scene_errors.append(message.decode("utf-8", "replace"))
                return self._send(200, "text/plain", b"ok")
            name = self.path.rsplit("/", 1)[-1]
            if name not in names:
                return self._send(404, "text/plain", b"")
            args = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"[]")
            try:
                # 截图过程不联网：更新检查返回固定的离线结果，状态与当前版本一致。
                if name in ("check_updates", "cached_update_status"):
                    result = {"ok": True, "data": update_status}
                elif name == "core_update_status":
                    result = {"ok": True, "data": {"state": "idle"}}
                else:
                    result = getattr(api, name)(*args)
                # 截图环境没有云识别组件：隐藏云识别入口，与未安装组件的界面一致。
                if name == "ocr_component_status" and isinstance(result.get("data"), dict):
                    result["data"]["available"] = False
            except Exception as error:
                result = {"ok": False, "error": str(error)}
            self._send(200, "application/json", json.dumps(result, ensure_ascii=False, default=str).encode("utf-8"))

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    # 同一服务会连续为多张截图提供页面；每次截图前清掉上一次的就绪信号。
    server.scene_ready = scene_ready
    server.scene_errors = scene_errors
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
