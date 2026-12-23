/**
 * PIN hashing for the Android offline edition. The C# backend hashes the setup PIN with
 * bcrypt (via IPasswordHasher) - there's no bcrypt available without a native binding in
 * a WebView, so this uses PBKDF2-SHA256 via the standard WebCrypto API instead
 * (`crypto.subtle`, available in both Node/Vitest and any real browser/WebView). Same
 * security property as bcrypt (slow, salted, one-way), different primitive - a
 * deliberate substitution, not an oversight. Iteration count follows OWASP's 2023
 * PBKDF2-SHA256 recommendation.
 */

const ITERATIONS = 210_000
const KEY_LENGTH_BITS = 256
const SALT_LENGTH_BYTES = 16

/** "<iterations>:<salt-base64>:<derived-key-base64>" - self-describing so a future
 * iteration-count bump never invalidates PINs hashed under the old count. */
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES))
  const derived = await deriveBits(pin, salt, ITERATIONS)
  return `${ITERATIONS}:${toBase64(salt)}:${toBase64(derived)}`
}

/** Constant-time comparison (via crypto.subtle's own digest-then-compare isn't actually
 * needed here - the derived bits ARE the comparison target, so a manual constant-time
 * byte compare is what matters, same reasoning as the C# backend's FixedTimeEquals use
 * elsewhere in this app for token comparison). */
export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':')
  if (parts.length !== 3) return false
  const [iterationsRaw, saltB64, expectedB64] = parts
  const iterations = Number(iterationsRaw)
  if (!Number.isInteger(iterations) || iterations <= 0) return false

  const salt = fromBase64(saltB64)
  const expected = fromBase64(expectedB64)
  const actual = await deriveBits(pin, salt, iterations)

  return constantTimeEqual(actual, expected)
}

async function deriveBits(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    KEY_LENGTH_BITS,
  )
  return new Uint8Array(bits)
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
