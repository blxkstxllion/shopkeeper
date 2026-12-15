import axios from 'axios'
import { apiClient, isNetworkError } from '@/lib/api-client'
import { getAppVersion } from '@/lib/appVersion'
import {
  listPendingFeedback,
  removePendingFeedback,
  savePendingFeedback,
} from '@/features/feedback/pendingFeedbackQueue'

export type FeedbackType = 'Bug' | 'Suggestion'
export type SubmitFeedbackResult = 'sent' | 'queued'

interface FeedbackPayload {
  type: FeedbackType
  message: string
  contactEmail: string | null
  source: string
  appVersion: string | null
}

/** True only when the request never reached the server - the same "offline, not rejected"
 * distinction isNetworkError draws for apiClient's own requests (status 0), applied to the
 * raw axios call below too (no `response` at all means no response was ever received). A
 * real 4xx/5xx must surface normally, not get silently queued to fail identically later. */
function isUnreachable(err: unknown): boolean {
  return isNetworkError(err) || (axios.isAxiosError(err) && !err.response)
}

async function post(payload: FeedbackPayload): Promise<void> {
  const absoluteUrl: string | undefined = import.meta.env.VITE_FEEDBACK_API_URL
  if (absoluteUrl) {
    await axios.post(absoluteUrl, payload)
    return
  }
  await apiClient.post('/feedback', payload)
}

/** The offline edition's own apiClient points at the local sidecar (see offline-edition/api.ts),
 * which has no AWS/Resend credentials to send email itself - VITE_FEEDBACK_API_URL (set only in
 * .env.offline/.env.android) is the hosted SaaS API's public /api/feedback endpoint instead,
 * reached directly rather than through apiClient's relative-path baseURL. The SaaS/desktop
 * editions already point apiClient at that same backend, so they just use the normal relative
 * path.
 *
 * Never throws for a connectivity failure: a report typed on an offline shop PC is saved to
 * pendingFeedbackQueue and retried later (see flushPendingFeedback) instead of being lost to a
 * failed POST. A real server-side rejection (validation, rate limit) still throws normally -
 * only "the request never reached the server" gets the save-and-retry treatment. */
export async function submitFeedback(
  type: FeedbackType,
  message: string,
  contactEmail?: string,
): Promise<SubmitFeedbackResult> {
  const source =
    import.meta.env.VITE_EDITION === 'offline'
      ? 'offline'
      : import.meta.env.VITE_EDITION === 'android'
        ? 'android'
        : 'saas'
  const payload: FeedbackPayload = {
    type,
    message,
    contactEmail: contactEmail || null,
    source,
    appVersion: await getAppVersion(),
  }

  try {
    await post(payload)
    return 'sent'
  } catch (err) {
    if (!isUnreachable(err)) throw err
    await savePendingFeedback(payload)
    return 'queued'
  }
}

/** Retries every queued submission, oldest first, stopping at the first failure so a still-down
 * connection doesn't burn through retries out of order - the same "stop on first failure"
 * instinct mutationQueue's own replay loop follows. Called once on app start and again on every
 * `online` event (see App.tsx) so a report saved while offline goes out without the user having
 * to do anything else. */
export async function flushPendingFeedback(): Promise<void> {
  const pending = await listPendingFeedback()
  for (const entry of pending) {
    try {
      await post(entry)
      await removePendingFeedback(entry.id)
    } catch (err) {
      if (isUnreachable(err)) return
      // A real rejection (e.g. the message now fails validation) - drop it rather than
      // retrying forever against a server that will never accept it.
      await removePendingFeedback(entry.id)
    }
  }
}
