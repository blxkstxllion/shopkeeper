import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { list_thermal_printers, test_thermal_printer, type PrinterInfo } from 'tauri-plugin-thermal-printer'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Skeleton } from '@/components/ui/Skeleton'
import { getSelectedPrinter, saveSelectedPrinter, type SavedPrinter } from '@/features/pos/printerSettings'

/** Android-only (see SettingsPage.tsx's filter) - lets the shop owner pick which already-paired
 * Bluetooth thermal printer receipts print to. Pairing itself still happens in Android's own
 * Bluetooth settings first (this plugin can only select among already-bonded devices, not pair a
 * new one - see tauri-plugin-thermal-printer's own docs on this), so this list can come back
 * empty with a printer that's physically on but never paired. */
export function ReceiptPrinterSection() {
  const [selected, setSelected] = useState<SavedPrinter | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const {
    data: printers,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['thermal-printers'],
    queryFn: list_thermal_printers,
  })

  useEffect(() => {
    void getSelectedPrinter().then(setSelected)
  }, [])

  async function handleSelect(printer: PrinterInfo) {
    const saved: SavedPrinter = { identifier: printer.identifier, name: printer.name }
    await saveSelectedPrinter(saved)
    setSelected(saved)
    setSuccessMessage(`Receipts will print to ${printer.name}.`)
    setTimeout(() => setSuccessMessage(null), 3000)
  }

  const testPrintMutation = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error('Select a printer first.')
      await test_thermal_printer({
        printer_info: { printer: selected.identifier, paper_size: 'Mm58', options: { code_page: 0 }, sections: [] },
        include_text: true,
        include_custom_text: true,
        custom_text: 'The Shop Keeper test print',
        cut_paper: true,
      })
    },
    onSuccess: () => {
      setErrorMessage(null)
      setSuccessMessage('Test print sent.')
      setTimeout(() => setSuccessMessage(null), 3000)
    },
    onError: (err) => setErrorMessage(err instanceof Error ? err.message : 'Test print failed.'),
  })

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Receipt printer</h2>
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Pair your Bluetooth receipt printer in Android's own Bluetooth settings first, then pick it here. Receipts will
        print there instead of showing the share sheet.
      </p>

      {successMessage && <Alert tone="success">{successMessage}</Alert>}
      {errorMessage && <Alert tone="error">{errorMessage}</Alert>}

      {isLoading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : isError ? (
        <Alert tone="error">Couldn't list printers. Make sure Bluetooth is on, then try again.</Alert>
      ) : !printers || printers.length === 0 ? (
        <p className="text-sm text-slate-400">
          No paired printers found. Pair one in Android's Bluetooth settings, then refresh below.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {printers.map((printer) => (
            <li key={printer.identifier}>
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                <input
                  type="radio"
                  name="printer"
                  checked={selected?.identifier === printer.identifier}
                  onChange={() => void handleSelect(printer)}
                  className="h-4 w-4 text-primary-600 focus:ring-primary-500"
                />
                <span className="flex-1">
                  <span className="block font-medium text-slate-900 dark:text-slate-100">{printer.name}</span>
                  <span className="block text-xs text-slate-400">
                    {printer.interface_type} · {printer.status}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => void refetch()}>
          Refresh
        </Button>
        <Button
          type="button"
          disabled={!selected}
          isLoading={testPrintMutation.isPending}
          onClick={() => testPrintMutation.mutate()}
        >
          Test print
        </Button>
      </div>
    </Card>
  )
}
