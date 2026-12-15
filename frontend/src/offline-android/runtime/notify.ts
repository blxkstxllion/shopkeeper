import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId } from '../db/ids'
import { getSync, runSync, withTransaction } from '../db/query'

/**
 * TS analog of NotificationDispatcher.cs, collapsed from "fan out to every owner who
 * hasn't muted this type" down to "the single local owner, if they haven't muted this
 * type" - there's exactly one user in this edition (see localContext.ts's doc comment),
 * so the real dispatcher's BusinessUsers/NotificationPreferences join over multiple
 * owners has nothing to fan out to.
 */

type NotificationType = 'LowStock' | 'DailyRestockReminder' | 'PersonalReminder'

interface PreferenceRow {
  [key: string]: SqlValue
  NotifyOnLowStock: number
  NotifyOnDailyReminder: number
  NotifyOnPersonalReminder: number
}

function isEnabled(preference: PreferenceRow | undefined, type: NotificationType): boolean {
  // Absence of a preference row means every type is still enabled by default - matches
  // GetNotificationPreferencesQuery.cs's own doc comment, not a special case to handle.
  if (!preference) return true
  switch (type) {
    case 'LowStock':
      return preference.NotifyOnLowStock === 1
    case 'DailyRestockReminder':
      return preference.NotifyOnDailyReminder === 1
    case 'PersonalReminder':
      return preference.NotifyOnPersonalReminder === 1
  }
}

/** Sync core - for callers already inside a db.transaction() callback (e.g.
 * createSale's low-stock check), which must stay synchronous throughout. `now` defaults
 * to the real clock but is accepted explicitly so callers that already take `now` as a
 * parameter for their own testability (the reminder runner - see
 * OfflineReminderRunner.cs's own doc comment on why) can stamp CreatedAt from that same
 * simulated clock rather than silently reading the real one here instead, which would
 * make e.g. the daily-restock dedup check compare two different clocks against each
 * other in a test. */
export function notifyUserSync(
  db: Database,
  businessId: string,
  userId: string,
  type: NotificationType,
  title: string,
  message: string,
  link: string | null,
  now: Date = new Date(),
): void {
  const preference = getSync<PreferenceRow>(
    db,
    'SELECT "NotifyOnLowStock", "NotifyOnDailyReminder", "NotifyOnPersonalReminder" FROM "NotificationPreferences" WHERE "UserId" = ?',
    [userId],
  )
  if (!isEnabled(preference, type)) return

  const nowIsoStr = now.toISOString()
  runSync(
    db,
    `INSERT INTO "Notifications" ("Id", "BusinessId", "UserId", "Type", "Title", "Message", "Link", "CreatedAt", "UpdatedAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [newId(), businessId, userId, type, title, message, link, nowIsoStr, nowIsoStr],
  )
}

/** Async wrapper - for callers not already inside a sync transaction (e.g. adjustStock,
 * the reminder runner). */
export async function notifyUser(
  businessId: string,
  userId: string,
  type: NotificationType,
  title: string,
  message: string,
  link: string | null,
  now?: Date,
): Promise<void> {
  await withTransaction((db) => notifyUserSync(db, businessId, userId, type, title, message, link, now))
}
