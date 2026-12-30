import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { posix, win32 } from 'node:path'

const messages = [
  '请用 DSH 内置插件管理器检查 @brainpilot/dsh-lab 和旧包 @brainpilot/dsh-neuro-previewer。先列前 2 个插件包，再从下一页起每页 100 个，查到末页。任一包已安装（含停用）或清单不完整就停止，不覆盖、不删除。确认两者都未安装后，只把下面的本机压缩包路径原样交给 install_bundle 的 target，安装并启用 BrainPilot Lab。检查和安装时逐次发起 DSH 单次审批弹窗，口头同意不能代替批准。不用终端，不改其他设置。',
  'Use the DSH plugin manager to check @brainpilot/dsh-lab and the old package @brainpilot/dsh-neuro-previewer. List the first 2 bundles, then 100 per page from the next cursor to the end. Stop if either is installed, even if disabled, or the list is incomplete. Do not remove or replace anything. Only after confirming both are absent, pass the exact local archive path below as the target of install_bundle to install and enable BrainPilot Lab. Request native one-time approval for each check and install. Chat replies are not approval. No terminal or other settings changes.',
]

function isArchive(filename) {
  return typeof filename === 'string' && filename.length <= 128 &&
    /^brainpilot-dsh-lab-\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?\.tgz$/.test(filename)
}

export function agentRequest(path, lang='zh') {
  if (typeof path !== 'string' || !['zh','en'].includes(lang)) throw new Error('Invalid local request')
  const windows = /^[A-Za-z]:\\/.test(path)
  const parts = path.split(windows ? '\\' : '/')
  if (!(windows ? win32 : posix).isAbsolute(path) || path.startsWith('//') || (!windows && path.includes('\\'))
      || /[\p{C}\u2028\u2029<>`$|;&!{}]/u.test(path) || parts.some(p=>p==='..'||p==='.')
      || !isArchive(parts.at(-1))) throw new Error('Expected a local BrainPilot Lab archive')
  return messages[lang==='zh'?0:1] + '\n' + JSON.stringify(path)
}

export function renderStart({filename,sha256}) {
  if (!isArchive(filename) || typeof sha256!=='string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Expected the exact Lab tarball name and lowercase SHA-256')
  }
  const template=readFileSync(new URL('./template.html',import.meta.url),'utf8')
  const filled=template.replaceAll('__LAB_ARCHIVE__',filename)
    .replace('__LAB_DIGEST__',sha256)
    .replace('__LAB_PROMPTS__',()=>JSON.stringify(messages))
  const scripts=Array.from(filled.matchAll(/<script>([\s\S]*?)<\/script>/g))
  if (scripts.length!==1) throw new Error('Expected one inline script')
  const hash=createHash('sha256').update(scripts[0][1].replace(/\r\n?/g,'\n')).digest('base64')
  const result=filled.replace('__LAB_CSP__',hash)
  if (/__LAB_/.test(result)) throw new Error('Unresolved install template')
  return result
}
