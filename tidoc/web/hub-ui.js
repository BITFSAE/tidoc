/* hub-ui.js — 共享批次；自动同步按批次开启，默认手动同步。 */
const HubUI = (() => {
  const REVIEW_LABELS = {
    submitted: '待审核',
    needs_fix: '待修改',
    updated: '待复核',
    locked: '已审核',
    withdrawn: '已撤回',
  };
  const SPACE_STATUS_LABELS = {
    active: '开放中',
    closed: '已截止',
    archived: '已归档',
  };

  let state = {
    connected: false,
    default_url: 'https://www.bitfsae.com/tidoc-hub',
    server_url: '',
    user_id: '',
    name: '',
    reviewer: '',
    role: '',
    last_space_id: '',
  };
  let batchLinks = {};
  let syncTimer = null;
  let syncInFlight = false;
  let syncGeneration = 0;
  let manualSyncPending = false;
  let sessionEpoch = 0;
  let syncIdentity = '';
  let expandedReportBatchId = '';
  const cachedReports = new Map();
  const reportLoading = new Set();
  const quickReviewInFlight = new Set();
  const quickPushInFlight = new Set();
  const nextSubmissionId = () => (
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  );
  const SYNC_LABELS = {
    manual: '手动同步', idle: '待同步', syncing: '同步中', synced: '已同步', stopped: '已停止',
    conflict: '待核对', partial: '部分未上传', error: '同步失败', paused: '已暂停', offline: '等待连接',
  };
  const REPORT_STATUS_META = {
    remote_unavailable: { label: '无法同步', tone: 'warn' },
    error: { label: '失败', tone: 'error' },
    pull_conflict: { label: '待拉取核对', tone: 'warn' },
    conflict: { label: '版本冲突', tone: 'warn' },
    locked: { label: '已审核锁定', tone: 'warn' },
    duplicate: { label: '重复发票', tone: 'error' },
    other_space: { label: '关联其他批次', tone: 'warn' },
    space_closed: { label: '批次已截止', tone: 'muted' },
    stopped: { label: '已停止', tone: 'warn' },
    pending: { label: '未处理', tone: 'muted' },
    uploading: { label: '上传中', tone: 'ok' },
    pushed: { label: '已上传', tone: 'ok' },
    pulled_new: { label: '已新增', tone: 'ok' },
    pulled_merged: { label: '已合并', tone: 'ok' },
    status_updated: { label: '审核更新', tone: 'ok' },
    withdrawn: { label: '已撤回', tone: 'muted' },
  };

  function isConnected() {
    return !!state.connected;
  }

  function isAdmin() {
    return state.connected && state.role === 'admin';
  }

  // 「未进批次」看板不是批次；聚焦本地批次但未共享时也没有可审核的条目。
  function batchReviewAvailable() {
    if (!isAdmin()) return false;
    if (typeof State === 'undefined') return false;
    if (String(State.batchFilter || '') === 'unbatched') return false;
    const filter = String(State.batchFilter || '');
    // 没有 app.js 的 actualBatchId 时（例如单独加载 hub-ui.js）按批次筛选值判断。
    const batchId = typeof actualBatchId === 'function'
      ? actualBatchId()
      : (filter === 'archived' || filter.startsWith('__') ? '' : filter);
    if (!batchId) return true;
    const batch = (State.batches || []).find((item) => item.id === batchId)
      || (State.currentBatch?.id === batchId ? State.currentBatch : null);
    return !!batch && !!batchInfo(batch);
  }

  function syncBatchReviewVisibility() {
    const btn = typeof $ === 'function' ? $('#batchHubReviewBtn') : null;
    if (!btn) return;
    btn.classList.toggle('hidden', !batchReviewAvailable());
  }

  function applyVisibility() {
    const topBtn = $('#hubBtn');
    const reviewChip = $('#hubReviewChip');
    if (topBtn) topBtn.classList.toggle('hidden', !state.connected);
    syncBatchReviewVisibility();
    if (reviewChip) reviewChip.classList.toggle('hidden', !state.connected);
    if (!state.connected) {
      const reviewSelect = $('#filterHubReview');
      if (reviewSelect && reviewSelect.value) reviewSelect.value = '';
    }
  }

  async function refreshState() {
    try {
      const next = await Api.hubSettings();
      if (next && typeof next === 'object') state = { ...state, ...next };
    } catch (e) {
      // 读取本地配置失败时按未连接处理，不干扰启动。
    }
    applyVisibility();
    const identity = state.connected ? `${state.server_url}|${state.user_id}` : '';
    if (identity !== syncIdentity) {
      sessionEpoch++;
      syncIdentity = identity;
      syncGeneration = 0;
      batchLinks = {};
      cachedReports.clear();
      expandedReportBatchId = '';
      manualSyncPending = false;
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (!state.connected) {
      sessionEpoch++;
      batchLinks = {};
      cachedReports.clear();
      expandedReportBatchId = '';
      manualSyncPending = false;
      clearTimeout(syncTimer);
      syncTimer = null;
    } else if (typeof Api.hubBatchLinks === 'function') {
      try {
        const result = await Api.hubBatchLinks();
        batchLinks = result.batches || {};
        scheduleSync();
      } catch (e) {
        batchLinks = {};
        clearTimeout(syncTimer);
        syncTimer = null;
      }
    }
    renderBatchBar();
    // 批次关联在上一步才取到，批量审核按钮需按最新的共享批次状态重新判断。
    syncBatchReviewVisibility();
    return state;
  }

  function batchInfo(batch) {
    if (!state.connected) return null;
    return batchLinks[batch.id] || batch.shared_batch || null;
  }

  function canSyncBatch(batch) {
    const shared = batchInfo(batch);
    return !!(state.connected && shared
      && (!shared.server_url || shared.server_url === state.server_url)
      && (!shared.user_id || shared.user_id === state.user_id));
  }

  async function validateBatchDestination(batchId) {
    const batch = State.batches?.find((item) => item.id === batchId);
    if (batch && typeof isBatchReimbursed === 'function' && isBatchReimbursed(batch)) {
      toast('目标批次已报销封口，不可移入条目', 'err');
      return false;
    }
    if (!batch || !canSyncBatch(batch)) return true;
    const shared = batchInfo(batch);
    const epoch = sessionEpoch;
    try {
      const spaces = (await Api.hubListSpaces(true)).spaces || [];
      if (epoch !== sessionEpoch) { toast('共享区账号已切换，请重新选择目标批次', 'err'); return false; }
      const space = spaces.find((item) => item.id === shared.space_id);
      if (!space || space.status === 'archived' || (space.status === 'closed' && !isAdmin())) {
        toast(!space ? '目标共享批次已不可用，请重新选择' : `目标共享批次${space.status === 'archived' ? '已归档' : '已截止'}，请选择其他批次`, 'err');
        return false;
      }
      return true;
    } catch (e) { toast(`无法核对目标共享批次，条目尚未移动：${e.message}`, 'err'); return false; }
  }

  function batchIndicatorHtml(batch) {
    const shared = batchInfo(batch);
    if (!shared) return '';
    const status = shared.state || (shared.auto_sync ? 'idle' : 'manual');
    const label = SYNC_LABELS[status] || '待同步';
    const attention = ['syncing', 'stopped', 'conflict', 'partial', 'error', 'offline', 'paused'].includes(status);
    const countSuffix = status === 'conflict' && Number(shared.conflict_count || 0) > 0
      ? ` ${Number(shared.conflict_count)}`
      : (status === 'partial' && Number(shared.other_space_count || 0) > 0 ? ` ${Number(shared.other_space_count)}` : '');
    const returned = Number(shared.needs_fix_count || 0);
    const updated = Number(shared.updated_count || 0);
    const reviewHint = [
      returned ? `待修改 ${returned}` : '',
      updated ? `待复核 ${updated}` : '',
    ].filter(Boolean).join(' · ');
    const title = [
      `共享批次 · ${shared.space_name || batch.name} · ${label}`,
      reviewHint,
      shared.message || '',
    ].filter(Boolean).join(' · ');
    return `<span class="batch-shared-mark is-${esc(status)}" data-hub-batch-mark="${esc(batch.id)}" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon('cloud', 12)}${attention ? `<span>${esc(label)}${esc(countSuffix)}</span>` : ''}</span>`;
  }

  function formatSyncTime(iso) {
    if (!iso) return '';
    const s = String(iso);
    const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    if (!m) return '';
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return m[1] === today ? m[2] : `${m[1].slice(5)} ${m[2]}`;
  }

  function activeBatchObject() {
    const bid = typeof actualBatchId === 'function'
      ? actualBatchId()
      : (State.batchFilter && !String(State.batchFilter).startsWith('__') ? State.batchFilter : '');
    if (!bid) return null;
    return (State.batches || []).find((item) => item.id === bid) || (State.currentBatch?.id === bid ? State.currentBatch : null);
  }

  function formatReportMoney(val) {
    if (val === '' || val === null || val === undefined) return '';
    return typeof fmtMoney === 'function' ? fmtMoney(val) : String(val);
  }

  async function loadBatchReport(batchId) {
    if (!batchId || typeof Api.hubBatchSyncReport !== 'function' || reportLoading.has(batchId)) return;
    reportLoading.add(batchId);
    try {
      const res = await Api.hubBatchSyncReport(batchId);
      if (res && res.report) {
        cachedReports.set(batchId, res.report);
        if (res.shared && batchLinks[batchId]) batchLinks[batchId] = res.shared;
      }
    } catch (e) {
      cachedReports.set(batchId, { error: true, message: e?.message || '读取同步明细失败' });
    } finally {
      reportLoading.delete(batchId);
      renderBatchBar();
    }
  }

  function activeHubReviewFilter() {
    const selectVal = typeof $ === 'function' ? ($('#filterHubReview')?.value || '') : '';
    if (selectVal) return selectVal;
    if (State.quickView === 'hub_needs_fix') return 'needs_fix';
    if (State.quickView === 'hub_updated') return 'updated';
    return '';
  }

  function toggleHubReviewFilter(targetState) {
    const next = activeHubReviewFilter() === targetState ? '' : targetState;
    if (typeof setHubReviewFilter === 'function') {
      setHubReviewFilter(next);
      return;
    }
    if (typeof setQuickView === 'function') {
      const view = next === 'needs_fix' ? 'hub_needs_fix' : (next === 'updated' ? 'hub_updated' : 'all');
      setQuickView(view);
    }
  }

  function scopedReviewCounts(batch, shared) {
    const fallback = {
      submittedCount: Number(shared.submitted_count || 0),
      needsFixCount: Number(shared.needs_fix_count || 0),
      updatedCount: Number(shared.updated_count || 0),
      lockedCount: Number(shared.locked_count || 0),
    };
    if (
      typeof State === 'undefined'
      || !batch?.id
      || State.hubScopeBatchId !== batch.id
      || !Array.isArray(State.hubScopeEntries)
    ) {
      return fallback;
    }
    const counts = { submittedCount: 0, needsFixCount: 0, updatedCount: 0, lockedCount: 0 };
    for (const entry of State.hubScopeEntries) {
      const hub = entry?.hub;
      if (!matchesCurrentHub(hub)) continue;
      if (shared.space_id && hub.space_id && hub.space_id !== shared.space_id) continue;
      if (!isAdmin() && state.user_id && hub.owner_user_id && hub.owner_user_id !== state.user_id) continue;
      if (hub.review_state === 'submitted') counts.submittedCount++;
      else if (hub.review_state === 'needs_fix') counts.needsFixCount++;
      else if (hub.review_state === 'updated') counts.updatedCount++;
      else if (hub.review_state === 'locked') counts.lockedCount++;
    }
    return counts;
  }

  function renderBatchBar() {
    const bar = typeof $ === 'function' ? $('#hubBatchBar') : null;
    if (!bar) return;
    const ds = bar.dataset || (bar.dataset = {});
    const batch = activeBatchObject();
    const shared = batch ? batchInfo(batch) : null;
    if (!batch || !shared) {
      ds.renderKey = '';
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    const status = shared.state || (shared.auto_sync ? 'idle' : 'manual');
    const label = SYNC_LABELS[status] || '待同步';
    const toneClass = status === 'syncing'
      ? 'is-syncing'
      : (status === 'error' ? 'is-error' : (['conflict', 'partial', 'stopped'].includes(status) ? 'is-warn' : 'is-calm'));
    bar.className = `hub-batch-bar ${toneClass}`;

    const modeText = (status === 'paused' || status === 'manual') ? '' : (shared.auto_sync ? '自动同步' : '手动同步');
    const timeText = status === 'syncing' ? '' : formatSyncTime(shared.last_sync);
    const spaceLabel = shared.space_name && shared.space_name !== batch.name ? `共享「${shared.space_name}」` : '';
    const upgradePart = shared.reimbursement_needs_upgrade ? '共享进度需升级服务端' : '';
    const {
      needsFixCount,
      updatedCount,
      submittedCount,
      lockedCount,
    } = scopedReviewCounts(batch, shared);
    const activeFilter = activeHubReviewFilter();
    const metaParts = [
      spaceLabel,
      modeText,
      timeText ? `上次 ${timeText}` : '',
      submittedCount ? `待审核 ${submittedCount}` : '',
      lockedCount ? `已审核 ${lockedCount}` : '',
      upgradePart,
    ].filter(Boolean);
    const metaTitle = lockedCount
      ? `${metaParts.join(' · ')}（已审核条目材料已锁定，管理员可在详情或右键恢复待审核）`
      : metaParts.join(' · ');
    let rawMsg = (shared.message || '').trim();
    if (status === 'stopped' && rawMsg.startsWith('已停止')) {
      const inner = rawMsg.match(/^已停止（(.+)）$/);
      rawMsg = inner ? inner[1] : rawMsg.replace(/^已停止[，,：:\s]*/, '');
    } else if (status === 'paused' && rawMsg === '批次已归档，同步已暂停') {
      rawMsg = '批次已归档';
    }
    const msgText = (status === 'synced' && rawMsg === '已是最新') || rawMsg === label ? '' : rawMsg;
    const isExpanded = expandedReportBatchId === batch.id;
    const issueCount = Number(shared.issue_count || 0) || (Number(shared.conflict_count || 0) + Number(shared.other_space_count || 0));
    const showDetailBtn = issueCount > 0 || !!shared.last_sync || ['syncing', 'stopped', 'error'].includes(status);
    const cachedReport = isExpanded ? cachedReports.get(batch.id) : null;
    const isLoadingReport = isExpanded && !cachedReport && reportLoading.has(batch.id);
    const renderKey = JSON.stringify([
      batch.id, status, msgText, metaParts,
      !!shared.can_stop, !!shared.can_resume, !!shared.stopping,
      !!shared.reimbursement_needs_upgrade, Number(shared.reimbursement_revision || 0),
      needsFixCount, updatedCount, submittedCount, lockedCount, activeFilter,
      issueCount, isExpanded, isLoadingReport, cachedReport || null,
    ]);
    if (ds.renderKey === renderKey && bar.innerHTML) return;
    ds.renderKey = renderKey;

    let primaryActions = '';
    if (needsFixCount > 0 || activeFilter === 'needs_fix') {
      const selected = activeFilter === 'needs_fix';
      const tip = selected ? '已筛选「待修改」，再次点击恢复全部审核状态（保留其他筛选）' : '筛选当前范围内的待修改条目（保留其他筛选）';
      primaryActions += `<button type="button" class="btn small ghost" data-hub-needs-fix aria-pressed="${selected}" title="${esc(tip)}">待修改 ${needsFixCount}</button>`;
    }
    if (updatedCount > 0 || activeFilter === 'updated') {
      const selected = activeFilter === 'updated';
      const tip = selected ? '已筛选「待复核」，再次点击恢复全部审核状态（保留其他筛选）' : '筛选当前范围内的待复核条目（保留其他筛选）';
      primaryActions += `<button type="button" class="btn small ghost" data-hub-updated aria-pressed="${selected}" title="${esc(tip)}">待复核 ${updatedCount}</button>`;
    }
    if (shared.can_stop) {
      primaryActions += `<button type="button" class="btn small ghost" data-hub-bar-stop ${shared.stopping ? 'disabled' : ''}>${shared.stopping ? '停止中…' : '停止'}</button>`;
    } else if (shared.can_resume) {
      primaryActions += '<button type="button" class="btn small primary" data-hub-bar-resume>继续同步</button>';
    } else if (status !== 'paused') {
      primaryActions += `<button type="button" class="btn small ghost" data-hub-bar-sync>${status === 'error' ? '重试同步' : '立即同步'}</button>`;
    }
    const unavailableOnly = Number(shared.report_counts?.remote_unavailable || 0) > 0
      && Number(shared.conflict_count || 0) === Number(shared.report_counts.remote_unavailable);
    if (!unavailableOnly && (status === 'conflict' || Number(shared.conflict_count || 0) > 0)) {
      primaryActions += '<button type="button" class="btn small ghost" data-hub-bar-changes>核对变化</button>';
    }
    if (showDetailBtn) {
      const detailLabel = isExpanded ? '收起明细' : (issueCount > 0 ? `查看明细 (${issueCount})` : '同步明细');
      primaryActions += `<button type="button" class="btn small ghost" data-hub-bar-detail aria-expanded="${isExpanded ? 'true' : 'false'}">${esc(detailLabel)}</button>`;
    }
    primaryActions += '<button type="button" class="btn small ghost" data-hub-bar-settings>共享设置</button>';

    let detailHtml = '';
    if (isExpanded) {
      const report = cachedReport;
      if (!report && typeof Api.hubBatchSyncReport === 'function') {
        if (!reportLoading.has(batch.id)) loadBatchReport(batch.id);
        detailHtml = '<div class="hub-batch-detail"><span class="hub-batch-detail-empty">正在读取明细…</span></div>';
      } else if (report && report.error) {
        detailHtml = `<div class="hub-batch-detail"><span class="hub-batch-detail-empty">${esc(report.message || '读取同步明细失败')} <button type="button" class="link-btn" data-hub-report-retry>重试</button></span></div>`;
      } else if (report) {
        const counts = report.counts || {};
        const items = report.items || [];
        const chips = items.length ? [
          counts.pushed ? `<span class="hub-batch-detail-chip is-ok">已上传 ${counts.pushed}</span>` : '',
          counts.pulled ? `<span class="hub-batch-detail-chip is-ok">拉取 ${counts.pulled}</span>` : '',
          counts.status_updated ? `<span class="hub-batch-detail-chip is-ok">审核状态 ${counts.status_updated}</span>` : '',
          counts.unchanged ? `<span class="hub-batch-detail-chip">已是最新 ${counts.unchanged}</span>` : '',
          counts.conflict ? `<span class="hub-batch-detail-chip is-warn">冲突 ${counts.conflict}</span>` : '',
          counts.locked ? `<span class="hub-batch-detail-chip is-warn">已审核锁定 ${counts.locked}</span>` : '',
          counts.duplicate ? `<span class="hub-batch-detail-chip is-error">重复发票 ${counts.duplicate}</span>` : '',
          counts.other_space ? `<span class="hub-batch-detail-chip is-warn">关联其他批次 ${counts.other_space}</span>` : '',
          counts.remote_unavailable ? `<span class="hub-batch-detail-chip is-warn">无法读取 ${counts.remote_unavailable}</span>` : '',
          counts.stopped ? `<span class="hub-batch-detail-chip is-warn">已停止 ${counts.stopped}</span>` : '',
          counts.pending ? `<span class="hub-batch-detail-chip">未处理 ${counts.pending}</span>` : '',
          counts.error ? `<span class="hub-batch-detail-chip is-error">失败 ${counts.error}</span>` : '',
        ].filter(Boolean).join('') : '';
        const rowsHtml = items.length
          ? `<div class="hub-batch-detail-list">${items.map((item) => {
              const meta = REPORT_STATUS_META[item.status] || { label: item.status || '提示', tone: 'muted' };
              const titleText = item.seller || item.title || '未命名条目';
              const subParts = [item.invoice_no, formatReportMoney(item.total)].filter(Boolean).join(' · ');
              let rowActions = '';
              if (item.entry_id && typeof openEntryDetail === 'function') {
                rowActions += `<button type="button" class="link-btn" data-hub-report-open="${esc(item.entry_id)}">查看条目</button>`;
              }
              if (item.status === 'pull_conflict') {
                rowActions += '<button type="button" class="link-btn" data-hub-report-changes>核对合并</button>';
              } else if (item.status === 'other_space') {
                rowActions += '<button type="button" class="link-btn" data-hub-report-settings>解除旧关联</button>';
              } else if (['conflict', 'error', 'stopped', 'pending'].includes(item.status) && item.entry_id) {
                rowActions += `<button type="button" class="link-btn" data-hub-report-push="${esc(item.entry_id)}">单独重传</button>`;
              }
              return `<div class="hub-batch-detail-row">
                <div class="hub-batch-detail-entry">
                  <b title="${esc(titleText)}">${esc(titleText)}</b>
                  ${subParts ? `<span title="${esc(subParts)}">${esc(subParts)}</span>` : ''}
                </div>
                <div class="hub-batch-detail-reason">
                  <span class="badge hub-report-${esc(meta.tone)}">${esc(meta.label)}</span>
                  <span class="hub-batch-detail-reason-text">${esc(item.message || '')}</span>
                </div>
                <div class="hub-batch-detail-row-actions">${rowActions}</div>
              </div>`;
            }).join('')}</div>`
          : `<div class="hub-batch-detail-empty">${report.unchanged_count ? `共 ${report.unchanged_count} 条，均已是最新` : '暂无变动记录'}</div>`;
        detailHtml = `<div class="hub-batch-detail">${chips ? `<div class="hub-batch-detail-summary">${chips}</div>` : ''}${rowsHtml}</div>`;
      }
    }

    bar.innerHTML = `<div class="hub-batch-bar-row">
      <div class="hub-batch-bar-status">
        <span class="hub-batch-pill is-${esc(status)}">${uiIcon('cloud', 11)}<span>${esc(label)}</span></span>
        ${msgText ? `<span class="hub-batch-bar-msg">${esc(msgText)}</span>` : ''}
        ${metaParts.length ? `<span class="hub-batch-bar-meta" title="${esc(metaTitle)}">${esc(metaParts.join(' · '))}</span>` : ''}
      </div>
      <div class="hub-batch-bar-actions">${primaryActions}</div>
    </div>${detailHtml}`;

    bar.querySelector('[data-hub-bar-stop]')?.addEventListener('click', () => stopBatchSync(batch));
    bar.querySelector('[data-hub-needs-fix]')?.addEventListener('click', () => toggleHubReviewFilter('needs_fix'));
    bar.querySelector('[data-hub-updated]')?.addEventListener('click', () => toggleHubReviewFilter('updated'));
    bar.querySelector('[data-hub-bar-resume]')?.addEventListener('click', () => syncBatch(batch));
    bar.querySelector('[data-hub-bar-sync]')?.addEventListener('click', () => syncBatch(batch));
    bar.querySelector('[data-hub-bar-changes]')?.addEventListener('click', () => openBatchChanges(batch));
    bar.querySelector('[data-hub-bar-settings]')?.addEventListener('click', () => openBatchSharing(batch));
    bar.querySelector('[data-hub-bar-detail]')?.addEventListener('click', () => {
      expandedReportBatchId = expandedReportBatchId === batch.id ? '' : batch.id;
      renderBatchBar();
      if (expandedReportBatchId === batch.id) loadBatchReport(batch.id);
    });
    bar.querySelector('[data-hub-report-retry]')?.addEventListener('click', () => {
      cachedReports.delete(batch.id);
      renderBatchBar();
      loadBatchReport(batch.id);
    });
    bar.querySelectorAll('[data-hub-report-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (typeof openEntryDetail === 'function') openEntryDetail(btn.dataset.hubReportOpen);
      });
    });
    bar.querySelectorAll('[data-hub-report-changes]').forEach((btn) => {
      btn.addEventListener('click', () => openBatchChanges(batch));
    });
    bar.querySelectorAll('[data-hub-report-settings]').forEach((btn) => {
      btn.addEventListener('click', () => openBatchSharing(batch));
    });
    bar.querySelectorAll('[data-hub-report-push]').forEach((btn) => {
      btn.addEventListener('click', () => pushSingleEntryToSpace(
        btn.dataset.hubReportPush,
        shared.space_id || '',
        shared.space_name || batch.name || '',
        {
          button: btn,
          onDone: async () => { await refreshState(); await loadBatchReport(batch.id); },
        },
      ));
    });
  }

  function syncFromBatches(batches) {
    if (!state.connected || !Array.isArray(batches)) return;
    batches.forEach((batch) => {
      if (!batch?.id) return;
      if (batch.shared_batch) {
        if (!batchLinks[batch.id]?.checking) batchLinks[batch.id] = batch.shared_batch;
      } else {
        delete batchLinks[batch.id];
      }
    });
    renderBatchBar();
  }

  function paintBatchStates() {
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-hub-batch-mark]').forEach((node) => {
        const batch = State.batches.find((item) => item.id === node.dataset.hubBatchMark);
        if (!batch) return;
        const html = batchIndicatorHtml(batch);
        if (node.outerHTML !== html) node.outerHTML = html;
      });
    }
    renderBatchBar();
  }

  function scheduleSync(delay = 2000) {
    if (syncTimer !== null || !state.connected) return;
    const needed = state.auto_receive_batches || manualSyncPending || Object.values(batchLinks).some((link) => link.auto_sync || link.state === 'syncing');
    if (!needed) return;
    syncTimer = setTimeout(() => { syncTimer = null; pollSync(); }, delay);
  }

  async function pollSync() {
    if (!state.connected || typeof Api.hubSyncTick !== 'function') return;
    if (syncInFlight) { scheduleSync(); return; }
    const epoch = sessionEpoch;
    syncInFlight = true;
    let delay = 2000;
    try {
      const prevExpanded = expandedReportBatchId ? batchLinks[expandedReportBatchId] : null;
      const result = await Api.hubSyncTick();
      if (epoch !== sessionEpoch || !state.connected) return;
      if (result.role && result.role !== state.role) {
        state.role = result.role;
        applyVisibility();
        renderBatchBar();
      }
      batchLinks = result.batches || {};
      const receiveStatus = typeof $ === 'function' ? $('#hubReceiveStatus') : null;
      if (receiveStatus) receiveStatus.textContent = result.discovery_error || '';
      manualSyncPending = Object.values(batchLinks).some((link) => link.state === 'syncing');
      if (expandedReportBatchId) {
        const curExpanded = batchLinks[expandedReportBatchId];
        if (!curExpanded) {
          expandedReportBatchId = '';
        } else if (
          !prevExpanded
          || prevExpanded.state !== curExpanded.state
          || prevExpanded.last_sync !== curExpanded.last_sync
          || prevExpanded.message !== curExpanded.message
          || (prevExpanded.progress?.done ?? -1) !== (curExpanded.progress?.done ?? -1)
        ) {
          loadBatchReport(expandedReportBatchId);
        }
      }
      paintBatchStates();
      if (Number(result.generation || 0) !== syncGeneration) {
        syncGeneration = Number(result.generation || 0);
        if (typeof loadProfiles === 'function') await loadProfiles();
        await refreshEntries();
      }
    } catch (e) {
      delay = 10000;
    } finally {
      syncInFlight = false;
      if (epoch === sessionEpoch) scheduleSync(delay);
    }
  }

  async function syncBatch(batch) {
    const epoch = sessionEpoch;
    try {
      const res = await Api.hubSyncBatch(batch.id);
      if (epoch !== sessionEpoch || !state.connected) return;
      if (res && res.shared) batchLinks[batch.id] = res.shared;
      else if (batchLinks[batch.id]) batchLinks[batch.id] = { ...batchLinks[batch.id], state: 'syncing', can_stop: true, can_resume: false };
      manualSyncPending = true;
      paintBatchStates();
      await pollSync();
      scheduleSync(500);
    } catch (e) { toast(e.message, 'err'); }
  }

  async function stopBatchSync(batch) {
    if (typeof Api.hubStopBatchSync !== 'function') return;
    try {
      const res = await Api.hubStopBatchSync(batch.id);
      if (res && res.shared) batchLinks[batch.id] = res.shared;
      manualSyncPending = Object.values(batchLinks).some((link) => link.state === 'syncing');
      paintBatchStates();
      if (expandedReportBatchId === batch.id) await loadBatchReport(batch.id);
      await pollSync();
    } catch (e) { toast(e.message, 'err'); }
  }

  async function openBatchReport(batch) {
    if (!batch?.id) return;
    expandedReportBatchId = batch.id;
    const curId = typeof actualBatchId === 'function' ? actualBatchId() : State.batchFilter;
    if (curId !== batch.id && typeof focusBatch === 'function') {
      await focusBatch(batch.id);
    } else {
      renderBatchBar();
    }
    await loadBatchReport(batch.id);
  }

  async function openBatchChanges(batch) {
    const shared = batchInfo(batch);
    if (!shared) return;
    if (Number(shared.report_counts?.remote_unavailable || 0) > 0
      && Number(shared.conflict_count || 0) === Number(shared.report_counts.remote_unavailable)) {
      await openBatchReport(batch);
      return;
    }
    if (!Number(shared.conflict_count || 0) && Number(shared.other_space_count || 0) > 0) {
      await openBatchSharing(batch);
      return;
    }
    await openPullPreview({ id: shared.space_id, name: shared.space_name || batch.name }, {
      batchId: batch.id,
      onDone: async () => { await syncBatch(batch); },
    });
  }

  async function openBatchSharing(batch = null, { space = null } = {}) {
    const shared = batch ? batchInfo(batch) : null;
    const body = el('div', 'hub-batch-settings');
    let dialog;
    if (shared) {
      const otherCount = Number(shared.other_space_count || 0);
      const otherNames = Array.isArray(shared.other_space_names) && shared.other_space_names.length
        ? `（${shared.other_space_names.slice(0, 2).join('、')}${shared.other_space_names.length > 2 ? '等' : ''}）`
        : '';
      body.innerHTML = `<div class="hub-batch-summary"><b>${esc(shared.space_name || batch.name)}</b><span class="hub-inline-note" role="status">${esc(shared.message || SYNC_LABELS[shared.state] || '手动同步')}</span></div>
        <label class="hub-inline-check"><input id="hubBatchAutoSync" type="checkbox" ${shared.auto_sync ? 'checked' : ''}/>自动同步</label>
        <p class="hub-inline-note">打开软件时自动同步；冲突需核对。</p>
        ${otherCount > 0 ? `<div class="hub-batch-other-space">
          <span class="hub-inline-note">有 ${otherCount} 条仍关联其他共享批次${esc(otherNames)}，不会自动上传到当前批次。</span>
          <span class="hub-inline-note">已上传的条目请先在条目菜单中撤回，再解除旧关联。</span>
          <button type="button" class="btn small ghost" id="hubDetachOtherSpaceBtn">解除旧关联并同步</button>
        </div>` : ''}`;
      const toggle = body.querySelector('#hubBatchAutoSync');
      toggle.onchange = async () => {
        const enabled = toggle.checked;
        toggle.disabled = true;
        try {
          await Api.hubSetBatchAutoSync(batch.id, enabled);
          await refreshState();
          paintBatchStates();
          body.querySelector('[role="status"]').textContent = enabled ? '自动同步已开启' : '已切换为手动同步';
        } catch (e) { toggle.checked = !enabled; toast(e.message, 'err'); }
        finally { toggle.disabled = false; }
      };
      const detachBtn = body.querySelector('#hubDetachOtherSpaceBtn');
      if (detachBtn && typeof Api.hubDetachOtherSpaceEntries === 'function') {
        detachBtn.onclick = async () => {
          detachBtn.disabled = true;
          try {
            await Api.hubDetachOtherSpaceEntries(batch.id);
            dialog.close();
            await refreshState();
            await syncBatch(batch);
          } catch (e) { detachBtn.disabled = false; toast(e.message, 'err'); }
        };
      }
      const unlink = mkBtn('取消关联', 'ghost danger push-left', async () => {
        if (!confirm('取消关联后停止同步，本机和共享批次中的条目都会保留。继续吗？')) return;
        unlink.disabled = true;
        try {
          await Api.hubUnlinkBatch(batch.id);
          dialog.close();
          await refreshState();
          await refreshEntries();
        } catch (e) { unlink.disabled = false; toast(e.message, 'err'); }
      });
      dialog = modal({ title: '共享设置', compact: true, body, footer: [unlink, mkBtn('完成', 'primary', () => dialog.close())] });
      return;
    }
    let spaces;
    const progress = taskProgress('正在读取共享批次…');
    try {
      spaces = space ? [space] : (await Api.hubListSpaces(false)).spaces || [];
    } catch (e) { toast(e.message, 'err'); return; }
    finally { progress.close(); }
    const choices = spaces.filter((item) => item.status !== 'archived');
    body.innerHTML = `<div class="form-row"><label for="hubBatchSpace">共享批次</label><select id="hubBatchSpace">
      ${isAdmin() && batch && !space ? '<option value="">新建同名共享批次</option>' : ''}
      ${choices.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}${item.status === 'closed' ? '（已截止）' : ''}</option>`).join('')}
      </select></div>
      <label class="hub-inline-check"><input type="checkbox" id="hubBatchAutoSync"/>自动同步</label>
      <p class="hub-inline-note">${isAdmin() ? '打开软件时自动同步；管理员可汇总全部成员条目。' : '打开软件时自动同步；队员仅同步本人条目。'}</p>`;
    const confirmBtn = mkBtn(batch ? '共享并同步' : '加入并同步', 'primary', async () => {
      confirmBtn.disabled = true;
      try {
        const result = await Api.hubLinkBatch(batch?.id || '', body.querySelector('#hubBatchSpace').value, body.querySelector('#hubBatchAutoSync').checked);
        dialog.close();
        await refreshState();
        await loadBatches();
        if (State.batchFilter !== result.batch_id) await focusBatch(result.batch_id);
        else await refreshEntries();
        await syncBatch({ id: result.batch_id });
      } catch (e) { confirmBtn.disabled = false; toast(e.message, 'err'); }
    });
    confirmBtn.disabled = !choices.length && !(isAdmin() && batch && !space);
    if (confirmBtn.disabled) body.appendChild(el('p', 'hub-inline-note', '暂无共享批次，请联系管理员创建。'));
    dialog = modal({ title: batch ? `共享「${batch.name}」` : '加入共享批次', compact: true, body,
      footer: [mkBtn('取消', 'ghost', () => dialog.close()), confirmBtn] });
  }

  function summaryText() {
    if (!state.connected) return '未连接（纯离线模式）';
    const roleLabel = state.role === 'admin' ? '管理员' : '队员';
    return `已连接 · ${state.name || '未命名'}（${roleLabel}）`;
  }

  function matchesCurrentHub(hub) {
    return !!(state.connected && hub && hub.remote_entry_id && (!hub.server_url || hub.server_url === state.server_url));
  }

  function canQuickApprove(entry) {
    if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
    const hub = entry?.hub;
    return isAdmin() && matchesCurrentHub(hub) && ['submitted', 'needs_fix', 'updated'].includes(hub.review_state);
  }

  function canQuickReturn(entry) {
    if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
    const hub = entry?.hub;
    return isAdmin() && matchesCurrentHub(hub) && ['submitted', 'updated'].includes(hub.review_state);
  }

  function canRevertReview(entry) {
    if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return false;
    const hub = entry?.hub;
    return isAdmin() && matchesCurrentHub(hub) && hub.review_state === 'locked';
  }

  function badgeHtml(entry) {
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub)) return '';
    const st = hub.review_state || '';
    const space = hub.space_name ? `「${hub.space_name}」` : '共享区';
    if (st === 'needs_fix') {
      const tip = hub.review_note ? `${space} 审核退回：${hub.review_note}` : `${space} 审核退回修改`;
      return `<span class="badge hub-needs-fix" data-tooltip="${esc(tip)}">待修改</span>`;
    }
    if (st === 'updated') {
      return `<span class="badge hub-updated" data-tooltip="${esc(`${space} 已重新提交，等待汇总人复核`)}">待复核</span>`;
    }
    if (st === 'locked') {
      return `<span class="badge hub-locked" data-tooltip="${esc(`${space} 已审核通过并锁定，队员不可修改；管理员可恢复待审核`)}">已审核</span>`;
    }
    if (st === 'withdrawn') {
      return `<span class="badge hub-withdrawn" data-tooltip="${esc(`${space} 已撤回`)}">已撤回</span>`;
    }
    return '';
  }

  function cardNoteHtml(entry) {
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub) || hub.review_state !== 'needs_fix' || !hub.review_note) return '';
    return `<div class="hub-review-note" data-tooltip-overflow="${esc(hub.review_note)}">审核意见：${esc(hub.review_note)}</div>`;
  }

  function detailBannerHtml(entry) {
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub)) return '';
    const reimbLocked = typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry);
    const label = REVIEW_LABELS[hub.review_state] || hub.review_state || '已同步';
    const canApprove = !reimbLocked && canQuickApprove(entry);
    const canRevert = !reimbLocked && canRevertReview(entry);
    const canPush = !reimbLocked && state.connected && hub.review_state !== 'withdrawn' && (hub.review_state !== 'locked' || isAdmin());
    const canReview = !reimbLocked && isAdmin() && hub.review_state !== 'withdrawn';
    const canWithdraw = !reimbLocked && state.connected && hub.review_state !== 'withdrawn' && (hub.review_state !== 'locked' || isAdmin());
    const localName = entry.profile_name || State.profiles?.find(p => p.id === entry.profile_id)?.name || '';
    const badgeTip = hub.review_state === 'locked'
      ? '已审核通过并锁定，队员不可修改；管理员可恢复待审核'
      : '';
    const pushTitle = hub.space_name
      ? `将本条修改与新材料直接上传到共享区「${hub.space_name}」`
      : '将本条修改与新材料直接上传到当前共享区';
    return `<div class="hub-detail-bar is-${esc(hub.review_state || 'submitted')}">
      <div class="hub-detail-copy">
        <b>共享区 · ${esc(hub.space_name || '已关联')}</b>
        <span class="badge hub-${esc(hub.review_state || 'submitted')}"${badgeTip ? ` title="${esc(badgeTip)}"` : ''}>${esc(label)}</span>
        ${hub.owner_name && hub.owner_name !== localName ? `<span class="hub-detail-meta">共享报账人 ${esc(hub.owner_name)}</span>` : ''}
        ${hub.review_note ? `<div class="hub-detail-note">审核意见：${esc(hub.review_note)}</div>` : ''}
      </div>
      <div class="hub-detail-actions">
        ${canApprove ? '<button type="button" class="btn small primary" data-hub-detail-approve title="审核通过并锁定（通过后队员不可修改，管理员可恢复待审核）">审核通过</button>' : ''}
        ${canApprove ? '<button type="button" class="btn small ghost" data-hub-detail-return title="退回给队员修改并填写原因">退回修改</button>' : ''}
        ${canRevert ? '<button type="button" class="btn small ghost" data-hub-detail-revert title="解除锁定并恢复为待审核，允许队员修改或重新审查">恢复待审核</button>' : ''}
        ${canPush ? `<button type="button" class="btn small ghost" data-hub-detail-push title="${esc(pushTitle)}">上传更新</button>` : ''}
        ${canReview ? '<button type="button" class="btn small ghost" data-hub-detail-review>审核状态</button>' : ''}
        ${canWithdraw ? '<button type="button" class="btn small ghost" data-hub-detail-withdraw>撤回</button>' : ''}
      </div>
    </div>`;
  }

  function entrySharedBatch(entry) {
    if (!state.connected || !entry) return null;
    if (Array.isArray(entry.batches)) {
      for (const b of entry.batches) {
        if (!b?.id) continue;
        const shared = batchInfo(b);
        if (shared && shared.space_id && canSyncBatch(b)) return { batch: b, shared };
      }
      return null;
    }
    const active = activeBatchObject();
    if (active) {
      const shared = batchInfo(active);
      if (shared && shared.space_id && canSyncBatch(active)) return { batch: active, shared };
    }
    return null;
  }

  function detailHeaderAction(entry, onChanged) {
    if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) return null;
    if (!state.connected || (matchesCurrentHub(entry?.hub) && entry.hub.review_state !== 'withdrawn') || typeof document === 'undefined' || !document.createElement) return null;
    const target = entrySharedBatch(entry);
    if (!target) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'modal-head-action';
    button.setAttribute('data-hub-detail-push', '');
    button.setAttribute('aria-label', '上传到当前共享区');
    button.dataset.tooltip = `直接上传到共享批次「${target.shared.space_name || target.batch.name}」`;
    button.innerHTML = uiIcon('cloudUpload', 15) || uiIcon('cloud', 15);
    button.onclick = () => pushSingleEntryToSpace(
      entry.id,
      target.shared.space_id,
      target.shared.space_name || target.batch.name || '',
      { button, onDone: onChanged, isUpdate: false },
    );
    return button;
  }

  function bindDetailBanner(body, entry, onChanged, { beforeAction } = {}) {
    const runWithFlush = async (fn) => {
      if (typeof beforeAction === 'function') {
        const ok = await beforeAction();
        if (ok === false) return;
      }
      return fn();
    };
    const approveBtn = body.querySelector('[data-hub-detail-approve]');
    if (approveBtn) {
      approveBtn.onclick = () => quickApproveEntry(entry, {
        button: approveBtn,
        onDone: onChanged,
        beforeSubmit: beforeAction,
      });
    }
    const returnBtn = body.querySelector('[data-hub-detail-return]');
    if (returnBtn) {
      returnBtn.onclick = () => runWithFlush(() => openReturnDialog(entry, { onDone: onChanged }));
    }
    const revertBtn = body.querySelector('[data-hub-detail-revert]');
    if (revertBtn) {
      revertBtn.onclick = () => quickRevertReview(entry, {
        button: revertBtn,
        onDone: onChanged,
        beforeSubmit: beforeAction,
      });
    }
    const pushBtn = body.querySelector('[data-hub-detail-push]');
    if (pushBtn) {
      pushBtn.onclick = () => pushEntryUpdate(entry, {
        button: pushBtn,
        onDone: onChanged,
        beforeSubmit: beforeAction,
      });
    }
    const reviewBtn = body.querySelector('[data-hub-detail-review]');
    if (reviewBtn) {
      reviewBtn.onclick = () => runWithFlush(() => openReviewDialog(entry, { onDone: onChanged }));
    }
    const withdrawBtn = body.querySelector('[data-hub-detail-withdraw]');
    if (withdrawBtn) {
      withdrawBtn.onclick = () => runWithFlush(() => withdrawEntryFlow(entry, { onDone: onChanged }));
    }
  }

  async function openPullPreview(space, { onDone, batchId = '' } = {}) {
    if (!State.currentProfileId) { toast('请先创建报账人', 'err'); return; }
    const progress = taskProgress(`正在读取共享区「${space.name}」…`);
    try {
      const preview = await Api.hubPreviewPull(space.id, State.scheme?.id);
      progress.close();
      const withdrawn = preview.withdrawn_local || [];
      const withdrawnBanner = withdrawn.length
        ? `<div class="bindle-integrity-warning hub-withdrawn-banner">
            <b>有 ${withdrawn.length} 条本机已拉取条目在共享区被撤回</b>
            <span>${esc(withdrawn.map((w) => `${w.owner_name || '成员'} · ${w.invoice_no || w.seller || '未命名'}`).join('、'))}（本机记录会保留，不会被自动删除）。</span>
          </div>`
        : '';
      if (!preview.entries?.length && !withdrawn.length) {
        toast(`共享区「${space.name}」目前没有可拉取的条目`, 'ok');
        return;
      }
      if (!preview.entries?.length && withdrawn.length) {
        const wBody = el('div', '', `
          <div class="bindle-integrity-warning hub-withdrawn-banner">
            <b>有 ${withdrawn.length} 条本机已拉取条目在共享区被撤回</b>
            <span>以下条目已被提交人撤回（本机记录会保留，不会被自动删除）：</span>
          </div>
          <ul class="diagnostic-list">${withdrawn.map((w) =>
            `<li><b>${esc(w.owner_name || '成员')}</b> · ${esc(w.invoice_no || w.seller || '未命名')}</li>`
          ).join('')}</ul>`);
        let wm;
        const ackBtn = mkBtn('确认知晓并更新状态', 'primary', async () => {
          ackBtn.disabled = true;
          try {
            const r = await Api.hubApplyPull(space.id, State.currentProfileId, { selected_entry_indexes: [] });
            wm.close();
            await refreshEntries();
            onDone?.(r);
            toast('已更新本机撤回状态标记', 'ok');
          } catch (err) {
            toast(err.message, 'err');
            ackBtn.disabled = false;
          }
        });
        wm = modal({
          title: `共享区撤回提醒 · ${space.name}`,
          body: wBody,
          footer: [mkBtn('关闭', 'ghost', () => wm.close()), ackBtn],
        });
        return;
      }
      await openBindleImportPreview(`hub:${space.id}`, preview, {
        title: `从共享区拉取 · ${space.name}`,
        sourceLabel: `共享区 · ${space.name}`,
        suggestedBatchName: space.name,
        defaults: batchId ? { batchMode: 'existing', batchId } : undefined,
        comparisonLabel: '共享区',
        sourceBanner: withdrawnBanner,
        entryReviewLabel: (entry) => REVIEW_LABELS[entry.hub_meta?.review_state] || '审核意见已更新',
        confirmLabel: '同步到本机',
        progressText: '正在下载缺失材料并同步到本机…',
        busyText: '正在同步…',
        reopenWithScheme: (scheme) => Api.hubPreviewPull(space.id, scheme),
        applyImport: (_tampered, opts) => Api.hubApplyPull(space.id, State.currentProfileId, opts),
        onImported: (r) => { onDone?.(r); },
      });
    } catch (e) {
      progress.close();
      toast(e.message, 'err');
    }
  }

  async function openSpaceEntries(space) {
    const body = el('div', '', `
      <div class="form-row">
        <label for="hubEntrySearch">搜索条目</label>
        <input id="hubEntrySearch" type="search" placeholder="发票号码、销售方、抬头或报账人" disabled>
      </div>
      <div class="hub-entry-meta" role="status"></div>
      <div class="hub-entry-results"></div>`);
    const search = body.querySelector('input');
    const status = body.querySelector('[role="status"]');
    const results = body.querySelector('.hub-entry-results');
    let entries = [];
    const render = () => {
      const query = search.value.trim().toLowerCase();
      const rows = entries.filter((entry) => [entry.invoice_no, entry.seller, entry.title, entry.owner_name]
        .some((value) => String(value || '').toLowerCase().includes(query)));
      status.textContent = !entries.length ? '这个共享批次暂无可查看的条目。'
        : query ? `显示 ${rows.length} / ${entries.length} 条` : `共 ${entries.length} 条`;
      results.innerHTML = rows.length ? `
        <table class="items-table hub-entry-table" aria-label="共享条目">
          <thead><tr><th scope="col">发票</th><th scope="col">报账人</th><th scope="col">金额</th><th scope="col">状态</th></tr></thead>
          <tbody>${rows.map((entry) => `
            <tr>
              <td><b>${esc(entry.seller || entry.title || '未命名条目')}</b>
                ${entry.invoice_no ? `<div class="hub-entry-meta">${esc(entry.invoice_no)}</div>` : ''}
              </td>
              <td>${esc(entry.owner_name || '—')}</td>
              <td class="num">${esc(fmtMoney(entry.total))}</td>
              <td><span class="badge hub-${esc(entry.review_state?.replace('_', '-'))}">${esc(REVIEW_LABELS[entry.review_state] || '—')}</span>
                ${entry.review_note ? `<div class="hub-entry-meta">${esc(entry.review_note)}</div>` : ''}
              </td>
            </tr>`).join('')}</tbody>
        </table>` : (entries.length ? '<p class="hub-inline-note">没有匹配的条目。</p>' : '');
    };
    const load = async () => {
      refreshBtn.disabled = true;
      search.disabled = true;
      status.textContent = '正在读取共享条目…';
      results.innerHTML = '';
      try {
        const res = await Api.hubListSpaceEntries(space.id);
        entries = res.entries || [];
        search.disabled = !entries.length;
        render();
      } catch (e) {
        status.textContent = '读取共享条目失败。点击「刷新」重试。';
        results.textContent = e.message;
      } finally {
        refreshBtn.disabled = false;
      }
    };
    search.oninput = render;
    const refreshBtn = mkBtn('刷新', '', load);
    const m = modal({
      title: `共享条目 · ${space.name}`,
      wide: true,
      body,
      footer: [mkBtn('返回共享批次', 'ghost', () => m.close()), refreshBtn],
    });
    await load();
  }

  async function openWorkspace() {
    if (!state.connected) {
      await openSettings();
      return;
    }
    const body = el('div', 'hub-workspace');
    if (typeof Api.hubBatchLinks === 'function') batchLinks = (await Api.hubBatchLinks()).batches || {};
    let includeArchived = false;
    let spaces = [];
    let modalHandle = null;

    const render = () => {
      const roleLabel = isAdmin() ? '管理员（可查看全部成员条目）' : '队员（仅同步自己的条目）';
      const rowsHtml = spaces.length
        ? spaces.map((sp) => {
          const linkedBatchId = Object.keys(batchLinks).find((id) => batchLinks[id].space_id === sp.id);
          const stLabel = SPACE_STATUS_LABELS[sp.status] || sp.status;
          const badges = [
            `<span class="hub-stat">共 ${Number(sp.entry_count || 0)} 条</span>`,
            Number(sp.submitted_count) ? `<span class="hub-stat">待审核 ${Number(sp.submitted_count)}</span>` : '',
            Number(sp.needs_fix_count) ? `<span class="badge hub-needs-fix">待修改 ${Number(sp.needs_fix_count)}</span>` : '',
            Number(sp.updated_count) ? `<span class="badge hub-updated">待复核 ${Number(sp.updated_count)}</span>` : '',
            Number(sp.locked_count) ? `<span class="badge hub-locked" title="已审核通过并锁定">已审核 ${Number(sp.locked_count)}</span>` : '',
          ].filter(Boolean).join('');
          return `<div class="hub-space-row" data-space-id="${esc(sp.id)}">
            <div class="hub-space-info">
              <div class="hub-space-head">
                <b>${esc(sp.name)}</b>
                <span class="hub-space-status is-${esc(sp.status)}">${esc(stLabel)}</span>
              </div>
              ${sp.description ? `<div class="hub-space-desc">${esc(sp.description)}</div>` : ''}
              <div class="hub-space-stats">${badges}</div>
            </div>
            <div class="hub-space-actions">
              <button type="button" class="btn small" data-hub-view="${esc(sp.id)}">查看条目</button>
              <button type="button" class="btn small primary" data-hub-batch="${esc(sp.id)}" data-local-batch="${esc(linkedBatchId || '')}">${linkedBatchId ? '打开批次' : '加入本机'}</button>
            </div>
          </div>`;
        }).join('')
        : '<div class="hub-inline-note">暂无共享批次。' + (isAdmin() ? '可在下方新建，或右键本地批次共享。' : '请联系负责人创建。') + '</div>';

      body.innerHTML = `
        <div class="hub-identity-bar">
          <div>
            <b>${esc(state.name || '已连接')}</b>
            <span class="hub-inline-note">${esc(roleLabel)} · ${esc(state.server_url)}</span>
          </div>
          <div class="hub-identity-actions">
            <label class="hub-inline-check"><input type="checkbox" id="hubShowArchived" ${includeArchived ? 'checked' : ''}/> 显示已归档</label>
            <button type="button" class="btn small ghost" id="hubRefreshSpaces">刷新</button>
            <button type="button" class="btn small ghost" id="hubOpenSettings">设置</button>
          </div>
        </div>
        <div class="hub-space-list">${rowsHtml}</div>
        ${isAdmin() ? `<div class="hub-quick-create">
          <input id="hubNewSpaceName" aria-label="共享批次名称" placeholder="共享批次名称"/>
          <input id="hubNewSpaceDesc" aria-label="共享批次说明" placeholder="说明（可选）"/>
          <button type="button" class="btn small" id="hubCreateSpaceBtn">新建批次</button>
        </div><label class="hub-inline-check"><input id="hubCreateJoinLocal" type="checkbox" checked/>创建后加入本机批次栏</label>` : ''}`;

      body.querySelector('#hubShowArchived').onchange = (ev) => {
        includeArchived = ev.target.checked;
        loadSpaces();
      };
      body.querySelector('#hubRefreshSpaces').onclick = () => loadSpaces();
      body.querySelector('#hubOpenSettings').onclick = () => openSettings();
      body.querySelectorAll('[data-hub-view]').forEach((btn) => {
        btn.onclick = () => {
          const space = spaces.find((item) => item.id === btn.dataset.hubView);
          if (space) openSpaceEntries(space);
        };
      });
      body.querySelectorAll('[data-hub-batch]').forEach((btn) => {
        btn.onclick = async () => {
          const sp = spaces.find((item) => item.id === btn.dataset.hubBatch);
          if (!sp) return;
          modalHandle?.close();
          if (btn.dataset.localBatch) {
            if (State.batchFilter !== btn.dataset.localBatch) await focusBatch(btn.dataset.localBatch);
          } else await openBatchSharing(null, { space: sp });
        };
      });
      const createBtn = body.querySelector('#hubCreateSpaceBtn');
      if (createBtn) {
        createBtn.onclick = async () => {
          const name = body.querySelector('#hubNewSpaceName').value.trim();
          const desc = body.querySelector('#hubNewSpaceDesc').value.trim();
          if (!name) { toast('请填写共享批次名称', 'err'); return; }
          createBtn.disabled = true;
          let created;
          try {
            created = (await Api.hubCreateSpace(name, desc)).space;
            if (body.querySelector('#hubCreateJoinLocal').checked && created?.id) {
              await Api.hubLinkBatch('', created.id, false);
              await refreshState();
              await loadBatches();
            }
            toast(`已创建共享批次「${name}」`, 'ok');
            await loadSpaces();
          } catch (e) {
            toast(created ? `共享批次已创建，加入本机未完成：${e.message}。可点击「加入本机」继续。` : e.message, 'err');
            if (created) await loadSpaces();
          }
          finally { createBtn.disabled = false; }
        };
      }
    };

    const loadSpaces = async () => {
      body.innerHTML = '<p class="hub-inline-note">正在读取共享批次…</p>';
      try {
        const res = await Api.hubListSpaces(includeArchived);
        spaces = res.spaces || [];
        if (res.hub) { state = { ...state, ...res.hub }; applyVisibility(); }
        render();
      } catch (e) {
        body.innerHTML = `<div class="diagnostic-section is-blocked"><b>读取失败</b><div>${esc(e.message)}</div></div>`;
      }
    };

    modalHandle = modal({
      title: '共享批次',
      wide: true,
      body,
      footer: [mkBtn('关闭', 'ghost', () => modalHandle.close())],
    });
    await loadSpaces();
  }

  async function pushSingleEntryToSpace(
    entryId,
    spaceId,
    spaceName = '',
    { button = null, onDone, beforeSubmit, isUpdate = true } = {},
  ) {
    if (!state.connected) {
      toast('尚未连接共享区，请先在设置中配置', 'err');
      await openSettings();
      return false;
    }
    if (!entryId || !spaceId) {
      toast('请先将条目放入已共享的批次，再上传到共享区', 'err');
      return false;
    }
    if (quickPushInFlight.has(entryId)) return false;

    const startEpoch = sessionEpoch;
    quickPushInFlight.add(entryId);
    const origText = button ? button.textContent : '';
    const origDisabled = button ? !!button.disabled : false;
    if (button) {
      button.disabled = true;
      if (window.TidocUI?.setBusy) window.TidocUI.setBusy(button, true, '上传中…');
      else button.textContent = '上传中…';
    }
    try {
      if (typeof beforeSubmit === 'function') {
        const ok = await beforeSubmit();
        if (ok === false) return false;
      }
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      const prepared = await Api.hubPreparePush(spaceId, [entryId]);
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      const res = await Api.hubPushEntries(spaceId, [entryId], spaceName || '', prepared.plan_id);
      if (startEpoch !== sessionEpoch || !state.connected) return false;

      if (res.pushed?.length || res.unchanged?.length) {
        await refreshState();
        if (startEpoch !== sessionEpoch || !state.connected) return false;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(res.pushed?.length ? (isUpdate ? '已上传更新到共享区' : '已上传到共享区') : '共享区已是最新，无需上传', 'ok');
        return true;
      }
      if (res.conflicts?.length) {
        const errText = res.conflicts[0].error || '共享区条目已更新，请先拉取合并后再上传更新。';
        const cBody = el('div', '', `
          <div class="diagnostic-section is-warning hub-push-result">
            <b>共享区版本有更新</b>
            <div>${esc(errText)}</div>
          </div>`);
        let cm;
        const pullBtn = mkBtn('立即拉取合并', 'primary', () => {
          cm.close();
          openPullPreview({ id: spaceId, name: spaceName || '共享批次' }, { onDone });
        });
        cm = modal({
          title: '需要核对版本变化',
          compact: true,
          body: cBody,
          footer: [mkBtn('关闭', 'ghost', () => cm.close()), pullBtn],
        });
        return false;
      }
      if (res.locked?.length) {
        await refreshState();
        if (startEpoch !== sessionEpoch || !state.connected) return false;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(res.locked[0].error || '条目已被审核锁定，无法上传更新', 'err');
        return false;
      }
      const errMsg = res.duplicates?.[0]?.error || res.failed?.[0]?.error || '上传失败，请重试';
      toast(errMsg, 'err');
      return false;
    } catch (e) {
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      toast(e?.message || '上传失败', 'err');
      return false;
    } finally {
      quickPushInFlight.delete(entryId);
      if (button && (!('isConnected' in button) || button.isConnected)) {
        if (window.TidocUI?.setBusy) window.TidocUI.setBusy(button, false);
        else button.textContent = origText;
        button.disabled = origDisabled;
      }
    }
  }

  async function pushEntryUpdate(entry, opts = {}) {
    if (!entry?.id) return false;
    const hub = entry.hub;
    if (matchesCurrentHub(hub) && hub?.space_id && hub.review_state !== 'withdrawn') {
      return pushSingleEntryToSpace(entry.id, hub.space_id, hub.space_name || '', {
        ...opts,
        isUpdate: true,
      });
    }
    const target = entrySharedBatch(entry);
    if (target) {
      return pushSingleEntryToSpace(entry.id, target.shared.space_id, target.shared.space_name || target.batch.name || '', {
        ...opts,
        isUpdate: false,
      });
    }
    toast('请先将条目放入已共享的批次，再上传到共享区', 'err');
    return false;
  }

  async function confirmAndWithdrawBeforeBatchLeave(entryIds, targetBatchId = '', options = {}) {
    const ids = [...new Set((entryIds || []).filter(Boolean))];
    if (!ids.length) return true;
    const entryMap = new Map((typeof State !== 'undefined' && Array.isArray(State.entries) ? State.entries : []).map((e) => [e.id, e]));
    const loaded = await Promise.all(ids.map(async (id) => {
      let entry = entryMap.get(id) || null;
      if ((!entry || !entry.batches) && typeof Api.getEntry === 'function') {
        try { entry = await Api.getEntry(id); } catch (e) {}
      }
      let curBatchId = entry?.batches?.[0]?.id || '';
      if (!curBatchId && typeof Api.batchesOfEntry === 'function') {
        try {
          const rows = await Api.batchesOfEntry(id);
          curBatchId = rows?.[0]?.id || '';
        } catch (e) {}
      }
      return { id, entry, curBatchId };
    }));
    const nextBatchId = targetBatchId || '';
    const leavingShared = loaded.filter(({ entry, curBatchId }) => (
      curBatchId
      && curBatchId !== nextBatchId
      && entry?.hub?.remote_entry_id
      && entry.hub.review_state !== 'withdrawn'
    ));
    if (!leavingShared.length) return true;

    if (!state.connected) {
      toast('有条目已上传到共享区，请先连接共享区后再移出（移出需同步撤回）', 'err');
      return false;
    }
    if (leavingShared.some(({ entry }) => entry.hub.server_url && entry.hub.server_url !== state.server_url)) {
      toast('部分条目关联了其他共享服务器，请切换到对应账号后再移出', 'err');
      return false;
    }
    const locked = leavingShared.filter(({ entry }) => entry.hub.review_state === 'locked');
    if (!isAdmin() && locked.length) {
      const names = locked.slice(0, 2).map(({ entry }) => entry.invoice_no || entry.seller || '未命名条目').join('、');
      toast(`有 ${locked.length} 条已审核锁定（${names}），不能移出共享批次；请先联系管理员恢复待审核`, 'err');
      return false;
    }

    const hasLockedAdmin = isAdmin() && leavingShared.some(({ entry }) => entry.hub.review_state === 'locked');
    const targetBatch = State.batches?.find((batch) => batch.id === nextBatchId);
    const targetShared = targetBatch && batchInfo(targetBatch);
    const actionLabel = options.actionLabel || (targetBatch ? `移到「${targetBatch.name}」` : '移出当前批次');
    const confirmLabel = options.confirmLabel || (nextBatchId ? '撤回并移动' : '撤回并移出');
    const previewNames = leavingShared.slice(0, 5).map(({ entry }) => {
      const title = [entry.seller, entry.invoice_no].filter(Boolean).join(' · ') || '未命名条目';
      const space = entry.hub?.space_name ? `（${entry.hub.space_name}）` : '';
      return `<li><b>${esc(title)}</b>${esc(space)}</li>`;
    }).join('');
    const extraCount = leavingShared.length > 5 ? `<li class="hub-inline-note">另有 ${leavingShared.length - 5} 条…</li>` : '';

    return await new Promise((resolve) => {
      let settled = false;
      let busy = false;
      const withdrawnIds = new Set();
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const body = el('div', 'hub-push-dialog');
      body.innerHTML = `
        <p>以下 <b>${leavingShared.length}</b> 条已上传到共享区，${esc(actionLabel)}后将同时从原共享批次撤回（其他人将不再看到）。</p>
        ${targetShared ? '<p class="hub-inline-note">移入目标批次后，需同步目标批次才会向团队提供这些条目。</p>' : ''}
        ${hasLockedAdmin ? '<p class="hub-inline-note">其中包含「已审核」条目，管理员撤回后将一并解除锁定。</p>' : ''}
        <ul class="diagnostic-list">${previewNames}${extraCount}</ul>
        <div id="hubLeaveWithdrawStatus" role="status"></div>`;
      const statusEl = body.querySelector('#hubLeaveWithdrawStatus');
      const cancelBtn = mkBtn('取消', 'ghost', () => {
        if (busy) return;
        m.close();
        done(false);
      });
      const confirmBtn = mkBtn(confirmLabel, 'primary', async () => {
        if (busy) return;
        busy = true;
        cancelBtn.disabled = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = '撤回中…';
        try {
          for (const [index, { entry }] of leavingShared.entries()) {
            if (withdrawnIds.has(entry.id)) continue;
            statusEl.textContent = `正在从共享区撤回第 ${index + 1} / ${leavingShared.length} 条…`;
            await Api.hubWithdrawEntry(entry.id);
            withdrawnIds.add(entry.id);
          }
          await refreshState();
          done(true);
          m.close();
        } catch (e) {
          try { await refreshState(); await refreshEntries(); } catch (_) {}
          busy = false;
          cancelBtn.disabled = false;
          confirmBtn.disabled = false;
          confirmBtn.textContent = withdrawnIds.size ? '继续撤回并移动' : confirmLabel;
          statusEl.textContent = `已撤回 ${withdrawnIds.size}/${leavingShared.length} 条，本地条目尚未移动。${e?.message || '撤回失败'}；可重试继续。`;
          toast(statusEl.textContent, 'err');
        }
      });
      const m = modal({
        title: '移出共享批次并撤回',
        compact: true,
        guard: () => !busy,
        onClose: () => done(false),
        body,
        footer: [cancelBtn, confirmBtn],
      });
    });
  }

  async function quickReviewEntry(entry, targetState, { button = null, onDone, beforeSubmit } = {}) {
    if (!isAdmin()) { toast('仅管理员可以修改审核状态', 'err'); return false; }
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub)) { toast('该条目尚未关联当前共享区', 'err'); return false; }
    if (hub.review_state === 'withdrawn') { toast('已撤回条目不支持直接修改审核状态', 'err'); return false; }
    if (targetState === 'locked' && hub.review_state === 'locked') return false;
    if (targetState === 'submitted' && hub.review_state !== 'locked') return false;
    if (quickReviewInFlight.has(entry.id)) return false;

    const startEpoch = sessionEpoch;
    quickReviewInFlight.add(entry.id);
    const origText = button ? button.textContent : '';
    const origDisabled = button ? !!button.disabled : false;
    if (button) {
      button.disabled = true;
      if (window.TidocUI?.setBusy) window.TidocUI.setBusy(button, true, targetState === 'locked' ? '通过中…' : '恢复中…');
      else button.textContent = targetState === 'locked' ? '通过中…' : '恢复中…';
    }
    try {
      if (typeof beforeSubmit === 'function') {
        const ok = await beforeSubmit();
        if (ok === false) return false;
      }
      if (startEpoch !== sessionEpoch || !state.connected || !isAdmin()) return false;
      const submissionId = nextSubmissionId();
      const res = await Api.hubReviewEntry(entry.id, targetState, '', true, submissionId);
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      await refreshState();
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(targetState === 'locked' ? '已审核通过并锁定' : '已恢复待审核', 'ok');
      return true;
    } catch (e) {
      if (startEpoch !== sessionEpoch || !state.connected) return false;
      if (e.code === 'review_unconfirmed') {
        toast(e.message || '审核提交结果未确认，请打开「审核状态」核对或重试', 'err');
      } else {
        toast(e.message || '审核操作失败', 'err');
      }
      return false;
    } finally {
      quickReviewInFlight.delete(entry.id);
      if (button && (!('isConnected' in button) || button.isConnected)) {
        if (window.TidocUI?.setBusy) window.TidocUI.setBusy(button, false);
        else button.textContent = origText;
        button.disabled = origDisabled;
      }
    }
  }

  function quickApproveEntry(entry, opts = {}) {
    return quickReviewEntry(entry, 'locked', opts);
  }

  function quickRevertReview(entry, opts = {}) {
    return quickReviewEntry(entry, 'submitted', opts);
  }

  async function openReturnDialog(entry, { onDone } = {}) {
    if (!isAdmin()) { toast('仅管理员可以修改审核状态', 'err'); return; }
    const hub = entry?.hub;
    if (!matchesCurrentHub(hub)) { toast('该条目尚未关联当前共享区', 'err'); return; }
    if (hub.review_state === 'withdrawn') { toast('已撤回条目不能退回修改', 'err'); return; }
    if (hub.review_state === 'locked') { toast('已审核条目请先恢复待审核后再退回', 'err'); return; }

    const openCheckTexts = (entry.check_lines || [])
      .filter((line) => !line.reviewed && line.text)
      .map((line) => line.text);

    const body = el('div', 'hub-review-dialog');
    body.innerHTML = `
      <div class="form-row">
        <div class="hub-review-label-row">
          <label for="hubReturnNote">退回原因（必填）</label>
          ${openCheckTexts.length ? '<button type="button" class="link-btn" id="hubFillCheckHints">填入本条识别提醒</button>' : ''}
        </div>
        <textarea id="hubReturnNote" rows="3" placeholder="例如：付款截图为订单页，请更换为微信/支付宝支付账单截图">${esc(hub.review_note || '')}</textarea>
      </div>
      <label class="hub-inline-check" style="margin-top:8px">
        <input type="checkbox" id="hubReturnPushLocal" checked/>
        同时将本机修改与补充材料推回共享区
      </label>
      <p class="hub-review-status-msg hidden" id="hubReviewStatusMsg" role="status"></p>`;

    const noteEl = body.querySelector('#hubReturnNote');
    const pushEl = body.querySelector('#hubReturnPushLocal');
    const statusMsgEl = body.querySelector('#hubReviewStatusMsg');
    const fillBtn = body.querySelector('#hubFillCheckHints');

    let submissionId = '';
    const resetSubmission = () => {
      submissionId = '';
      if (statusMsgEl) {
        statusMsgEl.textContent = '';
        statusMsgEl.classList.add('hidden');
      }
      if (!busy && saveBtn) saveBtn.textContent = '确认退回修改';
    };

    fillBtn?.addEventListener('click', () => {
      const hintText = openCheckTexts.join('；');
      noteEl.value = noteEl.value.trim() ? `${noteEl.value.trim()}\n${hintText}` : hintText;
      resetSubmission();
      noteEl.focus();
    });
    noteEl?.addEventListener('input', resetSubmission);
    pushEl?.addEventListener('change', resetSubmission);

    let busy = false;
    let m;
    const setInputsDisabled = (disabled) => {
      [noteEl, pushEl, fillBtn].forEach((node) => { if (node) node.disabled = disabled; });
    };
    const saveBtn = mkBtn('确认退回修改', 'primary', async () => {
      if (busy) return;
      const reviewNote = noteEl.value.trim();
      if (!reviewNote) {
        if (statusMsgEl) {
          statusMsgEl.textContent = '请填写退回原因后再提交。';
          statusMsgEl.classList.remove('hidden');
        }
        toast('请填写退回原因', 'err');
        noteEl.focus();
        return;
      }
      const startEpoch = sessionEpoch;
      const pushLocal = pushEl.checked;
      if (!submissionId) submissionId = nextSubmissionId();
      busy = true;
      setInputsDisabled(true);
      window.TidocUI?.setBusy(saveBtn, true, '提交中…');
      let retryMode = false;
      try {
        const res = await Api.hubReviewEntry(entry.id, 'needs_fix', reviewNote, pushLocal, submissionId);
        m.close();
        if (startEpoch !== sessionEpoch || !state.connected) return;
        await refreshState();
        if (startEpoch !== sessionEpoch || !state.connected) return;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(res.message || '已退回修改', 'ok');
      } catch (e) {
        if (startEpoch !== sessionEpoch || !state.connected) { m.close(); return; }
        if (e.code === 'review_unconfirmed') {
          retryMode = true;
          if (statusMsgEl) {
            statusMsgEl.textContent = e.message || '审核提交结果未确认，请点击「重试确认」核对结果。';
            statusMsgEl.classList.remove('hidden');
          }
        } else {
          submissionId = '';
        }
        toast(e.message, 'err');
      } finally {
        busy = false;
        const alive = m.mask ? m.mask.isConnected : !m.closed;
        if (alive) {
          setInputsDisabled(false);
          window.TidocUI?.setBusy(saveBtn, false);
          if (retryMode) saveBtn.textContent = '重试确认';
        }
      }
    });

    m = modal({
      title: '退回修改',
      compact: true,
      guard: () => !busy,
      body,
      footer: [mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), saveBtn],
    });
    noteEl?.focus();
  }

  async function openReviewDialog(entry, { onDone, initialState = '' } = {}) {
    if (!isAdmin()) { toast('仅管理员可以修改审核状态', 'err'); return; }
    const hub = entry?.hub;
    if (!hub || !hub.remote_entry_id) { toast('该条目尚未关联共享区', 'err'); return; }

    const openCheckTexts = (entry.check_lines || [])
      .filter((line) => !line.reviewed && line.text)
      .map((line) => line.text);

    const selectedState = ['needs_fix', 'submitted', 'locked'].includes(initialState)
      ? initialState
      : (hub.review_state === 'locked' ? 'locked' : (hub.review_state === 'updated' ? 'submitted' : 'needs_fix'));

    const body = el('div', 'hub-review-dialog');
    body.innerHTML = `
      <div class="form-row">
        <label for="hubReviewState">审核状态</label>
        <select id="hubReviewState">
          <option value="needs_fix" ${selectedState === 'needs_fix' ? 'selected' : ''}>退回修改（队员拉取后可见提醒并重传）</option>
          <option value="submitted" ${selectedState === 'submitted' ? 'selected' : ''}>待审核（保持或恢复待审核，允许队员修改）</option>
          <option value="locked" ${selectedState === 'locked' ? 'selected' : ''}>审核通过并锁定（通过后队员不可再改，管理员可恢复待审核）</option>
        </select>
      </div>
      <div class="form-row">
        <div class="hub-review-label-row">
          <label for="hubReviewNote">退回原因 / 审核说明</label>
          ${openCheckTexts.length ? '<button type="button" class="link-btn" id="hubFillCheckHints">填入本条识别提醒</button>' : ''}
        </div>
        <textarea id="hubReviewNote" rows="3" placeholder="退回修改时必填原因；例如：付款截图为订单页，请更换为微信/支付宝支付账单截图">${esc(hub.review_note || '')}</textarea>
      </div>
      <label class="hub-inline-check" style="margin-top:8px">
        <input type="checkbox" id="hubReviewPushLocal" checked/>
        同时将本机修改与补充材料（如查验单、识别结论）推回共享区
      </label>
      <p class="hub-review-status-msg hidden" id="hubReviewStatusMsg" role="status"></p>`;

    const stateEl = body.querySelector('#hubReviewState');
    const noteEl = body.querySelector('#hubReviewNote');
    const pushEl = body.querySelector('#hubReviewPushLocal');
    const statusMsgEl = body.querySelector('#hubReviewStatusMsg');
    const fillBtn = body.querySelector('#hubFillCheckHints');

    let submissionId = '';
    const resetSubmission = () => {
      submissionId = '';
      if (statusMsgEl) {
        statusMsgEl.textContent = '';
        statusMsgEl.classList.add('hidden');
      }
      if (!busy && saveBtn) saveBtn.textContent = '提交审核状态';
    };

    fillBtn?.addEventListener('click', () => {
      const hintText = openCheckTexts.join('；');
      noteEl.value = noteEl.value.trim() ? `${noteEl.value.trim()}\n${hintText}` : hintText;
      resetSubmission();
      noteEl.focus();
    });
    stateEl?.addEventListener('change', resetSubmission);
    noteEl?.addEventListener('input', resetSubmission);
    pushEl?.addEventListener('change', resetSubmission);

    let busy = false;
    let m;
    const setInputsDisabled = (disabled) => {
      [stateEl, noteEl, pushEl, fillBtn].forEach((node) => { if (node) node.disabled = disabled; });
    };
    const saveBtn = mkBtn('提交审核状态', 'primary', async () => {
      if (busy) return;
      const reviewState = stateEl.value;
      const reviewNote = noteEl.value.trim();
      if (reviewState === 'needs_fix' && !reviewNote) {
        if (statusMsgEl) {
          statusMsgEl.textContent = '退回修改时请填写退回原因。';
          statusMsgEl.classList.remove('hidden');
        }
        toast('请填写退回原因', 'err');
        noteEl.focus();
        return;
      }
      const startEpoch = sessionEpoch;
      const pushLocal = pushEl.checked;
      if (!submissionId) submissionId = nextSubmissionId();
      busy = true;
      setInputsDisabled(true);
      window.TidocUI?.setBusy(saveBtn, true, '提交中…');
      let retryMode = false;
      try {
        const res = await Api.hubReviewEntry(entry.id, reviewState, reviewNote, pushLocal, submissionId);
        m.close();
        if (startEpoch !== sessionEpoch || !state.connected) return;
        await refreshState();
        if (startEpoch !== sessionEpoch || !state.connected) return;
        if (onDone) await onDone(res);
        else await refreshEntries();
        toast(res.message || '已更新审核状态', 'ok');
      } catch (e) {
        if (startEpoch !== sessionEpoch || !state.connected) { m.close(); return; }
        if (e.code === 'review_unconfirmed') {
          retryMode = true;
          if (statusMsgEl) {
            statusMsgEl.textContent = e.message || '审核提交结果未确认，请点击「重试确认」核对结果。';
            statusMsgEl.classList.remove('hidden');
          }
        } else {
          submissionId = '';
        }
        toast(e.message, 'err');
      } finally {
        busy = false;
        const alive = m.mask ? m.mask.isConnected : !m.closed;
        if (alive) {
          setInputsDisabled(false);
          window.TidocUI?.setBusy(saveBtn, false);
          if (retryMode) saveBtn.textContent = '重试确认';
        }
      }
    });

    m = modal({
      title: '共享区审核状态',
      guard: () => !busy,
      body,
      footer: [mkBtn('取消', 'ghost', () => { if (!busy) m.close(); }), saveBtn],
    });
  }

  async function openBatchReviewDialog(entryIds, { initialAction = 'locked' } = {}) {
    if (!isAdmin()) { toast('仅管理员可以批量审核', 'err'); return; }
    const ids = [...new Set((entryIds || []).filter(Boolean))];
    if (!ids.length) { toast('请先选择要审核的条目', 'err'); return; }

    const visibleMap = new Map((State.entries || []).map((item) => [item.id, item]));
    const hiddenIds = ids.filter((id) => !visibleMap.has(id));
    const resolved = new Map();
    ids.forEach((id) => {
      if (visibleMap.has(id)) resolved.set(id, visibleMap.get(id));
    });
    if (hiddenIds.length && typeof Api.getEntry === 'function') {
      const progress = taskProgress('正在读取所选条目状态…');
      try {
        await Promise.all(hiddenIds.map(async (id) => {
          try {
            const entry = await Api.getEntry(id);
            if (entry) resolved.set(id, entry);
          } catch (_) {}
        }));
      } finally {
        progress.close();
      }
    }

    const ACTION_META = {
      locked: {
        label: '审核通过并锁定',
        verb: '通过',
        doneLabel: '已审核通过并锁定',
        hint: '通过后将锁定材料（队员不可再改，管理员可恢复待审核），并清除旧退回意见。',
        eligible: (st) => ['submitted', 'needs_fix', 'updated'].includes(st),
        skipLabel: (st) => (st === 'locked' ? '已审核' : (st === 'withdrawn' ? '已撤回' : '不适用')),
      },
      needs_fix: {
        label: '退回修改',
        verb: '退回',
        doneLabel: '已退回修改',
        hint: '退回后队员同步可见审核意见，修改重传后进入待复核；已审核条目需先恢复待审核。',
        eligible: (st) => ['submitted', 'needs_fix', 'updated'].includes(st),
        skipLabel: (st) => (st === 'locked' ? '已审核' : (st === 'withdrawn' ? '已撤回' : '不适用')),
      },
      submitted: {
        label: '恢复待审核',
        verb: '恢复',
        doneLabel: '已恢复待审核',
        hint: '解除锁定并恢复为待审核，允许队员继续修改或重新审查。',
        eligible: (st) => st === 'locked',
        skipLabel: (st) => (st === 'withdrawn' ? '已撤回' : '未锁定'),
      },
    };

    let action = ACTION_META[initialAction] ? initialAction : 'locked';
    const summarizeAction = (act) => {
      const meta = ACTION_META[act];
      const targets = [];
      const skips = { reimbursed: 0, alreadyLocked: 0, notLocked: 0, withdrawn: 0, unlinked: 0, missing: 0 };
      ids.forEach((id) => {
        const entry = resolved.get(id);
        if (!entry) { skips.missing++; return; }
        if (typeof isEntryReimbursed === 'function' && isEntryReimbursed(entry)) {
          skips.reimbursed++;
          return;
        }
        const hub = entry.hub;
        if (!matchesCurrentHub(hub)) { skips.unlinked++; return; }
        const st = hub.review_state || '';
        if (meta.eligible(st)) {
          targets.push(entry);
        } else if (st === 'withdrawn') {
          skips.withdrawn++;
        } else if (st === 'locked') {
          skips.alreadyLocked++;
        } else {
          skips.notLocked++;
        }
      });
      const skipParts = [];
      if (skips.reimbursed) skipParts.push(`已报销封口 ${skips.reimbursed} 条`);
      if (skips.alreadyLocked) skipParts.push(`已审核 ${skips.alreadyLocked} 条`);
      if (skips.notLocked) skipParts.push(`未锁定 ${skips.notLocked} 条`);
      if (skips.withdrawn) skipParts.push(`已撤回 ${skips.withdrawn} 条（需重新上传）`);
      if (skips.unlinked) skipParts.push(`未关联当前共享区 ${skips.unlinked} 条`);
      if (skips.missing) skipParts.push(`已删除 ${skips.missing} 条`);
      return { targets, skips, skipParts };
    };

    const body = el('div', 'hub-review-dialog');
    body.innerHTML = `
      <div class="hub-batch-review-modes" role="radiogroup" aria-label="批量审核动作">
        <label><input type="radio" name="hubBatchReviewAction" value="locked" ${action === 'locked' ? 'checked' : ''}/>审核通过并锁定</label>
        <label><input type="radio" name="hubBatchReviewAction" value="needs_fix" ${action === 'needs_fix' ? 'checked' : ''}/>退回修改</label>
        <label><input type="radio" name="hubBatchReviewAction" value="submitted" ${action === 'submitted' ? 'checked' : ''}/>恢复待审核</label>
      </div>
      <div class="hub-batch-approve-summary" id="hubBatchApproveSummary"></div>
      <div class="form-row hidden" id="hubBatchNoteRow">
        <label for="hubBatchReturnNote">统一退回原因（必填）</label>
        <textarea id="hubBatchReturnNote" rows="2" placeholder="例如：请补全付款截图后再提交"></textarea>
      </div>
      <div class="hub-batch-approve-status" id="hubBatchApproveStatus" role="status"></div>
      <div id="hubBatchApproveResult"></div>`;

    const summaryEl = body.querySelector('#hubBatchApproveSummary');
    const noteRowEl = body.querySelector('#hubBatchNoteRow');
    const noteEl = body.querySelector('#hubBatchReturnNote');
    const statusEl = body.querySelector('#hubBatchApproveStatus');
    const resultEl = body.querySelector('#hubBatchApproveResult');
    const modeInputs = [...body.querySelectorAll('[name="hubBatchReviewAction"]')];

    let plan = summarizeAction(action);
    let busy = false;
    let started = false;
    let stopRequested = false;
    let accountChanged = false;
    const outcomes = new Map();
    const submissionIds = new Map();

    const entryLabel = (entry) => [entry.seller, entry.invoice_no].filter(Boolean).join(' · ') || entry.title || entry.id;

    const renderPlan = () => {
      plan = summarizeAction(action);
      const meta = ACTION_META[action];
      const hiddenPart = hiddenIds.length ? `（含当前筛选外 ${hiddenIds.length} 条）` : '';
      summaryEl.innerHTML = `
        <div>已选 <b>${ids.length}</b> 条${esc(hiddenPart)}，本次可${esc(meta.verb)} <b>${plan.targets.length}</b> 条</div>
        ${plan.skipParts.length ? `<div class="hub-batch-approve-skip">将跳过：${esc(plan.skipParts.join('、'))}</div>` : ''}
        <div class="hub-batch-approve-skip">${esc(meta.hint)}</div>`;
      noteRowEl.classList.toggle('hidden', action !== 'needs_fix');
      if (!started) {
        submitBtn.textContent = `${meta.verb} ${plan.targets.length} 条`;
        submitBtn.disabled = !plan.targets.length;
        submitBtn.classList.remove('hidden');
        statusEl.textContent = '';
        resultEl.innerHTML = '';
      }
    };

    const setModeLocked = (locked) => {
      modeInputs.forEach((inp) => { inp.disabled = locked; });
      if (noteEl) noteEl.disabled = locked;
    };

    modeInputs.forEach((inp) => {
      inp.onchange = () => {
        if (started || !inp.checked) return;
        action = inp.value;
        renderPlan();
      };
    });

    let m;
    const cancelBtn = mkBtn('取消', 'ghost', () => {
      if (!busy) { m.close(); return; }
      stopRequested = true;
      cancelBtn.disabled = true;
      statusEl.textContent = '正在完成已发出的请求，随后停止…';
    });

    const submitBtn = mkBtn('通过 0 条', 'primary', async () => {
      if (busy || accountChanged) return;
      const meta = ACTION_META[action];
      const reviewNote = action === 'needs_fix' ? (noteEl?.value || '').trim() : '';
      if (action === 'needs_fix' && !reviewNote) {
        statusEl.textContent = '请填写统一退回原因后再提交。';
        toast('请填写退回原因', 'err');
        noteEl?.focus();
        return;
      }
      const pending = plan.targets.filter((entry) => {
        const cur = outcomes.get(entry.id);
        return !cur || cur.status !== 'ok';
      });
      if (!pending.length) return;

      const startEpoch = sessionEpoch;
      started = true;
      busy = true;
      stopRequested = false;
      setModeLocked(true);
      const closeBtn = m?.mask?.querySelector('.modal-close');
      if (closeBtn) closeBtn.disabled = true;
      submitBtn.disabled = true;
      submitBtn.textContent = `${meta.verb}中…`;
      cancelBtn.textContent = '停止';
      cancelBtn.disabled = false;
      resultEl.innerHTML = '';

      let attemptedThisRound = 0;
      const updateProgress = () => {
        if (startEpoch !== sessionEpoch || !state.connected) return;
        let okCount = 0;
        let failCount = 0;
        for (const item of outcomes.values()) {
          if (item.status === 'ok') okCount++;
          else failCount++;
        }
        statusEl.textContent = `已处理 ${okCount + failCount} / ${plan.targets.length} 条 · 成功 ${okCount} 条${failCount ? `，失败/未确认 ${failCount} 条` : ''}`;
      };
      updateProgress();

      let cursor = 0;
      const workerCount = Math.min(3, pending.length);
      const runWorker = async () => {
        while (true) {
          if (stopRequested || accountChanged) return;
          if (startEpoch !== sessionEpoch || !state.connected || !isAdmin()) {
            accountChanged = true;
            return;
          }
          const idx = cursor++;
          if (idx >= pending.length) return;
          const entry = pending[idx];
          let subId = submissionIds.get(entry.id);
          if (!subId) {
            subId = nextSubmissionId();
            submissionIds.set(entry.id, subId);
          }
          attemptedThisRound++;
          try {
            await Api.hubReviewEntry(entry.id, action, reviewNote, true, subId);
            if (startEpoch !== sessionEpoch || !state.connected) {
              accountChanged = true;
              return;
            }
            outcomes.set(entry.id, { status: 'ok' });
          } catch (e) {
            if (startEpoch !== sessionEpoch || !state.connected) {
              accountChanged = true;
              return;
            }
            if (e.code === 'review_unconfirmed') {
              // 保留同一 submissionId，供用户手动点击重试确认，绝不盲目自动重试。
              outcomes.set(entry.id, { status: 'unconfirmed', error: e.message || '审核提交结果未确认，请重试确认' });
            } else {
              submissionIds.delete(entry.id);
              const isConflict = e.status === 409 || e.code === 'conflict' || /冲突/.test(e.message || '');
              outcomes.set(entry.id, {
                status: isConflict ? 'conflict' : 'failed',
                error: e.message || '提交失败',
              });
            }
          }
          updateProgress();
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (startEpoch !== sessionEpoch || !state.connected) {
        accountChanged = true;
      }

      if (accountChanged) {
        busy = false;
        statusEl.textContent = '共享区账号或连接已变更，已停止后续提交。';
        submitBtn.classList.add('hidden');
        cancelBtn.textContent = '关闭';
        cancelBtn.disabled = false;
        if (closeBtn) closeBtn.disabled = false;
        return;
      }

      let okCount = 0;
      let unconfirmedCount = 0;
      let conflictCount = 0;
      let failedCount = 0;
      for (const item of outcomes.values()) {
        if (item.status === 'ok') okCount++;
        else if (item.status === 'unconfirmed') unconfirmedCount++;
        else if (item.status === 'conflict') conflictCount++;
        else failedCount++;
      }
      const remaining = plan.targets.length - okCount;

      if (attemptedThisRound > 0) {
        try {
          await refreshState();
          if (startEpoch === sessionEpoch && state.connected) await refreshEntries();
        } catch (e) {
          toast(e.message, 'err');
        }
      }

      if (startEpoch !== sessionEpoch || !state.connected) {
        accountChanged = true;
        busy = false;
        statusEl.textContent = '共享区账号或连接已变更，已停止后续提交。';
        submitBtn.classList.add('hidden');
        cancelBtn.textContent = '关闭';
        cancelBtn.disabled = false;
        if (closeBtn) closeBtn.disabled = false;
        return;
      }

      busy = false;
      if (remaining === 0) {
        m.close();
        toast(`${meta.doneLabel} ${okCount} 条`, 'ok');
        return;
      }

      const summaryParts = [
        okCount ? `成功 ${okCount} 条` : '',
        unconfirmedCount ? `未确认 ${unconfirmedCount} 条` : '',
        conflictCount ? `冲突 ${conflictCount} 条` : '',
        failedCount ? `失败 ${failedCount} 条` : '',
        (plan.targets.length - outcomes.size) ? `未处理 ${plan.targets.length - outcomes.size} 条` : '',
      ].filter(Boolean).join('，');
      const issueRows = plan.targets.map((entry) => {
        const item = outcomes.get(entry.id);
        if (item?.status === 'ok') return '';
        const tag = !item ? '未处理'
          : (item.status === 'unconfirmed' ? '未确认' : (item.status === 'conflict' ? '版本冲突' : '失败'));
        const detail = item?.error || '已停止，未发送';
        return `<li><b>${esc(entryLabel(entry))} · ${esc(tag)}</b><div>${esc(detail)}</div></li>`;
      }).join('');
      statusEl.textContent = '';
      resultEl.innerHTML = `<div class="diagnostic-section is-warning hub-push-result">
        <b role="status">${stopRequested ? '已停止。' : ''}${esc(summaryParts)}。</b>
        ${issueRows ? `<ul class="diagnostic-list">${issueRows}</ul>` : ''}
      </div>`;
      submitBtn.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = (plan.targets.length - outcomes.size)
        ? `继续${meta.verb}（${remaining} 条）`
        : `重试失败/未确认（${remaining} 条）`;
      cancelBtn.textContent = '关闭';
      cancelBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;
    });

    renderPlan();
    m = modal({
      title: '批量审核',
      compact: true,
      guard: () => !busy,
      body,
      footer: [cancelBtn, submitBtn],
    });
  }

  async function withdrawEntryFlow(entry, { onDone } = {}) {
    const hub = entry?.hub;
    if (!hub || !hub.remote_entry_id) { toast('该条目尚未关联共享区', 'err'); return; }
    if (!confirm('确定要从共享区撤回该条目吗？撤回后本机数据不会删除，该发票可重新提交。')) return;
    try {
      const res = await Api.hubWithdrawEntry(entry.id);
      await refreshState();
      if (onDone) await onDone(res);
      else await refreshEntries();
      toast(res.message || '已撤回', 'ok');
    } catch (e) {
      if (['revision_conflict', 'entry_locked'].includes(e.code)) {
        try { await refreshState(); await refreshEntries(); } catch (_) {}
      }
      toast(e.message, 'err');
    }
  }

  async function exportMemberAccounts() {
    try {
      const result = await Api.hubExportMemberAccounts();
      const body = el('div', '', `<p>已导出 ${Number(result.count)} 个团队账号。表格含个人登录码、人员编号、姓名、角色与状态。管理员换电脑也可查看或导出。</p>
        ${result.missing_codes ? `<p class="hub-inline-note">有 ${Number(result.missing_codes)} 个账号尚未生成登录码，或旧码尚未补存。具体原因见表格「说明」列。</p>` : ''}`);
      let dialog;
      dialog = modal({title: '账号表格已导出', body,
        footer: [mkBtn('关闭', 'ghost', () => dialog.close()), mkBtn('打开表格', 'primary', () => Api.openPath(result.path))]});
    } catch (e) { toast(e.message, 'err'); }
  }

  async function copySecretText(text, label = '个人登录码') {
    if (!text) return false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        toast(`已复制${label}`, 'ok');
        return true;
      }
    } catch (e) {
      // 剪贴板 API 不可用时回退到隐藏输入框复制，避免把明文写进提示日志。
    }
    try {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function'
          && document.body?.appendChild && typeof document.execCommand === 'function') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute?.('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
        document.body.appendChild(ta);
        ta.select?.();
        const ok = document.execCommand('copy');
        ta.remove?.();
        if (ok) {
          toast(`已复制${label}`, 'ok');
          return true;
        }
      }
    } catch (e) {}
    toast('未能写入剪贴板，请直接选中行内登录码复制', 'err');
    return false;
  }

  async function openMemberSetup(onDone) {
    const progress = taskProgress('正在核对本机报账人和共享账号…');
    try {
      const preview = await Api.hubInitializeMembers(false);
      progress.close();
      const rows = preview.profiles || [];
      if (!rows.length) { toast('请先在本机创建报账人', 'err'); return; }
      const body = el('div', 'hub-member-setup');
      body.innerHTML = `<p>确认后将本机报账人与团队固定账号关联，并将表中共享条目交给本人查看、补材料和接收审核意见。</p>
        <div class="hub-member-table-wrap"><table class="hub-member-table"><thead><tr><th>本机报账人</th><th>共享账号</th><th>已有共享条目</th></tr></thead>
        <tbody>${rows.map((row) => `<tr><td><b>${esc(row.name)}</b>${row.reviewer ? `<small>${esc(row.reviewer)}</small>` : ''}${row.conflict_reason ? `<small class="hub-conflict-hint">${esc(row.conflict_reason)}</small>` : ''}</td>
          <td><select data-member-profile="${esc(row.id)}" aria-label="${esc(row.name)}对应的共享账号">
            ${!row.user_id ? `<option value="">${row.binding_conflict ? '关联有冲突，请选择' : '有同名账号，请选择'}</option>` : ''}
            ${(row.candidates || []).map((u) => `<option value="${esc(u.id)}" ${row.user_id === u.id ? 'selected' : ''}>${esc(u.name)}${u.reviewer ? ` · ${esc(u.reviewer)}` : ''}${u.disabled ? '（已停用）' : ''} · ${esc((u.created_at || '').replace('T', ' ').replace('Z', ''))} 创建${u.device_name ? ` · ${esc(u.device_name)}` : ''}</option>`).join('')}
            <option value="new" ${row.user_id === 'new' ? 'selected' : ''}>新建固定账号</option>
            ${row.bound_user_id ? '<option value="unbind">解除当前关联（保留本机报账人与条目）</option>' : ''}
            <option value="skip">暂不分配</option>
          </select></td><td>${Number(row.entry_count)} 条</td></tr>`).join('')}</tbody></table></div>
        <p class="hub-inline-note">已有个人登录码保持不变；新账号会生成登录码，可导出表格分别交给本人。</p>`;
      let dialog, busy = false;
      const save = mkBtn('确认分配账号与条目', 'primary', async () => {
        const choices = Object.fromEntries(Array.from(body.querySelectorAll('[data-member-profile]'), (n) => [n.dataset.memberProfile, n.value]));
        if (Object.values(choices).some((value) => !value)) { toast('请先处理同名账号或关联冲突', 'err'); return; }
        if (busy) return;
        busy = true; save.disabled = true; save.textContent = '正在分配…';
        try {
          const result = await Api.hubInitializeMembers(true, choices);
          dialog.close();
          if (typeof loadProfiles === 'function') await loadProfiles();
          await refreshEntries();
          onDone?.();
          const doneBody = el('div', '', `<p>账号对应已保存，已交接 ${Number(result.assigned_count || 0)} 条共享记录。</p><p class="hub-inline-note">队员使用姓名和个人登录码登录，批次变化时继续使用原码。</p>`);
          let done;
          done = modal({title: '报账人账号已分配', body: doneBody,
            footer: [mkBtn('关闭', 'ghost', () => done.close()), mkBtn('导出账号表格', 'primary', () => exportMemberAccounts())]});
        } catch (e) { toast(e.message, 'err'); }
        finally { busy = false; save.disabled = false; save.textContent = '确认分配账号与条目'; }
      });
      dialog = modal({title: '初始化报账人账号', wide: true, body, guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => dialog.close()), save]});
    } catch (e) { progress.close(); toast(e.message, 'err'); }
  }

  async function openRosterSync(onDone) {
    if (typeof Api.hubPreviewRosterSync !== 'function') return;
    const progress = taskProgress('正在读取团队成员名册…');
    try {
      const preview = await Api.hubPreviewRosterSync();
      progress.close();
      const rows = preview.rows || [];
      const staleProfiles = preview.stale_profiles || [];
      if (!rows.length && !staleProfiles.length) { toast('团队服务器暂无可同步的成员账号', 'ok'); return; }
      const localProfiles = preview.local_profiles || [];
      const describeRow = (row) => {
        if (row.action === 'conflict') return row.conflict_reason || '有同名或映射冲突，请手动选择';
        if (row.action === 'update') return '服务端姓名或审核人已修改，将同步更新本机报账人';
        if (row.action === 'disabled') return '服务端已停用，保留本机历史并标为已停用';
        if (row.action === 'unchanged') return '已与本机报账人关联一致';
        if (row.action === 'bind') return '可关联到本机已有报账人';
        if (row.action === 'create') return '将在本机新建对应报账人并建立关联';
        if (row.action === 'skip_disabled') return '服务端已停用，默认不新建';
        return '';
      };
      const body = el('div', 'hub-member-setup');
      body.innerHTML = `<p>将团队名册同步到本机报账人，换电脑或由其他管理员代上传时沿用同一账号。</p>
        ${staleProfiles.length ? `<p class="hub-inline-note">${staleProfiles.map(p => esc(p.name)).join('、')}的原共享账号已删除。确认后解除失效关联，保留本机条目和材料；也可在下方选择关联新账号。</p>` : ''}
        <div class="hub-member-table-wrap"><table class="hub-member-table"><thead><tr><th>团队成员</th><th>同步到本机报账人</th><th>说明</th></tr></thead>
        <tbody>${rows.map((row) => {
          const u = row.user || {};
          const bound = row.bound_profile;
          const statusTags = [u.role === 'admin' ? '管理员' : '队员', u.disabled ? '已停用' : ''].filter(Boolean).join(' · ');
          const candidates = bound
            ? localProfiles.filter((p) => p.id !== bound.id)
            : (row.local_candidates || localProfiles);
          return `<tr>
            <td><b>${esc(u.name)}</b>${u.reviewer ? `<small>${esc(u.reviewer)}</small>` : ''}${statusTags ? `<small>${esc(statusTags)}</small>` : ''}</td>
            <td><select data-roster-user="${esc(u.id)}" aria-label="同步${esc(u.name)}到本机报账人">
              ${!row.choice ? '<option value="">有同名或冲突，请选择</option>' : ''}
              ${bound ? `
                <option value="update" ${row.choice === 'update' ? 'selected' : ''}>同步更新本机「${esc(bound.name)}」</option>
                <option value="keep" ${row.choice === 'keep' ? 'selected' : ''}>保持本机「${esc(bound.name)}」不变</option>
                <option value="unbind">解除当前关联</option>
              ` : `
                ${candidates.map((p) => `<option value="bind:${esc(p.id)}" ${row.choice === `bind:${p.id}` ? 'selected' : ''}>关联到本机「${esc(p.name)}」${p.reviewer ? ` · ${esc(p.reviewer)}` : ''}</option>`).join('')}
                <option value="create" ${row.choice === 'create' ? 'selected' : ''}>新建本机报账人「${esc(u.name)}」</option>
                <option value="skip" ${row.choice === 'skip' ? 'selected' : ''}>暂不同步</option>
              `}
            </select></td>
            <td><span class="hub-inline-note${row.action === 'conflict' ? ' hub-conflict-hint' : ''}">${esc(describeRow(row))}</span></td>
          </tr>`;
        }).join('')}</tbody></table></div>`;
      let dialog, busy = false;
      const applyBtn = mkBtn('确认同步到本机', 'primary', async () => {
        const selects = Array.from(body.querySelectorAll('[data-roster-user]'));
        const choices = Object.fromEntries(selects.map((n) => [n.dataset.rosterUser, n.value]));
        if (Object.values(choices).some((v) => !v)) { toast('请先处理同名成员或关联冲突', 'err'); return; }
        const boundPids = Object.values(choices).filter((v) => v.startsWith('bind:'));
        if (new Set(boundPids).size !== boundPids.length) { toast('不能将两位团队成员关联到同一个本机报账人', 'err'); return; }
        if (busy) return;
        busy = true;
        window.TidocUI?.setBusy(applyBtn, true, '同步中…');
        try {
          const res = await Api.hubApplyRosterSync(choices, preview.preview_id);
          dialog.close();
          if (typeof loadProfiles === 'function') await loadProfiles();
          await refreshEntries();
          onDone?.();
          const summary = [
            res.created ? `新建 ${res.created} 位` : '',
            res.updated ? `更新 ${res.updated} 位` : '',
            res.bound ? `关联 ${res.bound} 位` : '',
            res.unbound ? `解绑 ${res.unbound} 位` : '',
          ].filter(Boolean).join('，');
          toast(summary ? `已同步团队成员：${summary}` : '团队成员已是最新', 'ok');
        } catch (e) {
          toast(e.message, 'err');
        } finally {
          busy = false;
          if (dialog.mask?.isConnected) window.TidocUI?.setBusy(applyBtn, false);
        }
      });
      dialog = modal({
        title: '同步团队成员到本机报账人',
        wide: true,
        body,
        guard: () => !busy,
        footer: [mkBtn('取消', 'ghost', () => { if (!busy) dialog.close(); }), applyBtn],
      });
    } catch (e) { progress.close(); toast(e.message, 'err'); }
  }

  function openEditUserDialog(user, onDone) {
    const isSelf = user.id === state.user_id;
    const body = el('div', 'hub-edit-user');
    body.innerHTML = `
      <div class="form-grid compact">
        <div class="form-row"><label for="hubEditUserName">姓名</label><input id="hubEditUserName" value="${esc(user.name || '')}"/></div>
        <div class="form-row"><label for="hubEditUserReviewer">对应审核人</label><input id="hubEditUserReviewer" value="${esc(user.reviewer || '')}" placeholder="可选"/></div>
      </div>
      <div class="form-row">
        <label for="hubEditUserRole">角色权限</label>
        <select id="hubEditUserRole" ${isSelf ? 'disabled' : ''}>
          <option value="member" ${user.role === 'member' ? 'selected' : ''}>队员（仅同步本人条目）</option>
          <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>管理员（可审核、管理成员与报销进度）</option>
        </select>
        ${isSelf ? '<p class="hub-inline-note">当前正在使用的管理员账号不能自行降级。</p>' : ''}
      </div>
      <p class="hub-inline-note hidden" id="hubRoleChangeWarn">降级为队员后，该账号原有的登录码、访问令牌和旧设备会话会立即失效，请为其重新生成登录码。</p>`;
    const roleSelect = body.querySelector('#hubEditUserRole');
    const warnEl = body.querySelector('#hubRoleChangeWarn');
    roleSelect.onchange = () => {
      const isDemotion = user.role === 'admin' && roleSelect.value !== 'admin';
      warnEl.classList.toggle('hidden', !isDemotion);
    };
    let busy = false;
    let d;
    const saveBtn = mkBtn('保存成员信息', 'primary', async () => {
      if (busy) return;
      const nextName = body.querySelector('#hubEditUserName').value.trim();
      const nextReviewer = body.querySelector('#hubEditUserReviewer').value.trim();
      const nextRole = roleSelect.value;
      if (!nextName) { toast('姓名不能为空', 'err'); return; }
      busy = true;
      window.TidocUI?.setBusy(saveBtn, true, '保存中…');
      try {
        const res = await Api.hubUpdateUser(user.id, {
          name: nextName,
          reviewer: nextReviewer,
          role: isSelf ? undefined : nextRole,
        });
        d.close();
        if (res.hub) state = { ...state, ...res.hub };
        if (isSelf) await refreshState();
        await onDone?.({ isSelf, user: res.user });
        if (res.credentials_revoked) {
          toast(`已更新「${nextName}」角色并撤销原登录码与会话，请重新生成登录码`, 'ok');
        } else {
          toast(`已保存「${nextName}」`, 'ok');
        }
      } catch (e) {
        toast(e.message, 'err');
      } finally {
        busy = false;
        if (d.mask?.isConnected) window.TidocUI?.setBusy(saveBtn, false);
      }
    });
    d = modal({
      title: `编辑成员 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      body,
      footer: [mkBtn('取消', 'ghost', () => { if (!busy) d.close(); }), saveBtn],
    });
  }

  function openDeleteUserDialog(user, { supportsDelete = true, onDone } = {}) {
    if (!user || user.id === state.user_id) {
      toast('不能删除当前正在使用的管理员账号', 'err');
      return;
    }
    const reqEpoch = sessionEpoch;
    const reqIdentity = syncIdentity;
    const roleLabel = user.role === 'admin' ? '管理员' : '队员';
    const body = el('div', 'hub-delete-user');
    body.innerHTML = `
      <p>确定彻底删除成员账号 <b>${esc(user.name)}</b>（${esc(roleLabel)}${user.disabled ? ' · 已停用' : ''}）吗？</p>
      <p class="hub-delete-user-warn">此操作不可恢复，将清除该账号及未过期的登录码。</p>
      <p class="hub-delete-user-warn">仅可删除未产生共享条目、附件、审核记录或共享批次等业务历史的误建账号；有历史记录的账号会被服务端拒绝，可改用「停用」。</p>
      <p class="hub-delete-user-error${supportsDelete ? ' hidden' : ''}" id="hubDeleteUserError" role="alert">${supportsDelete ? '' : '当前团队服务端版本较旧，尚未支持删除成员账号，请先升级服务端或改用「停用」。'}</p>`;
    const errorEl = body.querySelector('#hubDeleteUserError');
    let busy = false;
    let d;
    const cancelBtn = mkBtn('取消', 'ghost', () => { if (!busy) d.close(); });
    let disableInsteadBtn = null;
    const delBtn = mkBtn('确认彻底删除', 'danger', async () => {
      if (busy) return;
      if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity) {
        d.close();
        toast('共享区账号已切换，已取消删除操作', 'err');
        return;
      }
      busy = true;
      cancelBtn.disabled = true;
      if (disableInsteadBtn) disableInsteadBtn.disabled = true;
      errorEl.classList.add('hidden');
      errorEl.textContent = '';
      window.TidocUI?.setBusy(delBtn, true, '删除中…');
      try {
        await Api.hubDeleteUser(user.id);
        d.close();
        if (reqEpoch === sessionEpoch && reqIdentity === syncIdentity) {
          toast(`已彻底删除「${user.name}」`, 'ok');
          await onDone?.({ deleted: true, userId: user.id });
        }
      } catch (e) {
        const msg = e?.message || '删除失败';
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
        if (disableInsteadBtn && !user.disabled && /停用|历史|旧|升级/.test(msg)) {
          disableInsteadBtn.classList.remove('hidden');
        }
      } finally {
        busy = false;
        if (d.mask?.isConnected) {
          cancelBtn.disabled = false;
          if (disableInsteadBtn) disableInsteadBtn.disabled = false;
          window.TidocUI?.setBusy(delBtn, false);
        }
      }
    });
    if (!supportsDelete) delBtn.disabled = true;

    const footer = [cancelBtn];
    if (!user.disabled) {
      disableInsteadBtn = mkBtn('改用停用', 'primary', async () => {
        if (busy) return;
        if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity) {
          d.close();
          toast('共享区账号已切换，已取消停用操作', 'err');
          return;
        }
        busy = true;
        cancelBtn.disabled = true;
        delBtn.disabled = true;
        window.TidocUI?.setBusy(disableInsteadBtn, true, '停用中…');
        try {
          await Api.hubUpdateUser(user.id, { disabled: true });
          d.close();
          if (reqEpoch === sessionEpoch && reqIdentity === syncIdentity) {
            toast(`已停用「${user.name}」，历史记录已保留`, 'ok');
            await onDone?.({ disabled: true, userId: user.id });
          }
        } catch (e) {
          const msg = e?.message || '停用失败';
          errorEl.textContent = msg;
          errorEl.classList.remove('hidden');
        } finally {
          busy = false;
          if (d.mask?.isConnected) {
            cancelBtn.disabled = false;
            if (supportsDelete) delBtn.disabled = false;
            window.TidocUI?.setBusy(disableInsteadBtn, false);
          }
        }
      });
      if (supportsDelete) disableInsteadBtn.classList.add('hidden');
      footer.push(disableInsteadBtn);
    }
    footer.push(delBtn);

    d = modal({
      title: `删除成员账号 · ${user.name}`,
      compact: true,
      guard: () => !busy,
      body,
      footer,
    });
    cancelBtn.focus?.();
  }

  async function openSettings() {
    await refreshState();
    const defaultProfile = State.profiles.find((p) => p.is_default) || State.profiles[0] || {};
    const body = el('div', 'hub-settings');
    let m;

    const renderDisconnected = () => {
      body.innerHTML = `
        <div class="bindle-segments" role="radiogroup" aria-label="连接方式">
          <label><input type="radio" name="hubJoinMode" value="login" checked/><span>个人登录码</span></label>
          <label><input type="radio" name="hubJoinMode" value="invite"/><span>邀请码加入</span></label>
          <label><input type="radio" name="hubJoinMode" value="token"/><span>管理员令牌</span></label>
        </div>
        <div class="form-row">
          <label for="hubServerUrl">服务器地址</label>
          <input id="hubServerUrl" value="${esc(state.server_url || state.default_url)}" placeholder="https://www.bitfsae.com/tidoc-hub"/>
        </div>
        <div id="hubLoginFields">
          <div class="form-grid compact">
            <div class="form-row"><label for="hubLoginName">姓名</label>
              <input id="hubLoginName" value="${esc(defaultProfile.name || '')}" autocomplete="username"/></div>
            <div class="form-row"><label for="hubLoginCode">个人登录码</label>
              <input id="hubLoginCode" type="password" autocomplete="current-password" placeholder="成员和管理员均可用，换电脑仍用同一码"/></div>
          </div>
          <label class="hub-inline-check"><input id="hubLoginAutoReceive" type="checkbox" checked/>自动接收并同步我的共享批次</label>
          <p class="hub-inline-note">成员和管理员均可用长期姓名与个人登录码登录；首次使用管理员令牌请切换「管理员令牌」。</p>
        </div>
        <div id="hubInviteFields" class="hidden">
          <div class="form-row">
            <label for="hubInviteCode">邀请码</label>
            <input id="hubInviteCode" placeholder="向管理员获取一次性/团队邀请码" autocomplete="off"/>
          </div>
          <div class="form-grid compact">
            <div class="form-row">
              <label for="hubJoinName">本人姓名</label>
              <input id="hubJoinName" value="${esc(defaultProfile.name || '')}" placeholder="必填"/>
            </div>
            <div class="form-row">
              <label for="hubJoinReviewer">对应审核人</label>
              <input id="hubJoinReviewer" value="${esc(defaultProfile.reviewer || '')}" placeholder="可选"/>
            </div>
          </div>
        </div>
        <div id="hubTokenFields" class="hidden">
          <div class="form-row">
            <label for="hubAccessToken">访问令牌</label>
            <input id="hubAccessToken" type="password" placeholder="th_..." autocomplete="off"/>
          </div>
        </div>
        <div class="hub-settings-actions">
          <span class="hub-inline-note">收款账号与密钥仅存本机</span>
          <button type="button" class="btn primary" id="hubConnectBtn">连接共享区</button>
        </div>`;

      const modeRadios = body.querySelectorAll('[name="hubJoinMode"]');
      const syncMode = () => {
        const mode = body.querySelector('[name="hubJoinMode"]:checked').value;
        body.querySelector('#hubInviteFields').classList.toggle('hidden', mode !== 'invite');
        body.querySelector('#hubTokenFields').classList.toggle('hidden', mode !== 'token');
        body.querySelector('#hubLoginFields').classList.toggle('hidden', mode !== 'login');
      };
      modeRadios.forEach((r) => { r.onchange = syncMode; });

      const connectBtn = body.querySelector('#hubConnectBtn');
      connectBtn.onclick = async () => {
        const mode = body.querySelector('[name="hubJoinMode"]:checked').value;
        const url = body.querySelector('#hubServerUrl').value.trim();
        if (!url) { toast('请填写服务器地址', 'err'); return; }
        connectBtn.disabled = true;
        connectBtn.textContent = '连接中…';
        try {
          let res;
          if (mode === 'login') {
            const name = body.querySelector('#hubLoginName').value.trim();
            const code = body.querySelector('#hubLoginCode').value.trim();
            if (!name || !code) { toast('请填写姓名和个人登录码', 'err'); return; }
            res = await Api.hubLogin(url, name, code, body.querySelector('#hubLoginAutoReceive').checked);
            body.querySelector('#hubLoginCode').value = '';
          } else if (mode === 'token') {
            const tok = body.querySelector('#hubAccessToken').value.trim();
            if (!tok) { toast('请填写访问令牌', 'err'); return; }
            res = await Api.hubConnectToken(url, tok);
          } else {
            const code = body.querySelector('#hubInviteCode').value.trim();
            const name = body.querySelector('#hubJoinName').value.trim();
            const reviewer = body.querySelector('#hubJoinReviewer').value.trim();
            if (!code) { toast('请填写邀请码', 'err'); return; }
            if (!name) { toast('请填写本人姓名', 'err'); return; }
            res = await Api.hubJoin(url, code, name, reviewer);
          }
          if (res.hub) state = { ...state, ...res.hub };
          applyVisibility();
          await refreshState();
          if (mode === 'login' && typeof loadProfiles === 'function') await loadProfiles();
          await refreshEntries();
          toast(res.message || '已连接共享区', 'ok');
          renderConnected();
        } catch (e) {
          toast(e.message, 'err');
        } finally {
          connectBtn.disabled = false;
          connectBtn.textContent = '连接共享区';
        }
      };
    };

    const uiPrefs = {
      openSections: new Set(['users']),
      memberSearch: '',
      memberRole: 'all',
      memberStatus: 'all',
    };

    const updateConnectedHeader = () => {
      const roleLabel = isAdmin() ? '管理员' : '队员';
      const titleEl = body.querySelector('#hubConnectedTitle');
      const metaEl = body.querySelector('#hubConnectedMeta');
      if (titleEl) titleEl.textContent = `${state.name || '已连接'}（${roleLabel}）`;
      if (metaEl) metaEl.textContent = `${state.server_url} · 令牌 ${state.token_masked || '已保存'}`;
    };

    const renderConnected = async () => {
      const roleLabel = isAdmin() ? '管理员' : '队员';
      body.innerHTML = `
        <div class="settings-block">
          <div class="settings-row">
            <div class="settings-row-copy">
              <b id="hubConnectedTitle">${esc(state.name || '已连接')}（${esc(roleLabel)}）</b>
              <span id="hubConnectedMeta">${esc(state.server_url)} · 令牌 ${esc(state.token_masked || '已保存')}</span>
            </div>
            <div class="hub-inline-btns">
              <button type="button" class="btn small ghost" id="hubVerifyBtn">验证连接</button>
              <button type="button" class="btn small danger" id="hubDisconnectBtn">断开</button>
            </div>
          </div>
        </div>
        ${!isAdmin() ? `<label class="hub-inline-check"><input id="hubAutoReceive" type="checkbox" ${state.auto_receive_batches ? 'checked' : ''}/>自动接收我的新共享批次</label>
          <p class="hub-inline-note">已有批次的自动同步在各批次「共享设置」中调整。</p><p class="hub-inline-note" id="hubReceiveStatus" role="status"></p>` : ''}
        ${isAdmin() ? '<div id="hubAdminPanel" class="hub-admin-panel"><p class="hub-inline-note">正在加载管理信息…</p></div>' : ''}`;

      const receiveToggle = body.querySelector('#hubAutoReceive');
      if (receiveToggle) receiveToggle.onchange = async () => {
        receiveToggle.disabled = true;
        try {
          const res = await Api.hubSetAutoReceiveBatches(receiveToggle.checked);
          state = {...state, ...res.hub};
          scheduleSync(0);
        } catch (e) { receiveToggle.checked = !!state.auto_receive_batches; toast(e.message, 'err'); }
        finally { receiveToggle.disabled = false; }
      };

      body.querySelector('#hubVerifyBtn').onclick = async (ev) => {
        ev.target.disabled = true;
        try {
          const res = await Api.hubRefreshMe();
          if (res.hub) state = { ...state, ...res.hub };
          applyVisibility();
          toast('连接正常', 'ok');
          renderConnected();
        } catch (e) { toast(e.message, 'err'); }
        finally { ev.target.disabled = false; }
      };
      body.querySelector('#hubDisconnectBtn').onclick = async () => {
        if (!confirm('断开后将清除本机保存的共享区令牌，已拉取到本地的条目不受影响。确定断开吗？')) return;
        const res = await Api.hubDisconnect();
        if (res.hub) state = { ...state, ...res.hub };
        applyVisibility();
        await refreshState();
        await refreshEntries();
        toast(res.message || '已断开', 'ok');
        renderDisconnected();
      };

      if (isAdmin()) {
        await renderAdminPanel(body.querySelector('#hubAdminPanel'));
      }
    };

    const renderAdminPanel = async (container) => {
      if (!container) return;
      const reqEpoch = sessionEpoch;
      const reqIdentity = syncIdentity;
      container.querySelectorAll?.('details[data-hub-section]').forEach((sec) => {
        if (sec.open) uiPrefs.openSections.add(sec.dataset.hubSection);
        else uiPrefs.openSections.delete(sec.dataset.hubSection);
      });
      const scrollHost = body.closest?.('.modal-body') || body;
      const prevScrollTop = Number(scrollHost?.scrollTop || 0);
      try {
        const [spRes, invRes, usrRes] = await Promise.all([
          Api.hubListSpaces(true),
          Api.hubListInvites(),
          Api.hubListUsers(),
        ]);
        if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity || !isAdmin() || container.isConnected === false) {
          return;
        }
        const spaces = spRes.spaces || [];
        const invites = invRes.invites || [];
        const users = usrRes.users || [];
        const supportsUserDelete = usrRes.supports_user_delete !== false;

        const renderUserCodeHtml = (u) => {
          if (u.disabled) {
            return '<span class="hub-inline-note">账号已停用，启用后可生成或使用登录码</span>';
          }
          if (isAdmin() && u.local_login_code) {
            return `<span class="hub-member-code-label">个人登录码</span>
              <code class="mono hub-member-inline-code" data-member-code-text="${esc(u.id)}">${esc(u.local_login_code)}</code>
              <button type="button" class="btn small ghost" data-copy-member-code="${esc(u.id)}" aria-label="复制${esc(u.name)}的个人登录码">复制</button>`;
          }
          if (!u.has_login_code) {
            return `<span class="hub-inline-note">尚未生成个人登录码</span>
              <button type="button" class="link-btn" data-reset-member-code="${esc(u.id)}">生成登录码</button>`;
          }
          if (u.local_login_code_status === 'stale') {
            return `<span class="hub-inline-note">本机旧码已失效（已在其他电脑重置）</span>
              <button type="button" class="link-btn" data-reset-member-code="${esc(u.id)}">重置登录码</button>`;
          }
          return `<span class="hub-inline-note">旧版登录码尚未补存，可在原电脑打开成员列表补存，或在此重置</span>
            <button type="button" class="link-btn" data-reset-member-code="${esc(u.id)}">重置登录码</button>`;
        };

        const renderUserRowInnerHtml = (u) => {
          const metaParts = [
            u.role === 'admin' ? '管理员' : '队员',
            u.id === state.user_id ? '当前账号' : '',
            u.reviewer || '',
            u.disabled ? '已停用' : '',
            u.device_name || '',
            (u.created_at || '').slice(0, 10),
          ].filter(Boolean);
          return `<div class="hub-member-main">
            <div class="hub-member-head"><b>${esc(u.name)}</b><span class="hub-inline-note">${esc(metaParts.join(' · '))}</span></div>
            <div class="hub-member-code-row">${renderUserCodeHtml(u)}</div>
          </div>
          <div class="hub-inline-btns hub-member-actions">
            <button type="button" class="btn small ghost hub-member-more-btn" data-user-more="${esc(u.id)}" title="编辑、重置登录码、停用或删除" aria-label="管理${esc(u.name)}的账号" aria-haspopup="menu">管理 ${uiIcon('chevronDown', 12)}</button>
          </div>`;
        };

        container.innerHTML = `
          <details class="detail-section minor-section" data-hub-section="accounts" ${uiPrefs.openSections.has('accounts') ? 'open' : ''}>
            <summary>报账人账号</summary>
            <div class="hub-inline-btns">
              <button type="button" class="btn small primary" id="hubInitMembers">按本机报账人初始化</button>
              <button type="button" class="btn small ghost" id="hubSyncRoster">同步团队成员到本机</button>
              <button type="button" class="btn small ghost" id="hubExportMembers">导出账号表格</button>
            </div>
            <p class="hub-inline-note">${usrRes.supports_shared_login_codes === false
              ? '当前服务器为旧版，登录码仍从本机读取；升级团队服务器后可跨电脑查看和导出。'
              : '每人一个长期账号；管理员在任意电脑均可查看、复制或导出登录码，换电脑无需重置。'}</p>
          </details>
          <details class="detail-section minor-section" data-hub-section="spaces" ${uiPrefs.openSections.has('spaces') ? 'open' : ''}>
            <summary>共享批次（${spaces.length}）</summary>
            <div class="hub-admin-list">
              ${spaces.map((sp) => `<div class="hub-admin-row">
                <div><b>${esc(sp.name)}</b> <span class="hub-inline-note">${esc(SPACE_STATUS_LABELS[sp.status] || sp.status)} · ${Number(sp.entry_count || 0)} 条</span></div>
                <div class="hub-inline-btns">
                  ${sp.status === 'active'
                    ? `<button type="button" class="btn small ghost" data-space-status="${esc(sp.id)}" data-next="closed">截止</button>`
                    : `<button type="button" class="btn small ghost" data-space-status="${esc(sp.id)}" data-next="active">重新开放</button>`}
                  ${sp.status !== 'archived'
                    ? `<button type="button" class="btn small ghost" data-space-status="${esc(sp.id)}" data-next="archived">归档</button>` : ''}
                </div>
              </div>`).join('') || '<div class="hub-inline-note">暂无共享批次</div>'}
            </div>
          </details>
          <details class="detail-section minor-section" data-hub-section="invites" ${uiPrefs.openSections.has('invites') ? 'open' : ''}>
            <summary>邀请码（${invites.length}）</summary>
            <div class="hub-quick-create" style="margin-bottom:8px">
              <select id="hubAdmInvRole">
                <option value="member">队员</option>
                <option value="admin">管理员</option>
              </select>
              <input id="hubAdmInvUses" type="number" min="1" max="200" value="20" style="width:72px" title="最大使用次数"/>
              <input id="hubAdmInvNote" placeholder="备注（如：2026赛季队员）"/>
              <button type="button" class="btn small" id="hubAdmCreateInv">生成邀请码</button>
            </div>
            <div class="hub-admin-list">
              ${invites.map((inv) => `<div class="hub-admin-row">
                <div><code class="mono">${esc(inv.code)}</code> <span class="hub-inline-note">${inv.role === 'admin' ? '管理员' : '队员'} · 已用 ${Number(inv.uses || 0)}/${Number(inv.max_uses || 0)}${inv.revoked ? ' · 已撤销' : ''}${inv.note ? ` · ${esc(inv.note)}` : ''}</span></div>
                <div class="hub-inline-btns">
                  <button type="button" class="btn small ghost" data-copy-invite="${esc(inv.code)}">复制</button>
                  ${inv.revoked ? '' : `<button type="button" class="btn small danger" data-revoke-invite="${esc(inv.code)}">撤销</button>`}
                </div>
              </div>`).join('') || '<div class="hub-inline-note">暂无邀请码</div>'}
            </div>
          </details>
          <details class="detail-section minor-section" data-hub-section="users" ${uiPrefs.openSections.has('users') ? 'open' : ''}>
            <summary>已加入成员（${users.length}）</summary>
            ${users.length ? `<div class="hub-member-filters">
              <input id="hubMemberSearch" type="search" placeholder="搜姓名或审核人…" value="${esc(uiPrefs.memberSearch)}" aria-label="按姓名或审核人搜索成员"/>
              <select id="hubMemberRoleFilter" aria-label="按角色筛选">
                <option value="all" ${uiPrefs.memberRole === 'all' ? 'selected' : ''}>全部角色</option>
                <option value="member" ${uiPrefs.memberRole === 'member' ? 'selected' : ''}>队员</option>
                <option value="admin" ${uiPrefs.memberRole === 'admin' ? 'selected' : ''}>管理员</option>
              </select>
              <select id="hubMemberStatusFilter" aria-label="按状态筛选">
                <option value="all" ${uiPrefs.memberStatus === 'all' ? 'selected' : ''}>全部状态</option>
                <option value="active" ${uiPrefs.memberStatus === 'active' ? 'selected' : ''}>仅启用</option>
                <option value="disabled" ${uiPrefs.memberStatus === 'disabled' ? 'selected' : ''}>仅停用</option>
              </select>
              <span class="hub-inline-note" id="hubMemberFilterCount"></span>
            </div>` : ''}
            <div class="hub-admin-list" id="hubMemberList"></div>
          </details>`;

        container.querySelectorAll?.('details[data-hub-section]').forEach((sec) => {
          sec.ontoggle = () => {
            if (sec.open) uiPrefs.openSections.add(sec.dataset.hubSection);
            else uiPrefs.openSections.delete(sec.dataset.hubSection);
          };
        });

        const resetMemberCodeFlow = async (user, triggerBtn) => {
          if (!user) return;
          const isSelf = user.id === state.user_id;
          const hadCode = !!user.has_login_code;
          const msg = isSelf
            ? `为当前管理员账号「${user.name}」生成新登录码？其他设备的旧会话和旧登录码会立即失效，当前窗口保持登录。`
            : `为「${user.name}」${hadCode ? '重置' : '生成'}登录码？原登录码和已登录设备的登录状态会失效，发票和历史保留。`;
          if (!confirm(msg)) return;
          if (triggerBtn) triggerBtn.disabled = true;
          try {
            const res = await Api.hubResetMemberCode(user.id);
            if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity) return;
            user.has_login_code = true;
            user.login_code_version = res.user?.login_code_version || user.login_code_version;
            user.local_login_code = res.login_code || '';
            user.local_login_code_status = res.login_code ? 'available' : 'missing_local';
            const rowEl = Array.from(memberListEl?.querySelectorAll?.('[data-user-row]') || container.querySelectorAll?.('[data-user-row]') || [])
              .find((node) => node.dataset.userRow === user.id);
            if (rowEl) {
              rowEl.innerHTML = renderUserRowInnerHtml(user);
              bindUserRowEvents(rowEl, user);
            }
            if (isSelf) {
              await refreshState();
              updateConnectedHeader();
            }
            toast(`已为「${res.user?.name || user.name}」${hadCode ? '重置' : '生成'}个人登录码`, 'ok');
          } catch (e) {
            toast(e.message, 'err');
            if (triggerBtn) triggerBtn.disabled = false;
          }
        };

        const toggleUserDisabledFlow = async (user) => {
          if (!user || user.id === state.user_id) return;
          try {
            await Api.hubUpdateUser(user.id, { disabled: !user.disabled });
            if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity) return;
            toast(user.disabled ? `已启用「${user.name}」` : `已停用「${user.name}」`, 'ok');
            await renderAdminPanel(container);
          } catch (e) {
            toast(e.message, 'err');
          }
        };

        const openUserMoreMenu = (btn, user) => {
          const isSelf = user.id === state.user_id;
          const menu = el('div', 'entry-context-menu');
          const addItem = (label, fn, { danger = false, icon = '', action = '' } = {}) => {
            const ico = icon ? uiIcon(icon, 14) : '';
            const itemBtn = el('button', danger ? 'danger' : '', `${ico}<span>${esc(label)}</span>`);
            if (action) itemBtn.dataset.userAction = action;
            itemBtn.onclick = async () => {
              if (typeof closeEntryMenu === 'function') closeEntryMenu({ restoreFocus: false });
              await fn();
            };
            menu.appendChild(itemBtn);
          };
          addItem('编辑', () => openEditUserDialog(user, async ({ isSelf: selfEdited } = {}) => {
            if (selfEdited) updateConnectedHeader();
            await renderAdminPanel(container);
          }), { icon: 'pencil', action: 'edit' });
          if (!user.disabled) addItem(user.has_login_code ? '重置登录码' : '生成登录码', () => resetMemberCodeFlow(user), {
            icon: 'rotateCcw',
            action: 'reset-code',
          });
          if (!isSelf) {
            addItem(user.disabled ? '启用账号' : '停用账号', () => toggleUserDisabledFlow(user), {
              icon: user.disabled ? 'checkCircle' : 'stop',
              action: 'toggle-disabled',
            });
            const sep = el('div', 'menu-sep');
            sep.setAttribute?.('role', 'separator');
            menu.appendChild(sep);
            addItem('删除账号…', () => openDeleteUserDialog(user, {
              supportsDelete: supportsUserDelete,
              onDone: () => renderAdminPanel(container),
            }), { danger: true, icon: 'trash', action: 'delete' });
          }
          if (typeof showContextMenu === 'function') {
            const rect = btn.getBoundingClientRect?.() || { left: 24, bottom: 24 };
            showContextMenu(menu, rect.left, rect.bottom + 4);
          } else {
            openUserMoreMenu._lastMenu = menu;
            container.__lastUserMenu = menu;
          }
        };

        const bindUserRowEvents = (rowEl, user) => {
          rowEl.querySelectorAll?.('[data-copy-member-code]').forEach((btn) => {
            btn.onclick = () => copySecretText(user.local_login_code, '个人登录码');
          });
          rowEl.querySelectorAll?.('[data-reset-member-code]').forEach((btn) => {
            btn.onclick = () => resetMemberCodeFlow(user, btn);
          });
          rowEl.querySelectorAll?.('[data-user-more]').forEach((btn) => {
            btn.onclick = (ev) => {
              ev?.stopPropagation?.();
              openUserMoreMenu(btn, user);
            };
          });
        };

        const memberListEl = container.querySelector('#hubMemberList');
        const filterCountEl = container.querySelector('#hubMemberFilterCount');
        const renderFilteredUsers = () => {
          if (!memberListEl) return;
          const q = uiPrefs.memberSearch.trim().toLowerCase();
          const roleVal = uiPrefs.memberRole;
          const statusVal = uiPrefs.memberStatus;
          const filtered = users.filter((u) => {
            if (roleVal !== 'all' && u.role !== roleVal) return false;
            if (statusVal === 'active' && u.disabled) return false;
            if (statusVal === 'disabled' && !u.disabled) return false;
            if (q) {
              const hay = `${u.name || ''} ${u.reviewer || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });
          const isFiltered = !!(q || roleVal !== 'all' || statusVal !== 'all');
          if (filterCountEl) {
            filterCountEl.textContent = isFiltered ? `显示 ${filtered.length} / ${users.length} 人` : '';
          }
          if (!filtered.length) {
            memberListEl.innerHTML = `<div class="hub-inline-note">${users.length ? '没有符合条件的成员，可清空筛选条件' : '暂无已加入成员'}</div>`;
            return;
          }
          memberListEl.innerHTML = filtered.map((u) => `<div class="hub-admin-row hub-member-row${u.disabled ? ' is-disabled' : ''}" data-user-row="${esc(u.id)}">${renderUserRowInnerHtml(u)}</div>`).join('');
          const rowNodes = Array.from(memberListEl.querySelectorAll?.('[data-user-row]') || []);
          filtered.forEach((u, idx) => {
            const rowEl = rowNodes[idx];
            if (rowEl) bindUserRowEvents(rowEl, u);
          });
        };

        renderFilteredUsers();
        const searchInput = container.querySelector('#hubMemberSearch');
        const roleFilter = container.querySelector('#hubMemberRoleFilter');
        const statusFilter = container.querySelector('#hubMemberStatusFilter');
        if (searchInput) {
          searchInput.oninput = () => {
            uiPrefs.memberSearch = searchInput.value || '';
            renderFilteredUsers();
          };
        }
        if (roleFilter) {
          roleFilter.onchange = () => {
            uiPrefs.memberRole = roleFilter.value || 'all';
            renderFilteredUsers();
          };
        }
        if (statusFilter) {
          statusFilter.onchange = () => {
            uiPrefs.memberStatus = statusFilter.value || 'all';
            renderFilteredUsers();
          };
        }

        container.querySelector('#hubInitMembers').onclick = () => openMemberSetup(() => renderAdminPanel(container));
        const syncRosterBtn = container.querySelector('#hubSyncRoster');
        if (syncRosterBtn) syncRosterBtn.onclick = () => openRosterSync(() => renderAdminPanel(container));
        container.querySelector('#hubExportMembers').onclick = () => exportMemberAccounts();

        container.querySelectorAll('[data-space-status]').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await Api.hubUpdateSpace(btn.dataset.spaceStatus, { status: btn.dataset.next });
              await renderAdminPanel(container);
            } catch (e) { toast(e.message, 'err'); }
          };
        });
        container.querySelector('#hubAdmCreateInv').onclick = async () => {
          const role = container.querySelector('#hubAdmInvRole').value;
          const maxUses = Number(container.querySelector('#hubAdmInvUses').value || 20);
          const note = container.querySelector('#hubAdmInvNote').value.trim();
          try {
            const res = await Api.hubCreateInvite(role, maxUses, 30, note);
            if (navigator.clipboard?.writeText && res.invite?.code) {
              navigator.clipboard.writeText(res.invite.code).catch(() => {});
            }
            toast(`已生成邀请码 ${res.invite?.code || ''}（已尝试复制到剪贴板）`, 'ok');
            await renderAdminPanel(container);
          } catch (e) { toast(e.message, 'err'); }
        };
        container.querySelectorAll('[data-copy-invite]').forEach((btn) => {
          btn.onclick = () => {
            navigator.clipboard?.writeText(btn.dataset.copyInvite)
              .then(() => toast('已复制邀请码', 'ok'))
              .catch(() => toast(`邀请码：${btn.dataset.copyInvite}`, 'ok'));
          };
        });
        container.querySelectorAll('[data-revoke-invite]').forEach((btn) => {
          btn.onclick = async () => {
            try {
              await Api.hubRevokeInvite(btn.dataset.revokeInvite);
              toast('已撤销邀请码', 'ok');
              await renderAdminPanel(container);
            } catch (e) { toast(e.message, 'err'); }
          };
        });

        if (scrollHost && prevScrollTop > 0) {
          scrollHost.scrollTop = prevScrollTop;
        }
      } catch (e) {
        if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity) return;
        container.innerHTML = `<div class="diagnostic-section is-blocked"><b>加载管理数据失败</b><div>${esc(e.message)}</div></div>`;
      }
    };

    m = modal({
      title: '协同共享区',
      key: 'hub-settings',
      wide: true,
      body,
      footer: [mkBtn('关闭', 'ghost', () => m.close())],
    });
    if (state.connected) {
      await renderConnected();
      if (typeof Api.hubRefreshMe === 'function') {
        const reqEpoch = sessionEpoch;
        const reqIdentity = syncIdentity;
        Api.hubRefreshMe().then(async (res) => {
          const modalOpen = m.mask ? m.mask.isConnected : !m.closed;
          if (reqEpoch !== sessionEpoch || reqIdentity !== syncIdentity || !modalOpen || !state.connected) return;
          const prevRole = state.role, prevName = state.name;
          if (res?.hub) state = { ...state, ...res.hub };
          if (res?.role_changed || res?.name_changed || state.role !== prevRole || state.name !== prevName) {
            applyVisibility();
            renderBatchBar();
            await renderConnected();
          }
        }).catch(() => {});
      }
    }
    else renderDisconnected();
  }

  return {
    isConnected,
    batchInfo,
    canSyncBatch,
    validateBatchDestination,
    batchIndicatorHtml,
    renderBatchBar,
    syncFromBatches,
    openBatchSharing,
    syncBatch,
    stopBatchSync,
    openBatchReport,
    openBatchChanges,
    isAdmin,
    batchReviewAvailable,
    syncBatchReviewVisibility,
    matchesCurrentHub,
    canQuickApprove,
    canQuickReturn,
    canRevertReview,
    refreshState,
    summaryText,
    badgeHtml,
    cardNoteHtml,
    detailBannerHtml,
    detailHeaderAction,
    bindDetailBanner,
    openSettings,
    openMemberSetup,
    openRosterSync,
    openEditUserDialog,
    openDeleteUserDialog,
    openWorkspace,
    openPullPreview,
    entrySharedBatch,
    pushEntryUpdate,
    confirmAndWithdrawBeforeBatchLeave,
    quickApproveEntry,
    quickRevertReview,
    openReturnDialog,
    openReviewDialog,
    openBatchReviewDialog,
    withdrawEntryFlow,
  };
})();
