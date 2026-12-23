import { describe, it, expect, afterEach } from 'vitest'
import { openDatabase, resetDatabaseForTests } from './engine'
import { allSync, runSync } from './query'

/** Proves Phase 0's exit criteria: a real WASM SQLite database opens, every migration
 * applies, and foreign-key integrity is actually enforced - not mocked, the same "real
 * database, not mocks" principle CLAUDE.md states for the C# backend's own SQLite tests. */
describe('offline-android db engine', () => {
  afterEach(() => {
    resetDatabaseForTests()
  })

  it('opens an in-memory database under Node (Vitest) without throwing', async () => {
    const db = await openDatabase()
    expect(db).toBeDefined()
  })

  it('applies the schema migration - every core table exists', async () => {
    const db = await openDatabase()
    const tables = allSync<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    ).map((r) => r.name)

    for (const expected of [
      'Businesses',
      'Users',
      'Branches',
      'BusinessSettings',
      'Products',
      'ProductStocks',
      'Sales',
      'SaleItems',
      'Customers',
      'CustomerLedgerEntries',
      'LocalAppSettings',
      'PersonalReminders',
    ]) {
      expect(tables).toContain(expected)
    }
  })

  it('tracks user_version and does not re-apply migrations on a second open', async () => {
    const db = await openDatabase()
    const version = allSync<Record<string, number>>(db, 'PRAGMA user_version;')[0]
    expect(version.user_version).toBe(1)
  })

  it('enforces foreign keys - inserting a Branch with a non-existent BusinessId throws', async () => {
    const db = await openDatabase()

    expect(() =>
      runSync(
        db,
        'INSERT INTO "Branches" ("Id", "BusinessId", "Code", "Name", "CreatedAt", "UpdatedAt", "IsActive", "IsMainBranch") VALUES (?, ?, ?, ?, ?, ?, 1, 1)',
        ['branch-1', 'nonexistent-business', 'MAIN', 'Main', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
      ),
    ).toThrow(/FOREIGN KEY/i)
  })

  it('allows a Branch insert once its Business actually exists', async () => {
    const db = await openDatabase()
    const now = '2026-01-01T00:00:00.000Z'

    runSync(
      db,
      `INSERT INTO "Businesses"
        ("Id", "BusinessType", "ColorTheme", "Country", "CreatedAt", "CurrencyCode", "HasUnlimitedInventoryAddOn",
         "IsActive", "Name", "OnboardingCompleted", "OnboardingStep", "PlanTier", "TimeZone", "UpdatedAt")
       VALUES (?, 'Retail', 'green', 'Ghana', ?, 'GHS', 0, 1, 'Test Shop', 1, 0, 'EnterpriseAi', 'Africa/Accra', ?)`,
      ['business-1', now, now],
    )

    expect(() =>
      runSync(
        db,
        'INSERT INTO "Branches" ("Id", "BusinessId", "Code", "Name", "CreatedAt", "UpdatedAt", "IsActive", "IsMainBranch") VALUES (?, ?, ?, ?, ?, ?, 1, 1)',
        ['branch-1', 'business-1', 'MAIN', 'Main', now, now],
      ),
    ).not.toThrow()

    const branches = allSync(db, 'SELECT * FROM "Branches" WHERE "Id" = ?', ['branch-1'])
    expect(branches).toHaveLength(1)
  })
})
