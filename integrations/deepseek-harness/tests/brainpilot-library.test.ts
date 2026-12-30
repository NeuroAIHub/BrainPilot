import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { compareMaps, evidenceText, records, lookupMap, searchMaps } from '../src/brainpilot/directory.js'
import { methodTools, uiMethod, uiMethods } from '../src/brainpilot/methods.js'
import { readerPair, readerSummary } from '../src/brainpilot/summary.js'
import { brainpilotTools } from '../src/brainpilot/tools.js'

const read = (file: string) => readFileSync(new URL('../brainpilot-assets/' + file, import.meta.url))
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

describe('BrainPilot Lab · independent 0.4.1 documents', () => {
  it('preserves the release, opaque reader, and their policies', () => {
    expect(hash(read('atlas.html'))).toBe('b47ae0b4cd4461ef335f94d23f2e1ccdf3751bf7b13173670f6f8e5bbe47259f')
    expect(hash(read('reader.json'))).toBe('28670aa8cee4f806ce037bd75e940400776f56575baf426d338a78a6f065c531')
    const reader = JSON.parse(read('reader.json').toString())
    expect(hash(reader)).toBe('902f2928bfa8d2cae1fc894db2bc495b410978c249c15ff8b02ac271f379dd47')
    for (const doc of [reader, read('atlas.html').toString()]) expect(doc).toContain("connect-src 'none'")
  })
  it('resolves every catalogue ID without promoting source pointers', () => {
    expect(records).toHaveLength(121)
    expect(new Set(records.map(r => r.id)).size).toBe(121)
    expect(records.filter(r => r.depth === 'source')).toHaveLength(70)
    expect(records.filter(r => r.surface)).toHaveLength(16)
    for (const row of records) {
      expect(lookupMap(row.id)?.id).toBe(row.id)
      expect(searchMaps(row.url).map(r => r.id)).toContain(row.id)
      expect(evidenceText(row.id, false)).toContain(row.url)
    }
    expect(lookupMap('3190')?.surface).toBe(false)
    expect(lookupMap('3142')?.surface).toBe(false)
    expect(lookupMap('50291')?.surface).toBe(true)
    expect(lookupMap('9000046')?.provider).toBe('Neurosynth')
    expect(lookupMap('https://neurovault.org/images/9000046/')).toBeUndefined()
    expect(compareMaps('9000034', '50291').summary).toContain('仅列出处')
    expect(brainpilotTools.find(t => t.name === 'brainpilot_lookup_map')!.execute({id:'9000034'})).toContain('Brain Atlas')
  })
  it('lists metadata, keeps duplicate methods distinct and reads exactly one text', () => {
    const bytes = read('methods.json')
    expect(hash(bytes)).toBe('c2dd85ee16b02213da3f0aa784f0450f8de08d4736fb559138fcd60eba69448b')
    const db = JSON.parse(bytes.toString())
    const list = uiMethods(db, '', 'zh').items
    expect(list).toHaveLength(76)
    expect(new Set(list.map(r => r.name)).size).toBe(74)
    for (const item of list) {
      expect(item).not.toHaveProperty('text')
      const doc = uiMethod(db, item.id)
      expect(hash(doc.text)).toBe(doc.digest)
    }
    expect(uiMethods(db, 'brain-connectivity-modeler', 'en').items).toHaveLength(2)
    expect(() => uiMethod(db, 'brain-connectivity-modeler')).toThrow()
    expect(() => uiMethod(db, '../SKILL.md')).toThrow()
    expect(uiMethods(null, '', 'zh').items).toHaveLength(0)
    const [search, readMethod] = methodTools(db)
    const id = '05_EEG_ERP/eeg-preprocessing-pipeline-guide'
    expect(search!.execute({query:'脑电预处理'})).toContain(id)
    expect(readMethod!.execute({id})).toContain('EEG Preprocessing Pipeline Guide')
  })
})

const signal = {kind:'signal',source:'local',channel:1,modality:'eeg',unit:'uV',start:0,end:0.5,count:80,p2p:5,rms:2}
const clock = {event:1,onset:0.5,rate:160,beforeOverlap:0,afterOverlap:0}
const right = {...signal,start:0.5,end:1}
describe('Local reader · typed selections', () => {
  it('accepts only the supported local measurement fields, including missing values', () => {
    for (const data of [
      signal, {kind:'matrix',row:1,col:2,value:null,other:'local',row2:3,col2:4,value2:.6},
      {kind:'nifti',i:22,j:24,k:18,frame:1,frames:8,value:100,min:100,max:135},
      {kind:'calcium',cell:1,first:0,last:4,missing:1,valid:4,mean:3,peak:5},
      {kind:'spike',unit:1,start:0,end:1,count:3},
      {kind:'event',channel:1,overlap:0,event:1,side:'before',version:1,rate:160,onset:.5,count:80,p2p:2,rms:1},
    ]) {
      const obj = {...data, source:'local'}
      expect(readerSummary(obj)).toContain('本机选区')
      expect(readerSummary(obj,false)).toContain('Local selection')
      expect(readerSummary({...obj,path:'file'})).toBeUndefined()
      expect(readerSummary({...obj,source:'demo'})).toBeUndefined()
    }
  })
  it('rejects untrusted labels, non-finite values, impossible counts, accessors and mismatched windows', () => {
    for (const bad of [{unit:'x'}, {channel:'x'}, {count:1}, {p2p:Infinity}, {rms:9}, {end:0}]) {
      expect(readerSummary({...signal,...bad})).toBeUndefined()
    }
    expect(readerSummary(Object.defineProperty({...signal},'count',{get:()=>80}))).toBeUndefined()
    expect(readerPair(signal,right,clock)).toContain('160 Hz')
    expect(readerPair(signal,{...right,channel:2},clock)).toBeUndefined()
    expect(readerPair(signal,{...right,count:79},clock)).toBeUndefined()
    expect(readerPair(signal,right,{...clock,onset:0.1})).toBeUndefined()
    expect(readerPair(signal,right,{...clock,label:'x'})).toBeUndefined()
  })
})
