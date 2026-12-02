import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { getNotifications } from '@/api/notifications'

const POLL_INTERVAL_MS = 30_000

/**
 * Offline-edition-only: fires a real OS toast (not just the in-app bell badge) whenever a new
 * notification lands - tester feedback specifically asked for reminders that "pop as a
 * notification", not something only visible by opening NotificationBell's dropdown. Polls
 * independently of NotificationBell (which only fetches the list while its own dropdown is open)
 * so a toast can fire even if the user never opens it. Mounted once near the root of
 * OfflineAppRouter, same lifetime as the app session.
 */
export function ReminderToastWatcher() {
  // null until the first fetch resolves - used to seed "already seen" without toasting for
  // notifications that existed before this component ever mounted (e.g. a low-stock alert from
  // yesterday that's simply still unread). Only ids seen *after* that first fetch should toast.
  const seenIds = useRef<Set<string> | null>(null)

  useEffect(() => {
    void (async () => {
      if (!(await isPermissionGranted())) {
        await requestPermission()
      }
    })()
  }, [])

  const { data } = useQuery({
    queryKey: ['notifications', 'toast-watch'],
    queryFn: () => getNotifications(1, 10),
    refetchInterval: POLL_INTERVAL_MS,
  })

  useEffect(() => {
    if (!data) return

    if (seenIds.current === null) {
      seenIds.current = new Set(data.items.map((n) => n.id))
      return
    }

    for (const notification of data.items) {
      if (seenIds.current.has(notification.id)) continue
      seenIds.current.add(notification.id)
      void sendNotification({ title: notification.title, body: notification.message })
    }
  }, [data])

  return null
}
