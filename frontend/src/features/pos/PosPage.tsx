import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Search, ScanLine, ShoppingCart, X } from 'lucide-react'
import {
  scan,
  cancel as cancelScan,
  Format,
  checkPermissions as checkCameraPermissions,
  requestPermissions as requestCameraPermissions,
} from '@tauri-apps/plugin-barcode-scanner'
import { getSellableProducts } from '@/api/sales'
import { getProductCategories } from '@/api/products'
import { useActiveBranch } from '@/hooks/useActiveBranch'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { useAuth } from '@/contexts/AuthContext'
import { isAndroidEdition } from '@/offline-android/runtime/isAndroidEdition'
import {
  cacheCatalog,
  cacheCategories,
  filterCatalog,
  getCachedCatalog,
  getCachedCategories,
} from '@/offline/catalogCache'
import { Input } from '@/components/ui/Input'
import { Card } from '@/components/ui/Card'
import { Modal } from '@/components/ui/Modal'
import { formatMoney } from '@/lib/format'
import type { QueuedSale, Sale, SellableProduct } from '@/types/sale'
import { ProductGrid } from './ProductGrid'
import { CartPanel } from './CartPanel'
import { CheckoutModal } from './CheckoutModal'
import { ReceiptModal } from './ReceiptModal'
import { AddedToast } from './AddedToast'
import { cartLineDiscountTotal, cartSubtotal, resolveScannedProduct, undoAdd, type CartLine } from './cart'

const ADDED_TOAST_DURATION_MS = 3000
const BARCODE_FORMATS = [Format.EAN13, Format.EAN8, Format.UPC_A, Format.UPC_E, Format.Code128]

export function PosPage() {
  const { branch, isLoading: isBranchLoading } = useActiveBranch()
  const { activeBusiness } = useAuth()
  const businessId = activeBusiness?.businessId
  const isOnline = useOnlineStatus()
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined)
  const [cart, setCart] = useState<CartLine[]>([])
  const [discountAmount, setDiscountAmount] = useState(0)
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false)
  const [completedSale, setCompletedSale] = useState<Sale | QueuedSale | null>(null)
  // Below md:, the sidebar CartPanel is hidden entirely (see the `hidden ... md:block` Card
  // below) - this is the only way to reach the cart/checkout on a phone.
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false)
  // token lets a second tap replace the toast/timer for an earlier one cleanly, so Undo always
  // reverses only the most recent tap (see AddedToast.tsx's own doc comment for why this exists
  // instead of a blocking confirm-before-add dialog).
  const [lastAdd, setLastAdd] = useState<{
    productId: string
    productName: string
    wasNewLine: boolean
    token: number
  } | null>(null)
  const addTokenRef = useRef(0)
  // Set right after a successful scan, cleared once the resulting `products` query has been
  // checked for an auto-select match (or the user changes `search` themselves before that
  // happens) - distinguishes "this search came from a scan, act on it immediately" from an
  // ordinary typed search, which should only ever filter the grid, never auto-add anything.
  const [scannedCode, setScannedCode] = useState<string | null>(null)
  // Drives both the portal overlay below and the `body.barcode-scanning` CSS class (see
  // index.css) that hides the rest of the app so the windowed camera preview has nothing
  // opaque left to show through except the overlay's own deliberately-empty top strip.
  const [isScanning, setIsScanning] = useState(false)

  useEffect(() => {
    document.body.classList.toggle('barcode-scanning', isScanning)
    return () => document.body.classList.remove('barcode-scanning')
  }, [isScanning])

  const { data: categories } = useQuery({
    queryKey: ['product-categories'],
    queryFn: async () => {
      if (isOnline) {
        try {
          const fresh = await getProductCategories()
          if (businessId) void cacheCategories(businessId, fresh)
          return fresh
        } catch (err) {
          if (!businessId) throw err
          const cached = await getCachedCategories(businessId)
          if (cached.length > 0) return cached
          throw err
        }
      }
      return businessId ? getCachedCategories(businessId) : []
    },
    // The queryFn above already decides what to do offline (read from IndexedDB) -
    // React Query's own default network-aware pausing would otherwise refuse to even
    // call it while navigator.onLine is false, which defeats that entirely.
    networkMode: 'always',
  })

  // The unfiltered (no search/category) fetch is the one cached as the offline catalog
  // snapshot - a filtered server response would only cover a slice of the catalog, which
  // isn't enough to answer a *different* search once the connection drops.
  const { data: products, isLoading } = useQuery({
    queryKey: ['sellable-products', branch?.id, search, categoryId],
    queryFn: async () => {
      const isUnfiltered = !search && !categoryId
      if (isOnline) {
        try {
          const fresh = await getSellableProducts(branch!.id, search || undefined, categoryId)
          if (isUnfiltered && businessId) void cacheCatalog(businessId, branch!.id, fresh)
          return fresh
        } catch (err) {
          if (!businessId) throw err
          const cached = await getCachedCatalog(businessId, branch!.id)
          if (cached.length > 0) return filterCatalog(cached, search, categoryId)
          throw err
        }
      }
      if (!businessId) return []
      const cached = await getCachedCatalog(businessId, branch!.id)
      return filterCatalog(cached, search, categoryId)
    },
    enabled: Boolean(branch),
    networkMode: 'always',
  })

  // Reacts to the query this same scan triggered (by setting `search`) resolving - a typed
  // search never sets scannedCode, so this never fires for ordinary typing, only for a scan.
  useEffect(() => {
    if (!scannedCode || isLoading) return
    if (search !== scannedCode) {
      setScannedCode(null) // the user changed the search box before the scan's query resolved
      return
    }
    const match = resolveScannedProduct(products ?? [], scannedCode)
    if (match) {
      handleSelectProduct(match)
      setSearch('')
    }
    setScannedCode(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, isLoading, scannedCode, search])

  async function handleScanBarcode() {
    const granted = (await checkCameraPermissions()) === 'granted' || (await requestCameraPermissions()) === 'granted'
    if (!granted) return

    setIsScanning(true)
    try {
      // windowed: true keeps this in the same webview (transparent, camera behind it) instead
      // of a separate full-screen native view - see index.css for why that's the only way to
      // make the product list stay visible below it, and the only way a Cancel button can work
      // at all (the full-screen native view had no reachable UI to dismiss it from).
      const result = await scan({ windowed: true, formats: BARCODE_FORMATS })
      setSearch(result.content)
      setScannedCode(result.content)
    } catch {
      // Cancelled by the user, or the camera failed to open - nothing to recover, the search
      // box just stays whatever it was before the scan button was tapped.
    } finally {
      setIsScanning(false)
    }
  }

  function handleCancelScan() {
    // Confirmed on-device: cancel() does stop the native camera session, but the scan() call
    // handleScanBarcode is still awaiting never actually settles in response (neither resolves
    // nor rejects) - relying on its `finally` to clear isScanning left the overlay stuck forever
    // showing a dead, cameraless transparent region. Clearing it directly here is what actually
    // makes Cancel work; the `finally` block still runs too whenever/if that promise does
    // eventually settle, which is harmless since setting the same false value twice is a no-op.
    setIsScanning(false)
    void cancelScan()
  }

  function handleSelectProduct(product: SellableProduct) {
    // wasNewLine is derived inside the updater (not from the `cart` closure) so it's correct
    // against the true previous state even if two taps land in the same React batch before a
    // re-render - a rapid double-tap on the same product must not have both calls think they're
    // each a fresh add.
    let wasNewLine = false
    setCart((prev) => {
      const existing = prev.find((l) => l.product.productId === product.productId)
      wasNewLine = !existing
      if (existing) {
        return prev.map((l) => (l.product.productId === product.productId ? { ...l, quantity: l.quantity + 1 } : l))
      }
      return [...prev, { product, quantity: 1, discountAmount: 0 }]
    })
    addTokenRef.current += 1
    setLastAdd({ productId: product.productId, productName: product.name, wasNewLine, token: addTokenRef.current })
  }

  function handleUndoLastAdd() {
    if (!lastAdd) return
    setCart((prev) => undoAdd(prev, lastAdd.productId, lastAdd.wasNewLine))
    setLastAdd(null)
  }

  // Auto-dismiss, cancelled/replaced whenever a new tap bumps the token - see lastAdd's own
  // comment for why a token (not just the productId) is what a second tap needs to replace.
  useEffect(() => {
    if (!lastAdd) return
    const token = lastAdd.token
    const timer = setTimeout(() => {
      setLastAdd((current) => (current?.token === token ? null : current))
    }, ADDED_TOAST_DURATION_MS)
    return () => clearTimeout(timer)
  }, [lastAdd])

  function handleUpdateQuantity(productId: string, quantity: number) {
    if (quantity <= 0) {
      setCart((prev) => prev.filter((l) => l.product.productId !== productId))
      return
    }
    setCart((prev) => prev.map((l) => (l.product.productId === productId ? { ...l, quantity } : l)))
  }

  function handleRemove(productId: string) {
    setCart((prev) => prev.filter((l) => l.product.productId !== productId))
  }

  function handleSaleComplete(sale: Sale | QueuedSale) {
    setIsCheckoutOpen(false)
    setCompletedSale(sale)
    setCart([])
    setDiscountAmount(0)
  }

  if (isBranchLoading) {
    return <p className="p-6 text-sm text-slate-400">Loading…</p>
  }

  if (!branch) {
    return <p className="p-6 text-sm text-slate-400">No branch found for this business yet.</p>
  }

  const cartItemCount = cart.reduce((sum, l) => sum + l.quantity, 0)
  const cartTotal = Math.max(cartSubtotal(cart) - cartLineDiscountTotal(cart) - discountAmount, 0)

  return (
    <div className="flex h-[calc(100vh-8rem)] gap-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              placeholder="Search products or scan a barcode…"
              aria-label="Search products or scan a barcode"
              className={isAndroidEdition ? 'pl-9 pr-10' : 'pl-9'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
            {isAndroidEdition && (
              <button
                type="button"
                onClick={() => void handleScanBarcode()}
                aria-label="Scan a barcode"
                className="absolute right-0 top-0 flex h-full w-10 items-center justify-center text-slate-400 hover:text-primary-600 dark:hover:text-primary-400"
              >
                <ScanLine className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryId(undefined)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                !categoryId
                  ? 'bg-primary-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              All
            </button>
            {categories?.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryId(c.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  categoryId === c.id
                    ? 'bg-primary-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 pb-32 md:pb-0">
          {isLoading ? (
            <p className="p-6 text-sm text-slate-400">Loading products…</p>
          ) : (
            <ProductGrid
              products={products ?? []}
              onSelect={handleSelectProduct}
              hasActiveFilter={Boolean(search || categoryId)}
            />
          )}
        </div>
      </div>

      <Card className="hidden w-80 shrink-0 p-4 md:block">
        <CartPanel
          lines={cart}
          onUpdateQuantity={handleUpdateQuantity}
          onRemove={handleRemove}
          discountAmount={discountAmount}
          onDiscountChange={setDiscountAmount}
          onCharge={() => setIsCheckoutOpen(true)}
        />
      </Card>

      {/* md: and up already has the cart sidebar above - this is the phone-width entry point
          to the same cart, since the sidebar is hidden entirely below that breakpoint. */}
      <button
        type="button"
        onClick={() => setIsMobileCartOpen(true)}
        className="fixed inset-x-0 bottom-16 z-30 flex items-center justify-between bg-primary-600 px-5 py-3.5 text-white shadow-lg md:hidden"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <ShoppingCart className="h-4 w-4" />
          {cartItemCount > 0 ? `${cartItemCount} item${cartItemCount === 1 ? '' : 's'}` : 'Cart'}
        </span>
        <span className="text-sm font-semibold">
          {cartItemCount > 0 ? `View cart · ${formatMoney(cartTotal)}` : 'View cart'}
        </span>
      </button>

      <Modal isOpen={isMobileCartOpen} onClose={() => setIsMobileCartOpen(false)} title="Cart" size="sm">
        <CartPanel
          lines={cart}
          onUpdateQuantity={handleUpdateQuantity}
          onRemove={handleRemove}
          discountAmount={discountAmount}
          onDiscountChange={setDiscountAmount}
          onCharge={() => {
            setIsMobileCartOpen(false)
            setIsCheckoutOpen(true)
          }}
        />
      </Modal>

      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        lines={cart}
        discountAmount={discountAmount}
        branchId={branch.id}
        branchName={branch.name}
        onSuccess={handleSaleComplete}
      />
      <ReceiptModal sale={completedSale} onClose={() => setCompletedSale(null)} />
      <AddedToast visible={lastAdd !== null} productName={lastAdd?.productName ?? ''} onUndo={handleUndoLastAdd} />

      {isScanning &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex flex-col">
            {/* Deliberately no background here at all - with #root hidden and body
                transparent (see index.css), this is the one region with nothing opaque
                left to paint, so the native camera preview behind the webview shows
                through exactly here and nowhere else. */}
            <div className="relative shrink-0 basis-2/5">
              <div className="pointer-events-none absolute inset-6 rounded-2xl border-4 border-white/80" />
              <p className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm font-medium text-white [text-shadow:0_1px_3px_rgb(0_0_0_/_0.8)]">
                Point the camera at a barcode
              </p>
              <button
                type="button"
                onClick={handleCancelScan}
                aria-label="Cancel scanning"
                className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white"
              >
                <X className="h-4 w-4" />
                Cancel
              </button>
            </div>
            <div className="flex-1 overflow-y-auto bg-white p-4 dark:bg-slate-900">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {cartItemCount > 0 ? `${cartItemCount} item${cartItemCount === 1 ? '' : 's'} in cart` : 'In stock'}
              </p>
              <ProductGrid
                products={products ?? []}
                onSelect={handleSelectProduct}
                hasActiveFilter={Boolean(search || categoryId)}
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
