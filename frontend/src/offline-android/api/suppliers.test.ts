import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct, getProduct } from './products'
import {
  createSupplier,
  deleteSupplier,
  getSupplierRestockHistory,
  getSuppliers,
  restockFromSupplier,
  updateSupplier,
} from './suppliers'

/** Proves Phase 4's supplier handlers, including that restockFromSupplier correctly
 * reuses adjustStock (real InventoryTransaction, real stock increase) and tags it so
 * getSupplierRestockHistory can find it again - the exact linkage
 * RestockFromSupplierCommand.cs/GetSupplierRestockHistoryQuery.cs depend on. */
describe('offline-android suppliers api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  it('creates, lists, updates, and soft-deletes a supplier', async () => {
    const supplier = await createSupplier({ name: 'Golden Star Distributors' })
    expect(supplier.isActive).toBe(true)

    const list = await getSuppliers()
    expect(list).toHaveLength(1)

    await updateSupplier({ ...supplier, name: 'Golden Star Ltd', isActive: true })
    await deleteSupplier(supplier.id)

    const listAfterDelete = await getSuppliers()
    expect(listAfterDelete).toHaveLength(0) // getSuppliers only returns active ones
  })

  it('rejects restocking from an inactive supplier', async () => {
    const supplier = await createSupplier({ name: 'Golden Star Distributors' })
    await deleteSupplier(supplier.id)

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

    await expect(
      restockFromSupplier(supplier.id, { productId: product.id, branchId, quantity: 5 }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('increases stock, writes a tagged InventoryTransaction, and updates cost price when given', async () => {
    const supplier = await createSupplier({ name: 'Golden Star Distributors' })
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

    const result = await restockFromSupplier(supplier.id, {
      productId: product.id,
      branchId,
      quantity: 20,
      unitCost: 9.5,
    })
    expect(result.quantityOnHand).toBe(30)

    const updatedProduct = await getProduct(product.id, branchId)
    expect(updatedProduct.costPrice).toBe(9.5)

    const history = await getSupplierRestockHistory(supplier.id)
    expect(history).toHaveLength(1)
    expect(history[0].quantity).toBe(20)
    expect(history[0].productId).toBe(product.id)
  })
})
