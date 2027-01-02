// Budget lifecycle against a running PocketLog build.
//
// Pins the 1:1 category↔budget contract end-to-end: consumption is derived
// from the linked category's expenses (never stored), a category that already
// carries a budget is no longer offered when creating the next one (the 409
// itself lives in the backend suite), the category cannot be deleted while the
// budget references it, and deleting the budget leaves the bookings untouched.
const { test, expect } = require('@playwright/test');
const {
  loginViaApi,
  bootIntoApp,
  expectNoRawKeys,
  gotoPanel,
  catChooserOffers,
  chooseCategory,
  chosenCategoryId,
} = require('./helpers');

const RUN = Date.now();
const CAT = `FlowBudgetCat ${RUN}`;
const TX_DESC = `FlowBudgetTx ${RUN}`;

test('budget usage, category conflicts and delete protection', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await loginViaApi(page.context());
  await bootIntoApp(page);

  // --- A dedicated category, so the usage math sees only this run ---
  await page.evaluate(() => window.openCatModal());
  await expect(page.locator('#catModalOverlay')).toHaveClass(/open/);
  await page.fill('#catEditName', CAT);
  await page.evaluate(() => window.saveCategoryEdit());
  await expect(page.locator('#catModalOverlay')).not.toHaveClass(/open/);

  // --- Budget on that category: 100 per month ---
  await page.evaluate(() => window.openBudgetModal());
  await expect(page.locator('#budgetModalOverlay')).toHaveClass(/open/);
  await chooseCategory(page, 'budget', CAT);
  await page.fill('#budgetEditAmount', '100');
  await page.selectOption('#budgetEditFrequency', 'monthly');
  await page.evaluate(() => window.saveBudgetEdit());
  await expect(page.locator('#budgetModalOverlay')).not.toHaveClass(/open/);

  await gotoPanel(page, 'budgets');
  const card = page.locator('#budgetsViewList .budget-card', { hasText: CAT });
  await expect(card).toBeVisible();
  await expectNoRawKeys(page, 'budgets view');

  // --- An expense booking in the category drives the derived usage:
  //     25 of 100 → the card shows 25 % ---
  await gotoPanel(page, 'transactions');
  await page.click('.fab');
  await expect(page.locator('#modalOverlay')).toHaveClass(/open/);
  await page.evaluate(() => window.setType('out'));
  await page.fill('#inputAmount', '25');
  await page.fill('#inputDesc', TX_DESC);
  await chooseCategory(page, 'transaction', CAT);
  await page.click('#submitBtn');
  await expect(page.locator('#modalOverlay')).not.toHaveClass(/open/);

  await gotoPanel(page, 'budgets');
  await expect(card).toContainText('25%');

  // --- From 80 % the card warns in words and moves up; over the limit it
  //     leads the list. Its receipt button lists the period's bookings. ---
  const setLimit = (amount) =>
    page.evaluate(
      async ([name, value]) => {
        const cat = appState.ledger.categories.find((c) => c.name === name);
        const b = appState.budgets.list.find((x) => x.category_id === cat.id);
        await api('PUT', `/budgets/${b.id}`, {
          category_id: cat.id,
          amount: value,
          frequency: 'monthly',
        });
        await loadBudgets();
        await renderBudgetsView();
      },
      [CAT, amount],
    );
  await setLimit('30.00');
  await expect(card).toHaveClass(/near/);
  await setLimit('0.10');
  await expect(card).toHaveClass(/over/);
  await expect(page.locator('#budgetsViewList .budget-card').first()).toContainText(CAT);
  await setLimit('100.00');

  await card.locator('.cat-view-list').click();
  await expect(page.locator('#budgetModalOverlay')).not.toHaveClass(/open/);
  await expect(page.locator('#searchResultsList .transaction')).toHaveCount(1);
  await expect(page.locator('#searchResultsList')).toContainText(TX_DESC);
  await expect(page.locator('#searchScope')).toBeVisible();
  await page.click('.fab'); // ✕ returns to the budgets
  await expect(page.locator('#panel-budgets')).toHaveClass(/active/);

  // --- 1:1 contract, enforced before the user can act on it: a fresh create
  //     picker no longer lists the category that already carries a budget, so
  //     the conflict cannot be built in the first place. The 409 behind it
  //     stays pinned in the backend suite (test_budgets.py); the category
  //     turning up here again would mean the picker went back to offering an
  //     option that can only fail on Save. ---
  await page.evaluate(() => window.openBudgetModal());
  await expect(page.locator('#budgetModalOverlay')).toHaveClass(/open/);
  expect(await catChooserOffers(page, 'budget', CAT)).toBe(false);
  await page.evaluate(() => window.closeBudgetModal());

  // --- …while editing that same budget keeps its own category listed and
  //     selected, or the form could not round-trip its own record. ---
  await page.evaluate((name) => {
    const cat = appState.ledger.categories.find((c) => c.name === name);
    const budget = appState.budgets.list.find((b) => b.category_id === cat.id);
    window.openBudgetModal(budget.id);
  }, CAT);
  await expect(page.locator('#budgetModalOverlay')).toHaveClass(/open/);
  expect(await catChooserOffers(page, 'budget', CAT)).toBe(true);
  expect(await chosenCategoryId(page, 'budget')).toBe(
    await page.evaluate((name) => appState.ledger.categories.find((c) => c.name === name).id, CAT),
  );
  await page.evaluate(() => window.closeBudgetModal());

  // --- Delete protection: the category is blocked while the budget (and the
  //     booking) reference it ---
  await page.evaluate((name) => {
    const cat = appState.ledger.categories.find((c) => c.name === name);
    window.openCatModal(cat.id);
  }, CAT);
  await expect(page.locator('#catModalOverlay')).toHaveClass(/open/);
  await page.click('#catDeleteBtn');
  await page.click('.confirm-yes');
  await expect(page.locator('#toastHost .toast.error').last()).toBeVisible();
  await page.evaluate(() => window.closeCatModal());
  await expect
    .poll(() =>
      page.evaluate((name) => appState.ledger.categories.some((c) => c.name === name), CAT),
    )
    .toBe(true);

  // --- Deleting the budget keeps the bookings ---
  await page.evaluate((name) => {
    const cat = appState.ledger.categories.find((c) => c.name === name);
    const budget = appState.budgets.list.find((b) => b.category_id === cat.id);
    window.openBudgetModal(budget.id);
  }, CAT);
  await expect(page.locator('#budgetModalOverlay')).toHaveClass(/open/);
  await page.click('#budgetDeleteBtn');
  await page.click('.confirm-yes');
  await expect(page.locator('#budgetModalOverlay')).not.toHaveClass(/open/);
  await expect(page.locator('#budgetsViewList .budget-card', { hasText: CAT })).toHaveCount(0);

  await page.evaluate((q) => window.onSearch(q), TX_DESC.toLowerCase());
  await expect(page.locator('#searchResultsList')).toContainText(TX_DESC);

  expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
});
