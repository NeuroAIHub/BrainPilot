/** In-memory checks only. Never return a measurement, label or filename in
 * generated context. Same channel alone says nothing about recording identity. */
export type SelectionScope = "current" | "pair" | "ambiguous";

export function selectionScope(request: string): SelectionScope {
  if (/只(?:写|看|记录|整理|保留|用).{0,8}(?:本次|这次|当前)|不要.{0,6}(?:上次|前次)|\bonly (?:the )?(?:current|latest|second)\b/i.test(request)) return "current";
  if (!/(两次|两组选段|各次|前后两次|上次.{0,5}(?:本次|这次)|\b(?:both|two) (?:selections|events|segments)\b)/i.test(request)) return "current";
  return /同一(?:份|条|个|次)?.{0,12}(记录|信号|数据|文件|波形)|同一份.{0,15}(?:时刻|事件)|\bsame (?:recording|file|signal)\b/i.test(request)
    && !/不同记录|另一个文件|不确定|不清楚|不同文件|另一份|不同被试|不同人|different (?:recording|file)/i.test(request)
    ? "pair" : "ambiguous";
}

interface Pair {
  request: string;
  event: string;
  channel: string;
  rate: string;
  unit: string;
  before: number;
  after: number;
  samples: { before?: string; after?: string };
}

const sampleRange = /\[\s*(\d+)\s*,\s*(\d+)\s*\)/;
function sampleKey(text: string) {
  const match = sampleRange.exec(text);
  return match && Number(match[1]) < Number(match[2]) ? match[0].replace(/\s/g, "") : undefined;
}

// Only accept a complete local before/after pair in the existing reader's
// format. Never interpret a pair of windows as two separate selections.
function parsePair(text: string): Pair | undefined {
  const [request, ...rest] = text.normalize("NFKC").split("\n\nA · 【本地文件 · 本机计算】");
  if (!request || rest.length !== 1) return;
  const lines = rest[0]!.split("\n");
  const readings = lines.slice(0, 2).map(line =>
    line.match(/头皮脑电第 (\d+) 通道,起点(前|后)[^\n]+?峰峰值 ([\d.eE+-]+) (μV|mV|V|nV)(?:,|。)/));
  const [a,b] = readings;
  const clock = lines[2]?.match(/同一条本机记录、同一通道,事件 #(\d+) 起点 [\d.]+ 秒,采样率 ([\d.]+) Hz/);
  if (!a || !b || !clock || lines.length !== 3 || !lines[1]?.startsWith("B · 【本地文件 · 本机计算】")
    || a[1] !== b[1] || a[2] !== "前" || b[2] !== "后" || a[4] !== b[4]) return;
  const before=Number(a[3]), after=Number(b[3]);
  if (![before,after].every(v => Number.isFinite(v) && v >= 0)) return;
  const samples = { before: sampleKey(lines[0]!), after: sampleKey(lines[1]!) };
  return {request, channel:a[1]!, event:clock[1]!, rate:clock[2]!, unit:a[4]!, before, after, samples};
}

type Status = "missing" | "unconfirmed" | "covered";
export type Coverage = { kind: "ask" } | { kind: "check"; status: (body: string) => Status; narrowTitle: (body: string) => boolean };

const numberPattern = /[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi;
const eventPattern = /(?:(?:事件|event)\s*#?\s*|#)(\d+)/i;
const unitPattern = /(?<![a-zμ])(?:μ|u|m|n)?V\b/gi;
const normalizeUnit = (value: string) => value.toLowerCase().replace(/^u/, "μ");

function identifies(line: string, pair: Pair, other: Pair) {
  const label = line.toLowerCase();
  // Labels must be present in the sent questions. An ID cannot override
  // an explicit conflicting label. Do not guess a label from a channel.
  const labels = label.match(/[\p{Script=Han}]{2,}|[a-z]{3,}/gu) ?? [];
  const unique = (a: Pair, b: Pair) => labels.some(t =>
    a.request.toLowerCase().includes(t) && !b.request.toLowerCase().includes(t));
  const ids = [...line.matchAll(new RegExp(eventPattern, "gi"))];
  if (ids.length > 1) return false;
  const id = ids[0]?.[1];
  return (!id || id === pair.event) && !unique(other, pair) && (id === pair.event || unique(pair, other));
}

// A title is a separate editorial check. Use only names that also occur in
// the submitted event rows and distinguish the two confirmed requests.
function narrowTitle(body: string, pairs: Pair[]) {
  if (body.length > 64 * 1024) return false;
  const plain = body.normalize("NFKC").toLowerCase().replace(/[*_`]/g, "");
  const title = plain.match(/^#\s+(.+)$/m)?.[1];
  if (!title) return false;
  const ids = new Set([...title.matchAll(new RegExp(eventPattern, "gi"))].map(m => m[1]));
  const labels: string[] = [];
  let event = -1;
  for (const line of plain.split(/\r?\n/)) {
    if (!line.includes("|")) { event = -1; continue; }
    const cells = cellsOf(line);
    const column = cells.findIndex(v => eventHeader.test(v));
    if (column >= 0) event = column;
    else if (event >= 0) labels.push(...(cells[event]?.match(/[\p{Script=Han}]{2,}|[a-z]{3,}/gu) ?? []));
  }
  return pairs.filter((p,i) => ids.has(p.event) || labels.some(label =>
    title.includes(label) && p.request.toLowerCase().includes(label) &&
    !pairs[1-i]!.request.toLowerCase().includes(label))).length === 1;
}

const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(v => v.trim());
const separator = (cells: string[]) => cells.every(v => /^:?-+:?$/.test(v));
const isChange = (v: string) => /变化|差值|后减前|delta|change|difference|Δ/i.test(v);
const eventHeader = /^(?:事件|条件|时间零点|event|condition|id)(?:\s*(?:编号|ID|#))?$/i;
const sideHeader = /^(?:选段|时?窗(?:口)?|阶段|window|phase|segment|period)$/i;
const samplesHeader = /(?:样点|采样点|样本)(?:区间|范围|索引|下标)|^(?:样点|采样点|samples?)$|samples? (?:range|interval|indices)/i;
const peak = /峰峰值|峰峰幅|peak[ -]to[ -]peak|p2p/i;
const reverse = /前减(?:起点)?后|before\s*-\s*after|\bA\s*-\s*B\b/i;
function matchesDelta(value: number, owner: Pair) {
  const delta = owner.after - owner.before;
  return Number.isFinite(value) && Math.abs(value - delta) <= Number.EPSILON * Math.max(1, Math.abs(delta)) * 8;
}

// The longer layout has one row per window and a separate table of
// signed peak-to-peak changes. Never join them by position or by value.
function splitTables(lines: string[], pairs: Pair[]): Status | undefined {
  type Part = "before" | "after" | "delta";
  const seen = new Map<Pair, Set<Part>>();
  let table: { event: number; side: number; value: number; width: number; unit: boolean; samples: number } | undefined;
  let found = false;
  let wide = false;
  let reversed = false;
  const sharedUnit = lines.some(v => !v.includes("|") && /(?:单位|units?)\s*(?:统一)?(?:为|是|[:=])?\s*(?:μ|u|m|n)?V\b/i.test(v));
  for (const line of lines) {
    if (!line.includes("|")) {
      if (line.startsWith("#") && reverse.test(line)) reversed = true;
      table = undefined;
      continue;
    }
    const cells = cellsOf(line);
    if (separator(cells)) continue;
    const event = cells.findIndex(v => eventHeader.test(v));
    const side = cells.findIndex(v => sideHeader.test(v));
    if (event >= 0 && cells.some(isChange) && cells.some(v => !isChange(v) &&
        (/前|before|pre\b/i.test(v) || (peak.test(v) && /\bA\b/i.test(v))))) {
      wide = true;
      table = undefined;
      continue;
    }
    const columns = cells.flatMap((v,i) => peak.test(v) && !/RMS|相对|relative|%/i.test(v) ? [i] : []);
    if (event >= 0 && (side >= 0 || columns.some(i => isChange(cells[i]!)))) {
      const value = columns[0];
      if (columns.length !== 1 || value === undefined || reverse.test(line) ||
          cells.filter(v => eventHeader.test(v)).length !== 1 ||
          cells.filter(v => sideHeader.test(v)).length > 1 ||
          (side >= 0) === isChange(cells[value]!)) return "unconfirmed";
      const samples = cells.findIndex(v => samplesHeader.test(v));
      if (samples >= 0 && (side < 0 || cells.filter(v => samplesHeader.test(v)).length !== 1)) return "unconfirmed";
      table = { event, side, value, samples, width: cells.length, unit: sharedUnit || !!cells[value]!.match(unitPattern) };
      found = true;
      continue;
    }
    if (!table) continue;
    if (cells.length !== table.width) return "unconfirmed";
    const label = cells[table.event]!;
    const owners = pairs.filter((p,i) => identifies(label,p,pairs[1-i]!));
    if (owners.length !== 1) return "unconfirmed";
    const owner = owners[0]!;
    let part: Part = "delta";
    if (table.side >= 0) {
      const text = cells[table.side]!;
      const before = /前|\b(?:pre|before)\b/i.test(text);
      const after = /后|\b(?:post|after)\b/i.test(text);
      if (before === after || (before ? /\bB\b/i : /\bA\b/i).test(text)) return "unconfirmed";
      part = before ? "before" : "after";
      if (table.samples >= 0) {
        const interval = cells[table.samples]!.replace(/\s/g, "");
        if (interval !== owner.samples[part]) return "unconfirmed";
      }
    }
    const parts = seen.get(owner) ?? new Set<Part>();
    if (parts.has(part)) return "unconfirmed";
    if (!table.unit && !cells[table.value]!.match(unitPattern)) return "unconfirmed";
    const raw = cells[table.value]!.replace(unitPattern, "").trim();
    const measurement = raw.match(/^([+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s*\(\s*(\d+(?:\.\d+)?)\s*(?:→|->)\s*(\d+(?:\.\d+)?)\s*\))?$/i);
    if (!measurement) return "unconfirmed";
    const value = Number(measurement[1]);
    if (part === "delta" ? !matchesDelta(value, owner) : value !== owner[part]) return "unconfirmed";
    if (measurement[2] && (part !== "delta" || Number(measurement[2]) !== owner.before ||
        Number(measurement[3]) !== owner.after)) return "unconfirmed";
    parts.add(part);
    seen.set(owner,parts);
  }
  if (!found) return;
  return !reversed && !wide && pairs.every(p => seen.get(p)?.size === 3) ? "covered" : "unconfirmed";
}

// The source summary defines A as before and B as after. Use only the
// corresponding event and metric columns, never an adjacent RMS or ratio.
const otherMetric = /RMS|均方根|比值|相对|ratio|relative|%|\//i;
const forward = /\bB\s*-\s*A\b|后减(?:起点)?前|after\s*-\s*before/i;
function pairedWindows(lines: string[], pairs: Pair[]): Status | undefined {
  const peaks = new Set<Pair>();
  const ranges = new Set<Pair>();
  let heading = "";
  let table: { event: number; a: number; b: number; delta: number; headers: string[] } | undefined;
  let hasRanges = false;
  let hasPeaks = false;
  for (const line of lines) {
    if (!line.includes("|")) {
      if (line.startsWith("#")) heading = line;
      table = undefined;
      continue;
    }
    const cells = cellsOf(line);
    if (separator(cells)) continue;
    const event = cells.findIndex(v => eventHeader.test(v));
    if (event >= 0) {
      table = undefined;
      const values = cells.map(v => isChange(v) || forward.test(v) || reverse.test(v) ? "" : v);
      if (values.some(v => otherMetric.test(v) && peak.test(v))) return "unconfirmed";
      const a = values.findIndex(v => /\bA\b/i.test(v) && !otherMetric.test(v));
      const b = values.findIndex(v => /\bB\b/i.test(v) && !otherMetric.test(v));
      if (a < 0 && b < 0) continue;
      if (a < 0 || b < 0 || a === b || cells.filter(v => eventHeader.test(v)).length !== 1 ||
          /后|\bafter\b/i.test(cells[a]!) || /前|\bbefore\b/i.test(cells[b]!)) return "unconfirmed";
      let delta = -1;
      if (values.some(v => peak.test(v))) {
        if (!peak.test(values[a]!) || !peak.test(values[b]!) ||
            values.filter(v => peak.test(v)).length !== 2 || reverse.test(line)) return "unconfirmed";
        delta = cells.findIndex(v => forward.test(v) && !otherMetric.test(v));
        if (delta < 0 || cells.filter(v => forward.test(v)).length !== 1) return "unconfirmed";
        hasPeaks = true;
      } else if (cells.some(v => /样点|采样点|samples?|起点前|起点后/i.test(v))) {
        hasRanges = true;
      } else continue;
      table = { event, a, b, delta, headers: cells };
      continue;
    }
    if (!table) continue;
    const {event: key, a, b, delta, headers} = table;
    if (cells.length !== headers.length) return "unconfirmed";
    const owners = pairs.filter((p,i) => identifies(cells[key]!, p, pairs[1-i]!));
    const owner = owners[0];
    const found = delta < 0 ? ranges : peaks;
    if (!owner || owners.length !== 1 || found.has(owner)) return "unconfirmed";
    if (delta < 0) {
      const interval = (i: number) => cells[i]!.split("=")[0]!.replace(/\s/g, "");
      if (interval(a) !== owner.samples.before || interval(b) !== owner.samples.after) return "unconfirmed";
    } else {
      const measurement = (i: number) => {
        const value = cells[i]!;
        if (!value.match(unitPattern) && !headers[i]!.match(unitPattern) &&
            !(peak.test(heading) && heading.match(unitPattern))) return NaN;
        const raw = value.replace(unitPattern, "").trim();
        return raw.match(numberPattern)?.[0] === raw ? Number(raw) : NaN;
      };
      if (measurement(a) !== owner.before || measurement(b) !== owner.after ||
          !matchesDelta(measurement(delta), owner)) return "unconfirmed";
    }
    found.add(owner);
  }
  if (hasRanges && ranges.size !== pairs.length) return "unconfirmed";
  if (hasPeaks) return peaks.size === pairs.length ? "covered" : "unconfirmed";
}

function checkRows(body: string, pairs: Pair[]): Status {
  if (body.length > 64 * 1024) return "unconfirmed";
  const plain = body.normalize("NFKC").replace(/−/g, "-").replace(/[*_`]/g, "");
  const units = new Set(plain.match(unitPattern)?.map(normalizeUnit));
  if (units.size !== 1 || !units.has(normalizeUnit(pairs[0]!.unit))) return "unconfirmed";
  const lines = plain.split(/\r?\n/);
  const paired = pairedWindows(lines, pairs);
  if (paired === "unconfirmed") return paired;
  const split = splitTables(lines, pairs);
  if (split) return paired ? "unconfirmed" : split;
  if (paired) return paired;
  const seen = new Set<Pair>();
  let rows = 0;
  let columns: number[] = [];
  for (const line of lines) {
    if (!line.includes("|")) { columns = []; continue; }
    const cells = cellsOf(line);
    const change = cells.findIndex(isChange);
    if (change >= 0 && cells.length >= 4) {
      if (cells.some(v => /RMS|均方根/i.test(v))) { columns = []; continue; }
      if (cells.some(v => samplesHeader.test(v))) return "unconfirmed";
      const before = cells.findIndex((v, i) => i !== change && /前|before|pre\b/i.test(v));
      const after = cells.findIndex((v, i) => i !== change && /后|after|post\b/i.test(v));
      columns = before >= 0 && after >= 0 && before !== after && !/前减后|before\s*-\s*after/i.test(cells[change]!)
        ? [before, after, change] : [];
      continue;
    }
    if (!columns.length || separator(cells)) continue;
    rows++;
    const label = cells.filter((_, i) => !columns.includes(i)).join(" ");
    const owners = pairs.filter((p, i) => identifies(label, p, pairs[1-i]!));
    if (!owners.length) continue;
    const owner = owners[0]!;
    if (owners.length > 1 || seen.has(owner)) return "unconfirmed";
    const values = columns.map(index => {
      const numbers = cells[index]?.match(numberPattern);
      return numbers?.length === 1 ? Number(numbers[0]) : NaN;
    });
    if (values[0] !== owner.before || values[1] !== owner.after ||
        !matchesDelta(values[2]!, owner)) return "unconfirmed";
    seen.add(owner);
  }
  if (seen.size === pairs.length && rows === pairs.length) return "covered";
  if (seen.size === 1 && rows === 1) return "missing";
  // An explicit event with no mention of its counterpart is a clear gap.
  // Free prose and unconventional tables require a manual check instead.
  const ids = new Set([...plain.matchAll(new RegExp(eventPattern, "gi"))].map(m => m[1]));
  const absent = pairs.find(p => !ids.has(p.event));
  if (ids.size === 1 && absent && pairs.some(p => ids.has(p.event))) {
    const values = plain.match(numberPattern)?.map(Number) ?? [];
    if (!values.includes(absent.before) || !values.includes(absent.after)) return "missing";
  }
  return "unconfirmed";
}

export function expectedCoverage(current: string, prior?: string): Coverage {
  const first = prior && parsePair(prior);
  const last = parsePair(current);
  if (!first || !last || first.channel !== last.channel || first.rate !== last.rate ||
    first.unit !== last.unit || first.event === last.event) return { kind: "ask" };
  const pairs = [first, last];
  return {kind: "check", status: body => checkRows(body, pairs), narrowTitle: body => narrowTitle(body, pairs)};
}
