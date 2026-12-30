import pg from "pg";
import { migrate } from "./schema.mjs";
import { pruneSnapshots } from "@/lib/twitch/vod-snapshots";

export interface Statement {
  sql: string;
  args?: unknown[];
}
export interface DbResult {
  rows: Record<string, any>[];
  rowsAffected: number;
}
export interface Db {
  /** `?` marks a parameter */
  execute(statement: string | Statement): Promise<DbResult>;
  /** Runs all statements in one transaction */
  batch(statements: Statement[]): Promise<void>;
  close(): Promise<void>;
}

type Query = (sql: string, args?: unknown[]) => Promise<DbResult>;
interface Driver {
  query: Query;
  transaction(run: (query: Query) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

const INT8 = 20; // COUNT(*) and BIGINT: return numbers, not strings
pg.types.setTypeParser(INT8, Number);

function postgresDriver(url: string): Driver {
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  // An idle connection dropping (database restart) must not take the process down
  pool.on("error", (err) => console.warn("Postgres connection lost:", err.message));
  const wrap = (runner: pg.Pool | pg.PoolClient): Query => async (sql, args) => {
    const res = await runner.query(sql, args as any[]);
    return { rows: res.rows, rowsAffected: res.rowCount ?? 0 };
  };
  return {
    query: wrap(pool),
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await run(wrap(client));
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** In-process Postgres for tests (dev dependency, never bundled or used in production). */
async function memoryDriver(): Promise<Driver> {
  const { PGlite } = await import(/* webpackIgnore: true */ "@electric-sql/pglite");
  const lite = new PGlite({ parsers: { [INT8]: Number } });
  const wrap = (runner: any): Query => async (sql, args) => {
    const res = await runner.query(sql, args);
    return { rows: res.rows, rowsAffected: res.affectedRows ?? 0 };
  };
  return {
    query: wrap(lite),
    transaction: (run) => lite.transaction((tx: any) => run(wrap(tx))) as Promise<void>,
    close: () => lite.close(),
  };
}

const numbered = (sql: string) => {
  let n = 0;
  // Quoted text is skipped. shortcut: a `?` in a comment or Postgres's jsonb ? operator is still counted
  return sql.replace(/'[^']*'|\?/g, (m) => (m === "?" ? `$${++n}` : m));
};

/** `url` is a postgres:// connection string, or "memory:" for tests. */
export function createDb(url: string): Db {
  let opening: Promise<Driver> | null = null;
  // Every query waits for the schema, so a request right after a cold start can't hit a missing table
  const open = () =>
    (opening ??= (async () => {
      const driver = url === "memory:" ? await memoryDriver() : postgresDriver(url);
      try {
        await migrate(driver.query);
      } catch (err) {
        await driver.close().catch(() => {});
        throw err;
      }
      return driver;
    })().catch((err) => {
      opening = null; // database not up yet: try again on the next query
      throw err;
    }));

  return {
    async execute(statement) {
      const { sql, args = [] } = typeof statement === "string" ? { sql: statement } : statement;
      return (await open()).query(numbered(sql), args);
    },
    async batch(statements) {
      await (await open()).transaction(async (query) => {
        for (const s of statements) await query(numbered(s.sql), s.args ?? []);
      });
    },
    async close() {
      if (opening) await (await opening).close();
    },
  };
}

let instance: Db | null = null;

export function getDb(): Db {
  if (!instance) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
    instance = createDb(url);
    // Drop snapshots for creators nobody has pinned in a month so the table stays bounded
    pruneSnapshots(instance, 30 * 24 * 60 * 60 * 1000).catch((err) => {
      console.error("Database initialization failed:", err?.message ?? err);
    });
  }
  return instance;
}

/** Resolves once the schema exists; tests use it. */
export async function ensureDbReady(): Promise<Db> {
  const client = getDb();
  await client.execute("SELECT 1");
  return client;
}
