import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import vm from 'node:vm'

const page=readFileSync(new URL('./Start.html',import.meta.url),'utf8')
const script=page.match(/<script>([\s\S]+)<\/script>/)[1]
const file='brainpilot-dsh-neuro-previewer-0.2.0-alpha.5.tgz'
const cspHash=createHash('sha256').update(script).digest('base64')
function inspect(href){
  const ns=vm.createContext({URL,href})
  vm.runInContext(script.slice(0,script.indexOf('const el=')),ns)
  return vm.runInContext('const path=resolvePath(href);({path,zh:request(path,0),en:request(path,1)})',ns)
}
test('self-contained startup page cannot install, access stored data or contact a server',()=>{
  assert.ok(page.includes("script-src 'sha256-"+cspHash+"'"))
  assert.ok(page.includes("default-src 'none'")&&page.includes("connect-src 'none'"))
  assert.doesNotMatch(page,/<(?:link|img|iframe|object|form)\b|\bsrc\s*=|\bhref\s*=|clipboard\.read|navigator\.(?:platform|userAgent)|localStorage|sessionStorage|\beval\(|innerHTML|\.execCommand\(|\bfetch\(/i)
})
for(const [href,dir] of [
 ['file:///Folder/Start.html','/Folder/'],
 ['file:///A/Run%20here/START.HTML','/A/Run here/'],
 ['file:///Second/%E7%A4%BA%E4%BE%8B%20%231/Start.html','/Second/示例 #1/'],
 ['file:///A/One%25/Start.html','/A/One%/'],
 ['file:///Test/%252F/Start.html','/Test/%2F/'],
 ['file:///C:/Study%20Data/Lab/Start.html','C:\\Study Data\\Lab\\'],
 ['file:///Temp/%E8%84%91%20%F0%9F%A7%A0/Start.html','/Temp/脑 🧠/'],
]){
 test('uses one literal sibling and no shell command: '+href,()=>{
  const {path,zh,en}=inspect(href)
  assert.equal(path,dir+file)
  for(const message of [zh,en]){
   assert.equal(message.split('\n').length,2)
   assert.equal(JSON.parse(message.split('\n')[1]),path)
   assert.match(message,/@brainpilot\/dsh-neuro-previewer/)
   assert.doesNotMatch(message,/npm install|dsh plugin add|--allow-incompatible/i)
  }
 })
}
for(const bad of ['https://example.invalid/Start.html','file://other-host/dir/Start.html','file:///dir/a.html','file:///a%2Fb/Start.html','file:///dir/%0A/Start.html','file:///dir/%E2%80%AE/Start.html','file:///dir/Start.html?path=other','file:///dir/Start.html#other']){
 test('refuses ambiguous or remote input: '+bad,()=>assert.equal(inspect(bad).path,''))
}
