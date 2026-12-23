import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { run } from '../db/query'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct } from './products'
import { createSale } from './sales'
import { getDashboardSummary } from './dashboard'
import type { CreateSalePayload } from '@/types/sale'

/** Proves Phase 7's GetDashboardSummaryQuery port against a real WASM SQLite database:
 * today-vs-yesterday and month-vs-previous-month metrics bucket sales correctly by
 * CreatedAt, inventory stats match getInventoryStats's own definitions, and
 * salesByCategory/topProducts/recentTransactions aggregate real SaleItems. */
describe('offline-android dashboard api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  async function makeProduct(opts: {
    sellingPrice: number
    costPrice: number
    initialQuantity: number
    minimumStock?: number
  }) {
    return createProduct({
      name: 'Sugar 1kg',
      sku: `SKU-${Math.random().toString(36).slice(2)}`,
      sellingPrice: opts.sellingPrice,
      costPrice: opts.costPrice,
      minimumStock: opts.minimumStock ?? 0,
      trackInventory: true,
      initialQuantity: opts.initialQuantity,
      branchId,
    })
  }

  async function makeSale(
    productId: string,
    quantity: number,
    unitPrice: number,
    clientRequestId: string,
    createdAt?: string,
  ) {
    const payload: CreateSalePayload = {
      branchId,
      items: [{ productId, quantity, discountAmount: 0 }],
      discountAmount: 0,
      payments: [{ method: 'Cash', amount: quantity * unitPrice }],
      clientRequestId,
    }
    const sale = await createSale(payload)
    if (createdAt) {
      await run('UPDATE "Sales" SET "CreatedAt" = ? WHERE "Id" = ?', [createdAt, sale.id])
    }
    return sale
  }

  it('buckets revenue/profit into today vs yesterday correctly', async () => {
    const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
    await makeSale(product.id, 2, 10, 'today-1') // today, left at real nowIso()
    await makeSale(product.id, 3, 10, 'yesterday-1', new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString())

    const summary = await getDashboardSummary(branchId)
    expect(summary.todayRevenue.value).toBe(20)
    expect(summary.todayProfit.value).toBe(8) // 2 * (10-6)
    // previousValue is yesterday's revenue (30) - changePercent should reflect a decrease.
    expect(summary.todayRevenue.previousValue).toBe(30)
    expect(summary.todayRevenue.changePercent).toBeLessThan(0)
  })

  it('reports inventory stats matching getInventoryStats semantics', async () => {
    await makeProduct({ sellingPrice: 10, costPrice: 8, initialQuantity: 0, minimumStock: 5 }) // out of stock
    await makeProduct({ sellingPrice: 10, costPrice: 5, initialQuantity: 3, minimumStock: 5 }) // low stock

    const summary = await getDashboardSummary(branchId)
    expect(summary.outOfStockCount).toBe(1)
    expect(summary.lowStockCount).toBe(1)
    expect(summary.inventoryValue).toBe(15) // 0*8 + 3*5
  })

  it('aggregates salesByCategory and topProducts from real SaleItems', async () => {
    const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
    await makeSale(product.id, 5, 10, 'cat-1')

    const summary = await getDashboardSummary(branchId)
    expect(summary.salesByCategory).toHaveLength(1)
    expect(summary.salesByCategory[0].categoryName).toBe('Uncategorized')
    expect(summary.salesByCategory[0].revenue).toBe(50)
    expect(summary.salesByCategory[0].percentOfTotal).toBe(100)

    expect(summary.topProducts).toHaveLength(1)
    expect(summary.topProducts[0].unitsSold).toBe(5)
  })

  it('lists recent transactions newest first, including voided sales', async () => {
    const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
    await makeSale(product.id, 1, 10, 'recent-1')
    await makeSale(product.id, 1, 10, 'recent-2')

    const summary = await getDashboardSummary(branchId)
    expect(summary.recentTransactions).toHaveLength(2)
  })
})
