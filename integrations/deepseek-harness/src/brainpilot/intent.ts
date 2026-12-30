import { methodLabel } from './labels.js'

interface IndexItem {
  id: string
  name: string
  description: string
  descriptionZh?: string
  aliases?: readonly string[]
}

function clean(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/[_\/-]/gu, ' ').replace(/\s+/gu, ' ').trim()
}

// These are retrieval hints, not a parser for experimental instructions.
// Prefer a specific named method and keep both categories for duplicate names.
function routes(q: string): string[] {
  const names = new Set<string>()
  const add = (...items: string[]) => items.forEach(name => names.add(name))
  if (/技能|\bskills?\b/u.test(q)) {
    if (/论文|文章|文献|\b(?:papers?|article|publication|manuscript)\b/u.test(q)) add('paper-to-skill')
    if (/代码库|仓库|代码仓|\b(?:repo|repository|github|codebase)\b/u.test(q)) add('repo-to-skill')
    if (/验证|核验|审查|校验|\b(?:verify|validate|audit)\b/u.test(q)) add('verify-skill')
  }
  if (/自定步速|自定进度阅读|self paced reading/u.test(q)) add('self-paced-reading-designer')
  if (/\bpubmed\b/u.test(q)) add('pubmed-database')
  if (/临床试验|clinical trials?/u.test(q)) add('clinical-trials-database')
  if (/markdown/u.test(q) && /报告|写作|report|write/u.test(q)) add('markdown-report-writing')
  const eeg = /脑电|\b(?:eeg|eeglab|edf|brainvision)\b/u.test(q)
  const mri = /磁共振|功能影像|脑影像|\b(?:fmri|mri|bold|nifti|dicom)\b/u.test(q)
  const preprocess = /预处理|滤波|去眼动|参考电极|重参考|坏道|质控|伪迹|头动|切片时间|去噪|校正|\b(?:preprocess\w*|filter\w*|blink\w*|artifacts?|artefacts?|ica|asr|motion|qc|quality control|re referencing|denois\w*)\b/u.test(q)
  if ((eeg && preprocess) || /^(ica|asr|去眼动|坏道)$/.test(q)) add('eeg-preprocessing-pipeline-guide')
  if (mri && preprocess) add('fmri-preprocessing-pipeline-guide', 'fmriprep')
  if (/事件相关电位|诱发电位|\b(?:erp|erps|p300|n400|p3)\b/u.test(q)) add('erp-analysis')
  if (/功能连接|连接矩阵|连接组|相关矩阵|脑连接|有效连接|\b(?:connectivity|connectome|correlation matr\w+|ppi|dcm)\b/u.test(q)) add('brain-connectivity-modeler')
  if (/解码|表征相似|\b(?:decoding|decode|rsa|mvpa)\b/u.test(q)) add('neural-decoding-analysis')
  if (mri && /一般线性|设计矩阵|design matrix|\bglm\b/u.test(q)) add('fmri-glm-analysis-guide')
  if (/视觉搜索|visual search/u.test(q)) add('visual-search-array-generator')
  if (!/design matrix|设计矩阵/u.test(q) && /范式|实验设计|设计.*实验|\b(?:paradigm|design|go no ?go)\b/u.test(q)) {
    if (eeg) add('eeg-paradigm-designer')
    if (mri) add('fmri-task-design-guide')
    add('cognitive-paradigm-design')
  }
  if (/功效|样本量|检验力|sample size|power analysis/u.test(q)) {
    if (mri) add('neuroimaging-sample-size-calculator', 'neuroimaging-power-guide')
    add('cogsci-power-analysis')
  }
  if (/参数.*恢复|恢复.*参数|parameter recovery/u.test(q)) add('parameter-recovery-checker')
  if (/漂移扩散|drift diffusion|\bddm\b/u.test(q)) add('drift-diffusion-model')
  if (/信号检测|signal detection/u.test(q)) add('signal-detection-analysis')
  if (/反应时|反应时间|reaction time/u.test(q)) add('cogsci-statistics', 'drift-diffusion-model')
  if (/钙成像|荧光轨迹|calcium imaging/u.test(q)) add('calcium-imaging-analysis-guide')
  if (/放电分选|脉冲分选|spike sorting/u.test(q)) add('spikeinterface-skill')
  if (/动物行为|小鼠行为|姿态追踪|animal behavio[u]?r|pose estimation/u.test(q)) add('deeplabcut')
  if (/脑图|脑区图谱|neurovault|brain atlas|brain maps?/u.test(q)) add('cognitive-map-evidence', 'brain-atlas-guide')
  if (/文献搜索|检索文献|查文献|literature search/u.test(q)) add('pubmed-database','literature-search-openalex')
  if (/证据质量|因果推断|证据审查|因果关系|causal inference/u.test(q)) add('research-literacy')
  if (eeg && !names.size) add('eeg-preprocessing-pipeline-guide', 'erp-analysis', 'eeg-paradigm-designer')
  if (mri && !names.size) add('fmri-preprocessing-pipeline-guide', 'fmri-glm-analysis-guide', 'fmri-task-design-guide')
  return [...names]
}

export function rankMethods<T extends IndexItem>(items: readonly T[], query: string): T[] {
  if (typeof query !== 'string' || [...query].length > 600) return []
  const exact = items.find(m => m.id === query.trim())
  if (exact) return [exact]
  const q = clean(query)
  if (!q) return query.trim() ? [] : [...items]
  const wanted = routes(q)
  const terms = q.split(' ')
  return items.flatMap(item => {
    const labels = [item.name, item.id, methodLabel(item.id), ...(item.aliases ?? [])].map(clean)
    const haystack = labels.join(' ') + ' ' + clean(item.description + ' ' + (item.descriptionZh ?? ''))
    const idx = wanted.indexOf(item.name)
    const embedded = labels.some(label => label.length >= 2 && (
      /[\u4e00-\u9fff]/u.test(label) ? q.includes(label) :
        label.length >= 3 && (' ' + q.replace(/[^a-z0-9]+/gu, ' ') + ' ').includes(' ' + label + ' ')
    ))
    const boundary = /^[a-z]{1,3}$/.test(q)
    const rank = labels.includes(q) ? 0 : idx >= 0 ? idx + 1
      : embedded ? 50
      : boundary ? (haystack.split(/[^a-z0-9]+/).includes(q) ? 100 : -1)
      : labels.some(label => label.startsWith(q)) ? 100
      : haystack.includes(q) ? 101 : terms.every(t => haystack.includes(t)) ? 102 : -1
    return rank < 0 ? [] : [{ item, rank }]
  }).sort((a,b) => a.rank - b.rank).map(match => match.item)
}
