// The search panel: what it finds, what it says about the list, and which
// period a drill-down covers.
const { test, expect } = require('@playwright/test');
const { loginViaApi, bootIntoApp, gotoPanel, chooseCategory } = require('./helpers');

const RUN = Date.now();
const CAT = `FlowSearchCat ${RUN}`;
// Unique cents-level amount, so other specs' bookings can't match it.
const WHOLE = 700000 + (RUN % 90000);

let catId;

// This month: one expense and one income; two months back: one expense.
async function seed(page) {
  return page.evaluate(
    async ([cat, whole, run]) => {
      await I18N.setLocale('de-DE');
      const { id } = await api('POST', '/categories', {
        name: cat,
        icon: 'wallet',
        color: '#2f7d5b',
      });
      const p = (n) => String(n).padStart(2, '0');
      const day = (back) => {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - back);
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
      };
      for (const [desc, amount, type, back] of [
        ['now', `${whole}.40`, 'out', 0],
        ['pay', '10.00', 'in', 0],
        ['old', `${whole}.75`, 'out', 2],
      ]) {
        await api('POST', '/transactions', {
          desc: `${desc} ${run}`,
          amount,
          type,
          date: day(back),
          category_id: id,
          tags: [],
        });
      }
      await loadCategories();
      await loadAndRender();
      return id;
    },
    [CAT, WHOLE, RUN],
  );
}

test('finds amounts, sums the hits and names the period of a drill-down', async ({ page }) => {
  await loginViaApi(page.context());
  await bootIntoApp(page);
  await expect
    .poll(() =>
      page.evaluate(async () => (await api('GET', '/settings')).locale === I18N.getLocale()),
    )
    .toBe(true);
  catId = await seed(page);
  const rows = page.locator('#searchResultsList .transaction');
  const count = page.locator('#searchCount');

  // --- By amount: the whole number finds both, decimals narrow it down ---
  await page.fill('#searchInput', String(WHOLE));
  await expect(rows).toHaveCount(2);
  await expect(count).toContainText('2 Buchungen');
  await page.fill('#searchInput', `${WHOLE},7`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`old ${RUN}`);
  await expect(count).toContainText('1 Buchung');
  // A search covers everything, so there is no period to name.
  await expect(page.locator('#searchScope')).toBeHidden();
  await page.click('.fab');

  // --- From the category view: this month only, and it says so ---
  await gotoPanel(page, 'categories');
  await page.evaluate((id) => window.showTransactionsForCategory(id), catId);
  await expect(rows).toHaveCount(2);
  const month = await page.evaluate(
    () => `${appState.calendar.months[appState.view.month]} ${appState.view.year}`,
  );
  await expect(page.locator('#searchScope')).toHaveText(month);

  await page.click('#searchAllBtn');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('#searchScope')).toHaveText('Alle Monate');
  await expect(page.locator('#searchAllBtn')).toBeHidden();

  // --- The visible way into multi-select, next to the long press ---
  await page.click('#searchSelectBtn');
  await expect(page.locator('body')).toHaveClass(/selecting/);
  await rows.first().click();
  await expect(page.locator('#selectionCount')).toContainText('1');
  // "Change category" starts empty and says so instead of applying a guess.
  await page.evaluate(() => window.openBulkCategory());
  await expect(page.locator('#bulkCatSuggestions .is-chosen')).toHaveCount(0);
  await page.click('#bulkCatOverlay .submit-btn');
  await expect(page.locator('#bulkCatOverlay')).toHaveClass(/open/);
  await expect(page.locator('#bulkCatSearchError')).toBeVisible();
  await chooseCategory(page, 'bulk', CAT);
  await page.click('#bulkCatOverlay .submit-btn');
  await expect(page.locator('#bulkCatOverlay')).not.toHaveClass(/open/);
  await expect(page.locator('body')).not.toHaveClass(/selecting/);

  // --- Typing after a drill-down searches all bookings again ---
  await page.evaluate((id) => window.showTransactionsForCategory(id), catId);
  await expect(rows).toHaveCount(2);
  await page.fill('#searchInput', CAT);
  await expect(rows).toHaveCount(3);
});

test('a slow answer for all months does not land in the next drill-down', async ({ page }) => {
  await loginViaApi(page.context());
  await bootIntoApp(page);
  const ids = await page.evaluate(() => appState.ledger.categories.slice(0, 2).map((c) => c.id));
  const state = await page.evaluate(async ([a, b]) => {
    const real = window.api;
    let release;
    const held = new Promise((r) => (release = r));
    await showTransactionsForCategory(a);
    window.api = async (method, path, ...rest) => {
      if (path === '/transactions') await held;
      return real(method, path, ...rest);
    };
    const slow = searchAllMonths();
    await clearSearch();
    await showTransactionsForCategory(b);
    release();
    await slow;
    window.api = real;
    return { all: appState.ledger.all, scope: appState.nav.searchScope };
  }, ids);
  // Still the month: nothing wider was loaded behind its label.
  expect(state).toEqual({ all: null, scope: null });
});

test('"Select" sits beside the ledger title only', async ({ page }) => {
  await loginViaApi(page.context());
  await bootIntoApp(page);
  await gotoPanel(page, 'budgets');
  await expect(page.locator('#selectBtn')).toBeHidden();
  await gotoPanel(page, 'transactions');
  await expect(page.locator('#selectBtn')).toBeVisible();
  await page.click('#selectBtn');
  await expect(page.locator('.selection-bar')).toBeVisible();
});
