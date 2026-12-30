// Reproduce only the published method texts and their catalogue. Never import skill code.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parse } from 'yaml'

const sha = value => createHash('sha256').update(value).digest('hex')
const source = '8e3a7c0289c05307bea482d14b415d7f31b835404028b9971af30570513f38b1'
const expected = 'c2dd85ee16b02213da3f0aa784f0450f8de08d4736fb559138fcd60eba69448b'
const target = new URL('../brainpilot-assets/methods.json', import.meta.url)
const tarball = process.argv[2]
if (!tarball || tarball === '--check') {
  assert.equal(sha(readFileSync(target)),expected)
  console.log('Verified @brainpilot/skills 0.4.1 method catalogue',expected)
} else {
  const archive = readFileSync(tarball)
  assert.equal(sha(archive),source,'Expected the original @brainpilot/skills 0.4.1 npm tarball')
  const read = (...args) => execFileSync('tar',args,{input: archive,encoding:'utf8'})
  const files = read('-tzf','-').split('\n').filter(s => /^package\/skills\/[\w-]+\/[\w-]+\/SKILL\.md$/.test(s)).sort()
  assert.equal(files.length,76)
  const methods = files.map(file => {
    const text = read('-xOzf','-',file)
    const id = file.split('/').slice(2,4).join('/')
    const meta = parse(text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/u)[1])
    const name = meta.name
    assert.equal(name,id.split('/')[1])
    const description = meta.description
    const descriptionZh = meta.description_zh || ''
    const authors = meta.authors || (typeof meta.author === 'string' ? [meta.author] : [])
    const aliases = meta.aliases || []
    const status = meta.review_status || 'unspecified'
    assert([description,descriptionZh,status,...authors,...aliases].every(v => typeof v === 'string'))
    return {id,name,description,descriptionZh,authors,aliases,status,text,digest:sha(text)}
  })
  assert.equal(new Set(methods.map(m => m.name)).size,74)
  const out = JSON.stringify({version:'0.4.1',source,methods})+'\n'
  console.log(sha(out),Buffer.byteLength(out))
  assert.equal(sha(out),expected)
  writeFileSync(target,out,{flag:'wx'})
}
