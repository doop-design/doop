import type { MappedText } from '../../shared/frameMap'
import type { AgentTask, ClientCanvas, DesignDecision, ElementComment } from '../../shared/types'
import type { HistoryEntry } from './history'
import type { Tool } from './tools'

export const MAX_CACHED_CANVASES = 5

export interface CachedCanvas {
  canvas: ClientCanvas
  activePageId: string | null
  stalePages: Record<string, true>
  pendingFrames: Record<string, true>
  tasks: AgentTask[]
  comments: ElementComment[]
  decisions: DesignDecision[]
  selectedIds: string[]
  selectedId: string | null
  selectedSectionId: string | null
  selectedSectionIds: string[]
  tool: Tool
  references: Map<string, MappedText>
  history: { undo: HistoryEntry[]; redo: HistoryEntry[] }
}

let activeScope: string | null = null
const entries = new Map<string, CachedCanvas>()
/* Canvases evicted while still mounted must not be re-saved by unmount cleanup. */
const skipNextSave = new Set<string>()

export function canvasCacheScope(userId: string | undefined, guest: boolean): string | null {
  if (guest) return 'guest'
  return userId ?? null
}

export function setCanvasCacheScope(scope: string | null): boolean {
  if (scope === activeScope) return false
  activeScope = scope
  entries.clear()
  skipNextSave.clear()
  return true
}

export function beginCanvasVisit(canvasId: string): void {
  skipNextSave.delete(canvasId)
}

export function getCachedCanvas(canvasId: string, scope: string | null): CachedCanvas | undefined {
  if (!scope || activeScope !== scope) return undefined
  const hit = entries.get(canvasId)
  if (!hit) return undefined
  entries.delete(canvasId)
  entries.set(canvasId, hit)
  return hit
}

export function saveCachedCanvas(canvasId: string, scope: string | null, entry: CachedCanvas): void {
  if (skipNextSave.delete(canvasId)) return
  if (!scope) return
  if (activeScope !== scope) {
    entries.clear()
    activeScope = scope
  }
  entries.delete(canvasId)
  entries.set(canvasId, entry)
  while (entries.size > MAX_CACHED_CANVASES) {
    const oldest = entries.keys().next().value
    if (oldest === undefined) break
    entries.delete(oldest)
  }
}

export function evictCachedCanvas(canvasId: string): void {
  entries.delete(canvasId)
  skipNextSave.add(canvasId)
}

export function clearCanvasCache(): void {
  entries.clear()
  skipNextSave.clear()
  activeScope = null
}
