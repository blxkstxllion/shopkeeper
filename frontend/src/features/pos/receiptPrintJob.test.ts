import { describe, it, expect } from 'vitest'
import { buildReceiptPrintJob } from './receiptPrintJob'
import type { Sale, QueuedSale } from '@/types/sale'

function completedSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 's1',
    saleNumber: 'S-000001',
    branchId: 'b1',
    branchName: 'Main',
    customerId: null,
    customerName: null,
    cashierUserId: 'u1',
    cashierName: 'Store Owner',
    subtotal: 42.5,
    discountAmount: 5,
    taxAmount: 0,
    total: 37.5,
    totalCost: 30,
    grossProfit: 7.5,
    status: 'Completed',
    voidedAt: null,
    voidReason: null,
    createdAt: '2026-12-15T11:09:00Z',
    items: [
      {
        id: 'i1',
        productId: 'p1',
        productName: 'RiceBag',
        sku: 'RICE-5KG',
        quantity: 1,
        unitPrice: 30,
        unitCost: 22,
        discountAmount: 0,
        lineRevenue: 30,
        lineCost: 22,
        lineProfit: 8,
        refundedQuantity: 0,
        netLineValue: 26.47,
      },
      {
        id: 'i2',
        productId: 'p2',
        productName: 'Sugar1kg',
        sku: 'SUG-1KG',
        quantity: 1,
        unitPrice: 12.5,
        unitCost: 8,
        discountAmount: 0,
        lineRevenue: 12.5,
        lineCost: 8,
        lineProfit: 4.5,
        refundedQuantity: 0,
        netLineValue: 11.03,
      },
    ],
    payments: [{ id: 'pay1', method: 'Cash', amount: 37.5, referenceNumber: null }],
    ...overrides,
  }
}

function queuedSale(overrides: Partial<QueuedSale> = {}): QueuedSale {
  return {
    queued: true,
    clientRequestId: 'req1',
    branchName: 'Main',
    queuedAt: '2026-12-15T11:09:00Z',
    items: [{ productId: 'p1', productName: 'RiceBag', quantity: 1, unitPrice: 30, lineRevenue: 30 }],
    subtotal: 30,
    discountAmount: 0,
    total: 30,
    payments: [{ method: 'Cash', amount: 30 }],
    ...overrides,
  }
}

function tableRows(job: ReturnType<typeof buildReceiptPrintJob>, index: number) {
  const section = job.sections[index] as { Table: { body: { text: string }[][] } }
  return section.Table.body.map((row) => row.map((cell) => cell.text))
}

describe('buildReceiptPrintJob', () => {
  it('targets the given printer and 58mm paper', () => {
    const job = buildReceiptPrintJob(completedSale(), 'AA:BB:CC:DD:EE:FF')
    expect(job.printer).toBe('AA:BB:CC:DD:EE:FF')
    expect(job.paper_size).toBe('Mm58')
  })

  it('includes a line per item with quantity, name, and formatted amount', () => {
    const job = buildReceiptPrintJob(completedSale(), 'printer-1')
    expect(tableRows(job, 3)).toEqual([
      ['1 x RiceBag', 'GHS 30.00'],
      ['1 x Sugar1kg', 'GHS 12.50'],
    ])
  })

  it('includes a discount row only when the sale had one', () => {
    const withDiscount = buildReceiptPrintJob(completedSale({ discountAmount: 5 }), 'printer-1')
    expect(tableRows(withDiscount, 5)).toContainEqual(['Discount', '-GHS 5.00'])

    const withoutDiscount = buildReceiptPrintJob(completedSale({ discountAmount: 0 }), 'printer-1')
    expect(tableRows(withoutDiscount, 5).some((row) => row[0] === 'Discount')).toBe(false)
  })

  it('includes a tax row only for a completed sale with tax, never for a queued sale', () => {
    const withTax = buildReceiptPrintJob(completedSale({ taxAmount: 3, discountAmount: 0 }), 'printer-1')
    expect(tableRows(withTax, 5)).toContainEqual(['Tax', 'GHS 3.00'])

    const queued = buildReceiptPrintJob(queuedSale(), 'printer-1')
    const queuedTotalsIndex = queued.sections.findIndex(
      (s) => 'Table' in s && (s as { Table: { body: { text: string }[][] } }).Table.body[0]?.[0]?.text === 'Subtotal',
    )
    expect(tableRows(queued, queuedTotalsIndex).some((row) => row[0] === 'Tax')).toBe(false)
  })

  it('ends with a feed and a cut so the receipt tears off cleanly', () => {
    const job = buildReceiptPrintJob(completedSale(), 'printer-1')
    const last = job.sections.at(-1)
    const secondToLast = job.sections.at(-2)
    expect(secondToLast).toMatchObject({ Feed: { value: 3 } })
    expect(last).toMatchObject({ Cut: { mode: 'partial' } })
  })

  it('shows "sale queued" instead of a sale number for a queued sale', () => {
    const job = buildReceiptPrintJob(queuedSale(), 'printer-1')
    expect(job.sections[1]).toMatchObject({ Text: { text: 'Sale queued - will sync once online' } })
  })
})
