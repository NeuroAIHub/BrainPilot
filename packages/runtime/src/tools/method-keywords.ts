import { matchesResearchDelivery } from "./delivery-intent.js";

/** Drop only the negated side of a contrast before matching method terms or sources. */
export function positiveClauses(query: string): { raw: string; excluded: boolean } {
  const reject = /而非|并非|(?<!是)不是|不想|不要|排除|不用|无需|(?<![\p{Script=Han}])别|\b(?:not|rather than|instead of|excluding|ignore|forget)\b/iu;
  const excluded = reject.test(query);
  if (!excluded) return { raw: query, excluded };
  const raw = query.replace(/不是([^,;。是]+)是/g, "不是$1,")
    .split(/[,;。!?]|\.\s+|而是|只要|只想|只看|但是|\bbut\b/i)
    .map(clause => clause.split(reject)[0]).join(" ");
  return { raw, excluded };
}

/** The same word names a text style and a functional MRI signal. */
export function asksForBoldFormatting(text: string): boolean {
  return /\bbold\b/i.test(text)
    && /\b(?:font|typeface|format(?:ting)?|headings?|headers?|titles?|italic|underline|markdown|css|text|labels?|print|typeset)\b|加粗|排版|字体|粗体/i.test(text)
    && !/\b(?:f?mri|hemodynamic|voxels?|neuroimaging|bold signal|bold contrast)\b|磁共振|血氧|功能像/i.test(text);
}

export function asksAboutBadSensors(text: string): boolean {
  return /脑电|脑磁|\b(?:eeg|meg|mne)\b/.test(text)
    && (/坏道|坏段|坏通道|通道异常|电极异常|平直|bad (?:channel|sensor|span)|flatline|reject by annotation/.test(text)
      || /噪声|伪迹|nois[ey]|art[ie]fact/.test(text) && /电极|通道|导联|几秒|片段|channel|sensor|brief|segment|span/.test(text))
    && !/颅内|双极|\b(?:seeg|ieeg|ecog)\b/.test(text);
}

export function asksAboutMriqc(text: string): boolean {
  return /\bmriqc\b/.test(text) && /离群|异常|指标|质控|剔除|排除|保留|outlier|flagged|exclud|reject|discard|iqm/.test(text);
}

export const specifiesEdition = (query: string) =>
  /旧版|原版|历史版本|previous version|old version|\bv?\d+\.\d+\.\d+\b/i.test(query);

/**
 * Extract method phrases, never IDs. Only the scoped catalogue may supply a
 * match. Ambiguous activities ("before and after", "compare conditions") need
 * a recording modality before they can imply a method.
 */
export function methodKeywords(terms: string[], allLiteral: boolean): string[] {
  const query = terms.join("，").normalize("NFKC").toLowerCase().replace(/[-_/]+/g, " ");
  if (asksForBoldFormatting(query)) return [];
  if (specifiesEdition(query)) {
    return [terms.join(" ")];
  }
  if (allLiteral && terms.length === 1) return terms;

  // Exclusions often name the competing method explicitly. Keep the positive
  // clauses instead of ranking by whichever term happens to be tested first.
  const { raw, excluded } = positiveClauses(query);
  const rest = /静息|resting state|at rest/.test(raw);
  const prep = /预处理|preprocess|头动|motion|混杂变量|confounds?|质控|quality control/.test(raw);
  const image = /nifti|\.nii\b/.test(raw);
  const view = /查看|看一下|浏览|打开|切片|显示|\b(?:view|open|display|inspect|slices?)\b/.test(raw);
  const eeg = /脑电|\beeg\b/.test(raw)
    || (/通道|电极|channel|electrode/.test(raw) && /\b(?:fp|af|f|fc|c|cp|p|po|o)(?:z|[1-9])\b/.test(raw));
  const event = /事件|刺激|按键|声响|听到|起点|零点|event|stimulus|stimuli|onset|button press/.test(raw);
  const aligned = /locked|epoch|segment|align|分段|切段|截取|对齐|锁定|零点|零时刻/.test(raw);
  const around = /前.{0,24}后|后.{0,24}前|before.{0,48}after|pre .{0,24}post|比较|对比|compare/.test(raw);
  const erp = /事件相关电位|event related potentials?/.test(raw)
    || (/\berps?\b/.test(raw) && (eeg || /基线|波幅|潜伏期|amplitude|latency|evoked/.test(raw)));

  // Preserve explicit lists unless a recording context narrows a broad match.
  if (!excluded && allLiteral && !rest && !view && !(eeg && (aligned || erp || (event && around)))) return terms;
  if (image && view && !prep) return [];
  const functional = /功能连接|functional connectivity/.test(raw);
  // Distinguish motion quality checks from interpreting an edge, and a
  // contact's coordinates from an EEG waveform or event-locked analysis.
  if (asksAboutMriqc(raw)) return ["fMRI preprocessing"];
  if (/fmriprep/.test(raw) && /报告|report/.test(raw)) return ["fmriprep"];
  if (/头动|头部运动|head motion|head movement|framewise displacement|\bdvars\b/.test(raw)
    && (functional || /连接|\bfmri\b|磁共振|去噪|质控|denois|connectivity|confound|\bfd\b/.test(raw))) return ["fMRI preprocessing"];
  if (/颅内脑电|双极导联|双极通道|电极|触点|接触点|electrode|contacts?|\b[is]eeg\b/.test(raw)
    && /坐标|脑区|定位|磁共振|\bmri\b|coordina|locali[sz]|atlas/.test(raw)) return ["MNE"];
  const regions = /脑区|海马|杏仁核|\brois?\b|brain regions?|hippocamp|amygdala/.test(raw);
  const atlas = !/设计矩阵|design matri/.test(raw) && /分区|图谱|行列|顺序|次序|对齐|parcellation|atlas|node labels|order/.test(raw)
    && (regions || /矩阵|节点|matri(?:x|ces)|roi/.test(raw));
  const connectivity = atlas || functional || /连接矩阵|脑连接|connectivity matri(?:x|ces)|\bconnectomes?\b/.test(raw)
    || (regions && /相关|连接|耦合|条边|边权|权重|权值|负转正|正转负|变号|correlat|connect|coupling|edge|weight|link/.test(raw));
  const design = /设计矩阵|design matri(?:x|ces)/.test(raw);
  if (connectivity && design) return [];
  if (connectivity) return [functional ? "functional connectivity" : "connectivity matrix"];

  if (asksAboutBadSensors(raw)) return ["MNE"];
  if (/\bmne\b|脑磁图|\bmeg\b/.test(raw)) return ["MNE"];
  const spectral = /功率|时频|频谱|频段|power|spectr|time frequency/.test(raw);
  if (eeg && spectral) return ["MNE"];
  if (erp || (eeg && (aligned || (event && around)) && !rest)) return ["event-related potential"];
  if (eeg) return prep ? ["EEG preprocessing"] : rest ? [] : ["EEG"];

  const fmri = /fmri|功能磁共振|功能像|\bbold\b/.test(raw);
  const glm = /\bglm\b|一般线性模型|general linear model/.test(raw);
  const task = /事件表|事件文件|events\.tsv|条件|任务|task|contrasts?/.test(raw);
  if (rest) return fmri && (prep || !(task || glm || design)) ? ["resting state"] : [];
  if (/dicom/.test(raw)) return ["DICOM"];
  if (design && (fmri || glm || task || /连接|connectivity|connectome/.test(query))) return ["design matrix"];
  if (fmri && /条件对比|比较任务条件|contrasts?|events\.tsv/.test(raw)) return ["GLM"];
  if ((fmri && (glm || task) && !prep) || (glm && task)) return ["GLM"];
  if (/fmriprep/.test(raw) || (fmri && prep) || (task && /预处理报告|预处理.*质控图/.test(raw))) return ["fmriprep"];
  if (image && prep) return ["NIfTI"];
  if (!allLiteral && matchesResearchDelivery(query)) return ["research-delivery"];
  return excluded ? [] : terms;
}
