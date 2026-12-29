/**
 * In-memory presentation metadata. The plain draft always contains the exact
 * citation text. The optional thumbnail is never part of the message.
 */
export type AtlasCitation = Readonly<{
  text: string;
  title: string;
  detail: string;
  image?: string;
  source?: Readonly<{ id: string; zh: boolean; vertex: number | null }>;
}>;

type CitationDraft = { text: string; cards: readonly AtlasCitation[] };
const separator = "\n\n";

/** Compose before adding the ordinary workspace reference suffix. */
export function composeCitations(text: string, cards: readonly AtlasCitation[]): string {
  if (!cards.length) return text;
  const block = cards.map(card => card.text).join(separator);
  return text ? text + separator + block : block;
}

/** Only trust the caller's confirmed cards for this draft, in their original order. */
export function splitCitations(
  body: string, cards: readonly AtlasCitation[],
): CitationDraft & { matched: boolean } {
  if (!cards.length) return { text: body, cards, matched: true };
  const mismatch = { text: body, cards: [], matched: false };
  if (cards.some(card => !card.text.trim()) || new Set(cards.map(card => card.text)).size !== cards.length) {
    return mismatch;
  }
  const block = composeCitations("", cards);
  if (body === block) return { text: "", cards, matched: true };
  const suffix = separator + block;
  if (body.length <= suffix.length || !body.endsWith(suffix)) return mismatch;
  return { text: body.slice(0, -suffix.length), cards, matched: true };
}

export function addCitation(
  body: string, cards: readonly AtlasCitation[], item: AtlasCitation,
): CitationDraft | null {
  const { text, matched } = splitCitations(body, cards);
  if (!matched || !item.text.trim() || text.includes(item.text) || cards.some(c => c.text === item.text)) {
    return null;
  }
  return { text, cards: [...cards, item] };
}

export function removeCitation(
  body: string, cards: readonly AtlasCitation[], item: AtlasCitation,
): CitationDraft | null {
  const { text, matched } = splitCitations(body, cards);
  // Identity distinguishes a stale control from a new confirmation of the same text.
  if (!matched || !cards.includes(item)) return null;
  return { text, cards: cards.filter(card => card !== item) };
}

export function editCitation(
  body: string, cards: readonly AtlasCitation[], item: AtlasCitation,
): CitationDraft | null {
  const next = removeCitation(body, cards, item);
  if (!next) return null;
  return { text: composeCitations(next.text, [item]), cards: next.cards };
}
