import { z } from 'zod'
import { MAX_STACK_WRITES } from '../shared/frameStack.ts'
import { DEFAULT_SECTION_PADDING, DEFAULT_SECTION_RADIUS } from '../shared/sectionGeometry.ts'
import { section } from './sectionSchemas.ts'

const { id, name, x, y, width, height, color, fillOpacity, stroke, strokeWidth, borderRadius, padding } = section.shape
const pageId = z.string().min(1).optional().describe('Page ID from get_canvas')
const target = { section_id: id.describe('Section ID from list_sections'), pageId }
const bounds = { x: x.optional(), y: y.optional(), width: width.optional(), height: height.optional() }
const appearance = {
  color: color.nullish().describe('Fill in #rrggbb'),
  fillOpacity: fillOpacity.nullish().describe('Fill opacity in percent'),
  stroke: stroke.nullish().describe('Stroke in #rrggbb'),
  strokeWidth: strokeWidth.nullish().describe('Stroke width in pixels, 0 to hide'),
  borderRadius: borderRadius
    .nullish()
    .describe(`Corner radius in screen pixels, default ${DEFAULT_SECTION_RADIUS}. Use 0 for square corners.`),
  padding: padding.nullish().describe(`Space around contents when wrapping, default ${DEFAULT_SECTION_PADDING} px`),
}

export const sectionToolShapes = {
  list_sections: { pageId },
  create_section: {
    name,
    pageId,
    frame_ids: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_STACK_WRITES)
      .optional()
      .describe('Wrap these frames on one page instead of specifying bounds'),
    ...bounds,
    ...appearance,
  },
  update_section: {
    ...target,
    name: name.optional(),
    ...bounds,
    ...appearance,
    fit_to_content: z.boolean().optional().describe('Wrap the current contents using the section padding'),
    align: z
      .enum(['left', 'center', 'right', 'top', 'middle', 'bottom'])
      .optional()
      .describe('Align the contents as one group within the section'),
  },
  delete_section: target,
}

export const sectionToolDescriptions = {
  list_sections:
    'List sections across the canvas or on one page. Each has bounds, appearance, parent_section_id (null at the root), immediate child_section_ids and all nested section_ids and frame_ids. Membership follows positions.',
  create_section:
    'Group a flow under a named section. Pass frame_ids on one page to wrap them, or x, y, width and height for an explicit area. The page defaults to the frames’ page or the first page.',
  update_section:
    'Rename or style a section (null restores a style default). Set x or y to move it with nested sections and unlocked frames. Width and height resize only the section. Use fit_to_content or align separately from bounds. Pass pageId if the section ID occurs on multiple pages.',
  delete_section:
    'Remove a section and keep all frames and nested sections in place. Pass pageId if the section ID occurs on multiple pages.',
}
