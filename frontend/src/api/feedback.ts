import axios from 'axios'
import { apiClient } from '@/lib/api-client'

export type FeedbackType = 'Bug' | 'Suggestion'

/** The offline edition's own apiClient points at the local sidecar (see offline-edition/api.ts),
 * which has no AWS/Resend credentials to send email itself - VITE_FEEDBACK_API_URL (set only in
 * .env.offline) is the hosted SaaS API's public /api/feedback endpoint instead, reached directly
 * rather than through apiClient's relative-path baseURL. The SaaS/desktop editions already point
 * apiClient at that same backend, so they just use the normal relative path. */
export async function submitFeedback(type: FeedbackType, message: string, contactEmail?: string): Promise<void> {
  const absoluteUrl: string | undefined = import.meta.env.VITE_FEEDBACK_API_URL
  const source =
    import.meta.env.VITE_EDITION === 'offline'
      ? 'offline'
      : import.meta.env.VITE_EDITION === 'android'
        ? 'android'
        : 'saas'
  const payload = { type, message, contactEmail: contactEmail || null, source }

  if (absoluteUrl) {
    await axios.post(absoluteUrl, payload)
    return
  }
  await apiClient.post('/feedback', payload)
}
