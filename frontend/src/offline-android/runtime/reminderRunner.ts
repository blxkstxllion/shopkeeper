import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { all, get, run } from '../db/query'
import { notifyUser } from './notify'

/**
 * Ports backend/src/ShopKeeper.Infrastructure/BackgroundJobs/OfflineReminderRunner.cs -
 * polls for personal reminders whose DueAt has passed, and whether today's daily
 * restock nudge has already gone out. The real runner is a 15-minute-tick
 * BackgroundService; here it's a plain function called on the same cadence by
 * offline-android/ReminderRunner.tsx's setInterval (there is no hosted-service concept
 * in a WebView).
 */

/** Chosen to land after a typical shop's closing time without being so late the owner's
 * already asleep - matches OfflineReminderRunner.cs's own DailyReminderLocalTime. */
const DAILY_REMINDER_LOCAL_HOUR = 18

function localDateString(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function localHour(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: false }).formatToParts(date)
  const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '0'
  return Number(hourPart) % 24
}

export async function runDueReminders(now: Date = new Date()): Promise<void> {
  await runPersonalReminders(now)
  await runDailyRestockReminder(now)
}

async function runPersonalReminders(now: Date): Promise<void> {
  const pending = await all<{
    [key: string]: SqlValue
    Id: string
    BusinessId: string
    UserId: string
    Message: string
    DueAt: string
  }>('SELECT "Id", "BusinessId", "UserId", "Message", "DueAt" FROM "PersonalReminders" WHERE "TriggeredAt" IS NULL')

  const nowIsoStr = now.toISOString()
  const due = pending.filter((reminder) => reminder.DueAt <= nowIsoStr)

  for (const reminder of due) {
    await notifyUser(reminder.BusinessId, reminder.UserId, 'PersonalReminder', 'Reminder', reminder.Message, null, now)
    await run('UPDATE "PersonalReminders" SET "TriggeredAt" = ?, "UpdatedAt" = ? WHERE "Id" = ?', [
      nowIsoStr,
      nowIsoStr,
      reminder.Id,
    ])
  }
}

async function runDailyRestockReminder(now: Date): Promise<void> {
  // Setup not completed yet (no business exists) is the common case on a fresh
  // install - nothing to remind anyone about, matching OfflineReminderRunner.cs.
  const business = await get<{ [key: string]: SqlValue; Id: string; TimeZone: string }>(
    'SELECT "Id", "TimeZone" FROM "Businesses" LIMIT 1',
  )
  if (!business) return

  if (localHour(now, business.TimeZone) < DAILY_REMINDER_LOCAL_HOUR) return

  const owner = await get<{ [key: string]: SqlValue; Id: string }>('SELECT "Id" FROM "Users" LIMIT 1')
  if (!owner) return

  const today = localDateString(now, business.TimeZone)
  const lastSent = await get<{ [key: string]: SqlValue; CreatedAt: string }>(
    `SELECT "CreatedAt" FROM "Notifications" WHERE "BusinessId" = ? AND "Type" = 'DailyRestockReminder' ORDER BY "CreatedAt" DESC LIMIT 1`,
    [business.Id],
  )
  if (lastSent && localDateString(new Date(lastSent.CreatedAt), business.TimeZone) === today) return

  await notifyUser(
    business.Id,
    owner.Id,
    'DailyRestockReminder',
    "Update today's stock",
    "Don't forget to record today's sales and restock anything running low before you close up.",
    '/app/inventory',
    now,
  )
}
