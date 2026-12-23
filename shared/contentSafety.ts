/* Community safety: what a person may report to the instance's admins
   (server/contentSafety.ts, src/components/SafetyReportQueue.tsx). */

export const REPORT_KINDS = ['user', 'comment', 'frame', 'task'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

/** A pending report as the admin queue lists it. */
export interface SafetyReport {
  id: string
  canvasId: string
  /** missing once the canvas is gone, or on one nobody owns */
  canvasOwnerId?: string
  kind: ReportKind
  /** the reported item, or the reported person (null once their account is gone) */
  targetId: string | null
  reason: string
  details: string
  /** the account the report is about, when there is one */
  subjectId: string | null
  createdAt: number
}
