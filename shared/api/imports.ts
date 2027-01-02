import { z } from 'zod'
import { MAX_ARCHIVE_BYTES, type DoopArchiveImportResult } from '../doopArchive.ts'
import type { Frame } from '../types.ts'
import { actor, anyText, orIgnored } from './fields.ts'
import { json, type RouteTable } from './route.ts'

export type { DoopArchiveImportResult }

/* Pages of a website as frames, and portable `.doop.zip` archives. */

interface DiscoveredPage {
  url: string
  title: string
}

export interface DiscoveredSite {
  siteUrl: string
  pages: DiscoveredPage[]
  truncated: boolean
}

export interface WebsiteImportResult {
  frames: Frame[]
  failures: { url: string; error: string }[]
}

export const importRoutes = {
  /** the pages of a site, to pick from: nothing is on the canvas yet */
  'POST /api/canvases/:id/import/discover': { body: z.object({ url: anyText }), answer: json<DiscoveredSite>() },
  /** the page at `url`, or the ones picked of a site (`urls`): one that fails is named beside the
   *  frames of the others */
  'POST /api/canvases/:id/import': {
    body: z.object({ url: anyText.optional(), urls: orIgnored(z.array(anyText)), actor }),
    answer: json<Frame | WebsiteImportResult>(),
  },
  /** import a portable `.doop.zip` archive (single canvas or whole workspace) */
  'POST /api/import/doop': {
    query: z.object({
      workspaceId: orIgnored(z.string().min(1)),
      folderId: orIgnored(z.string().min(1)),
      name: orIgnored(z.string().min(1).max(120)),
      mergeWorkspace: orIgnored(z.enum(['0', '1'])),
    }),
    file: MAX_ARCHIVE_BYTES,
    answer: json<DoopArchiveImportResult>(),
  },
} satisfies RouteTable
