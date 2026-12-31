import {
  changedContent,
  isContentSeen,
  unknownContent,
  type ContentVersion,
  type MadeOn,
} from '../shared/contentVersion.ts'

/** A write of a frame: the version it had, the one it has now (neither where there was or is no frame). */
interface Written {
  id: string
  before?: { updatedAt: number }
  after?: { updatedAt: number }
  htmlChanged: boolean
}

/** Who last changed each frame's HTML since the actor woke, to check a browser's whole document against. */
export class ActorContents {
  private readonly held = new Map<string, ContentVersion>()

  private of(frameId: string, updatedAt: number): ContentVersion {
    const held = this.held.get(frameId)
    return held?.at === updatedAt ? held : unknownContent(updatedAt)
  }

  isSeen(frameId: string, updatedAt: number, madeOn: MadeOn): boolean {
    return madeOn.version <= updatedAt && isContentSeen(this.of(frameId, updatedAt), madeOn)
  }

  /** Once a write is committed, by `author`. */
  note({ id, before, after, htmlChanged }: Written, author?: string) {
    if (!before || !after) return void this.held.delete(id)
    const content = this.of(id, before.updatedAt)
    this.held.set(
      id,
      htmlChanged ? changedContent(content, after.updatedAt, author) : { ...content, at: after.updatedAt },
    )
  }
}
