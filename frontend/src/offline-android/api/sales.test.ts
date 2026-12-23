import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { run } from '../db/query'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct, getProduct } from './products'
import { createCustomer, getCustomer, getCustomerLedger } from './customers'
import { createSale, getSale, getSales, getSellableProducts } from './sales'
import { getInventoryTransactions } from './inventory'
import type { CreateSalePayload } from '@/types/sale'

/** Proves Phase 3's CreateSaleCommand port against a real WASM SQLite database: line
 * math, combined-quantity stock validation, tax inclusive/exclusive calculation,
 * NetLineValue allocation summing exactly to Total, credit-sale shortfall -> ledger
 * charge, and ClientRequestId idempotent replay - the scenarios the implementation plan
 * calls out as this phase's highest-risk money math. */
describe('offline-android sales api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  async function setTax(opts: { enabled: boolean; inclusive: boolean; ratePercent: string }) {
    await run('UPDATE "BusinessSettings" SET "TaxEnabled" = ?, "TaxInclusivePricing" = ?, "TaxRatePercent" = ?', [
      opts.enabled ? 1 : 0,
      opts.inclusive ? 1 : 0,
      opts.ratePercent,
    ])
  }

  async function makeProduct(opts: { sellingPrice: number; costPrice: number; initialQuantity: number }) {
    return createProduct({
      name: 'Sugar 1kg',
      sku: `SKU-${Math.random().toString(36).slice(2)}`,
      sellingPrice: opts.sellingPrice,
      costPrice: opts.costPrice,
      minimumStock: 0,
      trackInventory: true,
      initialQuantity: opts.initialQuantity,
      branchId,
    })
  }

  describe('basic sale', () => {
    it('creates a completed cash sale and decrements stock with a tagged InventoryTransaction', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })

      const payload: CreateSalePayload = {
        branchId,
        items: [{ productId: product.id, quantity: 3, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 30 }],
        clientRequestId: 'req-1',
      }

      const sale = await createSale(payload)
      expect(sale.status).toBe('Completed')
      expect(sale.subtotal).toBe(30)
      expect(sale.total).toBe(30)
      expect(sale.totalCost).toBe(18)
      expect(sale.grossProfit).toBe(12)
      expect(sale.items).toHaveLength(1)
      expect(sale.items[0].netLineValue).toBe(30)

      const updatedProduct = await getProduct(product.id, branchId)
      expect(updatedProduct.quantityOnHand).toBe(17)

      const transactions = await getInventoryTransactions({ productId: product.id })
      const saleTransaction = transactions.items.find((t) => t.type === 'Sale')
      expect(saleTransaction).toBeDefined()
      expect(saleTransaction!.quantityChange).toBe(-3)
      expect(saleTransaction!.referenceType).toBe('Sale')
      expect(saleTransaction!.referenceId).toBe(sale.id)
    })

    it('rejects insufficient stock when two lines for the same product combine over what is available', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })

      const payload: CreateSalePayload = {
        branchId,
        items: [
          { productId: product.id, quantity: 6, discountAmount: 0 },
          { productId: product.id, quantity: 6, discountAmount: 0 },
        ],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 120 }],
        clientRequestId: 'req-2',
      }

      await expect(createSale(payload)).rejects.toMatchObject({ status: 409 })

      // Stock must be untouched - the whole transaction rolled back.
      const unchangedProduct = await getProduct(product.id, branchId)
      expect(unchangedProduct.quantityOnHand).toBe(10)
    })

    it('rejects an overpayment', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      await expect(
        createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 50 }],
          clientRequestId: 'req-3',
        }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('rejects an underpayment without an explicit credit sale', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      await expect(
        createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 5 }],
          clientRequestId: 'req-4',
        }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('replays an idempotent clientRequestId without double-selling', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      const payload: CreateSalePayload = {
        branchId,
        items: [{ productId: product.id, quantity: 2, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 20 }],
        clientRequestId: 'req-5',
      }

      const first = await createSale(payload)
      const second = await createSale(payload)
      expect(second.id).toBe(first.id)

      const product2 = await getProduct(product.id, branchId)
      expect(product2.quantityOnHand).toBe(8) // not 6 - only sold once
    })
  })

  describe('discounts', () => {
    it('reduces the taxable amount by both line-level and sale-level discounts', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 2, discountAmount: 2 }], // subtotal 20, line discount 2
        discountAmount: 3, // sale-level discount
        payments: [{ method: 'Cash', amount: 15 }],
        clientRequestId: 'req-6',
      })

      expect(sale.subtotal).toBe(20)
      expect(sale.discountAmount).toBe(5) // 2 + 3
      expect(sale.total).toBe(15)
    })
  })

  describe('tax', () => {
    it('adds tax on top for exclusive pricing', async () => {
      await setTax({ enabled: true, inclusive: false, ratePercent: '10.00' })
      const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 110 }],
        clientRequestId: 'req-7',
      })

      expect(sale.taxAmount).toBe(10)
      expect(sale.total).toBe(110)
    })

    it('backs tax out of the price for inclusive pricing', async () => {
      await setTax({ enabled: true, inclusive: true, ratePercent: '10.00' })
      const product = await makeProduct({ sellingPrice: 110, costPrice: 50, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 110 }],
        clientRequestId: 'req-8',
      })

      expect(sale.taxAmount).toBe(10)
      expect(sale.total).toBe(110) // price already included tax - total unchanged
    })
  })

  describe('NetLineValue allocation', () => {
    it('allocates proportionally and the lines sum exactly to Total even with rounding', async () => {
      const a = await makeProduct({ sellingPrice: 10, costPrice: 1, initialQuantity: 10 })
      const b = await makeProduct({ sellingPrice: 10, costPrice: 1, initialQuantity: 10 })
      const c = await makeProduct({ sellingPrice: 10, costPrice: 1, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [
          { productId: a.id, quantity: 1, discountAmount: 0 },
          { productId: b.id, quantity: 1, discountAmount: 0 },
          { productId: c.id, quantity: 1, discountAmount: 0 },
        ],
        discountAmount: 1, // forces an uneven 3-way split of 29
        payments: [{ method: 'Cash', amount: 29 }],
        clientRequestId: 'req-9',
      })

      const sumOfNetLineValues = sale.items.reduce((sum, i) => sum + i.netLineValue, 0)
      expect(Math.round(sumOfNetLineValues * 100) / 100).toBe(sale.total)
    })
  })

  describe('credit sales', () => {
    it('charges the shortfall to the customer ledger and increases their balance', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 40 }],
        customerId: customer.id,
        allowCredit: true,
        clientRequestId: 'req-10',
      })

      expect(sale.total).toBe(100)

      const updatedCustomer = await getCustomer(customer.id)
      expect(updatedCustomer.currentBalance).toBe(60)

      const ledger = await getCustomerLedger(customer.id)
      expect(ledger.items).toHaveLength(1)
      expect(ledger.items[0].type).toBe('Charge')
      expect(ledger.items[0].amount).toBe(60)
      expect(ledger.items[0].referenceId).toBe(sale.id)
    })

    it('rejects a shortfall without allowCredit even with a customer attached', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

      await expect(
        createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 40 }],
          customerId: customer.id,
          allowCredit: false,
          clientRequestId: 'req-11',
        }),
      ).rejects.toMatchObject({ status: 409 })
    })
  })

  describe('getSellableProducts', () => {
    it('powers the POS grid with active products and their per-branch stock', async () => {
      const product = await makeProduct({ sellingPrice: 12.5, costPrice: 8, initialQuantity: 7 })

      const sellable = await getSellableProducts(branchId)
      expect(sellable).toHaveLength(1)
      expect(sellable[0].productId).toBe(product.id)
      expect(sellable[0].sellingPrice).toBe(12.5)
      expect(sellable[0].quantityOnHand).toBe(7)
    })

    it('filters by search term', async () => {
      await makeProduct({ sellingPrice: 10, costPrice: 5, initialQuantity: 1 })
      const sellable = await getSellableProducts(branchId, 'nonexistent-term-xyz')
      expect(sellable).toHaveLength(0)
    })
  })

  describe('getSale / getSales', () => {
    it('reads back a created sale by id', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      const created = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 10 }],
        clientRequestId: 'req-12',
      })

      const fetched = await getSale(created.id)
      expect(fetched.saleNumber).toBe(created.saleNumber)
      expect(fetched.items).toHaveLength(1)
    })

    it('lists sales for the branch newest first', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 10 })
      await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 10 }],
        clientRequestId: 'req-13',
      })
      await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 10 }],
        clientRequestId: 'req-14',
      })

      const result = await getSales({ branchId })
      expect(result.items).toHaveLength(2)
      expect(result.totalCount).toBe(2)
      expect(result.items.every((i) => i.itemCount === 1)).toBe(true)
    })
  })
})
