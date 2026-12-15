import { ApiError } from '@/lib/api-client'

/**
 * TS analog of backend/src/ShopKeeper.Application/Common/Exceptions - every local handler
 * throws one of these instead of returning an HTTP response, and every api/*.ts local
 * implementation catches them at the boundary and re-throws as the same `ApiError`
 * `apiClient`'s response interceptor would have produced, so react-query error handling
 * and field-error rendering behave identically to the HTTP path (see
 * frontend/src/lib/api-client.ts's ApiError/ApiErrorPayload shape - deliberately reused,
 * not reinvented, as the single error contract every feature component already expects).
 */

export class LocalNotFoundException extends Error {
  constructor(entityName: string, id: string) {
    super(`${entityName} ${id} was not found.`)
    this.name = 'LocalNotFoundException'
  }
}

export class LocalConflictException extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalConflictException'
  }
}

export class LocalForbiddenException extends Error {
  constructor(message = 'You do not have permission to do this.') {
    super(message)
    this.name = 'LocalForbiddenException'
  }
}

export class LocalAuthenticationException extends Error {
  constructor(message = 'Not authenticated.') {
    super(message)
    this.name = 'LocalAuthenticationException'
  }
}

export class LocalValidationException extends Error {
  fieldErrors: Record<string, string[]>

  constructor(fieldErrors: Record<string, string[]>) {
    super('One or more fields are invalid.')
    this.name = 'LocalValidationException'
    this.fieldErrors = fieldErrors
  }
}

/** Converts any thrown error from a local handler into the same `ApiError` the HTTP path
 * would have produced. Every local api/*.ts function's top-level try/catch should funnel
 * through this - see e.g. offline-android/api/local-edition.ts for the pattern. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof LocalNotFoundException) {
    return new ApiError({ title: err.message, status: 404 })
  }
  if (err instanceof LocalConflictException) {
    return new ApiError({ title: err.message, status: 409 })
  }
  if (err instanceof LocalForbiddenException) {
    return new ApiError({ title: err.message, status: 403 })
  }
  if (err instanceof LocalAuthenticationException) {
    return new ApiError({ title: err.message, status: 401 })
  }
  if (err instanceof LocalValidationException) {
    return new ApiError({ title: err.message, status: 400, errors: err.fieldErrors })
  }
  if (err instanceof ApiError) {
    return err
  }

  const message = err instanceof Error ? err.message : 'Something went wrong on our end. Please try again.'
  return new ApiError({ title: message, status: 500 })
}

/** Every exported function in offline-android/api/*.ts should return `withLocalErrorMapping(async () => {...})`
 * rather than a bare async body - feature components catch errors with `instanceof ApiError`
 * (field-error rendering, status checks), so a Local*Exception escaping un-converted would
 * silently fail that check on every one of the ~20 components that do this. */
export async function withLocalErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    throw toApiError(err)
  }
}
