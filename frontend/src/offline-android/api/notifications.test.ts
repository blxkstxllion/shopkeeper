import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { notifyUser } from '../runtime/notify'
import {
  getNotificationPreferences,
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreferences,
} from './notifications'

/** Proves Phase 8's notification read/preferences handlers, and that notifyUser (the TS
 * analog of NotificationDispatcher.cs) actually respects a muted preference - the same
 * "absence of a row means enabled" default GetNotificationPreferencesQuery.cs documents. */
describe('offline-android notifications api', () => {
  let businessId: string
  let userId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    const context = await requireLocalContext()
    businessId = context.businessId
    userId = context.userId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('getNotifications / unread count / mark read', () => {
    it('round-trips creating, listing, and marking notifications read', async () => {
      await notifyUser(businessId, userId, 'LowStock', 'Low stock alert', "'Sugar' is low", '/app/inventory')
      await notifyUser(businessId, userId, 'PersonalReminder', 'Reminder', 'Call supplier', null)

      const list = await getNotifications()
      expect(list.items).toHaveLength(2)
      expect(list.items.every((n) => !n.isRead)).toBe(true)

      await expect(getUnreadNotificationCount()).resolves.toBe(2)

      await markNotificationRead(list.items[0].id)
      await expect(getUnreadNotificationCount()).resolves.toBe(1)

      await markAllNotificationsRead()
      await expect(getUnreadNotificationCount()).resolves.toBe(0)
    })
  })

  describe('getNotificationPreferences / updateNotificationPreferences', () => {
    it('defaults to every type enabled when no preference row exists', async () => {
      const prefs = await getNotificationPreferences()
      expect(prefs).toEqual({
        notifyOnJoinRequest: true,
        notifyOnLowStock: true,
        notifyOnDailyReminder: true,
        notifyOnPersonalReminder: true,
      })
    })

    it('persists updated preferences and notifyUser respects a muted type', async () => {
      await updateNotificationPreferences({
        notifyOnJoinRequest: true,
        notifyOnLowStock: false,
        notifyOnDailyReminder: true,
        notifyOnPersonalReminder: true,
      })

      const prefs = await getNotificationPreferences()
      expect(prefs.notifyOnLowStock).toBe(false)

      await notifyUser(businessId, userId, 'LowStock', 'Low stock alert', 'muted', '/app/inventory')
      const list = await getNotifications()
      expect(list.items).toHaveLength(0) // suppressed - LowStock is muted

      await notifyUser(businessId, userId, 'PersonalReminder', 'Reminder', 'not muted', null)
      const listAfter = await getNotifications()
      expect(listAfter.items).toHaveLength(1)
    })
  })
})
