import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { fromCents, toCents } from '../db/money'
import { all, get, run } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import type { CreateProductPayload, PagedResult, Product, ProductCategory, UpdateProductPayload } from '@/types/product'

/** Ports backend/src/ShopKeeper.Application/Products/{Commands,Queries}/*.cs - see those
 * files for the original validation/business rules this mirrors. */

export interface GetProductsParams {
  search?: string
  categoryId?: string
  branchId?: string
  activeOnly?: boolean
  lowStockOnly?: boolean
  page?: number
  pageSize?: number
}

function moneyToCents(value: number): number {
  return toCents(value.toFixed(2))
}

function centsToMoney(cents: number): number {
  return Number(fromCents(cents))
}

interface ProductRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Sku: string
  Barcode: string | null
  Description: string | null
  ImageUrl: string | null
  CategoryId: string | null
  CategoryName: string | null
  SupplierId: string | null
  SupplierName: string | null
  SellingPrice: string
  CostPrice: string
  MinimumStock: number
  TrackInventory: number
  IsActive: number
  QuantityOnHand: number | null
}

function mapProductRow(row: ProductRow): Product {
  const quantityOnHand = row.QuantityOnHand
  return {
    id: row.Id,
    name: row.Name,
    sku: row.Sku,
    barcode: row.Barcode,
    description: row.Description,
    imageUrl: row.ImageUrl,
    categoryId: row.CategoryId,
    categoryName: row.CategoryName,
    supplierId: row.SupplierId,
    supplierName: row.SupplierName,
    sellingPrice: centsToMoney(toCents(row.SellingPrice)),
    costPrice: centsToMoney(toCents(row.CostPrice)),
    minimumStock: row.MinimumStock,
    trackInventory: row.TrackInventory === 1,
    isActive: row.IsActive === 1,
    quantityOnHand,
    isLowStock: quantityOnHand !== null && quantityOnHand <= row.MinimumStock,
  }
}

const PRODUCT_SELECT = `
  SELECT
    p."Id", p."Name", p."Sku", p."Barcode", p."Description", p."ImageUrl",
    p."CategoryId", pc."Name" AS "CategoryName", p."SupplierId", s."Name" AS "SupplierName",
    p."SellingPrice", p."CostPrice", p."MinimumStock", p."TrackInventory", p."IsActive",
    ps."QuantityOnHand" AS "QuantityOnHand"
  FROM "Products" p
  LEFT JOIN "ProductCategories" pc ON pc."Id" = p."CategoryId"
  LEFT JOIN "Suppliers" s ON s."Id" = p."SupplierId"
  LEFT JOIN "ProductStocks" ps ON ps."ProductId" = p."Id" AND ps."BranchId" = ?
`

export async function getProducts(params: GetProductsParams): Promise<PagedResult<Product>> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const branchId = params.branchId ?? context.branchId

    const conditions: string[] = []
    const values: SqlValue[] = [branchId]

    if (params.activeOnly) {
      conditions.push('p."IsActive" = 1')
    }
    if (params.categoryId) {
      conditions.push('p."CategoryId" = ?')
      values.push(params.categoryId)
    }
    if (params.search?.trim()) {
      const term = `%${params.search.trim()}%`
      conditions.push('(p."Name" LIKE ? OR p."Sku" LIKE ? OR p."Barcode" LIKE ?)')
      values.push(term, term, term)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = await all<ProductRow>(`${PRODUCT_SELECT} ${where} ORDER BY p."Name"`, values)

    let products = rows.map(mapProductRow)
    if (params.lowStockOnly) {
      products = products.filter((p) => p.isLowStock)
    }

    const totalCount = products.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items = products.slice((page - 1) * pageSize, page * pageSize)

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}

export async function getProduct(id: string, branchId?: string): Promise<Product> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const effectiveBranchId = branchId ?? context.branchId

    const row = await get<ProductRow>(`${PRODUCT_SELECT} WHERE p."Id" = ?`, [effectiveBranchId, id])
    if (!row) {
      throw new LocalNotFoundException('Product', id)
    }
    return mapProductRow(row)
  })
}

export async function createProduct(payload: CreateProductPayload & { clientRequestId?: string }): Promise<Product> {
  return withLocalErrorMapping(async () => {
    const trimmedName = payload.name.trim()
    const trimmedSku = payload.sku.trim()
    if (!trimmedName) {
      throw new LocalConflictException('Name is required.')
    }
    if (!trimmedSku) {
      throw new LocalConflictException('SKU is required.')
    }
    if (payload.sellingPrice < 0 || payload.costPrice < 0) {
      throw new LocalConflictException('Prices cannot be negative.')
    }
    if (payload.minimumStock < 0 || payload.initialQuantity < 0) {
      throw new LocalConflictException('Stock quantities cannot be negative.')
    }
    if (payload.trackInventory && payload.initialQuantity > 0 && !payload.branchId) {
      throw new LocalConflictException('A branch is required to receive the initial stock quantity.')
    }

    const context = await requireLocalContext()

    const skuTaken = await get('SELECT 1 FROM "Products" WHERE "Sku" = ?', [trimmedSku])
    if (skuTaken) {
      throw new LocalConflictException(`A product with SKU '${trimmedSku}' already exists.`)
    }

    if (payload.supplierId) {
      const supplier = await get<{ IsActive: number }>('SELECT "IsActive" FROM "Suppliers" WHERE "Id" = ?', [
        payload.supplierId,
      ])
      if (!supplier) {
        throw new LocalNotFoundException('Supplier', payload.supplierId)
      }
      if (supplier.IsActive !== 1) {
        throw new LocalConflictException('This supplier is inactive.')
      }
    }

    const productId = newId()
    const now = nowIso()
    const barcode = payload.barcode?.trim() || null

    await run(
      `INSERT INTO "Products"
        ("Id", "BusinessId", "Name", "Sku", "Barcode", "Description", "ImageUrl", "CategoryId", "SupplierId",
         "SellingPrice", "CostPrice", "MinimumStock", "TrackInventory", "IsActive", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        productId,
        context.businessId,
        trimmedName,
        trimmedSku,
        barcode,
        payload.description ?? null,
        payload.imageUrl ?? null,
        payload.categoryId ?? null,
        payload.supplierId ?? null,
        fromCents(moneyToCents(payload.sellingPrice)),
        fromCents(moneyToCents(payload.costPrice)),
        payload.minimumStock,
        payload.trackInventory ? 1 : 0,
        now,
        now,
      ],
    )

    let quantityOnHand: number | null = null
    if (payload.trackInventory && payload.branchId) {
      quantityOnHand = payload.initialQuantity
      await run(
        `INSERT INTO "ProductStocks" ("Id", "BusinessId", "BranchId", "ProductId", "QuantityOnHand", "RowVersion", "CreatedAt", "UpdatedAt")
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        [newId(), context.businessId, payload.branchId, productId, payload.initialQuantity, now, now],
      )

      if (payload.initialQuantity > 0) {
        await run(
          `INSERT INTO "InventoryTransactions"
            ("Id", "BusinessId", "BranchId", "ProductId", "Type", "QuantityChange", "QuantityAfter", "Reason",
             "CreatedByUserId", "CreatedAt", "UpdatedAt")
           VALUES (?, ?, ?, ?, 'InitialStock', ?, ?, 'Initial stock on product creation', ?, ?, ?)`,
          [
            newId(),
            context.businessId,
            payload.branchId,
            productId,
            payload.initialQuantity,
            payload.initialQuantity,
            context.userId,
            now,
            now,
          ],
        )
      }
    }

    const categoryName = payload.categoryId
      ? ((await get<{ Name: string }>('SELECT "Name" FROM "ProductCategories" WHERE "Id" = ?', [payload.categoryId]))
          ?.Name ?? null)
      : null
    const supplierName = payload.supplierId
      ? ((await get<{ Name: string }>('SELECT "Name" FROM "Suppliers" WHERE "Id" = ?', [payload.supplierId]))?.Name ??
        null)
      : null

    return {
      id: productId,
      name: trimmedName,
      sku: trimmedSku,
      barcode,
      description: payload.description ?? null,
      imageUrl: payload.imageUrl ?? null,
      categoryId: payload.categoryId ?? null,
      categoryName,
      supplierId: payload.supplierId ?? null,
      supplierName,
      sellingPrice: payload.sellingPrice,
      costPrice: payload.costPrice,
      minimumStock: payload.minimumStock,
      trackInventory: payload.trackInventory,
      isActive: true,
      quantityOnHand,
      isLowStock: quantityOnHand !== null && quantityOnHand <= payload.minimumStock,
    }
  })
}

export async function updateProduct(payload: UpdateProductPayload & { clientRequestId?: string }): Promise<void> {
  return withLocalErrorMapping(async () => {
    const trimmedName = payload.name.trim()
    const trimmedSku = payload.sku.trim()
    if (!trimmedName) {
      throw new LocalConflictException('Name is required.')
    }
    if (!trimmedSku) {
      throw new LocalConflictException('SKU is required.')
    }
    if (payload.sellingPrice < 0 || payload.costPrice < 0) {
      throw new LocalConflictException('Prices cannot be negative.')
    }
    if (payload.minimumStock < 0) {
      throw new LocalConflictException('Minimum stock cannot be negative.')
    }

    const existing = await get<{ SupplierId: string | null }>('SELECT "SupplierId" FROM "Products" WHERE "Id" = ?', [
      payload.id,
    ])
    if (!existing) {
      throw new LocalNotFoundException('Product', payload.id)
    }

    const skuTaken = await get('SELECT 1 FROM "Products" WHERE "Id" != ? AND "Sku" = ?', [payload.id, trimmedSku])
    if (skuTaken) {
      throw new LocalConflictException(`A product with SKU '${trimmedSku}' already exists.`)
    }

    if (payload.supplierId && payload.supplierId !== existing.SupplierId) {
      const supplier = await get<{ IsActive: number }>('SELECT "IsActive" FROM "Suppliers" WHERE "Id" = ?', [
        payload.supplierId,
      ])
      if (!supplier) {
        throw new LocalNotFoundException('Supplier', payload.supplierId)
      }
      if (supplier.IsActive !== 1) {
        throw new LocalConflictException('This supplier is inactive.')
      }
    }

    await run(
      `UPDATE "Products" SET
        "Name" = ?, "Sku" = ?, "Barcode" = ?, "Description" = ?, "ImageUrl" = ?, "CategoryId" = ?, "SupplierId" = ?,
        "SellingPrice" = ?, "CostPrice" = ?, "MinimumStock" = ?, "TrackInventory" = ?, "IsActive" = ?, "UpdatedAt" = ?
       WHERE "Id" = ?`,
      [
        trimmedName,
        trimmedSku,
        payload.barcode?.trim() || null,
        payload.description ?? null,
        payload.imageUrl ?? null,
        payload.categoryId ?? null,
        payload.supplierId ?? null,
        fromCents(moneyToCents(payload.sellingPrice)),
        fromCents(moneyToCents(payload.costPrice)),
        payload.minimumStock,
        payload.trackInventory ? 1 : 0,
        payload.isActive ? 1 : 0,
        nowIso(),
        payload.id,
      ],
    )
  })
}

/** Soft delete only (IsActive = false) - matches DeleteProductCommand.cs's doc comment:
 * never hard-deletes, since existing SaleItems/InventoryTransactions/ProductStocks
 * reference this product and its historical data must remain intact. */
export async function deleteProduct(id: string, _clientRequestId?: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const existing = await get('SELECT 1 FROM "Products" WHERE "Id" = ?', [id])
    if (!existing) {
      throw new LocalNotFoundException('Product', id)
    }
    await run('UPDATE "Products" SET "IsActive" = 0, "UpdatedAt" = ? WHERE "Id" = ?', [nowIso(), id])
  })
}

interface ProductCategoryRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Description: string | null
  IsActive: number
}

function mapCategoryRow(row: ProductCategoryRow): ProductCategory {
  return { id: row.Id, name: row.Name, description: row.Description, isActive: row.IsActive === 1 }
}

export async function getProductCategories(): Promise<ProductCategory[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<ProductCategoryRow>(
      'SELECT "Id", "Name", "Description", "IsActive" FROM "ProductCategories" WHERE "IsActive" = 1 ORDER BY "Name"',
    )
    return rows.map(mapCategoryRow)
  })
}

export async function createProductCategory(payload: {
  name: string
  description?: string | null
  clientRequestId?: string
}): Promise<ProductCategory> {
  return withLocalErrorMapping(async () => {
    const trimmedName = payload.name.trim()
    if (!trimmedName) {
      throw new LocalConflictException('Name is required.')
    }

    const context = await requireLocalContext()
    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "ProductCategories" ("Id", "BusinessId", "Name", "Description", "IsActive", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id, context.businessId, trimmedName, payload.description ?? null, now, now],
    )

    return { id, name: trimmedName, description: payload.description ?? null, isActive: true }
  })
}

/** There's no backend/cloud storage to upload to on-device - the image is kept as a local
 * data URL instead, read directly by the <img> it's assigned to, same as any other
 * browser-native image source. */
export async function uploadProductImage(file: File | Blob, _clientRequestId?: string): Promise<{ url: string }> {
  return withLocalErrorMapping(async () => {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(new LocalConflictException('Could not read that image file.'))
      reader.readAsDataURL(file)
    })
    return { url }
  })
}
