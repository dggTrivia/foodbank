import { sourceKey, type Entry, type Recipe, type Selection } from './model.ts';
import { foodKey } from './quantities.ts';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string';
const bool = (value: unknown): value is boolean => typeof value === 'boolean';
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const numberOrNull = (value: unknown) => value === null || amount(value);
const optional = (check: (value: unknown) => boolean, value: unknown) => value === undefined || check(value);
const array = (check: (value: unknown) => boolean, value: unknown): value is unknown[] => Array.isArray(value) && value.every(check);
const identifier = (value: unknown): value is string => string(value) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const date = (value: unknown) => string(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
const nonempty = (value: unknown) => string(value) && !!value.trim();
const selected = (value: unknown) => record(value) && identifier(value.recipeId) && nonempty(value.versionId) && numberOrNull(value.servings);
const ingredient = (value: unknown) => record(value) && nonempty(value.name) && numberOrNull(value.amount) && string(value.unit)
  && optional(string, value.note) && optional(string, value.raw) && optional(bool, value.optional);
const use = (value: unknown) => record(value) && amount(value.ingredient) && Number.isInteger(value.ingredient)
  && optional(fraction => amount(fraction) && fraction > 0 && fraction <= 1, value.fraction);
const step = (value: unknown) => record(value) && string(value.text) && optional(nonempty, value.id) && optional(string, value.section)
  && optional(amount, value.minutes) && optional(uses => array(use, uses), value.uses);
const version = (value: unknown) => record(value) && nonempty(value.id) && nonempty(value.name) && numberOrNull(value.servings)
  && numberOrNull(value.prep) && numberOrNull(value.cook) && numberOrNull(value.total)
  && array(ingredient, value.ingredients) && array(step, value.steps);
const log = (value: unknown) => record(value) && date(value.date) && string(value.version) && numberOrNull(value.servings)
  && string(value.note) && optional(identifier, value.id) && optional(identifier, value.queueId)
  && optional(score => amount(score) && score >= 0.5 && score <= 5 && Number.isInteger(score * 2), value.rating);
const dish = (value: unknown) => record(value) && identifier(value.id) && selected(value.selection)
  && (value.date === '' || date(value.date)) && string(value.note);

function validEntry(value: unknown): value is Entry {
  if (!record(value) || !identifier(value.id) || !record(value.data)) return false;
  const d = value.data;
  switch (value.kind) {
    case 'recipe': return nonempty(d.title) && string(d.source) && string(d.sourceKey) && array(string, d.tags)
      && bool(d.favorite) && bool(d.shortlist) && string(d.preferred) && array(version, d.versions) && d.versions.length > 0
      && array(log, d.history) && optional(string, d.notes) && optional(string, d.image) && optional(string, d.video);
    case 'staple': return nonempty(d.name) && ['Low', 'Medium', 'Plenty'].includes(String(d.status));
    case 'plan': return 'queue' in d ? array(dish, d.queue) : date(d.date) && selected(d.selection) && bool(d.weeklyTry) && string(d.note);
    case 'trip': return nonempty(d.title) && date(d.date) && optional(date, d.finished)
      && optional(string, d.created) && array(selected, d.selections);
    case 'item': return nonempty(d.name) && identifier(d.shopId) && string(d.quantity) && array(string, d.sources) && bool(d.checked)
      && optional(measure => measure === null || (record(measure) && amount(measure.amount) && string(measure.unit) && string(measure.family)
        && optional(bool, measure.approximate)), d.measure) && optional(batches => array(identifier, batches), d.shoppingBatches);
    default: return false;
  }
}

export function readBackup(input: string): Entry[] {
  let value: unknown;
  try { value = JSON.parse(input.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Choose a valid FoodBank JSON backup.'); }
  if (!record(value) || value.format !== 'foodbank-backup-v1' || !Array.isArray(value.entries)) {
    throw new Error('Choose a backup created by Export kitchen.');
  }
  const ids = new Set<string>();
  for (const [index, row] of value.entries.entries()) {
    if (!validEntry(row) || ids.has(row.id)) throw new Error('Backup entry ' + (index + 1) + ' is incomplete or repeated.');
    ids.add(row.id);
  }
  return value.entries as Entry[];
}

async function restoreId(owner: string, id: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('foodbank.restore.v1:' + owner + ':' + id)));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function planRestore(incoming: Entry[], current: Entry[], queueKey: string) {
  const entries: Entry[] = [];
  const ids = new Map(current.map(row => [row.id, row]));
  const recipes = new Map<string, Entry<'recipe'>>();
  const trips = new Map<string, string>();
  const sources = new Map(current.flatMap(row => row.kind === 'recipe' && row.data.sourceKey ? [[row.data.sourceKey, row] as const] : []));
  const staples = new Set(current.flatMap(row => row.kind === 'staple' ? [foodKey(row.data.name)] : []));
  const remapped = new Map(await Promise.all(incoming.map(async row => [row.id, await restoreId(queueKey, row.id)] as const)));
  const find = (row: Entry) => ids.get(row.id) ?? ids.get(remapped.get(row.id)!);
  const make = <T extends Entry>(row: T, data: T['data'], id = remapped.get(row.id)!) => ({ ...row, id, data, revision: 0 }) as T;
  const fixSelection = (pick: Selection) => {
    const recipe = recipes.get(pick.recipeId);
    return recipe?.data.versions.some(version => version.id === pick.versionId) ? { ...pick, recipeId: recipe.id } : undefined;
  };
  let skippedLinks = 0;
  for (const row of incoming) {
    if (row.kind !== 'recipe') continue;
    const key = sourceKey(row.data.source);
    const same = find(row);
    const known = same?.kind === 'recipe' ? same : sources.get(key);
    if (known) { recipes.set(row.id, known); continue; }
    const data: Recipe = { ...row.data, sourceKey: key };
    const entry = make(row, data);
    recipes.set(row.id, entry);
    if (key) sources.set(key, entry);
    entries.push(entry);
  }
  for (const row of incoming) {
    if (row.kind !== 'trip') continue;
    const known = find(row);
    if (known?.kind === 'trip') { trips.set(row.id, known.id); continue; }
    const selections = row.data.selections.flatMap(pick => fixSelection(pick) ?? []);
    skippedLinks += row.data.selections.length - selections.length;
    const entry = make(row, { ...row.data, selections });
    trips.set(row.id, entry.id);
    entries.push(entry);
  }
  for (const row of incoming) {
    if (row.kind === 'recipe' || row.kind === 'trip' || find(row)) continue;
    if (row.kind === 'staple') {
      const key = foodKey(row.data.name);
      if (!staples.has(key)) { entries.push(make(row, row.data)); staples.add(key); }
    } else if (row.kind === 'item') {
      const shopId = trips.get(row.data.shopId);
      if (shopId) entries.push(make(row, { ...row.data, shopId }));
    } else if ('queue' in row.data) {
      if (ids.has(queueKey) || entries.some(entry => entry.id === queueKey)) continue;
      const queue = row.data.queue.flatMap(dish => {
        const selection = fixSelection(dish.selection);
        return selection ? [{ ...dish, selection }] : [];
      });
      skippedLinks += row.data.queue.length - queue.length;
      entries.push(make(row, { queue }, queueKey));
    } else {
      const selection = fixSelection(row.data.selection);
      if (selection) entries.push(make(row, { ...row.data, selection }));
    }
  }
  return { entries, skipped: incoming.length - entries.length, skippedLinks };
}
