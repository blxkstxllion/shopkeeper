import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
// Absolute specifier - see LocalAuthContext.tsx's identical import for why the relative
// './api' form must never be used here (it bypasses the Android build's api alias).
import { createPersonalReminder, deletePersonalReminder, getPersonalReminders } from '@/offline-edition/api'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, FormField } from '@/components/ui/Input'
import { Alert } from '@/components/ui/Alert'
import { Skeleton } from '@/components/ui/Skeleton'
import { ApiError } from '@/lib/api-client'
import { formatDateTime } from '@/lib/format'

/** Offline-edition-only: lets the single local owner set a one-off reminder for themselves -
 * "restock sugar on Friday" - that fires a real OS toast (see ReminderToastWatcher) once due. */
export function PersonalRemindersSection() {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState('')
  const [dueAt, setDueAt] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const { data, isLoading } = useQuery({ queryKey: ['personal-reminders'], queryFn: getPersonalReminders })

  const createMutation = useMutation({
    mutationFn: () => createPersonalReminder(message.trim(), new Date(dueAt).toISOString()),
    onSuccess: () => {
      setFormError(null)
      setMessage('')
      setDueAt('')
      queryClient.invalidateQueries({ queryKey: ['personal-reminders'] })
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Unable to save that reminder.'),
  })

  const deleteMutation = useMutation({
    mutationFn: deletePersonalReminder,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['personal-reminders'] }),
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!message.trim() || !dueAt) return
    if (new Date(dueAt).getTime() <= Date.now()) {
      setFormError('Pick a time in the future.')
      return
    }
    createMutation.mutate()
  }

  const reminders = data ?? []
  const upcoming = reminders.filter((r) => !r.triggered)
  const past = reminders.filter((r) => r.triggered)

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Personal reminders</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Set a one-off reminder for yourself - it pops up as a notification once it's due.
      </p>

      <form onSubmit={handleSubmit} className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <FormField label="Reminder" htmlFor="reminder-message">
            <Input
              id="reminder-message"
              placeholder="e.g. Restock sugar and rice"
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </FormField>
        </div>
        <div>
          <FormField label="When" htmlFor="reminder-due-at">
            <Input
              id="reminder-due-at"
              type="datetime-local"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
            />
          </FormField>
        </div>
        <Button type="submit" isLoading={createMutation.isPending} disabled={!message.trim() || !dueAt}>
          Add reminder
        </Button>
      </form>

      {formError && <Alert tone="error">{formError}</Alert>}

      {isLoading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : reminders.length === 0 ? (
        <p className="text-sm text-slate-400">No reminders set yet.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {upcoming.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-slate-400">Upcoming</h3>
              {upcoming.map((r) => (
                <ReminderRow
                  key={r.id}
                  message={r.message}
                  dueAt={r.dueAt}
                  onDelete={() => deleteMutation.mutate(r.id)}
                />
              ))}
            </div>
          )}
          {past.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-slate-400">Already sent</h3>
              {past.map((r) => (
                <ReminderRow
                  key={r.id}
                  message={r.message}
                  dueAt={r.dueAt}
                  onDelete={() => deleteMutation.mutate(r.id)}
                  muted
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function ReminderRow({
  message,
  dueAt,
  onDelete,
  muted = false,
}: {
  message: string
  dueAt: string
  onDelete: () => void
  muted?: boolean
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 ${
        muted ? 'opacity-60' : ''
      }`}
    >
      <div className="min-w-0">
        <p className="truncate text-sm text-slate-800 dark:text-slate-200">{message}</p>
        <p className="text-xs text-slate-400">{formatDateTime(dueAt)}</p>
      </div>
      <button
        type="button"
        aria-label="Delete reminder"
        onClick={onDelete}
        className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  )
}
