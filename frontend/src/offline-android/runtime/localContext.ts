import { get } from '../db/query'
import { LocalAuthenticationException } from './LocalApiError'

/**
 * The TS analog of ICurrentUserService, drastically simplified: there is exactly one
 * business, one branch, and one user in this edition (no JWT, no multi-business, no
 * multi-employee - see the implementation plan's "Explicitly Skipped/Simplified"
 * section), so "the current user" is just "whoever setup created," always. No handler
 * in this edition calls a RequirePermission-equivalent at all: LocalAuthenticationHandler's
 * C# doc comment already establishes that the single local owner has every permission by
 * definition, and that reasoning applies even more directly here, where there is no
 * concept of a non-owner user to restrict in the first place.
 */
export interface LocalContext {
  businessId: string
  branchId: string
  userId: string
}

/** Throws if setup hasn't completed yet - every Phase 2+ handler calls this first, the
 * same way a C# handler's first line is often `currentUser.RequireBusinessId()`. */
export async function requireLocalContext(): Promise<LocalContext> {
  const business = await get<{ Id: string }>('SELECT "Id" FROM "Businesses" LIMIT 1')
  if (!business) {
    throw new LocalAuthenticationException('Setup has not been completed yet.')
  }

  const branch = await get<{ Id: string }>('SELECT "Id" FROM "Branches" WHERE "BusinessId" = ? LIMIT 1', [business.Id])
  if (!branch) {
    throw new LocalAuthenticationException('Setup has not been completed yet.')
  }

  const user = await get<{ Id: string }>('SELECT "Id" FROM "Users" LIMIT 1')
  if (!user) {
    throw new LocalAuthenticationException('Setup has not been completed yet.')
  }

  return { businessId: business.Id, branchId: branch.Id, userId: user.Id }
}
