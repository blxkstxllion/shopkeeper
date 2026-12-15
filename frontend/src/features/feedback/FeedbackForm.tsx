import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { submitFeedback, type FeedbackType } from '@/api/feedback'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, FormField } from '@/components/ui/Input'
import { Alert } from '@/components/ui/Alert'
import { ApiError } from '@/lib/api-client'

const MAX_MESSAGE_LENGTH = 2000

/** Shared between the SaaS and Offline editions - unlike PersonalRemindersSection, there's no
 * reason to withhold this from SaaS users, and the Offline Edition needs it most since there's
 * no other way for a user with no account to reach us at all. See api/feedback.ts for how the
 * two editions route the request differently. */
export function FeedbackForm() {
  const [type, setType] = useState<FeedbackType>('Bug')
  const [message, setMessage] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [serverError, setServerError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () => submitFeedback(type, message.trim(), contactEmail.trim() || undefined),
    onSuccess: (result) => {
      setServerError(null)
      setSuccessMessage(
        result === 'queued'
          ? "Saved - no internet right now, but we'll send it the moment you're back online."
          : "Thanks - we've got it.",
      )
      setMessage('')
      setContactEmail('')
      setTimeout(() => setSuccessMessage(null), 5000)
    },
    onError: (err) =>
      setServerError(err instanceof ApiError ? err.message : 'Unable to send that right now. Please try again.'),
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!message.trim()) return
    mutation.mutate()
  }

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Send feedback</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Found a bug, or have an idea? Tell us directly - it goes straight to the people building this.
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        {serverError && <Alert tone="error">{serverError}</Alert>}
        {successMessage && <Alert tone="success">{successMessage}</Alert>}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setType('Bug')}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              type === 'Bug'
                ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Report a bug
          </button>
          <button
            type="button"
            onClick={() => setType('Suggestion')}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              type === 'Suggestion'
                ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Suggest something
          </button>
        </div>

        <FormField label="What's going on?" htmlFor="feedback-message">
          <textarea
            id="feedback-message"
            rows={4}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder={
              type === 'Bug'
                ? 'What happened, and what did you expect instead?'
                : 'What would make this app more useful to you?'
            }
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </FormField>

        <FormField label="Your email (optional)" htmlFor="feedback-contact-email" hint="Only if you'd like a reply.">
          <Input
            id="feedback-contact-email"
            type="email"
            placeholder="you@example.com"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
          />
        </FormField>

        <div className="flex justify-end">
          <Button type="submit" isLoading={mutation.isPending} disabled={!message.trim()}>
            Send
          </Button>
        </div>
      </form>
    </Card>
  )
}
