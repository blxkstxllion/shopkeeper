import type { SqlValue } from '@sqlite.org/sqlite-wasm'
import { get } from '../db/query'
import { LocalAuthenticationException, LocalConflictException, withLocalErrorMapping } from '../runtime/LocalApiError'
import type { AuthResult, LoginResponse, Session, TwoFactorSetup, TwoFactorStatus, User } from '@/types/auth'

export interface RegisterPayload {
  email: string
  password: string
  firstName: string
  lastName: string
}

export interface LoginPayload {
  email: string
  password: string
  businessId?: string | null
  rememberMe?: boolean
}

export async function register(_payload: RegisterPayload): Promise<AuthResult> {
  throw new LocalConflictException('register is not yet implemented for the Android offline edition.')
}

export async function login(_payload: LoginPayload): Promise<LoginResponse> {
  throw new LocalConflictException('login is not yet implemented for the Android offline edition.')
}

export async function verifyTwoFactor(_challengeToken: string, _code: string): Promise<AuthResult> {
  throw new LocalConflictException('verifyTwoFactor is not yet implemented for the Android offline edition.')
}

export async function getTwoFactorStatus(): Promise<TwoFactorStatus> {
  throw new LocalConflictException('getTwoFactorStatus is not yet implemented for the Android offline edition.')
}

export async function setupTwoFactor(): Promise<TwoFactorSetup> {
  throw new LocalConflictException('setupTwoFactor is not yet implemented for the Android offline edition.')
}

export async function enableTwoFactor(_code: string): Promise<{ recoveryCodes: string[] }> {
  throw new LocalConflictException('enableTwoFactor is not yet implemented for the Android offline edition.')
}

export async function disableTwoFactor(_password: string): Promise<void> {
  throw new LocalConflictException('disableTwoFactor is not yet implemented for the Android offline edition.')
}

export async function getSessions(): Promise<Session[]> {
  throw new LocalConflictException('getSessions is not yet implemented for the Android offline edition.')
}

export async function revokeSession(_id: string): Promise<void> {
  throw new LocalConflictException('revokeSession is not yet implemented for the Android offline edition.')
}

export async function revokeOtherSessions(): Promise<void> {
  throw new LocalConflictException('revokeOtherSessions is not yet implemented for the Android offline edition.')
}

export async function logout(): Promise<void> {
  throw new LocalConflictException('logout is not yet implemented for the Android offline edition.')
}

export async function refresh(): Promise<AuthResult> {
  throw new LocalConflictException('refresh is not yet implemented for the Android offline edition.')
}

export async function forgotPassword(_email: string): Promise<void> {
  throw new LocalConflictException('forgotPassword is not yet implemented for the Android offline edition.')
}

export async function resetPassword(_token: string, _newPassword: string): Promise<void> {
  throw new LocalConflictException('resetPassword is not yet implemented for the Android offline edition.')
}

export async function changePassword(_currentPassword: string, _newPassword: string): Promise<void> {
  throw new LocalConflictException('changePassword is not yet implemented for the Android offline edition.')
}

export async function verifyEmail(_token: string): Promise<void> {
  throw new LocalConflictException('verifyEmail is not yet implemented for the Android offline edition.')
}

export async function resendVerificationEmail(): Promise<void> {
  throw new LocalConflictException('resendVerificationEmail is not yet implemented for the Android offline edition.')
}

export async function switchBusiness(_businessId: string): Promise<AuthResult> {
  throw new LocalConflictException('switchBusiness is not yet implemented for the Android offline edition.')
}

interface UserRow {
  [key: string]: SqlValue
  Id: string
  Email: string
  FirstName: string
  LastName: string
  IsEmailVerified: number
  EmailVerificationEnforced: number
  PhotoUrl: string | null
}

interface BusinessRow {
  [key: string]: SqlValue
  Id: string
  Name: string
  OnboardingCompleted: number
  CurrencyCode: string
  ColorTheme: string
}

/** Ports GetCurrentUserQuery.cs, fabricating the single UserBusiness membership this
 * edition never actually persists (no BusinessUsers/Roles tables - see localContext.ts's
 * doc comment) rather than reading one: the owner-created-at-setup user is always the
 * sole owner of the single business, so isOwner/roleName are hardcoded truths, not
 * guesses. */
export async function getCurrentUser(): Promise<User> {
  return withLocalErrorMapping(async () => {
    const user = await get<UserRow>('SELECT * FROM "Users" LIMIT 1')
    const business = await get<BusinessRow>('SELECT * FROM "Businesses" LIMIT 1')
    if (!user || !business) {
      throw new LocalAuthenticationException('Setup has not been completed yet.')
    }

    return {
      id: user.Id,
      email: user.Email,
      firstName: user.FirstName,
      lastName: user.LastName,
      isEmailVerified: user.IsEmailVerified === 1,
      mustVerifyEmail: user.EmailVerificationEnforced === 1 && user.IsEmailVerified !== 1,
      photoUrl: user.PhotoUrl,
      businesses: [
        {
          businessId: business.Id,
          businessName: business.Name,
          roleName: 'Owner',
          isOwner: true,
          onboardingCompleted: business.OnboardingCompleted === 1,
          currencyCode: business.CurrencyCode,
          colorTheme: business.ColorTheme,
        },
      ],
    }
  })
}

export async function uploadProfilePhoto(_file: File | Blob, _clientRequestId?: string): Promise<{ url: string }> {
  throw new LocalConflictException('uploadProfilePhoto is not yet implemented for the Android offline edition.')
}

export async function updateProfilePhoto(_photoUrl: string): Promise<void> {
  throw new LocalConflictException('updateProfilePhoto is not yet implemented for the Android offline edition.')
}
