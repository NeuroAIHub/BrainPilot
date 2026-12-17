import { describe, it, expect } from "vitest";
import { TraceBookmarks, type TracePosition } from "../components/session/tracePosition";

const point = (n: number): TracePosition => ({
  selectedNodeId: "node-" + n,
  direction: n % 2 ? "TB" : "LR",
  zoom: 1.05, scrollLeft: n * 12, scrollTop: n * 24,
});

describe("TraceBookmarks — memory only", () => {
  it("preserves object identity and keeps A's writes out of B", () => {
    const bookmarks = new TraceBookmarks();
    const a = bookmarks.get("A")!, b = bookmarks.get("B")!;
    expect(a).not.toBe(b);
    expect(a.current).toBeUndefined();
    a.current = point(3);
    expect(b.current).toBeUndefined();
    b.current = point(7);
    expect(bookmarks.get("A")).toBe(a);
    expect(bookmarks.get("B")).toBe(b);
    expect(a.current).toEqual(point(3));
    a.current = undefined;
    expect(bookmarks.get("B")!.current).toEqual(point(7));
  });
  it("retains exactly twelve recent visits and evicts the least recently visited", () => {
    const bookmarks = new TraceBookmarks();
    const a = Array.from({ length: 12 }, (_, i) => bookmarks.get("s" + i)!);
    a[1]!.current = point(1);
    expect(bookmarks.get("s0")).toBe(a[0]);
    const extra = bookmarks.get("extra");
    for (let i = 0; i < 12; i++) if (i !== 1) expect(bookmarks.get("s" + i)).toBe(a[i]);
    expect(bookmarks.get("extra")).toBe(extra);
    const replacement = bookmarks.get("s1")!;
    expect(replacement).not.toBe(a[1]);
    expect(replacement.current).toBeUndefined();
    a[1]!.current = point(4);
    expect(replacement.current).toBeUndefined();
  });
  it("does not consume slots on revisits or drafts", () => {
    const bookmarks = new TraceBookmarks();
    const a = bookmarks.get("A");
    for (let i = 0; i < 100; i++) expect(bookmarks.get("A")).toBe(a);
    for (let i = 0; i < 11; i++) bookmarks.get("s" + i);
    for (const id of [null, undefined, "", "   ", "__draft__"]) bookmarks.get(id);
    expect(bookmarks.get("A")).toBe(a);
  });
  it.each([null, undefined, "", "   ", "__draft__"])("does not create entries for %s", (id) => {
    expect(new TraceBookmarks().get(id)).toBeUndefined();
  });
  it("cannot read a bookmark from a replaced manager", () => {
    const previous = new TraceBookmarks();
    const a = previous.get("same-id")!;
    a.current = point(5);
    const next = new TraceBookmarks();
    expect(next.get("same-id")).not.toBe(a);
    expect(next.get("same-id")!.current).toBeUndefined();
  });
});
