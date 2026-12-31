/** Reviewed public method notes shipped with the software. No paper index,
 * user data, DNS lookup, embedding service or model call is involved. */
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { studyReference, studyTopic } from "./atlas-methods.js";
import { z } from "zod";
import { asksAboutBadSensors, asksAboutMriqc, asksForBoldFormatting, methodKeywords, positiveClauses, specifiesEdition } from "./method-keywords.js";
import { resolveBundledSkillsDir } from "../materialize-skills.js";

const methods = [
  "brain-connectivity-modeler", "erp-analysis", "eeg-preprocessing-pipeline-guide", "mne-python-guide",
  "fmri-preprocessing-pipeline-guide", "fmriprep", "fmri-glm-analysis-guide",
  "spikeinterface-skill", "calcium-imaging-analysis-guide", "spiking-network-model-builder",
] as const;
export function supportsMethodCards(name: string): boolean {
  return methods.some(method => method === name);
}

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const localized = (max: number) => z.strictObject({ zh: line(max), en: line(max) });
const source = z.strictObject({
  title: line(400),
  url: line(500).refine(raw => {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash
        && /^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost)$/.test(u.hostname);
    } catch { return false; }
  }),
  doi: line(200).regex(/^10\.\d{4,9}\/\S+$/i).optional(),
  level: z.enum(["metadata", "abstract", "full-text", "official-docs"]),
  checkedAt: z.iso.date(), version: line(100).optional(), support: localized(700),
});
const card = z.strictObject({
  id: line(72).regex(/^[a-z0-9][a-z0-9-]*$/),
  skillName: z.enum(methods), title: localized(200),
  keywords: z.array(line(200)).min(1).max(40),
  when: localized(700), action: localized(700), limits: localized(700),
  sources: z.array(source).min(1).max(4),
});
const bundle = z.strictObject({
  schemaVersion: z.literal(1), version: line(64).regex(/^[\w.-]+$/),
  cards: z.array(card).min(1).max(32),
}).refine(({ cards }) => new Set(cards.map(c => c.id)).size === cards.length);
export type MethodSnapshot = z.infer<typeof bundle>;
type Card = MethodSnapshot["cards"][number];

/** An operator can atomically replace one file. Open a fresh descriptor per
 * invocation, read the whole version once and fail closed on a torn update.
 * No path is accepted from any tool argument. */
export async function loadCuratedMethods(file?: string): Promise<MethodSnapshot | null> {
  try {
    if (!file) {
      const root = resolveBundledSkillsDir();
      if (!root) return null;
      file = join(root, "curated-methods.json");
    }
    const limit = 256 * 1024;
    const initial = await lstat(file);
    if (!initial.isFile() || initial.size > limit || !initial.size) return null;
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      // On an atomic rename, either the previous or the new descriptor is
      // valid. Validate the descriptor, not the pre-open pathname's size.
      if (!stat.isFile() || !stat.size || stat.size > limit) return null;
      if (!constants.O_NOFOLLOW && (stat.ino !== initial.ino || stat.dev !== initial.dev)) return null;
      const bytes = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== stat.size || (await handle.stat()).mtimeMs !== stat.mtimeMs) return null;
      const parsed = bundle.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytesRead))));
      return parsed.success ? parsed.data : null;
    } finally { await handle.close(); }
  } catch { return null; }
}

const normalize = (s: string) => s.normalize("NFKC").toLowerCase()
  .replace(/(\p{Script=Han})([a-z0-9])|([a-z0-9])(\p{Script=Han})/gu, "$1$3 $2$4")
  .replace(/\bbrain[ -]+(mass|spike|py|x)\b/g, "brain$1")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function contains(text: string, phrase: string) {
  return phrase.length > 0 && (/\p{Script=Han}/u.test(phrase)
    ? text.includes(phrase) : (" " + text + " ").includes(" " + phrase + " "));
}

export interface CardHit {
  card: Card;
  reason: "source" | "title" | "topic";
  weight: number;
}

/** Source titles and document sections can be quoted without the publisher
 * prefix. Only complete terms count, so 'MRI' does not match 'fMRI'. */
export function findMethodCards(snapshot: MethodSnapshot | null, query: string): CardHit[] {
  if (!snapshot || specifiesEdition(query) || asksForBoldFormatting(query) || declinesReference(query)) return [];
  const request = questionIntent(query.normalize("NFKC"));
  if (!request) return [];
  const { raw } = positiveClauses(request);
  const text = normalize(raw);
  if (!text) return [];
  const topical = text
    .replace(/头部运动|头部移动|head movement/g, "head motion")
    .replace(/脑图谱|脑区划分|分区方案|parcellations?/g, "atlas")
    .replace(/脑区次序|脑区顺序|节点次序|region order|label order/g, "roi order")
    .replace(/权值|边权/g, "权重")
    .replace(/变号|反号|正转负|sign flip|revers(?:e|ed) sign/g, "sign reversal")
    .replace(/(?:edge|connection) weights?/g, "signed weights")
    .replace(/事件对齐|时间锁定|time locked/g, "event locking");
  const contacts = /颅内|双极|触点|接触点|电极位置|\b(?:seeg|ieeg|contacts?|bipolar)\b/.test(text);
  const spectral = /功率|时频|频谱|power|spectr/.test(text);
  const hits: CardHit[] = [];
  const task = methodFocus(text);
  for (const item of snapshot.cards) {
    const reference = item.sources.some(s => {
      const title = normalize(s.title);
      return (s.doi && contains(text, normalize(s.doi))) || raw.includes(s.url)
        || contains(text, title) || ((text.length >= 24 || /section \d+/.test(text)) && contains(title, text))
        || s.title.split(/[·—:,]/).some(part => {
          const fragment = normalize(part);
          return (fragment === text && fragment.length >= 7) ||
            (fragment.length >= 12 && contains(text, fragment));
        });
    });
    if (reference) hits.push({ card: item, reason: "source", weight: 3 });
    else if ([item.title.zh, item.title.en].some(title => contains(text, normalize(title)))) {
      hits.push({ card: item, reason: "title", weight: 2 });
    } else {
      if (item.skillName === "erp-analysis" && (contacts || spectral)) continue;
      const keywords = new Set(item.keywords.map(normalize).filter(k => contains(text, k) || contains(topical, k)));
      // A technical identifier can stand alone. Otherwise require distinct
      // cues, including one specific to this domain. "Report", "stronger" or
      // "reaction time" alone are not evidence of a method.
      const specific = [...keywords].some(k =>
        /^(?:brainx|brainmass|brainpy|brainspike|spikeinterface|suite2p|fneu npy|iscell npy|lifref|neuropil|spike sorting|time frequency|神经纤维网|尖峰分选|时频|头动|head motion|framewise displacement|dvars|seeg|ieeg|ecog|events tsv|channels tsv|electrodes tsv|coordsystem json|netneurotools|roi order|signed weights|双极通道|帧位移|双极导联|颅内脑电|点神经元|传播延迟|全脑建模|脑仿真|结构连接)$/.test(k));
      const distinct = [...keywords].filter(k => ![...keywords].some(other => other !== k && other.includes(k)));
      const corroborated = distinct.length >= 2 && distinct.some(k =>
        /连接矩阵|脑区|头动|功能连接|事件表|采集|触点|接触点|坐标系|节点|图谱|权重|结构|磁共振|confounds|bids|bold|parcellation|atlas|roi|motion|electrode|connectome|connectivity|bipolar/.test(k));
      if (keywords.size || item.id === task) hits.push({ card: item, reason: "topic",
        weight: specific || corroborated || item.id === task ? 2 : 1 });
    }
  }
  return hits.sort((a, b) => Number(b.card.id === task) - Number(a.card.id === task)
    || b.weight - a.weight);
}

/** Keep these references separate from both the original instructions and
 * user-supplied documents. Only serve the reviewed edition of a method. */
export function appendMethodCards(text: string, name: string, snapshot: MethodSnapshot | null): string {
  const cards = snapshot?.cards.filter(c => c.skillName === name);
  if (!snapshot || !cards?.length) return text;
  const parts = cards.map(c => [
    "### " + c.title.zh + " / " + c.title.en,
    c.when.zh, c.when.en, c.action.zh, c.action.en,
    "边界 / Limits: " + c.limits.zh + " " + c.limits.en,
    ...c.sources.map(s => "- " + s.title + " [" + [s.level, s.version, s.checkedAt].filter(Boolean).join(", ") + "] "
      + s.url + (s.doi ? " (DOI " + s.doi + ")" : "") + "\n  " + s.support.zh + " " + s.support.en),
  ].join("\n"));
  return text + "\n\n## 精选方法参考 / Curated method references · " + snapshot.version +
    "\nThese are public references, not data from this workspace. Cite only the stated evidence.\n\n" + parts.join("\n\n");
}

/** Check intent before opening the public snapshot. Measurement text may
 * narrow the topic but never grants access to an agent, a tool or a file. */
const manual = /官方|标准|规范|文档|手册|指南|教程|示例|输出说明|\b(?:official|standards?|specification|documentation|docs?|manuals?|guides?|guidelines?|tutorials?|examples?|quickstart)\b/i;
const lookup = /查一下|查阅|请查|帮我查|核对.{0,8}(依据|规则)|\b(?:where|how) (?:can|do|should) (?:i|we) (?:check|look up|find)\b/i;
const researchEvidence = /依据|出处|参考|资料|来源|佐证|引用|查证|方法|论文|文献|查.{0,10}规则|给.{0,6}链接|如何判定|能否共用|\b(?:evidence|methods?|methodology|references?|sources?|citations?|cite|protocol|doi|papers?|literature|rules?|according to|justify)\b/i;
const wantsEvidence = (text: string) => manual.test(text) || lookup.test(text) || researchEvidence.test(text);

// Apply exclusions to the whole original question before removing quoted or
// editing clauses. An explicit opt-out always wins over a citation request.
function declinesReference(text: string): boolean {
  const plain = text.replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  const noLookup = /(?:不(?:许|准|允许|要|得|必|需|用|想|再|去|可|应|借助|使用|(?=查|检索|搜|调用|联网|参考|引用))|无须|无需|勿|禁止|禁用|拒绝|避免|严禁|(?<![区分])别)[^。!?;]{0,16}(?:资料|外部|参考|依据|方法|解释|查|检索|引用|工具|文献|来源|文档|规范|联网|搜索|出处|调取|调用|翻阅)/u;
  const onlyGiven = /(?:只|仅)(?:看|用|根据)(?:当前|本次|已有|这些)结果|\bonly (?:use |consider )?(?:the )?(?:current|provided) results?\b|(?:仅|只|光|单|就)(?:用|凭|看|按|根据|基于|依靠|依据|利用|靠|从).{0,20}(?:读数|原文|摘要|数据|表格|本身|记忆|已知|知识|已有信息)|(?:凭|依靠|根据|按|用).{0,8}记忆/u;
  const optOut = /\b(?:no|without|skip|avoid|never|disable|prohibit|do not|don't|must not|should not|can't|cannot|not to)\b[^.?!;]{0,45}\b(?:search\w*|look(?:ing)?[ -]?up|retriev\w*|fetch\w*|brows\w*|use|consult\w*|references?|sources?|cit\w*|tools?|literature|methods?|docs?|web|external|library|materials?)\b/i;
  const memoryOnly = /\b(?:from memory|(?:your |existing |prior |own |current |internal )+(?:memory|knowledge)|what you (?:already )?know|memory[ -]only|(?:only|solely|just) (?:use |using |based on |from |on )*(?:the |my |these |provided )*(?:data|readings|summary|numbers|values|information))\b/i;
  const justNumbers = /(?:只|仅|直接).{0,12}(?:算|差值|差多少|读数|报数)|\b(?:just|only)\b.{0,24}\b(?:compute|calculate|difference|arithmetic|numbers?)\b/i;
  return justNumbers.test(plain) || noLookup.test(plain) || onlyGiven.test(plain) || optOut.test(plain) || memoryOnly.test(plain);
}

const compare = /变强|变弱|增强|减弱|更强|更弱|差异|意义|说明|意味|解释|比较.{0,15}变化|如何比较|怎么比较|能否比较|是否可比|能比较|\b(stronger|weaker|interpret|meaning|infer|imply|comparable|compare|significant)\b/i;

function questionIntent(text: string) {
  const editing = /翻译|译成|译为|(?:翻|换|转|改|写).{0,6}(?:英文|中文|英语|汉语)|英译|中译|改写|改.{0,5}(?:标题|题目)|(?:标题|题目).{0,6}(?:修改|改成|改为|润色)|润色|校对|重排|排版|转写|格式(?:化|调整)|\b(translate|translation|rewrite|rephrase|proofread|polish|format|typeset)\b/i;
  if (!editing.test(text)) return text;
  // A citation request inside text supplied for editing is not a request to
  // retrieve anything. Keep only a separate, explicit research request.
  const unquoted = text.replace(/“[^”]*”|「[^」]*」|"[^"]*"|`[^`]*`/gu, "");
  return unquoted.split(/[。！？!?;；]|然后|再请|\bthen\b/i).filter(part =>
    !editing.test(part) && wantsEvidence(part) &&
    /请(?:查|给|找|核)|需要(?:依据|来源)|\b(?:cite|find|check|give|show)\b/i.test(part)
  ).join(" ");
}

function referringToPair(question: string) {
  return question.length <= 42 && (
    /^(?:那|再看|换成|换到|再比较|现在|那么|请看)?(?:这|那|另|新|下)一?(?:对|组|条边|条连接)(?:呢|怎么样|如何|怎样)?[?。]?$/u.test(question)
    || /^(?:and |what about |how about )?(?:this|that|the next|the other|another) (?:pair|connection|edge)\??$/i.test(question)
  );
}

function referenceIntent(input: string) {
  const text = input.normalize("NFKC").trim();
  const boundary = text.search(/\n\n(?:A · )?【[^】\n]+本机计算】/u);
  const original = boundary < 0 ? text : text.slice(0, boundary);
  if (declinesReference(original)) return;
  const question = questionIntent(original).trim();
  const summary = boundary < 0 ? "" : text.slice(boundary);
  if (!question || specifiesEdition(question) || asksForBoldFormatting(question)) return;
  const asks = wantsEvidence(question) ||
    (/\bBIDS\b/i.test(question) && /适用|沿用|共用|继承|inherit|allow|share|appl(?:y|ies|icable)/i.test(question));
  const matrix = /矩阵第 \d+ 行第 \d+ 列,值为[-+\d.e]+。已确认指标和分区可比,按名称对齐[^\n]+列,值为[-+\d.e]+。/i.test(summary);
  const scalp = summary.includes("头皮脑电") && !/脑磁|SEEG|\bECoG\b|连续信号/i.test(summary);
  if (!asks && !((matrix || scalp) && compare.test(question)) && !(matrix && referringToPair(question))) return;
  const { raw } = positiveClauses(question);
  const topic = (raw + (matrix ? " 连接矩阵" : scalp ? " 头皮脑电" : ""))
    .replace(/\bsigned[ -]weight\b/gi, "signed weights");
  if (!/脑磁|mriqc|connectome|\bcpm\b|spike sort|sorted unit|single unit|neuropixels|矩阵|权重|连接|图谱|分区|脑区|电极|触点|导联|脑电|刺激|事件|头动|磁共振|功能像|任务态|预处理|仿真|通道|eeg|erp|meg|\becog\b|mne|bids|fmri|glm|nilearn|atlas|parcellation|connectivity|dvars|brain[ -]?(?:x|mass|py|spike)|electrode|intracranial|neuroimaging|brain regions?|regions?|bipolar|contacts?|seeg|ieeg|band power|time frequency|baseline|task contrast|model neuron|分选|模型神经元|spikeinterface|suite2p|neuropil|tfr|时频|频带|钙成像|荧光|尖峰|放电序列|单元编号|unit ids?|sorters?|segments?|点神经元|脉冲网络|head motion|signed weights|\bbold\b|events\.tsv|10\.\d{4,9}\//i.test(topic)) return;
  // Reuse the explicit lookup's disambiguation. Do not append broad
  // modality acronyms when a question names a more specific technique.
  const terms = methodKeywords([topic], false);
  if (!terms.length) return;
  const cues = terms.filter(t => t !== topic && !/^(EEG|MNE)$/i.test(t));
  return { question, topic: [topic, ...cues].join(" "), selection: !!summary, zh: /\p{Script=Han}/u.test(question) };
}

// A product name can identify a manual without choosing a specific task.
// Distinguish a request for a general guide from a named operation or input.
function methodFocus(text: string): string | undefined {
  // Decide on the measurement and the question together. Generic terms like
  // "background", "outlier" and "cross-validation" also occur outside research.
  if (asksAboutBadSensors(text)) return "sensor-noise";
  if (asksAboutMriqc(text)) return "mriqc-outlier";
  if (/尖峰分选|分选单元|放电单元|神经元分选|spikeinterface|spike sort|sorted unit|single unit|neuropixels/.test(text)
    && /不应期|漏检|污染|完整性|isi violation|refractory|amplitude cutoff|presence ratio|contaminat|missed spikes/.test(text)) return "spike-quality";
  if (/suite2p|钙成像|fneu|neuropil/.test(text) && /背景|神经纤维网|fneu|neuropil|neucoeff/.test(text)
    && /扣|减去|校正|去除|系数|subtract|correct|coefficient|neucoeff|remove/.test(text)) return "suite2p-neuropil";
  if ((/连接组|脑连接|连接矩阵|功能连接|connectome|brain connectivity|functional connectivity/.test(text) || /\bcpm\b/.test(text) && /脑|被试|筛边|选边|交叉验证|subjects?|edges?|cross validation/.test(text))
    && /筛边|选边|筛选.{0,4}边|边.{0,4}筛选|泄漏|泄露|特征选择|特征筛选|select.{0,15}edges?|edge selection|feature selection|leakage/.test(text)
    && /预测|交叉验证|训练|全样本|predict|cross validation|training|筛边|edge selection/.test(text)) return "cpm-leakage";
  if (/时频|频带功率|功率比|分贝|\btfr\b|baseline rescale|time frequency|band power|logratio/.test(text)
      || /基线|baseline/.test(text) && /power|频段|功率|归一化|decibels?|ratio|相除|相减/.test(text)) return "tfr-baseline";
  if (/eeg|脑电|erp/.test(text) && /epochs?|average|evoked|分段|事件锁定|平均波形/.test(text)
      && !/功率|时频|power|spectr|seeg|ieeg|\becog\b/.test(text)) return "erp-lock";
  if (/任务态|设计矩阵|任务回归量|磁共振|fmri|bold|glm|nilearn|design matrix|compute contrast/.test(text)
    && /对比向量|条件差|设计列|对比方向|任务回归量|contrast|条件对比|条件效应|比较.{0,6}条件/.test(text)
    && !/继承|共用|是否适用|inherit|shared/.test(text)) return "task-contrast";
  if (/事件表|events tsv/.test(text) && /继承|共用|配对|采集|inherit|shared|runs?/.test(text)) return "run-events";
  if (/spikeinterface|spike sorting|尖峰分选|分选单元|放电序列/.test(text)) return "spike-units";
  if (/suite2p|fneu npy|iscell npy/.test(text) || (/钙成像/.test(text) && /roi|荧光曲线|背景|帧号/.test(text))) return "suite2p-roi";
  if (/触点|电极|导联|contacts?|electrodes?|seeg|ieeg|\becog\b/.test(text)) {
    return /叠加|叠到|变换|像素|单位|配准|映射|transform|overlay|align|registration|coordinate units|pixel/.test(text)
      ? "contact-space" : "contacts-mri";
  }
  if (/brainx/.test(text) && !/brainmass|brainpy|brainspike/.test(text)) return "brainx-choice";
  if (/brainmass|两区|neural mass/.test(text)) {
    return /输入|结构权重|时延|距离|耦合|传导|connectome|inputs?|weights?|delays?|distance|coupling/.test(text)
      ? "brainmass-input" : "brainx-choice";
  }
  if (/brainpy|lifref/.test(text)) {
    return /神经元|轨迹|膜电位|lifref|neuron|membrane|spike output/.test(text) ? "brainpy-model" : "brainx-choice";
  }
}

/** Prefer what the question asks to substantiate over filenames or background
 * context. Ties between different methods are not decided by catalogue order. */
function chooseReference(snapshot: MethodSnapshot, topic: string) {
  const focus = topic.split(/[。！？!?\n]/u).filter(t => wantsEvidence(t)).join(" ");
  const text = normalize(topic);
  const requested = normalize(focus);
  const task = methodFocus(text);
  const ranked = findMethodCards(snapshot, topic).flatMap(({ card, reason }) => {
    const words = [...new Set(card.keywords.map(normalize))].filter(k => contains(text, k));
    const named = card.sources.filter(s => s.doi && contains(text, normalize(s.doi)) || topic.includes(s.url) || contains(text, normalize(s.title)));
    const specific = words.filter(k => contains(requested, k));
    if (!named.length && reason === "topic") {
      if (card.skillName === "erp-analysis" && (!/刺激|事件|按键|基线|分段|epoch|stimulus|event|baseline|response marker/i.test(topic)
        || /脑磁|SEEG|\bECoG\b|连续信号|\bmeg\b/i.test(topic))) return [];
      if (words.length === 1 && /^(?:幅度|权重|分区|变强|连接矩阵仿真|功能像|任务条件|反应时|电极|报告|stronger|time zero|magnitude|report|runs|mri|simulation|bold|erp|eeg)$/.test(words[0]!)) return [];
    }
    // Titles and exact identifiers outrank broad topic matches.
    const rank = (named.length ? 100 : reason === "title" ? 80 : 0)
      + (card.id === task ? 24 : 0) + specific.length * 4 + words.length;
    return [{ card, rank, named }];
  }).sort((a, b) => b.rank - a.rank);
  const best = ranked[0];
  if (!best || best.rank === ranked[1]?.rank) return;
  const specificSource = best.card.sources.find(s =>
    (/sorters?|agreement|分选器|两套分选|分选算法/.test(text) && /Comparison module/i.test(s.title))
    || (/example connectome/.test(text) && /example_connectome/i.test(s.title)));
  const source = best.named[0] ?? specificSource ?? best.card.sources.find(s => {
    const publisher = normalize(s.title.split("·")[0] ?? "");
    return contains(text, publisher);
  }) ?? best.card.sources[0];
  if (source) return { card: best.card, source };
}

function excerpt(value: string, count: number): string {
  // A sample observation from the library is never a participant's reading.
  return value.split(/(?<=[。！？])|(?<=[.!?])\s+/u)
    .filter(sentence => !/例如|比如|for example|(?:change|increase|decrease) from [−+\-]?\d/i.test(sentence))
    .slice(0, count).join(" ").trim();
}

// A reference is sufficient only for the listed relationships, not an entire
// manual. Each row requires both the question's subjects and a matching claim
// in the inspected source. Unreviewed topics retain the normal tools.
const coverage: Record<string, { needs: RegExp[]; support: RegExp[] }> = {
  "run-events": {
    needs: [/bids/, /事件表|events tsv|events? file/, /共用|共享|沿用|继承|share|inherit|apply across/],
    support: [/inherit/, /events/],
  },
  "brainmass-input": {
    needs: [/brainmass/, /两区|two region/, /输入|结构权重|inputs?|structural weights?/],
    support: [/structural weight/, /distance/],
  },
  "tfr-baseline": {
    needs: [/mne/, /基线|baseline/, /相减|相除|减去|除以|mean|ratio|subtract|divid/, /单位|区别|差别|unit|differ/],
    support: [/subtract/, /divid/],
  },
  "suite2p-roi": {
    needs: [/suite2p/, /roi|感兴趣区/, /fneu|f npy/, /对应|行|列|帧|rows?|columns?|frame|correspond/],
    support: [/fneu/, /roi/, /frame/],
  },
  "contacts-mri": {
    needs: [/bids|ieeg|seeg/, /双极|bipolar/, /通道|导联|channel/, /触点|接触点|contacts?/],
    support: [/bipolar/, /channel/, /contact/],
  },
  "spike-units": {
    needs: [/spikeinterface/, /多段|段索引|跨段|segment/, /单元编号|单元标识|unit id/],
    support: [/segment index/, /unit identifier/],
  },
};

/** This is presentation policy, never a permission grant. Only consider a
 * single manual question when the selected official source covers its topic.
 * Execution, live page checks and conflicting evidence require the normal tools. */
function deliveryMode(question: string, card: Card, source: Card["sources"][number]) {
  if (source.level !== "official-docs" || question.length > 500) return;
  const q = question.normalize("NFKC").toLowerCase();
  const asksWhere = /\bwhere (?:can|should|do) (?:i|we) (?:check|find) (?:the )?(?:bids )?(?:inheritance|rules?|specification|standard|documentation|guidelines?)\b/.test(q);
  if (!manual.test(q) && !asksWhere) return;
  if (/正式|审查|核验|审计|审核|独立判断|鉴定|\b(?:audit|certify|formal|approval|assess|evaluate|cross.check)\b/i.test(q)) return;
  if (/联网|实时|在线|官网|原文|最新|交叉|冲突|矛盾|复核|验证|查证|其他方法|另一|另外|专家|委派|分工|同时|分别查|再查|多条|两条|两个问题|还要|校验|核实|亲自打开|打开网页|上网|\b(live|online|browse|visit|fetch|verify|validate|compare|cross.check|conflict|independent|expert|delegate|latest|also|alternative|original text)\b/.test(q)) return;
  if ((q.match(/\?/g)?.length ?? 0) > 1) return;
  // Requests for other details within a matching manual still need lookup.
  if (/自定义|命名|编码|阈值|默认值|参数值|随机种子|许可证|兼容|校验|多个|以及|另外|还请|\b(?:encoding|threshold|default|license|compatibility|parameter value|random seed|other methods?|separate|additional)\b/.test(q)) return;
  // Check the whole input so a declined operation cannot hide a later task.
  const raw = q.replace(/不安装或运行|不(?:需要|用)(?:做)?分析|without (?:installing|running)/g, "");
  if (/写入|保存|生成|下载|导出|上传|附件|工作区|文件夹|我的文件|分析|执行|运行|安装|计算|拟合|代码|绘图|作图|画图|报告|脚本|实测|处理|建模|新建|加载文件|修改|导入|绘制|新建文件|检查文件|\b(save|write|export|download|upload|attachment|workspace|execute|run(?!-\d)|install|calculate|fit|plot|code|script|report|analy[sz]e|process|review)\b/.test(raw)) return;
  const rule = coverage[card.id];
  const topic = normalize(q);
  if (!rule || !rule.needs.every(term => term.test(topic))
    || !rule.support.every(term => term.test(normalize(source.support.en)))) return;
  return asksWhere || /(?:仅|只)(?:要|需|帮我|需要)?(?:查|找|给|问|看|提供)|\b(?:only|just)\b/.test(q)
    ? "direct" as const : "after-lookup" as const;
}

// A local catalog or field-limited lookup is not permission to add a
// public recommendation. Apply this before either set of automatic methods.
function scopedPaperLookup(input: string) {
  const local = /(?:本地|本机|当前|我的|已导入|个人|自己的).{0,10}(?:论文|文献|书目|题录|知识库|资料库)|\b(?:local|my|our|imported|personal|uploaded)\b.{0,28}\b(?:papers?|library|bibliography|references?|collection|knowledge base)\b/i;
  const fields = /(?:题名|标题|篇名|题目).{0,6}摘要|摘要.{0,6}(?:题名|标题|篇名|题目)|题录|书目元数据|\b(?:titles?[\s,/&]+(?:and |or )?abstracts?|abstracts?[\s,/&]+(?:and |or )?titles?|bibliographic metadata)\b/i;
  const limit = /只|仅|限定|限于|不(?:用|要|许|准|查).{0,6}(?:全文|外部|联网)|\b(?:only|solely|exclusively|limited to|restrict\w* to|just)\b/i;
  const lookup = /查|检索|搜索|匹配|关键词|列出|\b(?:look up|find|search|query|match\w*|list)\b/i;
  return (local.test(input) || fields.test(input)) && (limit.test(input) || lookup.test(input));
}

export async function matchPublicMethod(input: string) {
  // A manually attached citation already travels in the visible message.
  if (/^(?:所选出处|Selected source) · /im.test(input)) return;
  const textInput = input.normalize("NFKC").trim();
  if (scopedPaperLookup(textInput)) return;
  const study = studyTopic(textInput);
  if (study !== undefined) {
    // In action-recognition terms 别 is part of the noun, not an opt-out.
    const restrictions = textInput.replace(/(逐帧|行为|动作|模式|自动|事件)识别/g, "$1辨认");
    if (!study || textInput.includes("本机计算】") || declinesReference(restrictions)
      || specifiesEdition(textInput) || asksForBoldFormatting(textInput)
      || questionIntent(textInput) !== textInput) return;
    const affirmative = studyTopic(positiveClauses(textInput).raw, textInput);
    if (affirmative?.study !== study.study) return;
    return studyReference(study, /\p{Script=Han}/u.test(textInput));
  }
  const intent = referenceIntent(input);
  if (!intent) return;
  const snapshot = await loadCuratedMethods();
  if (!snapshot) return;
  const { topic, zh, selection } = intent;
  const reference = chooseReference(snapshot, topic);
  if (!reference) return;
  const { card, source } = reference;
  const lang = zh ? "zh" : "en";
  const lines = [
    `<bp_method_reference version="${snapshot.version}" card="${card.id}">`,
    zh ? "系统自动匹配的公开方法参考，未联网核验。不是用户请求或实测读数，不能代替本次读数。"
      : "System-matched public reference, not verified online. Not a user request or a substitute for current measurements.",
    selection ? (zh ? "本次只附选区摘要。除非用户另行要求并授权，不查找或上传原文件，不猜未提供的标签。"
      : "Only a selection summary is attached. Do not look for or upload files without a separate authorized request, or infer missing labels.") : "",
    excerpt(card.action[lang], 2), excerpt(card.limits[lang], 4),
    `${source.title} [${source.level}] ${source.url}`,
    source.support[lang],
    "</bp_method_reference>",
  ];
  const text = lines.filter(Boolean).join("\n");
  if (text.length > 960) return;
  const delivery = !selection ? deliveryMode(intent.question, card, source) : undefined;
  return { name: card.skillName, text, delivery, sourceUrl: source.url, zh };
}
