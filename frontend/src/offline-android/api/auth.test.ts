import { describe, it, expect, afterEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { getCurrentUser } from './auth'

/** Proves the LocalAuthContext.refreshUser() dependency this edition needs to reach
 * 'unlocked': after setup, getCurrentUser returns a real fabricated owner User backed by
 * the actual Users/Businesses rows setup wrote - not a mock. */
describe('offline-android auth api getCurrentUser', () => {
  afterEach(() => {
    resetDatabaseForTests()
  })

  it('throws a 401 ApiError before setup has run', async () => {
    await expect(getCurrentUser()).rejects.toMatchObject({ status: 401 })
  })

  it('returns the single owner user with a sole, owning business membership', async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')

    const user = await getCurrentUser()
    expect(user.email).toBe('owner@local.shopkeeper')
    expect(user.firstName).toBe('Store')
    expect(user.lastName).toBe('Owner')
    expect(user.isEmailVerified).toBe(true)
    expect(user.mustVerifyEmail).toBe(false)
    expect(user.businesses).toHaveLength(1)
    expect(user.businesses[0]).toMatchObject({
      businessName: 'Ama’s Store',
      roleName: 'Owner',
      isOwner: true,
      onboardingCompleted: true,
      currencyCode: 'GHS',
    })
  })
})
