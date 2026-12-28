import { useId } from 'react'
import { MAX_CARD_CHARS } from '../../shared/cardPrompt'
import { useT } from '../lib/i18n'
import { Note } from './ui/note'

export function usePromptLimit(prompt: string, includesDraftInstructions = false) {
  const id = useId()
  const t = useT()
  const count = prompt.length
  const tooLong = count > MAX_CARD_CHARS
  return {
    tooLong,
    inputProps: {
      'aria-invalid': tooLong || undefined,
      'aria-describedby': tooLong ? id : undefined,
    },
    notice: (
      <Note id={id} role="status" tone="error" size="sm" className="block text-label">
        {tooLong &&
          t(includesDraftInstructions ? 'panels.promptDraftsTooLong' : 'panels.promptTooLong', {
            count,
            limit: MAX_CARD_CHARS,
          })}
      </Note>
    ),
  }
}
