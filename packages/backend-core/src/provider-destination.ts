import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

export class DestinationError extends Error {
  constructor() {
    super("Use HTTPS or ask the server operator to allow this exact local provider base URL.");
  }
}

export function providerBaseUrl(value: string): URL {
  const raw = value.trim();
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\\#\s]/.test(raw)) throw new DestinationError();
  let url: URL;
  try { url = new URL(raw); } catch { throw new DestinationError(); }
  if (url.username || url.password || url.port === "0") throw new DestinationError();
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}

/** Retain the full provider path and query, including tenant and API version. */
export function sameProviderBaseUrl(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return providerBaseUrl(a).href === providerBaseUrl(b).href;
  } catch {
    return false;
  }
}

const local = new BlockList();
for (const [base, bits] of [
  ["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16],
] as const) local.addSubnet(base, bits);
local.addAddress("::1", "ipv6");
local.addSubnet("fc00::", 7, "ipv6");

// Deny special-use space even for a configured private model. IPv6 is
// limited to global unicast (minus special prefixes) and explicit local use.
const reserved = new BlockList();
for (const [base, bits] of [
  ["0.0.0.0", 8], ["100.64.0.0", 10], ["169.254.0.0", 16],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) reserved.addSubnet(base, bits);
reserved.addAddress("fd00:ec2::254", "ipv6");
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

type Address = { address: string; family: number };
export type ResolveAddresses = (hostname: string) => Promise<Address[]>;

function validateAddress(target: Address, trusted: boolean, secure: boolean): void {
  const { address, family } = target;
  if ((family !== 4 && family !== 6) || isIP(address) !== family || address.includes("%")) {
    throw new DestinationError();
  }
  const kind = family === 6 ? "ipv6" : "ipv4";
  if (reserved.check(address, kind)) throw new DestinationError();
  if (local.check(address, kind)) {
    if (!trusted) throw new DestinationError();
  } else if (!secure || (family === 6 && !globalV6.check(address, kind))) {
    throw new DestinationError();
  }
}

/** A host-owned allowlist authorizes an exact local base, never an entire subnet. */
export async function probeAddress(
  url: URL,
  trusted: boolean,
  resolve: ResolveAddresses | null = (host) => lookup(host, { all: true, verbatim: true }),
): Promise<Address | undefined> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const secure = url.protocol === "https:";
  const loopback = /(^|\.)localhost\.?$/i.test(host);
  if (!trusted && (!secure || loopback)) throw new DestinationError();
  const family = isIP(host);
  // An explicitly supplied test transport owns synthetic name resolution.
  // Literal addresses and scheme rules are still checked in that mode.
  if (!family && !resolve) return undefined;
  const targets = family ? [{ address: host, family }] : await resolve!(host);
  if (!targets.length) throw new DestinationError();
  for (const target of targets) validateAddress(target, trusted, secure);
  return targets[0]!;
}

/**
 * Connect to the validated numeric address, preserving Host and TLS identity.
 * A one-shot Node request performs no host re-resolution or redirect handling.
 */
export function postProbe(
  url: URL,
  target: Address,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<number> {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: target.address,
      family: target.family,
      port: url.port || undefined,
      method: "POST",
      path: url.pathname + url.search,
      headers: { ...headers, host: url.host },
      servername: isIP(url.hostname.replace(/^\[|\]$/g, "")) ? undefined : url.hostname,
      rejectUnauthorized: true,
      agent: false,
      signal,
    }, (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    req.once("error", reject);
    req.end(body);
  });
}
