import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { queueLimit, stableEntryId } from './model.ts';
import type { Data, Entry, Kind, QueuedDish, ScheduledPlan } from './model.ts';
import type { ProgressRemote, ProgressRow } from './progress-sync.ts';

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

  get queueKey() {
    return this.owner ?? '00000000-0000-4000-8000-000000000001';
  }

  progressRemote(): ProgressRemote | undefined {
    const remote = this.remote;
    const owner = this.owner;
    if (!remote || !owner) return;
    const revisions = new Map<string, number>();
    return {
      async read() {
        const rows: ProgressRow[] = [];
        const limit = 500;
        for (let page = 0; ; page++) {
          const { data, error } = await remote.from(table).select('data,revision')
            .eq('kind', 'plan').eq('data->>scope', 'progress-v1').order('id').range(page * limit, (page + 1) * limit - 1)
            .abortSignal(AbortSignal.timeout(8000));
          if (error) throw error;
          for (const row of data) {
            rows.push(row.data as ProgressRow);
            revisions.set(row.data.key, row.revision);
          }
          if (data.length < limit) return rows;
        }
      },
      async write(row, base) {
        const id = await stableEntryId('foodbank.progress.v1', owner, row.key);
        if (base === null) {
          const { error } = await remote.from(table).insert({ id, owner_id: owner, kind: 'plan', data: row, revision: 1 })
            .abortSignal(AbortSignal.timeout(8000));
          if (error?.code === '23505') return false;
          if (error) throw error;
          return true;
        }
        const revision = revisions.get(row.key);
        if (revision === undefined) return false;
        const { data, error } = await remote.from(table).update({ data: row, revision: revision + 1 })
          .eq('id', id).eq('revision', revision).eq('data->>token', base).select('id').abortSignal(AbortSignal.timeout(8000)).maybeSingle();
        if (error) throw error;
        return !!data;
      },
    };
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
      rows.push(...data.map(fromRow).filter(row => row.kind !== 'plan' || !('scope' in row.data)));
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
