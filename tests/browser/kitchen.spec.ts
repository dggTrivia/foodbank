import { expect, test, type Page } from '@playwright/test';

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pasta = 'Tomato and garlic pasta';
const salad = 'Lemon chickpea salad';

async function examples(page: Page) {
  await page.goto('/');
  await btn(page, 'Try two examples').click();
  await btn(page, 'Save selected').click();
}

async function queue(page: Page, recipe: string) {
  await btn(page, recipe).click();
  await btn(page, 'Add to Up Next').click();
  await btn(page, 'Save to Up Next').click();
}

test('Up Next combines recipes and restores selected dishes and cupboard checks after reload', async ({ page }) => {
  await examples(page);
  await queue(page, pasta);
  await btn(page, 'Recipes').click();
  await queue(page, salad);
  await btn(page, 'Select all').click();
  await btn(page, 'Review selected (2)').click();
  const onion = page.locator('.need').filter({ has: page.getByText('Onion', { exact: false }) }).filter({ hasText: 'Onion 2' });
  await expect(onion).toHaveCount(1);
  await onion.getByRole('checkbox', { name: 'Have enough' }).check();
  const remaining = await page.locator('#buy-count').innerText();
  await page.reload();
  await btn(page, 'Shopping').click();
  await btn(page, 'Resume shopping review').click();
  await expect(onion.getByRole('checkbox', { name: 'Have enough' })).toBeChecked();
  await expect(page.locator('#buy-count')).toHaveText(remaining);
  await expect(page.locator('.shop-selection')).toHaveCount(2);
  const raised = page.locator('.shop-selection').filter({ hasText: pasta }).getByRole('spinbutton', { name: 'Portions' });
  await raised.fill('4');
  await raised.press('Tab');
  const recheck = page.locator('.need').filter({ hasText: 'Onion 3' }).getByRole('checkbox', { name: 'Have enough' });
  await expect(recheck).not.toBeChecked();
  await recheck.check();
  await btn(page, 'Create shopping list').click();
  await expect(page.getByRole('heading', { name: 'To buy' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Onion/ })).toHaveCount(0);
});

test('adding a recipe merges compatible quantities and keeps checked items', async ({ page }) => {
  await examples(page);
  await btn(page, pasta).click();
  await btn(page, 'Add to shop').click();
  await btn(page, 'Review ingredients').click();
  await btn(page, 'Create shopping list').click();
  await page.getByRole('checkbox', { name: /^Pasta / }).click();
  await btn(page, 'Add recipes').click();
  await page.getByRole('checkbox', { name: salad, exact: true }).check();
  await page.getByRole('dialog').getByRole('button', { name: 'Review ingredients' }).click();
  // Simulate an interrupted save only inside this synthetic test kitchen.
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    let writes = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'foodbank.local-preview.v1' && ++writes === 2) throw new Error('Test interrupted save');
      return write.call(this, key, value);
    };
  });
  await btn(page, 'Add to list').click();
  await expect(page.getByRole('heading', { name: 'Finish saving shopping list' })).toBeVisible();
  await page.reload();
  await btn(page, 'Shopping').click();
  await btn(page, 'Finish saving list').click();
  await btn(page, 'Finish saving').click();
  for (const name of ['Onion', 'Olive oil']) {
    const row = page.locator('.shopping-items li').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(pasta);
    await expect(row).toContainText(salad);
  }
  await expect(page.locator('.bought-list')).toContainText('Picked up (1)');
  await expect(page.locator('.shopping-items li').filter({ has: page.getByText('Onion', { exact: true }) }).locator('.grocery-qty')).toHaveText('2');
  await expect(page.locator('.shopping-items li').filter({ has: page.getByText('Chickpeas', { exact: true }) }).locator('.grocery-qty')).toHaveText('1 can');
});

test('scaled cook resumes on the same instruction and timer after a step moves', async ({ page }) => {
  await examples(page);
  await btn(page, pasta).click();
  const portions = page.getByRole('spinbutton', { name: 'Portions' });
  await portions.fill('4');
  await portions.press('Tab');
  await btn(page, 'Start cooking').click();
  await expect(page.locator('.step-amounts')).toContainText('400 g');
  await page.getByText(/^Ingredient checklist/).click();
  await page.locator('.cook-checklist input').first().check();
  await page.getByRole('combobox', { name: 'Go to step' }).selectOption({ label: 'Step 3' });
  await expect(page.locator('#current-step')).toBeFocused();
  await btn(page, 'Start 15 min timer').click();
  const deadline = await page.locator('[data-timer-end]').getAttribute('data-timer-end');
  await btn(page, 'Back to recipe').click();
  await btn(page, 'Edit instructions').click();
  const timed = page.locator('.step-editor-card').nth(2);
  await timed.locator('summary').click();
  await timed.getByRole('button', { name: 'Move up' }).click();
  await btn(page, 'Save instructions').click();
  await page.reload();
  await btn(page, 'Resume cooking').click();
  await expect(page.locator('#current-step')).toHaveText('Step 2 of 3');
  await expect(page.locator('.cook-instruction')).toContainText('Simmer for 15 minutes');
  await expect(page.locator('#cook-ready-count')).toHaveText('1 of 5 ready');
  await expect(page.locator('#timers')).toContainText('Step 2 timer');
  await expect(page.locator('[data-timer-end]')).toHaveAttribute('data-timer-end', deadline!);
});

test('import preview flags missing details and cooking notes can be pinned once', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await btn(page, 'Add recipe').click();
  await page.getByRole('textbox', { name: /Codex import/ }).fill(JSON.stringify({
    title: 'Audit soup', ingredients: ['Some salt'], steps: ['Taste the soup.'],
  }));
  await btn(page, 'Review import').click();
  const issues = page.getByRole('list', { name: 'Items to review' });
  await expect(issues).toContainText('Missing portions');
  await expect(issues).toContainText('1 ingredient without a measured amount');
  await expect(issues).toContainText('1 step without confirmed ingredient links');
  await btn(page, 'Save selected').click();
  await btn(page, 'Log cooking').click();
  await page.getByRole('textbox', { name: 'Notes for next time' }).fill('Add lemon at the end.');
  await page.getByRole('combobox', { name: 'Rating' }).selectOption('4.5');
  await btn(page, 'Save cooking entry').click();
  await btn(page, 'Pin to recipe notes').click();
  await btn(page, 'Pin to recipe notes').click();
  await expect(page.locator('.recipe-notes p')).toHaveText('Add lemon at the end.');
  await btn(page, 'Start cooking').click();
  await expect(page.locator('.cook-notes')).toContainText('Add lemon at the end.');
});

test('a kitchen backup previews and restores shopping and recipe links', async ({ page, browser }) => {
  await examples(page);
  await queue(page, pasta);
  await btn(page, 'Select all').click();
  await btn(page, 'Review selected (1)').click();
  await btn(page, 'Create shopping list').click();
  await btn(page, 'Recipes').click();
  await btn(page, salad).click();
  await btn(page, 'New version').click();
  await page.getByRole('textbox', { name: 'Version name' }).fill('Extra lemon');
  await btn(page, 'Save recipe').click();
  await btn(page, 'Log cooking').click();
  await page.getByRole('combobox', { name: 'Rating' }).selectOption('4.5');
  await btn(page, 'Save cooking entry').click();
  await btn(page, 'Export kitchen').click();
  const download = page.waitForEvent('download');
  await btn(page, 'Download JSON').click();
  const file = await (await download).path();
  const context = await browser.newContext();
  try {
    const restored = await context.newPage();
    await restored.goto(page.url());
    const preview = async () => {
      await btn(restored, 'Restore backup').click();
      await restored.getByLabel('FoodBank JSON backup').setInputFiles(file);
      await btn(restored, 'Preview restore').click();
    };
    await preview();
    await expect(restored.getByRole('dialog')).toContainText('Shopping lists 1');
    await btn(restored, 'Restore entries').click();
    await expect(btn(restored, pasta)).toBeVisible();
    await btn(restored, salad).click();
    await expect(restored.getByRole('combobox', { name: 'Version' }).getByRole('option', { name: 'Extra lemon' })).toBeAttached();
    await expect(restored.getByRole('img', { name: '4.5 out of 5 stars' })).toBeVisible();
    await btn(restored, 'Planner').click();
    await expect(btn(restored, pasta)).toBeVisible();
    await btn(restored, 'Shopping').click();
    await expect(restored.getByRole('checkbox', { name: /^Olive oil/ })).toBeVisible();
    await preview();
    await expect(restored.getByRole('dialog')).toContainText('0 to add');
  } finally { await context.close(); }
});

test('prep reminders appear before starting and stay available during a cook', async ({ page }) => {
  await page.goto('/');
  await btn(page, 'Add recipe').click();
  await page.getByRole('textbox', { name: /Codex import/ }).fill(JSON.stringify({
    title: 'Prep test pasta', servings: 2, ingredients: ['20 g butter, softened'],
    steps: ['Marinate the chicken overnight.', 'Reserve 1/2 cup of pasta water before draining.'],
  }));
  await btn(page, 'Review import').click();
  await btn(page, 'Save selected').click();
  await expect(page.locator('.recipe-prep')).toContainText('butter, softened');
  await btn(page, 'Start cooking').click();
  const dialog = page.getByRole('dialog', { name: 'Before you start' });
  await expect(dialog).toContainText('Make ahead · Step 1');
  await expect(dialog).toContainText('During cooking · Step 2');
  await expect(dialog).toContainText('Reserve 1/2 cup of pasta water');
  await btn(page, 'Cancel').click();
  await expect(page.locator('.cooking')).toHaveCount(0);
  await btn(page, 'Start cooking').click();
  await btn(page, 'Start cooking now').click();
  await expect(page.locator('#current-step')).toHaveText('Step 1 of 2');
  await page.getByText('Prep reminders', { exact: true }).click();
  await expect(page.locator('.cook-prep')).toContainText('Reserve 1/2 cup');
  await btn(page, 'Back to recipe').click();
  await btn(page, 'Resume cooking').click();
  await expect(dialog).toHaveCount(0);
  await btn(page, 'Back to recipe').click();
  await btn(page, 'Add to Up Next').click();
  const cookDate = page.getByLabel('Cook date (optional)');
  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  });
  await cookDate.fill(tomorrow);
  await btn(page, 'Save to Up Next').click();
  const card = page.locator('.queue-dish');
  await expect(card.getByText('Tonight', { exact: true })).toBeVisible();
  await expect(card.getByText('Marinate the chicken overnight.', { exact: true })).toBeVisible();
  await card.getByText('Other prep reminders', { exact: true }).click();
  await expect(card.getByText(/Reserve 1\/2 cup/)).toBeVisible();
});

test('shopping groups remaining groceries by aisle and copies only what is left', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await btn(page, 'Shopping').click();
  const add = page.getByRole('combobox', { name: 'Grocery item' });
  for (const name of ['2 onions', '1 litre milk', 'Olive oil']) {
    await add.fill(name);
    await btn(page, 'Add item').click();
    await expect(add).toHaveValue('');
  }
  await expect(page.locator('.shop-aisle h3')).toHaveText(['Produce', 'Dairy & eggs', 'Seasonings & condiments']);
  await page.getByRole('checkbox', { name: /^Olive oil$/i }).click();
  await expect(page.locator('.bought-list')).toContainText('Picked up (1)');
  await btn(page, 'Copy list').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/Produce\r?\n- 2 onion/i);
  expect(copied).toContain('Dairy & eggs');
  expect(copied).not.toMatch(/olive oil/i);
  await page.getByRole('checkbox', { name: /^milk$/i }).click();
  await btn(page, 'Undo').click();
  await expect(page.getByRole('checkbox', { name: /^milk$/i })).toBeFocused();
});

test('ingredient filters add up and can be removed one at a time', async ({ page }) => {
  await examples(page);
  await page.getByText('More filters', { exact: true }).click();
  const ingredient = page.getByRole('combobox', { name: 'Uses ingredients' });
  await ingredient.fill('chickpeas');
  await page.getByRole('option', { name: /^chickpeas Grains/i }).click();
  await expect(btn(page, salad)).toBeVisible();
  await expect(btn(page, pasta)).toHaveCount(0);
  await ingredient.fill('garlic');
  await ingredient.press('Enter');
  await expect(btn(page, 'Remove ingredient filter: garlic')).toBeVisible();
  await expect(btn(page, salad)).toHaveCount(0);
  await btn(page, 'Remove ingredient filter: garlic').click();
  await expect(btn(page, salad)).toBeVisible();
});

test('what can I cook uses staples and temporary checks with exact missing ingredient counts', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await examples(page);
  await btn(page, 'Staples').click();
  await btn(page, 'Add staple').click();
  await page.getByRole('combobox', { name: 'Ingredient' }).fill('olive oil');
  await btn(page, 'Save staple').click();
  await btn(page, 'Recipes').click();
  await btn(page, 'What can I cook?').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const extra = page.getByRole('combobox', { name: 'On hand today' });
  for (const item of ['onion', 'garlic', 'pasta']) {
    await extra.fill(item);
    await extra.press('Enter');
  }
  const pastaCard = page.locator('.recipe-row').filter({ has: btn(page, pasta) });
  await expect(pastaCard).toContainText('Check 1 · crushed tomatoes');
  await expect(btn(page, salad)).toHaveCount(0);
  const count = page.getByRole('combobox', { name: 'Ingredients to check' });
  await count.selectOption('2');
  await expect(pastaCard).toHaveCount(0);
  await btn(page, 'Remove on hand: garlic').click();
  await expect(pastaCard).toContainText('Check 2');
  await count.selectOption('up-to-2');
  await btn(page, 'I have garlic').click();
  await btn(page, 'I have crushed tomatoes').click();
  await count.selectOption('0');
  await expect(pastaCard).toContainText('Ingredients covered');
  await btn(page, 'Staples').click();
  await expect(page.locator('.shopping-items li')).toHaveCount(1);
});

test('private links reopen a saved version and switching dishes preserves steps and timers', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    // A slow platform wake-lock request must leave cooking controls usable.
    Object.defineProperty(navigator, 'wakeLock', { value: { request: () => new Promise(() => {}) } });
  });
  await examples(page);
  await btn(page, pasta).click();
  await btn(page, 'New version').click();
  await page.getByRole('textbox', { name: 'Version name' }).fill('Pasta batch');
  await btn(page, 'Save recipe').click();
  await btn(page, 'Copy recipe link').click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await btn(page, 'Recipes').click();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: pasta })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Version' }).locator('option:checked')).toHaveText('Pasta batch');
  await btn(page, 'Start cooking').click();
  await page.getByRole('combobox', { name: 'Go to step' }).selectOption({ label: 'Step 3' });
  await btn(page, 'Start 15 min timer').click();
  const end = await page.locator('[data-timer-end]').getAttribute('data-timer-end');
  await btn(page, 'Recipes').click();
  await btn(page, salad).click();
  await btn(page, 'Start cooking').click();
  await btn(page, 'Switch dish').click();
  await btn(page, 'Resume ' + pasta).click();
  await expect(page.getByRole('heading', { name: pasta })).toBeVisible();
  await expect(page.locator('#current-step')).toHaveText('Step 3 of 3');
  await expect(page.locator('[data-timer-end]')).toHaveAttribute('data-timer-end', end!);
  await btn(page, 'Recipes').click();
  await btn(page, 'All cooks').click();
  await expect(btn(page, 'Resume ' + salad)).toBeVisible();
});
