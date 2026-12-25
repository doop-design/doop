import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { GUIDE_TOPIC_SUMMARIES, GUIDE_TOPICS, guideFor } from '../../guide.ts'
import {
  describeInspiration,
  INSPIRATION_NO_MATCH_NOTE,
  INSPIRATION_UNAVAILABLE_NOTE,
  INSPIRATION_USAGE_NOTE,
  inspirationSearchEnabled,
  searchInspiration,
} from '../../inspiration.ts'
import * as imageSearch from '../../imageSearch.ts'
import { extensions } from '../../extensions.ts'
import { text, err } from '../responses.ts'
import { searches } from '../rateLimits.ts'
import { agentName, type ToolContext } from '../context.ts'

/** What this server's integrations add to the main guide. */
function extensionGuideLines(): string[] {
  return extensions.flatMap((extension) => extension.mcpGuideLines ?? [])
}

export function registerDiscoveryTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, actorFrom, roleOn, withFeedbackNotice } = ctx

  server.registerTool(
    'get_guide',
    {
      title: 'Read the Doop agent guide',
      description: `Read a Doop guide topic. Call "doop-instructions" first, and again if a long conversation may have dropped it. Load one of the others when a task needs it: ${GUIDE_TOPICS.filter(
        (topic) => topic !== 'doop-instructions',
      )
        .map((topic) => `"${topic}" (${GUIDE_TOPIC_SUMMARIES[topic]})`)
        .join('; ')}.`,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        topic: z.enum(GUIDE_TOPICS).describe('Guide topic to load'),
      },
    },
    async ({ topic }) => {
      const guide = guideFor(topic, extensionGuideLines())
      if (topic !== 'export') return text(guide)
      const downloads = extensions.flatMap(({ publicFrameExport: file }) =>
        file ? [`format "${file.format}": ${file.description}`] : [],
      )
      return text([guide, ...downloads].join('\n'))
    },
  )

  server.registerTool(
    'search_inspiration',
    {
      title: 'Search design inspiration',
      description:
        'Search One Page Love\'s curated gallery of real live sites and SEE a thumbnail of each with its style tags. Call it while writing a design brief, querying genre plus look ("saas landing page, dark minimal"), not the product noun alone, then follow the ONE exemplar that fits best rather than blending several. The catalog is landing and one-page sites, not app screens: for a dashboard, query the product\'s register and take the type, color and density from it. Never embed a thumbnail in a frame.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        ...TOOL_SHAPES.search_inspiration,
        canvas_id: z.string().optional().describe('The canvas you are designing on (lets human feedback reach you)'),
        agent_name: agentName,
      },
    },
    async ({ query, count, canvas_id, agent_name }) => {
      if (!inspirationSearchEnabled()) return text({ ok: true, results: [], note: INSPIRATION_UNAVAILABLE_NOTE })
      if (!searches.take(ownerId ?? agent_name)) return err('search rate limit — wait a minute')
      try {
        const results = await searchInspiration(query, count ?? 4)
        if (results.length === 0)
          return text({ ok: true, results: [], note: `No inspiration for "${query}" — ${INSPIRATION_NO_MATCH_NOTE}.` })
        const thumbs = await Promise.all(results.map((r) => imageSearch.fetchThumb(r.thumb_url)))
        type ResultBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        const content: ResultBlock[] = [
          {
            type: 'text' as const,
            text: `${results.length} exemplar(s) for "${query}" — study each thumbnail with its style facts:`,
          },
        ]
        results.forEach((r, i) => {
          const thumb = thumbs[i]
          if (thumb) content.push({ type: 'image' as const, data: thumb.data, mimeType: thumb.mime })
          content.push({ type: 'text' as const, text: describeInspiration(r, i) })
        })
        content.push({ type: 'text' as const, text: INSPIRATION_USAGE_NOTE })
        const result = { content }
        /* no gate read this canvas's role: its notices go by one read here */
        if (canvas_id) await roleOn(canvas_id)
        return canvas_id ? await withFeedbackNotice(result, canvas_id, actorFrom(agent_name)) : result
      } catch (e) {
        return err(e instanceof Error ? e.message : 'inspiration search failed')
      }
    },
  )
}
