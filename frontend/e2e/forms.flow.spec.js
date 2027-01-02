// What an editor tells you: closing asks before it throws input away, a
// refused write names the right object without technical text, and a rule
// says what saving it will book.
const { test, expect } = require('@playwright/test');
const { loginViaApi, bootIntoApp, gotoPanel, modalSettled, pickAnyCategory } = require('./helpers');

const RUN = Date.now();

const overlayOpen = (page, id) => expect(page.locator(`#${id}`)).toHaveClass(/open/);
const overlayClosed = (page, id) => expect(page.locator(`#${id}`)).not.toHaveClass(/open/);
const dialog = (page) => page.locator('.confirm-modal');

test.beforeEach(async ({ page }) => {
  await loginViaApi(page.context());
  await bootIntoApp(page);
  // The assertions below read German copy; the shared account may not be. Its
  // own locale arrives after the boot, so let that land first: it would switch
  // the page back in the middle of a test.
  await expect
    .poll(() =>
      page.evaluate(async () => (await api('GET', '/settings')).locale === I18N.getLocale()),
    )
    .toBe(true);
  await page.evaluate(() => I18N.setLocale('de-DE'));
});

const EDITORS = [
  ['openModal', 'modalOverlay', '#inputDesc', 'x'],
  ['openGoalModal', 'goalModalOverlay', '#goalEditTarget', '100'],
  ['openBudgetModal', 'budgetModalOverlay', '#budgetEditAmount', '100'],
  ['openRecurringModal', 'recurringModalOverlay', '#recEditName', 'Rent'],
  ['openCatModal', 'catModalOverlay', '#catEditName', 'Hobby'],
  ['openTagModal', 'tagModalOverlay', '#tagEditName', 'gift'],
  ['openChangePasswordModal', 'pwModalOverlay', '#pwModalNew', 'long-enough-draft'],
  ['openAdminCreateUserModal', 'adminCreateUserOverlay', '#adminCreateUsername', 'guest'],
  ['openAdminResetPwModal', 'adminResetPwOverlay', '#adminResetPwInput', 'long-enough-draft'],
  ['openApiKeyModal', 'apiKeyFormOverlay', '#apiKeyName', 'Importer'],
];

for (const [open, overlay, field, value] of EDITORS) {
  test(`${open}: closing asks only when something was entered`, async ({ page }) => {
    // Untouched: Esc closes at once.
    await page.evaluate((fn) => window[fn](), open);
    await overlayOpen(page, overlay);
    await modalSettled(page, overlay);
    await page.keyboard.press('Escape');
    await overlayClosed(page, overlay);
    await expect(dialog(page)).toHaveCount(0);

    // Edited: Esc asks, "keep editing" keeps the input…
    await page.evaluate((fn) => window[fn](), open);
    await modalSettled(page, overlay);
    await page.fill(field, value);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    await page.click('.confirm-modal .confirm-cancel');
    await overlayOpen(page, overlay);
    await expect(page.locator(field)).toHaveValue(value);

    // …the ✕ asks too, and discarding closes.
    await page.click(`#${overlay} .modal-cancel-btn`);
    await page.click('.confirm-modal .confirm-yes');
    await overlayClosed(page, overlay);

    // The next open starts clean.
    await page.evaluate((fn) => window[fn](), open);
    await page.keyboard.press('Escape');
    await overlayClosed(page, overlay);
  });
}

test('a tap beside the form asks before it discards', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => window.openBudgetModal());
  await modalSettled(page, 'budgetModalOverlay');
  await page.fill('#budgetEditAmount', '50');
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toBeVisible();
  await overlayOpen(page, 'budgetModalOverlay');
});

test('creating a key closes the form without asking and keeps the key on screen', async ({
  page,
}) => {
  const name = `Key ${RUN}`;
  await page.evaluate(() => window.openApiKeyModal());
  await page.fill('#apiKeyName', name);
  await page.click('#apiKeyFormOverlay .submit-btn');
  await overlayOpen(page, 'apiKeyCreatedOverlay');
  await overlayClosed(page, 'apiKeyFormOverlay');
  await expect(dialog(page)).toHaveCount(0);
  // Focus moves into the new dialog, and Esc must not take the only copy away.
  await expect(page.locator('#apiKeyCopyBtn')).toBeFocused();
  await page.keyboard.press('Escape');
  await overlayOpen(page, 'apiKeyCreatedOverlay');
  await page.click('#apiKeyCreatedOverlay .submit-btn');
  await overlayClosed(page, 'apiKeyCreatedOverlay');
});

test('a dialog opened from the menu leaves the menu its scroll lock', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.openDrawer());
  await page.evaluate(() => window.openChangePasswordModal());
  await overlayOpen(page, 'pwModalOverlay');
  await page.keyboard.press('Escape');
  await overlayClosed(page, 'pwModalOverlay');
  await expect(page.locator('#drawer')).toHaveClass(/open/);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
});

test('goal: an amount left at its 0,00 placeholder counts as zero', async ({ page }) => {
  for (const [direction, field, other] of [
    ['save_up', '#goalEditTarget', '#goalEditInitial'],
    ['pay_down', '#goalEditInitial', '#goalEditTarget'],
  ]) {
    const name = `Zero ${direction} ${RUN}`;
    await page.evaluate(() => window.openGoalModal());
    await modalSettled(page, 'goalModalOverlay');
    await page.selectOption('#goalEditDirection', direction);
    await page.fill('#goalEditName', name);

    // The amount that defines the goal stays required.
    await page.evaluate(() => window.saveGoalEdit());
    await expect(page.locator(`${field}Error`)).toBeVisible();
    await expect(page.locator(field)).toBeFocused();
    await overlayOpen(page, 'goalModalOverlay');

    await expect(page.locator(other)).toHaveValue('');
    await page.fill(field, '500');
    await page.evaluate(() => window.saveGoalEdit());
    await overlayClosed(page, 'goalModalOverlay');
    const goal = await page.evaluate((n) => appState.goals.list.find((g) => g.name === n), name);
    const zero = direction === 'save_up' ? goal.initial_amount : goal.target_amount;
    expect(Number(zero)).toBe(0);
    await page.evaluate((id) => api('DELETE', `/goals/${id}`), goal.id);
  }
});

test('a dot typed as the decimal mark is not a hundredfold amount', async ({ page }) => {
  await page.evaluate(() => window.openModal());
  await page.fill('#inputAmount', '12.50');
  await page.locator('#inputAmount').blur();
  await expect(page.locator('#inputAmount')).toHaveValue('12,50');
});

test.describe('without the service worker', () => {
  // page.route does not see requests the worker makes on the page's behalf.
  test.use({ serviceWorkers: 'block' });

  test('a refused write names its object and shows no technical text', async ({ page }) => {
    await page.route('**/api/budgets', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        : route.continue(),
    );
    await page.evaluate(() => window.openBudgetModal());
    await page.fill('#budgetEditAmount', '50');
    await page.evaluate(() => window.saveBudgetEdit());
    const toast = page.locator('#toastHost .toast.error').last();
    await expect(toast).toHaveText(
      'Budget konnte nicht gespeichert werden. Versuch es später noch einmal.',
    );
    await overlayOpen(page, 'budgetModalOverlay');
  });
});

test('a new rule announces what saving books, and ends as "Beendet"', async ({ page }) => {
  const name = `Backdated ${RUN}`;
  await page.evaluate(() => window.openRecurringModal());
  await modalSettled(page, 'recurringModalOverlay');
  const hint = page.locator('#recEditStatusHint');
  // Starts today: one booking now, the next one later.
  await expect(hint).toHaveText(/^Beim Speichern wird eine Buchung angelegt\. Nächste Buchung: /);

  // Two months back on the first of the month: always three due dates.
  const start = await page.evaluate(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 2);
    return _iso(d.getFullYear(), d.getMonth(), 1);
  });
  await page.fill('#recEditName', name);
  await page.fill('#recEditAmount', '5');
  await pickAnyCategory(page, 'recurring');
  await page.fill('#recEditStartDate', start);
  await expect(hint).toHaveText(/^Beim Speichern werden 3 Buchungen angelegt\. Nächste Buchung: /);
  // The count field updates the hint as well.
  await page.evaluate(() => window.setRecurringValidity('count'));
  await page.fill('#recEditMaxOccurrences', '3');
  await expect(hint).toHaveText(
    'Beim Speichern werden 3 Buchungen angelegt. Keine weiteren Buchungen',
  );
  await page.evaluate(() => window.saveRecurringEdit());
  await overlayClosed(page, 'recurringModalOverlay');
  await expect(page.locator('#toastHost')).toContainText('PocketLog hat 3 Buchungen ergänzt.');

  await gotoPanel(page, 'recurring');
  const card = page.locator('.recurring-card', { hasText: name });
  await expect(card).toContainText('Beendet');
  await expect(card).not.toContainText('Pausiert');
});

// Writes go out through the service worker, which setOffline does not cover
// reliably: some Playwright versions never reach it, others a moment after the
// page. So the worker's network is cut and restored directly. /api/health is
// never cached; asking for it shows what the worker really gets.
async function setWorkerOnline(page, online) {
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate((on) => {
    self._realFetch ??= self.fetch;
    self.fetch = on ? self._realFetch : () => Promise.reject(new TypeError('offline'));
  }, online);
}

const workerOnline = (page, online) =>
  expect
    .poll(() =>
      page.evaluate(() =>
        fetch('/api/health').then(
          (r) => r.ok,
          () => false,
        ),
      ),
    )
    .toBe(online);

test('offline: a new rule shows at once and the header stops claiming "saved"', async ({
  page,
  context,
}) => {
  const name = `Offline ${RUN}`;
  await gotoPanel(page, 'recurring');
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const dot = page.locator('#syncDot');
  await expect(dot).not.toHaveClass(/offline/);

  await setWorkerOnline(page, false);
  await context.setOffline(true);
  await expect(dot).toHaveClass(/offline/);
  await workerOnline(page, false);

  await page.evaluate(() => window.openRecurringModal());
  await page.fill('#recEditName', name);
  await page.fill('#recEditAmount', '7');
  await pickAnyCategory(page, 'recurring');
  // Watched from before the save: the toast only stays for a few seconds.
  const toastSeen = expect(page.locator('#toastHost')).toContainText('Offline gespeichert.');
  await page.evaluate(() => window.saveRecurringEdit());
  await toastSeen;
  await overlayClosed(page, 'recurringModalOverlay');
  const card = page.locator('.recurring-card', { hasText: name });
  await expect(card).toContainText('Nächste: ');
  await expect(page.locator('#syncBadge')).toHaveText('1');

  await setWorkerOnline(page, true);
  await context.setOffline(false);
  // The page syncs on its own. If it was faster than the worker, the write is
  // still waiting, and the sync button sends it.
  await workerOnline(page, true);
  await expect(dot).not.toHaveClass(/syncing/);
  if (await page.locator('#syncBadge').isVisible()) await page.click('#syncBtn');
  await expect
    .poll(
      () => page.evaluate((n) => appState.recurring.rules.find((r) => r.name === n)?.id ?? 0, name),
      { timeout: 15000 },
    )
    .toBeGreaterThan(0);
  await expect(card).toBeVisible();
  await expect(dot).not.toHaveClass(/offline/);
  await expect(page.locator('#syncBadge')).toBeHidden();
});

test('offline writes reach the server in order when the first replay fails', async ({
  page,
  context,
}) => {
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // Without Background Sync, as on iOS: only the page replays, so nothing else
  // gets the first write through behind the test's back.
  const [worker] = context.serviceWorkers();
  await worker.evaluate(() => delete ServiceWorkerRegistration.prototype.sync);
  await setWorkerOnline(page, false);
  await context.setOffline(true);
  await workerOnline(page, false);
  const names = [`First ${RUN}`, `Second ${RUN}`];
  for (const name of names) {
    await page.evaluate(() => window.openRecurringModal());
    await page.fill('#recEditName', name);
    await page.fill('#recEditAmount', '7');
    await pickAnyCategory(page, 'recurring');
    await page.evaluate(() => window.saveRecurringEdit());
    await overlayClosed(page, 'recurringModalOverlay');
  }
  await expect(page.locator('#syncBadge')).toHaveText('2');

  // The connection comes back, but the first write to go out still fails.
  await worker.evaluate(() => {
    self.fetch = (...args) => {
      if (args[0].method !== 'POST') return self._realFetch(...args);
      self.fetch = self._realFetch;
      return Promise.reject(new TypeError('offline'));
    };
  });
  await context.setOffline(false);
  await workerOnline(page, true);
  await expect(page.locator('#syncDot')).not.toHaveClass(/syncing/);
  if (await page.locator('#syncBadge').isVisible()) await page.click('#syncBtn');
  await expect(page.locator('#syncBadge')).toBeHidden();

  const rules = await page.evaluate(() => api('GET', '/recurring'));
  const ids = names.map((n) => rules.filter((r) => r.name === n).map((r) => r.id));
  expect(ids.map((x) => x.length)).toEqual([1, 1]);
  expect(ids[0][0]).toBeLessThan(ids[1][0]);
});

test.describe('changes left waiting from an earlier visit', () => {
  // As on iOS: no Background Sync, and no `online` event, because the
  // connection was already back when the app is opened or resumed.
  async function leaveOneWaiting(page, name) {
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const [worker] = page.context().serviceWorkers();
    await worker.evaluate(() => delete ServiceWorkerRegistration.prototype.sync);
    await setWorkerOnline(page, false);
    await page.evaluate(() => window.openRecurringModal());
    await page.fill('#recEditName', name);
    await page.fill('#recEditAmount', '7');
    await pickAnyCategory(page, 'recurring');
    await page.evaluate(() => window.saveRecurringEdit());
    await expect(page.locator('#syncBadge')).toHaveText('1');
  }

  const onServer = (page, name) =>
    page.evaluate(
      async (n) => (await api('GET', '/recurring')).filter((r) => r.name === n).length,
      name,
    );

  test('are sent when the app opens', async ({ page }) => {
    const name = `Reopened ${RUN}`;
    await leaveOneWaiting(page, name);
    await setWorkerOnline(page, true);
    // Watched from before the reload: the toast only stays for a few seconds.
    // Either language: the reload brings the account's own locale back.
    const told = expect(page.locator('#toastHost .toast')).toHaveText([
      /^1 (Änderung synchronisiert|change synced)\.$/,
    ]);
    await page.reload();
    await expect.poll(() => onServer(page, name)).toBe(1);
    await expect(page.locator('#syncBadge')).toBeHidden();
    await told;
    await expect
      .poll(() => page.evaluate((n) => appState.recurring.rules.some((r) => r.name === n), name))
      .toBe(true);
  });

  test('are sent on returning to the app, quietly retried while the connection is dead', async ({
    page,
  }) => {
    const name = `Resumed ${RUN}`;
    await leaveOneWaiting(page, name);
    const toasts = page.locator('#toastHost .toast');
    await expect(toasts).toHaveCount(0);

    const resume = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await resume();
    await expect.poll(() => page.evaluate(() => appState.sync.retries)).toBe(1);
    await expect(page.locator('#syncDot')).toHaveClass(/offline/);
    await expect(toasts).toHaveCount(0);

    // The connection recovers without any event: the retry gets it through.
    await setWorkerOnline(page, true);
    await expect(page.locator('#syncBadge')).toBeHidden();
    expect(await onServer(page, name)).toBe(1);
  });

  test('are sent once when two tabs return together', async ({ page, context }) => {
    const name = `Tabs ${RUN}`;
    const second = await context.newPage();
    await bootIntoApp(second);
    await leaveOneWaiting(page, name);
    await second.evaluate(() => window.updateSyncBadge());
    await expect(second.locator('#syncBadge')).toHaveText('1');
    await setWorkerOnline(page, true);
    await Promise.all([page, second].map((p) => p.evaluate(() => window.syncWaitingWrites())));
    for (const p of [page, second]) {
      await expect(p.locator('#syncBadge')).toBeHidden();
      expect(await p.evaluate(() => PocketLogOutbox.failedCount())).toBe(0);
    }
    expect(await onServer(page, name)).toBe(1);
  });
});

// One pattern for every editor: message under the field, all of them at once,
// the first one focused, gone as soon as the field is corrected.
test('a refused save marks each invalid field and moves to the first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.openRecurringModal());
  await modalSettled(page, 'recurringModalOverlay');
  await page.evaluate(() => {
    window.setRecurringValidity('count');
    document.getElementById('recEditMaxOccurrences').value = '';
  });
  await page.evaluate(() => window.saveRecurringEdit());

  await overlayOpen(page, 'recurringModalOverlay');
  await expect(page.locator('#toastHost .toast.error')).toHaveCount(0);
  await expect(page.locator('#recEditName')).toBeFocused();
  for (const id of ['recEditName', 'recEditAmount', 'recCatSearch', 'recEditMaxOccurrences']) {
    await expect(page.locator(`#${id}`)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator(`#${id}`)).toHaveAttribute('aria-describedby', `${id}Error`);
    await expect(page.locator(`#${id}Error`)).not.toBeEmpty();
  }

  await page.fill('#recEditName', 'Rent');
  await expect(page.locator('#recEditNameError')).toBeHidden();
  await expect(page.locator('#recEditName')).not.toHaveAttribute('aria-invalid');
  await expect(page.locator('#recEditAmountError')).toBeVisible();
  await pickAnyCategory(page, 'recurring');
  await expect(page.locator('#recCatSearchError')).toBeHidden();

  // The next form opens without the old marks.
  await page.evaluate(() => window.closeRecurringModal({ force: true }));
  await page.evaluate(() => window.openRecurringModal());
  await expect(page.locator('#recurringModalOverlay .is-invalid')).toHaveCount(0);
});

test('a message near the bottom of a form is scrolled into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.evaluate(() => window.openGoalModal());
  await modalSettled(page, 'goalModalOverlay');
  await page.evaluate(() => window.saveGoalEdit());
  await expect(page.locator('#goalEditTargetError')).toBeInViewport({ ratio: 1 });
  const [msg, footer] = await Promise.all([
    page.locator('#goalEditTargetError').boundingBox(),
    page.locator('#goalModalOverlay .modal-footer').boundingBox(),
  ]);
  expect(msg.y + msg.height).toBeLessThanOrEqual(footer.y);
});

test('a tap beside a new API key does not take it away', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => window.openApiKeyModal());
  await page.fill('#apiKeyName', `Stray ${RUN}`);
  await page.click('#apiKeyFormOverlay .submit-btn');
  await overlayOpen(page, 'apiKeyCreatedOverlay');
  await modalSettled(page, 'apiKeyCreatedOverlay');
  await page.mouse.click(5, 5);
  await overlayOpen(page, 'apiKeyCreatedOverlay');
});

test('deleting a booking names it first', async ({ page }) => {
  const desc = `Named ${RUN}`;
  await page.click('.fab');
  await modalSettled(page, 'modalOverlay');
  await page.fill('#inputAmount', '12,34');
  await pickAnyCategory(page, 'transaction');
  await page.fill('#inputDesc', desc);
  await page.click('#submitBtn');
  await overlayClosed(page, 'modalOverlay');
  await page.locator('#transactionList .transaction', { hasText: desc }).click();
  await overlayOpen(page, 'modalOverlay');
  await page.click('#deleteBtn');
  await expect(dialog(page)).toContainText(desc);
  await expect(dialog(page)).toContainText('12,34');
  await page.click('.confirm-modal .confirm-yes');
  await overlayClosed(page, 'modalOverlay');
});
