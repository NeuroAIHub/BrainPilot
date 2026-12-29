import type { AtlasCitation } from "./atlasCitationState";

export type Locator = NonNullable<AtlasCitation["source"]> & { length: number };

// These fields describe an already verified slice of an actual confirmation.
// Never discover a citation by searching an arbitrary question for a pattern.
const clean = (s: string) => !!s && s.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(s);
export function restoreCard(text: string, location: Locator): AtlasCitation | undefined {
  const { id, zh, vertex, length } = location;
  if (!Number.isInteger(length) || length !== text.length || length < 1 || length > 4096 ||
      typeof zh !== "boolean" || typeof id !== "string" || !/^(?:\d{1,8}|(?:ns|ref)-[a-z0-9-]{1,40})$/.test(id)) return;
  const lines = text.split("\n");
  if (!lines.every(clean)) return;
  const heading = lines[0];
  const prefix = zh ? "公开脑图｜" : "Public map · ";
  if (!heading.startsWith(prefix)) return;

  const atlas = heading.lastIndexOf(" · Brain Atlas #" + id + " (");
  const nv = heading.lastIndexOf(" · NeuroVault " + id);
  const link = heading.lastIndexOf(" · https://");
  const isMap = atlas > 0 ? heading.endsWith("(NeuroVault " + id + ")") :
    nv > 0 && heading.endsWith(" · NeuroVault " + id);
  const end = atlas > 0 ? atlas : nv > 0 ? nv : link > 0 ? heading.lastIndexOf(" · ", link - 1) : -1;
  if (end <= prefix.length || (link >= 0) !== id.includes("-")) return;
  const title = heading.slice(prefix.length, end);
  if (atlas > 0 && !heading.endsWith(isMap ? "(NeuroVault " + id + ")" : zh ? "(仅题录)" : "(Citation only)")) return;
  if (nv > 0 && (heading.slice(nv + 3) !== "NeuroVault " + id + (isMap ? "" : zh ? "（仅出处）" : " (citation only)") ||
      !lines.includes("https://neurovault.org/images/" + id + "/"))) return;
  if (id.startsWith("ns-") && !heading.endsWith("https://neurosynth.org/analyses/terms/" + id.slice(3) + "/")) return;
  const tr = (cn: string, en: string) => zh ? cn : en;
  const point = lines.findIndex(line => line.startsWith("fsaverage5 · "));
  let detail = isMap ? "NeuroVault " + id : tr("仅出处", "Citation only");
  if (vertex === null) {
    if (point >= 0) return;
  } else {
    if (!isMap || !Number.isSafeInteger(vertex) || vertex < 0 || vertex >= 20484 || point < 1) return;
    const side = vertex < 10242 ? tr("左半球", "Left") : tr("右半球", "Right");
    const start = "fsaverage5 · " + side + tr("顶点 ", " vertex ") + vertex % 10242 + tr("（从 0 起）", " (zero-based)") + " · ";
    if (!lines[point].startsWith(start)) return;
    const reading = lines[point].slice(start.length);
    const network = lines[point + 1] ?? "";
    const boundary = " · Schaefer 2018 · DOI 10.1093/cercor/bhx179";
    if (!network.endsWith(boundary + tr("（功能参照，不代表激活）", " (functional reference, not activation)"))) return;
    const label = network.slice(0, network.indexOf(boundary)).split(" · 7Networks_")[0];
    if (!label) return;
    const missing = reading.endsWith(tr(" · 这里没有可用读数", " · No reading here"));
    const suffix = tr("（表面近似值）", " (surface estimate)");
    if (!missing && !reading.endsWith(suffix)) return;
    const value = missing ? tr("无读数", "No reading") : reading.slice(0, -suffix.length);
    const [unit, measured] = value.split(" ≈ ");
    if (measured !== undefined && !Number.isFinite(Number(measured))) return;
    detail = [side, label, measured === undefined ? value : unit + " ≈ " + Number(Number(measured).toPrecision(4))].join(" · ");
  }
  if (id === "787866") detail += tr(" · 来源标注有分歧", " · Source labels differ");
  return { text, title, detail, source: { id, zh, vertex } };
}
