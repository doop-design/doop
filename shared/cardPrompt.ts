export const MAX_CARD_CHARS = 4_000

export function promptLengthError(prompt: string): string | undefined {
  if (prompt.length > MAX_CARD_CHARS)
    return `Prompt contains ${prompt.length} characters. Shorten it to ${MAX_CARD_CHARS} or fewer.`
}
