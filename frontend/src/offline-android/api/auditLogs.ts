import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { all } from '../db/query'
import { withLocalErrorMapping } from '../runtime/LocalApiError'
import type { PagedResult } from '@/types/product'
import type { AuditLog } from '@/types/auditLog'

/** Ports the read side of backend/src/ShopKeeper.Application/AuditLogs/Queries/
 * GetAuditLogsQuery.cs. The WRITE side (AuditLoggingBehavior.cs, a MediatR pipeline
 * behavior that stamps an AuditLog row on every mutating command) is deliberately NOT
 * ported to any handler in this edition: audit logging exists for multi-user
 * accountability ("who changed this price", "who voided that sale") - a question with
 * zero information value when there is exactly one user in the entire business (see
 * localContext.ts's doc comment). This query therefore always returns an honestly empty
 * result here, not a fake one - AuditLogsPage.tsx's EmptyState renders correctly either
 * way. */

export interface GetAuditLogsParams {
  entityType?: string
  action?: string
  userId?: string
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

interface AuditLogRow {
  [key: string]: SqlValue
  Id: string
  Action: string
  EntityType: string | null
  EntityId: string | null
  ActorName: string | null
  PreviousValue: string | null
  NewValue: string | null
  IpAddress: string | null
  CreatedAt: string
}

export async function getAuditLogs(params: GetAuditLogsParams): Promise<PagedResult<AuditLog>> {
  return withLocalErrorMapping(async () => {
    const conditions: string[] = []
    const values: SqlValue[] = []

    if (params.entityType) {
      conditions.push('l."EntityType" = ?')
      values.push(params.entityType)
    }
    if (params.action) {
      conditions.push('l."Action" = ?')
      values.push(params.action)
    }
    if (params.userId) {
      conditions.push('l."UserId" = ?')
      values.push(params.userId)
    }
    if (params.from) {
      conditions.push('l."CreatedAt" >= ?')
      values.push(params.from)
    }
    if (params.to) {
      conditions.push('l."CreatedAt" <= ?')
      values.push(params.to)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = await all<AuditLogRow>(
      `SELECT l."Id", l."Action", l."EntityType", l."EntityId",
              (u."FirstName" || ' ' || u."LastName") AS "ActorName",
              l."PreviousValue", l."NewValue", l."IpAddress", l."CreatedAt"
       FROM "AuditLogs" l
       LEFT JOIN "Users" u ON u."Id" = l."UserId"
       ${where}
       ORDER BY l."CreatedAt" DESC`,
      values,
    )

    const totalCount = rows.length
    const page = Math.max(params.page ?? 1, 1)
    const pageSize = Math.min(Math.max(params.pageSize ?? 20, 1), 200)
    const items: AuditLog[] = rows.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
      id: row.Id,
      action: row.Action,
      entityType: row.EntityType,
      entityId: row.EntityId,
      actorName: row.ActorName,
      previousValue: row.PreviousValue,
      newValue: row.NewValue,
      ipAddress: row.IpAddress,
      createdAt: row.CreatedAt,
    }))

    return { items, totalCount, page, pageSize, totalPages: Math.max(Math.ceil(totalCount / pageSize), 1) }
  })
}
