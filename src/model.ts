import type { ProgressRow } from './progress-sync.ts';

export type Ingredient = { name: string; amount: number | null; unit: string; note?: string; optional?: boolean; raw?: string };
export type Step = { id?: string; text: string; section?: string; minutes?: number; uses?: { ingredient: number; fraction?: number }[] };
export type Version = {
  id: string; name: string; servings: number | null;
  prep: number | null; cook: number | null; total: number | null;
  ingredients: Ingredient[]; steps: Step[];
};
export type CookNote = { id?: string; date: string; version: string; servings: number | null; note: string; queueId?: string; rating?: number };
export type Recipe = {
  title: string; source: string; sourceKey: string; tags: string[]; image?: string; video?: string; notes?: string;
  favorite: boolean; shortlist: boolean; preferred: string;
  versions: Version[]; history: CookNote[];
};
export type Staple = { name: string; status: 'Low' | 'Medium' | 'Plenty' };
export type Selection = { recipeId: string; versionId: string; servings: number | null };
export type ScheduledPlan = { date: string; selection: Selection; weeklyTry: boolean; note: string };
export type QueuedDish = { id: string; selection: Selection; date: string; note: string };
export type Plan = ScheduledPlan | { queue: QueuedDish[] } | ProgressRow;
export const queueLimit = 10;
export type ShoppingItem = {
  name: string; quantity: string; sources: string[]; checked: boolean; shopId: string;
  measure?: { amount: number; unit: string; family: string; approximate?: boolean } | null;
  shoppingBatches?: string[];
};
export type ShoppingTrip = { title: string; date: string; selections: Selection[]; finished?: string; created?: string };

export type Data = { recipe: Recipe; staple: Staple; plan: Plan; trip: ShoppingTrip; item: ShoppingItem };
export type Kind = keyof Data;
export type Entry<K extends Kind = Kind> = K extends Kind
  ? { id: string; kind: K; data: Data[K]; revision: number }
  : never;

export async function stableEntryId(namespace: string, owner: string, key: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(namespace + ':' + owner + ':' + key)));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function labelKey(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function tagsFrom(values: string[], limit = 48) {
  const result = new Map<string, string>();
  for (const value of values) {
    const tag = value.trim().replace(/\s+/g, ' ');
    if (tag && !result.has(labelKey(tag))) result.set(labelKey(tag), tag);
  }
  return [...result.values()].slice(0, limit);
}

export function safeLink(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function youtubeLink(value: string) {
  const safe = safeLink(value);
  if (!safe) return '';
  const url = new URL(safe);
  const host = url.hostname.replace(/^www\./, '');
  const [route, pathId] = url.pathname.split('/').slice(1);
  const id = host === 'youtu.be' ? route
    : ['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)
      ? route === 'watch' ? url.searchParams.get('v') : ['embed', 'shorts', 'live'].includes(route) ? pathId : null
      : null;
  if (!id || !/^[\w-]{11}$/.test(id)) return '';
  const start = url.searchParams.get('t') ?? url.searchParams.get('start');
  return 'https://www.youtube.com/watch?v=' + id + (start && /^\d+(?:s)?$/.test(start) ? '&t=' + start : '');
}

export function sourceKey(value: string) {
  const safe = safeLink(value);
  if (!safe) return '';
  const url = new URL(safe);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|ref)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.host.replace(/^www\./, '').toLowerCase() + (url.pathname.replace(/\/+$/, '') || '/') + url.search;
}

export function findVersion(recipe: Recipe, id?: string) {
  return recipe.versions.find(version => version.id === (id ?? recipe.preferred)) ?? recipe.versions[0];
}

export function blankVersion(): Version {
  return { id: crypto.randomUUID(), name: 'Original', servings: null, prep: null, cook: null, total: null, ingredients: [], steps: [] };
}

export function totalTime(v: Version) {
  if (v.total !== null) return v.total;
  return v.prep !== null && v.cook !== null ? v.prep + v.cook : null;
}

export function dateKey(date = new Date()) {
  const year = date.getFullYear();
  return [year, date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function shiftDate(key: string, days: number) {
  const date = new Date(key + 'T12:00:00');
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

export function weekOf(key: string) {
  const weekday = new Date(key + 'T12:00:00').getDay();
  return shiftDate(key, -((weekday + 6) % 7));
}
