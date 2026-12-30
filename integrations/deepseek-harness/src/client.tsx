import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarFooterActionOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { NeuroViewerController } from './client/controller.js'
import { NeuroPreviewRow } from './client/tool-row.js'
import { captureDraft } from './client/draft.js'
import { NeuroWorkbench } from './client/lab.js'
import { NeuroPreviewSidebarEntry } from './client/workbench.js'

export const inject = ['slots', 'connection']

export function apply(ctx: ClientContext): void {
  // Record only the IME lifecycle (never the text or target). An unfinished
  // composition in the host has not yet reached its published draft revision.
  let composing=false
  ctx.effect(()=>{
    const begin=()=>{composing=true}
    const end=()=>{composing=false}
    document.addEventListener('compositionstart',begin,true)
    document.addEventListener('compositionend',end,true)
    return ()=>{
      document.removeEventListener('compositionstart',begin,true)
      document.removeEventListener('compositionend',end,true)
    }
  })
  const clientRpc = ctx.connection.rpc as unknown as ClientConnectionRpc
  const controller = new NeuroViewerController(clientRpc)
  // DSH elects one renderer per keyed/list cell. Leave the legacy package
  // (default priority 0) in charge while both copies are enabled.
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', priority: 1, key: 'neuro_preview' },
    (props: ToolCallViewProps) => <NeuroPreviewRow {...props} controller={controller} />,
  ))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', priority: 1, id: 'neuro-previewer-workbench', order: 100, label: 'BrainPilot Lab' },
    () => <NeuroWorkbench controller={controller} draft={()=>captureDraft(ctx,()=>composing)} />,
  ))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
    { name: 'sidebar.footer.action', priority: 1, id: 'neuro-previewer', order: 70, label: 'BrainPilot Lab' },
    ({ wide }: SidebarFooterActionOwnerProps) => <NeuroPreviewSidebarEntry wide={wide} controller={controller} />,
  ))
}
