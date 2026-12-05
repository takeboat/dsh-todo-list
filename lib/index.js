/**
 * Host half of `dsh-todo-board`.
 *
 * One global todo board, owned on the Host so every tab and every agent sees
 * the same list:
 *
 * 1. **Durability** — tasks live in the `todoBoard` domain of
 *    `@deepseek-ai/dsh-storage-domain`, on a SQLite medium this plugin
 *    registers itself (`node:sqlite`, one file under `$DSH_HOME/storages`).
 *    Every record is validated by the domain schema on load; one rejected
 *    record fails the whole open, so the schema stays the single shape
 *    authority.
 * 2. **The panel API** — `/dsh-todo-board/api/*` is the small JSON surface the
 *    Client half calls. The host's `webserver/authorize` gate guards every
 *    named route (default policy `required`), and the handler repeats the
 *    connection check across dsh versions; each write returns the new board
 *    revision, and `GET /dsh-todo-board/api/stream?since=<rev>` long-polls for
 *    the next one, which is how several open tabs converge on one board.
 * 3. **First-run default** — when the board is empty the plugin seeds the two
 *    phase-one items the user parked, so the note introduces itself instead of
 *    opening blank.
 * 4. **Model-facing tools** — `todo_add`, `todo_list`, `todo_update`,
 *    `todo_complete` and `todo_remove` wrap the same table. That is what makes
 *    "note this down for me" work in conversation without a second store.
 *
 * @module dsh-todo-board
 */
import { mkdir, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';

/** Route prefix owned by this bundle. */
const PREFIX = '/dsh-todo-board';
/** JSON API root owned by this bundle. */
const API_PREFIX = PREFIX + '/api';
/** Largest API request body accepted. */
const MAX_BODY_BYTES = 64 * 1024;
/** Longest accepted task title. */
const MAX_TITLE = 500;
/** Longest accepted note. */
const MAX_NOTE = 4000;
/** Longest accepted tag. */
const MAX_TAG = 24;
/** Tags accepted per task. */
const MAX_TAGS = 6;
/** Cap on one `todo_list` answer. */
const MAX_LIST = 200;
/** Longest one long-poll may wait for a revision change. */
const MAX_WAIT_MS = 25_000;
/** Backend name this board registers on the storage hub. */
const BACKEND_NAME = 'todo_board';
/** $DSH_HOME variable that anchors the database location. */
const HOME_VARIABLE = 'DSH_HOME';
/** Relative path of the database under $DSH_HOME. */
const DATABASE_RELATIVE = join('storages', 'todo_board.db');
/** Domain that previously owned these records (the JSON backend's single file). */
const LEGACY_FILE = 'todo_board.json';
/**
 * Records are plain JSON that any KV backend round-trips unchanged; SQLite
 * stores the same document, only the medium differs.
 */
const RECORD_DOCUMENT = 1;

/**
 * One task as stored. Every field is plain JSON so a record round-trips
 * through any KV backend unchanged.
 */
const taskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(MAX_TITLE),
  note: z.string().max(MAX_NOTE),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  dueAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  order: z.number(),
  tags: z.array(z.string().max(MAX_TAG)).max(MAX_TAGS),
  source: z.enum(['panel', 'agent']),
}).strict();

/** The board domain: one `tasks` table keyed by task id. */
export const todoDomain = defineDomain({
  name: 'todo_board',
  version: 1,
  tables: { tasks: domainTable(taskSchema) },
});

/** Host services this plugin consumes. */
export const inject = ['storage', 'storageDomain', 'webServer', 'connection', 'tools'];


/**
 * Normalize one optional text field.
 * @param value - raw field.
 * @param max - maximum accepted length.
 * @returns the trimmed, clamped string (empty when the field is absent).
 */
function text(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

/**
 * Normalize one instant to ISO text.
 * @param value - Date, ISO string, epoch milliseconds, or null.
 * @returns ISO text, or null when absent or unparsable.
 */
function instant(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Normalize a tag list: trimmed, deduplicated, capped.
 * @param value - raw tag field.
 * @returns the tag array.
 */
function tagList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const tag = text(raw, MAX_TAG);
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/**
 * Locate the board database.
 * @param env - environment variables to resolve `$DSH_HOME` from.
 * @returns the absolute database path.
 */
function databasePath(env) {
  const explicit = [env?.[HOME_VARIABLE], process.env[HOME_VARIABLE]]
    .find((value) => typeof value === 'string' && value !== '');
  if (explicit !== undefined) return join(explicit, DATABASE_RELATIVE);
  // No $DSH_HOME in this process. Match the platform's own default (see
  // @deepseek-ai/dsh-home-paths: homedir()/.dsh) instead of dropping the
  // storages directory straight into $HOME — a launcher that does not export
  // $DSH_HOME must not move the board to a second, invisible database.
  return join(process.env.HOME || process.cwd(), '.dsh', DATABASE_RELATIVE);
}

/**
 * One storage medium: SQLite, a single `.db` file of one row per task.
 *
 * It speaks the storage hub's KV facet (the same contract the shipped JSON
 * backend implements), so `storageDomain` keeps the schema validation, the
 * write chain and the domain handle API exactly as before — only the medium
 * below them changed. `node:sqlite` ships inside Node, so the plugin adds no
 * dependency.
 * @param file - absolute path of the database file.
 */
class SqliteTaskStorage {
  /** The KV facet the domain layer opens units through. */
  kv = { open: (descriptor) => this.open(descriptor) };

  /** @param file - absolute path of the database file. */
  constructor(file) {
    this.file = file;
    /** Live unit keyed by unit name; the hub allows one handle per unit. */
    this.units = new Map();
    /** Opening handles, so two concurrent opens of one unit still fail loud. */
    this.opening = new Map();
    this.closed = false;
    /** Opened database handle (`node:sqlite` DatabaseSync). */
    this.db = null;
    /** Pending open. */
    this.ready = null;
  }

  /** @returns the opened database, creating the file and table on first use. */
  openDatabase() {
    if (this.ready !== null) return this.ready;
    this.ready = (async () => {
      const { DatabaseSync } = await import('node:sqlite');
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const db = new DatabaseSync(this.file);
      db.exec('PRAGMA journal_mode = WAL');
      db.exec([
        'CREATE TABLE IF NOT EXISTS kv_records (',
        '  unit TEXT NOT NULL,',
        '  table_name TEXT NOT NULL,',
        '  record_key TEXT NOT NULL,',
        '  version INTEGER NOT NULL,',
        '  body TEXT NOT NULL,',
        '  updated_at TEXT NOT NULL,',
        '  PRIMARY KEY (unit, table_name, record_key)',
        ')',
      ].join('\n'));
      if (this.closed) {
        db.close();
        throw new Error('todo-board: storage closed while opening');
      }
      this.db = db;
      return db;
    })();
    return this.ready;
  }

  /**
   * Open one unit; the hub's KV facet routes here.
   * @param descriptor - the unit descriptor projected from the domain spec.
   */
  async open(descriptor) {
    if (this.closed) throw new Error('todo-board: storage closed');
    if (this.units.has(descriptor.name) || this.opening.has(descriptor.name)) {
      throw new Error(`unit '${descriptor.name}' is already open; a unit has exactly one live handle`);
    }
    const opening = this.openUnit(descriptor);
    this.opening.set(descriptor.name, opening);
    try {
      return await opening;
    } finally {
      this.opening.delete(descriptor.name);
    }
  }

  /**
   * Open one unit over the database.
   * @param descriptor - unit name, version and declared tables.
   */
  async openUnit(descriptor) {
    await this.openDatabase();
    const unit = sqliteUnit(this, descriptor);
    this.units.set(descriptor.name, unit);
    return unit;
  }

  /** Release every unit and close the database. */
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.units.clear();
    if (this.ready !== null) await this.ready.catch(() => {});
    if (this.db !== null) {
      this.db.close();
      this.db = null;
    }
  }
}

/**
 * Map the JSON backend's single-file unit (`$DSH_HOME/storages/todo_board.json`)
 * into the SQLite backend, so a board written by the earlier build is not lost
 * when the medium changes.
 * @param sqlite - the SQLite backend.
 * @param file - absolute path of the legacy JSON file.
 */
async function importLegacyBoard(sqlite, file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return 0;
  }
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    return 0;
  }
  if (typeof document !== 'object' || document === null) return 0;
  if (document.unit?.name !== todoDomain.name || document.unit?.version !== todoDomain.version) return 0;
  const records = document.tables?.tasks;
  if (typeof records !== 'object' || records === null) return 0;
  const unit = await sqlite.open({ name: todoDomain.name, version: todoDomain.version, tables: ['tasks'] });
  const now = new Date().toISOString();
  const statement = await sqlite.openDatabase();
  let imported = 0;
  for (const [key, value] of Object.entries(records)) {
    if (taskSchema.safeParse(value).success === false) continue;
    statement.prepare([
      'INSERT INTO kv_records (unit, table_name, record_key, version, body, updated_at)',
      'VALUES (?, ?, ?, ?, ?, ?)',
      'ON CONFLICT (unit, table_name, record_key) DO NOTHING',
    ].join(' ')).run(todoDomain.name, 'tasks', key, todoDomain.version, JSON.stringify(value), now);
    imported += 1;
  }
  await unit.close();
  sqlite.units.delete(todoDomain.name);
  if (imported > 0) {
    try {
      await rename(file, file + '.imported');
    } catch {
      // Keeping the legacy file is harmless: the import is idempotent.
    }
  }
  return imported;
}

/**
 * Merge a database that an earlier build wrote to the wrong directory.
 *
 * Builds before the `databasePath` fix fell back to `$HOME/storages` whenever
 * the launcher did not export `$DSH_HOME`, so a user who recorded tasks in
 * that build has them in a file the corrected path no longer looks at. Copy
 * every record that is missing from the canonical database, leave the stray
 * file untouched as its own backup, and report how many rows moved.
 * @param sqlite - the SQLite backend pointed at the canonical file.
 * @param stray - absolute path of the database from the older build.
 * @returns the number of records merged in.
 */
async function mergeStrayBoard(sqlite, stray) {
  let source;
  try {
    source = await import('node:sqlite').then(({ DatabaseSync }) => new DatabaseSync(stray, { readOnly: true }));
  } catch {
    // Absent, unreadable or not a database: nothing to merge.
    return 0;
  }
  let rows;
  try {
    rows = source.prepare('SELECT record_key, body, updated_at FROM kv_records WHERE unit = ? AND table_name = ?')
      .all(todoDomain.name, 'tasks');
  } catch {
    return 0;
  } finally {
    source.close();
  }
  if (rows.length === 0) return 0;
  const db = await sqlite.openDatabase();
  const statement = db.prepare([
    'INSERT INTO kv_records (unit, table_name, record_key, version, body, updated_at)',
    'VALUES (?, ?, ?, ?, ?, ?)',
    'ON CONFLICT (unit, table_name, record_key) DO NOTHING',
  ].join(' '));
  let merged = 0;
  for (const row of rows) {
    let value;
    try {
      value = JSON.parse(row.body);
    } catch {
      continue;
    }
    // The domain schema stays the shape authority: a row it would reject on
    // load must never enter this database.
    if (taskSchema.safeParse(value).success === false) continue;
    const result = statement.run(todoDomain.name, 'tasks', row.record_key, todoDomain.version, row.body, row.updated_at);
    if (result.changes > 0) merged += 1;
  }
  return merged;
}

/**
 * The unit handle the domain layer expects: record writes plus `close`, which
 * releases the unit's slot so the next open of that name succeeds.
 * @param sqlite - the SQLite backend owning the database.
 * @param descriptor - unit name, version and declared tables.
 * @returns one open unit.
 */
function sqliteUnit(sqlite, descriptor) {
  const db = sqlite.db;
  return {
    /**
     * @returns `{ tables: { <table>: { <key>: record } }, global: null }`.
     */
    async loadAll() {
      const rows = db.prepare('SELECT table_name, record_key, version, body FROM kv_records WHERE unit = ?').all(descriptor.name);
      const tables = {};
      for (const table of descriptor.tables) tables[table] = {};
      for (const row of rows) {
        if (tables[row.table_name] === undefined) continue;
        if (![descriptor.version, ...(descriptor.compatibleVersions ?? [])].includes(row.version)) continue;
        try {
          tables[row.table_name][row.record_key] = JSON.parse(row.body);
        } catch {
          // A malformed row reads as an absent record, like any foreign document.
        }
      }
      return { tables: tables, global: null };
    },
    /**
     * Durably replace one record.
     * @param table - declared table.
     * @param key - record key.
     * @param value - record value.
     */
    async putRecord(table, key, value) {
      db.prepare([
        'INSERT INTO kv_records (unit, table_name, record_key, version, body, updated_at)',
        'VALUES (?, ?, ?, ?, ?, ?)',
        'ON CONFLICT (unit, table_name, record_key)',
        'DO UPDATE SET version = excluded.version, body = excluded.body, updated_at = excluded.updated_at',
      ].join(' ')).run(descriptor.name, table, key, descriptor.version, JSON.stringify(value), new Date().toISOString());
    },
    /**
     * Durably delete one record (idempotent).
     * @param table - declared table.
     * @param key - record key.
     */
    async deleteRecord(table, key) {
      db.prepare('DELETE FROM kv_records WHERE unit = ? AND table_name = ? AND record_key = ?').run(descriptor.name, table, key);
    },
    /**
     * Durably delete several records as one transaction.
     * @param table - declared table.
     * @param keys - record keys.
     */
    async deleteRecords(table, keys) {
      const statement = db.prepare('DELETE FROM kv_records WHERE unit = ? AND table_name = ? AND record_key = ?');
      db.exec('BEGIN');
      try {
        for (const key of new Set(keys)) statement.run(descriptor.name, table, key);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** Release the unit's slot. */
    async close() {
      sqlite.units.delete(descriptor.name);
    },
  };
}

/** Rejected user input; the API answers 400 instead of 500. */
class TodoInputError extends Error {
  /** @param message - the rejected field. */
  constructor(message) {
    super(message);
    this.name = 'TodoInputError';
  }
}

/**
 * Collect one request body as UTF-8 text.
 * @param req - incoming request.
 * @param limit - maximum accepted byte count.
 * @returns the decoded body.
 */
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += bytes.byteLength;
    if (size > limit) throw new TodoInputError('request body too large');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Parse one JSON body, mapping malformed input to a 400.
 * @param req - incoming request.
 * @returns the parsed document, or an empty object for an empty body.
 */
async function readJson(req) {
  const raw = await readBody(req, MAX_BODY_BYTES);
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new TodoInputError('body is not valid JSON');
  }
}

/**
 * Answer one request with a JSON document.
 * @param res - server response.
 * @param status - HTTP status code.
 * @param value - JSON-serializable body.
 */
function sendJson(res, status, value) {
  const body = JSON.stringify(value) + '\n';
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  });
  res.end(body);
}
/**
 * Project one node:http request onto the carrier facts Connection admits on.
 * @param req - incoming request.
 * @returns the trust facts Connection understands.
 */
function requestFacts(req) {
  return {
    headers: req.headers,
    method: req.method,
    url: req.url === undefined ? undefined : new URL(req.url, 'http://localhost').href,
    socket: req.socket,
  };
}

/**
 * Read one admission verdict: only an object carrying `rejection` refuses.
 * @param admission - verdict returned by `connection.admit`.
 * @returns true when the request was refused.
 */
function refused(admission) {
  return typeof admission === 'object' && admission !== null && 'rejection' in admission;
}

/**
 * Decide whether a caller may touch the board.
 *
 * The host already runs its own `webserver/authorize` gate in front of every
 * named route (the default policy is `required`), so this is a second,
 * in-handler fence kept for defence in depth. Connection renamed that check
 * across releases — `requestRejection` up to 0.2.2, `admit` from 0.2.3 — so
 * probe both instead of assuming one. Reading `connection.admit` from this
 * plugin's own context is refused by Cordis ("cannot get property
 * connection.authentication without inject"), which is why `admitThroughProvider`:
 * an `admit` bound inside a context that does declare `connection.authentication`.
 * An unknown or failing probe admits, because the host gate in front of us
 * already authenticated the request. This function must never throw: a
 * throwing handler is exactly what the host answers with an empty `400`.
 * @param ctx - plugin context, for the mounted Connection service.
 * @param req - incoming request.
 * @param admitThroughProvider - `admit` bound in an inject scope, when available.
 * @returns true when the caller is authenticated.
 */
function admitted(ctx, req, admitThroughProvider) {
  try {
    if (admitThroughProvider !== undefined) return !refused(admitThroughProvider(requestFacts(req)));
    const connection = ctx.connection;
    if (connection === undefined) return true;
    const rejection = connection.requestRejection;
    if (typeof rejection === 'function') return rejection.call(connection, req) === undefined;
    const admit = connection.admit;
    if (typeof admit === 'function') return !refused(admit.call(connection, requestFacts(req)));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[todo-board] admission probe failed, relying on the host route gate: ' + message);
  }
  return true;
}

/**
 * Seed rows for a brand-new board: the two items the first release parked.
 * They are ordinary tasks, so completing or deleting them is the user's call.
 * @param now - current instant.
 * @returns the seed tasks.
 */
function seedTasks(now) {
  const stamp = now.toISOString();
  const due = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
  return [
    {
      id: 'seed-talk-plan-pin',
      title: '把这个对话里的计划一键钉进便利贴',
      note: '第二期：从对话计划卡片直接生成待办。',
      createdAt: stamp,
      updatedAt: stamp,
      dueAt: due,
      completedAt: null,
      order: 0,
      tags: [],
      source: 'panel',
    },
    {
      id: 'seed-how-to-use',
      title: '打字后回车即可记录，勾选即完成',
      note: '点输入框右侧的日历图标可以加截止时间；逾期的事会排到最上面。',
      createdAt: stamp,
      updatedAt: stamp,
      dueAt: null,
      completedAt: null,
      order: 1,
      tags: [],
      source: 'panel',
    },
  ];
}

/**
 * Activate the Host half.
 * @param ctx - Host plugin context carrying `webServer`, `storageDomain` and `tools`.
 */
export function apply(ctx) {
  /** Monotonic board revision; every durable write bumps it. */
  let revision = 1;
  /** Pending long-poll wake-ups. */
  const waiters = new Set();

  const bump = () => {
    revision += 1;
    const pending = [...waiters];
    waiters.clear();
    for (const wake of pending) wake();
  };

  /** The SQLite medium serving this board. */
  const sqlite = new SqliteTaskStorage(databasePath(process.env));

  /**
   * Register the medium on the storage hub for the plugin's lifetime. The
   * shipped profile routes `storageDomain` at the JSON backend; the hub keeps
   * backends side by side and lets a domain pick one, so declaring the route
   * is enough — no profile edit, no restart beyond the usual one.
   */
  ctx.effect(() => {
    const unregister = ctx.storage.backend.register(BACKEND_NAME, sqlite);
    return async () => {
      unregister();
      await sqlite.close();
    };
  }, 'todo-board: sqlite backend');
  ctx.storageDomain.config.routes[todoDomain.name] = BACKEND_NAME;

  /**
   * `connection.admit` bound inside a context that also declares
   * `connection.authentication`. This plugin's own context does not (Cordis
   * refuses the property read), so the in-handler fence needs this scope.
   * Left undefined on a Connection that only ships the older
   * `requestRejection`, which the fence probes first anyway.
   */
  let admitThroughProvider;
  ctx.inject(['connection.authentication'], (providerCtx) => {
    const connection = providerCtx.connection;
    const admit = connection.admit;
    if (typeof admit !== 'function') return;
    admitThroughProvider = (facts) => admit.call(connection, facts);
  });

  /** Opened-domain promise; every operation awaits it. */
  const opened = (async () => {
    const storages = dirname(databasePath(process.env));
    /** Carry a board written by the JSON backend over to SQLite, once. */
    await importLegacyBoard(sqlite, join(storages, LEGACY_FILE)).catch((error) => {
      console.warn('[todo-board] legacy import skipped: ' + (error instanceof Error ? error.message : String(error)));
    });
    /**
     * Recover boards that an earlier build parked outside $DSH_HOME. The
     * corrected path never looks there again, so without this the user's own
     * notes would silently stay behind in the old file.
     */
    const strayFile = join(process.env.HOME || process.cwd(), DATABASE_RELATIVE);
    if (strayFile !== databasePath(process.env)) {
      await mergeStrayBoard(sqlite, strayFile).then((count) => {
        if (count > 0) console.warn('[todo-board] merged ' + count + ' task(s) from ' + strayFile);
      }).catch((error) => {
        console.warn('[todo-board] stray merge skipped: ' + (error instanceof Error ? error.message : String(error)));
      });
    }
    const domain = await ctx.storageDomain.open(todoDomain);
    /** Close the domain before the medium it lives on is closed. */
    const closeDomain = () => domain.close();
    ctx.effect(() => closeDomain, 'todo-board: close domain');
    const tasks = domain.table('tasks');
    if (tasks.size === 0) {
      for (const task of seedTasks(new Date())) await tasks.put(task.id, task);
      bump();
    }
    return domain;
  })();
  // A failed open must not surface as an unhandled rejection; routes report it.
  opened.catch(() => {});

  /** @returns every task on the board. */
  const listTasks = async () => {
    const domain = await opened;
    return [...domain.table('tasks').entries()].map(([, task]) => ({ ...task }));
  };

  /**
   * Create one task.
   * @param input - title, optional note, optional dueAt, optional tags.
   * @param source - who wrote it.
   * @returns the stored task.
   */
  const createTask = async (input, source) => {
    const domain = await opened;
    const tasks = domain.table('tasks');
    const title = text(input && input.title, MAX_TITLE);
    if (title === '') throw new TodoInputError('title is required');
    const now = new Date();
    const record = taskSchema.parse({
      id: 't' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 7),
      title: title,
      note: text(input && input.note, MAX_NOTE),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      dueAt: instant(input && input.dueAt),
      completedAt: null,
      order: tasks.size,
      tags: tagList(input && input.tags),
      source: source,
    });
    await tasks.put(record.id, record);
    bump();
    return record;
  };

  /**
   * Patch one task in place.
   * @param input - id plus any of title, note, dueAt, tags, completed.
   * @returns the updated task.
   */
  const updateTask = async (input) => {
    const domain = await opened;
    const tasks = domain.table('tasks');
    const id = text(input && input.id, 80);
    if (id === '' || tasks.get(id) === undefined) {
      throw new TodoInputError('unknown task: ' + (id === '' ? '(missing id)' : id));
    }
    const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
    const next = await tasks.update(id, (current) => {
      const patch = {};
      if (has('title')) {
        const title = text(input.title, MAX_TITLE);
        if (title === '') throw new TodoInputError('title cannot be empty');
        patch.title = title;
      }
      if (has('note')) patch.note = text(input.note, MAX_NOTE);
      if (has('dueAt')) patch.dueAt = instant(input.dueAt);
      if (has('tags')) patch.tags = tagList(input.tags);
      if (has('completed')) {
        patch.completedAt = input.completed === true
          ? (current.completedAt === null ? new Date().toISOString() : current.completedAt)
          : null;
      }
      return { ...current, ...patch, updatedAt: new Date().toISOString() };
    });
    bump();
    return next;
  };

  /**
   * Remove one task.
   * @param id - task id.
   * @returns whether a record was deleted.
   */
  const removeTask = async (id) => {
    const domain = await opened;
    const key = text(id, 80);
    const removed = await domain.table('tasks').delete(key);
    if (removed) bump();
    return removed;
  };
  /** Route handlers keyed by `<METHOD> <tail>`. */
  const routes = {
    'GET list': async (req, res) => {
      const tasks = await listTasks();
      sendJson(res, 200, { revision: revision, tasks: tasks });
    },
    'POST create': async (req, res) => {
      const task = await createTask(await readJson(req), 'panel');
      sendJson(res, 200, { revision: revision, task: task });
    },
    'POST update': async (req, res) => {
      const task = await updateTask(await readJson(req));
      sendJson(res, 200, { revision: revision, task: task });
    },
    'POST remove': async (req, res) => {
      const body = await readJson(req);
      const removed = await removeTask(body.id);
      sendJson(res, 200, { revision: revision, removed: removed });
    },
    'GET stream': async (req, res) => {
      const query = new URL(req.url || '/', 'http://localhost').searchParams;
      const since = Number(query.get('since'));
      if (!Number.isFinite(since) || since === revision) {
        await new Promise((resolve) => {
          const wake = () => {
            clearTimeout(timer);
            waiters.delete(wake);
            resolve();
          };
          const timer = setTimeout(wake, MAX_WAIT_MS);
          waiters.add(wake);
          req.on('close', wake);
        });
      }
      sendJson(res, 200, { revision: revision });
    },
  };

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        async handler(req, res) {
          // Only the workbench page may read or edit the board: the same
          // authority-bound browser cookie (or API credential) the Web shell
          // uses. The host route gate has already run the same check; keep the
          // in-handler fence as a second layer, and never let it throw.
          if (!admitted(ctx, req, admitThroughProvider)) {
            sendJson(res, 401, { error: 'unauthorized' });
            return;
          }
          const path = new URL(req.url || '/', 'http://localhost').pathname.slice(API_PREFIX.length);
          const key = (req.method || 'GET') + ' ' + path.replace(/^\/+/, '');
          const route = routes[key];
          if (route === undefined) {
            sendJson(res, 404, { error: 'no such route: ' + key });
            return;
          }
          try {
            await route(req, res);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const status = error instanceof TodoInputError ? 400 : 500;
            if (status === 500) console.warn('[todo-board] ' + key + ' failed: ' + message);
            if (res.headersSent) res.end();
            else sendJson(res, status, { error: message });
          }
        },
      }),
    'todo-board: panel api',
  );

  registerTools(ctx, { listTasks: listTasks, createTask: createTask, updateTask: updateTask, removeTask: removeTask });
}

/**
 * Render one tool value as the single text block every assistant tool answers with.
 * @param _args - tool arguments (unused).
 * @param value - tool result.
 * @returns the render blocks.
 */
function renderValue(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }];
}

/**
 * Shape the model-facing view of one task.
 * @param task - stored record.
 * @param moment - current epoch milliseconds.
 * @returns the model-facing task, with the derived `overdue` flag.
 */
function modelTask(task, moment) {
  const overdue = task.completedAt === null && task.dueAt !== null && Date.parse(task.dueAt) < moment;
  return { ...task, overdue: overdue };
}

/** JSON schema of one model-facing task. */
const TASK_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    note: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    dueAt: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    completedAt: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    order: { type: 'number' },
    tags: { type: 'array', items: { type: 'string' } },
    source: { type: 'string' },
    overdue: { type: 'boolean' },
  },
};

/**
 * Register the model-facing todo tools.
 * @param ctx - Host plugin context.
 * @param ops - the shared board operations behind both the API and the tools.
 */
function registerTools(ctx, ops) {
  /** @returns the current epoch milliseconds. */
  const nowMs = () => Date.now();

  ctx.tools.register(defineTool({
    name: 'todo_add',
    description: [
      'Add one task to the user\'s sticky todo board, the floating note in the Web GUI',
      'that the user watches all day. Use it whenever the user asks you to remember,',
      'note down, schedule, or remind them of something. `dueAt` takes an ISO 8601',
      'instant and is optional; omit it for an undated task.',
    ].join(' '),
    parameters: {
      title: { type: 'string', required: true, description: 'Short imperative task title.' },
      note: { type: 'string', description: 'Optional detail shown under the title.' },
      dueAt: { type: 'string', description: 'Optional ISO 8601 deadline, e.g. 2026-11-30T18:00:00+08:00.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional short tags.' },
    },
    output: { schema: TASK_OUTPUT_SCHEMA, render: renderValue },
    execute(args) {
      return ops.createTask(args, 'agent').then((task) => modelTask(task, nowMs()));
    },
  }));

  ctx.tools.register(defineTool({
    name: 'todo_list',
    description: 'List the tasks on the user\'s sticky todo board, nearest deadline first and undated tasks last.',
    parameters: {
      includeCompleted: { type: 'boolean', description: 'Include finished tasks; defaults to false.' },
      limit: {
        type: 'integer',
        description: 'Maximum rows to return; defaults to 50 and never exceeds ' + String(MAX_LIST) + '.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          tasks: { type: 'array', items: TASK_OUTPUT_SCHEMA },
          total: { type: 'integer' },
          openCount: { type: 'integer' },
        },
      },
      render: renderValue,
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const all = await ops.listTasks();
      const includeCompleted = args.includeCompleted === true;
      const limit = Math.min(MAX_LIST, Math.max(1, Number(args.limit) || 50));
      const moment = nowMs();
      const visible = all
        .filter((task) => includeCompleted || task.completedAt === null)
        .sort((left, right) => {
          const leftDue = left.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(left.dueAt);
          const rightDue = right.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(right.dueAt);
          return leftDue - rightDue || right.createdAt.localeCompare(left.createdAt);
        })
        .slice(0, limit)
        .map((task) => modelTask(task, moment));
      return {
        tasks: visible,
        total: all.length,
        openCount: all.filter((task) => task.completedAt === null).length,
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'todo_update',
    description: [
      'Change one task on the sticky todo board. Only the fields you pass are replaced;',
      'an empty note or `dueAt: null` clears that field.',
    ].join(' '),
    parameters: {
      id: { type: 'string', required: true, description: 'Task id from todo_list or todo_add.' },
      title: { type: 'string', description: 'Replacement title.' },
      note: { type: 'string', description: 'Replacement note; an empty string clears it.' },
      dueAt: { oneOf: [{ type: 'string' }, { type: 'null' }], description: 'Replacement ISO 8601 deadline, or null to clear it.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Replacement tags.' },
    },
    output: { schema: TASK_OUTPUT_SCHEMA, render: renderValue },
    execute(args) {
      return ops.updateTask(args).then((task) => modelTask(task, nowMs()));
    },
  }));

  ctx.tools.register(defineTool({
    name: 'todo_complete',
    description: 'Tick a task on the sticky todo board, or restore it with `completed: false`.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
      completed: { type: 'boolean', description: 'true ticks the task (the default), false restores it.' },
    },
    output: { schema: TASK_OUTPUT_SCHEMA, render: renderValue },
    execute(args) {
      const patch = { id: args.id, completed: args.completed !== false };
      return ops.updateTask(patch).then((task) => modelTask(task, nowMs()));
    },
  }));

  ctx.tools.register(defineTool({
    name: 'todo_remove',
    description: 'Delete one task from the sticky todo board for good.',
    parameters: {
      id: { type: 'string', required: true, description: 'Task id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { id: { type: 'string' }, removed: { type: 'boolean' } },
      },
      render: renderValue,
    },
    execute(args) {
      return ops.removeTask(args.id).then((removed) => ({ id: args.id, removed: removed }));
    },
  }));
}

export { PREFIX };
