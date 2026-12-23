import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { runMigrations } from './migrations'
import { loadSnapshot, saveSnapshot } from './filePersistence'

let dbPromise: Promise<Database> | null = null

/** How the current database is actually being kept durable - exposed so a future
 * on-device diagnostics screen (or startup warning) can tell the owner exactly what's
 * happening, rather than a single boolean collapsing three meaningfully different
 * situations into one. */
export type PersistenceMode = 'opfs' | 'file-backed-memory' | 'memory'

/** 'opfs': real OPFS SAH-pool VFS, the only mode SQLite itself treats as a normal
 * on-disk file - durable and fast.
 * 'file-backed-memory': the SAH-pool VFS failed (confirmed on a real device: this
 * WebView implements OPFS's directory API but not `createSyncAccessHandle`, which the
 * SAH-pool VFS requires) - the database itself runs as `:memory:`, but every write
 * triggers a background export+save to a real file via tauri-plugin-store (see
 * filePersistence.ts), and the file is re-imported on the next launch. Durable, with a
 * small window of risk if the OS kills the process between a write committing and its
 * save completing.
 * 'memory': pure in-memory, no persistence at all - Node/Vitest (where
 * @sqlite.org/sqlite-wasm only supports in-memory databases regardless - see its own
 * README) or a real device where even tauri-plugin-store is unavailable. */
export let persistenceMode: PersistenceMode = 'memory'

/** True for either real-storage mode ('opfs' or 'file-backed-memory') - kept for
 * callers that only care "will this survive a restart", not which mechanism achieves
 * it. */
export function isPersistent(): boolean {
  return persistenceMode !== 'memory'
}

let activeSqlite3: Sqlite3Static | null = null
let activeDb: Database | null = null
let saveInFlight: Promise<void> | null = null
let saveQueuedAgain = false

/**
 * Opens (or returns the already-open) local database. Exactly one instance per process -
 * every handler in this edition shares it, the same way the whole app shared one
 * AppDbContext-per-request on the C# side, just scoped to the whole process instead of
 * one request, since there is no "request" here.
 *
 * Three paths, probed in order:
 * 1. OPFS via the SAH-pool VFS (`opfs-sahpool`) - real, durable, transactional storage,
 *    and (unlike the plain OPFS VFS) does NOT require Cross-Origin-Opener-Policy/
 *    Cross-Origin-Embedder-Policy response headers, which a Tauri custom-protocol
 *    WebView has no simple way to set.
 * 2. File-backed in-memory (via tauri-plugin-store) - the fallback actually needed on a
 *    real device during Phase 9 testing: a budget Android phone's WebView supported
 *    `navigator.storage.getDirectory()` but not `createSyncAccessHandle`, which
 *    `installOpfsSAHPoolVfs` requires. See filePersistence.ts.
 * 3. Pure in-memory (`:memory:`), no persistence - Node (Vitest), since
 *    @sqlite.org/sqlite-wasm only supports in-memory databases under Node at all (see
 *    its own README), or the last-resort if even tauri-plugin-store is unavailable.
 */
export function openDatabase(): Promise<Database> {
  dbPromise ??= createDatabase()
  return dbPromise
}

/** Test-only: forces the next openDatabase() call to create a fresh instance. Each test
 * needs its own isolated in-memory database, the same reason the C# test suite builds a
 * fresh SqliteTestDatabase per test rather than sharing one across the whole run. */
export function resetDatabaseForTests(): void {
  dbPromise = null
  persistenceMode = 'memory'
  activeSqlite3 = null
  activeDb = null
  saveInFlight = null
  saveQueuedAgain = false
}

async function createDatabase(): Promise<Database> {
  const sqlite3 = await sqlite3InitModule()

  if (canUseOpfsSahPool()) {
    try {
      const poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'shopkeeper-offline' })
      persistenceMode = 'opfs'
      const db = new poolUtil.OpfsSAHPoolDb('/shopkeeper.sqlite3')
      runMigrations(db)
      return db
    } catch (err) {
      // Falls through to the file-backed-memory path below. A real device hitting this
      // branch is exactly the Phase 9 risk the implementation plan flagged - confirmed,
      // not just anticipated, via the diagnostic below on a real budget Android phone.
      console.error('OPFS SAH-pool VFS unavailable, falling back to file-backed in-memory storage', err)
      console.error(
        'OPFS diagnostic ' +
          JSON.stringify({
            isSecureContext: typeof self !== 'undefined' ? self.isSecureContext : 'no self',
            origin: typeof location !== 'undefined' ? location.origin : 'no location',
            protocol: typeof location !== 'undefined' ? location.protocol : 'no location',
            hasSyncAccessHandle:
              typeof FileSystemFileHandle !== 'undefined' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype,
            hasGetDirectory: typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function',
            errMessage: err instanceof Error ? err.message : String(err),
          }),
      )
    }
  }

  try {
    const snapshot = await loadSnapshot()
    const db = snapshot ? importDatabaseFromBytes(sqlite3, snapshot) : new sqlite3.oo1.DB(':memory:', 'c')
    runMigrations(db)
    persistenceMode = 'file-backed-memory'
    activeSqlite3 = sqlite3
    activeDb = db
    registerFlushOnHide()
    return db
  } catch (err) {
    // tauri-plugin-store itself unavailable/failed - last resort, matches the original
    // pre-Phase-9 behavior exactly, just reached one level deeper. This is also the
    // path Vitest always takes: jsdom defines `window`, so there's no cheap "are we in
    // a browser at all" check that distinguishes it from a real WebView up front, but
    // @tauri-apps/plugin-store's load() has no real Tauri IPC bridge to call there and
    // throws, landing here - console.error below is expected test-run noise, not a
    // bug, the same way it already was before this fallback existed.
    console.error('File-backed persistence unavailable, falling back to pure in-memory storage', err)
    persistenceMode = 'memory'
    const db = new sqlite3.oo1.DB(':memory:', 'c')
    runMigrations(db)
    return db
  }
}

function canUseOpfsSahPool(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof Atomics !== 'undefined'
  )
}

/** The documented sqlite-wasm pattern for restoring a previously-exported database:
 * open an empty :memory: DB, then deserialize the saved bytes into its "main" schema.
 * SQLITE_DESERIALIZE_FREEONCLOSE lets sqlite3 own and free the WASM buffer when the DB
 * closes (no manual dealloc needed); SQLITE_DESERIALIZE_RESIZEABLE is required for the
 * restored DB to keep accepting writes (plain deserialize without it treats the backing
 * buffer as presentation-only, i.e. read-mostly, matching real sqlite3 C API behavior). */
function importDatabaseFromBytes(sqlite3: Sqlite3Static, bytes: Uint8Array): Database {
  const db = new sqlite3.oo1.DB(':memory:', 'c')
  const ptr = sqlite3.wasm.allocFromTypedArray(bytes)
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer!,
    'main',
    ptr,
    bytes.length,
    bytes.length,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
  )
  db.checkRc(rc)
  return db
}

/** Called after every completed write (see db/query.ts's run()/withTransaction()) when
 * running in 'file-backed-memory' mode - a no-op in every other mode. Coalesces bursts
 * of writes into a single trailing save rather than a fixed debounce delay: if a save is
 * already in flight when another write completes, one more save is queued to run
 * immediately after, so the on-disk snapshot can never fall more than one save-cycle
 * behind the last completed write. */
export function notifyWrite(): void {
  if (persistenceMode !== 'file-backed-memory') return
  triggerSave()
}

function triggerSave(): void {
  if (saveInFlight) {
    saveQueuedAgain = true
    return
  }
  saveInFlight = performSave().finally(() => {
    saveInFlight = null
    if (saveQueuedAgain) {
      saveQueuedAgain = false
      triggerSave()
    }
  })
}

async function performSave(): Promise<void> {
  if (!activeSqlite3 || !activeDb) return
  try {
    const bytes = activeSqlite3.capi.sqlite3_js_db_export(activeDb.pointer!)
    await saveSnapshot(bytes)
  } catch (err) {
    console.error('Failed to save database snapshot', err)
  }
}

let flushListenerRegistered = false

/** Android can kill the app process the instant it's backgrounded, with no guaranteed
 * event after that point - `visibilitychange` firing 'hidden' is the standard web
 * signal that fires reliably *before* that happens, so this is the best available
 * moment to flush any write that completed since the last save finished. */
function registerFlushOnHide(): void {
  if (flushListenerRegistered || typeof document === 'undefined') return
  flushListenerRegistered = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      triggerSave()
    }
  })
}
