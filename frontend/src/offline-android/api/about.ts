import { LocalConflictException } from '../runtime/LocalApiError'
import type { BusinessAbout, UpdateBusinessAboutPayload } from '@/types/about'

export async function getBusinessAbout(): Promise<BusinessAbout> {
  throw new LocalConflictException('getBusinessAbout is not yet implemented for the Android offline edition.')
}

export async function updateBusinessAbout(
  _payload: UpdateBusinessAboutPayload & { clientRequestId?: string },
): Promise<void> {
  throw new LocalConflictException('updateBusinessAbout is not yet implemented for the Android offline edition.')
}

export async function uploadBusinessLogo(_file: File | Blob, _clientRequestId?: string): Promise<{ url: string }> {
  throw new LocalConflictException('uploadBusinessLogo is not yet implemented for the Android offline edition.')
}
