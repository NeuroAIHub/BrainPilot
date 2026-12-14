/**
 * Three-section handoff parsing shared by the runtime and the web UI.
 *
 * Models write the same handoff in several shapes: `已完成：`, `【已完成】`,
 * `**已完成**：`, `## 已完成`, `Done:`, `Still missing:`, and a trailing
 * parenthetical on the missing label such as `还差什么（阻断原因）`. Keeping one
 * pure parser here prevents the runtime's partial-handoff check and the result
 * card from disagreeing about what counts as a complete handoff.
 *
 * A reply only becomes three sections when ALL THREE labels are present, in
 * order, and each section has non-empty text. Anything else keeps the whole
 * reply in `raw` so the UI never drops content.
 */

export interface ResultSections {
  done?: string;
  remaining?: string;
  next?: string;
  /** The untouched reply when it is not a complete three-section handoff. */
  raw?: string;
}

type SectionKind = "done" | "remaining" | "next";

interface SectionLabels {
  readonly kind: SectionKind;
  readonly labels: readonly string[];
}

/** Chinese + English spellings for each of the three handoff labels. */
const SECTION_LABELS: readonly SectionLabels[] = [
  { kind: "done", labels: ["已完成", "Done", "Completed"] },
  { kind: "remaining", labels: ["还差什么", "Still missing", "Remaining"] },
  { kind: "next", labels: ["建议下一步", "Suggested next step", "Next step"] },
];

/** Optional short explanation after the missing label, e.g. `（阻断原因）`. */
const PARENTHETICAL = "[（(][^）)\\n]{0,40}[）)]";
const COLON = "[:：]";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * One matcher per label kind. After optional markdown filler is stripped, a
 * label is valid when it is wrapped (`**…**`, `__…__`, `【…】`, `[…]`) or when
 * the plain form is followed by a colon or the end of the line. That stops a
 * normal sentence like “已完成的任务……” from being mistaken for a label.
 */
const LABEL_MATCHERS: ReadonlyArray<{
  kind: SectionKind;
  regex: RegExp;
}> = SECTION_LABELS.map(({ kind, labels }) => {
  const alt = labels.map(escapeRegExp).join("|");
  return {
    kind,
    regex: new RegExp(
      "^(?:" +
        `(?:\\*\\*|__)[ \\t]*(${alt})[ \\t]*(?:${PARENTHETICAL})?[ \\t]*(?:\\*\\*|__)` +
        `|【[ \\t]*(${alt})[ \\t]*(?:${PARENTHETICAL})?[ \\t]*】` +
        `|\\[[ \\t]*(${alt})[ \\t]*(?:${PARENTHETICAL})?[ \\t]*\\]` +
        `|(${alt})[ \\t]*(?:${PARENTHETICAL})?[ \\t]*(?=${COLON}|$)` +
        ")",
      "i",
    ),
  };
});

const TAIL = new RegExp(`^[ \\t]*(?:${PARENTHETICAL})?[ \\t]*(?:${COLON})?[ \\t]*`);

interface LabelHit {
  kind: SectionKind;
  lineStart: number;
  contentStart: number;
}

/**
 * Match a label at the start of one line. Returns the absolute content start
 * when the label is valid, otherwise undefined.
 */
function matchLabelLine(line: string, lineStart: number): LabelHit | undefined {
  let consumed = 0;
  let rest = line;

  const indent = /^[ \t]*/.exec(rest)?.[0] ?? "";
  consumed += indent.length;
  rest = rest.slice(indent.length);

  const heading = /^#{1,6}[ \t]+/.exec(rest)?.[0] ?? "";
  consumed += heading.length;
  rest = rest.slice(heading.length);

  for (const matcher of LABEL_MATCHERS) {
    const match = matcher.regex.exec(rest);
    if (!match) continue;
    const tail = TAIL.exec(rest.slice(match[0].length))?.[0] ?? "";
    return {
      kind: matcher.kind,
      lineStart,
      contentStart: lineStart + consumed + match[0].length + tail.length,
    };
  }
  return undefined;
}

/**
 * Split a reply into its three handoff sections.
 *
 * Accepts `已完成：`, `已完成:`, `【已完成】`, `**已完成**`, `**已完成**：`,
 * `## 已完成`, `### 已完成`, and the English `Done` / `Still missing` /
 * `Suggested next step` equivalents, with optional spaces around the label.
 * The missing label may carry a short parenthetical (`还差什么（阻断原因）`).
 *
 * Any missing label, wrong order, or empty section falls back to `{ raw }`.
 */
export function splitResultSections(text: string): ResultSections {
  const normalized = text.trim();
  if (!normalized) return { raw: "" };

  const found = new Map<SectionKind, LabelHit>();
  let offset = 0;
  for (const line of normalized.split("\n")) {
    const hit = matchLabelLine(line, offset);
    // The first occurrence of each label wins; later mentions are content.
    if (hit && !found.has(hit.kind)) found.set(hit.kind, hit);
    offset += line.length + 1;
  }

  const done = found.get("done");
  const remaining = found.get("remaining");
  const next = found.get("next");
  if (!done || !remaining || !next) return { raw: normalized };
  if (!(done.lineStart < remaining.lineStart && remaining.lineStart < next.lineStart)) {
    return { raw: normalized };
  }

  const sections = [
    { kind: "done" as const, hit: done, end: remaining.lineStart },
    { kind: "remaining" as const, hit: remaining, end: next.lineStart },
    { kind: "next" as const, hit: next, end: normalized.length },
  ];
  const parsed: Record<SectionKind, string> = { done: "", remaining: "", next: "" };
  for (const { kind, hit, end } of sections) {
    const value = normalized.slice(hit.contentStart, end).trim();
    if (!value) return { raw: normalized };
    parsed[kind] = value;
  }

  return {
    done: parsed.done,
    remaining: parsed.remaining,
    next: parsed.next,
  };
}

/** True when the text is a complete three-section handoff. */
export function hasResultSections(text: string): boolean {
  return splitResultSections(text).raw === undefined;
}
