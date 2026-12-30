// Verify the independent, immutable BrainPilot documents offline. No installation or downloads.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, lstatSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const hash = data => createHash('sha256').update(data).digest('hex')
const folder = fileURLToPath(new URL('../brainpilot-assets/', import.meta.url))
const assets = {
  atlas: {file:'atlas.html', sha256:'b47ae0b4cd4461ef335f94d23f2e1ccdf3751bf7b13173670f6f8e5bbe47259f', bytes:4583274},
  reader: {file:'reader.json', sha256:'28670aa8cee4f806ce037bd75e940400776f56575baf426d338a78a6f065c531', bytes:180957},
}
const manifest = Buffer.from(JSON.stringify({version:'0.4.1',assets},null,2)+'\n')
const pins = [
  [assets.atlas.file, assets.atlas.sha256, 'brainpilot-public-maps-0.4.1.html'],
  [assets.reader.file, assets.reader.sha256, 'packages/web/src/local-viewer/brain-lab/edf/assets/offline-28670aa8cee4f806.json'],
  ['AGPL-3.0-only.txt','8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef','LICENSE'],
  ['build-public-atlas.cjs','0ef7715f83eeb9e420d281f367d55025fa2b0d7e39b3ae45a3c311380c0d831d','build-public-atlas.cjs'],
  ['README.md','040ba72cda2add4fd4fd928950e72bc897e8ec7078faea55b0fbe77055f46ecc','README.md'],
  ['SHA256SUMS',null,'SHA256SUMS'],
]
const [mode, repo, attachments] = process.argv.slice(2)
const files = new Map()
for (const [name, digest, source] of pins) {
  const root = name === 'reader.json' || name === 'AGPL-3.0-only.txt' ? repo : attachments
  const path = mode === '--prepare' ? resolve(root,source) : join(folder,name)
  assert(lstatSync(path).isFile(), 'Expected regular file: '+name)
  const bytes = readFileSync(path)
  if (digest) assert.equal(hash(bytes),digest,name)
  else assert.equal(bytes.toString(), [pins[4],pins[0],pins[3]].map(([_,h,s]) => h+'  '+s+'\n').join(''))
  files.set(name,bytes)
}
files.set('manifest.json',manifest)
if (mode === '--prepare' && process.argv.length === 5) {
  // Write only into a new directory, after verifying every input.
  mkdirSync(folder)
  for (const [name,data] of files) writeFileSync(join(folder,name),data,{flag:'wx'})
} else {
  assert(!mode || mode === '--check', 'Expected --check or --prepare SOURCE_ROOT RELEASE_DIRECTORY')
  assert.deepEqual(readFileSync(join(folder,'manifest.json')),manifest)
}
console.log(manifest.toString().trim())
