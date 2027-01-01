import { normalizeThought } from '../../shared/agentPresence.ts'
import { elementIdSelector, isElementId } from '../../shared/elementId.ts'
import type { AgentActivity, AgentActivityKind } from '../../shared/types.ts'

const READ_TOOLS = new Set([
  'get_frame',
  'get_frame_html',
  'get_frame_images',
  'list_frame_versions',
  'get_canvas',
  'list_components',
  'get_component',
  'get_tokens',
  'list_guidelines',
  'get_guidelines',
])

const INSPECT_TOOLS = new Set(['inspect_frame', 'export_layer'])
const SCREENSHOT_TOOLS = new Set(['get_frame_screenshot', 'screenshot_frame'])
const EDIT_TOOLS = new Set([
  'edit_frame_html',
  'set_frame_html',
  'update_frame',
  'restore_frame_version',
  'set_frame_approval',
  'insert_instance',
  'update_instances',
])
const DRAFT_TOOLS = new Set(['begin_frame_rewrite', 'append_frame_rewrite', 'commit_frame_rewrite'])
const STYLE_TOOLS = new Set([
  'create_tokens',
  'set_tokens',
  'set_token_themes',
  'create_component',
  'create_components',
  'update_component',
])
const GENERATE_TOOLS = new Set(['generate_image', 'search_images', 'import_webpage', 'upload_asset', 'upload_font'])
const COMMENT_TOOLS = new Set(['reply_to_comment', 'resolve_comment'])

function kindForTool(toolName: string): AgentActivityKind | null {
  if (READ_TOOLS.has(toolName)) return 'reading'
  if (INSPECT_TOOLS.has(toolName)) return 'inspecting'
  if (SCREENSHOT_TOOLS.has(toolName)) return 'screenshotting'
  if (EDIT_TOOLS.has(toolName)) return 'editing'
  if (toolName === 'append_frame_html') return 'streaming'
  if (toolName === 'create_frame') return 'creating'
  if (DRAFT_TOOLS.has(toolName)) return 'drafting'
  if (STYLE_TOOLS.has(toolName)) return 'styling'
  if (GENERATE_TOOLS.has(toolName)) return 'generating'
  if (COMMENT_TOOLS.has(toolName)) return 'commenting'
  return null
}

function asSelector(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value) return null
  return isElementId(value) ? elementIdSelector(value) : value
}

function asIdSelector(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value) return null
  if (value.startsWith('[')) return value
  return /^[a-zA-Z0-9_-]+$/.test(value) ? elementIdSelector(value) : null
}

function pickSelector(record: Record<string, unknown>): string | null {
  if (Array.isArray(record.selectors)) {
    const first = asSelector(record.selectors[0])
    if (first) return first
  }
  const direct = asSelector(record.selector) ?? asIdSelector(record.element_id) ?? asIdSelector(record.element)
  if (direct) return direct
  const target = asIdSelector(record.target)
  if (target) return target
  if (Array.isArray(record.instances) && record.instances[0] && typeof record.instances[0] === 'object') {
    const instanceId = (record.instances[0] as Record<string, unknown>).instance_id
    return asIdSelector(instanceId)
  }
  return null
}

export function toolActivity(
  toolName: string,
  args: unknown,
  fallbackFrameId?: string | null,
  fallbackThought?: string,
): AgentActivity | null {
  const kind = kindForTool(toolName)
  if (!kind) return null
  const record = args && typeof args === 'object' ? (args as Record<string, unknown>) : {}
  const frameId = typeof record.frame_id === 'string' && record.frame_id ? record.frame_id : (fallbackFrameId ?? null)
  const selector = pickSelector(record)
  const thought = normalizeThought(record.thought) ?? normalizeThought(fallbackThought)
  return {
    kind,
    frameId,
    ...(selector ? { selector } : {}),
    ...(thought ? { thought } : {}),
    at: Date.now(),
  }
}
