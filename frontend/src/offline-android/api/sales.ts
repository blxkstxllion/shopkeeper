import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { fromCents, roundCents, toCents } from '../db/money'
import { all, allSync, getSync, runSync, withTransaction } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import { notifyUserSync } from '../runtime/notify'
import type { PagedResult } from '@/types/product'
import type { CreateSalePayload, Refund, Sale, SaleListItem, SellableProduct } from '@/types/sale'

/** Ports backend/src/ShopKeeper.Application/Sales/{Commands,Queries}/CreateSaleCommand.cs,
 * GetSaleByIdQuery.cs, GetSalesQuery.cs, GetSellableProductsQuery.cs - see those files for
 * the original money-math/validation this mirrors. RefundSaleCommand/VoidSaleCommand are
 * Phase 5, still stubbed below. */

function numberToCents(value: number): number {
  return toCents(value.toFixed(2))
}

function centsToNumber(cents: number): number {
  return Number(fromCents(cents))
}

interface ProductRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Sku: string
  Barcode: string | null
  ImageUrl: string | null
  CategoryId: string | null
  SellingPrice: string
  CostPrice: string
  MinimumStock: number
  TrackInventory: number
  IsActive: number
}

export async function getSellableProducts(
  branchId: string,
  search?: string,
  categoryId?: string,
): Promise<SellableProduct[]> {
  return withLocalErrorMapping(async () => {
    const conditions: string[] = ['p."IsActive" = 1']
    const values: SqlValue[] = [branchId]

    if (categoryId) {
      conditions.push('p."CategoryId" = ?')
      values.push(categoryId)
    }
    if (search?.trim()) {
      const term = `%${search.trim()}%`
      conditions.push('(p."Name" LIKE ? OR p."Sku" LIKE ? OR p."Barcode" LIKE ?)')
      values.push(term, term, term)
    }

    const rows = await all<ProductRow & { QuantityOnHand: number | null }>(
      `SELECT p."Id", p."Name", p."Sku", p."Barcode", p."ImageUrl", p."CategoryId", p."SellingPrice",
              p."CostPrice", p."MinimumStock", p."TrackInventory", p."IsActive",
              ps."QuantityOnHand" AS "QuantityOnHand"
       FROM "Products" p
       LEFT JOIN "ProductStocks" ps ON ps."ProductId" = p."Id" AND ps."BranchId" = ?
       WHERE ${conditions.join(' AND ')}
       ORDER BY p."Name"`,
      values,
    )

    return rows.map((row) => ({
      productId: row.Id,
      name: row.Name,
      sku: row.Sku,
      barcode: row.Barcode,
      imageUrl: row.ImageUrl,
      categoryId: row.CategoryId,
      sellingPrice: centsToNumber(toCents(row.SellingPrice)),
      trackInventory: row.TrackInventory === 1,
      quantityOnHand: row.TrackInventory === 1 ? (row.QuantityOnHand ?? 0) : null,
    }))
  })
}

interface SaleRow {
  [key: string]: SqlValue
  Id: string
  SaleNumber: string
  BranchId: string
  CustomerId: string | null
  CashierUserId: string
  Subtotal: string
  DiscountAmount: string
  TaxAmount: string
  Total: string
  TotalCost: string
  GrossProfit: string
  Status: string
  VoidedAt: string | null
  VoidReason: string | null
  CreatedAt: string
}

interface SaleItemRow {
  [key: string]: SqlValue
  Id: string
  ProductId: string
  ProductNameSnapshot: string
  SkuSnapshot: string
  Quantity: number
  UnitPrice: string
  UnitCost: string
  DiscountAmount: string
  LineRevenue: string
  LineCost: string
  LineProfit: string
  RefundedQuantity: number
  NetLineValue: string
}

interface PaymentRow {
  [key: string]: SqlValue
  Id: string
  Method: string
  Amount: string
  ReferenceNumber: string | null
}

/** Full read-and-map of one sale (header + items + payments), used by both createSale
 * (fresh sale / idempotent-replay) and getSale - the single source of truth for the
 * Sale DTO shape, matching SaleMapper.ToDto.cs. Runs via the sync query helpers so it
 * can also be called from inside createSale's write transaction. */
function buildSaleDtoSync(db: Database, saleId: string): Sale {
  const sale = getSync<SaleRow>(db, 'SELECT * FROM "Sales" WHERE "Id" = ?', [saleId])
  if (!sale) {
    throw new LocalNotFoundException('Sale', saleId)
  }

  const branch = getSync<{ Name: string }>(db, 'SELECT "Name" FROM "Branches" WHERE "Id" = ?', [sale.BranchId])!
  const cashier = getSync<{ FirstName: string; LastName: string }>(
    db,
    'SELECT "FirstName", "LastName" FROM "Users" WHERE "Id" = ?',
    [sale.CashierUserId],
  )!
  const customerName = sale.CustomerId
    ? (getSync<{ Name: string }>(db, 'SELECT "Name" FROM "Customers" WHERE "Id" = ?', [sale.CustomerId])?.Name ?? null)
    : null

  const items = allSync<SaleItemRow>(db, 'SELECT * FROM "SaleItems" WHERE "SaleId" = ?', [saleId])
  const payments = allSync<PaymentRow>(db, 'SELECT * FROM "Payments" WHERE "SaleId" = ?', [saleId])

  return {
    id: sale.Id,
    saleNumber: sale.SaleNumber,
    branchId: sale.BranchId,
    branchName: branch.Name,
    customerId: sale.CustomerId,
    customerName,
    cashierUserId: sale.CashierUserId,
    cashierName: `${cashier.FirstName} ${cashier.LastName}`,
    subtotal: centsToNumber(toCents(sale.Subtotal)),
    discountAmount: centsToNumber(toCents(sale.DiscountAmount)),
    taxAmount: centsToNumber(toCents(sale.TaxAmount)),
    total: centsToNumber(toCents(sale.Total)),
    totalCost: centsToNumber(toCents(sale.TotalCost)),
    grossProfit: centsToNumber(toCents(sale.GrossProfit)),
    status: sale.Status as Sale['status'],
    voidedAt: sale.VoidedAt,
    voidReason: sale.VoidReason,
    createdAt: sale.CreatedAt,
    items: items.map((item) => ({
      id: item.Id,
      productId: item.ProductId,
      productName: item.ProductNameSnapshot,
      sku: item.SkuSnapshot,
      quantity: item.Quantity,
      unitPrice: centsToNumber(toCents(item.UnitPrice)),
      unitCost: centsToNumber(toCents(item.UnitCost)),
      discountAmount: centsToNumber(toCents(item.DiscountAmount)),
      lineRevenue: centsToNumber(toCents(item.LineRevenue)),
      lineCost: centsToNumber(toCents(item.LineCost)),
      lineProfit: centsToNumber(toCents(item.LineProfit)),
      refundedQuantity: item.RefundedQuantity,
      netLineValue: centsToNumber(toCents(item.NetLineValue)),
    })),
    payments: payments.map((payment) => ({
      id: payment.Id,
      method: payment.Method as Sale['payments'][number]['method'],
      amount: centsToNumber(toCents(payment.Amount)),
      referenceNumber: payment.ReferenceNumber,
    })),
  }
}

const ROUNDING_TOLERANCE_CENTS = 1

/** Full port of CreateSaleCommandHandler. No DbUpdateConcurrencyException retry logic -
 * there is exactly one writer (this in-process WebView), so the race conditions that
 * logic exists to catch server-side cannot happen here; RowVersion columns are still
 * incremented for schema fidelity. Runs entirely inside one synchronous SQLite
 * transaction (db.transaction()), the TS analog of the C# handler's single
 * SaveChangesAsync - every write either fully applies or fully rolls back. */
export async function createSale(payload: CreateSalePayload): Promise<Sale> {
  return withLocalErrorMapping(async () => {
    if (payload.items.length === 0) {
      throw new LocalConflictException('A sale needs at least one item.')
    }
    for (const item of payload.items) {
      if (item.quantity <= 0) {
        throw new LocalConflictException("A sale item's quantity must be greater than 0.")
      }
      if (item.discountAmount < 0) {
        throw new LocalConflictException("A sale item's discount cannot be negative.")
      }
    }
    if (payload.discountAmount < 0) {
      throw new LocalConflictException('Discount amount cannot be negative.')
    }
    if (payload.payments.length === 0) {
      throw new LocalConflictException('At least one payment is required.')
    }
    for (const payment of payload.payments) {
      if (payment.amount <= 0) {
        throw new LocalConflictException('Each payment amount must be greater than 0.')
      }
    }

    const context = await requireLocalContext()

    return withTransaction((db) => {
      const existing = getSync<{ Id: string }>(db, 'SELECT "Id" FROM "Sales" WHERE "ClientRequestId" = ?', [
        payload.clientRequestId,
      ])
      if (existing) {
        return buildSaleDtoSync(db, existing.Id)
      }

      const branch = getSync<{ Name: string }>(db, 'SELECT "Name" FROM "Branches" WHERE "Id" = ?', [payload.branchId])
      if (!branch) {
        throw new LocalNotFoundException('Branch', payload.branchId)
      }

      const productIds = [...new Set(payload.items.map((i) => i.productId))]
      const products = new Map<string, ProductRow>()
      for (const productId of productIds) {
        const product = getSync<ProductRow>(db, 'SELECT * FROM "Products" WHERE "Id" = ?', [productId])
        if (!product) {
          throw new LocalNotFoundException('Product', productId)
        }
        if (product.IsActive !== 1) {
          throw new LocalConflictException(`'${product.Name}' is not available for sale.`)
        }
        products.set(productId, product)
      }

      // Aggregated by product first, not checked per line - two lines for the same product
      // must be validated against their combined quantity, matching
      // CreateSaleCommandHandler's own doc comment on why (a real bug this exact scenario
      // caught server-side).
      const requestedQuantityByProduct = new Map<string, number>()
      for (const item of payload.items) {
        requestedQuantityByProduct.set(
          item.productId,
          (requestedQuantityByProduct.get(item.productId) ?? 0) + item.quantity,
        )
      }

      const stockByProduct = new Map<string, { Id: string; QuantityOnHand: number }>()
      for (const [productId, requested] of requestedQuantityByProduct) {
        const product = products.get(productId)!
        if (!product.TrackInventory) continue

        const stock = getSync<{ Id: string; QuantityOnHand: number }>(
          db,
          'SELECT "Id", "QuantityOnHand" FROM "ProductStocks" WHERE "ProductId" = ? AND "BranchId" = ?',
          [productId, payload.branchId],
        )
        const available = stock?.QuantityOnHand ?? 0
        if (available < requested) {
          throw new LocalConflictException(
            `Not enough stock for '${product.Name}': ${available} available, ${requested} requested.`,
          )
        }
        if (stock) {
          stockByProduct.set(productId, stock)
        }
      }

      const settings = getSync<{
        [key: string]: SqlValue
        Id: string
        NextSaleNumber: number
        TaxEnabled: number
        TaxInclusivePricing: number
        TaxRatePercent: string
      }>(db, 'SELECT * FROM "BusinessSettings" WHERE "BusinessId" = ?', [context.businessId])
      if (!settings) {
        throw new LocalConflictException('This business has no settings configured.')
      }

      // Claims the next sale number via BusinessSettings.NextSaleNumber rather than
      // COUNT(*)+1, matching ClaimNextSaleNumberAsync's own reasoning (two concurrent
      // sales could both read the same COUNT and collide on the unique sale-number
      // index) - moot here with one writer, but kept for schema/behavior fidelity.
      const claimedNumber = settings.NextSaleNumber
      runSync(
        db,
        'UPDATE "BusinessSettings" SET "NextSaleNumber" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
        [claimedNumber + 1, nowIso(), settings.Id],
      )
      const saleNumber = `S-${String(claimedNumber).padStart(6, '0')}`

      const saleId = newId()
      const now = nowIso()

      let subtotalCents = 0
      let totalCostCents = 0
      let lineDiscountTotalCents = 0

      interface PreparedLine {
        productId: string
        productName: string
        sku: string
        quantity: number
        unitPriceCents: number
        unitCostCents: number
        discountCents: number
        lineRevenueCents: number
        lineCostCents: number
      }

      const lowStockAlerts: { productName: string; newQuantity: number; minimumStock: number }[] = []
      const preparedLines: PreparedLine[] = []

      for (const item of payload.items) {
        const product = products.get(item.productId)!
        const unitPriceCents = toCents(product.SellingPrice)
        const unitCostCents = toCents(product.CostPrice)
        const discountCents = numberToCents(item.discountAmount)
        const lineRevenueCents = unitPriceCents * item.quantity - discountCents
        const lineCostCents = unitCostCents * item.quantity

        subtotalCents += unitPriceCents * item.quantity
        totalCostCents += lineCostCents
        lineDiscountTotalCents += discountCents

        preparedLines.push({
          productId: item.productId,
          productName: product.Name,
          sku: product.Sku,
          quantity: item.quantity,
          unitPriceCents,
          unitCostCents,
          discountCents,
          lineRevenueCents,
          lineCostCents,
        })

        const stock = stockByProduct.get(item.productId)
        if (stock) {
          const previousQuantity = stock.QuantityOnHand
          const newQuantity = previousQuantity - item.quantity

          runSync(
            db,
            'UPDATE "ProductStocks" SET "QuantityOnHand" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
            [newQuantity, now, stock.Id],
          )

          if (
            product.MinimumStock > 0 &&
            newQuantity <= product.MinimumStock &&
            previousQuantity > product.MinimumStock
          ) {
            lowStockAlerts.push({ productName: product.Name, newQuantity, minimumStock: product.MinimumStock })
          }

          runSync(
            db,
            `INSERT INTO "InventoryTransactions"
              ("Id", "BusinessId", "BranchId", "ProductId", "Type", "QuantityChange", "QuantityAfter", "Reason",
               "ReferenceType", "ReferenceId", "CreatedByUserId", "CreatedAt", "UpdatedAt")
             VALUES (?, ?, ?, ?, 'Sale', ?, ?, ?, 'Sale', ?, ?, ?, ?)`,
            [
              newId(),
              context.businessId,
              payload.branchId,
              item.productId,
              -item.quantity,
              newQuantity,
              `Sale ${saleNumber}`,
              saleId,
              context.userId,
              now,
              now,
            ],
          )
        }
      }

      const totalDiscountCents = lineDiscountTotalCents + numberToCents(payload.discountAmount)
      const taxableAmountCents = subtotalCents - totalDiscountCents

      let taxAmountCents = 0
      let totalCents: number
      if (settings.TaxEnabled === 1 && toCents(settings.TaxRatePercent) > 0) {
        const taxableAmount = centsToNumber(taxableAmountCents)
        const rate = Number(settings.TaxRatePercent) / 100
        if (settings.TaxInclusivePricing === 1) {
          taxAmountCents = numberToCents(Math.round(((taxableAmount * rate) / (1 + rate)) * 100) / 100)
          totalCents = taxableAmountCents
        } else {
          taxAmountCents = numberToCents(Math.round(taxableAmount * rate * 100) / 100)
          totalCents = taxableAmountCents + taxAmountCents
        }
      } else {
        totalCents = taxableAmountCents
      }

      const paymentsTotalCents = payload.payments.reduce((sum, p) => sum + numberToCents(p.amount), 0)
      let shortfallCents = totalCents - paymentsTotalCents

      if (shortfallCents > ROUNDING_TOLERANCE_CENTS) {
        if (!payload.allowCredit || !payload.customerId) {
          throw new LocalConflictException(
            `Payments total ${centsToNumber(paymentsTotalCents).toFixed(2)} but the sale total is ${centsToNumber(totalCents).toFixed(2)}.`,
          )
        }
      } else if (shortfallCents < -ROUNDING_TOLERANCE_CENTS) {
        throw new LocalConflictException(
          `Payments total ${centsToNumber(paymentsTotalCents).toFixed(2)} but the sale total is ${centsToNumber(totalCents).toFixed(2)}.`,
        )
      } else {
        shortfallCents = 0
      }

      const grossProfitCents = subtotalCents - totalDiscountCents - totalCostCents

      runSync(
        db,
        `INSERT INTO "Sales"
          ("Id", "BusinessId", "BranchId", "CustomerId", "CashierUserId", "SaleNumber", "ClientRequestId",
           "Subtotal", "DiscountAmount", "TaxAmount", "Total", "TotalCost", "GrossProfit", "Status", "CreatedAt", "UpdatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed', ?, ?)`,
        [
          saleId,
          context.businessId,
          payload.branchId,
          payload.customerId ?? null,
          context.userId,
          saleNumber,
          payload.clientRequestId,
          fromCents(subtotalCents),
          fromCents(totalDiscountCents),
          fromCents(taxAmountCents),
          fromCents(totalCents),
          fromCents(totalCostCents),
          fromCents(grossProfitCents),
          now,
          now,
        ],
      )

      // Allocates Total (net of every discount, inclusive of tax) across lines in
      // proportion to each line's LineRevenue - this is what RefundSaleCommand later
      // refunds from. Every line but the last is rounded normally; the last absorbs
      // whatever remainder keeps the sum exactly equal to Total, matching
      // CreateSaleCommandHandler's own doc comment on the classic invoice-allocation
      // rounding problem.
      const lineRevenueSumCents = preparedLines.reduce((sum, l) => sum + l.lineRevenueCents, 0)
      let allocatedSoFarCents = 0

      preparedLines.forEach((line, index) => {
        let netLineValueCents: number
        if (lineRevenueSumCents === 0) {
          netLineValueCents = 0
        } else if (index === preparedLines.length - 1) {
          netLineValueCents = totalCents - allocatedSoFarCents
        } else {
          netLineValueCents = roundCents(totalCents * (line.lineRevenueCents / lineRevenueSumCents))
          allocatedSoFarCents += netLineValueCents
        }

        runSync(
          db,
          `INSERT INTO "SaleItems"
            ("Id", "SaleId", "ProductId", "ProductNameSnapshot", "SkuSnapshot", "Quantity", "UnitPrice", "UnitCost",
             "DiscountAmount", "LineRevenue", "LineCost", "LineProfit", "RefundedQuantity", "NetLineValue", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          [
            newId(),
            saleId,
            line.productId,
            line.productName,
            line.sku,
            line.quantity,
            fromCents(line.unitPriceCents),
            fromCents(line.unitCostCents),
            fromCents(line.discountCents),
            fromCents(line.lineRevenueCents),
            fromCents(line.lineCostCents),
            fromCents(line.lineRevenueCents - line.lineCostCents),
            fromCents(netLineValueCents),
            now,
            now,
          ],
        )
      })

      for (const payment of payload.payments) {
        runSync(
          db,
          `INSERT INTO "Payments" ("Id", "BusinessId", "SaleId", "Method", "Amount", "ReferenceNumber", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(),
            context.businessId,
            saleId,
            payment.method,
            fromCents(numberToCents(payment.amount)),
            payment.referenceNumber ?? null,
            now,
            now,
          ],
        )
      }

      if (shortfallCents > 0) {
        // Validated above: shortfallCents > 0 only survives this far when allowCredit and
        // customerId were both present.
        const customer = getSync<{ Id: string; CurrentBalance: string }>(
          db,
          'SELECT "Id", "CurrentBalance" FROM "Customers" WHERE "Id" = ?',
          [payload.customerId!],
        )
        if (!customer) {
          throw new LocalNotFoundException('Customer', payload.customerId!)
        }

        const newBalanceCents = toCents(customer.CurrentBalance) + shortfallCents
        runSync(
          db,
          'UPDATE "Customers" SET "CurrentBalance" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
          [fromCents(newBalanceCents), now, customer.Id],
        )

        const ledgerEntryId = newId()
        runSync(
          db,
          `INSERT INTO "CustomerLedgerEntries"
            ("Id", "BusinessId", "CustomerId", "Type", "Amount", "BalanceAfter", "ReferenceType", "ReferenceId",
             "CreatedByUserId", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, 'Charge', ?, ?, 'Sale', ?, ?, ?, ?)`,
          [
            ledgerEntryId,
            context.businessId,
            customer.Id,
            fromCents(shortfallCents),
            fromCents(newBalanceCents),
            saleId,
            context.userId,
            now,
            now,
          ],
        )
      }

      for (const alert of lowStockAlerts) {
        notifyUserSync(
          db,
          context.businessId,
          context.userId,
          'LowStock',
          'Low stock alert',
          `'${alert.productName}' is down to ${alert.newQuantity} units (minimum stock: ${alert.minimumStock}).`,
          '/app/inventory',
        )
      }

      return buildSaleDtoSync(db, saleId)
    })
  })
}

export async function getSale(id: string): Promise<Sale> {
  return withLocalErrorMapping(async () => withTransaction((db) => buildSaleDtoSync(db, id)))
}

export async function getSales(params: {
  branchId?: string
  from?: string
  to?: string
  status?: string
  page?: number
  pageSize?: number
  customerId?: string
}): Promise<PagedResult<SaleListItem>> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const effectiveBranchId = params.branchId ?? context.branchId

    const conditions: string[] = ['s."BranchId" = ?']
    const values: SqlValue[] = [effectiveBranchId]
    if (params.status) {
      conditions.push('s."Status" = ?')
      values.push(params.status)
    }
    if (params.customerId) {
      conditions.push('s."CustomerId" = ?')
      values.push(params.customerId)
    }
    if (params.from) {
      conditions.push('s."CreatedAt" >= ?')
      values.push(params.from)
    }
    if (params.to) {
      conditions.push('s."CreatedAt" <= ?')
      values.push(params.to)
    }

    const rows = await all<{
      [key: string]: SqlValue
      Id: string
      SaleNumber: string
      BranchName: string
      CashierName: string
      Total: string
      GrossProfit: string
      Status: string
      ItemCount: number
      CreatedAt: string
    }>(
      `SELECT
         s."Id", s."SaleNumber", b."Name" AS "BranchName",
         (u."FirstName" || ' ' || u."LastName") AS "CashierName",
         s."Total", s."GrossProfit", s."Status",
         (SELECT COUNT(*) FROM "SaleItems" si WHERE si."SaleId" = s."Id") AS "ItemCount",
         s."CreatedAt"
       FROM "Sales" s
       JOIN "Branches" b ON b."Id" = s."BranchId"
       JOIN "Users" u ON u."Id" = s."CashierUserId"
       WHERE ${conditions.join(' AND ')}
       ORDER BY s."CreatedAt" DESC`,
      values,
    )

    const totalCount = rows.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items: SaleListItem[] = rows.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
      id: row.Id,
      saleNumber: row.SaleNumber,
      branchName: row.BranchName,
      cashierName: row.CashierName,
      total: centsToNumber(toCents(row.Total)),
      grossProfit: centsToNumber(toCents(row.GrossProfit)),
      status: row.Status as SaleListItem['status'],
      itemCount: row.ItemCount,
      createdAt: row.CreatedAt,
    }))

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}

/** Fully reverses a sale's stock and revenue effect - ports VoidSaleCommand.cs. Only
 * valid while the sale is still Completed; a partially/fully refunded sale must be
 * corrected via further refunds, not voided. */
export async function voidSale(id: string, reason: string, _clientRequestId?: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    if (!reason.trim()) {
      throw new LocalConflictException('A reason is required.')
    }

    const context = await requireLocalContext()

    return withTransaction((db) => {
      const sale = getSync<SaleRow>(db, 'SELECT * FROM "Sales" WHERE "Id" = ?', [id])
      if (!sale) {
        throw new LocalNotFoundException('Sale', id)
      }
      if (sale.Status !== 'Completed') {
        throw new LocalConflictException(
          `Sale ${sale.SaleNumber} cannot be voided from its current status (${sale.Status}).`,
        )
      }

      const now = nowIso()
      const items = allSync<{ Id: string; ProductId: string; Quantity: number }>(
        db,
        'SELECT "Id", "ProductId", "Quantity" FROM "SaleItems" WHERE "SaleId" = ?',
        [id],
      )

      for (const item of items) {
        const stock = getSync<{ Id: string; QuantityOnHand: number }>(
          db,
          'SELECT "Id", "QuantityOnHand" FROM "ProductStocks" WHERE "ProductId" = ? AND "BranchId" = ?',
          [item.ProductId, sale.BranchId],
        )
        if (!stock) continue // product no longer tracks inventory - nothing to restore

        const newQuantity = stock.QuantityOnHand + item.Quantity
        runSync(
          db,
          'UPDATE "ProductStocks" SET "QuantityOnHand" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
          [newQuantity, now, stock.Id],
        )

        runSync(
          db,
          `INSERT INTO "InventoryTransactions"
            ("Id", "BusinessId", "BranchId", "ProductId", "Type", "QuantityChange", "QuantityAfter", "Reason",
             "ReferenceType", "ReferenceId", "CreatedByUserId", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, ?, 'Refund', ?, ?, ?, 'Sale', ?, ?, ?, ?)`,
          [
            newId(),
            context.businessId,
            sale.BranchId,
            item.ProductId,
            item.Quantity,
            newQuantity,
            `Void of sale ${sale.SaleNumber}`,
            sale.Id,
            context.userId,
            now,
            now,
          ],
        )
      }

      // A sale sold on credit created exactly one Charge ledger entry referencing it -
      // voiding the sale must reverse that charge in full, matching VoidSaleCommand.cs's
      // own doc comment on why (otherwise the customer is left permanently owing money
      // for a transaction that no longer exists).
      if (sale.CustomerId) {
        const charge = getSync<{ Amount: string }>(
          db,
          `SELECT "Amount" FROM "CustomerLedgerEntries" WHERE "ReferenceType" = 'Sale' AND "ReferenceId" = ? AND "Type" = 'Charge'`,
          [sale.Id],
        )
        if (charge) {
          const customer = getSync<{ Id: string; CurrentBalance: string }>(
            db,
            'SELECT "Id", "CurrentBalance" FROM "Customers" WHERE "Id" = ?',
            [sale.CustomerId],
          )
          if (!customer) {
            throw new LocalNotFoundException('Customer', sale.CustomerId)
          }

          const chargeAmountCents = toCents(charge.Amount)
          const newBalanceCents = toCents(customer.CurrentBalance) - chargeAmountCents
          runSync(
            db,
            'UPDATE "Customers" SET "CurrentBalance" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
            [fromCents(newBalanceCents), now, customer.Id],
          )

          runSync(
            db,
            `INSERT INTO "CustomerLedgerEntries"
              ("Id", "BusinessId", "CustomerId", "Type", "Amount", "BalanceAfter", "ReferenceType", "ReferenceId",
               "CreatedByUserId", "CreatedAt", "UpdatedAt")
             VALUES (?, ?, ?, 'ChargeReversal', ?, ?, 'Sale', ?, ?, ?, ?)`,
            [
              newId(),
              context.businessId,
              customer.Id,
              fromCents(-chargeAmountCents),
              fromCents(newBalanceCents),
              sale.Id,
              context.userId,
              now,
              now,
            ],
          )
        }
      }

      runSync(
        db,
        'UPDATE "Sales" SET "Status" = \'Voided\', "VoidedAt" = ?, "VoidedByUserId" = ?, "VoidReason" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        [now, context.userId, reason, now, sale.Id],
      )
    })
  })
}

interface RefundPayload {
  items: { saleItemId: string; quantity: number }[]
  reason: string
  applyToBalance?: number
  customerBalanceRowVersion?: number
  clientRequestId?: string
}

interface RefundRow {
  [key: string]: SqlValue
  Id: string
  RefundNumber: string
  SaleId: string
  Reason: string
  TotalAmount: string
  AmountAppliedToBalance: string
  CreatedAt: string
}

function buildRefundDtoSync(db: Database, refundId: string): Refund {
  const refund = getSync<RefundRow>(db, 'SELECT * FROM "Refunds" WHERE "Id" = ?', [refundId])!
  const sale = getSync<{ SaleNumber: string }>(db, 'SELECT "SaleNumber" FROM "Sales" WHERE "Id" = ?', [refund.SaleId])!

  return {
    id: refund.Id,
    refundNumber: refund.RefundNumber,
    saleId: refund.SaleId,
    saleNumber: sale.SaleNumber,
    reason: refund.Reason,
    totalAmount: centsToNumber(toCents(refund.TotalAmount)),
    amountAppliedToBalance: centsToNumber(toCents(refund.AmountAppliedToBalance)),
    createdAt: refund.CreatedAt,
  }
}

/** Partial or full refund against a sale - ports RefundSaleCommand.cs, including its
 * cumulative (not per-call-independent) rounding scheme for repeated partial refunds of
 * the same line, and its dedicated ClientRequestId idempotency check (same shape as
 * createSale's, not the generic one - a refund's side effects compound badly if
 * processed twice). No DbUpdateConcurrencyException retry logic - see createSale's
 * identical note on why that doesn't apply with a single writer. */
export async function refundSale(id: string, payload: RefundPayload): Promise<Refund> {
  return withLocalErrorMapping(async () => {
    if (!payload.reason.trim()) {
      throw new LocalConflictException('A reason is required.')
    }
    if (payload.items.length === 0) {
      throw new LocalConflictException('A refund needs at least one item.')
    }
    for (const item of payload.items) {
      if (item.quantity <= 0) {
        throw new LocalConflictException("A refund item's quantity must be greater than 0.")
      }
    }
    const applyToBalance = payload.applyToBalance ?? 0
    if (applyToBalance < 0) {
      throw new LocalConflictException('Amount applied to balance cannot be negative.')
    }
    if (applyToBalance > 0 && payload.customerBalanceRowVersion == null) {
      throw new LocalConflictException(
        "The customer's balance version must be confirmed when applying a refund to their account.",
      )
    }

    const context = await requireLocalContext()

    return withTransaction((db) => {
      if (payload.clientRequestId) {
        const existing = getSync<{ Id: string }>(db, 'SELECT "Id" FROM "Refunds" WHERE "ClientRequestId" = ?', [
          payload.clientRequestId,
        ])
        if (existing) {
          return buildRefundDtoSync(db, existing.Id)
        }
      }

      const sale = getSync<SaleRow>(db, 'SELECT * FROM "Sales" WHERE "Id" = ?', [id])
      if (!sale) {
        throw new LocalNotFoundException('Sale', id)
      }
      if (sale.Status !== 'Completed' && sale.Status !== 'PartiallyRefunded') {
        throw new LocalConflictException(
          `Sale ${sale.SaleNumber} cannot be refunded from its current status (${sale.Status}).`,
        )
      }

      const saleItems = allSync<SaleItemRow>(db, 'SELECT * FROM "SaleItems" WHERE "SaleId" = ?', [id])
      const itemsById = new Map(saleItems.map((i) => [i.Id, i]))

      // Aggregated by SaleItemId first, not checked per line - two lines for the same
      // sale item must be validated against their combined quantity, matching
      // RefundSaleCommandHandler's own doc comment on why (the same class of bug
      // createSale's duplicate-line check guards against).
      const requestedQuantityBySaleItem = new Map<string, number>()
      for (const line of payload.items) {
        requestedQuantityBySaleItem.set(
          line.saleItemId,
          (requestedQuantityBySaleItem.get(line.saleItemId) ?? 0) + line.quantity,
        )
      }

      for (const [saleItemId, requestedQuantity] of requestedQuantityBySaleItem) {
        const saleItem = itemsById.get(saleItemId)
        if (!saleItem) {
          throw new LocalNotFoundException('SaleItem', saleItemId)
        }
        const refundable = saleItem.Quantity - saleItem.RefundedQuantity
        if (requestedQuantity > refundable) {
          throw new LocalConflictException(
            `Only ${refundable} unit(s) of '${saleItem.ProductNameSnapshot}' remain refundable on this sale.`,
          )
        }
      }

      const settings = getSync<{ [key: string]: SqlValue; Id: string; NextRefundNumber: number }>(
        db,
        'SELECT "Id", "NextRefundNumber" FROM "BusinessSettings" WHERE "BusinessId" = ?',
        [context.businessId],
      )
      if (!settings) {
        throw new LocalConflictException('This business has no settings configured.')
      }

      const claimedNumber = settings.NextRefundNumber
      const now = nowIso()
      runSync(
        db,
        'UPDATE "BusinessSettings" SET "NextRefundNumber" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
        [claimedNumber + 1, now, settings.Id],
      )
      const refundNumber = `R-${String(claimedNumber).padStart(6, '0')}`
      const refundId = newId()

      // Inserted now (with placeholder totals, updated below) rather than at the end -
      // RefundItems' FK references this row, so it must exist before any RefundItems
      // insert, unlike the real EF Core graph where SaveChangesAsync orders inserts by
      // dependency automatically.
      runSync(
        db,
        `INSERT INTO "Refunds"
          ("Id", "BusinessId", "BranchId", "SaleId", "RefundNumber", "Reason", "TotalAmount", "AmountAppliedToBalance",
           "ProcessedByUserId", "ClientRequestId", "CreatedAt", "UpdatedAt")
         VALUES (?, ?, ?, ?, ?, ?, '0.00', '0.00', ?, ?, ?, ?)`,
        [
          refundId,
          context.businessId,
          sale.BranchId,
          sale.Id,
          refundNumber,
          payload.reason,
          context.userId,
          payload.clientRequestId ?? null,
          now,
          now,
        ],
      )

      // Cumulative, not per-call independent rounding - computing each call's amount
      // from the TOTAL refunded-so-far quantity (rounded once) rather than this call's
      // quantity alone, so repeated partial refunds of the same line always reconcile
      // to the cent on full completion. See RefundSaleCommandHandler's own doc comment
      // on the real rounding-drift bug this guards against.
      const saleItemIds = [...requestedQuantityBySaleItem.keys()]
      const refundedAmountBySaleItem = new Map<string, number>()
      if (saleItemIds.length > 0) {
        const placeholders = saleItemIds.map(() => '?').join(', ')
        const priorRefundItems = allSync<{ [key: string]: SqlValue; SaleItemId: string; Amount: string }>(
          db,
          `SELECT "SaleItemId", "Amount" FROM "RefundItems" WHERE "SaleItemId" IN (${placeholders})`,
          saleItemIds,
        )
        for (const row of priorRefundItems) {
          refundedAmountBySaleItem.set(
            row.SaleItemId,
            (refundedAmountBySaleItem.get(row.SaleItemId) ?? 0) + toCents(row.Amount),
          )
        }
      }

      let totalAmountCents = 0

      for (const line of payload.items) {
        const saleItem = itemsById.get(line.saleItemId)!
        const priorAmountCents = refundedAmountBySaleItem.get(line.saleItemId) ?? 0
        const cumulativeQuantity = saleItem.RefundedQuantity + line.quantity
        const netLineValueCents = toCents(saleItem.NetLineValue)

        const cumulativeAmountCents =
          cumulativeQuantity >= saleItem.Quantity
            ? netLineValueCents
            : roundCents((netLineValueCents * cumulativeQuantity) / saleItem.Quantity)
        const amountCents = cumulativeAmountCents - priorAmountCents
        totalAmountCents += amountCents

        runSync(
          db,
          `INSERT INTO "RefundItems" ("Id", "RefundId", "SaleItemId", "Quantity", "Amount", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newId(), refundId, saleItem.Id, line.quantity, fromCents(amountCents), now, now],
        )

        runSync(db, 'UPDATE "SaleItems" SET "RefundedQuantity" = ?, "UpdatedAt" = ? WHERE "Id" = ?', [
          cumulativeQuantity,
          now,
          saleItem.Id,
        ])
        saleItem.RefundedQuantity = cumulativeQuantity
        refundedAmountBySaleItem.set(line.saleItemId, cumulativeAmountCents)

        const stock = getSync<{ Id: string; QuantityOnHand: number }>(
          db,
          'SELECT "Id", "QuantityOnHand" FROM "ProductStocks" WHERE "ProductId" = ? AND "BranchId" = ?',
          [saleItem.ProductId, sale.BranchId],
        )
        if (stock) {
          const newQuantity = stock.QuantityOnHand + line.quantity
          runSync(
            db,
            'UPDATE "ProductStocks" SET "QuantityOnHand" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
            [newQuantity, now, stock.Id],
          )

          runSync(
            db,
            `INSERT INTO "InventoryTransactions"
              ("Id", "BusinessId", "BranchId", "ProductId", "Type", "QuantityChange", "QuantityAfter", "Reason",
               "ReferenceType", "ReferenceId", "CreatedByUserId", "CreatedAt", "UpdatedAt")
             VALUES (?, ?, ?, ?, 'Refund', ?, ?, ?, 'Refund', ?, ?, ?, ?)`,
            [
              newId(),
              context.businessId,
              sale.BranchId,
              saleItem.ProductId,
              line.quantity,
              newQuantity,
              `Refund ${refundNumber} against sale ${sale.SaleNumber}`,
              refundId,
              context.userId,
              now,
              now,
            ],
          )
        }
      }

      const allRefunded = saleItems.every((i) => i.RefundedQuantity >= i.Quantity)
      runSync(db, 'UPDATE "Sales" SET "Status" = ?, "UpdatedAt" = ? WHERE "Id" = ?', [
        allRefunded ? 'Refunded' : 'PartiallyRefunded',
        now,
        sale.Id,
      ])

      let amountAppliedToBalanceCents = 0
      if (applyToBalance > 0) {
        if (!sale.CustomerId) {
          throw new LocalConflictException('This sale has no customer to apply a balance credit to.')
        }

        const customer = getSync<{ Id: string; CurrentBalance: string; RowVersion: number }>(
          db,
          'SELECT "Id", "CurrentBalance", "RowVersion" FROM "Customers" WHERE "Id" = ?',
          [sale.CustomerId],
        )
        if (!customer) {
          throw new LocalNotFoundException('Customer', sale.CustomerId)
        }

        if (customer.RowVersion !== payload.customerBalanceRowVersion) {
          throw new LocalConflictException(
            "This customer's balance changed since the refund split was calculated. Please review and confirm again.",
          )
        }

        const applyToBalanceCents = numberToCents(applyToBalance)
        if (applyToBalanceCents > totalAmountCents) {
          throw new LocalConflictException('Cannot apply more to the account balance than the refund total.')
        }
        if (applyToBalanceCents > toCents(customer.CurrentBalance)) {
          throw new LocalConflictException('Cannot apply more to the account balance than the customer currently owes.')
        }

        const newBalanceCents = toCents(customer.CurrentBalance) - applyToBalanceCents
        runSync(
          db,
          'UPDATE "Customers" SET "CurrentBalance" = ?, "RowVersion" = "RowVersion" + 1, "UpdatedAt" = ? WHERE "Id" = ?',
          [fromCents(newBalanceCents), now, customer.Id],
        )
        amountAppliedToBalanceCents = applyToBalanceCents

        runSync(
          db,
          `INSERT INTO "CustomerLedgerEntries"
            ("Id", "BusinessId", "CustomerId", "Type", "Amount", "BalanceAfter", "ReferenceType", "ReferenceId",
             "CreatedByUserId", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, 'RefundCredit', ?, ?, 'Refund', ?, ?, ?, ?)`,
          [
            newId(),
            context.businessId,
            customer.Id,
            fromCents(-applyToBalanceCents),
            fromCents(newBalanceCents),
            refundId,
            context.userId,
            now,
            now,
          ],
        )
      }

      runSync(
        db,
        'UPDATE "Refunds" SET "TotalAmount" = ?, "AmountAppliedToBalance" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        [fromCents(totalAmountCents), fromCents(amountAppliedToBalanceCents), now, refundId],
      )

      return buildRefundDtoSync(db, refundId)
    })
  })
}
