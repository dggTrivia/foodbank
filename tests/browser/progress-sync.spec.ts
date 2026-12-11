import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const owner = '236995d1-e142-4686-a4a4-0c9d0f323219';
const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'test@example.com', app_metadata: {}, user_metadata: {} };
type Row = { id: string; owner_id: string; kind: string; revision: number; data: Record<string, unknown> };

async function attachAccount(context: BrowserContext, rows: Map<string, Row>) {
  await context.route('https://foodbank-test.supabase.co/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS' };
    const send = (status: number, json: unknown) => route.fulfill({ status, headers, json });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/auth/v1/token') {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),
        Buffer.from(JSON.stringify({ sub: owner, role: 'authenticated', exp })).toString('base64url'), 'fake'].join('.');
      return send(200, { access_token: token, refresh_token: 'stub-refresh', expires_in: 3600, expires_at: exp, token_type: 'bearer', user });
    }
    if (url.pathname === '/auth/v1/user') return send(200, { user });
    if (url.pathname !== '/rest/v1/foodbank_entries') return send(404, {});
    const matches = (row: Row) => [
      ['id', row.id], ['kind', row.kind], ['revision', row.revision],
      ['data->>scope', row.data.scope], ['data->>token', row.data.token],
    ].every(([key, value]) => !url.searchParams.has(String(key)) || url.searchParams.get(String(key)) === 'eq.' + value);
    if (request.method() === 'GET') return send(200, [...rows.values()].filter(matches));
    if (request.method() === 'POST') {
      const data = request.postDataJSON();
      const incoming: Row[] = Array.isArray(data) ? data : [data];
      if (incoming.some(row => rows.has(row.id))) return send(409, { code: '23505' });
      for (const row of incoming) rows.set(row.id, row);
      return send(201, url.searchParams.has('select') ? incoming : []);
    }
    if (request.method() === 'PATCH') {
      const target = [...rows.values()].find(matches);
      if (!target) return send(406, { code: 'PGRST116', details: 'The result contains 0 rows' });
      const updated = { ...target, ...request.postDataJSON() };
      rows.set(target.id, updated);
      return send(200, request.headers().accept?.includes('pgrst.object') ? updated : [updated]);
    }
    return send(405, {});
  });
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function signIn(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:5190/');
  await page.getByLabel('Email').fill('test@example.com');
  await page.getByLabel('Password').fill('synthetic-browser-test-password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Recipe book', exact: true })).toBeVisible();
  return page;
}

test('laptop and phone share cooking timers and checks, and resume the same shopping draft', async ({ browser }) => {
  const rows = new Map<string, Row>();
  const laptopContext = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await attachAccount(laptopContext, rows);
    await attachAccount(phoneContext, rows);
    const laptop = await signIn(laptopContext);
    await button(laptop, 'Add recipe').click();
    await laptop.getByRole('textbox', { name: /Codex import/ }).fill(JSON.stringify({
      title: 'Test soup', servings: 2, ingredients: ['2 onion', '500 ml stock'],
      steps: ['Chop the onion.', { text: 'Add stock and simmer.', minutes: 5 }],
    }));
    await button(laptop, 'Review import').click();
    await button(laptop, 'Save selected').click();
    await button(laptop, 'Start cooking').click();
    await laptop.getByText(/^Ingredient checklist/).click();
    await laptop.locator('.cook-checklist input').first().check();
    await laptop.getByRole('combobox', { name: 'Go to step' }).selectOption({ label: 'Step 2' });
    await button(laptop, 'Start 5 min timer').click();
    const deadline = await laptop.locator('[data-timer-end]').getAttribute('data-timer-end');
    await expect(laptop.locator('.progress-status')).toHaveText('Progress synced');

    const phone = await signIn(phoneContext);
    await button(phone, 'Resume cooking').click();
    await expect(phone.locator('#current-step')).toHaveText('Step 2 of 2');
    await expect(phone.locator('#cook-ready-count')).toHaveText('1 of 2 ready');
    await expect(phone.locator('[data-timer-end]')).toHaveAttribute('data-timer-end', deadline!);
    await button(phone, 'Stop').click();
    await button(phone, 'Back to recipe').click();
    await button(phone, 'Add to shop').click();
    await button(phone, 'Review ingredients').click();
    const onion = phone.locator('.need').filter({ hasText: 'Onion' });
    await onion.getByRole('checkbox', { name: 'Have enough' }).check();
    await expect(phone.locator('.progress-status')).toHaveText('Progress synced');

    await expect(laptop.locator('[data-timer-end]')).toHaveCount(0, { timeout: 10000 });
    await laptop.reload();
    await button(laptop, 'Resume cooking').click();
    await expect(laptop.locator('.cook-controls')).toBeVisible();
    await expect(laptop.locator('[data-timer-end]')).toHaveCount(0);
    await button(laptop, 'Shopping').click();
    await button(laptop, 'Resume shopping review').click();
    await expect(laptop.locator('.need').filter({ hasText: 'Onion' }).getByRole('checkbox', { name: 'Have enough' })).toBeChecked();
    await button(laptop, 'Create shopping list').click();
    await expect(laptop.getByRole('heading', { name: 'To buy' })).toBeVisible();
    await expect(laptop.locator('.progress-status')).toHaveText('Progress synced');
    await phone.reload();
    await button(phone, 'Shopping').click();
    await expect(button(phone, 'Resume shopping review')).toHaveCount(0);
    await expect(phone.getByRole('checkbox', { name: /^Stock/ })).toBeVisible();
    await button(phone, 'Recipes').click();
    await button(phone, 'Resume cooking').click();
    await button(phone, 'Log cooking').click();
    await button(phone, 'Save cooking entry').click();
    await expect(phone.getByRole('dialog')).not.toBeVisible();
    await expect(phone.locator('.progress-status')).toHaveText('Progress synced');
    await laptop.reload();
    await expect(button(laptop, 'Test soup')).toBeVisible();
    await expect(button(laptop, 'Resume cooking')).toHaveCount(0);
  } finally {
    await laptopContext.close();
    await phoneContext.close();
  }
});
