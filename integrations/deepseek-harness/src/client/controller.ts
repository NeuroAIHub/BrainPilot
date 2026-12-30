import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AnyInteractiveViewRequest,
  NeuroWorkspaceListing,
  NeuroWorkspaceSummary,
  WireAnyInteractivePreviewView,
  WireInteractiveDataset,
} from '../core/types.js'

export interface ViewerSnapshot {
  readonly visible: boolean
  readonly loading: boolean
  readonly dataset?: WireInteractiveDataset
  readonly view?: WireAnyInteractivePreviewView
  readonly workspaces?: readonly NeuroWorkspaceSummary[]
  readonly listing?: NeuroWorkspaceListing
  readonly error?: string
  readonly demo?: boolean
}

const CLOSED: ViewerSnapshot = Object.freeze({ visible: false, loading: false })

function resultValue<T>(result: Awaited<ReturnType<ClientConnectionRpc['call']>>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value as T
}

export class NeuroViewerController {
  #snapshot: ViewerSnapshot = CLOSED
  #listeners = new Set<() => void>()
  #request?: AbortController
  #generation = 0

  constructor(private readonly rpc: ClientConnectionRpc) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  readonly getSnapshot = (): ViewerSnapshot => this.#snapshot

  show(path?: string): void {
    const { error: _error, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, visible: true })
    if (path !== undefined) void this.open(path)
  }

  async library(endpoint: 'skills' | 'methods' | 'method', payload: Record<string, string>, signal: AbortSignal): Promise<unknown> {
    return resultValue(await this.rpc.call('/neuro-preview', endpoint, payload, signal))
  }

  async task(payload: Record<string,unknown>, signal: AbortSignal): Promise<unknown> {
    const reply=await this.rpc.call('/neuro-preview','tasks',payload as Parameters<ClientConnectionRpc['call']>[2],signal)
    if(!reply.ok)throw Error(reply.error.code)
    return reply.value
  }

  async companion(id: 'atlas' | 'reader', signal: AbortSignal): Promise<{html:string;sha256:string}> {
    return resultValue(await this.rpc.call('/neuro-preview', 'companion', { id }, signal))
  }

  clear(): void {
    const previous = this.#snapshot.dataset?.datasetId
    this.#request?.abort()
    this.#generation++
    this.#set({ visible: true, loading: false })
    if (previous) this.#release(previous)
  }

  cancel(): void {
    this.#request?.abort()
    this.#generation++
    const {error: _error, ...current} = this.#snapshot
    this.#set({ ...current, loading: false })
  }

  #release(datasetId:string): void {
    void this.rpc.call('/neuro-preview', 'close', {datasetId}).catch(() => undefined)
  }

  async loadWorkspaces(): Promise<void> {
    const { signal, generation } = this.#beginRequest()
    const { error: _error, listing: _listing, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, visible: true, loading: true })
    try {
      const result = await this.rpc.call('/neuro-preview', 'workspaces', {}, signal)
      if (generation !== this.#generation) return
      const workspaces = resultValue<readonly NeuroWorkspaceSummary[]>(result)
      this.#set({ ...snapshot, visible: true, loading: false, workspaces })
      if (workspaces.length === 1) await this.browse(workspaces[0]?.id ?? '')
    } catch (error) {
      if (signal.aborted || generation !== this.#generation) return
      this.#set({ ...snapshot, visible: true, loading: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async browse(workspaceId: string, path?: string): Promise<void> {
    const { signal, generation } = this.#beginRequest()
    const { error: _error, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, visible: true, loading: true })
    try {
      const listing = await this.listDirectory(workspaceId, path, signal)
      if (generation !== this.#generation) return
      this.#set({
        ...snapshot,
        visible: true,
        loading: false,
        listing,
      })
    } catch (error) {
      if (signal.aborted || generation !== this.#generation) return
      this.#set({ ...snapshot, visible: true, loading: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async listDirectory(
    workspaceId: string,
    path?: string,
    signal?: AbortSignal,
  ): Promise<NeuroWorkspaceListing> {
    const result = await this.rpc.call('/neuro-preview', 'browse', {
      workspaceId,
      ...(path === undefined ? {} : { path }),
    }, signal)
    return resultValue<NeuroWorkspaceListing>(result)
  }

  showWorkspaceRoots(): void {
    const { listing: _listing, error: _error, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, visible: true })
  }

  hide(): void {
    this.#request?.abort()
    this.#generation += 1
    const datasetId = this.#snapshot.dataset?.datasetId
    this.#set(CLOSED)
    if (datasetId !== undefined) {
      void this.rpc.call('/neuro-preview', 'close', { datasetId }).catch(() => undefined)
    }
  }

  async open(path: string, demo = false): Promise<void> {
    const previousId = this.#snapshot.dataset?.datasetId
    const { signal, generation } = this.#beginRequest()
    const { error: _error, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, visible: true, loading: true })
    try {
      const result = await this.rpc.call('/neuro-preview', demo ? 'demo' : 'open', { path }, signal)
      if (generation !== this.#generation) {
        if (result.ok) this.#release((result.value as unknown as WireInteractiveDataset).datasetId)
        return
      }
      const dataset = resultValue<WireInteractiveDataset>(result)
      this.#set({ ...snapshot, visible: true, loading: false, dataset, demo, view: dataset.view })
      if (previousId !== undefined && previousId !== dataset.datasetId) {
        void this.rpc.call('/neuro-preview', 'close', { datasetId: previousId }).catch(() => undefined)
      }
    } catch (error) {
      if (signal.aborted || generation !== this.#generation) return
      this.#set({ ...snapshot, visible: true, loading: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async view(cursor: Omit<AnyInteractiveViewRequest, 'datasetId'>): Promise<void> {
    const dataset = this.#snapshot.dataset
    if (dataset === undefined) return
    const { signal, generation } = this.#beginRequest()
    const { error: _error, ...snapshot } = this.#snapshot
    this.#set({ ...snapshot, loading: true })
    const payload: AnyInteractiveViewRequest = { datasetId: dataset.datasetId, ...cursor } as AnyInteractiveViewRequest
    try {
      const result = await this.rpc.call('/neuro-preview', 'view', payload, signal)
      if (generation !== this.#generation) return
      const view = resultValue<WireAnyInteractivePreviewView>(result)
      this.#set({ ...this.#snapshot, loading: false, view })
    } catch (error) {
      if (signal.aborted || generation !== this.#generation) return
      this.#set({ ...this.#snapshot, loading: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  #beginRequest(): { signal: AbortSignal, generation: number } {
    this.#request?.abort()
    this.#request = new AbortController()
    this.#generation += 1
    return { signal: this.#request.signal, generation: this.#generation }
  }

  #set(snapshot: ViewerSnapshot): void {
    this.#snapshot = Object.freeze(snapshot)
    for (const listener of this.#listeners) listener()
  }
}
