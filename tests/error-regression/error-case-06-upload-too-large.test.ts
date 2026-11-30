/**
 * Error case 06 — file upload over the limit.
 *
 * The composer must reject it locally with the size cap, and a server/proxy
 * 413 (including an HTML error page) must never be rendered as the error.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPLOAD_MAX_BYTES,
  formatUploadSize,
  parseErrorFromParts,
  uploadSizeError,
} from "../../packages/web/src/utils/api";

describe("error-case-06 upload too large", () => {
  it("rejects locally with the cap and maps a 413 HTML page to product copy", () => {
    const limit = 10 * 1024 * 1024;
    expect(uploadSizeError(limit, limit)).toBeNull();
    const local = uploadSizeError(limit + 1, limit);
    expect(local).toContain("文件太大");
    expect(local).toContain("超过上限");
    expect(local).toContain(formatUploadSize(limit));

    const html413 = parseErrorFromParts(
      413,
      "text/html",
      "<!DOCTYPE html><html><body><h1>413 Request Entity Too Large</h1><hr>nginx</body></html>",
    );
    expect(html413).toContain("文件太大");
    expect(html413).toContain(formatUploadSize(DEFAULT_UPLOAD_MAX_BYTES));
    expect(html413).not.toContain("<html");
    expect(html413).not.toContain("nginx");

    // Even a JSON 413 goes through the same friendly size copy.
    const json413 = parseErrorFromParts(413, "application/json", '{"error":"payload too large"}');
    expect(json413).toContain("文件太大");
    expect(json413).not.toContain("payload too large");
  });
});
