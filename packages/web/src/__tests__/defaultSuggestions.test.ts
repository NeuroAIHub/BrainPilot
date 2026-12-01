import { describe, it, expect } from "vitest";
import { DEFAULT_SUGGESTION_ICONS, DEFAULT_SUGGESTION_KEYS } from "../components/chat/defaultSuggestions";
import { messages } from "../i18n/messages";

// Example cards are the first thing a new researcher sees, so they must read as
// plain research requests, never as engineering vocabulary.
const FORBIDDEN = /MCP|provider|vectorstore|bge-|KB_ROOT|principal/i;

describe("built-in example task cards", () => {
  it("exposes four stable i18n keys", () => {
    expect([...DEFAULT_SUGGESTION_KEYS]).toEqual([
      "chat.suggestion.1",
      "chat.suggestion.2",
      "chat.suggestion.3",
      "chat.suggestion.4",
    ]);
  });

  it("gives each example card a distinct icon", () => {
    expect(DEFAULT_SUGGESTION_ICONS).toHaveLength(DEFAULT_SUGGESTION_KEYS.length);
    expect(DEFAULT_SUGGESTION_ICONS.every(Boolean)).toBe(true);
    expect(new Set(DEFAULT_SUGGESTION_ICONS).size).toBe(DEFAULT_SUGGESTION_KEYS.length);
  });

  for (const [locale, table] of Object.entries(messages)) {
    describe(`locale ${locale}`, () => {
      const dict = table as unknown as Record<string, string>;

      it("defines every key with a non-empty sentence", () => {
        for (const key of DEFAULT_SUGGESTION_KEYS) {
          expect(typeof dict[key]).toBe("string");
          expect(dict[key]!.trim().length).toBeGreaterThan(0);
        }
      });

      it("uses a distinct sentence for each card", () => {
        const values = DEFAULT_SUGGESTION_KEYS.map((key) => dict[key]);
        expect(new Set(values).size).toBe(DEFAULT_SUGGESTION_KEYS.length);
      });

      it("contains no engineering vocabulary", () => {
        for (const key of DEFAULT_SUGGESTION_KEYS) {
          expect(dict[key]).not.toMatch(FORBIDDEN);
        }
      });
    });
  }
});
