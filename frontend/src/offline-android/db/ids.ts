/** Every Id column in schema.sql is TEXT (matching the real app's `uuid`/Guid columns) -
 * crypto.randomUUID() is available natively in Node (Vitest) and every real
 * browser/WebView, no library needed. */
export function newId(): string {
  return crypto.randomUUID()
}

/** ISO 8601 with offset, matching how the C# backend's DateTimeOffset serializes and how
 * the real SQLite columns already store timestamps (confirmed by reading the desktop
 * Offline Edition's actual data in schema.sql's extraction) - every date/time column in
 * this edition stores exactly this format, never a Unix timestamp or a bare date. */
export function nowIso(): string {
  return new Date().toISOString()
}
