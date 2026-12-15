import type { Database } from '@sqlite.org/sqlite-wasm'
import schemaV1 from './schema.sql?raw'

/**
 * Ordered list of migrations, applied in sequence - the TS analog of EF Core's
 * `__EFMigrationsHistory` + `MigrateAsync()`, tracked via SQLite's own built-in
 * `PRAGMA user_version` instead of a history table (one fewer table to manage, and
 * `user_version` exists specifically for this purpose). Each entry's index in this
 * array (1-based) is its version number - append new migrations, never reorder or
 * remove existing ones, the same discipline EF migrations already require.
 */
const migrations: readonly string[] = [schemaV1]

/** Runs once per process, right after openDatabase() - applies every migration whose
 * version is greater than the database's current user_version, each in its own
 * transaction. A fresh database starts at user_version 0, so a first run applies every
 * migration in order; a database that already has migration 1 applied only gets
 * migration 2 onward on the next version bump. */
export function runMigrations(db: Database): void {
  // SQLite defaults this OFF per-connection - FK integrity is the entire reason this
  // edition uses real SQL instead of IndexedDB (see schema.sql's doc comment), so this
  // is load-bearing, not optional, and must run before anything else touches the db.
  db.exec('PRAGMA foreign_keys = ON;')

  const currentVersion = readUserVersion(db)

  for (let i = currentVersion; i < migrations.length; i++) {
    const version = i + 1
    db.transaction(() => {
      db.exec(migrations[i])
      // PRAGMA user_version doesn't accept bound parameters - version is a trusted
      // integer from this loop, never user input, so string interpolation is safe here
      // specifically (the one place in this module SQL isn't built from a constant).
      db.exec(`PRAGMA user_version = ${version};`)
    })
  }
}

function readUserVersion(db: Database): number {
  const rows = db.exec('PRAGMA user_version;', { rowMode: 'array', returnValue: 'resultRows' }) as number[][]
  return rows[0]?.[0] ?? 0
}
