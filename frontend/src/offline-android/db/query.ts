import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'
import { notifyWrite, openDatabase } from './engine'

/**
 * Thin, parameterized query helpers - the only place in this edition raw SQL is written
 * (per CLAUDE.md's "parameterize it explicitly" rule). Every handler goes through these,
 * never touching a Database instance directly, mirroring how every C# handler goes
 * through IAppDbContext rather than raw ADO.NET. All SQLite calls here are synchronous
 * once the engine is open (sqlite-wasm's oo1 API is sync) - only opening the engine
 * itself is async, so each helper awaits openDatabase() once per call.
 */

export type Row = Record<string, SqlValue>

export async function all<T extends Row = Row>(sql: string, params: SqlValue[] = []): Promise<T[]> {
  const db = await openDatabase()
  return db.exec(sql, { bind: params, rowMode: 'object', returnValue: 'resultRows' }) as T[]
}

export async function get<T extends Row = Row>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
  const rows = await all<T>(sql, params)
  return rows[0]
}

export async function run(sql: string, params: SqlValue[] = []): Promise<void> {
  const db = await openDatabase()
  db.exec(sql, { bind: params })
  notifyWrite()
}

/** The TS analog of a single SaveChangesAsync: every write a handler makes happens inside
 * one of these, so a multi-table write (e.g. CreateSaleCommand's sale + items + stock +
 * ledger entry) either fully applies or fully rolls back. `fn` must be synchronous - the
 * underlying sqlite3.oo1.Database#transaction() callback is sync by design, so every
 * query call inside `fn` should use the *Sync variants below, not the async all/get/run
 * above (which would each try to reopen/await the engine mid-transaction). */
export async function withTransaction<T>(fn: (db: Database) => T): Promise<T> {
  const db = await openDatabase()
  const result = db.transaction((tx) => fn(tx))
  notifyWrite()
  return result
}

export function allSync<T extends Row = Row>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  return db.exec(sql, { bind: params, rowMode: 'object', returnValue: 'resultRows' }) as T[]
}

export function getSync<T extends Row = Row>(db: Database, sql: string, params: SqlValue[] = []): T | undefined {
  return allSync<T>(db, sql, params)[0]
}

export function runSync(db: Database, sql: string, params: SqlValue[] = []): void {
  db.exec(sql, { bind: params })
}
