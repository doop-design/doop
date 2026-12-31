import { agentKeyOf } from './agentIdentity.ts'
import { isRecord } from './isRecord.ts'
import type { Actor } from './types.ts'

/** When a frame's HTML last changed, and by whom: what a whole document is checked against before it replaces the
 *  frame's. `updatedAt` cannot say it, as moving, renaming or approving a frame advances it too. */
export interface ContentVersion {
  /** the frame's version when this was noted; it says nothing of the frame at another */
  at: number
  /** the version that brought the HTML it has */
  version: number
  /** who alone has changed the HTML since version `since` (`authorOf`) */
  author?: string
  since: number
}

/** The version of a frame that a whole document was made on, and who made it. */
export interface MadeOn {
  version: number
  author?: string
}

export const isMadeOn = (value: unknown): value is MadeOn =>
  isRecord(value) && Number.isFinite(value.version) && (value.author === undefined || typeof value.author === 'string')

/** A frame of which nothing is known: its HTML counts as somebody's work of the version it is at. */
export const unknownContent = (updatedAt: number): ContentVersion => ({
  at: updatedAt,
  version: updatedAt,
  since: updatedAt,
})

/** The content once `author` has changed it, at version `at`. What anybody adds to their own work they have seen; what
 *  they change of somebody else's they need not have. */
export const changedContent = (before: ContentVersion, at: number, author?: string): ContentVersion => ({
  at,
  version: at,
  author,
  since: author !== undefined && author === before.author ? before.since : before.version,
})

/** Is all that the HTML holds in what was read of the frame at `version`, or written by `author` alone since? */
export const isContentSeen = (content: ContentVersion, { version, author }: MadeOn): boolean =>
  version >= (author !== undefined && author === content.author ? content.since : content.version)

/** Who knows a write for their own: an agent by its key, a person by the page they edit in. */
export function authorOf(actor: Pick<Actor, 'kind' | 'name' | 'agentKey' | 'tab'>): string | undefined {
  if (actor.kind === 'agent') return agentKeyOf(actor)
  return actor.tab && `tab ${actor.tab}`
}
