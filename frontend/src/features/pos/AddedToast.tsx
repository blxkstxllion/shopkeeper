import { Check } from 'lucide-react'

/** A mis-tap on the product grid used to silently add the wrong item with no feedback at all -
 * this surfaces every add for a few seconds with a one-tap way to reverse it (see cart.ts's
 * undoAdd), instead of a blocking "add to cart?" confirm on every tap, which would slow down a
 * cashier ringing up many sales a day for no real safety benefit (the trash icon/qty stepper
 * already in CartPanel make a wrong add cheap to fix either way). Positioned to clear both of
 * PosPage's existing fixed-bottom elements on mobile (the tab bar at bottom-0, the cart button at
 * bottom-16) and sits near the md: sidebar on wider screens instead of floating in open space. */
export function AddedToast({
  visible,
  productName,
  onUndo,
}: {
  visible: boolean
  productName: string
  onUndo: () => void
}) {
  if (!visible) return null

  return (
    <div className="fixed inset-x-4 bottom-32 z-40 md:inset-x-auto md:bottom-4 md:right-4 md:w-80">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900">
        <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
          <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">Added {productName}</span>
        </span>
        <button
          type="button"
          onClick={onUndo}
          className="shrink-0 font-medium text-primary-600 hover:text-primary-700 dark:text-primary-400"
        >
          Undo
        </button>
      </div>
    </div>
  )
}
