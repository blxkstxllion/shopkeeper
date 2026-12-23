import { LocalConflictException } from '../runtime/LocalApiError'
import type { Business, CompleteOnboardingRequest } from '@/types/business'
import type { AuthResult } from '@/types/auth'

export async function completeOnboarding(_payload: CompleteOnboardingRequest): Promise<Business & AuthResult> {
  throw new LocalConflictException('completeOnboarding is not yet implemented for the Android offline edition.')
}
