// What an editor tells you: closing asks before it throws input away, a
// refused write names the right object without technical text, and a rule
// says what saving it will book.
const { test, expect } = require('@playwright/test');
const { loginViaApi, bootIntoApp, gotoPanel, modalSettled } = require('./helpers');

const RUN = Date.now();

const overlayOpen = (page, id) => expect(page.locator(`#${id}`)).toHaveClass(/open/);
const overlayClosed = (page, id) => expect(page.locator(`#${id}`)).not.toHaveClass(/open/);
const dialog = (page) => page.locator('.confirm-modal');

test.beforeEach(async ({ page }) => {
  await loginViaApi(page.context());
  await bootIntoApp(page);
  // The assertions below read German copy; the shared account may not be.
  await page.evaluate(() => I18N.setLocale('de-DE'));
});

const EDITORS = [
  ['openModal', 'modalOverlay', '#inputDesc', 'x'],
  ['openGoalModal', 'goalModalOverlay', '#goalEditTarget', '100'],
  ['openBudgetModal', 'budgetModalOverlay', '#budgetEditAmount', '100'],
  ['openRecurringModal', 'recurringModalOverlay', '#recEditName', 'Rent'],
  ['openCatModal', 'catModalOverlay', '#catEditName', 'Hobby'],
  ['openTagModal', 'tagModalOverlay', '#tagEditName', 'gift'],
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

test('offline: a new rule shows at once and the header stops claiming "saved"', async ({
  page,
  context,
}) => {
  const name = `Offline ${RUN}`;
  await gotoPanel(page, 'recurring');
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const dot = page.locator('#syncDot');
  await expect(dot).not.toHaveClass(/offline/);

  await context.setOffline(true);
  await expect(dot).toHaveClass(/offline/);

  await page.evaluate(() => window.openRecurringModal());
  await page.fill('#recEditName', name);
  await page.fill('#recEditAmount', '7');
  await page.evaluate(() => window.saveRecurringEdit());
  await overlayClosed(page, 'recurringModalOverlay');
  await expect(page.locator('#toastHost')).toContainText('Offline gespeichert.');
  const card = page.locator('.recurring-card', { hasText: name });
  await expect(card).toContainText('Nächste: ');
  await expect(page.locator('#syncBadge')).toHaveText('1');

  await context.setOffline(false);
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
