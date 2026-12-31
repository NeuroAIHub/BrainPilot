/** Fallback after specific scientific methods. Match requested outputs, not exclusions. */
export function matchesResearchDelivery(text: string): boolean {
  const q = text.normalize("NFKC").toLowerCase()
    .split(/[,、;。!?]|\.\s+|而是|但是|\bbut\b/)
    .map(clause => clause.split(/不要|不用|不想|不需要|无需|排除|而非|不是|别(?:给|画|写|做)|\b(?:no|not|without|instead of|rather than|exclude)\b/)[0])
    .join(" ");
  if (/只(?:要|给|写|需).{0,8}(?:两句|一句|文字|图注)|仅文字|\b(?:text|caption) only\b/.test(q)) return false;
  const report = /报告|简报|图注|图说|两句结果|结果段落|markdown|\b(?:reports?|briefs?|captions?|legends?|results paragraph)\b/.test(q);
  const figure = /画图|绘图|作图|出图|配对图|配对变化|散点图|图表|图和|组会图|出一张图|\b(?:figures?|plots?|charts?|png)\b/.test(q);
  const rerun = /可复现|能复现|重跑|复跑|复算|重新运行|\b(?:reproducible|rerun|regenerate|runnable)\b/.test(q);
  const code = /脚本|代码|\b(?:scripts?|code)\b/.test(q);
  return (report && rerun) || (figure && code && (report || rerun));
}
