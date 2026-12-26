// Recurring rules editor incl. the live next-booking preview (mirrors
// backend recurring date math). Classic script — see index.html for load order.

// ── RECURRING (recurring bookings) ────────────────────────────────────────────
// Rules are templates; the backend auto-materializes due
// occurrences into the transactions table on every /auth/me
// and /transactions read. The view here only manages the
// template + skip list. New rows pop into the regular
// transactions list with a small clockwise badge.

// Recurring rules list + edit-modal draft live in appState.recurring (state.js).

async function loadRecurringRules({ cached } = {}) {
  // Instant start: the last synced copy, or nothing (state stays as it is).
  if (cached) {
    const list = await cachedApi('/recurring');
    if (Array.isArray(list)) appState.recurring.rules = list;
    return;
  }
  try {
    appState.recurring.rules = await api('GET', '/recurring');
  } catch (e) {
    appState.recurring.rules = [];
  }
}

const _RECURRING_WEEKDAY_KEYS = [
  'recurring.weekdays.mon',
  'recurring.weekdays.tue',
  'recurring.weekdays.wed',
  'recurring.weekdays.thu',
  'recurring.weekdays.fri',
  'recurring.weekdays.sat',
  'recurring.weekdays.sun',
];

function _recurringSummary(rule) {
  // For interval=1 use a separate key per frequency
  // (recurring.summary.monthlyOne = "Monatlich am 15.") so
  // the German rendering doesn't say „Alle 1 Monate" and the
  // English doesn't say "Every 1 month(s)".
  const n = rule.interval || 1;
  const suffix = n === 1 ? 'One' : '';
  const key = 'recurring.summary.' + rule.frequency + suffix;
  const params = { n };
  if (rule.frequency === 'weekly') {
    const wd = rule.weekday == null ? 0 : Number(rule.weekday);
    params.weekday = tr(_RECURRING_WEEKDAY_KEYS[wd] || _RECURRING_WEEKDAY_KEYS[0]);
  } else if (rule.frequency !== 'daily') {
    params.day = rule.day_of_month || 1;
    // The booking month follows from the start date, like the day does.
    if (rule.frequency === 'yearly') {
      params.month = appState.calendar.months[Number(rule.start_date.slice(5, 7)) - 1];
    }
  }
  return tr(key, params);
}

function _recurringFormatDate(iso) {
  if (!iso) return '';
  try {
    return fmtDate(iso);
  } catch (e) {
    return iso;
  }
}

// ---- Live "next booking" preview (mirrors backend recurring.py) ----
// The walk itself is pure (_recurringPreview in utils.js); these wrappers
// supply today's date and what the edited rule has already booked.
function _todayIso() {
  const now = new Date();
  return _iso(now.getFullYear(), now.getMonth(), now.getDate());
}

function _recurringSchedule(rule) {
  return {
    frequency: rule.frequency,
    interval: rule.interval,
    weekday: rule.weekday,
    dayOfMonth: rule.day_of_month,
    startDate: rule.start_date,
    endDate: rule.end_date,
    maxOccurrences: rule.max_occurrences,
  };
}

// Schedule `f` as a new rule (no `rule`) or as an edit of the saved `rule`.
function _recurringPreviewFor(f, rule) {
  const today = _todayIso();
  if (!rule) return _recurringPreview(f, today);
  const skips = rule.skips || [];
  // Today counts as handled when the saved schedule hits it but the server's
  // cursor has already moved on.
  const saved = { ..._recurringSchedule(rule), maxOccurrences: null };
  const cursor = rule.next_occurrence_date;
  const todayHandled =
    (!cursor || cursor > today) &&
    _recurringPreview(saved, today, { editing: true, skips }).dueNow > 0;
  return _recurringPreview(f, today, {
    editing: true,
    todayHandled,
    booked: rule.occurrences_count || 0,
    skips,
  });
}

function _setRecurringHint(text) {
  const line = document.getElementById('recEditStatusHint');
  line.textContent = text;
  line.hidden = !text;
}

function _editedRecurringRule() {
  return appState.recurring.rules.find((x) => x.id === appState.recurring.editingId);
}

// Recompute the status hint live from the current form inputs: what Save books
// right away, then the next date. Paused takes precedence, unless the schedule
// has nothing left anyway.
function _refreshRecurringPreview() {
  const f = _recurringPayloadFromForm();
  const rule = _editedRecurringRule();
  // Only usable while there is a live next occurrence on the server.
  document.getElementById('recSkipNextBtn').disabled = !f.active || !rule?.next_occurrence_date;
  if (!f.startDate) return _setRecurringHint('');
  const { dueNow, next } = _recurringPreviewFor(f, rule);
  if (!dueNow && !next) return _setRecurringHint(tr('recurring.nextRunNone'));
  if (!f.active) return _setRecurringHint(tr('recurring.pausedHint'));
  const parts = [];
  if (dueNow === 1) parts.push(tr('recurring.booksNowOne'));
  if (dueNow > 1) parts.push(tr('recurring.booksNow', { count: dueNow }));
  parts.push(
    next
      ? tr('recurring.nextRun', { date: _recurringFormatDate(next) })
      : tr('recurring.nextRunNone'),
  );
  _setRecurringHint(parts.join(' '));
}

async function renderRecurringView() {
  const el = document.getElementById('recurringViewList');
  if (!el) return;
  if (!appState.recurring.rules.length) {
    el.innerHTML = `<div class="empty-state"><svg class="cat-glyph goals-empty-glyph" aria-hidden="true"><use href="#icon-arrows-clockwise"/></svg><p>${tr('recurring.emptyView')}<br>${tr('recurring.emptyViewHint')}</p></div>`;
    return;
  }
  const sorted = [...appState.recurring.rules].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, _locale(), { sensitivity: 'base' });
  });
  el.innerHTML = sorted
    .map((r) => {
      const summary = _recurringSummary(r);
      const state = _recurringState(r);
      const statusLine =
        state === 'active'
          ? tr('recurring.nextRunCard', { date: _recurringFormatDate(r.next_occurrence_date) })
          : tr(state === 'ended' ? 'recurring.ended' : 'recurring.inactive');
      // Signed like every list row — colour alone must not carry the
      // direction (DESIGN_CONVENTIONS.md → Colour & Theming).
      const amount = fmtSignedCurrency(r.amount, r.type);
      const inactiveCls = state === 'active' ? '' : ' is-inactive';
      const cat = appState.ledger.categories.find((c) => c.id === r.category_id);
      const catColor = cat?.color || 'var(--accent)';
      return `<div class="recurring-card${inactiveCls}">
              <button type="button" class="recurring-card-main"
                aria-label="${_escAttr(r.name)}"
                data-action="openRecurringModal" data-args="[${r.id}]">
                <span class="recurring-card-icon" style="--cat-color:${_escAttr(catColor)}" aria-hidden="true">
                  ${catIconSvg(cat?.icon)}
                </span>
                <span class="recurring-card-body">
                  <span class="recurring-card-name">${_escText(r.name)}</span>
                  <span class="recurring-card-sub">${_escText(summary)}</span>
                  <span class="recurring-card-sub">${_escText(statusLine)}</span>
                </span>
                <span class="recurring-card-amount ${r.type}">${amount}</span>
              </button>
            </div>`;
    })
    .join('');
}

function populateRecurringCategorySelect(selectedId) {
  resetCatChooser('recurring', selectedId);
  remeasureCatChooser('recurring');
  remeasureTagChooser('recurring');
}

// Validity is a single choice (unlimited / date / count). Toggling
// it shows exactly one of the end-date / max-occurrences fields and
// keeps the .segmented tabs in sync. The save path maps the active
// kind to a payload where end_date and max_occurrences are mutually
// exclusive.
function setRecurringValidity(kind) {
  appState.recurring.validity = kind;
  document.querySelectorAll('#recValidityTabs button').forEach((b) => {
    const active = b.dataset.kind === kind;
    b.setAttribute('aria-selected', String(active));
    b.classList.toggle('is-active', active);
  });
  document.getElementById('recEditEndDateGroup').hidden = kind !== 'date';
  document.getElementById('recEditMaxGroup').hidden = kind !== 'count';
  _refreshRecurringPreview();
}

function _renderRecurringSkipsList(rule) {
  const list = document.getElementById('recEditSkipsList');
  if (!list) return;
  const skips = (rule && rule.skips) || [];
  if (!skips.length) {
    // Real <li> instead of a ::after pseudo so screen readers
    // hear the empty-state text. The .is-empty class lets the
    // CSS de-style the row (no separator background, muted).
    list.innerHTML = `<li class="is-empty">${_escText(tr('recurring.skipsEmpty'))}</li>`;
    return;
  }
  list.innerHTML = skips
    .slice()
    .sort()
    .map(
      // ``iso`` comes from RecurringRuleOut.skips (typed
      // ``list[date]``, server-serialized as YYYY-MM-DD), so it
      // is already non-attacker-controlled. _escAttr is
      // defence-in-depth: if the schema ever weakens, this stops
      // an inline JS injection sink in the onclick attribute.
      // counter-clockwise icon (restore) — not trash —
      // because the action is constructive: the skipped
      // occurrence comes back.
      (iso) =>
        `<li>
                <span>${_escText(_recurringFormatDate(iso))}</span>
                <button type="button" aria-label="${_escAttr(tr('recurring.unskip'))}" data-action="unskipRecurringOccurrence" data-args='["${_escAttr(iso)}"]'>
                  <svg class="ui-icon" aria-hidden="true"><use href="#icon-arrow-counter-clockwise"/></svg>
                </button>
              </li>`,
    )
    .join('');
}

// Status line for the rule as saved, before anything is edited: the server's
// cursor is exact, so it wins over the local walk.
function _updateRecurringStatusHint(rule) {
  const state = _recurringState(rule);
  document.getElementById('recSkipNextBtn').disabled = state !== 'active';
  if (state === 'ended') _setRecurringHint(tr('recurring.nextRunNone'));
  else if (state === 'paused') _setRecurringHint(tr('recurring.pausedHint'));
  else {
    _setRecurringHint(
      tr('recurring.nextRun', { date: _recurringFormatDate(rule.next_occurrence_date) }),
    );
  }
}

// The rule's type is what its two choosers rank against, so switching it
// reshuffles both chip rows — the same behaviour the booking form's
// expense/income toggle has.
function onRecurringTypeChange() {
  rerankChoosersForType('recurring');
}

function openRecurringModal(id) {
  if (!appState.ledger.categories.length) {
    toast(tr('recurring.needCategory'), 'error');
    return;
  }
  const deleteBtn = document.getElementById('recDeleteBtn');
  const title = document.getElementById('recurringModalTitle');
  const skipsGroup = document.getElementById('recEditSkipsGroup');
  const today = new Date();
  if (id) {
    const r = appState.recurring.rules.find((x) => x.id === id);
    if (!r) return;
    appState.recurring.editingId = r.id;
    document.getElementById('recEditName').value = r.name || '';
    document.getElementById('recEditType').value = r.type || 'out';
    document.getElementById('recEditAmount').value = _formatAmountInput(Number(r.amount));
    populateRecurringCategorySelect(r.category_id);
    document.getElementById('recEditDescription').value = r.desc || '';
    document.getElementById('recEditFrequency').value = r.frequency;
    document.getElementById('recEditInterval').value = r.interval || 1;
    // The booking day/weekday derive from the start date on save, so
    // no separate weekday / day-of-month inputs are populated here.
    document.getElementById('recEditStartDate').value = r.start_date;
    document.getElementById('recEditEndDate').value = r.end_date || '';
    document.getElementById('recEditMaxOccurrences').value = r.max_occurrences || '';
    // Validity precedence: count > date > unlimited. A legacy rule
    // carrying both collapses to "count" and the other field clears
    // on the next save.
    setRecurringValidity(r.max_occurrences != null ? 'count' : r.end_date ? 'date' : 'unlimited');
    document.getElementById('recEditActive').checked = r.active !== false;
    appState.recurring.tags = r.tags ? [...r.tags] : [];
    resetTagChooser('recurring');
    title.textContent = tr('recurring.editTitle');
    deleteBtn.style.display = '';
    skipsGroup.hidden = false;
    _updateRecurringStatusHint(r);
    _renderRecurringSkipsList(r);
  } else {
    appState.recurring.editingId = null;
    document.getElementById('recEditName').value = '';
    document.getElementById('recEditType').value = 'out';
    document.getElementById('recEditAmount').value = '';
    populateRecurringCategorySelect(null);
    document.getElementById('recEditDescription').value = '';
    document.getElementById('recEditFrequency').value = 'monthly';
    document.getElementById('recEditInterval').value = 1;
    document.getElementById('recEditStartDate').value = _iso(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    document.getElementById('recEditEndDate').value = '';
    document.getElementById('recEditMaxOccurrences').value = '';
    setRecurringValidity('unlimited');
    document.getElementById('recEditActive').checked = true;
    appState.recurring.tags = [];
    resetTagChooser('recurring');
    _refreshRecurringPreview();
    title.textContent = tr('recurring.newTitle');
    deleteBtn.style.display = 'none';
    skipsGroup.hidden = true;
  }
  openModalShell('recurring', 'recurringModalOverlay', 'recEditName', () => [
    catChooserValue('recurring'),
    appState.recurring.validity,
    [...appState.recurring.tags].sort(),
  ]);
}

async function closeRecurringModal({ force = false } = {}) {
  if (!force && formIsDirty('recurring') && !(await confirmDiscard())) return;
  appState.recurring.editingId = null;
  closeModalShell('recurring', 'recurringModalOverlay');
}

function _recurringPayloadFromForm() {
  const name = document.getElementById('recEditName').value.trim();
  const type = document.getElementById('recEditType').value;
  const amount = parseAmount(document.getElementById('recEditAmount').value);
  const categoryId = catChooserValue('recurring');
  const description = document.getElementById('recEditDescription').value.trim();
  const frequency = document.getElementById('recEditFrequency').value;
  const interval = Math.max(1, parseInt(document.getElementById('recEditInterval').value, 10) || 1);
  const startDate = document.getElementById('recEditStartDate').value;
  const validity = appState.recurring.validity;
  const endDate =
    validity === 'date' ? document.getElementById('recEditEndDate').value || null : null;
  const maxRaw = document.getElementById('recEditMaxOccurrences').value;
  const maxOccurrences = validity === 'count' && maxRaw ? parseInt(maxRaw, 10) : null;
  const active = document.getElementById('recEditActive')?.checked !== false;
  // Derive the booking anchor from the start date: weekday for weekly
  // (JS Sun=0..Sat=6 → backend Mon=0..Sun=6), day-of-month for the
  // month-based frequencies (31 is clamped server-side).
  let weekday = null;
  let dayOfMonth = null;
  if (startDate) {
    const parts = startDate.split('-').map(Number);
    if (frequency === 'weekly') {
      weekday = (new Date(parts[0], parts[1] - 1, parts[2]).getDay() + 6) % 7;
    } else if (frequency !== 'daily') {
      dayOfMonth = parts[2];
    }
  }
  return {
    name,
    type,
    amount,
    categoryId,
    description,
    frequency,
    interval,
    weekday,
    dayOfMonth,
    startDate,
    endDate,
    maxOccurrences,
    active,
    validity,
  };
}

async function saveRecurringEdit() {
  const f = _recurringPayloadFromForm();
  const invalid = showFieldErrors('recurringModalOverlay', [
    !f.name && ['recEditName', tr('common.nameRequired')],
    !(f.amount > 0) && ['recEditAmount', tr('recurring.amountRequired')],
    !Number.isInteger(f.categoryId) && ['recCatSearch', tr('recurring.categoryRequired')],
    !f.startDate && ['recEditStartDate', tr('tx.errDate')],
    f.validity === 'date' &&
      (!f.endDate
        ? ['recEditEndDate', tr('recurring.endDateRequired')]
        : f.endDate < f.startDate && ['recEditEndDate', tr('recurring.endBeforeStart')]),
    f.validity === 'count' &&
      !(f.maxOccurrences >= 1) && ['recEditMaxOccurrences', tr('recurring.countRequired')],
  ]);
  if (invalid) return;
  const payload = {
    name: f.name,
    type: f.type,
    amount: f.amount.toFixed(2),
    category_id: f.categoryId,
    desc: f.description,
    tags: appState.recurring.tags,
    frequency: f.frequency,
    interval: f.interval,
    weekday: f.weekday,
    day_of_month: f.dayOfMonth,
    start_date: f.startDate,
    end_date: f.endDate,
    max_occurrences: f.maxOccurrences,
    active: f.active,
  };
  const editId = appState.recurring.editingId;
  try {
    const result = editId
      ? await api('PUT', `/recurring/${editId}`, payload)
      : await api('POST', '/recurring', payload);
    await closeRecurringModal({ force: true });
    if (
      _handleQueuedWrite(result, () =>
        _applyRecurringLocally(editId ? 'PUT' : 'POST', editId, payload),
      )
    )
      return;
    const count = editId ? 0 : result && result.materialized_count;
    if (count > 0) {
      // Same wording as the startup catch-up toast: a backdated rule
      // materializes its past bookings server-side on create.
      toast(
        count === 1
          ? tr('recurring.materializedBannerOne')
          : tr('recurring.materializedBanner', { count }),
      );
    }
    await loadRecurringRules();
    if (appState.nav.activePanel === 'recurring') await renderRecurringView();
    // Re-fetch the ledger right away: a backdated create materializes
    // its past bookings server-side in the same request, and the GET
    // also runs the catch-up, so the new rows are visible immediately
    // instead of only on the next app open.
    _invalidateLocalTxCache();
    await loadAndRender();
  } catch (e) {
    const known =
      e.status === 409
        ? ['recEditName', tr('recurring.duplicateName')]
        : e.detail === 'backdate too far' && ['recEditStartDate', tr('recurring.backdateTooFar')];
    if (known) showFieldErrors('recurringModalOverlay', [known]);
    else toastWriteError(e, 'recurring.saveFailed');
  }
}

// Mirror a rule create/edit/delete/skip into the in-memory list for the
// offline queued path; the next sync reload reconciles it. The cursor is
// computed like the server will, so the card shows a next date instead of
// "ended". A create's bookings are only written by the server; until then an
// occurrence due today is itself the next one.
function _applyRecurringLocally(method, id, payload) {
  const list = appState.recurring.rules;
  const i = list.findIndex((r) => r.id === Number(id));
  if (method === 'DELETE') {
    if (i >= 0) list.splice(i, 1);
  } else if (method === 'SKIP') {
    const rule = list[i];
    if (!rule) return;
    rule.skips = [...(rule.skips || []), rule.next_occurrence_date];
    rule.next_occurrence_date = _recurringPreviewFor(_recurringSchedule(rule), rule).next;
  } else if (method === 'UNSKIP') {
    const rule = list[i];
    if (rule) rule.skips = (rule.skips || []).filter((iso) => iso !== payload);
  } else {
    const saved = method === 'PUT' ? list[i] : null;
    if (method === 'PUT' && !saved) return;
    const { dueNow, next } = _recurringPreviewFor(_recurringSchedule(payload), saved);
    const fields = { ...payload, next_occurrence_date: dueNow ? _todayIso() : next };
    if (saved) Object.assign(saved, fields);
    else list.push({ id: -Date.now(), occurrences_count: 0, skips: [], ...fields });
  }
  if (appState.nav.activePanel === 'recurring') renderRecurringView();
}

async function deleteRecurringEdit() {
  if (!appState.recurring.editingId) return;
  const ok = await confirmAction({
    title: tr('recurring.deleteConfirm'),
    message: tr('recurring.deleteBody'),
    confirmLabel: tr('common.delete'),
  });
  if (!ok) return;
  const editId = appState.recurring.editingId;
  try {
    const result = await api('DELETE', `/recurring/${editId}`);
    await closeRecurringModal({ force: true });
    if (_handleQueuedWrite(result, () => _applyRecurringLocally('DELETE', editId))) return;
    await loadRecurringRules();
    if (appState.nav.activePanel === 'recurring') await renderRecurringView();
    _invalidateLocalTxCache();
  } catch (e) {
    toastWriteError(e, 'recurring.deleteFailed');
  }
}

async function skipNextRecurringOccurrence() {
  const editId = appState.recurring.editingId;
  if (!editId) return;
  try {
    const res = await api('POST', `/recurring/${editId}/skip-next`);
    if (!_handleQueuedWrite(res, () => _applyRecurringLocally('SKIP', editId))) {
      if (res && res.skipped_date) {
        toast(tr('recurring.skipNextDone', { date: _recurringFormatDate(res.skipped_date) }));
      }
      await loadRecurringRules();
      if (appState.nav.activePanel === 'recurring') await renderRecurringView();
    }
    _syncRecurringSkips();
  } catch (e) {
    toastWriteError(e, 'recurring.skipNextFailed');
  }
}

async function unskipRecurringOccurrence(iso) {
  const editId = appState.recurring.editingId;
  if (!editId || !iso) return;
  try {
    const res = await api('DELETE', `/recurring/${editId}/skip/${iso}`);
    if (!_handleQueuedWrite(res, () => _applyRecurringLocally('UNSKIP', editId, iso))) {
      await loadRecurringRules();
    }
    _syncRecurringSkips();
  } catch (e) {
    toastWriteError(e, 'recurring.unskipFailed');
  }
}

// Skipping saves at once, next to form fields that may still be unsaved —
// refresh only the parts it changes.
function _syncRecurringSkips() {
  const rule = _editedRecurringRule();
  _renderRecurringSkipsList(rule);
  if (!rule) return;
  if (formIsDirty('recurring')) _refreshRecurringPreview();
  else _updateRecurringStatusHint(rule);
}

function _invalidateLocalTxCache() {
  // Tells the next switch to the transactions panel to refetch.
  // The codebase uses different names in different builds; both
  // assignments are no-ops if the variable doesn't exist.
  try {
    appState.ledger.transactions = [];
  } catch (_) {}
  try {
    appState.ledger.all = null;
  } catch (_) {}
  // Also clear the per-year report aggregate cache. api() does
  // this automatically on every non-GET, but the outbox replay
  // path skips api() — without this the reports view would
  // render stale aggregates after a rule materialized rows
  // during a background sync.
  try {
    invalidateReportCache();
  } catch (_) {}
}
