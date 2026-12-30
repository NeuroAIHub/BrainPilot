// Usage: node verify.mjs REVIEW.md REPORT.md [PLOT.png]
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const sha=value=>createHash('sha256').update(value).digest('hex')
try {
  const [audit,report,plot]=process.argv.slice(2)
  const md=readFileSync(audit,'utf8')
  const split=md.lastIndexOf('\n```json\n')
  assert(split>0 && md.endsWith('\n```\n'))
  const payload=JSON.parse(md.slice(split+9,-5))
  assert.equal(payload.format,'bp-review-v1')
  assert.equal(sha(md.slice(0,split)),payload.markdown)
  assert.equal(sha(payload.manifest),payload.digest)
  const [v,input,doc,png,author,reviewer,ok,notes]=JSON.parse(payload.manifest)
  assert(v==='paired-v1' && typeof ok==='boolean' && Array.isArray(notes) && notes.length)
  assert.equal(payload.status,ok?'complete':'revise')
  assert.equal(sha(readFileSync(report)),doc)
  assert(readFileSync(report,'utf8').includes(input))
  assert.equal(process.argv.length,png?5:4)
  if(png)assert.equal(sha(readFileSync(plot)),png)
  if(author)assert(reviewer && reviewer.sessionId!==author.sessionId && (!ok||reviewer.reviewStatus==='passed'))
  console.log(JSON.stringify({matches:true,status:payload.status,mode:author?'agent':'local',report:doc,...(png?{png}:{})}))
} catch {
  console.error('Cannot verify. Use the exact files: node verify.mjs REVIEW.md REPORT.md [PLOT.png]')
  process.exitCode=1
}
