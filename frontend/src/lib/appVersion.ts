import { isTauri } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'

/**
 * Statically imported, not a runtime `import('@tauri-apps/api/app')` - see session-cache.ts's
 * doc comment for why a dynamic import of a Tauri module is unsafe here (it gets code-split
 * into a chunk that can silently fail to fetch under Tauri's tauri://-protocol origin). Merely
 * importing these modules has no side effect outside a real Tauri webview, so this is safe to
 * ship in the SaaS web bundle too.
 *
 * isTauri() (not a Vite MODE==='tauri' string check) is what correctly covers both the Offline
 * Edition (`--mode offline`) and the Android edition (`--mode android`) with one check - MODE's
 * value differs per edition, but isTauri() asks the actual runtime instead of a build-time string.
 *
 * Returns null for the SaaS web app, which has no single installed "version" to report - it's
 * continuously deployed, so there's nothing meaningful to attach.
 */
export async function getAppVersion(): Promise<string | null> {
  if (!isTauri()) return null
  try {
    return await getVersion()
  } catch {
    return null
  }
}
