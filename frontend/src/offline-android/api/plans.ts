import { LocalConflictException } from '../runtime/LocalApiError'
import type { CheckoutSession, PlanTier, PlanUsage, VerifyCheckoutResult } from '@/types/plans'

export async function getPlanUsage(): Promise<PlanUsage> {
  throw new LocalConflictException('getPlanUsage is not yet implemented for the Android offline edition.')
}

export async function setPlanTier(_newTier: PlanTier): Promise<void> {
  throw new LocalConflictException('setPlanTier is not yet implemented for the Android offline edition.')
}

export async function setInventoryAddOn(_enabled: boolean): Promise<void> {
  throw new LocalConflictException('setInventoryAddOn is not yet implemented for the Android offline edition.')
}

export async function initiateCheckout(_requestedTier: PlanTier): Promise<CheckoutSession> {
  throw new LocalConflictException('initiateCheckout is not yet implemented for the Android offline edition.')
}

export async function verifyCheckout(_reference: string): Promise<VerifyCheckoutResult> {
  throw new LocalConflictException('verifyCheckout is not yet implemented for the Android offline edition.')
}
