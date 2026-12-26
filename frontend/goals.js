// Goals: savings goals + debt trackers (progress derived in the frontend,
// never affects ledger totals). Classic script — see index.html for load order.

// ── GOALS (savings goals + debt trackers) ─────────────────────────────────────
// A goal is a derived view: progress is computed from the linked
// category's transactions dated on/after start_date — the API stores
// no aggregate. 'save_up' counts bookings of its counted_type (income or
// expenses, the user's choice) up to target; 'pay_down' counts `out`-type down
// from initial_amount toward target.
// Goals list + edit-modal draft live in appState.goals (state.js).

async function loadGoals({ cached } = {}) {
  // Instant start: the last synced copy, or nothing (state stays as it is).
  if (cached) {
    const list = await cachedApi('/goals');
    if (Array.isArray(list)) appState.goals.list = list;
    return;
  }
  try {
    appState.goals.list = await api('GET', '/goals');
  } catch (e) {
    appState.goals.list = [];
  }
}

// _goalProgress() lives in reportsData.js (loaded before this file).

async function renderGoalsView() {
  const el = document.getElementById('goalsViewList');
  if (!el) return;
  if (!appState.goals.list.length) {
    el.innerHTML = `<div class="empty-state"><svg class="cat-glyph goals-empty-glyph" aria-hidden="true"><use href="#cat-piggy-bank"/></svg><p>${tr('goals.emptyView')}<br>${tr('goals.emptyViewHint')}</p></div>`;
    return;
  }
  // Progress spans each goal's whole life, not the current month, so we
  // fetch one combined range from the earliest start_date to today and
  // compute every goal off that single pool.
  const minStart = appState.goals.list.reduce(
    (m, g) => (g.start_date < m ? g.start_date : m),
    appState.goals.list[0].start_date,
  );
  const now = new Date();
  const todayIso = _iso(now.getFullYear(), now.getMonth(), now.getDate());
  let pool = [];
  try {
    pool = await loadRangeTxs(minStart, todayIso);
  } catch (e) {
    pool = [];
  }
  const sorted = [...appState.goals.list].sort((a, b) =>
    a.name.localeCompare(b.name, _locale(), { sensitivity: 'base' }),
  );
  el.innerHTML = sorted
    .map((g) => {
      const p = _goalProgress(g, pool);
      const pctLabel = Math.round(p.rawPct) + '%';
      const stateClass = p.complete ? ' complete' : '';
      const dirClass = g.direction === 'pay_down' ? ' debt' : ' savings';
      let primaryHtml;
      if (g.direction === 'pay_down') {
        if (p.complete) {
          primaryHtml = _escText(tr('goals.completed'));
        } else if (p.targetCents > 0) {
          // Restziel set → show remaining debt AND the target floor.
          // Split into two non-breaking segments so "· Ziel € X" wraps
          // as a whole onto a second line when the row is too narrow
          // (iPhone portrait), instead of breaking mid-amount.
          const main = _escText(
            tr('goals.remaining', { amount: fmtCurrency(p.primaryCents / 100) }),
          );
          const target = _escText(
            tr('goals.targetSuffix', { target: fmtCurrency(p.targetCents / 100) }),
          );
          primaryHtml = `<span class="goal-primary-seg">${main}</span> <span class="goal-primary-seg goal-primary-target">${target}</span>`;
        } else {
          primaryHtml = _escText(
            tr('goals.remaining', { amount: fmtCurrency(p.primaryCents / 100) }),
          );
        }
      } else {
        primaryHtml = p.complete
          ? _escText(tr('goals.completed'))
          : _escText(
              tr('goals.savedOf', {
                current: fmtCurrency(p.primaryCents / 100),
                target: fmtCurrency(p.targetCents / 100),
              }),
            );
      }
      const progressWord =
        g.direction === 'pay_down'
          ? tr('goals.progressPaid', { pct: pctLabel })
          : tr('goals.progressSaved', { pct: pctLabel });
      return `<div class="goal-card${stateClass}${dirClass}" role="button" tabindex="0"
              aria-label="${_escAttr(tr('goals.editAria', { name: g.name }))}"
              data-action="openGoalModal" data-args="[${g.id}]">
              <div class="goal-card-head">
                <span class="goal-card-icon" style="--cat-color:${g.color}">${catIconSvg(g.icon)}</span>
                <span class="goal-card-name">${_escText(g.name)}</span>
              </div>
              <div class="goal-progress-track"><div class="goal-progress-fill" style="width:${p.pct}%"></div></div>
              <div class="goal-card-meta">
                <span class="goal-card-primary">${primaryHtml}</span>
                <span class="goal-card-sub">${_escText(progressWord)}</span>
              </div>
            </div>`;
    })
    .join('');
  // The debt "· Ziel € X" suffix is a non-breaking unit that drops to a
  // second line when the row is too narrow. Flag that wrapped state so the
  // CSS can hide the leading "·" (see _relayoutGoalTargets). Run after
  // layout, and again once web fonts settle (they change text width).
  requestAnimationFrame(_relayoutGoalTargets);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(_relayoutGoalTargets);
}

// Toggle `.is-wrapped` on each goal card's primary line depending on
// whether its "· Ziel € X" suffix sits on a second line. Hiding the
// separator only ever shortens that second line, so this can't feed back
// into the wrap decision (no oscillation). Timer in appState.nav.goalRelayoutTimer.
function _relayoutGoalTargets() {
  document.querySelectorAll('.goal-card-primary').forEach((primary) => {
    const target = primary.querySelector('.goal-primary-target');
    if (!target) return;
    const main = primary.querySelector('.goal-primary-seg:not(.goal-primary-target)');
    if (!main) return;
    primary.classList.toggle('is-wrapped', target.offsetTop > main.offsetTop);
  });
}

// `optional` fields show 0,00 as their placeholder and mean it: left empty,
// they count as zero. NaN still marks input that isn't a number.
function _goalAmountValue(id, { optional = false } = {}) {
  const raw = document.getElementById(id).value.trim();
  return optional && !raw ? 0 : parseAmount(raw);
}

// Categories that already carry a goal. `exceptId` keeps the goal being
// edited out of its own way, so its category stays selectable.
function _goalTakenCategoryIds(exceptId) {
  return new Set(appState.goals.list.filter((g) => g.id !== exceptId).map((g) => g.category_id));
}

// The chooser filters the taken categories itself (CAT_CHOOSERS.goal.taken),
// so this only seeds the selection.
function populateGoalCategorySelect(selectedId) {
  resetCatChooser('goal', selectedId);
  remeasureCatChooser('goal');
}

// A goal on the "Urlaub" category is almost always called "Urlaub", so the
// new-goal form offers that name and keeps it in step while the user browses
// the picker. It only ever overwrites its own suggestion (or an empty field) —
// once the user types anything of their own, the field is theirs. Editing an
// existing goal never touches the name.
function _syncGoalNameToCategory() {
  if (appState.goals.editingId) return;
  const field = document.getElementById('goalEditName');
  if (!field) return;
  if (field.value.trim() && field.value !== appState.goals.autoName) return;
  const cat = appState.ledger.categories.find((c) => c.id === catChooserValue('goal'));
  field.value = cat ? cat.name : '';
  appState.goals.autoName = field.value;
}

// The suggested name is a starting point, not a value the user has to delete.
// openModalShell focuses the field on a timer, so we hook that one focus and
// select what is in it — the first keystroke then replaces the suggestion, and
// leaving it alone still keeps it. One-shot, so a later focus behaves normally.
function _selectSuggestedNameOnce() {
  const field = document.getElementById('goalEditName');
  if (!field) return;
  const onFocus = () => {
    field.removeEventListener('focus', onFocus);
    if (field.value && field.value === appState.goals.autoName) field.select();
  };
  field.addEventListener('focus', onFocus);
}

// Which bookings of the category count toward the goal in the form.
function goalCountedType() {
  if (document.getElementById('goalEditDirection').value === 'pay_down') return 'out';
  return document.getElementById('goalEditCountedType').value;
}

function onGoalDirectionChange() {
  const dir = document.getElementById('goalEditDirection').value;
  // A debt is always paid down by expenses; only savings leave a choice.
  document.getElementById('goalCountedTypeGroup').hidden = dir === 'pay_down';
  // Re-label the amount fields so the meaning is unambiguous per
  // direction (start debt vs. already saved; pay-off vs. save target).
  document.getElementById('goalInitialLabel').textContent =
    dir === 'pay_down' ? tr('goals.initialDebt') : tr('goals.initialSaved');
  document.getElementById('goalTargetLabel').textContent =
    dir === 'pay_down' ? tr('goals.targetRemaining') : tr('goals.targetAmount');
  // Which bookings count is this form's "type", so switching it re-ranks the
  // chips — and may re-pick the suggested category, which the name follows.
  rerankChoosersForType('goal');
  _syncGoalNameToCategory();
}

function renderGoalColorSwatches() {
  document.getElementById('goalEditColors').innerHTML = _colorSwatchesMarkup(
    appState.goals.editingColor,
    'pickGoalColor',
  );
}

function pickGoalColor(c) {
  appState.goals.editingColor = c;
  renderGoalColorSwatches();
}

function openGoalModal(id) {
  if (!appState.ledger.categories.length) {
    toast(tr('goals.needCategory'), 'error');
    return;
  }
  const deleteBtn = document.getElementById('goalDeleteBtn');
  const title = document.getElementById('goalModalTitle');
  if (id) {
    const g = appState.goals.list.find((x) => x.id === id);
    if (!g) return;
    appState.goals.editingId = g.id;
    appState.goals.editingColor = g.color || '#9e9b96';
    document.getElementById('goalEditName').value = g.name || '';
    document.getElementById('goalEditDirection').value = g.direction;
    document.getElementById('goalEditCountedType').value =
      (g.direction === 'save_up' && g.counted_type) || 'in';
    populateGoalCategorySelect(g.category_id);
    document.getElementById('goalEditInitial').value = _formatAmountInput(Number(g.initial_amount));
    document.getElementById('goalEditTarget').value = _formatAmountInput(Number(g.target_amount));
    document.getElementById('goalEditStartDate').value = g.start_date;
    title.textContent = tr('goals.editTitle');
    deleteBtn.style.display = '';
  } else {
    // Every category already carries a goal — the modal would open on an
    // empty picker and could only ever fail. Say so instead.
    if (_goalTakenCategoryIds(null).size >= appState.ledger.categories.length) {
      toast(tr('goals.allCategoriesTaken'), 'error');
      return;
    }
    appState.goals.editingId = null;
    appState.goals.editingColor =
      CAT_CREATE_COLORS[appState.goals.list.length % CAT_CREATE_COLORS.length];
    document.getElementById('goalEditName').value = '';
    document.getElementById('goalEditDirection').value = 'save_up';
    document.getElementById('goalEditCountedType').value = 'in';
    populateGoalCategorySelect(null); // defaults to the first sorted option
    _syncGoalNameToCategory();
    _selectSuggestedNameOnce();
    document.getElementById('goalEditInitial').value = '';
    document.getElementById('goalEditTarget').value = '';
    const now = new Date();
    document.getElementById('goalEditStartDate').value = _iso(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    title.textContent = tr('goals.newTitle');
    deleteBtn.style.display = 'none';
  }
  onGoalDirectionChange();
  renderGoalColorSwatches();
  openModalShell('goal', 'goalModalOverlay', 'goalEditName', () => [
    catChooserValue('goal'),
    appState.goals.editingColor,
  ]);
}

async function closeGoalModal({ force = false } = {}) {
  if (!force && formIsDirty('goal') && !(await confirmDiscard())) return;
  appState.goals.editingId = null;
  closeModalShell('goal', 'goalModalOverlay');
}

async function saveGoalEdit() {
  const name = document.getElementById('goalEditName').value.trim();
  const direction = document.getElementById('goalEditDirection').value;
  const categoryId = catChooserValue('goal');
  // "Already saved" and "target remaining" are usually zero; the amount that
  // defines the goal (target, or starting debt) has to be entered.
  const initial = _goalAmountValue('goalEditInitial', { optional: direction === 'save_up' });
  const target = _goalAmountValue('goalEditTarget', { optional: direction === 'pay_down' });
  const startDate = document.getElementById('goalEditStartDate').value;
  // The amount rules mirror the backend's, so they show up at the field
  // instead of as a raw 422.
  const saving = direction === 'save_up';
  const invalid = showFieldErrors('goalModalOverlay', [
    !name && ['goalEditName', tr('common.nameRequired')],
    !Number.isInteger(categoryId) && ['goalCatSearch', tr('tx.errCategory')],
    Number.isNaN(initial)
      ? ['goalEditInitial', tr('tx.errAmount')]
      : !saving &&
        (initial <= 0 || target >= initial) && ['goalEditInitial', tr('goals.debtTargetInvalid')],
    Number.isNaN(target)
      ? ['goalEditTarget', tr('tx.errAmount')]
      : saving && target <= initial && ['goalEditTarget', tr('goals.saveTargetTooLow')],
    !startDate && ['goalEditStartDate', tr('tx.errDate')],
  ]);
  if (invalid) return;
  const payload = {
    name,
    direction,
    counted_type: goalCountedType(),
    category_id: categoryId,
    initial_amount: initial.toFixed(2),
    target_amount: target.toFixed(2),
    start_date: startDate,
    icon: direction === 'pay_down' ? 'hand-coins' : 'piggy-bank',
    color: appState.goals.editingColor,
  };
  const editId = appState.goals.editingId;
  try {
    const result = editId
      ? await api('PUT', `/goals/${editId}`, payload)
      : await api('POST', '/goals', payload);
    await closeGoalModal({ force: true });
    if (
      _handleQueuedWrite(result, () => _applyGoalLocally(editId ? 'PUT' : 'POST', editId, payload))
    )
      return;
    await loadGoals();
    if (appState.nav.activePanel === 'goals') await renderGoalsView();
  } catch (e) {
    if (e.message && e.message.includes('409')) {
      showFieldErrors('goalModalOverlay', [['goalCatSearch', tr('goals.categoryTaken')]]);
    } else if (e.message && e.message.includes('422')) {
      toast(tr('goals.invalidAmounts'), 'error');
    } else {
      toastWriteError(e, 'goals.saveFailed');
    }
  }
}

// Mirror a goal create/edit/delete into the in-memory list for the offline
// queued path; the next sync reload reconciles it. _goalProgress reads the same
// fields the payload carries (direction, category_id, amounts, start_date).
function _applyGoalLocally(method, id, goal) {
  const list = appState.goals.list;
  if (method === 'DELETE') {
    const i = list.findIndex((g) => g.id === Number(id));
    if (i >= 0) list.splice(i, 1);
  } else if (method === 'PUT') {
    const g = list.find((x) => x.id === Number(id));
    if (g) Object.assign(g, goal);
  } else {
    list.push({ id: -Date.now(), ...goal }); // provisional id until sync
  }
  if (appState.nav.activePanel === 'goals') renderGoalsView();
}

async function deleteGoalEdit() {
  if (!appState.goals.editingId) return;
  const ok = await confirmAction({
    title: tr('goals.deleteConfirm'),
    confirmLabel: tr('common.delete'),
  });
  if (!ok) return;
  const editId = appState.goals.editingId;
  try {
    const result = await api('DELETE', `/goals/${editId}`);
    await closeGoalModal({ force: true });
    if (_handleQueuedWrite(result, () => _applyGoalLocally('DELETE', editId))) return;
    await loadGoals();
    if (appState.nav.activePanel === 'goals') await renderGoalsView();
  } catch (e) {
    toastWriteError(e, 'goals.deleteFailed');
  }
}
