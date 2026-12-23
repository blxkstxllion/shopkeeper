import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { toCents } from '../db/money'
import { all } from '../db/query'
import { withLocalErrorMapping } from '../runtime/LocalApiError'
import type {
  CategorySales,
  DailyTrendPoint,
  DashboardMetric,
  DashboardSummary,
  RecentTransaction,
  TopProduct,
} from '@/types/dashboard'

/** Ports backend/src/ShopKeeper.Application/Dashboard/Queries/GetDashboardSummaryQuery.cs -
 * every number here is a real aggregate over this business's own Sales/ProductStocks,
 * never a placeholder, matching that file's own doc comment. Unlike the operational
 * handlers in sales.ts/inventory.ts, branchId is never defaulted to the local context's
 * single branch here - left undefined (unscoped) unless the caller explicitly passes one,
 * matching GetDashboardSummaryQuery's `branchId = request.BranchId ?? currentUser.BranchId`,
 * which is null for an unrestricted owner. With only one branch in this edition the two
 * are equivalent in effect; kept distinct for fidelity with the real handler's semantics. */

interface SaleRow {
  [key: string]: SqlValue
  Id: string
  SaleNumber: string
  Status: string
  Total: string
  GrossProfit: string
  CreatedAt: string
  CashierName: string
}

function buildMetric(current: number, previous: number): DashboardMetric {
  const changePercent = previous === 0 ? null : Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10
  return { value: current, previousValue: previous, changePercent }
}

function centsToMoney(cents: number): number {
  return Math.round(cents) / 100
}

export async function getDashboardSummary(branchId?: string): Promise<DashboardSummary> {
  return withLocalErrorMapping(async () => {
    const values: SqlValue[] = []
    const where = branchId ? 'WHERE s."BranchId" = ?' : ''
    if (branchId) values.push(branchId)

    const allSales = await all<SaleRow>(
      `SELECT s."Id", s."SaleNumber", s."Status", s."Total", s."GrossProfit", s."CreatedAt",
              (u."FirstName" || ' ' || u."LastName") AS "CashierName"
       FROM "Sales" s JOIN "Users" u ON u."Id" = s."CashierUserId"
       ${where}`,
      values,
    )
    const nonVoided = allSales.filter((s) => s.Status !== 'Voided')

    const now = new Date()
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    const yesterdayStart = todayStart - 24 * 60 * 60 * 1000
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
    const prevMonthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)

    const createdAtMs = (s: SaleRow) => new Date(s.CreatedAt).getTime()
    const todaySales = nonVoided.filter((s) => createdAtMs(s) >= todayStart)
    const yesterdaySales = nonVoided.filter((s) => createdAtMs(s) >= yesterdayStart && createdAtMs(s) < todayStart)
    const monthSales = nonVoided.filter((s) => createdAtMs(s) >= monthStart)
    const prevMonthSales = nonVoided.filter((s) => createdAtMs(s) >= prevMonthStart && createdAtMs(s) < monthStart)

    const sumCents = (sales: SaleRow[], field: 'Total' | 'GrossProfit') =>
      sales.reduce((sum, s) => sum + toCents(s[field]), 0)

    const todayRevenue = buildMetric(
      centsToMoney(sumCents(todaySales, 'Total')),
      centsToMoney(sumCents(yesterdaySales, 'Total')),
    )
    const todayProfit = buildMetric(
      centsToMoney(sumCents(todaySales, 'GrossProfit')),
      centsToMoney(sumCents(yesterdaySales, 'GrossProfit')),
    )
    const monthRevenue = buildMetric(
      centsToMoney(sumCents(monthSales, 'Total')),
      centsToMoney(sumCents(prevMonthSales, 'Total')),
    )
    const monthProfit = buildMetric(
      centsToMoney(sumCents(monthSales, 'GrossProfit')),
      centsToMoney(sumCents(prevMonthSales, 'GrossProfit')),
    )

    const trend: DailyTrendPoint[] = []
    for (let i = 6; i >= 0; i--) {
      const dayStart = todayStart - i * 24 * 60 * 60 * 1000
      const dayEnd = dayStart + 24 * 60 * 60 * 1000
      const daySales = nonVoided.filter((s) => createdAtMs(s) >= dayStart && createdAtMs(s) < dayEnd)
      trend.push({
        date: new Date(dayStart).toISOString().slice(0, 10),
        revenue: centsToMoney(sumCents(daySales, 'Total')),
        profit: centsToMoney(sumCents(daySales, 'GrossProfit')),
      })
    }

    async function itemsForSales(sales: SaleRow[]) {
      if (sales.length === 0) return []
      const placeholders = sales.map(() => '?').join(', ')
      return all<{
        [key: string]: SqlValue
        SaleId: string
        ProductNameSnapshot: string
        Quantity: number
        LineRevenue: string
        CategoryName: string | null
      }>(
        `SELECT si."SaleId", si."ProductNameSnapshot", si."Quantity", si."LineRevenue", pc."Name" AS "CategoryName"
         FROM "SaleItems" si
         JOIN "Products" p ON p."Id" = si."ProductId"
         LEFT JOIN "ProductCategories" pc ON pc."Id" = p."CategoryId"
         WHERE si."SaleId" IN (${placeholders})`,
        sales.map((s) => s.Id),
      )
    }

    const todayItems = await itemsForSales(todaySales)
    const categoryRevenueCents = new Map<string, number>()
    for (const item of todayItems) {
      const category = item.CategoryName ?? 'Uncategorized'
      categoryRevenueCents.set(category, (categoryRevenueCents.get(category) ?? 0) + toCents(item.LineRevenue))
    }
    const categoryTotalCents = [...categoryRevenueCents.values()].reduce((a, b) => a + b, 0)
    const salesByCategory: CategorySales[] = [...categoryRevenueCents.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([categoryName, revenueCents]) => ({
        categoryName,
        revenue: centsToMoney(revenueCents),
        percentOfTotal: categoryTotalCents > 0 ? Math.round((revenueCents / categoryTotalCents) * 1000) / 10 : 0,
      }))

    const monthItems = await itemsForSales(monthSales)
    const productAgg = new Map<string, { revenueCents: number; unitsSold: number }>()
    for (const item of monthItems) {
      const entry = productAgg.get(item.ProductNameSnapshot) ?? { revenueCents: 0, unitsSold: 0 }
      entry.revenueCents += toCents(item.LineRevenue)
      entry.unitsSold += item.Quantity
      productAgg.set(item.ProductNameSnapshot, entry)
    }
    const topProducts: TopProduct[] = [...productAgg.entries()]
      .sort((a, b) => b[1].revenueCents - a[1].revenueCents)
      .slice(0, 5)
      .map(([productName, agg]) => ({ productName, revenue: centsToMoney(agg.revenueCents), unitsSold: agg.unitsSold }))

    const recentTransactions: RecentTransaction[] = [...allSales]
      .sort((a, b) => createdAtMs(b) - createdAtMs(a))
      .slice(0, 5)
      .map((s) => ({
        saleId: s.Id,
        saleNumber: s.SaleNumber,
        cashierName: s.CashierName,
        total: centsToMoney(toCents(s.Total)),
        status: s.Status,
        createdAt: s.CreatedAt,
      }))

    const stockValues: SqlValue[] = []
    const stockWhere = branchId ? 'AND ps."BranchId" = ?' : ''
    if (branchId) stockValues.push(branchId)
    const stocks = await all<{
      [key: string]: SqlValue
      QuantityOnHand: number
      MinimumStock: number
      CostPrice: string
    }>(
      `SELECT ps."QuantityOnHand" AS "QuantityOnHand", p."MinimumStock" AS "MinimumStock", p."CostPrice" AS "CostPrice"
       FROM "ProductStocks" ps JOIN "Products" p ON p."Id" = ps."ProductId"
       WHERE p."IsActive" = 1 ${stockWhere}`,
      stockValues,
    )
    const inventoryValueCents = stocks.reduce((sum, s) => sum + s.QuantityOnHand * toCents(s.CostPrice), 0)
    const lowStockCount = stocks.filter((s) => s.QuantityOnHand > 0 && s.QuantityOnHand <= s.MinimumStock).length
    const outOfStockCount = stocks.filter((s) => s.QuantityOnHand === 0).length

    return {
      todayRevenue,
      todayProfit,
      monthRevenue,
      monthProfit,
      inventoryValue: centsToMoney(inventoryValueCents),
      lowStockCount,
      outOfStockCount,
      revenueProfitTrend: trend,
      salesByCategory,
      topProducts,
      recentTransactions,
    }
  })
}
