import { describe, expect, it } from 'vitest'
import { calculateSaleTotal, resolveScannedProduct, undoAdd, type CartLine } from './cart'
import type { SellableProduct } from '@/types/sale'

function product(overrides: Partial<SellableProduct> = {}): SellableProduct {
  return {
    productId: 'p1',
    name: 'RiceBag',
    sku: 'RICE-5KG',
    barcode: null,
    imageUrl: null,
    categoryId: null,
    sellingPrice: 30,
    trackInventory: true,
    quantityOnHand: 10,
    ...overrides,
  }
}

describe('calculateSaleTotal', () => {
  it('returns the taxable amount unchanged when tax is not enabled', () => {
    expect(calculateSaleTotal(150, { taxEnabled: false, taxRatePercent: 10, taxInclusivePricing: false })).toEqual({
      taxAmount: 0,
      total: 150,
    })
  })

  it('returns the taxable amount unchanged when settings have not loaded yet', () => {
    // The real-world fallback for a checkout opened before business settings have ever been
    // cached offline - must match the backend's own null-BusinessSetting behavior (no tax),
    // not silently block checkout.
    expect(calculateSaleTotal(150, undefined)).toEqual({ taxAmount: 0, total: 150 })
  })

  it('adds tax on top for tax-exclusive pricing', () => {
    // Regression test for the real bug: CheckoutModal used to compute total as just
    // subtotal - discounts, with zero tax awareness, while CreateSaleCommand strictly adds tax
    // on top for tax-exclusive businesses and rejects any payment total that doesn't match -
    // checkout was completely broken for this configuration.
    const result = calculateSaleTotal(140, { taxEnabled: true, taxRatePercent: 10, taxInclusivePricing: false })
    expect(result).toEqual({ taxAmount: 14, total: 154 })
  })

  it('backs tax out of an already-tax-inclusive taxable amount instead of adding it on top', () => {
    const result = calculateSaleTotal(110, { taxEnabled: true, taxRatePercent: 10, taxInclusivePricing: true })
    expect(result.total).toBe(110) // price already includes tax - total doesn't change
    expect(result.taxAmount).toBeCloseTo(10, 2) // but the tax portion is still broken out for display
  })

  it('rounds to the cent the same way the backend does', () => {
    const result = calculateSaleTotal(99.99, { taxEnabled: true, taxRatePercent: 7.5, taxInclusivePricing: false })
    expect(result.taxAmount).toBe(7.5)
    expect(result.total).toBe(107.49)
  })

  it('ignores a zero or negative tax rate', () => {
    expect(calculateSaleTotal(150, { taxEnabled: true, taxRatePercent: 0, taxInclusivePricing: false })).toEqual({
      taxAmount: 0,
      total: 150,
    })
  })
})

describe('undoAdd', () => {
  it('removes the line entirely when the tap being undone was a fresh add', () => {
    const lines: CartLine[] = [{ product: product(), quantity: 1, discountAmount: 0 }]
    expect(undoAdd(lines, 'p1', true)).toEqual([])
  })

  it('decrements by exactly 1 when the tap being undone was an increment of an existing line', () => {
    const lines: CartLine[] = [{ product: product(), quantity: 3, discountAmount: 0 }]
    expect(undoAdd(lines, 'p1', false)).toEqual([{ product: product(), quantity: 2, discountAmount: 0 }])
  })

  it('leaves other lines untouched', () => {
    const lines: CartLine[] = [
      { product: product({ productId: 'p1' }), quantity: 2, discountAmount: 0 },
      { product: product({ productId: 'p2', name: 'Sugar1kg' }), quantity: 1, discountAmount: 0 },
    ]
    const result = undoAdd(lines, 'p1', false)
    expect(result).toEqual([
      { product: product({ productId: 'p1' }), quantity: 1, discountAmount: 0 },
      { product: product({ productId: 'p2', name: 'Sugar1kg' }), quantity: 1, discountAmount: 0 },
    ])
  })
})

describe('resolveScannedProduct', () => {
  it('returns the product when exactly one has a matching barcode', () => {
    const products = [product({ productId: 'p1', barcode: '6001234567890' })]
    expect(resolveScannedProduct(products, '6001234567890')).toEqual(products[0])
  })

  it('returns null when nothing matches', () => {
    const products = [product({ productId: 'p1', barcode: '6001234567890' })]
    expect(resolveScannedProduct(products, '0000000000000')).toBeNull()
  })

  it('returns null when more than one product has the same barcode, rather than guessing', () => {
    const products = [
      product({ productId: 'p1', barcode: '6001234567890' }),
      product({ productId: 'p2', barcode: '6001234567890' }),
    ]
    expect(resolveScannedProduct(products, '6001234567890')).toBeNull()
  })

  it('ignores a substring text-search match that is not an exact barcode match', () => {
    // The products passed in already came from a fuzzy text search (name/SKU/barcode
    // .includes(term)) - this guards against that search returning something whose barcode
    // merely *contains* the scanned code rather than equaling it.
    const products = [product({ productId: 'p1', barcode: '96001234567890' })]
    expect(resolveScannedProduct(products, '6001234567890')).toBeNull()
  })
})
