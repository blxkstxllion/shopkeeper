import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { all, get, run } from '../db/query'
import { LocalAuthenticationException, LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { hashPin, verifyPin } from '../runtime/pin'

/** Ports backend/src/ShopKeeper.Application/LocalEdition/Queries/GetLocalStatusQuery.cs
 * and backend/src/ShopKeeper.Application/LocalEdition/Commands/
 * CompleteLocalSetupCommand.cs/UnlockLocalAppCommand.cs - see those files for the
 * original reasoning behind each decision carried over here. */

export interface LocalStatus {
  setupCompleted: boolean
  storeName: string | null
}

interface LocalAppSettingsRow {
  [key: string]: SqlValue
  Id: string
  StoreName: string
  PinHash: string
  FailedUnlockAttempts: number
  UnlockLockedUntil: string | null
}

export async function getStatus(): Promise<LocalStatus> {
  return withLocalErrorMapping(async () => {
    const settings = await get<LocalAppSettingsRow>('SELECT * FROM "LocalAppSettings" LIMIT 1')
    return { setupCompleted: settings !== undefined, storeName: settings?.StoreName ?? null }
  })
}

/** Same CountryByCurrency mapping CompleteLocalSetupCommand.cs uses - purely cosmetic
 * (shows up on receipts/report headers), nothing financial depends on Country the way it
 * depends on CurrencyCode, so an approximate mapping is safe here too. */
const countryByCurrency: Record<string, string> = {
  GHS: 'Ghana',
  NGN: 'Nigeria',
  KES: 'Kenya',
  ZAR: 'South Africa',
  UGX: 'Uganda',
  TZS: 'Tanzania',
  RWF: 'Rwanda',
  ZMW: 'Zambia',
  MWK: 'Malawi',
  BWP: 'Botswana',
  NAD: 'Namibia',
  MZN: 'Mozambique',
  ETB: 'Ethiopia',
  EGP: 'Egypt',
  MAD: 'Morocco',
  XOF: 'Ivory Coast',
  XAF: 'Cameroon',
  CDF: 'DR Congo',
  SLL: 'Sierra Leone',
  LRD: 'Liberia',
  AOA: 'Angola',
  MUR: 'Mauritius',
  GBP: 'United Kingdom',
  USD: 'United States',
  EUR: 'France',
  CAD: 'Canada',
  AED: 'United Arab Emirates',
  INR: 'India',
  CNY: 'China',
  AUD: 'Australia',
}

/** The entire first-run wizard, simplified from CompleteLocalSetupCommand's own already-
 * simplified desktop version: no JWT/session (IssueAsync never runs), and - since this
 * edition's schema has no Roles/RolePermissions/BusinessUsers tables at all (every
 * handler just trusts requireLocalContext(), see its own doc comment) - no role/
 * permission seeding either. Still creates a real Business/Branch/BusinessSettings/User
 * row graph, the same shape every other handler in this edition expects to already
 * exist. */
export async function completeSetup(storeName: string, currencyCode: string, pin: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const alreadySetUp = await get('SELECT 1 FROM "LocalAppSettings" LIMIT 1')
    if (alreadySetUp) {
      throw new LocalConflictException('Setup has already been completed.')
    }
    if (!/^[0-9]{4}$/.test(pin)) {
      throw new LocalConflictException('PIN must be exactly 4 digits.')
    }

    const trimmedStoreName = storeName.trim()
    const normalizedCurrency = currencyCode.trim().toUpperCase()
    const country = countryByCurrency[normalizedCurrency] ?? 'Not specified'
    const now = nowIso()

    const userId = newId()
    await run(
      `INSERT INTO "Users"
        ("Id", "CreatedAt", "Email", "EmailVerificationEnforced", "FailedLoginAttempts", "FirstName",
         "IsActive", "IsEmailVerified", "LastName", "PasswordHash", "TwoFactorEnabled", "UpdatedAt")
       VALUES (?, ?, ?, 0, 0, ?, 1, 1, ?, ?, 0, ?)`,
      [userId, now, 'owner@local.shopkeeper', 'Store', 'Owner', newId(), now],
    )

    const businessId = newId()
    await run(
      `INSERT INTO "Businesses"
        ("Id", "BusinessType", "ColorTheme", "Country", "CreatedAt", "CurrencyCode",
         "HasUnlimitedInventoryAddOn", "IsActive", "Name", "OnboardingCompleted", "OnboardingCompletedAt",
         "OnboardingStep", "PlanTier", "TimeZone", "UpdatedAt")
       VALUES (?, 'Retail', 'green', ?, ?, ?, 0, 1, ?, 1, ?, 100, 'EnterpriseAi', 'Africa/Accra', ?)`,
      [businessId, country, now, normalizedCurrency, trimmedStoreName, now, now],
    )

    await run(
      `INSERT INTO "BusinessSettings"
        ("Id", "BusinessId", "CreatedAt", "FiscalYearStartMonth", "NextRefundNumber", "NextSaleNumber",
         "RowVersion", "TaxEnabled", "TaxInclusivePricing", "TaxRatePercent", "UpdatedAt")
       VALUES (?, ?, ?, 1, 1, 1, 0, 0, 1, '0.00', ?)`,
      [newId(), businessId, now, now],
    )

    await run(
      `INSERT INTO "Branches"
        ("Id", "BusinessId", "Code", "Country", "CreatedAt", "IsActive", "IsMainBranch", "Name", "UpdatedAt")
       VALUES (?, ?, 'MAIN', ?, ?, 1, 1, 'Main', ?)`,
      [newId(), businessId, country, now, now],
    )

    const pinHash = await hashPin(pin)
    await run(
      `INSERT INTO "LocalAppSettings"
        ("Id", "CreatedAt", "FailedUnlockAttempts", "PinHash", "SetupCompletedAt", "StoreName", "UpdatedAt")
       VALUES (?, ?, 0, ?, ?, ?, ?)`,
      [newId(), now, pinHash, now, trimmedStoreName, now],
    )
  })
}

// A 4-digit PIN is only 10,000 combinations - without a lockout, an unattended app left
// open could be brute-forced in well under a minute. Same thresholds as
// UnlockLocalAppCommand.cs.
const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_DURATION_MS = 15 * 60 * 1000

export async function unlock(pin: string): Promise<boolean> {
  return withLocalErrorMapping(async () => {
    const settings = await get<LocalAppSettingsRow>('SELECT * FROM "LocalAppSettings" LIMIT 1')
    if (!settings) {
      throw new LocalAuthenticationException('Setup has not been completed yet.')
    }

    const now = Date.now()
    if (settings.UnlockLockedUntil && new Date(settings.UnlockLockedUntil).getTime() > now) {
      return false
    }

    const isCorrect = await verifyPin(pin, settings.PinHash)
    const nowIsoStr = nowIso()

    if (!isCorrect) {
      const failedAttempts = settings.FailedUnlockAttempts + 1
      const lockedUntil =
        failedAttempts >= MAX_FAILED_ATTEMPTS ? new Date(now + LOCKOUT_DURATION_MS).toISOString() : null
      await run(
        'UPDATE "LocalAppSettings" SET "FailedUnlockAttempts" = ?, "UnlockLockedUntil" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        [failedAttempts, lockedUntil, nowIsoStr, settings.Id],
      )
    } else {
      await run(
        'UPDATE "LocalAppSettings" SET "FailedUnlockAttempts" = 0, "UnlockLockedUntil" = NULL, "UpdatedAt" = ? WHERE "Id" = ?',
        [nowIsoStr, settings.Id],
      )
    }

    return isCorrect
  })
}

export interface PersonalReminder {
  id: string
  message: string
  dueAt: string
  triggered: boolean
}

interface PersonalReminderRow {
  [key: string]: SqlValue
  Id: string
  Message: string
  DueAt: string
  TriggeredAt: string | null
}

function toPersonalReminder(row: PersonalReminderRow): PersonalReminder {
  return { id: row.Id, message: row.Message, dueAt: row.DueAt, triggered: row.TriggeredAt !== null }
}

/** Ports GetPersonalRemindersQuery.cs - ordered client-side, not via ORDER BY in SQL: see
 * that file's own doc comment on why (the SQLite provider the real app runs on can't
 * translate ORDER BY on a DateTimeOffset-shaped TEXT column reliably once real date
 * comparisons are involved - sorting ISO 8601 strings lexicographically happens to work
 * for same-format timestamps, but doing it in JS after fetching keeps this handler
 * mirroring the C# original exactly rather than relying on that coincidence). */
export async function getPersonalReminders(): Promise<PersonalReminder[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<PersonalReminderRow>(
      'SELECT "Id", "Message", "DueAt", "TriggeredAt" FROM "PersonalReminders" ORDER BY "DueAt" ASC',
    )
    return rows.map(toPersonalReminder)
  })
}

export async function createPersonalReminder(message: string, dueAt: string): Promise<PersonalReminder> {
  return withLocalErrorMapping(async () => {
    const trimmed = message.trim()
    if (!trimmed) {
      throw new LocalConflictException('Message is required.')
    }
    if (trimmed.length > 500) {
      throw new LocalConflictException('Message must be 500 characters or fewer.')
    }
    if (new Date(dueAt).getTime() <= Date.now()) {
      throw new LocalConflictException('Reminder must be set for a future time.')
    }

    const business = await get<{ Id: string }>('SELECT "Id" FROM "Businesses" LIMIT 1')
    const user = await get<{ Id: string }>('SELECT "Id" FROM "Users" LIMIT 1')
    if (!business || !user) {
      throw new LocalAuthenticationException('Setup has not been completed yet.')
    }

    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "PersonalReminders" ("Id", "BusinessId", "UserId", "Message", "DueAt", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, business.Id, user.Id, trimmed, new Date(dueAt).toISOString(), now, now],
    )

    return { id, message: trimmed, dueAt: new Date(dueAt).toISOString(), triggered: false }
  })
}

export async function deletePersonalReminder(id: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const existing = await get('SELECT 1 FROM "PersonalReminders" WHERE "Id" = ?', [id])
    if (!existing) {
      throw new LocalConflictException(`Reminder ${id} was not found.`)
    }
    await run('DELETE FROM "PersonalReminders" WHERE "Id" = ?', [id])
  })
}

/** The real offline-edition's waitForBackend polls a local HTTP sidecar process to see if
 * it has finished starting up - that concept doesn't apply here, since the Android edition
 * talks to an in-process SQLite database with no separate backend process to wait for. */
export async function waitForBackend(): Promise<boolean> {
  return true
}
