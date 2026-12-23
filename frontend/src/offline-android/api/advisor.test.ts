import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createProduct } from './products'
import { createSale } from './sales'
import { createExpense, createExpenseCategory } from './expenses'
import { askAdvisor, getAdvisorAnswer, getAdvisorCapabilities, getAdvisorQuestions } from './advisor'
import type { CreateSalePayload } from '@/types/sale'

/** Proves Phase 8's AdvisorCalculations port delegates to the real Phase 7 dashboard/
 * report functions - the advisor's numbers come from the exact same aggregates those
 * pages show, never a separate calculation. No AI narration (none is available
 * offline); the grounded sentence is returned directly. */
describe('offline-android advisor api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  it('lists the 8 fixed questions', async () => {
    const questions = await getAdvisorQuestions()
    expect(questions).toHaveLength(8)
    expect(questions.map((q) => q.id)).toContain('AmIProfitable')
  })

  it('reports freeTextEnabled as false and rejects askAdvisor', async () => {
    await expect(getAdvisorCapabilities()).resolves.toEqual({ freeTextEnabled: false })
    await expect(askAdvisor('How am I doing?')).rejects.toMatchObject({ status: 409 })
  })

  it('answers RevenueThisMonth grounded in the real dashboard numbers', async () => {
    const product = await createProduct({
      name: 'Sugar',
      sku: 'SUG-1',
      sellingPrice: 10,
      costPrice: 6,
      minimumStock: 0,
      trackInventory: true,
      initialQuantity: 10,
      branchId,
    })
    const payload: CreateSalePayload = {
      branchId,
      items: [{ productId: product.id, quantity: 2, discountAmount: 0 }],
      discountAmount: 0,
      payments: [{ method: 'Cash', amount: 20 }],
      clientRequestId: 'advisor-1',
    }
    await createSale(payload)

    const answer = await getAdvisorAnswer('RevenueThisMonth')
    expect(answer.answer).toContain('GHS 20.00')
  })

  it('answers AmIProfitable as profitable (breakeven counts as >= 0) with no sales or expenses', async () => {
    const answer = await getAdvisorAnswer('AmIProfitable')
    expect(answer.answer).toContain("Yes - you're profitable this month")
  })

  it('answers AmIProfitable as a net loss when expenses exceed gross profit', async () => {
    const category = await createExpenseCategory({ name: 'Rent' })
    await createExpense({
      branchId,
      expenseCategoryId: category.id,
      amount: 500,
      expenseDate: new Date().toISOString().slice(0, 10),
    })

    const answer = await getAdvisorAnswer('AmIProfitable')
    expect(answer.answer).toContain('Not yet this month')
    expect(answer.answer).toContain('GHS 500.00')
  })

  it('answers TopExpenseCategories with no expenses recorded', async () => {
    const answer = await getAdvisorAnswer('TopExpenseCategories')
    expect(answer.answer).toBe('No expenses recorded this month.')
  })

  it('answers TopExpenseCategories grounded in real expense data', async () => {
    const category = await createExpenseCategory({ name: 'Rent' })
    await createExpense({
      branchId,
      expenseCategoryId: category.id,
      amount: 100,
      expenseDate: new Date().toISOString().slice(0, 10),
    })

    const answer = await getAdvisorAnswer('TopExpenseCategories')
    expect(answer.answer).toContain('Rent')
    expect(answer.answer).toContain('GHS 100.00')
  })

  it('answers BranchComparison for the single branch', async () => {
    const product = await createProduct({
      name: 'Sugar',
      sku: 'SUG-2',
      sellingPrice: 10,
      costPrice: 6,
      minimumStock: 0,
      trackInventory: true,
      initialQuantity: 10,
      branchId,
    })
    await createSale({
      branchId,
      items: [{ productId: product.id, quantity: 1, discountAmount: 0 }],
      discountAmount: 0,
      payments: [{ method: 'Cash', amount: 10 }],
      clientRequestId: 'advisor-2',
    })

    const answer = await getAdvisorAnswer('BranchComparison')
    expect(answer.answer).toContain('You have one branch')
  })
})
