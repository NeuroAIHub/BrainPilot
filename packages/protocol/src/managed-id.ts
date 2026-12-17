/** A portable, unambiguous directory segment, not a user authorization check.
 * Callers keep their own reserved aliases (e.g. the runtime permits local).
 * Accept the ID as received. Never trim, decode a second time or rewrite it. */
export function isManagedId(value: unknown, maxLength = 128): value is string {
  return typeof value === "string" && Number.isSafeInteger(maxLength)
    && value.length > 0 && value.length <= maxLength
    && !/[^A-Za-z0-9_.-]/.test(value)
    && !value.startsWith(".") && !value.endsWith(".") && !value.includes("..")
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value);
}
