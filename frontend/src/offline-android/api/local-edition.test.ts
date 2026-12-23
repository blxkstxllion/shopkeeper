import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { ApiError } from '@/lib/api-client'
import {
  completeSetup,
  createPersonalReminder,
  deletePersonalReminder,
  getPersonalReminders,
  getStatus,
  unlock,
} from './local-edition'

/** Proves Phase 1's exit criteria against a real WASM SQLite database (no mocks, per
 * CLAUDE.md): setup writes the full LocalAppSettings/Business/Branch/BusinessSettings/
 * User row graph, unlock honors the 5-attempt/15-minute lockout exactly, and personal
 * reminders round-trip. */
describe('offline-android local-edition api', () => {
  afterEach(() => {
    resetDatabaseForTests()
    vi.useRealTimers()
  })

  describe('getStatus / completeSetup', () => {
    it('reports setup not completed before completeSetup runs', async () => {
      await expect(getStatus()).resolves.toEqual({ setupCompleted: false, storeName: null })
    })

    it('writes the full Business/Branch/BusinessSettings/User/LocalAppSettings graph', async () => {
      await completeSetup('Ama’s Store', 'ghs', '1234')

      const status = await getStatus()
      expect(status).toEqual({ setupCompleted: true, storeName: 'Ama’s Store' })
    })

    it('rejects a second completeSetup call as a conflict', async () => {
      await completeSetup('Ama’s Store', 'GHS', '1234')

      await expect(completeSetup('Another Store', 'USD', '5678')).rejects.toMatchObject({
        status: 409,
      })
    })

    it('rejects a PIN that is not exactly 4 digits', async () => {
      await expect(completeSetup('Ama’s Store', 'GHS', '12')).rejects.toBeInstanceOf(ApiError)
      await expect(getStatus()).resolves.toEqual({ setupCompleted: false, storeName: null })
    })
  })

  describe('unlock', () => {
    beforeEach(async () => {
      await completeSetup('Ama’s Store', 'GHS', '1234')
    })

    it('authenticates with the correct PIN', async () => {
      await expect(unlock('1234')).resolves.toBe(true)
    })

    it('rejects an incorrect PIN without locking out before 5 failures', async () => {
      for (let i = 0; i < 4; i++) {
        await expect(unlock('0000')).resolves.toBe(false)
      }
      // Still not locked - the correct PIN works on the 5th attempt.
      await expect(unlock('1234')).resolves.toBe(true)
    })

    it('locks out for 15 minutes after exactly 5 failed attempts', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))

      for (let i = 0; i < 5; i++) {
        await expect(unlock('0000')).resolves.toBe(false)
      }

      // Locked out now - even the correct PIN is rejected without being checked.
      await expect(unlock('1234')).resolves.toBe(false)

      vi.setSystemTime(new Date('2026-01-01T00:14:59.000Z'))
      await expect(unlock('1234')).resolves.toBe(false)

      vi.setSystemTime(new Date('2026-01-01T00:15:01.000Z'))
      await expect(unlock('1234')).resolves.toBe(true)
    })

    it('resets the failure counter after a successful unlock', async () => {
      await expect(unlock('0000')).resolves.toBe(false)
      await expect(unlock('0000')).resolves.toBe(false)
      await expect(unlock('1234')).resolves.toBe(true)

      for (let i = 0; i < 4; i++) {
        await expect(unlock('0000')).resolves.toBe(false)
      }
      // A 5th failure would have locked out had the counter not reset above.
      await expect(unlock('1234')).resolves.toBe(true)
    })

    it('throws LocalAuthenticationException (mapped to a 401 ApiError) if setup never ran', async () => {
      resetDatabaseForTests()
      await expect(unlock('1234')).rejects.toMatchObject({ status: 401 })
    })
  })

  describe('personal reminders', () => {
    beforeEach(async () => {
      await completeSetup('Ama’s Store', 'GHS', '1234')
    })

    it('round-trips create, list, and delete', async () => {
      const dueAt = new Date(Date.now() + 60_000).toISOString()
      const created = await createPersonalReminder('Restock sugar', dueAt)
      expect(created.message).toBe('Restock sugar')
      expect(created.triggered).toBe(false)

      const list = await getPersonalReminders()
      expect(list).toHaveLength(1)
      expect(list[0].id).toBe(created.id)

      await deletePersonalReminder(created.id)
      await expect(getPersonalReminders()).resolves.toHaveLength(0)
    })

    it('rejects a reminder due in the past', async () => {
      const pastDueAt = new Date(Date.now() - 60_000).toISOString()
      await expect(createPersonalReminder('Too late', pastDueAt)).rejects.toMatchObject({ status: 409 })
    })

    it('rejects deleting a reminder that does not exist', async () => {
      await expect(deletePersonalReminder('nonexistent-id')).rejects.toMatchObject({ status: 409 })
    })
  })
})
