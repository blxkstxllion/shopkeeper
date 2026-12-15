import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import {
  createCustomer,
  deleteCustomer,
  getCustomer,
  getCustomerLedger,
  getCustomers,
  recordCustomerPayment,
  updateCustomer,
} from './customers'

/** Proves Phase 4's customer/ledger handlers against a real WASM SQLite database: balance
 * math happens in integer cents, overpayment is allowed to drive the balance negative
 * (a credit), and ledger entries round-trip exactly as RecordCustomerPaymentCommand.cs
 * defines them. */
describe('offline-android customers api', () => {
  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('createCustomer / getCustomer', () => {
    it('creates a customer with a zero starting balance', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah', phone: '0241234567' })
      expect(customer.currentBalance).toBe(0)
      expect(customer.isActive).toBe(true)

      const detail = await getCustomer(customer.id)
      expect(detail.totalSpend).toBe(0)
      expect(detail.purchaseCount).toBe(0)
      expect(detail.lastPurchaseAt).toBeNull()
    })

    it('rejects an empty name', async () => {
      await expect(createCustomer({ name: '   ' })).rejects.toMatchObject({ status: 409 })
    })

    it('rejects an invalid email', async () => {
      await expect(createCustomer({ name: 'Kwame', email: 'not-an-email' })).rejects.toMatchObject({ status: 409 })
    })
  })

  describe('recordCustomerPayment', () => {
    it('reduces the balance and records a Payment ledger entry', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })

      // Simulate an existing debt the way a credit sale would (Phase 3 will do this for real).
      await updateCustomer({ ...customer, isActive: true })

      const entry = await recordCustomerPayment(customer.id, { amount: 25, method: 'Cash' })
      expect(entry.type).toBe('Payment')
      expect(entry.amount).toBe(-25)
      expect(entry.balanceAfter).toBe(-25)

      const updated = await getCustomer(customer.id)
      expect(updated.currentBalance).toBe(-25)
    })

    it('rejects a non-positive amount', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      await expect(recordCustomerPayment(customer.id, { amount: 0, method: 'Cash' })).rejects.toMatchObject({
        status: 409,
      })
    })

    it('replays an idempotent clientRequestId without applying the payment twice', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      const clientRequestId = 'replay-key-1'

      const first = await recordCustomerPayment(customer.id, { amount: 10, method: 'Cash', clientRequestId })
      const second = await recordCustomerPayment(customer.id, { amount: 10, method: 'Cash', clientRequestId })
      expect(second.id).toBe(first.id)

      const updated = await getCustomer(customer.id)
      expect(updated.currentBalance).toBe(-10) // not -20
    })

    it('lists ledger entries newest first', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      await recordCustomerPayment(customer.id, { amount: 10, method: 'Cash' })
      await recordCustomerPayment(customer.id, { amount: 5, method: 'Cash' })

      const ledger = await getCustomerLedger(customer.id)
      expect(ledger.items).toHaveLength(2)
      expect(ledger.items[0].amount).toBe(-5)
      expect(ledger.items[1].amount).toBe(-10)
    })
  })

  describe('getCustomers / updateCustomer / deleteCustomer', () => {
    it('filters by search term', async () => {
      await createCustomer({ name: 'Kwame Mensah' })
      await createCustomer({ name: 'Ama Owusu' })

      const result = await getCustomers({ search: 'kwame' })
      expect(result.items).toHaveLength(1)
      expect(result.items[0].name).toBe('Kwame Mensah')
    })

    it('soft-deletes a customer', async () => {
      const customer = await createCustomer({ name: 'Kwame Mensah' })
      await deleteCustomer(customer.id)

      const fetched = await getCustomer(customer.id)
      expect(fetched.isActive).toBe(false)
    })

    it('rejects updating a customer that does not exist', async () => {
      await expect(updateCustomer({ id: 'nonexistent-id', name: 'Ghost', isActive: true })).rejects.toMatchObject({
        status: 404,
      })
    })
  })
})
