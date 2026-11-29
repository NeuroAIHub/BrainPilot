import type { ProviderContextWindow } from "../../contracts/backend";

/**
 * The presets offered by the provider form, in display order. The values must
 * stay in sync with `ProviderContextWindowSchema` in @brainpilot/protocol:
 * 32K/128K were added for small self-hosted models and cost-capped compaction
 * runs, and the existing 256K/1M entries preserve saved profiles.
 *
 * This module is deliberately pure (no React) so the form's option ordering,
 * the save payload, the list summary and the small-window hint can be covered
 * by the package's node-environment tests.
 */
export const PROVIDER_CONTEXT_WINDOW_PRESETS: ReadonlyArray<{
  value: ProviderContextWindow;
  label: string;
}> = [
  { value: 32_768, label: "32K" },
  { value: 131_072, label: "128K" },
  { value: 262_144, label: "256K" },
  { value: 1_000_000, label: "1M" },
];

export type ProviderContextWindowForm = {
  contextWindow?: ProviderContextWindow;
  maxTokens: string;
};

/** Dropdown options: "auto" first, then every preset in display order. */
export function contextWindowOptions(autoLabel: string): Array<{ label: string; value: string }> {
  return [
    { label: autoLabel, value: "" },
    ...PROVIDER_CONTEXT_WINDOW_PRESETS.map((preset) => ({
      label: preset.label,
      value: String(preset.value),
    })),
  ];
}

/** Selected dropdown value for a stored profile (empty string means auto). */
export function contextWindowSelectValue(value?: ProviderContextWindow | null): string {
  return value === undefined || value === null ? "" : String(value);
}

/** Convert a dropdown value back to the numeric preset, or undefined for auto. */
export function parseContextWindowOption(value: string): ProviderContextWindow | undefined {
  return PROVIDER_CONTEXT_WINDOW_PRESETS.find((preset) => String(preset.value) === value)?.value;
}

/** List-summary label ("32K", "128K", …); null means the auto fallback. */
export function contextWindowLabel(value?: ProviderContextWindow | null): string | null {
  return PROVIDER_CONTEXT_WINDOW_PRESETS.find((preset) => preset.value === value)?.label ?? null;
}

/**
 * A 32K window is smaller than the runtime's default max output (32768), so a
 * blank max output would request the whole window in one completion. Surface a
 * short advisory in that case only; it never blocks saving.
 */
export function shouldShowSmallContextWindowHint(
  contextWindow: ProviderContextWindow | undefined,
  maxTokens: string,
): boolean {
  return contextWindow === 32_768 && maxTokens.trim() === "";
}

/**
 * The runtime enables its 900K/64K compaction policy only for the 1M preset,
 * so the explanatory hint must stay hidden for auto and the smaller windows.
 */
export function shouldShowCompactionHint(contextWindow: ProviderContextWindow | undefined): boolean {
  return contextWindow === 1_000_000;
}

/**
 * The context-related fields that go into the create/update request. On update
 * a blank max output clears the stored override with null; on create it stays
 * omitted so the runtime default applies.
 */
export function providerContextPayload(
  form: ProviderContextWindowForm,
  opts: { isEdit: true },
): { contextWindow: ProviderContextWindow | null; maxTokens: number | null };
export function providerContextPayload(
  form: ProviderContextWindowForm,
  opts: { isEdit: false },
): { contextWindow: ProviderContextWindow | undefined; maxTokens: number | undefined };
export function providerContextPayload(
  form: ProviderContextWindowForm,
  opts: { isEdit: boolean },
): { contextWindow: ProviderContextWindow | null | undefined; maxTokens: number | null | undefined } {
  return {
    contextWindow: opts.isEdit ? (form.contextWindow ?? null) : form.contextWindow,
    maxTokens: form.maxTokens.trim() ? Number(form.maxTokens) : (opts.isEdit ? null : undefined),
  };
}
