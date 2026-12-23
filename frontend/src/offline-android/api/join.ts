import { LocalConflictException } from '../runtime/LocalApiError'
import type { JoinBusinessInfo, SubmitJoinRequestPayload } from '@/types/join'

export async function getBusinessByCode(_code: string): Promise<JoinBusinessInfo> {
  throw new LocalConflictException('getBusinessByCode is not yet implemented for the Android offline edition.')
}

export async function submitJoinRequest(_code: string, _payload: SubmitJoinRequestPayload): Promise<void> {
  throw new LocalConflictException('submitJoinRequest is not yet implemented for the Android offline edition.')
}

export async function submitJoinRequestForExistingUser(_code: string): Promise<void> {
  throw new LocalConflictException(
    'submitJoinRequestForExistingUser is not yet implemented for the Android offline edition.',
  )
}
