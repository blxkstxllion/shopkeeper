import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { fromCents, toCents } from '../db/money'
import { all, get, run } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import type { PagedResult } from '@/types/product'
import type {
  CreateCustomerPayload,
  Customer,
  CustomerDetail,
  CustomerLedgerEntry,
  RecordCustomerPaymentPayload,
  UpdateCustomerPayload,
} from '@/types/customer'

/** Ports backend/src/ShopKeeper.Application/Customers/{Commands,Queries}/*.cs. */

export interface GetCustomersParams {
  search?: string
  activeOnly?: boolean
  page?: number
  pageSize?: number
}

interface CustomerRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Phone: string | null
  Email: string | null
  Address: string | null
  IsActive: number
  CurrentBalance: string
  RowVersion: number
}

function mapCustomerRow(row: CustomerRow): Customer {
  return {
    id: row.Id,
    name: row.Name,
    phone: row.Phone,
    email: row.Email,
    address: row.Address,
    isActive: row.IsActive === 1,
    currentBalance: Number(fromCents(toCents(row.CurrentBalance))),
    balanceRowVersion: row.RowVersion,
  }
}

export async function getCustomers(params: GetCustomersParams): Promise<PagedResult<Customer>> {
  return withLocalErrorMapping(async () => {
    const conditions: string[] = []
    const values: SqlValue[] = []

    if (params.activeOnly) {
      conditions.push('"IsActive" = 1')
    }
    if (params.search?.trim()) {
      const term = `%${params.search.trim()}%`
      conditions.push('("Name" LIKE ? OR "Phone" LIKE ? OR "Email" LIKE ?)')
      values.push(term, term, term)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = await all<CustomerRow>(`SELECT * FROM "Customers" ${where} ORDER BY "Name"`, values)

    const totalCount = rows.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items = rows.slice((page - 1) * pageSize, page * pageSize).map(mapCustomerRow)

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}

/** TotalSpend/AverageSale/LastPurchaseAt are real aggregates over this customer's Sale
 * history, computed in JS after one fetch (not SQL SUM/MAX) - matches
 * GetCustomerDetailQuery.cs's own doc comment on why (ordering/aggregating a
 * DateTimeOffset-shaped TEXT column isn't reliable in SQL here either way, so this
 * mirrors the exact same approach rather than relying on a coincidence). Voided sales
 * are excluded, matching every other revenue figure in this app. */
export async function getCustomer(id: string): Promise<CustomerDetail> {
  return withLocalErrorMapping(async () => {
    const customer = await get<CustomerRow>('SELECT * FROM "Customers" WHERE "Id" = ?', [id])
    if (!customer) {
      throw new LocalNotFoundException('Customer', id)
    }

    const sales = await all<{ [key: string]: SqlValue; Total: string; CreatedAt: string }>(
      'SELECT "Total", "CreatedAt" FROM "Sales" WHERE "CustomerId" = ? AND "Status" != \'Voided\'',
      [id],
    )

    const totalSpendCents = sales.reduce((sum, s) => sum + toCents(s.Total), 0)
    const purchaseCount = sales.length
    const averageSaleCents = purchaseCount > 0 ? Math.round(totalSpendCents / purchaseCount) : 0
    const lastPurchaseAt =
      sales.length > 0
        ? sales
            .map((s) => s.CreatedAt)
            .sort()
            .at(-1)!
        : null

    return {
      id: customer.Id,
      name: customer.Name,
      phone: customer.Phone,
      email: customer.Email,
      address: customer.Address,
      isActive: customer.IsActive === 1,
      currentBalance: Number(fromCents(toCents(customer.CurrentBalance))),
      balanceRowVersion: customer.RowVersion,
      totalSpend: Number(fromCents(totalSpendCents)),
      averageSale: Number(fromCents(averageSaleCents)),
      purchaseCount,
      lastPurchaseAt,
    }
  })
}

function validateCustomerFields(name: string, email: string | null | undefined): string {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new LocalConflictException('Name is required.')
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new LocalConflictException('Email is not a valid email address.')
  }
  return trimmed
}

export async function createCustomer(payload: CreateCustomerPayload & { clientRequestId?: string }): Promise<Customer> {
  return withLocalErrorMapping(async () => {
    const trimmedName = validateCustomerFields(payload.name, payload.email)
    const context = await requireLocalContext()

    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "Customers"
        ("Id", "BusinessId", "Name", "Phone", "Email", "Address", "IsActive", "CurrentBalance", "RowVersion", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, ?, ?, 1, '0.00', 0, ?, ?)`,
      [
        id,
        context.businessId,
        trimmedName,
        payload.phone ?? null,
        payload.email ?? null,
        payload.address ?? null,
        now,
        now,
      ],
    )

    return {
      id,
      name: trimmedName,
      phone: payload.phone ?? null,
      email: payload.email ?? null,
      address: payload.address ?? null,
      isActive: true,
      currentBalance: 0,
      balanceRowVersion: 0,
    }
  })
}

export async function updateCustomer(payload: UpdateCustomerPayload & { clientRequestId?: string }): Promise<void> {
  return withLocalErrorMapping(async () => {
    const trimmedName = validateCustomerFields(payload.name, payload.email)

    const existing = await get('SELECT 1 FROM "Customers" WHERE "Id" = ?', [payload.id])
    if (!existing) {
      throw new LocalNotFoundException('Customer', payload.id)
    }

    await run(
      `UPDATE "Customers" SET "Name" = ?, "Phone" = ?, "Email" = ?, "Address" = ?, "IsActive" = ?, "UpdatedAt" = ?
       WHERE "Id" = ?`,
      [
        trimmedName,
        payload.phone ?? null,
        payload.email ?? null,
        payload.address ?? null,
        payload.isActive ? 1 : 0,
        nowIso(),
        payload.id,
      ],
    )
  })
}

/** Soft delete only (IsActive = false) - existing Sales keep their CustomerId and
 * purchase history stays intact, matching DeleteCustomerCommand.cs's doc comment. */
export async function deleteCustomer(id: string, _clientRequestId?: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const existing = await get('SELECT 1 FROM "Customers" WHERE "Id" = ?', [id])
    if (!existing) {
      throw new LocalNotFoundException('Customer', id)
    }
    await run('UPDATE "Customers" SET "IsActive" = 0, "UpdatedAt" = ? WHERE "Id" = ?', [nowIso(), id])
  })
}

interface LedgerEntryRow {
  [key: string]: SqlValue
  Id: string
  Type: string
  Amount: string
  BalanceAfter: string
  ReferenceType: string
  ReferenceId: string
  Method: string | null
  ReferenceNumber: string | null
  Note: string | null
  CreatedAt: string
}

function mapLedgerRow(row: LedgerEntryRow): CustomerLedgerEntry {
  return {
    id: row.Id,
    type: row.Type as CustomerLedgerEntry['type'],
    amount: Number(fromCents(toCents(row.Amount))),
    balanceAfter: Number(fromCents(toCents(row.BalanceAfter))),
    referenceType: row.ReferenceType,
    referenceId: row.ReferenceId,
    method: row.Method,
    referenceNumber: row.ReferenceNumber,
    note: row.Note,
    createdAt: row.CreatedAt,
  }
}

/** A customer repaying some or all of what they owe. Deliberately NOT capped at the
 * current balance - overpayment just drives CurrentBalance negative (a credit in the
 * customer's favor), matching RecordCustomerPaymentCommand.cs's own doc comment exactly. */
export async function recordCustomerPayment(
  customerId: string,
  payload: RecordCustomerPaymentPayload,
): Promise<CustomerLedgerEntry> {
  return withLocalErrorMapping(async () => {
    if (payload.amount <= 0) {
      throw new LocalConflictException('Amount must be greater than 0.')
    }

    const context = await requireLocalContext()

    if (payload.clientRequestId) {
      const existing = await get<LedgerEntryRow>('SELECT * FROM "CustomerLedgerEntries" WHERE "ClientRequestId" = ?', [
        payload.clientRequestId,
      ])
      if (existing) {
        return mapLedgerRow(existing)
      }
    }

    const customer = await get<CustomerRow>('SELECT * FROM "Customers" WHERE "Id" = ?', [customerId])
    if (!customer) {
      throw new LocalNotFoundException('Customer', customerId)
    }

    const amountCents = toCents(payload.amount.toFixed(2))
    const newBalanceCents = toCents(customer.CurrentBalance) - amountCents

    const entryId = newId()
    const now = nowIso()

    await run(
      'UPDATE "Customers" SET "CurrentBalance" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
      [fromCents(newBalanceCents), now, customerId],
    )

    await run(
      `INSERT INTO "CustomerLedgerEntries"
        ("Id", "BusinessId", "CustomerId", "Type", "Amount", "BalanceAfter", "ReferenceType", "ReferenceId",
         "Method", "ReferenceNumber", "Note", "CreatedByUserId", "ClientRequestId", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, 'Payment', ?, ?, 'CustomerPayment', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entryId,
        context.businessId,
        customerId,
        fromCents(-amountCents),
        fromCents(newBalanceCents),
        entryId,
        payload.method,
        payload.referenceNumber ?? null,
        payload.note ?? null,
        context.userId,
        payload.clientRequestId ?? null,
        now,
        now,
      ],
    )

    return {
      id: entryId,
      type: 'Payment',
      amount: Number(fromCents(-amountCents)),
      balanceAfter: Number(fromCents(newBalanceCents)),
      referenceType: 'CustomerPayment',
      referenceId: entryId,
      method: payload.method,
      referenceNumber: payload.referenceNumber ?? null,
      note: payload.note ?? null,
      createdAt: now,
    }
  })
}

export async function getCustomerLedger(
  customerId: string,
  params?: { page?: number; pageSize?: number },
): Promise<PagedResult<CustomerLedgerEntry>> {
  return withLocalErrorMapping(async () => {
    const rows = await all<LedgerEntryRow>(
      'SELECT * FROM "CustomerLedgerEntries" WHERE "CustomerId" = ? ORDER BY "CreatedAt" DESC',
      [customerId],
    )

    const totalCount = rows.length
    const page = Math.max(params?.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params?.pageSize ?? 20, 1), 200)
    const items = rows.slice((page - 1) * pageSize, page * pageSize).map(mapLedgerRow)

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}
