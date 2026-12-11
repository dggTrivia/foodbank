import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { queueLimit } from './model.ts';
import type { Data, Entry, Kind, QueuedDish, ScheduledPlan } from './model.ts';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
export const localPreview = import.meta.env.DEV && !url && !key;
export const setupError = !localPreview && (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url) || !key?.startsWith('sb_publishable_'));
export const client = !localPreview && !setupError ? createClient(url, key, { auth: { detectSessionInUrl: false } }) : null;

type Row = { id: string; kind: Kind; data: unknown; revision: number };
const localKey = 'foodbank.local-preview.v1';
const columns = 'id,kind,data,revision';
const table = 'foodbank_entries';
const fromRow = (row: Row) => row as Entry;
const readLocal = () => JSON.parse(localStorage.getItem(localKey) ?? '[]') as Entry[];
const saveLocal = (entries: Entry[]) => localStorage.setItem(localKey, JSON.stringify(entries));

export function draft<K extends Kind>(kind: K, data: Data[K], id: string = crypto.randomUUID()): Entry<K> {
  return { id, kind, data, revision: 0 } as Entry<K>;
}

export class Store {
  entries: Entry[] = [];
  private loading: Promise<void> | null = null;
  constructor(private remote: SupabaseClient | null, private owner: string | null) {
    if (!remote && !localPreview) throw new Error('FoodBank requires an authenticated account.');
  }

  all<K extends Kind>(kind: K): Entry<K>[] {
    return this.entries.filter((row): row is Entry<K> => row.kind === kind);
  }

  scheduledPlans(): (Entry<'plan'> & { data: ScheduledPlan })[] {
    return this.all('plan').filter((row): row is Entry<'plan'> & { data: ScheduledPlan } => 'date' in row.data);
  }

  queuedDishes() {
    const row = this.all('plan').find(entry => entry.id === this.queueKey);
    return row && 'queue' in row.data ? row.data.queue : [];
  }

  async saveQueue(queue: QueuedDish[]) {
    if (queue.length > queueLimit) throw new Error('Up Next holds up to ' + queueLimit + ' dishes.');
    const existing = this.all('plan').find(row => row.id === this.queueKey);
    if (existing) await this.update({ ...existing, data: { queue } });
    else await this.insert([draft('plan', { queue }, this.queueKey)]);
  }

  private get queueKey() {
    return this.owner ?? '00000000-0000-4000-8000-000000000001';
  }

  load() {
    if (this.loading) return this.loading;
    this.loading = this.read().finally(() => { this.loading = null; });
    return this.loading;
  }

  private async read() {
    if (!this.remote) {
      this.entries = readLocal();
      return;
    }
    const pageSize = 500;
    const rows: Entry[] = [];
    for (let page = 0; ; page++) {
      const { data, error } = await this.remote.from(table).select(columns)
        .order('id').range(page * pageSize, (page + 1) * pageSize - 1);
      if (error) throw error;
      rows.push(...data.map(fromRow));
      if (data.length < pageSize) break;
    }
    this.entries = rows;
  }

  async insert(entries: Entry[]) {
    if (this.loading) await this.loading;
    const rows = entries.map(row => ({ ...row, revision: 1 }));
    if (this.remote) {
      const { data, error } = await this.remote.from(table).insert(rows.map(row => ({ ...row, owner_id: this.owner }))).select(columns);
      if (error) throw error;
      this.entries.push(...data.map(fromRow));
    } else {
      const current = readLocal();
      saveLocal([...current, ...rows]);
      this.entries = [...current, ...rows];
    }
  }

  async update(entry: Entry) {
    if (this.loading) await this.loading;
    if (this.remote) {
      const { data, error } = await this.remote.from(table).update({ data: entry.data, revision: entry.revision + 1 })
        .eq('id', entry.id).eq('revision', entry.revision).select(columns).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This item changed on another device. Refresh and try your edit again.');
      this.entries = this.entries.map(row => row.id === data.id ? fromRow(data) : row);
    } else {
      const current = readLocal();
      if (!current.some(row => row.id === entry.id && row.revision === entry.revision)) {
        throw new Error('This item changed in another tab. Refresh and try your edit again.');
      }
      this.entries = current.map(row => row.id === entry.id ? { ...entry, revision: entry.revision + 1 } : row);
      saveLocal(this.entries);
    }
  }

  async remove(entry: Entry) {
    if (this.loading) await this.loading;
    if (this.remote) {
      const { data, error } = await this.remote.from(table).delete().eq('id', entry.id)
        .eq('revision', entry.revision).select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This item changed on another device. Refresh and try again.');
    } else {
      const current = readLocal();
      if (!current.some(row => row.id === entry.id && row.revision === entry.revision)) {
        throw new Error('This item changed in another tab. Refresh and try again.');
      }
      this.entries = current;
      saveLocal(current.filter(row => row.id !== entry.id));
    }
    this.entries = this.entries.filter(row => row.id !== entry.id);
  }
}
