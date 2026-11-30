/**
 * Session-title presentation helpers.
 *
 * `normalizeSession` used to synthesize `Session <id8>` when the backend sent no
 * title. That hash snippet reads like corruption in the workspace toolbar, so
 * the UI treats both an empty title and the synthesized forms as "untitled" and
 * shows a localized label plus the creation time instead.
 */
const SYNTHESIZED_TITLE = /^(?:Session\s+[0-9a-z]{8}|Untitled session|Agent demo)$/i;

/** True when the title carries no human-authored name. */
export function isUntitledSessionTitle(title?: string | null): boolean {
  const value = (title ?? "").trim();
  return value === "" || SYNTHESIZED_TITLE.test(value);
}

/** Locale-formatted creation date, or an empty string for a missing/invalid value. */
export function formatSessionCreatedAt(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Visible session name: replace backend placeholder titles with the localized label. */
export function displaySessionTitle(
  title: string | undefined | null,
  t: (key: string) => string,
): string {
  return isUntitledSessionTitle(title) ? t("shell.untitledSession") : (title as string);
}
