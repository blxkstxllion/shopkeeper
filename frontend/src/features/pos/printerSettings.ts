import { load as loadTauriStore, type Store } from '@tauri-apps/plugin-store'

const STORAGE_KEY = 'shopkeeper.receipt-printer'

export interface SavedPrinter {
  identifier: string
  name: string
}

// Statically imported, same reasoning as session-cache.ts and appVersion.ts - a dynamic
// import of a Tauri module can silently fail to fetch under Tauri's asset-protocol origin.
let tauriStorePromise: Promise<Store> | null = null
function getTauriStore() {
  tauriStorePromise ??= loadTauriStore('printer-settings.json')
  return tauriStorePromise
}

/** The shop owner picks their paired receipt printer once in Settings; this remembers it so
 * every sale's receipt prints there without asking again. Android-only - the Offline Edition
 * still uses window.print() to a real OS print dialog. */
export async function saveSelectedPrinter(printer: SavedPrinter): Promise<void> {
  const store = await getTauriStore()
  await store.set(STORAGE_KEY, printer)
  await store.save()
}

export async function getSelectedPrinter(): Promise<SavedPrinter | null> {
  const store = await getTauriStore()
  return (await store.get<SavedPrinter>(STORAGE_KEY)) ?? null
}

export async function clearSelectedPrinter(): Promise<void> {
  const store = await getTauriStore()
  await store.delete(STORAGE_KEY)
  await store.save()
}
