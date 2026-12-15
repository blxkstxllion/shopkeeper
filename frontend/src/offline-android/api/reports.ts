import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { toCents } from '../db/money'
import { all } from '../db/query'
import { LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import type {
  BranchProfit,
  CashierProfit,
  CategoryProfit,
  DailyExpensePoint,
  DailyProfitPoint,
  ExpenseCategoryTotal,
  ExpenseReport,
  InventoryReport,
  ProductProfit,
  ProductTurnover,
  ProfitabilityReport,
  ScheduledReport,
  ScheduledReportFrequency,
  StockAlertProduct,
} from '@/types/reports'

/** Ports backend/src/ShopKeeper.Application/Reports/Queries/{GetProfitabilityReportQuery,
 * GetInventoryReportQuery,GetExpenseReportQuery}.cs. branchId is never defaulted to the
 * local context's single branch (same reasoning as dashboard.ts - these are owner-level
 * aggregate views, matching the real handlers' `branchId = request.BranchId ??
 * currentUser.BranchId`, null for an unrestricted owner).
 *
 * Export-to-PDF/Word (GenerateBusinessReportCommand) and scheduled report email delivery
 * are explicitly NOT ported - both need infrastructure this offline edition doesn't
 * have (an AI summarizer API call and a PDF/docx renderer for the former, a server+email
 * sender for the latter), the same category of "needs a server" feature the
 * implementation plan already excludes scheduled reports for. */

export interface ReportParams {
  from: string
  to: string
  branchId?: string
}

function centsToMoney(cents: number): number {
  return Math.round(cents) / 100
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

interface ProfitSaleRow {
  [key: string]: SqlValue
  Id: string
  BranchId: string
  BranchName: string
  CashierUserId: string
  CashierName: string
  Subtotal: string
  DiscountAmount: string
  TotalCost: string
  GrossProfit: string
  CreatedAt: string
}

interface ProfitSaleItemRow {
  [key: string]: SqlValue
  SaleId: string
  ProductNameSnapshot: string
  Quantity: number
  LineRevenue: string
  LineProfit: string
  CategoryName: string | null
}

export async function getProfitabilityReport(params: ReportParams): Promise<ProfitabilityReport> {
  return withLocalErrorMapping(async () => {
    if (params.to < params.from) {
      throw new LocalConflictException("'To' must not be before 'From'.")
    }

    const isUnscoped = !params.branchId
    const rangeEndExclusive = `${params.to}T23:59:59.999Z`

    const conditions = [`s."Status" != 'Voided'`, `s."CreatedAt" >= ?`, `s."CreatedAt" <= ?`]
    const values: SqlValue[] = [`${params.from}T00:00:00.000Z`, rangeEndExclusive]
    if (params.branchId) {
      conditions.push('s."BranchId" = ?')
      values.push(params.branchId)
    }

    const sales = await all<ProfitSaleRow>(
      `SELECT s."Id", s."BranchId", b."Name" AS "BranchName", s."CashierUserId",
              (u."FirstName" || ' ' || u."LastName") AS "CashierName",
              s."Subtotal", s."DiscountAmount", s."TotalCost", s."GrossProfit", s."CreatedAt"
       FROM "Sales" s
       JOIN "Branches" b ON b."Id" = s."BranchId"
       JOIN "Users" u ON u."Id" = s."CashierUserId"
       WHERE ${conditions.join(' AND ')}`,
      values,
    )

    const expenseConditions = ['e."IsActive" = 1', 'e."ExpenseDate" >= ?', 'e."ExpenseDate" <= ?']
    const expenseValues: SqlValue[] = [params.from, params.to]
    if (params.branchId) {
      expenseConditions.push('e."BranchId" = ?')
      expenseValues.push(params.branchId)
    }
    const expenses = await all<{ [key: string]: SqlValue; Amount: string; ExpenseDate: string }>(
      `SELECT "Amount", "ExpenseDate" FROM "Expenses" e WHERE ${expenseConditions.join(' AND ')}`,
      expenseValues,
    )

    const revenueCents = sales.reduce((sum, s) => sum + (toCents(s.Subtotal) - toCents(s.DiscountAmount)), 0)
    const cogsCents = sales.reduce((sum, s) => sum + toCents(s.TotalCost), 0)
    const grossProfitCents = sales.reduce((sum, s) => sum + toCents(s.GrossProfit), 0)
    const totalExpensesCents = expenses.reduce((sum, e) => sum + toCents(e.Amount), 0)
    const netProfitCents = grossProfitCents - totalExpensesCents

    const totals = {
      revenue: centsToMoney(revenueCents),
      cogs: centsToMoney(cogsCents),
      grossProfit: centsToMoney(grossProfitCents),
      grossMarginPercent: revenueCents > 0 ? round1((grossProfitCents / revenueCents) * 100) : 0,
      totalExpenses: centsToMoney(totalExpensesCents),
      netProfit: centsToMoney(netProfitCents),
      netMarginPercent: revenueCents > 0 ? round1((netProfitCents / revenueCents) * 100) : 0,
    }

    const dailyTrend: DailyProfitPoint[] = []
    for (let day = params.from; day <= params.to; day = addDays(day, 1)) {
      const daySales = sales.filter((s) => s.CreatedAt.slice(0, 10) === day)
      const dayExpenses = expenses.filter((e) => e.ExpenseDate === day)
      const dayRevenueCents = daySales.reduce((sum, s) => sum + (toCents(s.Subtotal) - toCents(s.DiscountAmount)), 0)
      const dayExpenseCents = dayExpenses.reduce((sum, e) => sum + toCents(e.Amount), 0)
      const dayGrossProfitCents = daySales.reduce((sum, s) => sum + toCents(s.GrossProfit), 0)
      dailyTrend.push({
        date: day,
        revenue: centsToMoney(dayRevenueCents),
        netProfit: centsToMoney(dayGrossProfitCents - dayExpenseCents),
      })
    }

    const items =
      sales.length > 0
        ? await all<ProfitSaleItemRow>(
            `SELECT si."SaleId", si."ProductNameSnapshot", si."Quantity", si."LineRevenue", si."LineProfit", pc."Name" AS "CategoryName"
             FROM "SaleItems" si
             JOIN "Products" p ON p."Id" = si."ProductId"
             LEFT JOIN "ProductCategories" pc ON pc."Id" = p."CategoryId"
             WHERE si."SaleId" IN (${sales.map(() => '?').join(', ')})`,
            sales.map((s) => s.Id),
          )
        : []

    const categoryAgg = new Map<string, { revenueCents: number; profitCents: number }>()
    for (const item of items) {
      const key = item.CategoryName ?? 'Uncategorized'
      const entry = categoryAgg.get(key) ?? { revenueCents: 0, profitCents: 0 }
      entry.revenueCents += toCents(item.LineRevenue)
      entry.profitCents += toCents(item.LineProfit)
      categoryAgg.set(key, entry)
    }
    const byCategory: CategoryProfit[] = [...categoryAgg.entries()]
      .sort((a, b) => b[1].profitCents - a[1].profitCents)
      .map(([categoryName, agg]) => ({
        categoryName,
        revenue: centsToMoney(agg.revenueCents),
        profit: centsToMoney(agg.profitCents),
      }))

    let byBranch: BranchProfit[] = []
    if (isUnscoped) {
      const branchAgg = new Map<string, { branchName: string; revenueCents: number; profitCents: number }>()
      for (const sale of sales) {
        const entry = branchAgg.get(sale.BranchId) ?? { branchName: sale.BranchName, revenueCents: 0, profitCents: 0 }
        entry.revenueCents += toCents(sale.Subtotal) - toCents(sale.DiscountAmount)
        entry.profitCents += toCents(sale.GrossProfit)
        branchAgg.set(sale.BranchId, entry)
      }
      byBranch = [...branchAgg.entries()]
        .sort((a, b) => b[1].profitCents - a[1].profitCents)
        .map(([branchId, agg]) => ({
          branchId,
          branchName: agg.branchName,
          revenue: centsToMoney(agg.revenueCents),
          profit: centsToMoney(agg.profitCents),
          marginPercent: agg.revenueCents > 0 ? round1((agg.profitCents / agg.revenueCents) * 100) : 0,
        }))
    }

    const cashierAgg = new Map<
      string,
      { cashierName: string; revenueCents: number; profitCents: number; salesCount: number }
    >()
    for (const sale of sales) {
      const entry = cashierAgg.get(sale.CashierUserId) ?? {
        cashierName: sale.CashierName,
        revenueCents: 0,
        profitCents: 0,
        salesCount: 0,
      }
      entry.revenueCents += toCents(sale.Subtotal) - toCents(sale.DiscountAmount)
      entry.profitCents += toCents(sale.GrossProfit)
      entry.salesCount += 1
      cashierAgg.set(sale.CashierUserId, entry)
    }
    const byCashier: CashierProfit[] = [...cashierAgg.entries()]
      .sort((a, b) => b[1].profitCents - a[1].profitCents)
      .map(([cashierUserId, agg]) => ({
        cashierUserId,
        cashierName: agg.cashierName,
        revenue: centsToMoney(agg.revenueCents),
        profit: centsToMoney(agg.profitCents),
        salesCount: agg.salesCount,
      }))

    const productAgg = new Map<string, { revenueCents: number; profitCents: number; unitsSold: number }>()
    for (const item of items) {
      const entry = productAgg.get(item.ProductNameSnapshot) ?? { revenueCents: 0, profitCents: 0, unitsSold: 0 }
      entry.revenueCents += toCents(item.LineRevenue)
      entry.profitCents += toCents(item.LineProfit)
      entry.unitsSold += item.Quantity
      productAgg.set(item.ProductNameSnapshot, entry)
    }
    const productProfits: ProductProfit[] = [...productAgg.entries()].map(([productName, agg]) => ({
      productName,
      revenue: centsToMoney(agg.revenueCents),
      profit: centsToMoney(agg.profitCents),
      unitsSold: agg.unitsSold,
    }))
    const topProducts = [...productProfits].sort((a, b) => b.profit - a.profit).slice(0, 5)
    const worstProducts = [...productProfits].sort((a, b) => a.profit - b.profit).slice(0, 5)

    return { totals, dailyTrend, byCategory, byBranch, byCashier, topProducts, worstProducts }
  })
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export async function getExpenseReport(params: ReportParams & { categoryId?: string }): Promise<ExpenseReport> {
  return withLocalErrorMapping(async () => {
    if (params.to < params.from) {
      throw new LocalConflictException("'To' must not be before 'From'.")
    }

    const conditions = ['e."IsActive" = 1', 'e."ExpenseDate" >= ?', 'e."ExpenseDate" <= ?']
    const values: SqlValue[] = [params.from, params.to]
    if (params.branchId) {
      conditions.push('e."BranchId" = ?')
      values.push(params.branchId)
    }
    if (params.categoryId) {
      conditions.push('e."ExpenseCategoryId" = ?')
      values.push(params.categoryId)
    }

    const expenses = await all<{ [key: string]: SqlValue; Amount: string; ExpenseDate: string; CategoryName: string }>(
      `SELECT e."Amount", e."ExpenseDate", c."Name" AS "CategoryName"
       FROM "Expenses" e JOIN "ExpenseCategories" c ON c."Id" = e."ExpenseCategoryId"
       WHERE ${conditions.join(' AND ')}`,
      values,
    )

    const totalAmountCents = expenses.reduce((sum, e) => sum + toCents(e.Amount), 0)

    const categoryAgg = new Map<string, number>()
    for (const expense of expenses) {
      categoryAgg.set(expense.CategoryName, (categoryAgg.get(expense.CategoryName) ?? 0) + toCents(expense.Amount))
    }
    const byCategory: ExpenseCategoryTotal[] = [...categoryAgg.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([categoryName, amountCents]) => ({
        categoryName,
        amount: centsToMoney(amountCents),
        percentOfTotal: totalAmountCents > 0 ? round1((amountCents / totalAmountCents) * 100) : 0,
      }))

    const dailyTrend: DailyExpensePoint[] = []
    for (let day = params.from; day <= params.to; day = addDays(day, 1)) {
      const dayTotalCents = expenses.filter((e) => e.ExpenseDate === day).reduce((sum, e) => sum + toCents(e.Amount), 0)
      dailyTrend.push({ date: day, amount: centsToMoney(dayTotalCents) })
    }

    return { totalAmount: centsToMoney(totalAmountCents), byCategory, dailyTrend }
  })
}

export async function getInventoryReport(params: ReportParams): Promise<InventoryReport> {
  return withLocalErrorMapping(async () => {
    if (params.to < params.from) {
      throw new LocalConflictException("'To' must not be before 'From'.")
    }

    const stockConditions = ['p."IsActive" = 1']
    const stockValues: SqlValue[] = []
    if (params.branchId) {
      stockConditions.push('ps."BranchId" = ?')
      stockValues.push(params.branchId)
    }
    const stocks = await all<{
      [key: string]: SqlValue
      ProductId: string
      ProductName: string
      QuantityOnHand: number
      MinimumStock: number
      CostPrice: string
    }>(
      `SELECT ps."ProductId", p."Name" AS "ProductName", ps."QuantityOnHand", p."MinimumStock", p."CostPrice"
       FROM "ProductStocks" ps JOIN "Products" p ON p."Id" = ps."ProductId"
       WHERE ${stockConditions.join(' AND ')}`,
      stockValues,
    )

    const lowStock = stocks.filter((s) => s.QuantityOnHand > 0 && s.QuantityOnHand <= s.MinimumStock)
    const outOfStock = stocks.filter((s) => s.QuantityOnHand === 0)
    const inventoryValueCents = stocks.reduce((sum, s) => sum + s.QuantityOnHand * toCents(s.CostPrice), 0)

    const valuation = {
      totalProducts: stocks.length,
      lowStockCount: lowStock.length,
      outOfStockCount: outOfStock.length,
      inventoryValue: centsToMoney(inventoryValueCents),
    }

    const toAlert = (s: (typeof stocks)[number]): StockAlertProduct => ({
      productId: s.ProductId,
      productName: s.ProductName,
      quantityOnHand: s.QuantityOnHand,
      minimumStock: s.MinimumStock,
    })
    const lowStockProducts = [...lowStock].sort((a, b) => a.QuantityOnHand - b.QuantityOnHand).map(toAlert)
    const outOfStockProducts = outOfStock.map(toAlert)

    const saleConditions = [`s."Status" != 'Voided'`, `s."CreatedAt" >= ?`, `s."CreatedAt" <= ?`]
    const saleValues: SqlValue[] = [`${params.from}T00:00:00.000Z`, `${params.to}T23:59:59.999Z`]
    if (params.branchId) {
      saleConditions.push('s."BranchId" = ?')
      saleValues.push(params.branchId)
    }
    const saleIds = await all<{ [key: string]: SqlValue; Id: string }>(
      `SELECT s."Id" FROM "Sales" s WHERE ${saleConditions.join(' AND ')}`,
      saleValues,
    )

    const unitsSoldByProduct = new Map<string, number>()
    if (saleIds.length > 0) {
      const items = await all<{ [key: string]: SqlValue; ProductId: string; Quantity: number }>(
        `SELECT "ProductId", "Quantity" FROM "SaleItems" WHERE "SaleId" IN (${saleIds.map(() => '?').join(', ')})`,
        saleIds.map((s) => s.Id),
      )
      for (const item of items) {
        unitsSoldByProduct.set(item.ProductId, (unitsSoldByProduct.get(item.ProductId) ?? 0) + item.Quantity)
      }
    }

    const turnover: ProductTurnover[] = stocks
      .map((s) => {
        const unitsSoldInRange = unitsSoldByProduct.get(s.ProductId) ?? 0
        const turnoverRatio =
          s.QuantityOnHand > 0 ? Math.round((unitsSoldInRange / s.QuantityOnHand) * 100) / 100 : null
        return {
          productId: s.ProductId,
          productName: s.ProductName,
          unitsSoldInRange,
          quantityOnHand: s.QuantityOnHand,
          turnoverRatio,
        }
      })
      .sort((a, b) => (b.turnoverRatio ?? 0) - (a.turnoverRatio ?? 0))

    return { valuation, lowStockProducts, outOfStockProducts, turnover }
  })
}

export type ReportExportFormat = 'Pdf' | 'Word'

/** Not supported offline - see this file's top-of-file doc comment on why (needs an AI
 * summarizer call and a PDF/docx renderer this edition has no server to run). */
export async function exportBusinessReport(
  _params: ReportParams & { format: ReportExportFormat },
): Promise<{ blob: Blob; filename: string }> {
  throw new LocalConflictException('Exporting a report to PDF/Word is not available in the offline Android edition.')
}

/** Not supported offline - scheduled reports need a server and an email sender to
 * deliver to, neither of which exists in this edition. */
export async function getScheduledReports(): Promise<ScheduledReport[]> {
  return []
}

export async function createScheduledReport(_payload: {
  branchId?: string
  frequency: ScheduledReportFrequency
  format: ReportExportFormat
  recipientEmails: string[]
}): Promise<ScheduledReport> {
  throw new LocalConflictException('Scheduled reports are not available in the offline Android edition.')
}

export async function deleteScheduledReport(_id: string): Promise<void> {
  throw new LocalConflictException('Scheduled reports are not available in the offline Android edition.')
}
