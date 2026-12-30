// Build only. Never runs DSH, installs dependencies or contacts a registry.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, chmodSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderStart } from './start/render.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1].trim()))
  throw new Error('Usage: npm run bundle -- --out /new/directory')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (pkg.name !== '@brainpilot/dsh-lab' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version))
  throw new Error('Unexpected package identity')
const output = args.length ? resolve(args[1]) : mkdtempSync(join(tmpdir(), 'brainpilot-lab-'))
if (args.length) mkdirSync(output, { mode: 0o700 }) // Never reuse an earlier build.
const npm = process.env.npm_execpath
const invoke = (file, argv, capture = false, cwd = root) => execFileSync(file, argv, {
  cwd, encoding: 'utf8', stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  env: { ...process.env, npm_config_offline: 'true', npm_config_update_notifier: 'false' },
})
const runNpm = (argv, capture, cwd) => npm
  ? invoke(process.execPath, [npm, ...argv], capture, cwd)
  : invoke('npm', argv, capture, cwd)
runNpm(['run', 'check'])
invoke(process.execPath, ['--test', 'distribution/start/render.test.mjs'])
// npm tar headers preserve checkout permission bits. Normalize a disposable
// copy of the precise dry-run inventory, never the contributor's files.
const [dry] = JSON.parse(runNpm(['pack', '--ignore-scripts', '--dry-run', '--json'], true))
const stage = mkdtempSync(join(tmpdir(), 'lab-pack-'))
let packed
try {
  for (const { path } of dry.files) {
    const src = join(root, path)
    if (isAbsolute(path) || path.split(/[\\/]/).includes('..') || realpathSync(src) !== src)
      throw new Error('Unsafe package member')
    const file = join(stage, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, readFileSync(src), { flag: 'wx' })
    chmodSync(file, path === 'scripts/download-real-data.sh' ? 0o755 : 0o644)
  }
  packed = JSON.parse(runNpm(['pack', '--ignore-scripts', '--json', '--pack-destination', output], true, stage))
} finally {
  rmSync(stage, { recursive: true, force: true })
}
const [entry] = packed
const filename = 'brainpilot-dsh-lab-' + pkg.version + '.tgz'
if (packed.length !== 1 || entry.files.length !== dry.files.length || entry.name !== pkg.name || entry.version !== pkg.version ||
    entry.filename !== filename || basename(filename) !== filename) throw new Error('Unexpected npm pack result')
const data = readFileSync(join(output, filename))
const hash = alg => createHash(alg).update(data).digest(alg === 'sha512' ? 'base64' : 'hex')
if (entry.integrity !== 'sha512-' + hash('sha512')) throw new Error('Archive integrity check failed')
const sha256 = hash('sha256')
const write = (file, text) => writeFileSync(join(output, file), text, { flag: 'wx', mode: 0o600 })
write('Start.html', renderStart({ filename, sha256 }))
write('INSTALL.md', readFileSync(join(root, 'distribution/install-template.md'), 'utf8')
  .replaceAll('__LAB_TARBALL__', filename).replaceAll('__LAB_SHA256__', sha256)
  .replaceAll('__LAB_COUNT__', String(entry.files.length)))
write('npm-pack.json', JSON.stringify(entry, null, 2) + '\n')
invoke(process.platform === 'win32' ? 'python' : 'python3',
  ['-IB', 'distribution/envelope.py', output, filename, sha256])
const zip = join(output, 'BrainPilot-Lab.zip')
if (!existsSync(zip)) throw new Error('Missing bundle')
console.log('Verified local package:', filename, sha256)
console.log('Extract this ZIP on the DSH host:', zip)
