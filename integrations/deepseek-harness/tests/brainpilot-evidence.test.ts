import { describe, expect, it } from 'vitest'
import { compareMaps, evidenceText, lookupMap, records, researchHandoff, searchMaps } from '../src/brainpilot/index.js'
import { brainpilotTools } from '../src/brainpilot/tools.js'

function call(short: string, input: unknown) {
  return brainpilotTools.find(t => t.name === 'brainpilot_' + short)!.execute(input)
}

describe('Local provenance catalogue', () => {
  it('keeps attribution and metadata separate from file access', () => {
    expect(records).toHaveLength(51)
    expect(new Set(records.map(r => r.id)).size).toBe(51)
    expect(records.filter(r => r.kind === 'image')).toHaveLength(25)
    expect(records.filter(r => r.kind === 'term')).toHaveLength(16)
    expect(records.filter(r => r.kind === 'reference')).toHaveLength(10)
    for (const r of records) {
      expect(lookupMap(r.id)).toEqual(r)
      expect(r.available).toBe(false)
      expect(r.url).toMatch(/^https:\/\//)
      for (const zh of [true, false]) {
        const text = evidenceText(r.id, zh)
        expect(text).toContain(r.url)
        expect(text).toContain(zh ? r.limitZh : r.limit)
        expect(text).not.toMatch(/undefined|null|\[object /)
        if (r.doi) expect(text).toContain('https://doi.org/' + r.doi)
      }
    }
  })
  it('finds a contrast by either language, ID and DOI and refuses partial IDs', () => {
    for (const term of ['工作记忆', 'Working MEMORY', '2‑back', 'nback']) {
      expect(searchMaps(term).map(r => r.id)).toEqual(['50291', '3190'])
    }
    expect(searchMaps('https://doi.org/10.1523/eneuro.0222-17.2018').map(r => r.id)).toEqual(['50291'])
    expect(searchMaps('3190').map(r => r.provider)).toEqual(['NeuroVault'])
    expect(searchMaps('319')).toEqual([])
    expect(lookupMap('50291xyz')).toBeUndefined()
    expect(searchMaps('unknown task')).toEqual([])
    expect(searchMaps('EEG').map(r => r.id)).toContain('42333')
  })
  it('keeps T, Z, cohort and project DOI distinctions on the same named task', () => {
    const pair = compareMaps('50291', '3190')
    expect(pair.ok).toBe(true)
    for (const fact of ['2-back', 'T 与 Z', '1,369', '本图人数待核', '项目概述', 'zstat1', '注册', '使用条款', '10.1523/ENEURO.0222-17.2018']) {
      expect(pair.text).toContain(fact)
    }
    expect(pair.text).not.toContain('486')
    expect(compareMaps('3190', '50291', false).text).toContain('cannot be ranked or subtracted directly')
    expect(compareMaps('3190', '3142').text).toContain('核实任务条件')
    expect(compareMaps('42332', '42333').text).toContain('同名统计量')
  })
  it('matches complete public image URLs and exact DOI records without guessing IDs', () => {
    for (const id of ['https://neurovault.org/images/3190/', ' https://www.neurovault.org/images/3190 ']) {
      expect(lookupMap(id)?.id).toBe('3190')
      expect(searchMaps(id).map(r => r.id)).toEqual(['3190'])
    }
    for (const wrong of ['https://notneurovault.org/images/3190/', '3190extra', 'https://neurovault.org/images/319',
      'https://neurovault.org/images/3190/?path=/other', 'https://doi.org/10.1523/ENEURO.0222', '50 291', 'doi:10.1523']) {
      expect(lookupMap(wrong)).toBeUndefined()
      expect(searchMaps(wrong)).toEqual([])
    }
    expect(lookupMap('https://doi.org/10.1523/ENEURO.0222-17.2018')?.id).toBe('50291')
    expect(lookupMap('10.1016/j.neuroimage.2013.05.041')).toBeUndefined()
    expect(searchMaps('https://doi.org/10.1016/j.neuroimage.2013.05.041').map(r => r.id)).toEqual(['3190', '3142'])
    for (const q of ['工作　记忆', 'ＷＭ', '2BK 0BK', 'N-back', '2-back 减 0-back']) expect(searchMaps(q).map(r => r.id)).toEqual(['50291', '3190'])
  })
  it('derives comparison from labelled contrasts, statistics and cohorts in either order', () => {
    expect(compareMaps('50291', '3190').summary).toContain('T 与 Z')
    expect(compareMaps('3190', '50291').summary).toContain('Z 与 T')
    expect(compareMaps('42333', '42332').summary).toContain('同一任务')
    expect(compareMaps('869461', '869463', false).summary).toContain('different')
    expect(compareMaps('869461', '3190').summary).not.toContain('同一任务')
    expect(compareMaps('412', '419').summary).toContain('待核')
    expect(compareMaps('787866', '787859').summary).toContain('冲突')
    expect(compareMaps('787859', '787866', false).summary).toContain('conflict')
    expect(compareMaps('869461', '869463').issues.join(' ')).toContain('同一集合')
    expect(compareMaps('3190', '50291').issues.join(' ')).toContain('不同集合')
  })
  it('does not confuse records, unlisted papers, disputed statistics or literature terms', () => {
    expect(compareMaps('50291', ' 50291 ').ok).toBe(false)
    expect(compareMaps('3190', '9999999').ok).toBe(false)
    expect(evidenceText('790833', false)).not.toContain('doi.org/')
    expect(lookupMap('787866')?.statistic).toBe('conflict')
    expect(evidenceText('65133', false)).toContain('nonnegative ALE')
    expect(lookupMap('45463')?.statistic).toBe('pseudo-Z')
    expect(compareMaps('ns-memory', '3190').summary).toContain('词项')
    expect(lookupMap('9000046')).toBeUndefined()
  })
})

describe('Research handoff and tool calls', () => {
  it('identifies the checks needed for multiple modalities', () => {
    const note = researchHandoff('核查 EEG 与 fMRI、NWB 的事件', ['50291', '3190'])
    for (const item of ['采样率', '时间单位', '事件时钟', '使用条款', '50291', '3190', '身份信息']) expect(note).toContain(item)
    expect(call('check_evidence', { goal: 'Review NIfTI and EDF' })).toContain('EEG')
  })
  it('screens conflicting statements and lists omissions without supplying a paper', () => {
    const report = call('check_evidence', { id: '50291', statistic: 'Z', doi: '10.1234/wrong', claim: '证明可以诊断个人', language: 'zh' })
    for (const msg of ['统计量标签不符', 'DOI 不符', '过度推断风险']) expect(report).toContain(msg)
    expect(call('check_evidence', { id: '3190', statistic: 'Z', doi: '10.1016/j.neuroimage.2013.05.041' })).toContain('DOI matches')
    expect(call('check_evidence', { id: '790833' })).toContain('Missing paper DOI')
    expect(call('check_evidence', { id: '787866', statistic: 'T' })).toContain('Cannot verify')
  })
  it('handles missing fields, foreign inputs, malformed scope and unknown IDs without echoing them', () => {
    expect(brainpilotTools).toHaveLength(4)
    for (const tool of brainpilotTools) {
      for (const args of [null, [], { path: '/private/fake' }, { language: 'fr' }, { claim: 'x'.repeat(601) }]) {
        expect(tool.execute(args)).toMatch(/^Invalid arguments/)
        expect(tool.execute(args)).not.toContain('/private/')
      }
    }
    expect(call('lookup_map', { id: '99999' })).toContain('Unknown ID')
    expect(call('check_evidence', {})).toContain('Provide an ID')
    expect(call('search_maps', { query: '工作记忆', language: 'zh' })).toContain('2/2')
    expect(call('compare_maps', { leftId: '50291', rightId: '3190' })).toContain('HCP')
  })
})
