import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { toCents } from '../db/money'
import { all, get, run } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import { notifyUser } from '../runtime/notify'
import type { InventoryTransaction, PagedResult } from '@/types/product'

/** Ports backend/src/ShopKeeper.Application/Inventory/{Commands,Queries}/*.cs. */

export interface AdjustStockPayload {
  productId: string
  branchId: string
  quantityChange: number
  reason: string
  referenceType?: string | null
  referenceId?: string | null
  clientRequestId?: string
}

/** Returns the resulting quantity on hand - matches AdjustStockCommandHandler's own
 * return type, including firing a LowStock notification the same way (once, on the
 * adjustment that actually crosses the minimum stock going down - not on every
 * subsequent adjustment while stock is already low). */
export async function adjustStock(payload: AdjustStockPayload): Promise<{ quantityOnHand: number }> {
  return withLocalErrorMapping(async () => {
    if (payload.quantityChange === 0) {
      throw new LocalConflictException('Quantity change cannot be zero.')
    }
    if (!payload.reason.trim()) {
      throw new LocalConflictException('A reason is required.')
    }

    const context = await requireLocalContext()

    const product = await get<{ Name: string; TrackInventory: number; MinimumStock: number }>(
      'SELECT "Name", "TrackInventory", "MinimumStock" FROM "Products" WHERE "Id" = ?',
      [payload.productId],
    )
    if (!product) {
      throw new LocalNotFoundException('Product', payload.productId)
    }
    if (product.TrackInventory !== 1) {
      throw new LocalConflictException(`'${product.Name}' does not track inventory.`)
    }

    const stock = await get<{ Id: string; QuantityOnHand: number }>(
      'SELECT "Id", "QuantityOnHand" FROM "ProductStocks" WHERE "ProductId" = ? AND "BranchId" = ?',
      [payload.productId, payload.branchId],
    )

    const previousQuantity = stock?.QuantityOnHand ?? 0
    const newQuantity = previousQuantity + payload.quantityChange
    if (newQuantity < 0) {
      throw new LocalConflictException(
        `This adjustment would take '${product.Name}' to ${newQuantity} units. Current stock is ${previousQuantity}.`,
      )
    }

    const now = nowIso()
    if (stock) {
      await run(
        'UPDATE "ProductStocks" SET "QuantityOnHand" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
        [newQuantity, now, stock.Id],
      )
    } else {
      await run(
        `INSERT INTO "ProductStocks" ("Id", "BusinessId", "BranchId", "ProductId", "QuantityOnHand", "RowVersion", "CreatedAt", "UpdatedAt")
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        [newId(), context.businessId, payload.branchId, payload.productId, newQuantity, now, now],
      )
    }

    await run(
      `INSERT INTO "InventoryTransactions"
        ("Id", "BusinessId", "BranchId", "ProductId", "Type", "QuantityChange", "QuantityAfter", "Reason",
         "ReferenceType", "ReferenceId", "CreatedByUserId", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, 'Adjustment', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        context.businessId,
        payload.branchId,
        payload.productId,
        payload.quantityChange,
        newQuantity,
        payload.reason,
        payload.referenceType ?? null,
        payload.referenceId ?? null,
        context.userId,
        now,
        now,
      ],
    )

    if (product.MinimumStock > 0 && newQuantity <= product.MinimumStock && previousQuantity > product.MinimumStock) {
      await notifyUser(
        context.businessId,
        context.userId,
        'LowStock',
        'Low stock alert',
        `'${product.Name}' is down to ${newQuantity} units (minimum stock: ${product.MinimumStock}).`,
        '/app/inventory',
      )
    }

    return { quantityOnHand: newQuantity }
  })
}

interface InventoryTransactionRow {
  [key: string]: SqlValue
  Id: string
  ProductId: string
  ProductName: string
  BranchId: string
  BranchName: string
  Type: string
  QuantityChange: number
  QuantityAfter: number
  Reason: string
  ReferenceType: string | null
  ReferenceId: string | null
  CreatedByName: string
  CreatedAt: string
}

export async function getInventoryTransactions(params: {
  productId?: string
  branchId?: string
  page?: number
  pageSize?: number
}): Promise<PagedResult<InventoryTransaction>> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const effectiveBranchId = params.branchId ?? context.branchId

    const conditions: string[] = ['t."BranchId" = ?']
    const values: SqlValue[] = [effectiveBranchId]
    if (params.productId) {
      conditions.push('t."ProductId" = ?')
      values.push(params.productId)
    }

    const rows = await all<InventoryTransactionRow>(
      `SELECT
         t."Id", t."ProductId", p."Name" AS "ProductName", t."BranchId", b."Name" AS "BranchName",
         t."Type", t."QuantityChange", t."QuantityAfter", t."Reason", t."ReferenceType", t."ReferenceId",
         (u."FirstName" || ' ' || u."LastName") AS "CreatedByName", t."CreatedAt"
       FROM "InventoryTransactions" t
       JOIN "Products" p ON p."Id" = t."ProductId"
       JOIN "Branches" b ON b."Id" = t."BranchId"
       JOIN "Users" u ON u."Id" = t."CreatedByUserId"
       WHERE ${conditions.join(' AND ')}
       ORDER BY t."CreatedAt" DESC`,
      values,
    )

    const totalCount = rows.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items: InventoryTransaction[] = rows.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
      id: row.Id,
      productId: row.ProductId,
      productName: row.ProductName,
      branchId: row.BranchId,
      branchName: row.BranchName,
      type: row.Type as InventoryTransaction['type'],
      quantityChange: row.QuantityChange,
      quantityAfter: row.QuantityAfter,
      reason: row.Reason,
      referenceType: row.ReferenceType,
      referenceId: row.ReferenceId,
      createdByName: row.CreatedByName,
      createdAt: row.CreatedAt,
    }))

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}

export interface InventoryStats {
  totalProducts: number
  lowStockCount: number
  outOfStockCount: number
  inventoryValue: number
}

export async function getInventoryStats(branchId?: string): Promise<InventoryStats> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const effectiveBranchId = branchId ?? context.branchId

    const rows = await all<{
      [key: string]: SqlValue
      QuantityOnHand: number
      MinimumStock: number
      CostPrice: string
    }>(
      `SELECT ps."QuantityOnHand" AS "QuantityOnHand", p."MinimumStock" AS "MinimumStock", p."CostPrice" AS "CostPrice"
       FROM "ProductStocks" ps
       JOIN "Products" p ON p."Id" = ps."ProductId"
       WHERE p."IsActive" = 1 AND ps."BranchId" = ?`,
      [effectiveBranchId],
    )

    const inventoryValueCents = rows.reduce((sum, row) => sum + row.QuantityOnHand * toCents(row.CostPrice), 0)

    return {
      totalProducts: rows.length,
      lowStockCount: rows.filter((r) => r.QuantityOnHand > 0 && r.QuantityOnHand <= r.MinimumStock).length,
      outOfStockCount: rows.filter((r) => r.QuantityOnHand === 0).length,
      inventoryValue: Number((inventoryValueCents / 100).toFixed(2)),
    }
  })
}
