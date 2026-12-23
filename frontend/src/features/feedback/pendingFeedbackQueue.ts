import { load as loadTauriStore, type Store } from '@tauri-apps/plugin-store'
import { isTauri } from '@tauri-apps/api/core'
import type { FeedbackType } from '@/api/feedback'

const STORAGE_KEY = 'shopkeeper.pending-feedback'

export interface PendingFeedback {
  id: string
  type: FeedbackType
  message: string
  contactEmail: string | null
  source: string
  appVersion: string | null
  queuedAt: string
}

// Statically imported, same reasoning as session-cache.ts and appVersion.ts - a dynamic
// import of a Tauri module can silently fail to fetch under Tauri's asset-protocol origin.
let tauriStorePromise: Promise<Store> | null = null
function getTauriStore() {
  tauriStorePromise ??= loadTauriStore('pending-feedback.json')
  return tauriStorePromise
}

async function readAll(): Promise<PendingFeedback[]> {
  if (isTauri()) {
    const store = await getTauriStore()
    return (await store.get<PendingFeedback[]>(STORAGE_KEY)) ?? []
  }
  const raw = localStorage.getItem(STORAGE_KEY)
  return raw ? (JSON.parse(raw) as PendingFeedback[]) : []
}

async function writeAll(entries: PendingFeedback[]): Promise<void> {
  if (isTauri()) {
    const store = await getTauriStore()
    await store.set(STORAGE_KEY, entries)
    await store.save()
    return
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

/**
 * Holds feedback submissions that couldn't reach the server (no internet, the host is down)
 * so they survive a closed app and get retried once connectivity is back - see
 * flushPendingFeedback in api/feedback.ts for the retry side. Backed by tauri-plugin-store on
 * the Tauri-shelled editions and localStorage on the SaaS web app, same split as
 * session-cache.ts and for the same reason (WebView2's localStorage isn't reliably durable
 * across an app restart there).
 */
export async function savePendingFeedback(entry: Omit<PendingFeedback, 'id' | 'queuedAt'>): Promise<void> {
  const all = await readAll()
  all.push({ ...entry, id: crypto.randomUUID(), queuedAt: new Date().toISOString() })
  await writeAll(all)
}

export async function listPendingFeedback(): Promise<PendingFeedback[]> {
  return readAll()
}

export async function removePendingFeedback(id: string): Promise<void> {
  const all = await readAll()
  await writeAll(all.filter((entry) => entry.id !== id))
}
