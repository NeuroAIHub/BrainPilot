import { compareMaps, evidenceText, lookupMap, researchHandoff, searchMaps } from './directory.js'

type Fields = Record<string, string>
type Checker = (fields: Fields, zh: boolean) => string

export function tool(name: string, description: string, fields: Fields, required: string[], run: Checker) {
  const props = { ...fields, language: 'Response language: en (default) or zh.' }
  const parameters = {
    type: 'object' as const, additionalProperties: false, required,
    properties: Object.fromEntries(Object.entries(props).map(([key, description]) =>
      [key, { type: 'string' as const, description }])),
  }
  return {
    name, description, parameters,
    execute(input: unknown): string {
      const err = 'Invalid arguments. Use the declared text fields only. / 请按说明填写文本字段。'
      if (!input || typeof input !== 'object' || Array.isArray(input)) return err
      const args: Fields = Object.create(null)
      for (const [key, value] of Object.entries(input)) {
        if (!Object.hasOwn(props, key) || typeof value !== 'string' || value.length > (key === 'claim' || key === 'goal' || name === 'brainpilot_search_methods' ? 600 : 240)
            || !value.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return err
        args[key] = value.trim()
      }
      if (required.some(key => !args[key]) || (args.language && !['en', 'zh'].includes(args.language))) return err
      return run(args, args.language === 'zh')
    },
  }
}

const idHelp = 'Exact local record ID as text, e.g. 50291, 3190, ns-memory.'
const normalizeLabel = (value: string) => value.toLowerCase().replace(/\s+/gu, '').replace(/(statistic|stat|统计量|值)$/u, '')

function checkEvidence({ id, statistic, doi, claim, goal }: Fields, zh: boolean): string {
  if (!id && (!goal || statistic || doi || claim)) {
    return zh ? '核对证据请提供记录编号。仅拟研究提纲可只填目标。' : 'Provide an ID for checks, or a goal alone for a research outline.'
  }
  const r = id ? lookupMap(id) : undefined
  if (id && !r) return evidenceText(id, zh)
  const notes: string[] = []
  if (r) {
    if (r.statistic === 'conflict' || r.statistic === 'unknown' || r.statistic === 'other') {
      notes.push(zh ? '统计量无法确认，不接受标签替换。' : 'Cannot verify a statistic. Do not substitute a label.')
    } else if (statistic) {
      notes.push(normalizeLabel(statistic) === normalizeLabel(r.statistic)
        ? (zh ? '统计量标签与题录相符。' : 'Statistic label matches the record.')
        : (zh ? '统计量标签不符，请复核。' : 'Statistic label mismatch. Verify before use.'))
    }
    if (!r.doi) notes.push(zh ? '缺少论文 DOI，不补写。' : 'Missing paper DOI. Do not invent one.')
    else if (!doi) notes.push(zh ? '未提供待查论文 DOI。' : 'No submitted paper DOI to compare.')
    else notes.push(doi.toLowerCase().replace(/^https?:\/\/doi\.org\//, '') === r.doi.toLowerCase()
      ? (zh ? 'DOI 与题录一致，仍须核实引用用途。' : 'DOI matches. Check its citation role.')
      : (zh ? 'DOI 不符，请核对原研究与集合。' : 'DOI mismatch. Check the study and collection.'))
    if (claim) {
      const strong = /因果|导致|证明|诊断|治疗|推断个人|预测个体|显著|直接比较|直接相减|\b(?:caus\w+|diagnos\w+|treat\w*|prove\w*|significan\w*|individual|subtract\w*)\b/i
      notes.push(strong.test(claim)
        ? (zh ? '存在过度推断风险。题录不能证明因果、诊断或个体效应，也不能独立支持显著性或数值比较。' : 'Potential overclaim. Metadata alone cannot establish causality, diagnosis, individual effects, significance or numerical comparability.')
        : (zh ? '未判定主张真伪，仍需核查设计、方法和统计结果。' : 'Claim unverified. Inspect design, methods and statistical results.'))
    }
    notes.push(zh ? '仅对照本地记录和措辞，未联网审查论文。' : 'Local field and wording checks only. No online review of the paper.')
  }
  return [...notes, goal ? researchHandoff(goal, id ? [id] : [], zh) : evidenceText(id!, zh)].join('\n')
}

export const brainpilotTools = [
  tool('brainpilot_search_maps', 'Search a local English/Chinese neuroscience catalogue by topic, term, DOI or exact ID. No images or private files.', {
    query: 'Topic, exact ID or DOI, e.g. working memory, 工作记忆, 50291.',
  }, ['query'], ({ query }, zh) => {
    const matches = searchMaps(query!)
    if (!matches.length) return zh ? '未找到题录，请核对检索词或编号。' : 'No local records found. Check the query or ID.'
    const rows = matches.slice(0, 8).map(r => [r.provider, r.id, zh ? r.titleZh : r.title, zh ? r.contrastZh : r.contrast, zh ? r.metricZh : r.metric, r.url].join(' · '))
    return [zh ? '仅查本地题录，显示 ' + rows.length + '/' + matches.length + ' 条。' : 'Local metadata only. Showing ' + rows.length + '/' + matches.length + '.', ...rows].join('\n')
  }),
  tool('brainpilot_lookup_map', 'Read one local record and its provenance, limitations, statistic and literature links. No value lookup.', {
    id: idHelp,
  }, ['id'], ({ id }, zh) => evidenceText(id!, zh)),
  tool('brainpilot_compare_maps', 'Compare task definitions, statistic labels, cohorts and conditions for two distinct catalogue IDs. Never subtract values.', {
    leftId: idHelp, rightId: idHelp,
  }, ['leftId', 'rightId'], ({ leftId, rightId }, zh) => compareMaps(leftId!, rightId!, zh).text),
  tool('brainpilot_check_evidence', 'Check supplied labels, DOI and possible overclaims against one record. Supply a public research goal for a local handoff outline. No files or online requests.', {
    id: idHelp, statistic: 'Proposed statistic label, e.g. T, Z or ALE.', doi: 'Proposed paper DOI.',
    claim: 'Short public claim to screen for possible overstatement. No private material.',
    goal: 'Public, non-identifying research goal. May be given alone to draft a handoff.',
  }, [], checkEvidence),
]
