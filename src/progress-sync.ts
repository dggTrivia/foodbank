export type ProgressValue = string | null;
export type ProgressRow = { scope: 'progress-v1'; key: string; token: string; value: ProgressValue };
type Pending = { base: string | null; row: ProgressRow; next?: ProgressValue };

export interface ProgressRemote {
  read(): Promise<ProgressRow[]>;
  write(row: ProgressRow, base: string | null): Promise<boolean>;
}

// The first write stays immutable until acknowledged so a lost response is safe to retry.
export class ProgressSync {
  private known = new Map<string, string>();
  private outbox = new Map<string, Pending>();
  private running: Promise<void> | undefined;
  private seeds: Map<string, ProgressValue>;
  private first = true;
  private closed = false;
  private failed = false;
  private readonly remote: ProgressRemote;
  private readonly key: string;
  private readonly cache: Storage;
  private readonly receive: (key: string, value: ProgressValue, conflict: boolean) => void;
  private readonly status: (text: string) => void;

  constructor(remote: ProgressRemote, key: string, cache: Storage, existing: Map<string, ProgressValue>,
    receive: (key: string, value: ProgressValue, conflict: boolean) => void, status: (text: string) => void) {
    this.remote = remote;
    this.key = key;
    this.cache = cache;
    this.receive = receive;
    this.status = status;
    this.seeds = new Map(existing);
    try {
      const saved = JSON.parse(cache.getItem(key) ?? '{}');
      this.known = new Map(saved.known ?? []);
      this.outbox = new Map(saved.outbox ?? []);
      for (const [key, pending] of this.outbox) this.receive(key, pending.next !== undefined ? pending.next : pending.row.value, false);
    } catch { /* Local drafts can still be recovered from their regular cache. */ }
  }

  private persist() {
    try { this.cache.setItem(this.key, JSON.stringify({ known: [...this.known], outbox: [...this.outbox] })); }
    catch { /* Keep the in-memory sync queue if local storage is unavailable. */ }
    this.status(this.outbox.size ? (this.failed ? 'Progress waiting to sync' : 'Syncing progress…')
      : this.failed ? 'Progress sync unavailable' : 'Progress synced');
  }

  set(key: string, value: ProgressValue) {
    this.seeds.delete(key);
    const pending = this.outbox.get(key);
    if (pending) {
      if (pending.row.value === value) delete pending.next;
      else pending.next = value;
    } else this.outbox.set(key, this.mutation(key, value, this.known.get(key) ?? null));
    this.persist();
  }

  close() { this.closed = true; }

  private mutation(key: string, value: ProgressValue, base: string | null): Pending {
    return { base, row: { scope: 'progress-v1', key, token: crypto.randomUUID(), value } };
  }

  sync(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (!this.running) this.running = this.exchange().finally(() => { this.running = undefined; });
    return this.running;
  }

  hasPending(key: string) { return this.outbox.has(key); }

  private acknowledge(key: string, pending: Pending) {
    this.known.set(key, pending.row.token);
    if (pending.next === undefined) this.outbox.delete(key);
    else this.outbox.set(key, this.mutation(key, pending.next, pending.row.token));
    this.persist();
  }

  private async exchange() {
    try {
      // Limit follow-up passes if the user keeps typing or another device is editing.
      for (let pass = 0; pass < 4; pass++) {
        const rows = await this.remote.read();
        if (this.closed) return;
        const remote = new Map(rows.map(row => [row.key, row]));
        for (const row of rows) {
          this.seeds.delete(row.key);
          const pending = this.outbox.get(row.key);
          if (pending) {
            if (row.token === pending.row.token) this.acknowledge(row.key, pending);
            else if (row.token !== pending.base) {
              this.outbox.delete(row.key);
              this.known.set(row.key, row.token);
              this.receive(row.key, row.value, true);
            }
          } else if (this.first || row.token !== this.known.get(row.key)) {
            this.known.set(row.key, row.token);
            this.receive(row.key, row.value, false);
          }
        }
        for (const [key, value] of this.seeds) {
          if (!this.known.has(key) && !this.outbox.has(key)) this.set(key, value);
        }
        this.seeds.clear();
        this.first = false;
        this.failed = false;
        this.persist();
        if (!this.outbox.size) return;
        for (const [key, pending] of [...this.outbox]) {
          const row = remote.get(key);
          if (row && row.token !== pending.base) continue;
          if (!row && pending.base !== null) {
            this.outbox.delete(key);
            this.known.delete(key);
            this.receive(key, null, true);
            continue;
          }
          const written = await this.remote.write(pending.row, pending.base);
          if (this.closed) return;
          if (written) this.acknowledge(key, pending);
        }
        if (!this.outbox.size) { this.persist(); return; }
      }
    } catch { this.failed = true; }
    if (!this.closed) this.persist();
  }
}
