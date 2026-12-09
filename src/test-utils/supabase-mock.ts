/**
 * A small in-memory stand-in for the supabase-js client used by component tests.
 * It supports the query-builder calls the app makes (eq/is/in/lt/gt filters, limit,
 * head counts, maybeSingle), RPCs, realtime channels and storage, and records
 * writes so tests can assert on them. It is test-only and never shipped.
 */
type Row = Record<string, unknown>;

export type MockDb = {
  tables: Record<string, Row[]>;
  rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }>;
  writes: { table: string; op: string; values?: unknown; filters: [string, string, unknown][] }[];
  session: unknown;
  /** Edge Function calls (supabase.functions.invoke). */
  invoke?: (name: string, body: unknown) => Promise<{ status: number; body: unknown }>;
};

export function createMockDb(partial: Partial<MockDb> = {}): MockDb {
  return {
    tables: {},
    rpc: () => Promise.resolve({ data: null, error: null }),
    writes: [],
    session: { user: { id: 'u1' }, access_token: 't', refresh_token: 'r' },
    ...partial,
  };
}

function valueAt(row: Row, path: string): unknown {
  // "event.status" reads an embedded resource, like PostgREST's foreign-table filters.
  return path.split('.').reduce<unknown>((v, key) => {
    return v !== null && typeof v === 'object' ? (v as Row)[key] : undefined;
  }, row);
}

function matches(row: Row, filters: [string, string, unknown][]): boolean {
  return filters.every(([op, col, value]) => {
    const v = valueAt(row, col);
    if (op === 'eq') return v === value;
    if (op === 'is') return v === value;
    if (op === 'in') return Array.isArray(value) && value.includes(v);
    if (op === 'lt') return typeof v === 'string' && typeof value === 'string' && v < value;
    if (op === 'gt') return typeof v === 'string' && typeof value === 'string' && v > value;
    // Only `.not(col, 'is', null)` is used by the app.
    if (op === 'not') return Array.isArray(value) && value[0] === 'is' ? v !== value[1] : true;
    return true;
  });
}

export function createSupabaseMock(db: () => MockDb) {
  const from = (table: string) => {
    const filters: [string, string, unknown][] = [];
    let op = 'select';
    let values: unknown;
    let head = false;
    let returning = false;
    let limit: number | null = null;
    let settled: { data: Row[] | null; error: null; count: number | null } | null = null;
    const settle = () => {
      // A builder runs once, however it's awaited.
      if (settled) return settled;
      if (op !== 'select') {
        db().writes.push({ table, op, values, filters: [...filters] });
        // `.insert(...).select()` returns the written row(s), like PostgREST.
        const written = (Array.isArray(values) ? values : [values]).map((v, i) => ({
          id: `new-${table}-${i + 1}`,
          ...(v as Row),
        }));
        settled = { data: returning ? written : null, error: null, count: null };
        return settled;
      }
      const rows = (db().tables[table] ?? []).filter((r) => matches(r, filters));
      const page = limit === null ? rows : rows.slice(0, limit);
      settled = { data: head ? null : page, error: null, count: rows.length };
      return settled;
    };
    const chain = {
      select: (_cols?: string, opts?: { head?: boolean }) => {
        head = Boolean(opts?.head);
        if (op !== 'select') returning = true;
        return chain;
      },
      insert: (v: unknown) => ((op = 'insert'), (values = v), chain),
      update: (v: unknown) => ((op = 'update'), (values = v), chain),
      upsert: (v: unknown) => ((op = 'upsert'), (values = v), chain),
      delete: () => ((op = 'delete'), chain),
      eq: (c: string, v: unknown) => (filters.push(['eq', c, v]), chain),
      is: (c: string, v: unknown) => (filters.push(['is', c, v]), chain),
      in: (c: string, v: unknown) => (filters.push(['in', c, v]), chain),
      lt: (c: string, v: unknown) => (filters.push(['lt', c, v]), chain),
      gt: (c: string, v: unknown) => (filters.push(['gt', c, v]), chain),
      not: (c: string, o: string, v: unknown) => (filters.push(['not', c, [o, v]]), chain),
      order: () => chain,
      limit: (n: number) => ((limit = n), chain),
      maybeSingle: () => {
        const r = settle();
        return Promise.resolve({
          data: Array.isArray(r.data) ? (r.data[0] ?? null) : null,
          error: null,
        });
      },
      single: () => chain.maybeSingle(),
      then: <A, B = never>(
        resolve?: (v: ReturnType<typeof settle>) => A | PromiseLike<A>,
        reject?: (e: unknown) => B | PromiseLike<B>,
      ) => Promise.resolve(settle()).then(resolve, reject),
    };
    return chain;
  };

  const channel = () => {
    const ch = {
      on: () => ch,
      subscribe: (cb?: (status: string) => void) => {
        cb?.('SUBSCRIBED');
        return ch;
      },
    };
    return ch;
  };

  const bucket = () => ({
    upload: () => Promise.resolve({ data: { path: '' }, error: null }),
    remove: () => Promise.resolve({ data: [], error: null }),
    createSignedUrl: (path: string) =>
      Promise.resolve({ data: { signedUrl: `https://example.test/${path}` }, error: null }),
  });

  return {
    from,
    rpc: (name: string, args?: unknown) => db().rpc(name, args),
    channel,
    removeChannel: () => Promise.resolve('ok'),
    storage: { from: bucket },
    functions: {
      // Like supabase-js: 2xx → { data }, otherwise an error whose `context` is the Response.
      invoke: async (name: string, opts?: { body?: unknown }) => {
        const handler = db().invoke;
        if (!handler) throw new Error(`No mock for function ${name}`);
        const { status, body } = await handler(name, opts?.body);
        if (status >= 200 && status < 300) return { data: body, error: null };
        return {
          data: null,
          error: Object.assign(new Error('Edge Function returned a non-2xx status code'), {
            context: { status, json: () => Promise.resolve(body) },
          }),
        };
      },
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session: db().session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  };
}
