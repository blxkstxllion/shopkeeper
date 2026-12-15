import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { all, get, run } from '../db/query'
import { withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import type { PagedResult } from '@/types/product'
import type { AppNotification, NotificationPreferences } from '@/types/notification'

/** Ports backend/src/ShopKeeper.Application/Notifications/* - the read/preferences side
 * of the real Notifications feature. Writing a Notification row happens in
 * runtime/notify.ts (the TS analog of NotificationDispatcher), called from
 * inventory.ts/sales.ts (low stock) and runtime/reminderRunner.ts (personal reminders,
 * daily restock nudge). */

interface NotificationRow {
  [key: string]: SqlValue
  Id: string
  Type: string
  Title: string
  Message: string
  Link: string | null
  ReadAt: string | null
  CreatedAt: string
}

function mapNotificationRow(row: NotificationRow): AppNotification {
  return {
    id: row.Id,
    type: row.Type,
    title: row.Title,
    message: row.Message,
    link: row.Link,
    isRead: row.ReadAt !== null,
    createdAt: row.CreatedAt,
  }
}

export async function getNotifications(page = 1, pageSize = 30): Promise<PagedResult<AppNotification>> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const rows = await all<NotificationRow>(
      'SELECT * FROM "Notifications" WHERE "UserId" = ? ORDER BY "CreatedAt" DESC',
      [context.userId],
    )

    const totalCount = rows.length
    const safePage = Math.max(page, 1)
    const safePageSize = Math.min(Math.max(pageSize, 1), 200)
    const items = rows.slice((safePage - 1) * safePageSize, safePage * safePageSize).map(mapNotificationRow)

    return {
      items,
      totalCount,
      page: safePage,
      pageSize: safePageSize,
      totalPages: Math.max(Math.ceil(totalCount / safePageSize), 1),
    }
  })
}

export async function getUnreadNotificationCount(): Promise<number> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const row = await get<{ [key: string]: SqlValue; Count: number }>(
      'SELECT COUNT(*) AS "Count" FROM "Notifications" WHERE "UserId" = ? AND "ReadAt" IS NULL',
      [context.userId],
    )
    return row?.Count ?? 0
  })
}

export async function markNotificationRead(id: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    await run('UPDATE "Notifications" SET "ReadAt" = ?, "UpdatedAt" = ? WHERE "Id" = ? AND "ReadAt" IS NULL', [
      nowIso(),
      nowIso(),
      id,
    ])
  })
}

export async function markAllNotificationsRead(): Promise<void> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const now = nowIso()
    await run('UPDATE "Notifications" SET "ReadAt" = ?, "UpdatedAt" = ? WHERE "UserId" = ? AND "ReadAt" IS NULL', [
      now,
      now,
      context.userId,
    ])
  })
}

interface PreferenceRow {
  [key: string]: SqlValue
  NotifyOnJoinRequest: number
  NotifyOnLowStock: number
  NotifyOnDailyReminder: number
  NotifyOnPersonalReminder: number
}

/** No row yet means every type is still enabled - that's the default, not a special
 * case, matching GetNotificationPreferencesQuery.cs's own doc comment. */
export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const row = await get<PreferenceRow>(
      'SELECT "NotifyOnJoinRequest", "NotifyOnLowStock", "NotifyOnDailyReminder", "NotifyOnPersonalReminder" FROM "NotificationPreferences" WHERE "UserId" = ?',
      [context.userId],
    )

    if (!row) {
      return {
        notifyOnJoinRequest: true,
        notifyOnLowStock: true,
        notifyOnDailyReminder: true,
        notifyOnPersonalReminder: true,
      }
    }

    return {
      notifyOnJoinRequest: row.NotifyOnJoinRequest === 1,
      notifyOnLowStock: row.NotifyOnLowStock === 1,
      notifyOnDailyReminder: row.NotifyOnDailyReminder === 1,
      notifyOnPersonalReminder: row.NotifyOnPersonalReminder === 1,
    }
  })
}

export async function updateNotificationPreferences(preferences: NotificationPreferences): Promise<void> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const existing = await get('SELECT 1 FROM "NotificationPreferences" WHERE "UserId" = ?', [context.userId])
    const now = nowIso()

    if (existing) {
      await run(
        `UPDATE "NotificationPreferences"
         SET "NotifyOnJoinRequest" = ?, "NotifyOnLowStock" = ?, "NotifyOnDailyReminder" = ?, "NotifyOnPersonalReminder" = ?, "UpdatedAt" = ?
         WHERE "UserId" = ?`,
        [
          preferences.notifyOnJoinRequest ? 1 : 0,
          preferences.notifyOnLowStock ? 1 : 0,
          preferences.notifyOnDailyReminder ? 1 : 0,
          preferences.notifyOnPersonalReminder ? 1 : 0,
          now,
          context.userId,
        ],
      )
    } else {
      await run(
        `INSERT INTO "NotificationPreferences"
          ("Id", "BusinessId", "UserId", "NotifyOnJoinRequest", "NotifyOnLowStock", "NotifyOnDailyReminder", "NotifyOnPersonalReminder", "CreatedAt", "UpdatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          context.businessId,
          context.userId,
          preferences.notifyOnJoinRequest ? 1 : 0,
          preferences.notifyOnLowStock ? 1 : 0,
          preferences.notifyOnDailyReminder ? 1 : 0,
          preferences.notifyOnPersonalReminder ? 1 : 0,
          now,
          now,
        ],
      )
    }
  })
}
