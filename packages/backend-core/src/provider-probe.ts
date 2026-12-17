/**
 * Protocol-aware provider probe for Settings → Providers → Test.
 *
 * The probe sends one minimal request using the same four wire protocols the
 * runtime accepts. This catches endpoint/protocol/model mismatches that a
 * generic GET /models connectivity check cannot detect.
 */
import type { ProviderApi } from "@brainpilot/protocol";
import {
  DestinationError, postProbe, probeAddress, providerBaseUrl, sameProviderBaseUrl,
  type ResolveAddresses,
} from "./provider-destination.js";

export type ProbeStatus = "healthy" | "unavailable" | "error";

export interface ProbeResult {
  status: ProbeStatus;
  /** Human-readable detail for the UI; redacted, never leaks internal paths. */
  message?: string;
  latencyMs?: number;
}

export interface ProbeInput {
  baseUrl: string;
  apiKey: string;
  model?: string;
  /** Legacy profiles may omit this; the historical default is Anthropic Messages. */
  api?: ProviderApi;
}

/** OpenAI SDK appends resource paths directly to the configured base URL. */
function appendEndpoint(baseUrl: string, endpoint: string): string {
  const root = baseUrl.trim().replace(/\/+$/, "");
  new URL(root);
  return `${root}/${endpoint}`;
}

function anthropicMessagesEndpoint(baseUrl: string): string {
  const root = baseUrl.trim().replace(/\/+$/, "");
  const path = new URL(root).pathname.replace(/\/+$/, "");
  return `${root}${path.endsWith("/v1") ? "" : "/v1"}/messages`;
}

/** Match the Azure base-URL normalization used by Pi's Azure Responses transport. */
function azureResponsesEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl.trim().replace(/\/+$/, ""));
  const isAzureHost =
    url.hostname.endsWith(".openai.azure.com") ||
    url.hostname.endsWith(".cognitiveservices.azure.com");
  const path = url.pathname.replace(/\/+$/, "");
  if (isAzureHost && (path === "" || path === "/" || path === "/openai")) {
    url.pathname = "/openai/v1";
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/responses`;
  if (!url.searchParams.has("api-version")) url.searchParams.set("api-version", "v1");
  return url.toString();
}

function buildRequest(input: ProbeInput): {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
} {
  const api = input.api ?? "anthropic-messages";
  const model = input.model?.trim();
  if (!model) throw new Error("No model configured for this provider.");

  switch (api) {
    case "anthropic-messages":
      return {
        url: anthropicMessagesEndpoint(input.baseUrl),
        headers: {
          "x-api-key": input.apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: {
          model,
          max_tokens: 1,
          messages: [{ role: "user", content: "ping" }],
        },
      };
    case "openai-completions":
      return {
        url: appendEndpoint(input.baseUrl, "chat/completions"),
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          "content-type": "application/json",
        },
        body: {
          model,
          messages: [{ role: "user", content: "Reply with OK." }],
        },
      };
    case "openai-responses":
      return {
        url: appendEndpoint(input.baseUrl, "responses"),
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          "content-type": "application/json",
        },
        body: { model, input: "ping", max_output_tokens: 16, store: false },
      };
    case "azure-openai-responses":
      return {
        url: azureResponsesEndpoint(input.baseUrl),
        headers: { "api-key": input.apiKey, "content-type": "application/json" },
        body: { model, input: "ping", max_output_tokens: 16, store: false },
      };
  }
}

interface ProbeOptions {
  /** Test-only injection. Never supplied by the HTTP request. */
  fetchFn?: typeof fetch;
  resolve?: ResolveAddresses;
  timeoutMs?: number;
  /** Server-side configuration only. */
  trustedBaseUrls?: readonly string[];
}

/** Probe the saved provider. Never reflect raw gateway, DNS or transport errors. */
export async function probeProvider(input: ProbeInput, opts: ProbeOptions = {}): Promise<ProbeResult> {
  if (!input.baseUrl?.trim()) {
    return { status: "error", message: "No base URL configured for this provider." };
  }
  if (!input.model?.trim()) return { status: "error", message: "No model configured for this provider." };

  const timeoutMs = opts.timeoutMs ?? 5000;
  const signal = AbortSignal.timeout(timeoutMs);
  const startedAt = Date.now();
  try {
    const base = providerBaseUrl(input.baseUrl);
    if (base.href.includes("?") && (input.api !== "azure-openai-responses" ||
        base.searchParams.size !== 1 || !base.searchParams.get("api-version"))) {
      throw new DestinationError();
    }
    const request = buildRequest({ ...input, baseUrl: base.href });
    const url = new URL(request.url);
    if (url.origin !== base.origin) throw new DestinationError();
    const trusted = opts.trustedBaseUrls?.some((value) => sameProviderBaseUrl(value, input.baseUrl)) ?? false;
    // The runtime client's injected fetch is only a unit-test seam here.
    // Deployed servers must always use the address-pinned transport below.
    const transport = process.env.NODE_ENV === "test" && opts.fetchFn !== globalThis.fetch
      ? opts.fetchFn : undefined;
    const send = async () => {
      const target = await probeAddress(url, trusted, opts.resolve ?? (transport ? null : undefined));
      signal.throwIfAborted();
      const body = JSON.stringify(request.body);
      if (transport) {
        const response = await transport(url.href, {
          method: "POST", headers: request.headers, body, signal, redirect: "error",
        });
        if (response.redirected) throw new DestinationError();
        return response.status;
      }
      if (!target) throw new DestinationError();
      return postProbe(url, target, request.headers, body, signal);
    };
    // Bound resolution as well as transport. A late DNS answer must not send.
    const status = await Promise.race([
      send(),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
    ]);
    const latencyMs = Date.now() - startedAt;
    if (status >= 200 && status < 300) return { status: "healthy", latencyMs };
    const hint = status === 401 || status === 403 ? " Check the API key."
      : status === 404 ? " Check for a wrong endpoint or model." : "";
    return { status: "error", message: `Provider request failed (HTTP ${status}).${hint}`, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    if (err instanceof DestinationError) return { status: "error", message: err.message, latencyMs };
    const message = signal.aborted ? `Timed out after ${timeoutMs}ms.`
      : err instanceof Error && /\bENOTFOUND\b/.test(err.message) ? "Provider host unavailable (ENOTFOUND)."
      : "Provider connection failed.";
    return { status: "unavailable", message, latencyMs };
  }
}
