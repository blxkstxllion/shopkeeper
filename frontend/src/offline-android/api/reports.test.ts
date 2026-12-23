import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { run } from '../db/query'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct } from './products'
import { createExpense, createExpenseCategory } from './expenses'
import { createSale } from './sales'
import { getExpenseReport, getInventoryReport, getProfitabilityReport } from './reports'
import type { CreateSalePayload } from '@/types/sale'

/** Proves Phase 7's GetProfitabilityReportQuery/GetInventoryReportQuery/
 * GetExpenseReportQuery ports against a real WASM SQLite database: date-range
 * filtering, expenses netted out of NetProfit (but not out of revenue), byBranch only
 * populated when unscoped, and inventory turnover ratios. */
describe('offline-android reports api', () => {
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
    createdAtDate: string,
  ) {
    const payload: CreateSalePayload = {
      branchId,
      items: [{ productId, quantity, discountAmount: 0 }],
      discountAmount: 0,
      payments: [{ method: 'Cash', amount: quantity * unitPrice }],
      clientRequestId,
    }
    const sale = await createSale(payload)
    await run('UPDATE "Sales" SET "CreatedAt" = ? WHERE "Id" = ?', [`${createdAtDate}T12:00:00.000Z`, sale.id])
    return sale
  }

  describe('getProfitabilityReport', () => {
    it('computes totals, nets expenses out of NetProfit but not revenue, and populates byBranch when unscoped', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
      await makeSale(product.id, 5, 10, 'profit-1', '2026-01-10') // revenue 50, profit 20

      const category = await createExpenseCategory({ name: 'Rent' })
      await createExpense({ branchId, expenseCategoryId: category.id, amount: 5, expenseDate: '2026-01-10' })

      const report = await getProfitabilityReport({ from: '2026-01-01', to: '2026-01-31' })
      expect(report.totals.revenue).toBe(50)
      expect(report.totals.grossProfit).toBe(20)
      expect(report.totals.totalExpenses).toBe(5)
      expect(report.totals.netProfit).toBe(15) // 20 - 5
      expect(report.totals.grossMarginPercent).toBe(40) // 20/50

      expect(report.byBranch).toHaveLength(1) // unscoped (no branchId param) - the one branch shows up
      expect(report.byBranch[0].branchId).toBe(branchId)

      expect(report.byCashier).toHaveLength(1)
      expect(report.byCashier[0].salesCount).toBe(1)

      expect(report.topProducts).toHaveLength(1)
      expect(report.topProducts[0].profit).toBe(20)
    })

    it('excludes byBranch when a specific branch is requested (scoped)', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
      await makeSale(product.id, 1, 10, 'profit-2', '2026-01-10')

      const report = await getProfitabilityReport({ from: '2026-01-01', to: '2026-01-31', branchId })
      expect(report.byBranch).toHaveLength(0)
    })

    it('excludes sales outside the date range', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 100 })
      await makeSale(product.id, 1, 10, 'profit-3', '2026-02-15') // outside January range

      const report = await getProfitabilityReport({ from: '2026-01-01', to: '2026-01-31' })
      expect(report.totals.revenue).toBe(0)
    })

    it('rejects a To date before From', async () => {
      await expect(getProfitabilityReport({ from: '2026-01-31', to: '2026-01-01' })).rejects.toMatchObject({
        status: 409,
      })
    })
  })

  describe('getExpenseReport', () => {
    it('computes category totals/percentages and a daily trend', async () => {
      const rent = await createExpenseCategory({ name: 'Rent' })
      const utilities = await createExpenseCategory({ name: 'Utilities' })
      await createExpense({ branchId, expenseCategoryId: rent.id, amount: 300, expenseDate: '2026-01-05' })
      await createExpense({ branchId, expenseCategoryId: utilities.id, amount: 100, expenseDate: '2026-01-05' })

      const report = await getExpenseReport({ from: '2026-01-01', to: '2026-01-31' })
      expect(report.totalAmount).toBe(400)
      expect(report.byCategory).toHaveLength(2)
      expect(report.byCategory[0].categoryName).toBe('Rent')
      expect(report.byCategory[0].percentOfTotal).toBe(75)

      const dayPoint = report.dailyTrend.find((p) => p.date === '2026-01-05')
      expect(dayPoint?.amount).toBe(400)
    })
  })

  describe('getInventoryReport', () => {
    it('reports valuation, low/out-of-stock products, and turnover ratio from real sales', async () => {
      const lowStockProduct = await makeProduct({ sellingPrice: 10, costPrice: 5, initialQuantity: 3, minimumStock: 5 })
      const outOfStockProduct = await makeProduct({
        sellingPrice: 10,
        costPrice: 8,
        initialQuantity: 0,
        minimumStock: 5,
      })
      const turnoverProduct = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      await makeSale(turnoverProduct.id, 5, 10, 'inv-1', '2026-01-10')

      const report = await getInventoryReport({ from: '2026-01-01', to: '2026-01-31', branchId })
      expect(report.valuation.lowStockCount).toBe(1)
      expect(report.valuation.outOfStockCount).toBe(1)
      expect(report.lowStockProducts[0].productId).toBe(lowStockProduct.id)
      expect(report.outOfStockProducts[0].productId).toBe(outOfStockProduct.id)

      const turnoverEntry = report.turnover.find((t) => t.productId === turnoverProduct.id)
      expect(turnoverEntry?.unitsSoldInRange).toBe(5)
      expect(turnoverEntry?.quantityOnHand).toBe(5) // 10 - 5 sold
      expect(turnoverEntry?.turnoverRatio).toBe(1) // 5 sold / 5 on hand
    })
  })
})
