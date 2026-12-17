import { isIP } from "node:net";
import type { Context } from "hono";
import { isManagedId } from "@brainpilot/protocol";

/** Only server-owned values enter this policy. Never use forwarded addresses as
 * proof of identity. A trusted front must authenticate and authorize the caller,
 * remove client identity headers, then set one canonical X-BP-User and Host. */
export interface RequestPolicy {
  trustedGatewayIps?: readonly string[];
  publicOrigins?: readonly string[];
  /** Single-user, loopback-only port publishing via a known local forwarder.
   * This grants no authority to supply a user id. Do not use on a public bind. */
  localForwarderIps?: readonly string[];
}

export function validTenant(id: unknown): id is string {
  return isManagedId(id) && !/^(?:local|__default__|shared|bp_template|knowledgebase)$/i.test(id);
}

function address(raw: string) {
  const ip = raw.toLowerCase();
  return ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

function originOf(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.origin !== value || url.port === "0") return;
    return url.origin;
  } catch { return; }
}

export function requestPolicy(options: RequestPolicy, env: Record<string, string | undefined>, dynamic: boolean) {
  const csv = (raw?: string) => raw?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const ips = (values: readonly string[]) => new Set(values.filter((ip) => isIP(ip)).map(address));
  const gateways = ips(options.trustedGatewayIps ?? csv(env.BP_TRUSTED_GATEWAY_IPS));
  const localForwards = ips(options.localForwarderIps ?? csv(env.BP_LOCAL_FORWARDER_IPS));
  const publicOrigins = (options.publicOrigins ?? csv(env.BP_PUBLIC_ORIGINS)).filter(originOf);

  return (c: Context): { id: string } | { status: 400 | 401 | 403 } => {
    const incoming = c.env?.incoming;
    const peer = address(incoming?.socket?.remoteAddress ?? "");
    const request = new URL(c.req.url);
    const rawHost = c.req.header("host");
    // Hono's in-process app.request() has neither an incoming socket nor Host.
    // HTTP requests from @hono/node-server always include the incoming binding.
    const embedded = !incoming && rawHost === undefined && request.hostname === "localhost";
    const gateway = !!peer && gateways.has(peer);
    const local = embedded || peer === "127.0.0.1" || peer === "::1" || (!dynamic && localForwards.has(peer));
    if (!local && !gateway) return { status: 403 };
    if (!embedded && !rawHost) return { status: 403 };
    if (rawHost && rawHost.toLowerCase() !== request.host &&
        rawHost.toLowerCase() !== request.host + (request.protocol === "https:" ? ":443" : ":80")) return { status: 403 };

    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    if (site !== undefined && site !== "same-origin" && site !== "none") return { status: 403 };
    if (origin !== undefined && !originOf(origin)) return { status: 403 };
    const loopbackHost = ["localhost", "127.0.0.1", "[::1]"].includes(request.hostname);
    const localOrigin = local && loopbackHost && (origin === undefined || origin === request.origin);
    // A TLS-terminating gateway must preserve the public Host, including
    // non-default ports. Only configured external origins may change scheme.
    const publicOrigin = gateway && publicOrigins.some(value =>
      new URL(value).host === request.host && (origin === undefined || origin === value));
    if (!localOrigin && !publicOrigin) return { status: 403 };

    const raw = c.req.header("x-bp-user");
    if (dynamic && !gateway) return { status: 403 };
    if (raw === undefined) {
      if (dynamic || gateway) return { status: 401 };
      return { id: "local" };
    }
    if (!gateway && !embedded) return { status: 403 };
    if (!isManagedId(raw) || (dynamic && !validTenant(raw))) return { status: 400 };
    return { id: raw };
  };
}
