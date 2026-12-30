import { records } from './catalog.js'
import type { MapRecord } from './catalog.js'
export { records, type MapRecord } from './catalog.js'

const byId = new Map(records.map(r => [r.id, r]))
function normalize(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[‐‑–−]/gu, '-')
}
// Accept only complete identifiers. A DOI can refer to several maps.
function exactRecords(q: string): MapRecord[] | undefined {
  const imageUrl = /^https?:\/\/(?:www\.)?neurovault\.org\/images\/([1-9]\d*)\/?$/u.exec(q)
  const row = byId.get(imageUrl?.[1] ?? q)
  if (row) return [row]
  const doi = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/u.exec(q)?.[1]
  if (doi) return records.filter(r => r.doi.toLowerCase() === doi)
  if (/^(?:[a-z]+:|10\.|(?:ref|ns)-)|^[\d\s]+$/u.test(q)) return []
  return undefined
}

export function lookupMap(id: string): MapRecord | undefined {
  if (typeof id !== 'string' || id.length > 240) return undefined
  const hits = exactRecords(normalize(id))
  return hits?.length === 1 ? hits[0] : undefined
}

const searchable = records.map(row => normalize([
  row.provider, row.title, row.titleZh, row.contrast, row.contrastZh, row.authors, row.aliases,
  row.metric, row.metricZh, row.sample, row.sampleZh,
].join(' ')))

export function searchMaps(query: string, limit = records.length): MapRecord[] {
  if (typeof query !== 'string' || query.length > 240 || !Number.isSafeInteger(limit) || limit < 1) return []
  const q = normalize(query)
  const exact = exactRecords(q)
  if (exact) return exact.slice(0, limit)
  const tokens = q.split(/\s+/u)
  return records.filter((row, i) => tokens.every(t =>
    /^(?:t|z|ale|pseudo-z)$/u.test(t) ? row.statistic.toLowerCase() === t : searchable[i]!.includes(t)
  )).slice(0, limit)
}

function missing(zh: boolean): string {
  return zh ? '无法定位唯一题录。请先搜索来源，再输入完整编号。' : 'Unknown ID or ambiguous source. Search the catalogue first, then specify a full ID.'
}

export function evidenceText(id: string, zh = true): string {
  const row = lookupMap(id)
  if (!row) return missing(zh)
  const role = row.doiRole === 'overview' ? (zh ? '项目概述' : 'Project overview')
    : row.doiRole === 'collection' ? (zh ? '集合关联论文' : 'Collection paper') : (zh ? '相关论文' : 'Related paper')
  return [
    row.provider + ' ' + row.id + ' · ' + (zh ? row.titleZh : row.title),
    [zh ? row.contrastZh : row.contrast, zh ? row.metricZh : row.metric,
      zh ? row.sampleZh : row.sample].filter(Boolean).join(' · '),
    [row.authors, row.year].filter(Boolean).join(' '),
    row.url,
    row.collectionUrl && (zh ? '集合 ' : 'Collection ') + row.collectionUrl,
    row.doi ? role + ' https://doi.org/' + row.doi : (zh ? '此条未列论文 DOI。' : 'No paper DOI in this record.'),
    zh ? row.limitZh : row.limit,
    row.termsUrl && (zh ? '使用条款 ' : 'Terms ') + row.termsUrl,
    zh ? '仅查本地题录，未读取图值。' : 'Local metadata only. No map values were read.',
  ].filter(Boolean).join('\n')
}

export interface Comparison {
  ok: boolean
  summary: string
  issues: string[]
  text: string
}

export function compareMaps(leftId: string, rightId: string, zh = true): Comparison {
  const a = lookupMap(leftId)
  const b = lookupMap(rightId)
  if (!a || !b || a === b) {
    const summary = (!a || !b) ? missing(zh) : (zh ? '这是同一条记录，请再选另一条。' : 'Same record. Choose a different second entry.')
    return { ok: false, summary, issues: [], text: summary }
  }
  const images = a.kind === 'image' && b.kind === 'image'
  const sameTask = Boolean(a.taskKey && a.taskKey === b.taskKey)
  const sameContrast = sameTask && Boolean(a.contrastKey && a.contrastKey === b.contrastKey)
  const conflict = a.statistic === 'conflict' || b.statistic === 'conflict'
  let summary: string
  if (!images) {
    summary = zh ? '这里有词项或参考资料，不能当成两张任务统计图。' : 'A term or reference is not a task contrast map.'
  } else if (conflict) {
    summary = zh ? '来源标注冲突，核清前不能比较图值。' : 'Source labels conflict. Resolve the metric before comparison.'
  } else if (!a.contrastKey || !b.contrastKey) {
    summary = zh ? '对比定义待核，不能直接比较图值。' : 'Contrast definitions need verification before comparison.'
  } else if (sameContrast && a.statistic !== b.statistic) {
    summary = zh
      ? '都是 ' + a.contrastZh + '，' + a.statistic + ' 与 ' + b.statistic + ' 不能直接比较大小或相减。'
      : 'Both use ' + a.contrast + '. ' + a.statistic + ' and ' + b.statistic + ' values cannot be ranked or subtracted directly.'
  } else if (sameTask && !sameContrast) {
    summary = zh ? '同一任务的比较条件或指标不同，不能直接比较图值。' : 'The same task uses different events or outcomes. Do not compare map values directly.'
  } else {
    summary = zh ? '仅凭这两条记录，不能直接比较图值大小。' : 'These records do not justify a direct comparison of map values.'
  }
  const issues: string[] = []
  if (!sameTask && images) issues.push(zh ? '核实任务条件、基线和对比方向，不从标题推定一致。' : 'Verify task conditions, baselines and contrast direction independently.')
  if (images) {
    const pair = [a, b].map(x => x.id + ' · ' + (zh ? x.metricZh : x.metric)).join(' / ')
    const note = [a, b].some(r => ['unknown', 'conflict'].includes(r.statistic))
      ? (zh ? '先解决统计量缺失或冲突。' : 'Resolve unknown or conflicting statistics first.')
      : a.statistic === b.statistic
        ? (zh ? '同名统计量仍需核对模型与尺度。' : 'Matching labels do not establish equal scales or models.')
        : (zh ? '统计量定义不同。' : 'Statistic definitions differ.')
    issues.push(pair + ' · ' + note)
    if (a.collectionUrl && b.collectionUrl) {
      issues.push(a.collectionUrl === b.collectionUrl
        ? (zh ? '同一集合不保证样本完全相同。' : 'A shared collection does not prove identical samples.')
        : (zh ? '不同集合，需核样本来源和纳入标准。' : 'Different collections. Verify cohort origin and eligibility.')
      )
    }
    issues.push(zh ? '请核对样本是否重叠、空间、预处理和推断方法。' : 'Check sample overlap, space, preprocessing and inference.')
  }
  if (a.termsUrl || b.termsUrl) issues.push(zh ? '使用 HCP 数据前须注册并接受使用条款。' : 'Register and accept HCP data terms before use.')
  if (!a.doi || !b.doi) issues.push(zh ? '至少一条未列论文 DOI，请回原始来源核对。' : 'A paper DOI is missing. Check the original source.')
  return { ok: true, summary, issues, text: [summary, issues.join('\n'), evidenceText(a.id, zh), evidenceText(b.id, zh)].filter(Boolean).join('\n\n') }
}

export function researchHandoff(goal: string, ids: readonly string[], zh = true): string {
  const subject = goal.trim() || (zh ? '核对所选资料的来源和可比性' : 'Review the selected sources and comparability')
  const steps: string[] = []
  if (/\bf?mri\b|\bnifti\b|磁共振|\.nii\b|bold/i.test(subject))
    steps.push(zh ? 'MRI / fMRI：核实空间、方向、体素大小和时间单位。查看运动与事件对齐。' : 'MRI / fMRI: check space, orientation, voxel size, time units, motion and event alignment.')
  if (/\beeg\b|脑电|\bedf\b|brainvision|eeglab/i.test(subject))
    steps.push(zh ? 'EEG：核对采样率、参考、量纲和事件起点，再检查伪迹。' : 'EEG: confirm sample rate, reference, units and event origin before reviewing artifacts.')
  if (/\bnwb\b|神经数据格式/i.test(subject))
    steps.push(zh ? 'NWB：明确所选序列、通道、时间轴与事件时钟，说明未读取的部分。' : 'NWB: identify the series, channel, time axis, event clock and unread data.')
  if (ids.length || /neurovault|atlas|脑图|图谱/i.test(subject))
    steps.push(zh ? '脑图：回原图及集合核对对比方向、统计量、样本和使用条件。' : 'Maps: verify contrast direction, statistic, sample and terms on the image and collection pages.')
  return [zh ? '研究目标' : 'Research goal', subject,
    ids.length === 2 ? compareMaps(ids[0]!, ids[1]!, zh).text : ids.length === 1 ? evidenceText(ids[0]!, zh) : '',
    zh ? '接下来请核实' : 'Checks to run', ...steps,
    zh ? '列出独立样本、排除规则、主要指标、统计模型与验证计划。注明缺失依据，分开记录观察与推断。' : 'Specify independent units, exclusions, primary outcome, model and validation plan. Separate observations from inferences and flag missing evidence.',
    zh ? '仅为本地提纲。分享前移除身份信息和文件路径。' : 'Local outline only. Remove identifiers and file paths before sharing.',
  ].filter(Boolean).join('\n\n')
}
