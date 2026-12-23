import {
  title,
  text,
  line,
  feed,
  cut,
  table,
  globalStyles,
  type PrintJobRequest,
  type TableCell,
} from 'tauri-plugin-thermal-printer'
import { formatMoneyAscii } from '@/lib/format'
import type { QueuedSale, Sale } from '@/types/sale'

function row(label: string, amount: string): TableCell[] {
  return [{ text: label }, { text: amount, styles: { align: 'right' } }]
}

/** Maps the same Sale/QueuedSale data ReceiptModal.tsx already renders as HTML into this
 * printer plugin's structured PrintSections format - pure and testable, kept separate from the
 * print_thermal_printer() call itself (which needs a real Tauri IPC bridge, not available in
 * Vitest). Mm58 matches the cheap 58mm printers this edition targets. */
export function buildReceiptPrintJob(sale: Sale | QueuedSale, printerIdentifier: string): PrintJobRequest {
  const isQueued = 'queued' in sale
  const items = isQueued
    ? sale.items.map((i) => ({ quantity: i.quantity, productName: i.productName, lineRevenue: i.lineRevenue }))
    : sale.items.map((i) => ({ quantity: i.quantity, productName: i.productName, lineRevenue: i.lineRevenue }))
  const payments = isQueued
    ? sale.payments.map((p) => ({ method: p.method, amount: p.amount }))
    : sale.payments.map((p) => ({ method: p.method, amount: p.amount }))

  const totalsRows: TableCell[][] = [row('Subtotal', formatMoneyAscii(sale.subtotal))]
  if (sale.discountAmount > 0) totalsRows.push(row('Discount', `-${formatMoneyAscii(sale.discountAmount)}`))
  if (!isQueued && sale.taxAmount > 0) totalsRows.push(row('Tax', formatMoneyAscii(sale.taxAmount)))

  return {
    printer: printerIdentifier,
    paper_size: 'Mm58',
    options: { code_page: 0 },
    sections: [
      title(sale.branchName),
      text(isQueued ? 'Sale queued - will sync once online' : sale.saleNumber, { align: 'center' }),
      line(),
      table(
        2,
        items.map((item) => row(`${item.quantity} x ${item.productName}`, formatMoneyAscii(item.lineRevenue))),
      ),
      line(),
      table(2, totalsRows),
      globalStyles({ bold: true, size: 'double' }),
      table(2, [row('TOTAL', formatMoneyAscii(sale.total))]),
      globalStyles({ reset: true }),
      line(),
      table(
        2,
        payments.map((p) => row(p.method, formatMoneyAscii(p.amount))),
      ),
      feed(3),
      cut('partial'),
    ],
  }
}
