/**
 * Agent replies sometimes advertise a server that only exists where the agent
 * runs: `http://127.0.0.1:8081`, `localhost`, `0.0.0.0`, or `[::1]`. When the
 * agent is not on the browser's machine those addresses cannot be opened.
 *
 * This helper is intentionally HTTP(S)-only: ReactMarkdown turns other schemes
 * into links too, but "localhost" in, say, a mailto or file URL is not the
 * sandbox-preview case this warning covers.
 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "0.0.0.0", "[::1]"]);

export function isSandboxLocalAddress(href: string | undefined | null): boolean {
  if (!href) return false;
  // ReactMarkdown percent-encodes the brackets in an IPv6 host; restore just
  // those two characters so `new URL` can read the `[::1]` hostname.
  const normalized = href.replace(/%5B/gi, "[").replace(/%5D/gi, "]");
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}
