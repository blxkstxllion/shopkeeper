import type { SellableProduct } from '@/types/sale'

/** A scanned barcode's own text search can return more than one row (the same fuzzy
 * name/SKU/barcode substring match used for typed search - see GetSellableProductsQuery.cs and
 * catalogCache.ts's filterCatalog), so this re-checks for an *exact* barcode match among
 * whatever that search returned before treating a scan as "sell this one now". Zero or
 * multiple exact matches means the scan can't be auto-acted on - the caller falls back to
 * showing the search results normally, same as a typed search would. */
export function resolveScannedProduct(products: SellableProduct[], barcode: string): SellableProduct | null {
  const matches = products.filter((p) => p.barcode === barcode)
  return matches.length === 1 ? matches[0] : null
}
import type { BusinessSettings } from '@/types/businessSettings'

export interface CartLine {
  product: SellableProduct
  quantity: number
  discountAmount: number
}

export function cartSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.product.sellingPrice * l.quantity, 0)
}

export function cartLineDiscountTotal(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.discountAmount, 0)
}

/** Reverses exactly one tap of handleSelectProduct - `wasNewLine` must be the snapshot taken at
 * the moment of that specific tap (was this product already in the cart or not), not a later
 * look at cart state, so Undo stays correct even if the same product was tapped again (and its
 * own toast took over) before this one's Undo was pressed. A fresh add removes the whole line;
 * an increment just steps the quantity back down by the 1 that tap added. */
export function undoAdd(lines: CartLine[], productId: string, wasNewLine: boolean): CartLine[] {
  if (wasNewLine) {
    return lines.filter((l) => l.product.productId !== productId)
  }
  return lines.map((l) => (l.product.productId === productId ? { ...l, quantity: l.quantity - 1 } : l))
}

/** Mirrors CreateSaleCommand's tax math exactly (backend/.../CreateSaleCommand.cs) - the backend
 * is the source of truth and rejects any payment total that doesn't match its own calculation,
 * so a divergent frontend formula here isn't a rounding quirk, it's checkout being unusable for
 * any tax-exclusive-pricing business (every sale would hit that rejection). No business settings
 * loaded yet (not cached offline, first-ever open) falls back to no tax, same as the backend's
 * own null-BusinessSetting fallback. */
export function calculateSaleTotal(
  taxableAmount: number,
  settings: Pick<BusinessSettings, 'taxEnabled' | 'taxRatePercent' | 'taxInclusivePricing'> | undefined,
): { taxAmount: number; total: number } {
  if (!settings?.taxEnabled || settings.taxRatePercent <= 0) {
    return { taxAmount: 0, total: taxableAmount }
  }
  const rate = settings.taxRatePercent / 100
  if (settings.taxInclusivePricing) {
    return { taxAmount: Math.round(((taxableAmount * rate) / (1 + rate)) * 100) / 100, total: taxableAmount }
  }
  const taxAmount = Math.round(taxableAmount * rate * 100) / 100
  return { taxAmount, total: taxableAmount + taxAmount }
}
