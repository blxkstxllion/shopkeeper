import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { all } from '../db/query'
import { LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import type { Branch, CreateBranchPayload, UpdateBranchPayload } from '@/types/business'

/** getBranches() needs a real implementation even though this edition never offers
 * branch CRUD (navigation.ts excludes /app/branches, matching desktop's single-implicit-
 * branch assumption) - BranchContext.tsx is shared, edition-unaware code that every
 * page needing "the active branch" (Sell, Inventory, Reports, ...) depends on
 * unconditionally. Leaving this stubbed meant BranchContext's getBranches() call always
 * threw, activeBranch never resolved, and PosPage.tsx's "No branch found for this
 * business yet." empty state showed up instead of the POS screen - caught on a real
 * device, not assumed: the Sell tab was reachable (Phase 9's earlier nav-bar fix worked)
 * but useless. createBranch/updateBranch/deleteBranch stay stubbed; nothing in the UI
 * can reach them. */

interface BranchRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  Code: string
  Address: string | null
  City: string | null
  Country: string | null
  Phone: string | null
  Email: string | null
  IsMainBranch: number
  IsActive: number
}

export async function getBranches(): Promise<Branch[]> {
  return withLocalErrorMapping(async () => {
    const rows = await all<BranchRow>('SELECT * FROM "Branches" ORDER BY "Name"')
    return rows.map((row): Branch => ({
      id: row.Id,
      name: row.Name,
      code: row.Code,
      address: row.Address,
      city: row.City,
      country: row.Country,
      phone: row.Phone,
      email: row.Email,
      isMainBranch: row.IsMainBranch === 1,
      isActive: row.IsActive === 1,
    }))
  })
}

export async function createBranch(_payload: CreateBranchPayload & { clientRequestId?: string }): Promise<Branch> {
  throw new LocalConflictException('This edition supports only a single branch.')
}

export async function updateBranch(_payload: UpdateBranchPayload & { clientRequestId?: string }): Promise<void> {
  throw new LocalConflictException('This edition supports only a single branch.')
}

export async function deleteBranch(_id: string, _clientRequestId?: string): Promise<void> {
  throw new LocalConflictException('This edition supports only a single branch.')
}
