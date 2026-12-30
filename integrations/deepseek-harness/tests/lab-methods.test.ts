import {readFileSync} from 'node:fs'
import {describe, expect, it} from 'vitest'
import {uiMethods, searchMethods, methodTools} from '../src/brainpilot/methods.js'
import {methodLabel, methodNote, methodSource} from '../src/brainpilot/handoff.js'
import {rankMethods} from '../src/brainpilot/intent.js'

const db = JSON.parse(readFileSync(new URL('../brainpilot-assets/methods.json', import.meta.url), 'utf8'))
const list = uiMethods(db, '', 'zh').items
const eeg = list.find(m => m.name === 'eeg-preprocessing-pipeline-guide')!
const rows: [string, string][] = [
  ['计划做脑电预处理，还没有上传数据。请从现有方法里找合适的流程，给我第一步和还要确认的条件。', eeg.name],
  ['我想处理脑电，先去眼动还是先滤波', eeg.name],
  ['How do I preprocess EEG without any data uploaded?', eeg.name],
  ['fMRI 的 design matrix 怎么检查', 'fmri-glm-analysis-guide'],
  ['功能磁共振质控怎么做', 'fmri-preprocessing-pipeline-guide'],
  ['EEG 事件相关电位的峰值如何测量？', 'erp-analysis'],
  ['我有一篇论文，能帮我整理成下次能用的技能吗？', 'paper-to-skill'],
  ['I want to turn a GitHub repository into a skill', 'repo-to-skill'],
  ['想看钙成像的荧光轨迹', 'calcium-imaging-analysis-guide'],
  ['能帮我在 PubMed 找文献吗？', 'pubmed-database'],
  ['怎么做自定步速阅读实验？', 'self-paced-reading-designer'],
  ['我想把结果写成 Markdown 报告', 'markdown-report-writing'],
]
describe('Language and metadata routes', () => {
  it.each(rows)('ranks %s consistently in the UI and tool', (query, expected) => {
    const id = rankMethods(list,query)[0]!.id
    expect(id.split('/')[1]).toBe(expected)
    expect(searchMethods(db,query)[0]!.id).toBe(id)
    expect(methodTools(db)[0]!.execute({query})).toContain(id)
  })
  it('keeps both duplicate categories and runs no implicit lookup', () => {
    for(const q of ['功能连接矩阵','神经解码']) {
      const matches=rankMethods(list,q)
      expect(matches).toHaveLength(2)
      expect(matches[0]!.name).toBe(matches[1]!.name)
      expect(matches[0]!.id).not.toBe(matches[1]!.id)
      expect(rankMethods(list,matches[1]!.id)).toEqual([matches[1]])
    }
    for(const q of ['怎么烤面包','Plan a weekend trip to Kyoto','---','a'.repeat(601)]) expect(rankMethods(list,q)).toEqual([])
    expect(rankMethods(list,'')).toHaveLength(76)
  })
  it('keeps all 76 routes selectable with no reference text or hidden metadata in the handoff', () => {
    for(const m of list) {
      expect(m).not.toHaveProperty('text')
      expect(methodLabel(m.id, true)).not.toBe('')
      const choice = {...m, description:'PRIVATE_DESCRIPTION', authors:['PRIVATE_AUTHOR'], text:'FULL_METHOD'}
      for (const zh of [true,false]) {
        const {request,markdown}=methodNote(choice,'Study question',zh)
        expect(request).toContain(m.id)
        expect(markdown).toContain(methodSource(m.id))
        expect(markdown).toContain(m.id)
        expect(markdown).toContain('AGPL-3.0-only')
        expect(markdown).toContain(zh?'专家审核':'expert review')
        expect(request+markdown).not.toMatch(/PRIVATE_DESCRIPTION|PRIVATE_AUTHOR|FULL_METHOD/)
      }
    }
    expect(methodSource('../outside')).toBe('')
    expect(()=>methodNote({...eeg,name:'wrong'},'test',true)).toThrow()
  })
  it('permits scientific comparisons and keeps the supplied question intact', () => {
    for(const q of ['p < 0.05，剔除幅度 > 100 µV，可以吗？','ERP: p<.01 and t>2','Go/No-Go：反应时 <500 ms']) {
      const payload=methodNote(eeg,q,true)
      expect(payload.request).toContain(q)
      expect(payload.markdown).toContain(q)
      expect(payload.markdown).toContain('AI 生成')
    }
    expect(methodNote(eeg,'EEG?',false,'manual observation').markdown).toContain('manual observation')
    expect(methodNote(eeg,'EEG?',false).markdown).not.toContain('manual observation')
  })
  it('leaves user wording intact and shortens the request to one extra paragraph', () => {
    const question = '  先滤波还是先去眼动？'
    const { request, markdown } = methodNote(eeg, question, true)
    expect(request.split('\n\n')).toHaveLength(2)
    expect(request.startsWith(question)).toBe(true)
    expect(request).toContain('《脑电预处理》')
    expect(request).toContain('经我同意')
    expect(request).toContain('不读数据或执行命令')
    expect(markdown).toContain('AI 生成')
    const unreviewed = list.find(m => m.status === 'unspecified')!
    expect(methodNote(unreviewed, question, true).markdown).toContain('未注明审核')
  })
  it('keeps routing prompts compact and does not expose a body on discovery', () => {
    const [search, read] = methodTools(db)
    const results = search!.execute({ query:'EEG' })
    expect(results.length).toBeLessThan(1200)
    expect(results.split('\n').filter(line => /^\d+_/.test(line)).length).toBeLessThanOrEqual(4)
    expect(results).not.toContain('## Research Planning Protocol')
    expect(read!.execute({id:eeg.name})).not.toContain('## Research Planning Protocol')
    expect(read!.execute({id:eeg.id})).toContain('## Research Planning Protocol')
  })
  it('rejects blank input, unsafe markup, paths, active links and hidden characters', () => {
    for(const q of [' ','问'.repeat(601),'A\u202eB','<img src=x>','</svg>','<script>','<a href="x">','https://example.org',
      'file:///tmp/secret','/workspace/file.edf','../data','D:\\files\\study','[X](data:foo)','[X](url)','a@example.org']) {
      expect(()=>methodNote(eeg,q,true)).toThrow()
      expect(()=>methodNote(eeg,'EEG?',true,q)).toThrow()
    }
  })
})
