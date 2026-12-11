/** The tags a shader fill can go on (.context/specs/shaders.md): they can hold a shadow root, and the frame runtime
 *  does not edit their text in place. Its own module, so the frame's shader loader takes it without the catalog. */
export const SHADER_HOST_TAGS: readonly string[] = [
  'div',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'main',
  'nav',
  'body',
]
