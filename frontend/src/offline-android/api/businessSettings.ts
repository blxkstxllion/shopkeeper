import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { nowIso } from '../db/ids'
import { fromCents, toCents } from '../db/money'
import { get, run } from '../db/query'
import { LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import type { BusinessSettings, UpdateBusinessProfilePayload, UpdateTaxSettingsPayload } from '@/types/businessSettings'

/** Ports backend/src/ShopKeeper.Application/BusinessSettings/{Commands,Queries}/*.cs - a
 * straight join of the single Businesses row (profile fields) and its 1:1 BusinessSettings
 * row (tax/fiscal fields), matching GetBusinessSettingsQuery.cs's shape exactly. */

interface SettingsRow {
  [key: string]: SqlValue
  BusinessId: string
  Name: string
  LegalName: string | null
  BusinessType: string
  BusinessTypeOther: string | null
  Country: string
  CurrencyCode: string
  TimeZone: string
  LogoUrl: string | null
  ColorTheme: string
  TaxEnabled: number
  TaxIdNumber: string | null
  TaxRatePercent: string
  TaxInclusivePricing: number
}

function mapSettingsRow(row: SettingsRow): BusinessSettings {
  return {
    businessId: row.BusinessId,
    name: row.Name,
    legalName: row.LegalName,
    businessType: row.BusinessType,
    businessTypeOther: row.BusinessTypeOther,
    country: row.Country,
    currencyCode: row.CurrencyCode,
    timeZone: row.TimeZone,
    logoUrl: row.LogoUrl,
    colorTheme: row.ColorTheme,
    taxEnabled: row.TaxEnabled === 1,
    taxIdNumber: row.TaxIdNumber,
    taxRatePercent: Number(row.TaxRatePercent),
    taxInclusivePricing: row.TaxInclusivePricing === 1,
  }
}

export async function getBusinessSettings(): Promise<BusinessSettings> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const row = await get<SettingsRow>(
      `SELECT
         b."Id" AS "BusinessId", b."Name", b."LegalName", b."BusinessType", b."BusinessTypeOther",
         b."Country", b."CurrencyCode", b."TimeZone", b."LogoUrl", b."ColorTheme",
         s."TaxEnabled", s."TaxIdNumber", s."TaxRatePercent", s."TaxInclusivePricing"
       FROM "Businesses" b
       JOIN "BusinessSettings" s ON s."BusinessId" = b."Id"
       WHERE b."Id" = ?`,
      [context.businessId],
    )
    if (!row) {
      throw new LocalConflictException('Setup has not been completed yet.')
    }
    return mapSettingsRow(row)
  })
}

export async function updateBusinessProfile(
  payload: UpdateBusinessProfilePayload & { clientRequestId?: string },
): Promise<void> {
  return withLocalErrorMapping(async () => {
    const trimmedName = payload.name.trim()
    if (!trimmedName) {
      throw new LocalConflictException('Business name is required.')
    }
    const context = await requireLocalContext()

    await run(
      `UPDATE "Businesses" SET "Name" = ?, "LegalName" = ?, "TimeZone" = ?, "ColorTheme" = ?, "UpdatedAt" = ?
       WHERE "Id" = ?`,
      [trimmedName, payload.legalName || null, payload.timeZone, payload.colorTheme, nowIso(), context.businessId],
    )
  })
}

export async function updateTaxSettings(
  payload: UpdateTaxSettingsPayload & { clientRequestId?: string },
): Promise<void> {
  return withLocalErrorMapping(async () => {
    if (payload.taxRatePercent < 0 || payload.taxRatePercent > 100) {
      throw new LocalConflictException('Tax rate must be between 0 and 100.')
    }
    const context = await requireLocalContext()

    await run(
      `UPDATE "BusinessSettings"
       SET "TaxEnabled" = ?, "TaxIdNumber" = ?, "TaxRatePercent" = ?, "TaxInclusivePricing" = ?, "UpdatedAt" = ?
       WHERE "BusinessId" = ?`,
      [
        payload.taxEnabled ? 1 : 0,
        payload.taxIdNumber || null,
        fromCents(toCents(payload.taxRatePercent.toFixed(2))),
        payload.taxInclusivePricing ? 1 : 0,
        nowIso(),
        context.businessId,
      ],
    )
  })
}
