import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { fromCents, toCents } from '../db/money'
import { all, get, run } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import { adjustStock } from './inventory'
import type {
  CreateSupplierPayload,
  RestockFromSupplierPayload,
  Supplier,
  SupplierRestock,
  UpdateSupplierPayload,
} from '@/types/supplier'

/** Ports backend/src/ShopKeeper.Application/Suppliers/{Commands,Queries}/*.cs. */

interface SupplierRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  ContactName: string | null
  Phone: string | null
  Email: string | null
  Address: string | null
  IsActive: number
}

function mapSupplierRow(row: SupplierRow): Supplier {
  return {
    id: row.Id,
    name: row.Name,
    contactName: row.ContactName,
    phone: row.Phone,
    email: row.Email,
    address: row.Address,
    isActive: row.IsActive === 1,
  }
}

function validateSupplierFields(name: string, email: string | null | undefined): string {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new LocalConflictException('Name is required.')
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new LocalConflictException('Email is not a valid email address.')
  }
  return trimmed
}

export async function getSuppliers(): Promise<Supplier[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<SupplierRow>('SELECT * FROM "Suppliers" WHERE "IsActive" = 1 ORDER BY "Name"')
    return rows.map(mapSupplierRow)
  })
}

export async function createSupplier(payload: CreateSupplierPayload & { clientRequestId?: string }): Promise<Supplier> {
  return withLocalErrorMapping(async () => {
    const trimmedName = validateSupplierFields(payload.name, payload.email)
    const context = await requireLocalContext()

    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "Suppliers" ("Id", "BusinessId", "Name", "ContactName", "Phone", "Email", "Address", "IsActive", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        id,
        context.businessId,
        trimmedName,
        payload.contactName ?? null,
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
      contactName: payload.contactName ?? null,
      phone: payload.phone ?? null,
      email: payload.email ?? null,
      address: payload.address ?? null,
      isActive: true,
    }
  })
}

export async function updateSupplier(payload: UpdateSupplierPayload & { clientRequestId?: string }): Promise<void> {
  return withLocalErrorMapping(async () => {
    const trimmedName = validateSupplierFields(payload.name, payload.email)

    const existing = await get('SELECT 1 FROM "Suppliers" WHERE "Id" = ?', [payload.id])
    if (!existing) {
      throw new LocalNotFoundException('Supplier', payload.id)
    }

    await run(
      `UPDATE "Suppliers" SET "Name" = ?, "ContactName" = ?, "Phone" = ?, "Email" = ?, "Address" = ?, "IsActive" = ?, "UpdatedAt" = ?
       WHERE "Id" = ?`,
      [
        trimmedName,
        payload.contactName ?? null,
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

/** Soft delete only (IsActive = false) - existing Products keep their SupplierId and past
 * restock history stays intact, matching DeleteSupplierCommand.cs's doc comment. */
export async function deleteSupplier(id: string, _clientRequestId?: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const existing = await get('SELECT 1 FROM "Suppliers" WHERE "Id" = ?', [id])
    if (!existing) {
      throw new LocalNotFoundException('Supplier', id)
    }
    await run('UPDATE "Suppliers" SET "IsActive" = 0, "UpdatedAt" = ? WHERE "Id" = ?', [nowIso(), id])
  })
}

export async function getSupplierRestockHistory(supplierId: string): Promise<SupplierRestock[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<{
      [key: string]: SqlValue
      Id: string
      ProductId: string
      ProductName: string
      BranchId: string
      BranchName: string
      QuantityChange: number
      CreatedByName: string
      CreatedAt: string
    }>(
      `SELECT
         t."Id", t."ProductId", p."Name" AS "ProductName", t."BranchId", b."Name" AS "BranchName",
         t."QuantityChange", (u."FirstName" || ' ' || u."LastName") AS "CreatedByName", t."CreatedAt"
       FROM "InventoryTransactions" t
       JOIN "Products" p ON p."Id" = t."ProductId"
       JOIN "Branches" b ON b."Id" = t."BranchId"
       JOIN "Users" u ON u."Id" = t."CreatedByUserId"
       WHERE t."ReferenceType" = 'Supplier' AND t."ReferenceId" = ?
       ORDER BY t."CreatedAt" DESC`,
      [supplierId],
    )

    return rows.map((row) => ({
      id: row.Id,
      productId: row.ProductId,
      productName: row.ProductName,
      branchId: row.BranchId,
      branchName: row.BranchName,
      quantity: row.QuantityChange,
      createdByName: row.CreatedByName,
      createdAt: row.CreatedAt,
    }))
  })
}

/** A restock is just a stock increase tagged with which supplier it came from - reuses
 * adjustStock() for the actual ledger/quantity logic, matching
 * RestockFromSupplierCommand.cs's own doc comment on why (never duplicate the "stock
 * can't go negative, always produces an InventoryTransaction" invariant). If UnitCost is
 * given and differs from the product's current cost, updates it too. */
export async function restockFromSupplier(
  supplierId: string,
  payload: RestockFromSupplierPayload & { clientRequestId?: string },
): Promise<{ quantityOnHand: number }> {
  return withLocalErrorMapping(async () => {
    if (payload.quantity <= 0) {
      throw new LocalConflictException('Quantity must be greater than 0.')
    }
    if (payload.unitCost != null && payload.unitCost < 0) {
      throw new LocalConflictException('Unit cost cannot be negative.')
    }

    const supplier = await get<{ Name: string; IsActive: number }>(
      'SELECT "Name", "IsActive" FROM "Suppliers" WHERE "Id" = ?',
      [supplierId],
    )
    if (!supplier) {
      throw new LocalNotFoundException('Supplier', supplierId)
    }
    if (supplier.IsActive !== 1) {
      throw new LocalConflictException('This supplier is inactive.')
    }

    const product = await get<{ CostPrice: string }>('SELECT "CostPrice" FROM "Products" WHERE "Id" = ?', [
      payload.productId,
    ])
    if (!product) {
      throw new LocalNotFoundException('Product', payload.productId)
    }

    const result = await adjustStock({
      productId: payload.productId,
      branchId: payload.branchId,
      quantityChange: payload.quantity,
      reason: `Restock from ${supplier.Name}`,
      referenceType: 'Supplier',
      referenceId: supplierId,
    })

    if (payload.unitCost != null && toCents(payload.unitCost.toFixed(2)) !== toCents(product.CostPrice)) {
      await run('UPDATE "Products" SET "CostPrice" = ?, "UpdatedAt" = ? WHERE "Id" = ?', [
        fromCents(toCents(payload.unitCost.toFixed(2))),
        nowIso(),
        payload.productId,
      ])
    }

    return result
  })
}
