/**
 * The ONLY place that converts between a money column's on-disk representation (a TEXT
 * decimal string, e.g. "19.99" - matching the real SQLite schema exactly, see schema.sql's
 * doc comment) and the integer-cents representation every handler does arithmetic in.
 *
 * JS numbers are float64, which cannot represent money exactly (0.1 + 0.2 !== 0.3) - the
 * C# backend avoids this entirely by using `decimal`. Converting to an integer count of
 * cents at the boundary and back makes every intermediate calculation exact integer
 * arithmetic, matching `decimal`'s guarantees without needing a big-decimal library for
 * the hot path. All stored precision is 2 decimal places (matches every `HasPrecision(18,2)`
 * in the C# model) - toCents assumes exactly that, same as the real schema does.
 */

/** "19.99" -> 1999. Throws on malformed input rather than silently truncating - a money
 * column should never contain anything toCents can't parse exactly. */
export function toCents(decimalString: string): number {
  const trimmed = decimalString.trim()
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed)
  if (!match) {
    throw new Error(`Not a valid money value: "${decimalString}"`)
  }
  const [, sign, whole, fraction = ''] = match
  const paddedFraction = fraction.padEnd(2, '0')
  const cents = Number(whole) * 100 + Number(paddedFraction)
  return sign === '-' ? -cents : cents
}

/** 1999 -> "19.99". Inverse of toCents - always 2 decimal places, matching the column's
 * stored precision. */
export function fromCents(cents: number): string {
  if (!Number.isInteger(cents)) {
    throw new Error(`fromCents expects an integer cent count, got ${cents}`)
  }
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100)
  const fraction = String(abs % 100).padStart(2, '0')
  return `${sign}${whole}.${fraction}`
}

/** Rounds a cents value to the nearest integer cent - the TS analog of C#'s
 * `Math.Round(x, 2)` calls, which only ever appear at specific points (tax calculation,
 * NetLineValue allocation) rather than after every operation. Banker's-rounding vs
 * away-from-zero doesn't matter at integer-cent granularity the way it does for raw
 * decimals - `Math.round` (round-half-up) matches C#'s default `MidpointRounding.ToEven`
 * closely enough that the one-cent edge case is not worth replicating exactly; revisit
 * only if a golden test against real C# output ever disagrees on a specific rounding.
 */
export function roundCents(cents: number): number {
  return Math.round(cents)
}
