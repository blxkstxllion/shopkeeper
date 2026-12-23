import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct } from './products'
import { adjustStock, getInventoryStats, getInventoryTransactions } from './inventory'

/** Proves Phase 2's inventory ledger against a real WASM SQLite database: every stock
 * change writes an InventoryTransaction, stock never goes negative, and the stats query
 * matches GetInventoryStatsQuery.cs's definitions exactly. */
describe('offline-android inventory api', () => {
  let branchId: string
  let productId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
    const product = await createProduct({
      name: 'Sugar 1kg',
      sku: 'SUG-1KG',
      sellingPrice: 12.5,
      costPrice: 8,
      minimumStock: 5,
      trackInventory: true,
      initialQuantity: 10,
      branchId,
    })
    productId = product.id
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('adjustStock', () => {
    it('increases stock and records an Adjustment transaction', async () => {
      const result = await adjustStock({ productId, branchId, quantityChange: 5, reason: 'Restock' })
      expect(result.quantityOnHand).toBe(15)

      const transactions = await getInventoryTransactions({ productId })
      expect(transactions.items).toHaveLength(2) // InitialStock + this Adjustment
      expect(transactions.items[0].type).toBe('Adjustment')
      expect(transactions.items[0].quantityChange).toBe(5)
      expect(transactions.items[0].quantityAfter).toBe(15)
    })

    it('rejects an adjustment that would take stock negative', async () => {
      await expect(adjustStock({ productId, branchId, quantityChange: -999, reason: 'Oops' })).rejects.toMatchObject({
        status: 409,
      })
    })

    it('rejects a zero quantity change', async () => {
      await expect(adjustStock({ productId, branchId, quantityChange: 0, reason: 'Noop' })).rejects.toMatchObject({
        status: 409,
      })
    })

    it('rejects adjusting a product that does not track inventory', async () => {
      const untracked = await createProduct({
        name: 'Service fee',
        sku: 'SVC-1',
        sellingPrice: 5,
        costPrice: 0,
        minimumStock: 0,
        trackInventory: false,
        initialQuantity: 0,
      })

      await expect(
        adjustStock({ productId: untracked.id, branchId, quantityChange: 1, reason: 'Test' }),
      ).rejects.toMatchObject({ status: 409 })
    })
  })

  describe('getInventoryStats', () => {
    it('counts total/low-stock/out-of-stock and values inventory at cost price', async () => {
      await createProduct({
        name: 'Rice 5kg',
        sku: 'RICE-5KG',
        sellingPrice: 30,
        costPrice: 22,
        minimumStock: 10,
        trackInventory: true,
        initialQuantity: 0,
        branchId,
      })

      const stats = await getInventoryStats(branchId)
      expect(stats.totalProducts).toBe(2)
      expect(stats.outOfStockCount).toBe(1)
      expect(stats.lowStockCount).toBe(0)
      // Sugar: 10 * 8.00 = 80.00, Rice: 0 * 22.00 = 0.00
      expect(stats.inventoryValue).toBe(80)
    })
  })
})
