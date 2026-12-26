// Ledger view: transaction loading/normalisation, list rendering and
// swipe-to-delete. Classic script — see index.html for load order.

// ── LOAD & RENDER ─────────────────────────────────────────────────────────────
function normalizeTx(t) {
  // Tags come pre-resolved from the server (M2M-backed since
  // 0008_transaction_tags) — each name is the canonical row in
  // the tags table, so no client-side casing fix-up is needed.
  return { ...t, amount: Number(t.amount), tags: (t.tags || []).slice() };
}

// Keep a normalized transaction pool's rows for the currently displayed month.
function _txInViewMonth(list) {
  const y = appState.view.year;
  const m = appState.view.month + 1;
  return list.filter((t) => {
    const parts = String(t.date).split('-');
    return Number(parts[0]) === y && Number(parts[1]) === m;
  });
}

// Offline fallback for the month view: the per-month request missed the cache
// (a month never opened online while its own URL was cached), so pull the full
// history — which the SW caches once fetched and which _warmFullHistoryCache
// proactively warms — and filter it client-side. Any month ever synced stays
// browsable offline. Returns [] when even the full history isn't cached yet.
async function _monthFromFullHistory() {
  try {
    const all = await api('GET', '/transactions');
    return _txInViewMonth(all.map(normalizeTx));
  } catch (_) {
    return [];
  }
}

// Fire-and-forget: warm the SW's full-history cache so offline month navigation
// has something to fall back to. Only meaningful online; offline the GET just
// fails and is ignored. Throttled so rapid month stepping doesn't refetch the
// whole history each time.
function _warmFullHistoryCache() {
  const now = Date.now();
  if (now - appState.ledger.fullHistoryWarmedAt < 60000) return;
  appState.ledger.fullHistoryWarmedAt = now;
  try {
    api('GET', '/transactions').catch(() => {
      // Failed (offline): reset so the next online load retries promptly.
      appState.ledger.fullHistoryWarmedAt = 0;
    });
  } catch (_) {
    appState.ledger.fullHistoryWarmedAt = 0;
  }
}

// The visible month's transactions. Boot fetches this alongside its other
// loads and hands the request to loadAndRender as `prefetched` ({ path,
// request }); it is only used while that path is still the visible month.
function _monthTransactionsPath() {
  return `/transactions?year=${appState.view.year}&month=${appState.view.month + 1}`;
}

async function loadAndRender({ prefetched, cached } = {}) {
  const gen = ++appState.ledger.loadGen;
  document.getElementById('monthLabelText').textContent =
    `${appState.calendar.months[appState.view.month]} ${appState.view.year}`;
  const path = _monthTransactionsPath();
  try {
    const raw = await (prefetched && prefetched.path === path
      ? prefetched.request
      : api('GET', path));
    // The month changed (or another load started) while this one waited:
    // its result would show one month's bookings under another's label.
    if (gen !== appState.ledger.loadGen) return;
    appState.ledger.transactions = raw.map(normalizeTx);
    // Warm the full history in the background so other months stay browsable
    // offline (the SW caches whatever URL it fetches). Not from the instant-
    // start pass: the network pass right behind it does that.
    if (!cached) _warmFullHistoryCache();
  } catch (e) {
    // The instant-start pass never goes to the network; the regular pass
    // right behind it handles a miss.
    if (cached) return;
    // Per-month request failed — offline and this month's own URL wasn't
    // cached. Fall back to the cached full history, filtered to this month,
    // so any month we've ever synced still shows instead of blanking out.
    const fallback = await _monthFromFullHistory();
    if (gen !== appState.ledger.loadGen) return;
    appState.ledger.transactions = fallback;
  }
  renderAll();
  if (appState.nav.searchQuery || appState.nav.searchScope) {
    await _loadSearchPool();
    applySearch();
  }
}

// The bookings the search panel filters: the drill-down's own period
// (appState.nav.searchScope, see openDrillDown), else everything. An answer
// that arrives after the user moved on is dropped: it would put a wider list
// behind the next drill-down's label.
async function _loadSearchPool() {
  const scope = appState.nav.searchScope;
  let pool = [];
  try {
    pool = scope?.from
      ? await loadRangeTxs(scope.from, scope.to)
      : (await api('GET', '/transactions')).map(normalizeTx);
  } catch (e) {
    // No connection and nothing cached: an empty list.
  }
  if (appState.nav.searchScope !== scope || !(scope || appState.nav.searchQuery)) return;
  appState.ledger.all = pool;
}

function renderAll() {
  document.getElementById('monthLabelText').textContent =
    `${appState.calendar.months[appState.view.month]} ${appState.view.year}`;
  const out = appState.ledger.transactions
    .filter((t) => t.type === 'out')
    .reduce((a, t) => a + t.amount, 0);
  const inc = appState.ledger.transactions
    .filter((t) => t.type === 'in')
    .reduce((a, t) => a + t.amount, 0);
  // No +/− sign on the summary cards — the label and the
  // positive/negative color already convey direction, and dropping the
  // sign keeps long amounts from overflowing the card's right edge.
  // Matches the report-view summary cards (fmtCurrency for in/out).
  document.getElementById('totalOut').textContent = fmtCurrency(out);
  document.getElementById('totalIn').textContent = fmtCurrency(inc);
  applySearch();
  // Month-scoped views follow the header month switcher (PANELS.monthScoped).
  const cfg = PANELS[appState.nav.activePanel];
  if (cfg && cfg.monthScoped && cfg.render) cfg.render();
}

function applySearch() {
  const q = appState.nav.searchQuery;
  const catFilter = appState.nav.categoryFilterId;
  const tagFilter = appState.nav.tagFilterName;
  if (!q && catFilter == null && tagFilter == null) {
    renderTransactions(appState.ledger.transactions);
    return;
  }
  // The drill-down from the monthly view leaves `appState.ledger.all` unset,
  // so we naturally fall back to the month-scoped `transactions` pool. One
  // with a period of its own (searchScope) has loaded that into `all`.
  const pool = appState.ledger.all ?? appState.ledger.transactions;
  // Filter core lives in utils.js (_filterTransactions, unit-tested); the
  // category-name lookup is passed in so the helper stays app-state-free.
  const filtered = _filterTransactions(
    pool,
    { query: q, categoryFilterId: catFilter, tagFilterName: tagFilter },
    (id) => getCatById(id).name,
    getRuleName,
    _amountMatcher(q, window.I18N ? I18N.decimalSeparator() : ','),
  );
  renderTransactions(filtered, document.getElementById('searchResultsList'));
  _renderSearchHead(filtered);
}

// How many bookings the list below holds, what they add up to, and — after a
// drill-down — which period it covers, with the way out of that limit.
function _renderSearchHead(txs) {
  const drill = !appState.nav.searchQuery;
  const scope = appState.nav.searchScope;
  const scopeEl = document.getElementById('searchScope');
  scopeEl.hidden = !drill;
  scopeEl.textContent = !drill
    ? ''
    : scope
      ? scope.label
      : `${appState.calendar.months[appState.view.month]} ${appState.view.year}`;
  document.getElementById('searchAllBtn').hidden = !drill || (!!scope && !scope.from);
  const totals = _sumByType(txs);
  const parts = [`${txs.length} ${tr(txs.length === 1 ? 'tx.countOne' : 'tx.countOther')}`];
  for (const type of ['out', 'in']) {
    if (totals[type]) parts.push(fmtSignedCurrency(totals[type], type));
  }
  document.getElementById('searchCount').textContent = parts.join(' · ');
}

// The search panel filtered to one category or tag. `scope` is the period the
// numbers on the origin view cover: { label, from, to }; without one it is the
// month being viewed. `exitTo` names the panel the ✕ returns to where that
// needs its chrome back.
async function openDrillDown({ categoryId = null, tagName = null, scope = null, exitTo = null }) {
  appState.nav.categoryFilterId = categoryId;
  appState.nav.tagFilterName = tagName;
  appState.nav.searchQuery = '';
  appState.nav.searchScope = scope;
  appState.reports.searchExitTarget = exitTo;
  document.getElementById('searchInput').value =
    categoryId != null ? getCatById(categoryId).name : tagName;
  appState.ledger.all = null;
  if (scope) await _loadSearchPool();
  await _setSearchPanelActive(true);
}

// Lifts a drill-down's limit to one period: same category or tag, all months.
async function searchAllMonths() {
  appState.nav.searchScope = { label: tr('search.allMonths') };
  await _loadSearchPool();
  applySearch();
}

async function _setSearchPanelActive(active) {
  if (active) {
    document.body.classList.add('searching');
    // The search panel is chrome-less (no PANELS bodyClass). When entered via a
    // report drill-down, a lingering in-report/on-goals/… class would keep
    // .bottom-bar hidden — and with it the search-exit FAB *and* the selection
    // bar. Strip them so the bottom bar shows; clearSearch() restores the origin
    // panel's chrome via showPanel(searchExitTarget).
    for (const cfg of Object.values(PANELS)) {
      if (cfg.bodyClass) document.body.classList.remove(cfg.bodyClass);
    }
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    document.getElementById('panel-search').classList.add('active');
    syncFab();
    // Only load the global pool for text search — category drill-down
    // stays month-scoped via the already-loaded `transactions`.
    if (appState.nav.searchQuery && !appState.ledger.all) await _loadSearchPool();
    applySearch();
  } else {
    appState.ledger.all = null;
    document.body.classList.remove('searching');
    document.getElementById('panel-search').classList.remove('active');
    document.getElementById('panel-' + appState.nav.activePanel).classList.add('active');
    syncFab();
  }
}

async function onSearch(val) {
  // Typing in the search input cancels any active drill-down filter
  // so the panel switches back to plain text-match behaviour — over all
  // bookings, not just the drill-down's period.
  if (appState.nav.categoryFilterId != null || appState.nav.tagFilterName != null) {
    appState.nav.categoryFilterId = null;
    appState.nav.tagFilterName = null;
    appState.nav.searchScope = null;
    appState.ledger.all = null;
  }
  const wasEmpty = !appState.nav.searchQuery;
  appState.nav.searchQuery = val.trim().toLowerCase();
  if (appState.nav.searchQuery && wasEmpty) await _setSearchPanelActive(true);
  else if (!appState.nav.searchQuery && !wasEmpty) _setSearchPanelActive(false);
  else applySearch();
}

function clearSearch() {
  const wasActive =
    !!appState.nav.searchQuery ||
    appState.nav.categoryFilterId != null ||
    appState.nav.tagFilterName != null;
  const exitTo = appState.reports.searchExitTarget;
  appState.reports.searchExitTarget = null;
  _resetSearch();
  if (wasActive) _setSearchPanelActive(false);
  if (exitTo) showPanel(exitTo);
}

// Name of the recurring rule a booking was materialised from, or '' when the
// rule is gone (source_rule_id is SET NULL on delete) or not loaded.
function getRuleName(id) {
  if (id == null) return '';
  return appState.recurring.rules.find((r) => r.id === Number(id))?.name || '';
}

// Title a booking row shows — see _txTitle (utils.js) for the fallback order.
function txTitle(t, cat = getCatById(t.category_id)) {
  return _txTitle(t.desc, getRuleName(t.source_rule_id), cat.name);
}

function getCatById(id) {
  return (
    appState.ledger.categories.find((c) => c.id === Number(id)) || {
      name: tr('categories.fallbackName'),
      icon: 'package',
      color: '#9e9b96',
    }
  );
}

function renderTransactions(txs, el = document.getElementById('transactionList')) {
  // Track what's on screen so "Select all" and the selection re-render after a
  // search/filter change operate on the currently visible rows.
  appState.selection.visibleIds = txs.map((t) => t.id);
  el.classList.toggle('selecting', appState.selection.active);
  if (el.id === 'searchResultsList') {
    document.getElementById('searchSelectBtn').hidden = !txs.length;
  } else {
    syncSelectBtn();
  }
  if (!txs.length) {
    el.innerHTML = appState.nav.searchQuery
      ? `<div class="empty-state"><svg class="icon" aria-hidden="true"><use href="#icon-search"/></svg><p>${tr('tx.emptySearch', { query: _escText(appState.nav.searchQuery) })}<br>${tr('tx.emptySearchHint')}</p></div>`
      : `<div class="empty-state"><svg class="icon" aria-hidden="true"><use href="#icon-inbox-empty"/></svg><p>${tr('tx.emptyMonth')}<br>${tr('tx.emptyMonthHint')}</p></div>`;
    return;
  }
  // Group by date
  const groups = {};
  txs.forEach((t) => {
    (groups[t.date] = groups[t.date] || []).push(t);
  });
  el.innerHTML = Object.entries(groups)
    .map(([date, list]) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const dDay = new Date(date + 'T00:00:00');
      const label =
        dDay.getTime() === today.getTime()
          ? tr('date.today')
          : dDay.getTime() === today.getTime() - 86400000
            ? tr('date.yesterday')
            : fmtDate(date, 'day');
      return (
        `<div class="section-title">${label}</div><div class="list-card">` +
        list
          .map((t) => {
            const cat = getCatById(t.category_id);
            // The chip is a shortcut into its own tag, not decoration: the
            // drill-down it triggers is the same one the tag analysis uses.
            // Pointer activation is routed through the row's gesture handler
            // (see attachSwipeHandlers) because a click listener here would
            // fire *after* the row's pointerup already opened the booking.
            const tagsHtml = (t.tags || [])
              .map(
                (tg) =>
                  `<span class="t-tag" role="button" tabindex="0" data-tag="${_escAttr(tg)}" aria-label="${_escAttr(tr('tx.tagFilterAria', { name: tg }))}">${_escText(tg)}</span>`,
              )
              .join('');
            const title = txTitle(t, cat);
            // Category name as a quiet meta line, unless the title already
            // is the category name (booking without description or rule).
            const meta =
              title !== cat.name ? `<span class="t-meta">${_escText(cat.name)}</span>` : '';
            const signedAmount = fmtSignedCurrency(t.amount, t.type);
            // Badge sits as a sibling of .t-note inside .t-info,
            // not inside .t-note itself — .t-note ellipsizes,
            // which would clip the badge precisely on the rows
            // that need the "from rule" signal most.
            const recurringBadge = t.source_rule_id
              ? `<span class="tx-recurring-badge" role="img" aria-label="${_escAttr(tr('recurring.fromRule'))}" title="${_escAttr(tr('recurring.fromRule'))}"><svg class="ui-icon" aria-hidden="true"><use href="#icon-arrows-clockwise"/></svg></span>`
              : '';
            const chosen = appState.selection.ids.includes(t.id);
            const selCls = chosen ? ' selected' : '';
            // Keyboard handle for the row. In select mode it reports the row's
            // state instead of naming an edit it would not perform — the same
            // split the tap makes.
            const openLabel = appState.selection.active
              ? tr('tx.selectAria', { name: title, amount: signedAmount })
              : tr('tx.editAria', { name: title, amount: signedAmount });
            const pressed = appState.selection.active ? ` aria-pressed="${chosen}"` : '';
            return `<div class="tx-row${selCls}" data-id="${t.id}">
        <button class="tx-action" type="button" aria-label="${_escAttr(tr('tx.deleteAria'))}">${tr('common.delete')}</button>
        <div class="transaction">
          <button class="tx-open" type="button"${pressed} aria-label="${_escAttr(openLabel)}"></button>
          <span class="tx-select-check" aria-hidden="true"><svg class="ui-icon"><use href="#icon-check"/></svg></span>
          <div class="t-icon" style="--cat-color:${cat.color}">${catIconSvg(cat.icon)}</div>
          <div class="t-info">
            <div class="t-note-row">
              <span class="t-note">${_escText(title)}</span>${recurringBadge}
            </div>
            <div class="t-tags">${meta}${tagsHtml}</div>
          </div>
          <div class="t-amount ${t.type}">${signedAmount}</div>
        </div>
      </div>`;
          })
          .join('') +
        '</div>'
      );
    })
    .join('');
  attachSwipeHandlers(el);
  // The pointer never reaches .tx-open (pointer-events: none), so this only
  // ever fires from the keyboard — no risk of doubling up with the row's own
  // gesture handler. It mirrors what a tap does, select mode included.
  el.querySelectorAll('.tx-open').forEach((btn) => {
    const id = Number(btn.closest('.tx-row').dataset.id);
    btn.addEventListener('click', () => {
      if (appState.selection.active) toggleSelect(id);
      else editTransaction(id);
    });
  });
  // Keyboard half of the tag chip. The pointer half lives in the row's
  // gesture handler; only Enter/Space needs its own listener, and it must
  // not be a click listener (see the chip markup above).
  el.querySelectorAll('.t-tag').forEach((chip) => {
    chip.addEventListener('keydown', (e) =>
      handleRowActivate(e, () => showTransactionsForTag(chip.dataset.tag)),
    );
  });
}

function renderCategoryView() {
  const el = document.getElementById('categoryViewList');
  if (!el) return;

  if (!appState.ledger.categories.length) {
    el.innerHTML = `<div class="empty-state"><svg class="icon" aria-hidden="true"><use href="#icon-inbox-empty"/></svg><p>${tr('categories.emptyView')}<br>${tr('categories.emptyViewHint')}</p></div>`;
    return;
  }

  // Net amount per category from current month's transactions
  const totals = {};
  appState.ledger.transactions.forEach((t) => {
    const key = t.category_id ?? 0;
    if (!totals[key]) totals[key] = 0;
    totals[key] += t.type === 'out' ? -t.amount : t.amount;
  });

  // All categories, sorted alphabetically — zero if no transactions this month
  const rows = appState.ledger.categories
    .map((cat) => ({
      id: cat.id,
      name: cat.name,
      icon: cat.icon,
      color: cat.color,
      net: totals[cat.id] ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, _locale(), { sensitivity: 'base' }));

  const rowsHtml = rows
    .map(
      (r) => `
    <div class="cat-view-row" role="button" tabindex="0"
      aria-label="${_escAttr(tr('categories.addTxAria', { name: r.name }))}"
      data-action="openModalForCategory" data-args="[${r.id}]">
      <span class="cat-view-icon" style="--cat-color:${r.color}">${catIconSvg(r.icon)}</span>
      <span class="cat-view-name">${_escText(r.name)}</span>
      <span class="cat-view-amount ${r.net > 0 ? 'positive' : r.net < 0 ? 'negative' : ''}">${fmtSignedCurrency(r.net, _netDirection(r.net))}</span>
      <button
        type="button"
        class="cat-view-list"
        aria-label="${_escAttr(tr('categories.viewTxAria', { name: r.name }))}"
        data-action="showTransactionsForCategory" data-args="[${r.id}]" data-stop
      ><svg class="ui-icon" aria-hidden="true"><use href="#icon-receipt"/></svg></button>
    </div>
  `,
    )
    .join('');
  el.innerHTML = `<div class="list-card">${rowsHtml}</div>`;
}

function openModalForCategory(catId) {
  openModal(null);
  // This row was tapped *because* of its category, so it comes chosen.
  resetCatChooser('transaction', catId);
  remeasureCatChooser('transaction');
  // The preset is part of the opening state, not a user edit: re-take the
  // baseline so an untouched form closes without "Discard?".
  guardBookingForm();
}

// Reuses the search-results panel as the host UI, but the actual filter is
// exact-by-id / exact-by-name (see applySearch), so a tag named like a note
// never pulls in substring matches.
function showTransactionsForCategory(catId) {
  return openDrillDown({ categoryId: catId });
}

function showTransactionsForTag(name) {
  return openDrillDown({ tagName: name });
}

// ── SWIPE-TO-DELETE ───────────────────────────────────────────────────────────
// Must match the CSS token --swipe-action-w. The CSS owns the visible
// delete-button width; this constant clamps the drag to the same value
// so the rest position when the user releases matches their finger.
const SWIPE_ACTION_WIDTH = 92;
const SWIPE_OPEN_THRESHOLD = 40; // pixels beyond which the action snaps open
const TAP_TOLERANCE = 6; // pixel slop below which a pointer-down counts as a tap
const LONG_PRESS_MS = 500; // hold duration that enters multi-select mode

function closeAllSwipes(except) {
  document.querySelectorAll('.tx-row.swiped').forEach((r) => {
    if (r !== except) r.classList.remove('swiped');
  });
}

function attachSwipeHandlers(container) {
  container.querySelectorAll('.tx-row').forEach((row) => {
    const inner = row.querySelector('.transaction');
    const action = row.querySelector('.tx-action');
    let startX = 0,
      startY = 0,
      dx = 0,
      dragging = false,
      committedAxis = null, // 'x' once we've decided the gesture is a swipe
      openOnStart = false,
      moved = false, // moved past the tap slop (any axis) — used in select mode
      startTarget = null, // what the finger went down on — routes a tap on a tag
      longPressTimer = null, // pending "enter multi-select" timer
      longPressFired = false; // the timer already toggled this row's selection

    const cancelLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    inner.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      dx = 0;
      dragging = true;
      moved = false;
      startTarget = e.target;
      committedAxis = null;
      longPressFired = false;
      openOnStart = row.classList.contains('swiped');
      row.classList.add('dragging');
      try {
        inner.setPointerCapture(e.pointerId);
      } catch (_) {}
      // A long press on a normal (not-yet-swiped) row starts multi-select.
      // Already in select mode? Then a press is just a tap-to-toggle, no timer.
      if (!appState.selection.active && !openOnStart) {
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          longPressFired = true;
          if (navigator.vibrate) {
            try {
              navigator.vibrate(15);
            } catch (_) {}
          }
          enterSelectionMode();
          toggleSelect(Number(row.dataset.id));
        }, LONG_PRESS_MS);
      }
    });

    inner.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rawDx = e.clientX - startX;
      const rawDy = e.clientY - startY;
      if (Math.abs(rawDx) >= 8 || Math.abs(rawDy) >= 8) {
        moved = true;
        cancelLongPress(); // any real movement aborts the long-press
      }
      // In select mode the row never swipes; movement only decides tap-vs-not.
      if (appState.selection.active) return;
      // Discriminate axis only once the finger has moved past a small
      // slop, so a vertical scroll never briefly shifts the card and
      // reveals the red delete action behind it. Once committed to a
      // direction, stay there for the rest of the gesture.
      if (committedAxis == null) {
        const ax = Math.abs(rawDx);
        const ay = Math.abs(rawDy);
        if (ax < 8 && ay < 8) return; // still in slop
        if (ay >= ax) {
          // Vertical intent — release the gesture and let the page scroll.
          endDrag(true);
          return;
        }
        committedAxis = 'x';
      }
      let delta = rawDx;
      if (openOnStart) delta -= SWIPE_ACTION_WIDTH;
      dx = Math.min(0, Math.max(-SWIPE_ACTION_WIDTH, delta));
      inner.style.transform = `translateX(${dx}px)`;
    });

    function endDrag(cancelled) {
      if (!dragging) return;
      dragging = false;
      cancelLongPress();
      row.classList.remove('dragging');
      inner.style.transform = '';

      // The long-press handler already entered select mode and toggled
      // this row — don't let the trailing pointerup toggle it back.
      if (longPressFired) return;

      if (cancelled) {
        // Cancelled by the browser (e.g. vertical scroll): leave the state alone
        return;
      }

      // Multi-select mode: a clean tap toggles the row, nothing swipes.
      if (appState.selection.active) {
        if (!moved) toggleSelect(Number(row.dataset.id));
        return;
      }

      const movedFar = dx < -SWIPE_OPEN_THRESHOLD;
      if (movedFar) {
        closeAllSwipes(row);
        row.classList.add('swiped');
      } else if (Math.abs(dx) < TAP_TOLERANCE) {
        // Tap
        if (openOnStart) {
          row.classList.remove('swiped');
        } else {
          closeAllSwipes();
          // A tag chip is the one sub-target inside the row that means
          // something on its own — a tap there filters by that tag instead
          // of opening the booking. Everything else stays "tap = edit".
          const chip = startTarget && startTarget.closest('.t-tag');
          if (chip) showTransactionsForTag(chip.dataset.tag);
          else editTransaction(Number(row.dataset.id));
        }
      } else {
        row.classList.remove('swiped');
      }
    }

    inner.addEventListener('pointerup', () => endDrag(false));
    inner.addEventListener('pointercancel', () => endDrag(true));

    const deleteRow = async () => {
      const id = Number(row.dataset.id);
      if (!(await confirmDeleteTx(id))) {
        row.classList.remove('swiped');
        return;
      }
      try {
        await api('DELETE', `/transactions/${id}`);
        await loadAndRender();
      } catch (err) {
        if (await _enqueueOfflineDelete(id, err)) {
          row.classList.remove('swiped');
          // Remove optimistically, the SW handles the sync
          appState.ledger.transactions = appState.ledger.transactions.filter((t) => t.id !== id);
          renderAll();
          updateSyncBadge();
          return;
        }
        toastWriteError(err, 'tx.deleteFailed');
        row.classList.remove('swiped');
      }
    };

    action.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteRow();
    });
  });
}

// A tap outside an open row closes it again.
// Single global listener (not re-registered per render).
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!e.target.closest('.tx-row')) closeAllSwipes();
  },
  { capture: true },
);

// ── MULTI-SELECT / BULK EDIT ──────────────────────────────────────────────────
// Long-press a ledger row (attachSwipeHandlers) or use the "Select" button above
// the list to enter select mode, then tap to mark more. The selection bar (index.html) drives the four bulk actions,
// each funnelling through bulkApply() → POST /api/transactions/bulk.

// The "Select" button beside the view title belongs to the ledger alone.
function syncSelectBtn() {
  document.getElementById('selectBtn').hidden =
    appState.nav.activePanel !== 'transactions' || !appState.ledger.transactions.length;
}

function enterSelectionMode() {
  if (appState.selection.active) return;
  appState.selection.active = true;
  appState.selection.ids = [];
  document.body.classList.add('selecting');
  closeAllSwipes();
  applySearch(); // re-render the active list with the select affordance
  updateSelectionBar();
}

function exitSelectionMode() {
  if (!appState.selection.active) return;
  appState.selection.active = false;
  appState.selection.ids = [];
  document.body.classList.remove('selecting');
  applySearch();
  updateSelectionBar();
}

function toggleSelect(id) {
  id = Number(id);
  const i = appState.selection.ids.indexOf(id);
  if (i >= 0) appState.selection.ids.splice(i, 1);
  else appState.selection.ids.push(id);
  // Targeted DOM update keeps tapping snappy — no full list re-render per tap.
  const sel = appState.selection.ids.includes(id);
  document.querySelectorAll(`.tx-row[data-id="${id}"]`).forEach((row) => {
    row.classList.toggle('selected', sel);
    // The keyboard handle carries the state a screen reader hears; the
    // targeted update has to keep it in step with the class.
    row.querySelector('.tx-open')?.setAttribute('aria-pressed', String(sel));
  });
  updateSelectionBar();
}

function toggleSelectAll() {
  const vis = appState.selection.visibleIds;
  const allSelected = vis.length > 0 && vis.every((id) => appState.selection.ids.includes(id));
  appState.selection.ids = allSelected ? [] : [...vis];
  applySearch();
  updateSelectionBar();
}

function updateSelectionBar() {
  const n = appState.selection.ids.length;
  const countEl = document.getElementById('selectionCount');
  if (countEl) countEl.textContent = tr('selection.count', { n });
  const vis = appState.selection.visibleIds;
  const allSelected = vis.length > 0 && vis.every((id) => appState.selection.ids.includes(id));
  const allBtn = document.getElementById('selectionAllBtn');
  if (allBtn)
    allBtn.textContent = allSelected ? tr('selection.deselectAll') : tr('selection.selectAll');
  // Actions need at least one marked row.
  document
    .querySelectorAll('.selection-bar [data-bulk-action]')
    .forEach((b) => (b.disabled = n === 0));
}

// Mutate the in-memory pools to mirror a bulk op locally — used only on the
// offline path, so the list reflects the queued change before the SW replays it.
function _applyBulkLocally(body) {
  const idset = new Set(body.ids);
  const apply = (pool) => {
    if (!pool) return pool;
    if (body.action === 'delete') return pool.filter((t) => !idset.has(t.id));
    pool.forEach((t) => {
      if (!idset.has(t.id)) return;
      if (body.action === 'set_category') {
        t.category_id = body.category_id;
      } else if (body.action === 'add_tags') {
        const lower = new Set((t.tags || []).map((x) => x.toLowerCase()));
        body.tags.forEach((tag) => {
          if (!lower.has(tag.toLowerCase())) {
            t.tags.push(tag);
            lower.add(tag.toLowerCase());
          }
        });
      } else if (body.action === 'remove_tags') {
        const rm = new Set(body.tags.map((x) => x.toLowerCase()));
        t.tags = (t.tags || []).filter((x) => !rm.has(x.toLowerCase()));
      }
    });
    return pool;
  };
  appState.ledger.transactions = apply(appState.ledger.transactions);
  if (appState.ledger.all) appState.ledger.all = apply(appState.ledger.all);
}

async function bulkApply(op) {
  const ids = appState.selection.ids.slice();
  if (!ids.length) return;
  const body = { ...op, ids };
  try {
    const res = await api('POST', '/transactions/bulk', body);
    const n = res && typeof res.updated === 'number' ? res.updated : ids.length;
    exitSelectionMode();
    const tasks = [loadAndRender()];
    if (op.action === 'add_tags' || op.action === 'remove_tags') tasks.push(loadTags());
    await Promise.all(tasks);
    toast(tr(`selection.applied.${op.action}${n === 1 ? 'One' : ''}`, { n }));
  } catch (e) {
    if (_isOfflineWriteError(e) && window.PocketLogOutbox) {
      await window.PocketLogOutbox.enqueue({
        method: 'POST',
        path: '/transactions/bulk',
        body,
      });
      _applyBulkLocally(body);
      exitSelectionMode();
      renderAll();
      updateSyncBadge();
      toast(tr('selection.queuedOffline'));
      return;
    }
    toastWriteError(e, 'selection.failed');
  }
}

async function bulkDelete() {
  const n = appState.selection.ids.length;
  if (!n) return;
  const ok = await confirmAction({
    title: tr(n === 1 ? 'selection.deleteConfirmOne' : 'selection.deleteConfirm', { n }),
    confirmLabel: tr('common.delete'),
    destructive: true,
  });
  if (!ok) return;
  bulkApply({ action: 'delete' });
}

function openBulkCategory() {
  if (!appState.selection.ids.length) return;
  rememberModalFocus('bulkCat');
  resetCatChooser('bulk', null);
  clearFieldErrors('bulkCatOverlay');
  document.getElementById('bulkCatOverlay').classList.add('open');
  // After .open: the row can only be measured once it is on screen.
  remeasureCatChooser('bulk');
  document.body.style.overflow = 'hidden';
  trapFocusIn(document.querySelector('#bulkCatOverlay .modal'), 'bulkCat');
}

function closeBulkCategory() {
  document.getElementById('bulkCatOverlay').classList.remove('open');
  document.body.style.overflow = '';
  releaseFocusTrap('bulkCat');
  restoreModalFocus('bulkCat');
}

function commitBulkCategory() {
  const catId = catChooserValue('bulk');
  if (showFieldErrors('bulkCatOverlay', [!catId && ['bulkCatSearch', tr('tx.errCategory')]])) {
    return;
  }
  closeBulkCategory();
  bulkApply({ action: 'set_category', category_id: catId });
}

function openBulkAddTags() {
  if (!appState.selection.ids.length) return;
  openTagPickerFor('bulkAdd');
}

function openBulkRemoveTags() {
  if (!appState.selection.ids.length) return;
  // The remove picker offers only the tags actually present on the marked
  // rows (the union), so there's never a no-op chip to pick.
  const idset = new Set(appState.selection.ids);
  const pool = appState.ledger.all || appState.ledger.transactions;
  const seen = new Map();
  pool.forEach((t) => {
    if (!idset.has(t.id)) return;
    (t.tags || []).forEach((tg) => {
      const k = tg.toLowerCase();
      if (!seen.has(k)) seen.set(k, tg);
    });
  });
  const union = [...seen.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
  if (!union.length) {
    toast(tr('selection.noTagsToRemove'));
    return;
  }
  appState.tagPicker.bulkRemovePool = union;
  openTagPickerFor('bulkRemove');
}
