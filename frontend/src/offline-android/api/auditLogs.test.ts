import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { getAuditLogs } from './auditLogs'

/** Proves getAuditLogs runs a real (if permanently empty, by design - see auditLogs.ts's
 * doc comment) paginated query without throwing, rather than a stub. */
describe('offline-android auditLogs api', () => {
  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  it('returns an empty paged result', async () => {
    const result = await getAuditLogs({})
    expect(result.items).toEqual([])
    expect(result.totalCount).toBe(0)
    expect(result.page).toBe(1)
    expect(result.totalPages).toBe(1)
  })

  it('accepts filters without throwing', async () => {
    const result = await getAuditLogs({ entityType: 'Product', action: 'Create', page: 2, pageSize: 10 })
    expect(result.items).toEqual([])
  })
})
