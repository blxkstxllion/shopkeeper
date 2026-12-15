import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct, getProduct } from './products'
import { createCustomer, getCustomer, getCustomerLedger } from './customers'
import { createSale, getSale, refundSale, voidSale } from './sales'
import { getInventoryTransactions } from './inventory'
import type { CreateSalePayload } from '@/types/sale'

/** Proves Phase 5's RefundSaleCommand/VoidSaleCommand port against a real WASM SQLite
 * database: partial refunds restore stock and update Sale.Status correctly, the
 * cumulative rounding scheme reconciles exactly to NetLineValue on full completion,
 * applyToBalance's staleness/limit checks hold, and voiding a credit sale reverses its
 * Charge ledger entry in full. */
describe('offline-android refund/void api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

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

  async function makeSale(productId: string, quantity: number, unitPrice: number, clientRequestId: string) {
    const payload: CreateSalePayload = {
      branchId,
      items: [{ productId, quantity, discountAmount: 0 }],
      discountAmount: 0,
      payments: [{ method: 'Cash', amount: quantity * unitPrice }],
      clientRequestId,
    }
    return createSale(payload)
  }

  describe('refundSale', () => {
    it('fully refunds a sale, restores stock, and marks the sale Refunded', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 3, 10, 'sale-1')

      const refund = await refundSale(sale.id, {
        items: [{ saleItemId: sale.items[0].id, quantity: 3 }],
        reason: 'Customer changed their mind',
      })

      expect(refund.totalAmount).toBe(30)
      expect(refund.refundNumber).toMatch(/^R-\d{6}$/)

      const updatedSale = await getSale(sale.id)
      expect(updatedSale.status).toBe('Refunded')
      expect(updatedSale.items[0].refundedQuantity).toBe(3)

      const updatedProduct = await getProduct(product.id, branchId)
      expect(updatedProduct.quantityOnHand).toBe(20) // 20 - 3 (sale) + 3 (refund)

      const transactions = await getInventoryTransactions({ productId: product.id })
      const refundTransaction = transactions.items.find((t) => t.type === 'Refund' && t.referenceType === 'Refund')
      expect(refundTransaction).toBeDefined()
      expect(refundTransaction!.quantityChange).toBe(3)
    })

    it('partially refunds a sale and marks it PartiallyRefunded', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 4, 10, 'sale-2')

      await refundSale(sale.id, { items: [{ saleItemId: sale.items[0].id, quantity: 1 }], reason: 'Damaged unit' })

      const updatedSale = await getSale(sale.id)
      expect(updatedSale.status).toBe('PartiallyRefunded')
      expect(updatedSale.items[0].refundedQuantity).toBe(1)
    })

    it('reconciles exactly to NetLineValue after multiple partial refunds, even with rounding', async () => {
      // A single-line sale's NetLineValue always equals Total exactly (it's the sole,
      // "last" line in the allocation loop) - the rounding-drift risk this test actually
      // targets is dividing that fixed NetLineValue ($10.00) by Quantity (3) on each
      // partial refund (1000/3 = 333.33...), not the line's own creation-time value. A
      // $0.02 line discount forces LineRevenue/NetLineValue to land on exactly $10.00
      // despite 3 not dividing evenly into it.
      const product = await makeProduct({ sellingPrice: 3.34, costPrice: 1, initialQuantity: 10 })
      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 3, discountAmount: 0.02 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 10 }],
        clientRequestId: 'sale-3',
      })
      expect(sale.items[0].netLineValue).toBe(10)

      const refund1 = await refundSale(sale.id, {
        items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        reason: 'Partial 1',
      })
      const refund2 = await refundSale(sale.id, {
        items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        reason: 'Partial 2',
      })
      const refund3 = await refundSale(sale.id, {
        items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        reason: 'Partial 3',
      })

      const updatedSale = await getSale(sale.id)
      expect(updatedSale.status).toBe('Refunded')

      // The three partial refunds must sum exactly to NetLineValue ($10.00) - not a cent
      // short or over, which a naive per-call-independent rounding would produce.
      const sumOfRefunds = Math.round((refund1.totalAmount + refund2.totalAmount + refund3.totalAmount) * 100) / 100
      expect(sumOfRefunds).toBe(10)
    })

    it('rejects refunding more than the refundable quantity', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 2, 10, 'sale-4')

      await expect(
        refundSale(sale.id, { items: [{ saleItemId: sale.items[0].id, quantity: 3 }], reason: 'Too many' }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('rejects refunding a sale that is not in Completed/PartiallyRefunded status', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 2, 10, 'sale-5')
      await voidSale(sale.id, 'Mistake')

      await expect(
        refundSale(sale.id, { items: [{ saleItemId: sale.items[0].id, quantity: 1 }], reason: 'Too late' }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('replays an idempotent clientRequestId without refunding twice', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 2, 10, 'sale-6')

      const payload = {
        items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        reason: 'Replay test',
        clientRequestId: 'refund-replay-1',
      }
      const first = await refundSale(sale.id, payload)
      const second = await refundSale(sale.id, payload)
      expect(second.id).toBe(first.id)

      const updatedSale = await getSale(sale.id)
      expect(updatedSale.items[0].refundedQuantity).toBe(1) // not 2
    })

    describe('applyToBalance', () => {
      it('applies part of the refund to the customer balance and records a RefundCredit entry', async () => {
        const customer = await createCustomer({ name: 'Kwame Mensah' })
        const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

        const sale = await createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 40 }],
          customerId: customer.id,
          allowCredit: true,
          clientRequestId: 'sale-credit-1',
        })

        const customerAfterSale = await getCustomer(customer.id)
        expect(customerAfterSale.currentBalance).toBe(60)

        const refund = await refundSale(sale.id, {
          items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
          reason: 'Full refund, apply to balance',
          applyToBalance: 60,
          customerBalanceRowVersion: customerAfterSale.balanceRowVersion,
        })

        expect(refund.amountAppliedToBalance).toBe(60)

        const customerAfterRefund = await getCustomer(customer.id)
        expect(customerAfterRefund.currentBalance).toBe(0)

        const ledger = await getCustomerLedger(customer.id)
        const refundCreditEntry = ledger.items.find((e) => e.type === 'RefundCredit')
        expect(refundCreditEntry).toBeDefined()
        expect(refundCreditEntry!.amount).toBe(-60)
      })

      it('rejects a stale customerBalanceRowVersion', async () => {
        const customer = await createCustomer({ name: 'Kwame Mensah' })
        const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

        const sale = await createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 40 }],
          customerId: customer.id,
          allowCredit: true,
          clientRequestId: 'sale-credit-2',
        })

        await expect(
          refundSale(sale.id, {
            items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
            reason: 'Stale version',
            applyToBalance: 60,
            customerBalanceRowVersion: 999,
          }),
        ).rejects.toMatchObject({ status: 409 })
      })

      it('rejects applying more to balance than the refund total', async () => {
        const customer = await createCustomer({ name: 'Kwame Mensah' })
        const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

        const sale = await createSale({
          branchId,
          items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
          discountAmount: 0,
          payments: [{ method: 'Cash', amount: 40 }],
          customerId: customer.id,
          allowCredit: true,
          clientRequestId: 'sale-credit-3',
        })
        const customerAfterSale = await getCustomer(customer.id)

        await expect(
          refundSale(sale.id, {
            items: [{ saleItemId: sale.items[0].id, quantity: 1 }],
            reason: 'Over-apply',
            applyToBalance: 999,
            customerBalanceRowVersion: customerAfterSale.balanceRowVersion,
          }),
        ).rejects.toMatchObject({ status: 409 })
      })
    })
  })

  describe('voidSale', () => {
    it('restores stock and marks the sale Voided', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 5, 10, 'void-1')

      await voidSale(sale.id, 'Rang up the wrong item')

      const updatedSale = await getSale(sale.id)
      expect(updatedSale.status).toBe('Voided')
      expect(updatedSale.voidReason).toBe('Rang up the wrong item')

      const updatedProduct = await getProduct(product.id, branchId)
      expect(updatedProduct.quantityOnHand).toBe(20) // fully restored
    })

    it("reverses a credit sale's Charge in full via a ChargeReversal entry", async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      const product = await makeProduct({ sellingPrice: 100, costPrice: 50, initialQuantity: 10 })

      const sale = await createSale({
        branchId,
        items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
        discountAmount: 0,
        payments: [{ method: 'Cash', amount: 40 }],
        customerId: customer.id,
        allowCredit: true,
        clientRequestId: 'sale-credit-void-1',
      })

      const customerAfterSale = await getCustomer(customer.id)
      expect(customerAfterSale.currentBalance).toBe(60)

      await voidSale(sale.id, 'Mistaken sale')

      const customerAfterVoid = await getCustomer(customer.id)
      expect(customerAfterVoid.currentBalance).toBe(0)

      const ledger = await getCustomerLedger(customer.id)
      const reversal = ledger.items.find((e) => e.type === 'ChargeReversal')
      expect(reversal).toBeDefined()
      expect(reversal!.amount).toBe(-60)
    })

    it('rejects voiding a sale that has already been voided', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 2, 10, 'void-2')
      await voidSale(sale.id, 'First void')

      await expect(voidSale(sale.id, 'Second void')).rejects.toMatchObject({ status: 409 })
    })

    it('rejects an empty reason', async () => {
      const product = await makeProduct({ sellingPrice: 10, costPrice: 6, initialQuantity: 20 })
      const sale = await makeSale(product.id, 2, 10, 'void-3')

      await expect(voidSale(sale.id, '   ')).rejects.toMatchObject({ status: 409 })
    })
  })
})
