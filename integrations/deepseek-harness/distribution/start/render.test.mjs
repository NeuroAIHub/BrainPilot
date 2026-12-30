import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import vm from 'node:vm'
import { agentRequest, renderStart } from './render.mjs'

const filename = 'brainpilot-dsh-lab-0.2.0-alpha.5.tgz'
const sha256 = 'c'.repeat(64)
const page = renderStart({filename,sha256})
const program = page.match(/<script>([\s\S]+?)<\/script>/)[1]
function builtIn(href) {
  const context = vm.createContext({URL,href})
  vm.runInContext(program.slice(0,program.indexOf('const el=')),context)
  return vm.runInContext('const path=resolvePath(href); ({path,zh:request(path,0),en:request(path,1),extra:words.more})',context)
}

test('binds one CSP-pinned script to the requested new archive',()=>{
  assert.ok(page.includes(sha256))
  assert.ok(page.includes(filename))
  assert.ok(!page.includes('brainpilot-dsh-neuro-previewer-'))
  assert.equal(page,renderStart({filename,sha256}))
  assert.ok(page.includes("script-src 'sha256-"+createHash('sha256').update(program).digest('base64')+"'"))
  assert.ok(page.includes("default-src 'none'") && page.includes("connect-src 'none'"))
  assert.doesNotMatch(page,/__LAB_|<form|<iframe|<object|<link|\bsrc\s*=|clipboard\.read|navigator\.(platform|userAgent)|localStorage|sessionStorage|innerHTML|\beval\(|\bfetch\(/i)
})
test('uses supplied archive details instead of a frozen version or digest',()=>{
  const other='brainpilot-dsh-lab-1.2.3.tgz'
  const changed=renderStart({filename:other,sha256:'f'.repeat(64)})
  assert.ok(changed.includes(other) && changed.includes('f'.repeat(64)))
  assert.ok(!changed.includes(filename) && !changed.includes(sha256))
})
for(const [href,folder] of [
 ['file:///Study/Start.html','/Study/'],
 ['file:///Study/%E8%84%91%E7%94%B5%20%232/START.HTML','/Study/脑电 #2/'],
 ['file:///Elsewhere/%2520/Start.html','/Elsewhere/%20/'],
 ['file:///C:/Project%20data/Start.html','C:\\Project data\\'],
]) {
 test('matches the literal DSH location after extraction: '+href,()=>{
   const value=builtIn(href)
   assert.equal(value.path, folder+filename)
   for(const lang of ['zh','en']){
     assert.equal(value[lang],agentRequest(value.path,lang))
     assert.equal(value[lang].split('\n').length,2)
     assert.equal(JSON.parse(value[lang].split('\n')[1]),folder+filename)
   }
   for(const msg of [value.zh,value.en,...value.extra]){
     assert.match(msg,/@brainpilot\/dsh-lab/)
     assert.match(msg,/@brainpilot\/dsh-neuro-previewer/)
     assert.doesNotMatch(msg,/--allow-incompatible|npm install|dsh plugin add/)
   }
   assert.match(value.zh,/含停用/)
   assert.match(value.en,/disabled/)
 })
}
for(const bad of ['https://example.invalid/Start.html','file://remote/path/Start.html','file:///sub/%0A/Start.html','file:///sub/%2F/Start.html','file:///sub/%E2%80%AE/Start.html','file:///sub/Start.html?url=other','file:///dir/Start.html#pkg']){
 test('rejects ambiguous sources: '+bad,()=>assert.equal(builtIn(bad).path,''))
}
for(const value of ['brainpilot-dsh-neuro-previewer-0.2.0-alpha.5.tgz','anything.tgz','../'+filename,'a\n'+filename,'</script>','@brainpilot/dsh-lab']){
 test('rejects wrong archive or source '+JSON.stringify(value),()=>assert.throws(()=>renderStart({filename:value,sha256})))
}
test('rejects invalid digest, relative path, hostile control characters and unrecognized locale',()=>{
 for(const invalid of ['0'.repeat(63),'G'.repeat(64),'<script>',null])assert.throws(()=>renderStart({filename,sha256:invalid}))
 for(const path of ['bare/','//host/file/','/unsafe/../','/unsafe/;','/foo\n/'])assert.throws(()=>agentRequest(path+filename))
 assert.throws(()=>agentRequest('/path/'+filename,'invalid'))
})
