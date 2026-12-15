import { load as loadTauriStore, type Store } from '@tauri-apps/plugin-store'

/**
 * Durability fallback for devices whose WebView implements OPFS's directory API but not
 * `createSyncAccessHandle` - confirmed on a real device via engine.ts's own diagnostic
 * logging (`hasGetDirectory: true, hasSyncAccessHandle: false`). @sqlite.org/sqlite-wasm's
 * SAH-pool VFS needs the latter and has no other persistent-storage mode, so without this
 * the whole database would be pure in-memory and lost every time Android kills the app
 * process - which it can do at any time, not just on an explicit user-initiated close.
 *
 * Backed by tauri-plugin-store, the same real-file-backed plugin session-cache.ts already
 * uses for the identical reason on desktop's WebView2 (localStorage was found unreliable
 * there too) - already a proven, working dependency on this exact device (it's registered
 * unconditionally in src-tauri/src/lib.rs), so this adds no new native plugin or Android
 * permission.
 *
 * Statically imported (not a runtime `import(...)`), matching session-cache.ts's own
 * precedent and stated reason: a dynamic import of a Tauri plugin was observed to silently
 * fail specifically when served through Tauri's production asset-protocol origin
 * (http://tauri.localhost), even though the same dynamic import worked over a real HTTP
 * dev server.
 */

const STORE_FILENAME = 'offline-db-snapshot.json'
const SNAPSHOT_KEY = 'database'

let storePromise: Promise<Store> | null = null
function getStore(): Promise<Store> {
  storePromise ??= loadTauriStore(STORE_FILENAME)
  return storePromise
}

/** Base64, not the raw byte array - tauri-plugin-store serializes values as JSON, and
 * JSON.stringify on a Uint8Array produces a verbose {"0":1,"1":2,...} object instead of a
 * compact representation. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function saveSnapshot(bytes: Uint8Array): Promise<void> {
  const store = await getStore()
  await store.set(SNAPSHOT_KEY, bytesToBase64(bytes))
  await store.save()
}

export async function loadSnapshot(): Promise<Uint8Array | null> {
  const store = await getStore()
  const base64 = await store.get<string>(SNAPSHOT_KEY)
  return base64 ? base64ToBytes(base64) : null
}
