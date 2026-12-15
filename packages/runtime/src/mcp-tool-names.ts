import { createHash } from "node:crypto";

const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

// The first "__" after the prefix must identify the original server. A
// trailing underscore on the server also moves that separator to the left.
// Aliases have NO "__" after the prefix, so a literal tool can never claim
// one. Hash the exact pair (including case and whitespace), not its slug.
export function mcpToolName(server: string, tool: string): string {
  const original = `mcp__${server}__${tool}`;
  if (server && tool && !server.includes("__") && !server.endsWith("_")
    && SAFE_NAME.test(original)) return original;

  const prefix = "mcp__";
  const suffix = "-" + digest(JSON.stringify([server, tool]));
  const hint = `${server.slice(0, 12)}-${tool}`.replace(/[^A-Za-z0-9-]+/g, "-");
  return prefix + hint.slice(0, 64 - prefix.length - suffix.length) + suffix;
}

function replayName(name: string, allowed: ReadonlySet<string>): string {
  if (!name.startsWith("mcp__") || SAFE_NAME.test(name)) return name;
  const rest = name.slice("mcp__".length);
  const split = rest.indexOf("__");
  if (split >= 0 && split === rest.lastIndexOf("__")) {
    const mapped = mcpToolName(rest.slice(0, split), rest.slice(split + 2));
    if (allowed.has(mapped)) return mapped;
  }
  // Ambiguous or removed tool. A single underscore reserves this namespace
  // outside both the legacy and executable alias formats. Never register it.
  return `mcp__history_${digest(JSON.stringify(name))}`;
}

interface ContextMessage {
  role: string;
  toolName?: string;
  content?: string | Array<{ type: string; name?: string }>;
}

/** New sessions and already migrated histories need no request hook. */
export function needsMcpHistoryProjection(manager: {
  getBranch(): Array<{ type: string; message?: ContextMessage }>;
}): boolean {
  const legacy = (name?: string) => typeof name === "string" && name.startsWith("mcp__") && !SAFE_NAME.test(name);
  return manager.getBranch().some(({ type, message }) => {
    if (type !== "message" || !message) return false;
    if (message.role === "toolResult") return legacy(message.toolName);
    return message.role === "assistant" && Array.isArray(message.content)
      && message.content.some((part) => part.type === "toolCall" && legacy(part.name));
  });
}

interface ContextApi {
  on(event: "context", handler: (input: { messages: ContextMessage[] }) => { messages: ContextMessage[] }): void;
}

// Pi updates declarations from the current tools but also replays old calls.
// Project only the request copy. Preserve call ids, results and stored events.
export function makeMcpHistoryExt(allowedNames: readonly string[]): (pi: ContextApi) => void {
  const allowed = new Set(allowedNames);
  return (pi) => {
    pi.on("context", ({ messages }) => ({
      messages: messages.map((message) => {
        if (message.role === "toolResult" && typeof message.toolName === "string") {
          const toolName = replayName(message.toolName, allowed);
          return toolName === message.toolName ? message : { ...message, toolName };
        }
        if (message.role !== "assistant" || !Array.isArray(message.content)) return message;
        const content = message.content.map((part) => {
          if (part.type !== "toolCall" || typeof part.name !== "string") return part;
          const name = replayName(part.name, allowed);
          return name === part.name ? part : { ...part, name };
        });
        return { ...message, content };
      }),
    }));
  };
}
