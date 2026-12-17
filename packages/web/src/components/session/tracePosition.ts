export interface TracePosition {
  selectedNodeId: string;
  direction: "LR" | "TB";
  zoom: number;
  scrollLeft: number;
  scrollTop: number;
}

export interface TraceBookmark {
  current?: TracePosition;
}

export class TraceBookmarks {
  private readonly map = new Map<string, TraceBookmark>();
  get(id: string | null | undefined): TraceBookmark | undefined {
    if (!id?.trim() || id === "__draft__") return undefined;
    const bookmark = this.map.get(id) ?? {};
    this.map.delete(id);
    this.map.set(id, bookmark);
    if (this.map.size > 12) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    return bookmark;
  }
}
