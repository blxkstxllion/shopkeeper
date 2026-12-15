import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { run } from '../db/query'
import { completeSetup, createPersonalReminder } from '../api/local-edition'
import { getNotifications } from '../api/notifications'
import { runDueReminders } from './reminderRunner'

/** Proves Phase 8's OfflineReminderRunner.cs port against a real WASM SQLite database:
 * only reminders whose DueAt has passed fire (and only once), and the daily restock
 * nudge fires after 18:00 local time and never twice in the same local day. Business
 * TimeZone defaults to 'Africa/Accra' (UTC+0, no DST) from completeSetup, so UTC
 * timestamps double as "local" time directly in these tests. */
describe('offline-android reminderRunner', () => {
  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('personal reminders', () => {
    it('fires a notification for a due reminder and marks it triggered (not fired again)', async () => {
      const future = new Date(Date.now() + 60_000).toISOString()
      const reminder = await createPersonalReminder('Call supplier', future)

      // Backdate it into the past the same way sales.test.ts backdates CreatedAt -
      // createPersonalReminder itself requires a future dueAt, so this simulates time
      // having passed since it was created.
      await run('UPDATE "PersonalReminders" SET "DueAt" = ? WHERE "Id" = ?', [
        new Date(Date.now() - 60_000).toISOString(),
        reminder.id,
      ])

      await runDueReminders()
      const notifications = await getNotifications()
      expect(notifications.items.some((n) => n.type === 'PersonalReminder' && n.message === 'Call supplier')).toBe(true)

      // Running again must not re-fire it - TriggeredAt was set.
      await runDueReminders()
      const afterSecondRun = await getNotifications()
      expect(afterSecondRun.items.filter((n) => n.type === 'PersonalReminder')).toHaveLength(1)
    })

    it('does not fire a reminder that is not yet due', async () => {
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await createPersonalReminder('Not due yet', future)

      await runDueReminders()
      const notifications = await getNotifications()
      expect(notifications.items.filter((n) => n.type === 'PersonalReminder')).toHaveLength(0)
    })
  })

  describe('daily restock reminder', () => {
    it('does not fire before 18:00 local time', async () => {
      await runDueReminders(new Date('2026-01-10T12:00:00.000Z'))
      const notifications = await getNotifications()
      expect(notifications.items.filter((n) => n.type === 'DailyRestockReminder')).toHaveLength(0)
    })

    it('fires once after 18:00 local time and not again the same local day', async () => {
      await runDueReminders(new Date('2026-01-10T18:30:00.000Z'))
      const afterFirst = await getNotifications()
      expect(afterFirst.items.filter((n) => n.type === 'DailyRestockReminder')).toHaveLength(1)

      await runDueReminders(new Date('2026-01-10T20:00:00.000Z'))
      const afterSecondSameDay = await getNotifications()
      expect(afterSecondSameDay.items.filter((n) => n.type === 'DailyRestockReminder')).toHaveLength(1)

      await runDueReminders(new Date('2026-01-11T19:00:00.000Z'))
      const afterNextDay = await getNotifications()
      expect(afterNextDay.items.filter((n) => n.type === 'DailyRestockReminder')).toHaveLength(2)
    })
  })
})
