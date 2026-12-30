import { methodLabel, methodSource } from './labels.js'
export { methodLabel, methodSource } from './labels.js'

type MethodChoice = { id: string, name: string, authors: readonly string[], description: string, status?: string }

function checked(value: string, zh: boolean): string {
  if (typeof value !== 'string' || !value.trim() || [...value].length > 600) {
    throw Error(zh ? '请填写 1 到 600 字。' : 'Enter 1 to 600 characters.')
  }
  // Do not turn pasted links, file references or hidden text into an active handoff.
  const plain = value.normalize('NFKC')
  const links = /(?:[a-z][a-z0-9+.-]*:\/\/|file:|www\.|\S+@\S+\.\w+|\]\s*\(|<\/?[a-z][^<>\n]*>|<[!?])/iu
  const paths = /(?:[a-z]:[\\/]|\\\\|~\/|\.\.?\/|(?:^|[\s(（:：'"\x60])\/[\w.\-]|\/(?:users|home|private|var|tmp|srv|workspace|mnt|volumes)\/)/iu
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u.test(value) ||
      links.test(plain) || paths.test(plain)) {
    throw Error(zh ? '请移除文件路径、链接、个人信息或特殊字符。' : 'Remove paths, links, personal details or special characters.')
  }
  return value
}

export function methodNote(method: MethodChoice, question: string, zh: boolean, confirmedSummary?: string) {
  const url = methodSource(method.id)
  if (!url || method.name !== method.id.split('/')[1]) {
    throw Error(zh ? '请从目录重新选择一份方法。' : 'Select one method from the catalogue.')
  }
  const title = methodLabel(method.id, zh)
  const goal = checked(question, zh)
  const note = confirmedSummary ? checked(confirmedSummary, zh) : ''
  const input = [goal, ...(note ? [(zh ? '已核对的摘要' : 'Reviewed summary') + '\n' + note] : [])]
  const request = [
    ...input,
    zh ? '请参考《' + title + '》（' + method.id + '）。请现在用 DSH 弹窗申请这次读取，不必先在聊天里问我。经我同意并读到原文后再引用，否则停止读取。只给计划、待确认项和局限，不读数据或执行命令。'
      : 'Consult ' + title + ' (' + method.id + '). Request the DSH approval prompt now, without asking me first in chat. Cite only after approval and a successful read. Otherwise stop. Give a plan, open questions and limits. Do not access data or run commands.',
  ].join('\n\n')
  const markdown = [
    zh ? '# 继续研究' : '# Continue the study',
    zh ? '## 研究问题' : '## Research question',
    input.map(block => block.split('\n').map(line => '    ' + line).join('\n')).join('\n\n'),
    zh ? '## 指定参考方法' : '## Selected reference',
    '[' + title + '](' + url + ')',
    '`' + method.id + '` · @brainpilot/skills 0.4.1 · AGPL-3.0-only',
    method.status === 'ai-generated'
      ? (zh ? '原方法标为 AI 生成，不代表经过专家审核。' : 'Marked AI-generated. This does not indicate expert review.')
      : (zh ? '原方法未注明审核状态，不能据此认定已通过专家审核。' : 'Review status is unspecified. Do not assume expert review.'),
    zh ? '## 请在 BrainPilot 继续' : '## Continue in BrainPilot',
    zh ? '先按完整分类和名称核对这份方法。请区分我提供的事实、方法中的建议和需要补充的材料。列出第一步、适用条件和下一项验证。未核实资料或未经确认前，不访问数据、不执行分析。'
      : 'Check the full category and name first. Separate my observations from guidance and missing inputs. Identify the first step, prerequisites and next check. Do not access data or run analyses without verification and approval.',
  ].join('\n\n') + '\n'
  return { request, markdown }
}
