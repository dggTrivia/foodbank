import test from 'node:test';
import assert from 'node:assert/strict';
import { ProgressSync, type ProgressRemote, type ProgressRow, type ProgressValue } from '../src/progress-sync.ts';

function fixture() {
  const rows = new Map<string, ProgressRow>();
  let rejectResponse = false;
  const remote: ProgressRemote = {
    async read() { return [...rows.values()]; },
    async write(row, base) {
      if ((rows.get(row.key)?.token ?? null) !== base) return false;
      rows.set(row.key, row);
      if (rejectResponse) { rejectResponse = false; throw new Error('Response was lost'); }
      return true;
    },
  };
  function device(existing: Map<string, ProgressValue> = new Map(), saved = new Map<string, string>()) {
    const updates = new Map<string, { value: ProgressValue; conflict: boolean }>();
    const cache = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } as Storage;
    const sync = new ProgressSync(remote, 'test', cache, existing, (key, value, conflict) => updates.set(key, { value, conflict }), () => {});
    return { updates, sync, saved };
  }
  return { rows, device, loseNextResponse: () => { rejectResponse = true; } };
}

test('progress sync shares sessions independently and keeps a remote draft from being overwritten by stale edits', async () => {
  const { device, rows } = fixture();
  const laptop = device(new Map([['cook:pasta', 'step 1']]));
  await laptop.sync.sync();
  const phone = device();
  await phone.sync.sync();
  assert.equal(phone.updates.get('cook:pasta')?.value, 'step 1');
  laptop.sync.set('cook:pasta', 'step 2');
  phone.sync.set('shopping', 'onion checked');
  await laptop.sync.sync();
  phone.sync.set('cook:pasta', 'stale step');
  await phone.sync.sync();
  assert.deepEqual(phone.updates.get('cook:pasta'), { value: 'step 2', conflict: true });
  assert.equal(rows.get('cook:pasta')?.value, 'step 2');
  assert.equal(rows.get('shopping')?.value, 'onion checked');
});

test('a lost response and reload preserve the most recent edit, and completed sessions stay cleared', async () => {
  const { device, rows, loseNextResponse } = fixture();
  const laptop = device();
  laptop.sync.set('cook:pasta', 'step 2');
  loseNextResponse();
  await laptop.sync.sync();
  laptop.sync.set('cook:pasta', 'step 3');
  const reloaded = device(new Map(), laptop.saved);
  await reloaded.sync.sync();
  assert.equal(rows.get('cook:pasta')?.value, 'step 3');
  assert.equal(reloaded.sync.hasPending('cook:pasta'), false);
  reloaded.sync.set('cook:pasta', null);
  await reloaded.sync.sync();
  const oldDevice = device(new Map([['cook:pasta', 'older offline session']]));
  await oldDevice.sync.sync();
  assert.deepEqual(oldDevice.updates.get('cook:pasta'), { value: null, conflict: false });
  assert.equal(rows.get('cook:pasta')?.value, null);
});
