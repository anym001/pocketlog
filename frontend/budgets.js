// Budgets: per-category spending caps (consumption derived in the frontend,
// never affects ledger totals). Classic script — see index.html for load order.

// ── BUDGETS (per-category spending caps) ──────────────────────────────────────
// A budget is a derived view: consumption is the sum of the linked
// category's `out` transactions within the active calendar period — the
// API stores no aggregate. Name/icon/color are inherited from the category
// (1:1). Budget list + edit-modal draft live in appState.budgets (state.js).

async function loadBudgets({ cached } = {}) {
  // Instant start: the last synced copy, or nothing (state stays as it is).
  if (cached) {
    const list = await cachedApi('/budgets');
    if (Array.isArray(list)) appState.budgets.list = list;
    return;
  }
  try {
    appState.budgets.list = await api('GET', '/budgets');
  } catch (e) {
    appState.budgets.list = [];
  }
}

// _budgetPeriod() / _budgetUsage() live in reportsData.js (loaded earlier).

// Human label for the active period, e.g. "Juni 2026" / "Q2 2026" / "2026".
function _budgetPeriodLabel(frequency, year, month) {
  if (frequency === 'yearly') return String(year);
  if (frequency === 'quarterly') return `Q${Math.floor(month / 3) + 1} ${year}`;
  const names = appState.calendar.months;
  const name = names && names[month] ? names[month] : String(month + 1);
  return `${name} ${year}`;
}

// From here on a running budget reads as "nearly used up".
const BUDGET_NEAR_PCT = 80;

async function renderBudgetsView() {
  const el = document.getElementById('budgetsViewList');
  if (!el) return;
  if (!appState.budgets.list.length) {
    el.innerHTML = `<div class="empty-state"><svg class="cat-glyph goals-empty-glyph" aria-hidden="true"><use href="#cat-wallet"/></svg><p>${tr('budget.emptyView')}<br>${tr('budget.emptyViewHint')}</p></div>`;
    return;
  }
  // Each budget's period is anchored to the currently-viewed month so the
  // view stays in sync with the ledger's month navigation. Fetch the widest
  // span needed (yearly budgets span the whole year) once, then slice per
  // budget via _budgetUsage's date filter.
  const { year, month } = appState.view;
  const yearStart = _iso(year, 0, 1);
  const yearEnd = _iso(year, 11, 31);
  let pool = [];
  try {
    pool = await loadRangeTxs(yearStart, yearEnd);
  } catch (e) {
    pool = [];
  }
  // The month moved on while this year loaded (fast ←/→): the newer render
  // draws the cards; this one would show the old periods under the new month.
  if (appState.view.year !== year || appState.view.month !== month) return;
  const cats = appState.ledger.categories;
  const today = _todayIso();
  const cards = appState.budgets.list.map((b) => {
    const cat = cats.find((c) => c.id === b.category_id) || {
      name: '',
      icon: 'wallet',
      color: '#9e9b96',
    };
    const period = _budgetPeriod(b.frequency, year, month);
    const u = _budgetUsage(b, pool, period.from, period.to);
    // A warning is for a budget that can still be kept: not for past periods.
    const near = !u.over && u.rawPct >= BUDGET_NEAR_PCT && period.to >= today;
    return { b, cat, u, near, rank: u.over ? 0 : near ? 1 : 2 };
  });
  // What needs attention comes first, the fullest on top; the rest by name.
  cards.sort(
    (x, y) =>
      x.rank - y.rank ||
      (x.rank < 2 ? y.u.rawPct - x.u.rawPct : 0) ||
      x.cat.name.localeCompare(y.cat.name, _locale(), { sensitivity: 'base' }),
  );
  el.innerHTML = cards
    .map(({ b, cat, u, near }) => {
      const pctLabel = Math.round(u.rawPct) + '%';
      const stateClass = u.over ? ' over' : near ? ' near' : '';
      const primary = _escText(
        tr('budget.spentOf', {
          spent: fmtCurrency(u.spentCents / 100),
          limit: fmtCurrency(u.limitCents / 100),
        }),
      );
      const sub = _escText(
        tr(u.over ? 'budget.overBy' : near ? 'budget.remainingNear' : 'budget.remaining', {
          amount: fmtCurrency(Math.abs(u.remainingCents) / 100),
        }),
      );
      const periodLabel = _escText(_budgetPeriodLabel(b.frequency, year, month));
      return `<div class="goal-card budget-card${stateClass}" role="button" tabindex="0"
              aria-label="${_escAttr(tr('budget.editAria', { name: cat.name }))}"
              data-action="openBudgetModal" data-args="[${b.id}]">
              <div class="goal-card-head">
                <span class="goal-card-icon" style="--cat-color:${cat.color}">${catIconSvg(cat.icon)}</span>
                <span class="budget-card-title">
                  <span class="goal-card-name">${_escText(cat.name)}</span>
                  <span class="budget-card-period">${periodLabel}</span>
                </span>
                <button
                  type="button"
                  class="cat-view-list"
                  aria-label="${_escAttr(tr('categories.viewTxAria', { name: cat.name }))}"
                  data-action="showTransactionsForBudget" data-args="[${b.id}]" data-stop
                ><svg class="ui-icon" aria-hidden="true"><use href="#icon-receipt"/></svg></button>
              </div>
              <div class="goal-progress-track"><div class="goal-progress-fill" style="width:${u.pct}%"></div></div>
              <div class="goal-card-meta">
                <span class="goal-card-primary">${primary}</span>
                <span class="goal-card-sub">${sub} · ${_escText(pctLabel)}</span>
              </div>
            </div>`;
    })
    .join('');
}

// The bookings behind a budget's bar: its category over its current period.
async function showTransactionsForBudget(id) {
  const b = appState.budgets.list.find((x) => x.id === id);
  if (!b) return;
  const { year, month } = appState.view;
  await openDrillDown({
    categoryId: b.category_id,
    scope: {
      ..._budgetPeriod(b.frequency, year, month),
      label: _budgetPeriodLabel(b.frequency, year, month),
    },
    exitTo: 'budgets',
  });
}

function _budgetAmountValue(id) {
  return parseAmount(document.getElementById(id).value);
}

// Categories that already carry a budget. `exceptId` keeps the budget being
// edited out of its own way, so its category stays selectable.
function _budgetTakenCategoryIds(exceptId) {
  return new Set(appState.budgets.list.filter((b) => b.id !== exceptId).map((b) => b.category_id));
}

// The chooser filters the taken categories itself (CAT_CHOOSERS.budget.taken),
// so this only seeds the selection.
function populateBudgetCategorySelect(selectedId) {
  resetCatChooser('budget', selectedId);
  remeasureCatChooser('budget');
}

function openBudgetModal(id) {
  if (!appState.ledger.categories.length) {
    toast(tr('budget.needCategory'), 'error');
    return;
  }
  // Every category already has a budget — the modal would open on an empty
  // picker and could only ever fail. Say so instead.
  if (!id && _budgetTakenCategoryIds(null).size >= appState.ledger.categories.length) {
    toast(tr('budget.allCategoriesTaken'), 'error');
    return;
  }
  const deleteBtn = document.getElementById('budgetDeleteBtn');
  const title = document.getElementById('budgetModalTitle');
  if (id) {
    const b = appState.budgets.list.find((x) => x.id === id);
    if (!b) return;
    appState.budgets.editingId = b.id;
    populateBudgetCategorySelect(b.category_id);
    document.getElementById('budgetEditAmount').value = _formatAmountInput(Number(b.amount));
    document.getElementById('budgetEditFrequency').value = b.frequency;
    title.textContent = tr('budget.editTitle');
    deleteBtn.style.display = '';
  } else {
    appState.budgets.editingId = null;
    populateBudgetCategorySelect(null); // defaults to the first sorted option
    document.getElementById('budgetEditAmount').value = '';
    document.getElementById('budgetEditFrequency').value = 'monthly';
    title.textContent = tr('budget.newTitle');
    deleteBtn.style.display = 'none';
  }
  openModalShell('budget', 'budgetModalOverlay', 'budgetEditAmount', () =>
    catChooserValue('budget'),
  );
}

async function closeBudgetModal({ force = false } = {}) {
  if (!force && formIsDirty('budget') && !(await confirmDiscard())) return;
  appState.budgets.editingId = null;
  closeModalShell('budget', 'budgetModalOverlay');
}

async function saveBudgetEdit() {
  const categoryId = catChooserValue('budget');
  const amount = _budgetAmountValue('budgetEditAmount');
  const frequency = document.getElementById('budgetEditFrequency').value;
  const invalid = showFieldErrors('budgetModalOverlay', [
    !Number.isInteger(categoryId) && ['budgetCatSearch', tr('tx.errCategory')],
    !(amount > 0) && ['budgetEditAmount', tr('budget.invalidAmount')],
  ]);
  if (invalid) return;
  const payload = {
    category_id: categoryId,
    amount: amount.toFixed(2),
    frequency,
  };
  const editId = appState.budgets.editingId;
  try {
    const result = editId
      ? await api('PUT', `/budgets/${editId}`, payload)
      : await api('POST', '/budgets', payload);
    await closeBudgetModal({ force: true });
    if (
      _handleQueuedWrite(result, () =>
        _applyBudgetLocally(editId ? 'PUT' : 'POST', editId, payload),
      )
    )
      return;
    await loadBudgets();
    if (appState.nav.activePanel === 'budgets') await renderBudgetsView();
  } catch (e) {
    if (e.message && e.message.includes('409')) {
      showFieldErrors('budgetModalOverlay', [['budgetCatSearch', tr('budget.categoryTaken')]]);
    } else if (e.message && e.message.includes('422')) {
      showFieldErrors('budgetModalOverlay', [['budgetEditAmount', tr('budget.invalidAmount')]]);
    } else {
      toastWriteError(e, 'budget.saveFailed');
    }
  }
}

// Mirror a budget create/edit/delete into the in-memory list for the offline
// queued path; the next sync reload reconciles it. Name/icon/color are derived
// from the linked category, so the budget only needs id/category_id/amount/
// frequency to render.
function _applyBudgetLocally(method, id, budget) {
  const list = appState.budgets.list;
  if (method === 'DELETE') {
    const i = list.findIndex((b) => b.id === Number(id));
    if (i >= 0) list.splice(i, 1);
  } else if (method === 'PUT') {
    const b = list.find((x) => x.id === Number(id));
    if (b) Object.assign(b, budget);
  } else {
    list.push({ id: -Date.now(), ...budget }); // provisional id until sync
  }
  if (appState.nav.activePanel === 'budgets') renderBudgetsView();
}

async function deleteBudgetEdit() {
  if (!appState.budgets.editingId) return;
  const ok = await confirmAction({
    title: tr('budget.deleteConfirm'),
    confirmLabel: tr('common.delete'),
  });
  if (!ok) return;
  const editId = appState.budgets.editingId;
  try {
    const result = await api('DELETE', `/budgets/${editId}`);
    await closeBudgetModal({ force: true });
    if (_handleQueuedWrite(result, () => _applyBudgetLocally('DELETE', editId))) return;
    await loadBudgets();
    if (appState.nav.activePanel === 'budgets') await renderBudgetsView();
  } catch (e) {
    toastWriteError(e, 'budget.deleteFailed');
  }
}
