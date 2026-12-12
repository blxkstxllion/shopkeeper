import { useState, type ReactNode } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Calculator, Delete, Loader2, Percent, Receipt, Scale, Sparkles, Wallet } from 'lucide-react'
import { getAdvisorAnswer, getAdvisorQuestions } from '@/api/advisor'
import { Card } from '@/components/ui/Card'
import { Input, FormField } from '@/components/ui/Input'
import { Alert } from '@/components/ui/Alert'
import { ApiError } from '@/lib/api-client'
import { UpgradePrompt } from '@/components/ui/UpgradePrompt'
import { formatMoney } from '@/lib/format'
import type { AdvisorQuestion } from '@/types/advisor'

/** Replaces AdvisorPage for the Offline Edition only (wired in OfflineAppRouter, not touched
 * in the shared router) - "AI Advisor" implies real AI, which this edition never has
 * (no Anthropic key is ever configured here) and tester feedback confirmed that framing read
 * as misleading. The data-driven "quick questions" underneath were always genuinely useful
 * (same deterministic calculations the SaaS build's AdvisorCalculations produces, see backend)
 * - this keeps those, drops the chat-style free-text box (nothing "AI" to converse with), and
 * adds standalone calculators plus a plain arithmetic calculator alongside them. */
export function SmartCalculatorPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-900 dark:text-slate-100">
          <Calculator className="h-5 w-5 text-primary-600" />
          Business Calculator
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Instant answers about your business, plus calculators for pricing, tax, and quick math.
        </p>
      </div>

      <BusinessInsights />
      <MarginMarkupCalculator />
      <DiscountCalculator />
      <TaxCalculator />
      <BreakEvenCalculator />
      <LoanCalculator />
      <PlainCalculator />
    </div>
  )
}

function BusinessInsights() {
  const [answer, setAnswer] = useState<{ question: string; text: string; at: string } | null>(null)

  const {
    data: questions,
    isLoading,
    error,
  } = useQuery({ queryKey: ['advisor-questions'], queryFn: getAdvisorQuestions })

  const mutation = useMutation({
    mutationFn: getAdvisorAnswer,
    onSuccess: (result, questionId) => {
      const label = questions?.find((q) => q.id === questionId)?.label ?? questionId
      setAnswer({ question: label, text: result.answer, at: result.generatedAt })
    },
    onError: (_err, questionId) => {
      const label = questions?.find((q) => q.id === questionId)?.label ?? questionId
      setAnswer({ question: label, text: "Couldn't get an answer for that just now. Please try again.", at: '' })
    },
  })

  if (error instanceof ApiError && error.status === 403) {
    return (
      <UpgradePrompt
        title="Business insights aren't available on your current plan"
        description="Upgrade to unlock instant answers about your business."
      />
    )
  }

  return (
    <Card className="p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <Sparkles className="h-3.5 w-3.5" />
        Business insights
      </p>
      <div className="flex flex-wrap gap-2">
        {isLoading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
        {questions?.map((q: AdvisorQuestion) => (
          <button
            key={q.id}
            type="button"
            onClick={() => mutation.mutate(q.id)}
            disabled={mutation.isPending}
            className="rounded-full border border-slate-200 px-3 py-1.5 text-sm text-slate-700 transition-colors hover:border-primary-400 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:border-primary-500 dark:hover:text-primary-400"
          >
            {q.label}
          </button>
        ))}
      </div>
      {mutation.isPending && (
        <div className="mt-3 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Calculating…
        </div>
      )}
      {!mutation.isPending && answer && (
        <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-300">
          <p className="mb-1 text-xs font-medium text-slate-400">{answer.question}</p>
          <p>{answer.text}</p>
        </div>
      )}
    </Card>
  )
}

/** Shared shell for the standalone calculators below - a title/icon, two or three number
 * inputs, and a statement-form result that updates live as the user types (no submit button:
 * these are pure arithmetic, nothing to send anywhere). */
function CalculatorCard({
  icon: Icon,
  title,
  children,
  result,
  error,
}: {
  icon: typeof Calculator
  title: string
  children: ReactNode
  result: string | null
  error?: string | null
}) {
  return (
    <Card className="p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <Icon className="h-3.5 w-3.5" />
        {title}
      </p>
      <div className="grid grid-cols-2 gap-3">{children}</div>
      {error ? (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : (
        result && (
          <div className="mt-3 rounded-xl bg-primary-50 p-3 text-sm text-primary-800 dark:bg-primary-900/20 dark:text-primary-300">
            {result}
          </div>
        )
      )}
    </Card>
  )
}

function useNumberField(initial = '') {
  const [raw, setRaw] = useState(initial)
  const value = Number(raw)
  const isValid = raw.trim() !== '' && Number.isFinite(value) && value >= 0
  return { raw, setRaw, value, isValid }
}

/** Only complains once the user has actually typed something invalid (non-numeric or negative) -
 * an untouched/empty field isn't an error, it's just an incomplete form, so it stays silent
 * rather than nagging before the user has had a chance to fill both fields in. */
function describeFieldIssue(field: ReturnType<typeof useNumberField>, label: string): string | null {
  if (field.raw.trim() === '' || field.isValid) return null
  return `${label} must be a valid number, 0 or higher.`
}

function MarginMarkupCalculator() {
  const cost = useNumberField()
  const price = useNumberField()

  let result: string | null = null
  if (cost.isValid && price.isValid && price.value > 0) {
    const profit = price.value - cost.value
    const marginPercent = (profit / price.value) * 100
    const markupPercent = cost.value > 0 ? (profit / cost.value) * 100 : 0
    result =
      profit >= 0
        ? `At a cost of ${formatMoney(cost.value)} and a selling price of ${formatMoney(price.value)}, you make ${formatMoney(profit)} profit per unit — a ${marginPercent.toFixed(1)}% profit margin and a ${markupPercent.toFixed(1)}% markup.`
        : `Selling at ${formatMoney(price.value)} against a cost of ${formatMoney(cost.value)} loses ${formatMoney(Math.abs(profit))} per unit.`
  }

  const error =
    describeFieldIssue(cost, 'Cost price') ??
    describeFieldIssue(price, 'Selling price') ??
    (cost.isValid && price.isValid && price.value === 0
      ? 'Selling price must be greater than 0 to calculate a margin.'
      : null)

  return (
    <CalculatorCard icon={Scale} title="Margin & markup" result={result} error={error}>
      <FormField label="Cost price" htmlFor="margin-cost">
        <Input
          id="margin-cost"
          type="number"
          step="0.01"
          min="0"
          value={cost.raw}
          onChange={(e) => cost.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Selling price" htmlFor="margin-price">
        <Input
          id="margin-price"
          type="number"
          step="0.01"
          min="0"
          value={price.raw}
          onChange={(e) => price.setRaw(e.target.value)}
        />
      </FormField>
    </CalculatorCard>
  )
}

function DiscountCalculator() {
  const price = useNumberField()
  const discount = useNumberField()

  let result: string | null = null
  if (price.isValid && discount.isValid) {
    const discountAmount = price.value * (discount.value / 100)
    const final = price.value - discountAmount
    result = `A ${discount.value}% discount on ${formatMoney(price.value)} brings the price down to ${formatMoney(final)} — a savings of ${formatMoney(discountAmount)}.`
  }

  const error = describeFieldIssue(price, 'Original price') ?? describeFieldIssue(discount, 'Discount %')

  return (
    <CalculatorCard icon={Percent} title="Discount" result={result} error={error}>
      <FormField label="Original price" htmlFor="discount-price">
        <Input
          id="discount-price"
          type="number"
          step="0.01"
          min="0"
          value={price.raw}
          onChange={(e) => price.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Discount %" htmlFor="discount-pct">
        <Input
          id="discount-pct"
          type="number"
          step="0.1"
          min="0"
          value={discount.raw}
          onChange={(e) => discount.setRaw(e.target.value)}
        />
      </FormField>
    </CalculatorCard>
  )
}

function TaxCalculator() {
  const amount = useNumberField()
  const rate = useNumberField()
  const [mode, setMode] = useState<'add' | 'remove'>('add')

  let result: string | null = null
  if (amount.isValid && rate.isValid) {
    if (mode === 'add') {
      const total = amount.value * (1 + rate.value / 100)
      const taxAmount = total - amount.value
      result = `Adding ${rate.value}% tax to ${formatMoney(amount.value)} brings the total to ${formatMoney(total)} (${formatMoney(taxAmount)} in tax).`
    } else {
      const preTax = amount.value / (1 + rate.value / 100)
      const taxAmount = amount.value - preTax
      result = `Removing ${rate.value}% tax from a total of ${formatMoney(amount.value)} means the pre-tax price was ${formatMoney(preTax)} (${formatMoney(taxAmount)} in tax).`
    }
  }

  const error = describeFieldIssue(amount, mode === 'add' ? 'Amount' : 'Total') ?? describeFieldIssue(rate, 'Tax rate')

  return (
    <CalculatorCard icon={Receipt} title="Tax / VAT" result={result} error={error}>
      <FormField label={mode === 'add' ? 'Amount (before tax)' : 'Total (tax included)'} htmlFor="tax-amount">
        <Input
          id="tax-amount"
          type="number"
          step="0.01"
          min="0"
          value={amount.raw}
          onChange={(e) => amount.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Tax rate %" htmlFor="tax-rate">
        <Input
          id="tax-rate"
          type="number"
          step="0.1"
          min="0"
          value={rate.raw}
          onChange={(e) => rate.setRaw(e.target.value)}
        />
      </FormField>
      <div className="col-span-2 flex gap-1.5">
        {(['add', 'remove'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              mode === m
                ? 'bg-primary-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {m === 'add' ? 'Add tax' : 'Remove tax'}
          </button>
        ))}
      </div>
    </CalculatorCard>
  )
}

function BreakEvenCalculator() {
  const fixedCosts = useNumberField()
  const profitPerUnit = useNumberField()

  let result: string | null = null
  if (fixedCosts.isValid && profitPerUnit.isValid && profitPerUnit.value > 0) {
    const units = Math.ceil(fixedCosts.value / profitPerUnit.value)
    result = `With ${formatMoney(fixedCosts.value)} in fixed costs and ${formatMoney(profitPerUnit.value)} profit per unit, you need to sell ${units} unit${units === 1 ? '' : 's'} to break even.`
  }

  const error =
    describeFieldIssue(fixedCosts, 'Fixed costs') ??
    describeFieldIssue(profitPerUnit, 'Profit per unit') ??
    (fixedCosts.isValid && profitPerUnit.isValid && profitPerUnit.value === 0
      ? "Profit per unit must be greater than 0 - you'd never break even at exactly 0 profit."
      : null)

  return (
    <CalculatorCard icon={Scale} title="Break-even" result={result} error={error}>
      <FormField
        label="Fixed costs"
        htmlFor="breakeven-costs"
        hint="Rent, salaries, and other costs that don't change with how much you sell."
      >
        <Input
          id="breakeven-costs"
          type="number"
          step="0.01"
          min="0"
          value={fixedCosts.raw}
          onChange={(e) => fixedCosts.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Profit per unit" htmlFor="breakeven-profit">
        <Input
          id="breakeven-profit"
          type="number"
          step="0.01"
          min="0"
          value={profitPerUnit.raw}
          onChange={(e) => profitPerUnit.setRaw(e.target.value)}
        />
      </FormField>
    </CalculatorCard>
  )
}

function LoanCalculator() {
  const principal = useNumberField()
  const rate = useNumberField()
  const months = useNumberField()

  let result: string | null = null
  if (principal.isValid && rate.isValid && months.isValid && months.value > 0) {
    const interest = principal.value * (rate.value / 100) * (months.value / 12)
    const total = principal.value + interest
    const monthly = total / months.value
    result = `A loan of ${formatMoney(principal.value)} at ${rate.value}% annual interest over ${months.value} month${months.value === 1 ? '' : 's'} means ${formatMoney(interest)} in interest — ${formatMoney(total)} total, about ${formatMoney(monthly)} per month.`
  }

  const error =
    describeFieldIssue(principal, 'Loan amount') ??
    describeFieldIssue(rate, 'Annual interest') ??
    describeFieldIssue(months, 'Loan term') ??
    (principal.isValid && rate.isValid && months.isValid && months.value === 0
      ? 'Loan term must be at least 1 month.'
      : null)

  return (
    <CalculatorCard icon={Wallet} title="Loan / interest" result={result} error={error}>
      <FormField label="Loan amount" htmlFor="loan-principal">
        <Input
          id="loan-principal"
          type="number"
          step="0.01"
          min="0"
          value={principal.raw}
          onChange={(e) => principal.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Annual interest %" htmlFor="loan-rate">
        <Input
          id="loan-rate"
          type="number"
          step="0.1"
          min="0"
          value={rate.raw}
          onChange={(e) => rate.setRaw(e.target.value)}
        />
      </FormField>
      <FormField label="Term (months)" htmlFor="loan-months">
        <Input
          id="loan-months"
          type="number"
          step="1"
          min="0"
          value={months.raw}
          onChange={(e) => months.setRaw(e.target.value)}
        />
      </FormField>
    </CalculatorCard>
  )
}

type PendingOp = '+' | '-' | '×' | '÷'

/** A plain arithmetic calculator - deliberately the one thing on this page that shows a raw
 * number, not a sentence. Everything above answers "what does this mean for my business";
 * this is just quick counter-side math. */
function PlainCalculator() {
  const [display, setDisplay] = useState('0')
  const [storedValue, setStoredValue] = useState<number | null>(null)
  const [pendingOp, setPendingOp] = useState<PendingOp | null>(null)
  const [awaitingNextDigit, setAwaitingNextDigit] = useState(false)

  function inputDigit(digit: string) {
    if (awaitingNextDigit) {
      setDisplay(digit)
      setAwaitingNextDigit(false)
      return
    }
    setDisplay((prev) => (prev === '0' ? digit : prev + digit))
  }

  function inputDecimal() {
    if (awaitingNextDigit) {
      setDisplay('0.')
      setAwaitingNextDigit(false)
      return
    }
    if (!display.includes('.')) setDisplay((prev) => prev + '.')
  }

  function compute(a: number, b: number, op: PendingOp): number {
    switch (op) {
      case '+':
        return a + b
      case '-':
        return a - b
      case '×':
        return a * b
      case '÷':
        return b === 0 ? NaN : a / b
    }
  }

  function applyOperator(nextOp: PendingOp | null) {
    const current = Number(display)
    if (storedValue === null) {
      setStoredValue(current)
    } else if (pendingOp && !awaitingNextDigit) {
      setStoredValue(compute(storedValue, current, pendingOp))
    }
    setPendingOp(nextOp)
    setAwaitingNextDigit(true)
  }

  function handleEquals() {
    if (storedValue === null || !pendingOp) return
    const result = compute(storedValue, Number(display), pendingOp)
    setDisplay(String(result))
    setStoredValue(null)
    setPendingOp(null)
    setAwaitingNextDigit(true)
  }

  function handleClear() {
    setDisplay('0')
    setStoredValue(null)
    setPendingOp(null)
    setAwaitingNextDigit(false)
  }

  function handleBackspace() {
    setDisplay((prev) => (prev.length > 1 ? prev.slice(0, -1) : '0'))
  }

  const keyClass =
    'h-12 rounded-xl text-base font-medium transition-colors bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
  const opKeyClass =
    'h-12 rounded-xl text-base font-semibold transition-colors bg-primary-100 text-primary-700 hover:bg-primary-200 dark:bg-primary-900/40 dark:text-primary-300 dark:hover:bg-primary-900/60'

  return (
    <Card className="p-4">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <Calculator className="h-3.5 w-3.5" />
        Calculator
      </p>
      <div
        data-testid="calculator-display"
        className="mb-3 overflow-x-auto rounded-xl bg-slate-900 px-4 py-3 text-right font-mono text-2xl text-white dark:bg-black"
      >
        {display}
      </div>
      <div className="grid grid-cols-4 gap-2">
        <button type="button" className={keyClass} onClick={handleClear}>
          C
        </button>
        <button type="button" className={keyClass} onClick={handleBackspace} aria-label="Backspace">
          <Delete className="mx-auto h-4 w-4" />
        </button>
        <button type="button" className={keyClass} onClick={() => applyOperator('÷')}>
          ÷
        </button>
        <button type="button" className={opKeyClass} onClick={() => applyOperator('×')}>
          ×
        </button>

        {['7', '8', '9'].map((d) => (
          <button key={d} type="button" className={keyClass} onClick={() => inputDigit(d)}>
            {d}
          </button>
        ))}
        <button type="button" className={opKeyClass} onClick={() => applyOperator('-')}>
          −
        </button>

        {['4', '5', '6'].map((d) => (
          <button key={d} type="button" className={keyClass} onClick={() => inputDigit(d)}>
            {d}
          </button>
        ))}
        <button type="button" className={opKeyClass} onClick={() => applyOperator('+')}>
          +
        </button>

        {['1', '2', '3'].map((d) => (
          <button key={d} type="button" className={keyClass} onClick={() => inputDigit(d)}>
            {d}
          </button>
        ))}
        <button type="button" className={`${opKeyClass} row-span-2`} onClick={handleEquals}>
          =
        </button>

        <button type="button" className={`${keyClass} col-span-2`} onClick={() => inputDigit('0')}>
          0
        </button>
        <button type="button" className={keyClass} onClick={inputDecimal}>
          .
        </button>
      </div>
    </Card>
  )
}
