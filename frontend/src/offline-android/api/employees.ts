import { LocalConflictException } from '../runtime/LocalApiError'
import type { AuthResult } from '@/types/auth'
import type {
  AcceptInvitationPayload,
  BusinessUsersResponse,
  InviteEmployeePayload,
  InvitationDetails,
} from '@/types/employee'

export async function getBusinessUsers(): Promise<BusinessUsersResponse> {
  throw new LocalConflictException('getBusinessUsers is not yet implemented for the Android offline edition.')
}

export async function inviteEmployee(_payload: InviteEmployeePayload & { clientRequestId?: string }): Promise<void> {
  throw new LocalConflictException('inviteEmployee is not yet implemented for the Android offline edition.')
}

export async function removeEmployee(_businessUserId: string, _clientRequestId?: string): Promise<void> {
  throw new LocalConflictException('removeEmployee is not yet implemented for the Android offline edition.')
}

export async function getInvitation(_token: string): Promise<InvitationDetails> {
  throw new LocalConflictException('getInvitation is not yet implemented for the Android offline edition.')
}

export async function acceptInvitation(_token: string, _payload: AcceptInvitationPayload): Promise<AuthResult> {
  throw new LocalConflictException('acceptInvitation is not yet implemented for the Android offline edition.')
}

export async function acceptInvitationForExistingUser(_token: string): Promise<AuthResult> {
  throw new LocalConflictException(
    'acceptInvitationForExistingUser is not yet implemented for the Android offline edition.',
  )
}

export async function getJoinCode(): Promise<string | null> {
  throw new LocalConflictException('getJoinCode is not yet implemented for the Android offline edition.')
}

export async function regenerateJoinCode(): Promise<string> {
  throw new LocalConflictException('regenerateJoinCode is not yet implemented for the Android offline edition.')
}

export async function revokeJoinCode(): Promise<void> {
  throw new LocalConflictException('revokeJoinCode is not yet implemented for the Android offline edition.')
}

export async function approveJoinRequest(
  _id: string,
  _payload: { roleId: string; branchId?: string | null; clientRequestId?: string },
): Promise<void> {
  throw new LocalConflictException('approveJoinRequest is not yet implemented for the Android offline edition.')
}

export async function rejectJoinRequest(_id: string, _clientRequestId?: string): Promise<void> {
  throw new LocalConflictException('rejectJoinRequest is not yet implemented for the Android offline edition.')
}
