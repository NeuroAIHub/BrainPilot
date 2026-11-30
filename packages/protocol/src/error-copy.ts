/**
 * Shared error-copy classification.
 *
 * The durable-storage denial is written by the runtime as an English sentence
 * that embeds a container path. The web card replaces it with product copy.
 * The runtime (when creating the event) and the web (when replaying events
 * written before the fix) must recognize exactly the same strings, so the
 * prefix lives here instead of in two independent regexes.
 */

/** Stable opening of `denyEphemeralWriteReason` in the runtime. */
export const DURABLE_WRITE_DENIAL_PREFIX =
  "Refusing write outside durable storage (";

/**
 * True only for the durable-storage denial. Leading whitespace is tolerated
 * because tool results may be indented by a transport layer; the text after
 * the prefix is intentionally not validated (it contains the raw path).
 */
export function isDurableWriteDenialText(value: unknown): boolean {
  return (
    typeof value === "string"
    && value.trimStart().startsWith(DURABLE_WRITE_DENIAL_PREFIX)
  );
}
