import { LocalConflictException } from '../runtime/LocalApiError'
import type { Role } from '@/types/employee'
import type { PermissionCatalogItem, RoleManagement, RolePayload } from '@/types/role'

export async function getRoles(): Promise<Role[]> {
  throw new LocalConflictException('getRoles is not yet implemented for the Android offline edition.')
}

export async function getRoleManagement(): Promise<RoleManagement[]> {
  throw new LocalConflictException('getRoleManagement is not yet implemented for the Android offline edition.')
}

export async function getPermissionCatalog(): Promise<PermissionCatalogItem[]> {
  throw new LocalConflictException('getPermissionCatalog is not yet implemented for the Android offline edition.')
}

export async function createRole(_payload: RolePayload & { clientRequestId?: string }): Promise<string> {
  throw new LocalConflictException('createRole is not yet implemented for the Android offline edition.')
}

export async function updateRole(_payload: RolePayload & { id: string; clientRequestId?: string }): Promise<void> {
  throw new LocalConflictException('updateRole is not yet implemented for the Android offline edition.')
}

export async function deleteRole(_id: string, _clientRequestId?: string): Promise<void> {
  throw new LocalConflictException('deleteRole is not yet implemented for the Android offline edition.')
}
