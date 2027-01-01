import { useEffect, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import { NEW_COMMENT, useStore } from '../lib/store'
import { useCommentReply, type PostReply } from './use-comment-reply'

function refusedDraft(): string | undefined {
  const drafts = Object.entries(useStore.getState().commentReplyDrafts)
  return drafts.find(([id, draft]) => id.startsWith(NEW_COMMENT) && draft.failed)?.[0]
}

/** The draft of a comment that starts a thread. One that is being sent or was refused outlives its box, and the next
 *  box opens with a refused one. Any other goes with its box. */
export function useNewComment(post: PostReply, onPosted: () => void) {
  const canvasId = useStore((s) => s.canvas?.id ?? '')
  const [id] = useState(() => refusedDraft() ?? NEW_COMMENT + nanoid())
  const { onSend, ...draft } = useCommentReply({ id, canvasId }, post)
  const isOpen = useRef(false)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
      useStore
        .getState()
        .updateCommentReplyDraft(canvasId, id, (d) => (d.sending || d.failed ? d : { text: '', mentions: [] }))
    }
  }, [canvasId, id])

  return {
    ...draft,
    onSend: async (mentions: string[]) => {
      if ((await onSend(mentions)) && isOpen.current) onPosted()
    },
  }
}
