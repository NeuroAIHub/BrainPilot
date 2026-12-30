// The full 0.4.1 directory adds source pointers, without promoting them to verified contrasts.
import * as detailed from './index.js'
import { links, surfaces, termIds } from './subjects.js'

export type MapRecord = detailed.MapRecord & { readonly depth: 'evidence' | 'source', readonly surface: boolean }
const source: MapRecord[] = links.map(([id, title, titleZh, doi]) => ({
  id, title, titleZh, doi, kind: 'reference', provider: 'Brain Atlas', depth: 'source', surface: false,
  available: false, taskKey: '', contrastKey: '', aliases: '', sample: '', sampleZh: '', authors: '', year: '',
  metric: 'Source only', metricZh: '仅列出处', statistic: 'unknown',
  contrast: 'Catalogue link', contrastZh: '来源目录', doiRole: 'collection',
  limit: 'Check the original study for design, statistic and permissions. This is a Brain Atlas ID.',
  limitZh: '编号属于 Brain Atlas。任务、统计量与使用条件请查原研究。',
  url: 'https://cyoren.github.io/brain-atlas/?map=' + id, collectionUrl: '', termsUrl: '',
}))
const original = new Map<string, string>()
const entries: MapRecord[] = detailed.records.map(r => {
  const id = termIds.get(r.url) ?? r.id
  original.set(id, r.id)
  return { ...r, id, depth: 'evidence', surface: surfaces.has(id) }
})
export const records = [...entries, ...source]
const byId = new Map(records.map(r => [r.id, r]))
const canon = (s: string) => s.trim().normalize('NFKC').toLowerCase()

export function searchMaps(query: string, limit = records.length): MapRecord[] {
  if (typeof query !== 'string' || query.length > 240 || !Number.isSafeInteger(limit) || limit < 1) return []
  const q = canon(query)
  const exact = byId.get(q)
  if (exact) return [exact]
  const uri = /^https:\/\/cyoren\.github\.io\/brain-atlas\/\?map=([0-9]+)$/.exec(q)?.[1]
  if (uri) return records.filter(r => r.id === uri && (r.provider === 'Brain Atlas' || termIds.has(r.url) || (r.kind === 'image' && !r.collectionUrl) || r.doiRole === 'overview'))
  if (/^https?:\/\/(?:www\.)?neurovault\.org\/images\//.test(q)) {
    return entries.filter(r => r.provider === 'NeuroVault' && detailed.lookupMap(q)?.id === r.id)
  }
  if (/^\d+$/.test(q)) return []
  const doi = q.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '')
  if (doi.startsWith('10.')) return records.filter(r => r.doi.toLowerCase() === doi || canon(r.url) === 'https://doi.org/' + doi).slice(0, limit)
  if (/^https?:/.test(q)) return records.filter(r => canon(r.url) === q).slice(0, limit)
  const matches = new Set(detailed.searchMaps(q).map(r => r.id))
  const tokens = q.split(/\s+/)
  return records.filter(r => r.depth === 'source'
    ? tokens.every(t => canon(r.title + ' ' + r.titleZh + ' ' + r.provider).includes(t))
    : matches.has(original.get(r.id)!)).slice(0, limit)
}

export function lookupMap(id: string): MapRecord | undefined {
  if (!id || typeof id !== 'string' || id.length > 240) return
  const q = canon(id)
  const row = byId.get(q)
  if (row) return row
  if (/^(?:https?:|10\.|doi:|ns-)/.test(q)) {
    const hits = searchMaps(q)
    if (hits.length === 1) return hits[0]
  }
}

export function evidenceText(id: string, zh = true) {
  const r = lookupMap(id)
  if (!r) return detailed.evidenceText('', zh)
  if (r.depth === 'source') return [r.provider + ' ' + r.id + ' · ' + (zh ? r.titleZh : r.title), r.url,
    'https://doi.org/' + r.doi, zh ? r.limitZh : r.limit].join('\n')
  const local = original.get(r.id)!
  return (local !== r.id ? 'Brain Atlas ID ' + r.id + '\n' : '') + detailed.evidenceText(local, zh)
}

export function compareMaps(left: string, right: string, zh = true): detailed.Comparison {
  const a = lookupMap(left), b = lookupMap(right)
  if (!a || !b || a === b) {
    const summary = !a || !b ? detailed.evidenceText('', zh)
      : (zh ? '这是同一条记录，请再选另一条。' : 'Same record. Choose a different second entry.')
    return { ok: false, summary, issues: [], text: summary }
  }
  if (a.depth === 'evidence' && b.depth === 'evidence') {
    const check = detailed.compareMaps(original.get(a.id)!, original.get(b.id)!, zh)
    return { ...check, text: [check.summary, check.issues.join('\n'), evidenceText(a.id, zh), evidenceText(b.id, zh)].filter(Boolean).join('\n\n') }
  }
  const summary = zh ? '至少一条仅列出处，不能直接比较图值。' : 'At least one entry is a source pointer only. Do not compare values.'
  const issues = [zh ? '先核实完整对比、样本和统计量。' : 'Verify the full contrast, sample and statistic first.']
  return { ok: true, summary, issues, text: [summary, ...issues, evidenceText(a.id, zh), evidenceText(b.id, zh)].join('\n\n') }
}

export function researchHandoff(goal: string, ids: readonly string[], zh = true) {
  const evidence = ids.length === 2 ? compareMaps(ids[0]!, ids[1]!, zh).text : ids.length === 1 ? evidenceText(ids[0]!, zh) : ''
  return [evidence, detailed.researchHandoff(goal, [], zh)].filter(Boolean).join('\n\n')
}
