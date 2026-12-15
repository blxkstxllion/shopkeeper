import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { resetDatabaseForTests } from '../db/engine'
import { completeSetup } from './local-edition'
import { requireLocalContext } from '../runtime/localContext'
import { createExpense, createExpenseCategory, deleteExpense, getExpenseCategories, getExpenses } from './expenses'

/** Proves Phase 6's expense/category handlers against a real WASM SQLite database:
 * category FK enforcement, soft delete, and date/branch/category filtering. */
describe('offline-android expenses api', () => {
  let branchId: string

  beforeEach(async () => {
    await completeSetup('Ama’s Store', 'GHS', '1234')
    branchId = (await requireLocalContext()).branchId
  })

  afterEach(() => {
    resetDatabaseForTests()
  })

  describe('createExpense', () => {
    it('creates an expense against a real category', async () => {
      const category = await createExpenseCategory({ name: 'Rent' })
      const expense = await createExpense({
        branchId,
        expenseCategoryId: category.id,
        amount: 500,
        expenseDate: '2026-01-15',
        description: 'January rent',
      })

      expect(expense.categoryName).toBe('Rent')
      expect(expense.amount).toBe(500)
      expect(expense.branchId).toBe(branchId)
    })

    it('rejects a nonexistent category', async () => {
      await expect(
        createExpense({ expenseCategoryId: 'nonexistent-id', amount: 100, expenseDate: '2026-01-15' }),
      ).rejects.toMatchObject({ status: 404 })
    })

    it('rejects a non-positive amount', async () => {
      const category = await createExpenseCategory({ name: 'Rent' })
      await expect(
        createExpense({ expenseCategoryId: category.id, amount: 0, expenseDate: '2026-01-15' }),
      ).rejects.toMatchObject({ status: 409 })
    })
  })

  describe('getExpenses', () => {
    it('filters by date range and category', async () => {
      const rent = await createExpenseCategory({ name: 'Rent' })
      const utilities = await createExpenseCategory({ name: 'Utilities' })

      await createExpense({ branchId, expenseCategoryId: rent.id, amount: 500, expenseDate: '2026-01-05' })
      await createExpense({ branchId, expenseCategoryId: utilities.id, amount: 80, expenseDate: '2026-01-20' })
      await createExpense({ branchId, expenseCategoryId: rent.id, amount: 500, expenseDate: '2026-02-05' })

      const januaryOnly = await getExpenses({ branchId, from: '2026-01-01', to: '2026-01-31' })
      expect(januaryOnly.items).toHaveLength(2)

      const rentOnly = await getExpenses({ branchId, categoryId: rent.id })
      expect(rentOnly.items).toHaveLength(2)
    })

    it("excludes a business-wide expense (no branch) from a branch-filtered listing, matching ExpensesPage.tsx's own semantics", async () => {
      const category = await createExpenseCategory({ name: 'Rent' })
      await createExpense({ expenseCategoryId: category.id, amount: 500, expenseDate: '2026-01-05' }) // no branchId - business-wide

      const result = await getExpenses({ branchId })
      expect(result.items).toHaveLength(0)
    })

    it('excludes soft-deleted expenses', async () => {
      const category = await createExpenseCategory({ name: 'Rent' })
      const expense = await createExpense({
        branchId,
        expenseCategoryId: category.id,
        amount: 500,
        expenseDate: '2026-01-05',
      })
      await deleteExpense(expense.id)

      const result = await getExpenses({ branchId })
      expect(result.items).toHaveLength(0)
    })
  })

  describe('expense categories', () => {
    it('creates and lists categories', async () => {
      await createExpenseCategory({ name: 'Rent' })
      const categories = await getExpenseCategories()
      expect(categories).toHaveLength(1)
      expect(categories[0].name).toBe('Rent')
    })
  })
})
