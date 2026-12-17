import { providerBaseUrl, sameProviderBaseUrl } from "./provider-destination.js";
import type { KbApiConfig } from "./config.js";

export const PYPI_MIRROR = "https://pypi.tuna.tsinghua.edu.cn/simple";
export const MODEL_MIRROR = "https://hf-mirror.com";
const stages = new Set(["ocr", "extract", "chunk", "vectorize"]);
const ocr = ["ocrPreset", "ocrBaseUrl", "ocrModel", "ocrPrompt", "ocrApiKey"];
const fields = new Map<string, string[]>([
  ["setup-env", ["reinstall", "pipIndexUrl"]],
  ["setup-models", ["hfMirror", "hfToken"]],
  ["setup-full", ["reinstall", "pipIndexUrl", "hfMirror", "hfToken"]],
  ["probe", []], ["cancel", []],
  ["api-config", ocr],
  ["build", [...ocr, "ocrConcurrency", "ocrLimit", "metaApiKey", "metaBaseUrl", "metaModel", "hfMirror", "skip", "only"]],
]);

/** Fail before even materializing the KB tree. The two URLs are legacy UI
 * selectors for built-in sources; no client-supplied address is passed on. */
export function validKbRequest(action: string, body: Record<string, unknown>): boolean {
  const keys = fields.get(action);
  if (!keys) return false;
  if (body.hfMirror !== undefined && body.hfMirror !== MODEL_MIRROR) return false;
  if (body.pipIndexUrl !== undefined && body.pipIndexUrl !== PYPI_MIRROR) return false;
  for (const [key, value] of Object.entries(body)) {
    if (!keys.includes(key)) return false;
    if (key === "skip" || key === "only") {
      if (!Array.isArray(value) || value.some(s => !stages.has(s))) return false;
    } else if (key === "reinstall") {
      if (typeof value !== "boolean") return false;
    } else if (key === "ocrLimit" || key === "ocrConcurrency") {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (key === "ocrLimit" ? 0 : 1)) return false;
    } else {
      if (typeof value !== "string" || value.includes("\0")) return false;
      if (key.endsWith("BaseUrl") && value.trim()) {
        try { providerBaseUrl(value); } catch { return false; }
      }
      if (key === "ocrPreset" && value && !["siliconflow","openai","anthropic","mistral","zhipu","qwen","custom"].includes(value)) return false;
    }
  }
  return true;
}

export function changesSavedOcrDestination(input: Record<string, unknown>, saved: KbApiConfig): boolean {
  if (!saved.ocrApiKey || (typeof input.ocrApiKey === "string" && input.ocrApiKey.trim())) return false;
  const preset = typeof input.ocrPreset === "string" ? input.ocrPreset.trim() : saved.ocrPreset ?? "";
  const url = typeof input.ocrBaseUrl === "string" ? input.ocrBaseUrl.trim() : saved.ocrBaseUrl ?? "";
  return preset !== (saved.ocrPreset ?? "") || !sameProviderBaseUrl(url, saved.ocrBaseUrl ?? "");
}
