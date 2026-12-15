import { get } from '../db/query'
import { LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import { getDashboardSummary } from './dashboard'
import { getExpenseReport, getInventoryReport, getProfitabilityReport } from './reports'
import type { AdvisorAnswer, AdvisorCapabilities, AdvisorQuestion, AdvisorQuestionId } from '@/types/advisor'

/** Ports backend/src/ShopKeeper.Application/Advisor/{AdvisorQuestions,AdvisorCalculations}.cs
 * and GetAdvisorQuestionsQuery/GetAdvisorAnswerQuery - delegates to the same Phase 7
 * dashboard/report functions the Dashboard/Reports pages already use (no separate
 * aggregation logic), so the advisor's numbers can never disagree with what those pages
 * show, matching AdvisorCalculations.cs's own doc comment. The free-text path
 * (AskAdvisorCommand) and the LLM narration step (IAdvisorNarrator) are NOT ported -
 * both need a network LLM call this offline edition has no way to make; the grounded,
 * deterministic sentence below is exactly what the real app already falls back to
 * whenever that narration step fails (see GetAdvisorAnswerQueryHandler's own try/catch),
 * so skipping it entirely just means this edition always takes that already-correct
 * fallback path. */

export const advisorQuestions: AdvisorQuestion[] = [
  { id: 'RevenueThisMonth', label: "How's my revenue this month?" },
  { id: 'ProfitMargin', label: "What's my profit margin?" },
  { id: 'LowStock', label: "What's running low on stock?" },
  { id: 'BestSellingProduct', label: "What's my best-selling product?" },
  { id: 'WorstPerformingProduct', label: "What's my worst-performing product?" },
  { id: 'BranchComparison', label: 'How do my branches compare?' },
  { id: 'TopExpenseCategories', label: 'What are my biggest expenses?' },
  { id: 'AmIProfitable', label: 'Am I profitable this month?' },
]

export async function getAdvisorQuestions(): Promise<AdvisorQuestion[]> {
  return withLocalErrorMapping(async () => advisorQuestions)
}

export async function getAdvisorCapabilities(): Promise<AdvisorCapabilities> {
  return withLocalErrorMapping(async () => ({ freeTextEnabled: false }))
}

export async function askAdvisor(_question: string): Promise<AdvisorAnswer> {
  return withLocalErrorMapping(async () => {
    throw new LocalConflictException(
      'Free-text questions need an AI connection this offline edition does not have. Try one of the fixed questions instead.',
    )
  })
}

function money(amount: number, currencyCode: string): string {
  return `${currencyCode} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function monthRange(): { from: string; to: string } {
  const today = new Date()
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10)
  const to = today.toISOString().slice(0, 10)
  return { from, to }
}

async function computeAnswer(questionId: AdvisorQuestionId): Promise<string> {
  const context = await requireLocalContext()
  const business = await get<{ CurrencyCode: string }>('SELECT "CurrencyCode" FROM "Businesses" WHERE "Id" = ?', [
    context.businessId,
  ])
  const currency = business!.CurrencyCode
  const { from, to } = monthRange()

  switch (questionId) {
    case 'RevenueThisMonth': {
      const summary = await getDashboardSummary()
      const pct = summary.monthRevenue.changePercent
      const trend =
        pct !== null
          ? `${pct >= 0 ? 'up' : 'down'} ${Math.abs(pct).toFixed(1)}% from last month`
          : 'no comparable data from last month yet'
      return (
        `Revenue this month is ${money(summary.monthRevenue.value, currency)}, ${trend}. ` +
        `Profit for the month is ${money(summary.monthProfit.value, currency)}.`
      )
    }
    case 'ProfitMargin': {
      const report = await getProfitabilityReport({ from, to })
      if (report.totals.revenue === 0) {
        return "There's no revenue recorded this month yet, so there's no margin to calculate."
      }
      return (
        `Gross margin this month is ${report.totals.grossMarginPercent.toFixed(1)}%. ` +
        `After expenses, net margin is ${report.totals.netMarginPercent.toFixed(1)}% (net profit ${money(report.totals.netProfit, currency)}).`
      )
    }
    case 'LowStock': {
      const report = await getInventoryReport({ from, to })
      if (report.lowStockProducts.length === 0 && report.outOfStockProducts.length === 0) {
        return 'Nothing is low on stock right now - inventory looks healthy.'
      }
      const parts: string[] = []
      if (report.outOfStockProducts.length > 0) {
        const names = report.outOfStockProducts
          .slice(0, 5)
          .map((p) => p.productName)
          .join(', ')
        parts.push(`${report.outOfStockProducts.length} product(s) out of stock: ${names}`)
      }
      if (report.lowStockProducts.length > 0) {
        const names = report.lowStockProducts
          .slice(0, 5)
          .map((p) => `${p.productName} (${p.quantityOnHand} left)`)
          .join(', ')
        parts.push(`${report.lowStockProducts.length} product(s) low on stock: ${names}`)
      }
      return `${parts.join('. ')}.`
    }
    case 'BestSellingProduct': {
      const summary = await getDashboardSummary()
      const top = summary.topProducts[0]
      return top
        ? `Your best-selling product this month is ${top.productName}, with ${top.unitsSold} unit(s) sold and ${money(top.revenue, currency)} in revenue.`
        : 'No sales recorded yet this month.'
    }
    case 'WorstPerformingProduct': {
      const report = await getProfitabilityReport({ from, to })
      const worst = report.worstProducts[0]
      return worst
        ? `Your lowest-profit product this month is ${worst.productName}, contributing ${money(worst.profit, currency)} in profit from ${worst.unitsSold} unit(s) sold.`
        : 'No sales recorded yet this month.'
    }
    case 'BranchComparison': {
      const report = await getProfitabilityReport({ from, to })
      if (report.byBranch.length === 0) {
        return 'No branch has recorded any sales yet this month.'
      }
      if (report.byBranch.length === 1) {
        const only = report.byBranch[0]
        return `You have one branch, ${only.branchName}, with ${money(only.revenue, currency)} in revenue and ${money(only.profit, currency)} in profit this month.`
      }
      const ranked = report.byBranch
        .map((b) => `${b.branchName} (${money(b.profit, currency)} profit, ${b.marginPercent.toFixed(1)}% margin)`)
        .join(', ')
      return `Ranked by profit this month: ${ranked}.`
    }
    case 'TopExpenseCategories': {
      const report = await getExpenseReport({ from, to })
      if (report.byCategory.length === 0) {
        return 'No expenses recorded this month.'
      }
      const top = report.byCategory
        .slice()
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 3)
        .map((c) => `${c.categoryName} (${money(c.amount, currency)}, ${c.percentOfTotal.toFixed(1)}%)`)
      return `Your biggest expense categories this month are: ${top.join(', ')}. Total expenses so far this month: ${money(report.totalAmount, currency)}.`
    }
    case 'AmIProfitable': {
      const report = await getProfitabilityReport({ from, to })
      return report.totals.netProfit >= 0
        ? `Yes - you're profitable this month. Net profit after expenses is ${money(report.totals.netProfit, currency)}.`
        : `Not yet this month - you're at a net loss of ${money(Math.abs(report.totals.netProfit), currency)} after expenses.`
    }
  }
}

export async function getAdvisorAnswer(questionId: AdvisorQuestionId): Promise<AdvisorAnswer> {
  return withLocalErrorMapping(async () => {
    const answer = await computeAnswer(questionId)
    return { answer, generatedAt: new Date().toISOString() }
  })
}
