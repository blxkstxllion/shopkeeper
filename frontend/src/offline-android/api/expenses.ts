import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { newId, nowIso } from '../db/ids'
import { fromCents, toCents } from '../db/money'
import { all, get, run } from '../db/query'
import { LocalConflictException, LocalNotFoundException, withLocalErrorMapping } from '../runtime/LocalApiError'
import { requireLocalContext } from '../runtime/localContext'
import type { CreateExpensePayload, Expense, ExpenseCategory, PagedResult, UpdateExpensePayload } from '@/types/expense'

/** Ports backend/src/ShopKeeper.Application/Expenses/{Commands,Queries}/*.cs. */

export interface GetExpensesParams {
  from?: string
  to?: string
  categoryId?: string
  branchId?: string
  page?: number
  pageSize?: number
}

interface ExpenseRow {
  [key: string]: SqlValue
  Id: string
  BranchId: string | null
  BranchName: string | null
  ExpenseCategoryId: string
  CategoryName: string
  Amount: string
  ExpenseDate: string
  Description: string | null
  CreatedByName: string
  CreatedAt: string
}

function mapExpenseRow(row: ExpenseRow): Expense {
  return {
    id: row.Id,
    branchId: row.BranchId,
    branchName: row.BranchName,
    expenseCategoryId: row.ExpenseCategoryId,
    categoryName: row.CategoryName,
    amount: Number(fromCents(toCents(row.Amount))),
    expenseDate: row.ExpenseDate,
    description: row.Description,
    createdByName: row.CreatedByName,
    createdAt: row.CreatedAt,
  }
}

const EXPENSE_SELECT = `
  SELECT
    e."Id", e."BranchId", b."Name" AS "BranchName", e."ExpenseCategoryId", c."Name" AS "CategoryName",
    e."Amount", e."ExpenseDate", e."Description", (u."FirstName" || ' ' || u."LastName") AS "CreatedByName", e."CreatedAt"
  FROM "Expenses" e
  LEFT JOIN "Branches" b ON b."Id" = e."BranchId"
  JOIN "ExpenseCategories" c ON c."Id" = e."ExpenseCategoryId"
  JOIN "Users" u ON u."Id" = e."CreatedByUserId"
`

export async function getExpenses(params: GetExpensesParams): Promise<PagedResult<Expense>> {
  return withLocalErrorMapping(async () => {
    const context = await requireLocalContext()
    const branchId = params.branchId ?? context.branchId

    const conditions: string[] = ['e."IsActive" = 1']
    const values: SqlValue[] = []

    if (branchId) {
      conditions.push('e."BranchId" = ?')
      values.push(branchId)
    }
    if (params.from) {
      conditions.push('e."ExpenseDate" >= ?')
      values.push(params.from)
    }
    if (params.to) {
      conditions.push('e."ExpenseDate" <= ?')
      values.push(params.to)
    }
    if (params.categoryId) {
      conditions.push('e."ExpenseCategoryId" = ?')
      values.push(params.categoryId)
    }

    const rows = await all<ExpenseRow>(
      `${EXPENSE_SELECT} WHERE ${conditions.join(' AND ')} ORDER BY e."ExpenseDate" DESC, e."Id" DESC`,
      values,
    )

    const totalCount = rows.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items = rows.slice((page - 1) * pageSize, page * pageSize).map(mapExpenseRow)

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}

function validateExpenseFields(amount: number, expenseCategoryId: string, description: string | null | undefined) {
  if (amount <= 0) {
    throw new LocalConflictException('Amount must be greater than 0.')
  }
  if (!expenseCategoryId) {
    throw new LocalConflictException('An expense category is required.')
  }
  if (description && description.length > 500) {
    throw new LocalConflictException('Description must be 500 characters or fewer.')
  }
}

export async function createExpense(payload: CreateExpensePayload & { clientRequestId?: string }): Promise<Expense> {
  return withLocalErrorMapping(async () => {
    validateExpenseFields(payload.amount, payload.expenseCategoryId, payload.description)

    const context = await requireLocalContext()

    const category = await get<{ Name: string }>('SELECT "Name" FROM "ExpenseCategories" WHERE "Id" = ?', [
      payload.expenseCategoryId,
    ])
    if (!category) {
      throw new LocalNotFoundException('ExpenseCategory', payload.expenseCategoryId)
    }

    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "Expenses"
        ("Id", "BusinessId", "BranchId", "ExpenseCategoryId", "Amount", "ExpenseDate", "Description", "IsActive",
         "CreatedByUserId", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
        id,
        context.businessId,
        payload.branchId ?? null,
        payload.expenseCategoryId,
        fromCents(toCents(payload.amount.toFixed(2))),
        payload.expenseDate,
        payload.description ?? null,
        context.userId,
        now,
        now,
      ],
    )

    const cashier = await get<{ FirstName: string; LastName: string }>(
      'SELECT "FirstName", "LastName" FROM "Users" WHERE "Id" = ?',
      [context.userId],
    )
    const branchName = payload.branchId
      ? ((await get<{ Name: string }>('SELECT "Name" FROM "Branches" WHERE "Id" = ?', [payload.branchId]))?.Name ??
        null)
      : null

    return {
      id,
      branchId: payload.branchId ?? null,
      branchName,
      expenseCategoryId: payload.expenseCategoryId,
      categoryName: category.Name,
      amount: payload.amount,
      expenseDate: payload.expenseDate,
      description: payload.description ?? null,
      createdByName: `${cashier!.FirstName} ${cashier!.LastName}`,
      createdAt: now,
    }
  })
}

export async function updateExpense(payload: UpdateExpensePayload & { clientRequestId?: string }): Promise<void> {
  return withLocalErrorMapping(async () => {
    validateExpenseFields(payload.amount, payload.expenseCategoryId, payload.description)

    const existing = await get('SELECT 1 FROM "Expenses" WHERE "Id" = ?', [payload.id])
    if (!existing) {
      throw new LocalNotFoundException('Expense', payload.id)
    }

    const category = await get('SELECT 1 FROM "ExpenseCategories" WHERE "Id" = ?', [payload.expenseCategoryId])
    if (!category) {
      throw new LocalNotFoundException('ExpenseCategory', payload.expenseCategoryId)
    }

    await run(
      `UPDATE "Expenses" SET "BranchId" = ?, "ExpenseCategoryId" = ?, "Amount" = ?, "ExpenseDate" = ?, "Description" = ?, "UpdatedAt" = ?
       WHERE "Id" = ?`,
      [
        payload.branchId ?? null,
        payload.expenseCategoryId,
        fromCents(toCents(payload.amount.toFixed(2))),
        payload.expenseDate,
        payload.description ?? null,
        nowIso(),
        payload.id,
      ],
    )
  })
}

/** Soft delete only - financial records are voided, never hard-deleted, matching
 * DeleteExpenseCommand.cs's doc comment. */
export async function deleteExpense(id: string, _clientRequestId?: string): Promise<void> {
  return withLocalErrorMapping(async () => {
    const existing = await get('SELECT 1 FROM "Expenses" WHERE "Id" = ?', [id])
    if (!existing) {
      throw new LocalNotFoundException('Expense', id)
    }
    await run('UPDATE "Expenses" SET "IsActive" = 0, "UpdatedAt" = ? WHERE "Id" = ?', [nowIso(), id])
  })
}

interface ExpenseCategoryRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Description: string | null
  IsActive: number
}

function mapCategoryRow(row: ExpenseCategoryRow): ExpenseCategory {
  return { id: row.Id, name: row.Name, description: row.Description, isActive: row.IsActive === 1 }
}

export async function getExpenseCategories(): Promise<ExpenseCategory[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<ExpenseCategoryRow>(
      'SELECT "Id", "Name", "Description", "IsActive" FROM "ExpenseCategories" WHERE "IsActive" = 1 ORDER BY "Name"',
    )
    return rows.map(mapCategoryRow)
  })
}

export async function createExpenseCategory(payload: {
  name: string
  description?: string | null
  clientRequestId?: string
}): Promise<ExpenseCategory> {
  return withLocalErrorMapping(async () => {
    const trimmedName = payload.name.trim()
    if (!trimmedName) {
      throw new LocalConflictException('Name is required.')
    }

    const context = await requireLocalContext()
    const id = newId()
    const now = nowIso()
    await run(
      `INSERT INTO "ExpenseCategories" ("Id", "BusinessId", "Name", "Description", "IsActive", "CreatedAt", "UpdatedAt")
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [id, context.businessId, trimmedName, payload.description ?? null, now, now],
    )

    return { id, name: trimmedName, description: payload.description ?? null, isActive: true }
  })
}
