// Repository-side guard only. The installed DSH plugin uses versioned, self-contained documents.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const integration = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('../../', import.meta.url))
const assets = join(integration, 'brainpilot-assets')
const web = join(root, 'packages/web')
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const same = (actual, expected, label) => assert.equal(hash(actual), hash(expected), label)
const run = (file, ...args) => execFileSync(process.execPath, [file, ...args], { cwd: integration, stdio: 'inherit' })

const plugin = json(join(integration, 'package.json'))
const manifest = json(join(root, 'package.json'))
const lock = json(join(root, 'package-lock.json'))
assert.equal(plugin.name, '@brainpilot/dsh-lab')
assert.equal(plugin.repository.directory, 'integrations/deepseek-harness')
assert(!manifest.scripts.release.includes(plugin.name), 'DSH must not join the core release command')
assert(!manifest.workspaces.some(path => path === '*' || path.startsWith('integrations')), 'DSH has its own install')
assert(!Object.keys(lock.packages).some(path => path.startsWith('integrations/') || path.endsWith('/'+plugin.name)))
assert(read(join(root, '.dockerignore')).split(/\r?\n/).includes('integrations/deepseek-harness'))
assert.equal(json(join(integration, 'package-lock.json')).packages[''].name, plugin.name)
assert(read(join(integration,'cordis.patch.yml')).includes("name: '" + plugin.name + "'"))

run('scripts/prepare-brainpilot-assets.mjs', '--check')
run('scripts/prepare-brainpilot-methods.mjs', '--check')
const library = json(join(assets, 'methods.json'))
const skillRoot = join(root, 'packages/skills/skills')
const sourceIds = readdirSync(skillRoot, {recursive:true, withFileTypes:true})
  .filter(entry => entry.isFile() && entry.name === 'SKILL.md')
  .map(entry => entry.parentPath.slice(skillRoot.length + 1).replaceAll('\\','/'))
  .filter(id => id.split('/').length === 2)
  .sort()
// Lab 0.2.0 ships a frozen 76-method snapshot. The separate core workflow
// relies on workspace execution and supporting scripts absent from this bundle.
const deliveryId = '02_Cross-Domain_Foundation/research-delivery'
assert.equal(library.methods.length, 76)
assert.deepEqual([...library.methods.map(m => m.id), deliveryId].sort(), sourceIds, 'Skill inventory changed. Review the DSH method snapshot.')
assert.equal(hash(join(skillRoot, deliveryId, 'SKILL.md')), '9b46fa0814408838f4af286c206bfc05fe24f2015b6d1a1ebbb002f59ad433e1', 'Review the core-only research-delivery workflow.')
for (const method of library.methods) {
  assert.equal(hash(join(skillRoot, method.id, 'SKILL.md')), method.digest, 'Review the DSH copy of ' + method.id)
  assert.equal(createHash('sha256').update(method.text).digest('hex'), method.digest)
}
console.log('Verified method texts:', library.methods.length)

const reader = join(assets, 'reader.json')
same(join(web,'src/local-viewer/brain-lab/edf/assets/offline-'+hash(reader).slice(0,16)+'.json'), reader, 'Reader mismatch')
assert(existsSync(join(root,'node_modules/esbuild/package.json')), 'Install root dependencies before rebuilding shared documents')
const output = mkdtempSync(join(tmpdir(),'brainpilot-companions-'))
try {
  run(join(web,'reader/build.cjs'), output)
  same(join(output,'offline-'+hash(reader).slice(0,16)+'.json'), reader, 'Rebuilt local reader changed')
  // The signed release launcher refuses mismatched root versions. A version-only
  // bump should not force a Lab release. Continue checking all inputs on later roots.
  const base = 'src/components/shell/public-atlas'
  const sources = readdirSync(join(web, base), { recursive: true, withFileTypes: true })
    .filter(file => file.isFile())
    .map(file => join(file.parentPath, file.name).slice(web.length + 1).replaceAll('\\','/'))
  sources.push('src/components/shell/brainDataEntry.css', 'src/styles/tokens.css')
  const snapshot = sources.sort().map(file => [file, hash(join(web, file))])
  const sourceHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
  assert.equal(sourceHash, 'fc9973af66e09abdc66a2055f5c714e62ccd719988c5379c4587fed16cd63752', 'Public map sources changed. Review the pinned companion.')
  same(join(root, 'LICENSE'), join(assets, 'AGPL-3.0-only.txt'), 'Review licence changes')
  if (manifest.version === '0.4.1') {
    run(join(assets,'build-public-atlas.cjs'), root, output)
    same(join(output,'brainpilot-public-maps-0.4.1.html'), join(assets,'atlas.html'), 'Rebuilt public atlas changed')
    console.log('Rebuilt the 0.4.1 public maps byte for byte.')
  } else {
    console.log('Root version differs. Checked the pinned atlas inputs and artifact, without running the 0.4.1 launcher.')
  }
} finally {
  rmSync(output, {recursive:true, force:true})
}
console.log('Shared document and method checks passed.')
