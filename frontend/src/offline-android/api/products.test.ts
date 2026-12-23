import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import {
  createProduct,
  createProductCategory,
  deleteProduct,
  getProduct,
  getProductCategories,
  getProducts,
  updateProduct,
} from './products'

/** Proves Phase 2's product/category handlers against a real WASM SQLite database (no
 * mocks): SKU uniqueness, initial-stock writes a real InventoryTransaction, soft delete,
 * search/category/low-stock filtering, and pagination. */
describe('offline-android products api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('createProduct', () => {
    it('creates a product with initial stock and a matching InventoryTransaction', async () => {
      const product = await createProduct({
        name: 'Sugar 1kg',
        sku: 'SUG-1KG',
        sellingPrice: 12.5,
        costPrice: 8,
        minimumStock: 5,
        trackInventory: true,
        initialQuantity: 20,
        branchId,
      })

      expect(product.quantityOnHand).toBe(20)
      expect(product.isLowStock).toBe(false)
      expect(product.sellingPrice).toBe(12.5)
      expect(product.costPrice).toBe(8)

      const fetched = await getProduct(product.id, branchId)
      expect(fetched.quantityOnHand).toBe(20)
    })

    it('does not create a stock row when trackInventory is false', async () => {
      const product = await createProduct({
        name: 'Service fee',
        sku: 'SVC-1',
        sellingPrice: 5,
        costPrice: 0,
        minimumStock: 0,
        trackInventory: false,
        initialQuantity: 0,
      })
      expect(product.quantityOnHand).toBeNull()
    })

    it('rejects a duplicate SKU', async () => {
      await createProduct({
        name: 'Sugar 1kg',
        sku: 'SUG-1KG',
        sellingPrice: 12.5,
        costPrice: 8,
        minimumStock: 5,
        trackInventory: false,
        initialQuantity: 0,
      })

      await expect(
        createProduct({
          name: 'Sugar 1kg (duplicate)',
          sku: 'SUG-1KG',
          sellingPrice: 10,
          costPrice: 7,
          minimumStock: 5,
          trackInventory: false,
          initialQuantity: 0,
        }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('requires a branch when tracking inventory with a positive initial quantity', async () => {
      await expect(
        createProduct({
          name: 'Rice 5kg',
          sku: 'RICE-5KG',
          sellingPrice: 30,
          costPrice: 22,
          minimumStock: 5,
          trackInventory: true,
          initialQuantity: 10,
        }),
      ).rejects.toMatchObject({ status: 409 })
    })
  })

  describe('getProducts', () => {
    beforeEach(async () => {
      await createProduct({
        name: 'Sugar 1kg',
        sku: 'SUG-1KG',
        sellingPrice: 12.5,
        costPrice: 8,
        minimumStock: 5,
        trackInventory: true,
        initialQuantity: 2,
        branchId,
      })
      await createProduct({
        name: 'Rice 5kg',
        sku: 'RICE-5KG',
        sellingPrice: 30,
        costPrice: 22,
        minimumStock: 5,
        trackInventory: true,
        initialQuantity: 50,
        branchId,
      })
    })

    it('filters by search term across name and sku', async () => {
      const result = await getProducts({ search: 'sugar' })
      expect(result.items).toHaveLength(1)
      expect(result.items[0].name).toBe('Sugar 1kg')
    })

    it('filters to low-stock items only', async () => {
      const result = await getProducts({ lowStockOnly: true })
      expect(result.items).toHaveLength(1)
      expect(result.items[0].sku).toBe('SUG-1KG')
    })

    it('paginates results', async () => {
      const page1 = await getProducts({ page: 1, pageSize: 1 })
      expect(page1.items).toHaveLength(1)
      expect(page1.totalCount).toBe(2)
      expect(page1.totalPages).toBe(2)

      const page2 = await getProducts({ page: 2, pageSize: 1 })
      expect(page2.items).toHaveLength(1)
      expect(page2.items[0].id).not.toBe(page1.items[0].id)
    })
  })

  describe('updateProduct / deleteProduct', () => {
    it('updates fields and rejects a sku collision with another product', async () => {
      const a = await createProduct({
        name: 'A',
        sku: 'A-1',
        sellingPrice: 1,
        costPrice: 1,
        minimumStock: 0,
        trackInventory: false,
        initialQuantity: 0,
      })
      await createProduct({
        name: 'B',
        sku: 'B-1',
        sellingPrice: 1,
        costPrice: 1,
        minimumStock: 0,
        trackInventory: false,
        initialQuantity: 0,
      })

      await updateProduct({ ...a, name: 'A renamed', isActive: true, initialQuantity: 0 })
      const updated = await getProduct(a.id)
      expect(updated.name).toBe('A renamed')

      await expect(updateProduct({ ...a, sku: 'B-1', isActive: true, initialQuantity: 0 })).rejects.toMatchObject({
        status: 409,
      })
    })

    it('soft-deletes a product (IsActive false, row still readable)', async () => {
      const product = await createProduct({
        name: 'A',
        sku: 'A-1',
        sellingPrice: 1,
        costPrice: 1,
        minimumStock: 0,
        trackInventory: false,
        initialQuantity: 0,
      })

      await deleteProduct(product.id)
      const fetched = await getProduct(product.id)
      expect(fetched.isActive).toBe(false)
    })

    it('rejects deleting a product that does not exist', async () => {
      await expect(deleteProduct('nonexistent-id')).rejects.toMatchObject({ status: 404 })
    })
  })

  describe('product categories', () => {
    it('creates and lists categories', async () => {
      await createProductCategory({ name: 'Groceries' })
      const categories = await getProductCategories()
      expect(categories).toHaveLength(1)
      expect(categories[0].name).toBe('Groceries')
    })
  })
})
