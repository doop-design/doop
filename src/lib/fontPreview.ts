import type { CustomFont } from '../../shared/fonts'

// FontFaceSet is shared with the editor, so uploaded faces need a private family name.
export const previewFamily = (font: CustomFont) => `doop-preview-${font.id}`
const loadedPreviews = new Set<string>()

export function loadPreview(font: CustomFont) {
  if (loadedPreviews.has(font.id)) return
  loadedPreviews.add(font.id)
  try {
    const face = new FontFace(previewFamily(font), `url(${JSON.stringify(font.url)})`, {
      weight: font.weight,
      style: font.style,
    })
    document.fonts.add(face)
    face.load().catch(() => loadedPreviews.delete(font.id))
  } catch {
    loadedPreviews.delete(font.id)
  }
}

export function previewFace(faces: CustomFont[]): CustomFont | undefined {
  return faces.find((f) => f.style === 'normal' && (f.weight === '400' || f.weight.includes(' '))) ?? faces[0]
}

export function fontName(value: string) {
  return (
    value
      .match(/^(?:"([^"]+)"|'([^']+)'|([^,]+))/)
      ?.slice(1)
      .find(Boolean)
      ?.trim() ?? value
  )
}
