/** The six opt-in study cues use a method and a second domain-specific signal.
 * Never rank browser results or treat a bibliography match as evidence. */
const cues = [
  ["decoding", "neural-decoding-analysis",
    /脑电|神经解码|\b(?:eeg|neural decoding)\b/i,
    /跨人|换人|新(?:的)?(?:被试|参与者)|跨被试|按人|整人留出|被试泄漏|\b(?:loso|(?:new|unseen|across|by|cross)[ -](?:participants?|subjects?|people)|subject leakage)\b/i],
  ["behavior", "deeplabcut",
    /理毛|梳毛|小鼠行为|\b(?:grooming|mouse behaviou?r)\b/i,
    /间隔|帧|停顿|缺口|片段|事件|\b(?:gaps?|frames?|bouts?|interruptions?)\b/i],
  ["cognition", "bayesian-cognitive-model-builder",
    /赢留输换|赢留输转|奖励反馈|上(?:一)?轮奖励|\b(?:wsls|win[ -]stay|lose[ -]shift|previous reward)\b/i,
    /选择|预测|重复|输换|\b(?:choices?|repeat|prediction|predict\w*|lose[ -]shift)\b/i],
  ["alignment", "neural-population-analysis-guide",
    /表征(?:相似|距离|对齐)|差异矩阵|\b(?:rdms?|representational similarity|dissimilarity matri(?:x|ces))\b/i,
    /模型|层|刺激|脑信号|对齐|\b(?:models?|layers?|stimuli|brain|align\w*)\b/i],
  ["learning", "spiking-network-model-builder",
    /赫布|赫伯|\b(?:hebb(?:ian)?|oja)\b/i,
    /更新|权重|局部学习|可塑性|\b(?:updates?|weights?|plasticity|local learning)\b/i],
  ["connectome", "brain-connectivity-modeler",
    /全局效率|网络效率|\b(?:global|network) efficiency\b/i,
    /脑网络|连接组|断边|移除|去掉|断开|不可达|最短路|\b(?:connectomes?|brain networks?|edges?|shortest paths?|disconnected)\b/i],
] as const;

const evidence = /依据|出处|参考|来源|佐证|引用|查证|查.{0,4}方法|方法.{0,5}(?:论文|文献)|\b(?:evidence|references?|sources?|citations?|cite|according to|justify)\b/i;
const bibliography = /题录|书目|篇名|论文标题|元数据|作者是谁|哪一年|\b(?:pmid|doi|metadata|bibliograph\w*|paper title|year of publication)\b/i;
const conflict = /事件相关电位|事件锁定|财务|采购|排版|字体|加粗|\b(?:erp|bold|accounting|formatting|typography|font|business software)\b/i;
export function studyTopic(text: string, request = text) {
  const matches = cues.filter(([, , topic, task]) => topic.test(text) && task.test(text));
  if (!matches.length) return;
  // null means the request is ambiguous. Do not fall through to generic EEG.
  if (matches.length !== 1 || conflict.test(text) || bibliography.test(text) || !evidence.test(request)) return null;
  const [study, name] = matches[0]!;
  return { study, name };
}

export async function studyReference(match: NonNullable<ReturnType<typeof studyTopic>>, zh: boolean) {
  const { atlasGuides } = await import("./atlas-method-data.js");
  const card = atlasGuides.find(c => c.study === match.study);
  if (!card) return;
  const lang = zh ? 0 : 1;
  const level = card.level === "citation" ? (zh ? "书目" : "Bibliographic record") : (zh ? "摘要" : "Abstract");
  const text = [
    `<bp_method_reference version="atlas-1" card="${card.id}">`,
    zh ? "系统自动匹配的公开方法参考，未联网核验。不是用户请求或实测读数。"
      : "System-matched public reference, not verified online. Not a user request or a measurement.",
    card.action[lang], card.limits[lang],
    `${card.label} [${level}] ${card.url}`, card.support[lang],
    "</bp_method_reference>",
  ].join("\n");
  if (text.length > 960) return;
  return { name: match.name, text, sourceUrl: card.url, delivery: undefined, zh };
}
