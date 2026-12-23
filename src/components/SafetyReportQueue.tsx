import { useEffect, useState } from 'react'
import type { ReportKind, SafetyReport } from '../../shared/contentSafety'
import { adminApi, type AdminCanvas, type AdminUser } from '../lib/api'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { timeAgo } from '../lib/time'
import { ConfirmDialog } from './ui/alert-dialog'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Card } from './ui/card'
import { SyncIcon } from './ui/icons'

const kindLabel = {
  user: 'admin.safetyUser',
  comment: 'admin.safetyComment',
  frame: 'admin.safetyFrame',
  task: 'admin.safetyTask',
} as const satisfies Record<ReportKind, PlainMessageKey>

function canvasPath(report: SafetyReport) {
  const path = `/c/${encodeURIComponent(report.canvasId)}`
  if (!report.targetId || (report.kind !== 'frame' && report.kind !== 'comment')) return path
  return `${path}?${report.kind}=${encodeURIComponent(report.targetId)}`
}

interface Props {
  canvases: AdminCanvas[]
  users: AdminUser[]
  onViewAs: (userId: string, path: string) => Promise<void>
  onBan: (user: AdminUser) => void
}

export function SafetyReportQueue({ canvases, users, onViewAs, onBan }: Props) {
  const t = useT()
  const [reports, setReports] = useState<SafetyReport[] | null>(null)
  const [revision, setRevision] = useState(0)
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [resolved, setResolved] = useState(false)

  useEffect(() => {
    let live = true
    adminApi.safetyReports().then(
      (rows) => {
        if (live) setReports(rows)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [revision])

  function refresh(afterResolve = false) {
    setResolved(afterResolve)
    setFailed(false)
    setResolveError(null)
    setReports(null)
    setRevision((r) => r + 1)
  }

  async function resolve(id: string) {
    setConfirm(null)
    setResolving(true)
    setResolved(false)
    setResolveError(null)
    try {
      await adminApi.resolveSafetyReport(id)
      refresh(true)
    } catch {
      setResolveError(id)
    } finally {
      setResolving(false)
    }
  }

  const accounts = new Map(users.map((user) => [user.id, user]))
  const loading = !reports && !failed
  return (
    <section className="mt-5 max-w-[1000px]" aria-label={t('admin.safetyNav')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-heading font-semibold">{t('admin.safetyNav')}</h2>
          <p className="mt-1 text-body text-ink-faint">{t('admin.safetyHint')}</p>
        </div>
        <Button variant="ghost" disabled={loading || resolving} onClick={() => refresh()}>
          <SyncIcon /> {t(failed ? 'admin.tryAgain' : 'admin.safetyRefresh')}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="mt-4 text-copy text-accent-ink">
          {t('admin.safetyLoadFailed')}
        </p>
      )}
      <div role="status" className="mt-3 text-copy text-ink-soft">
        {resolved && <p>{t('admin.safetyResolved')}</p>}
        {loading && <p>{t('admin.loading')}</p>}
        {reports?.length === 0 && <p>{t('admin.safetyEmpty')}</p>}
      </div>
      <ol className="grid gap-3">
        {reports?.map((report) => {
          const canvas = canvases.find((item) => item.id === report.canvasId)
          const owner = accounts.get(report.canvasOwnerId ?? canvas?.ownerId ?? '')
          // Only the server can attribute a report. The owner need not be its subject.
          const subject = report.subjectId ? accounts.get(report.subjectId) : undefined
          const href = canvasPath(report)
          return (
            <li key={report.id} className="min-w-0">
              <Card tone="flat" className="p-4 text-copy wrap-anywhere">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="outline">{t(kindLabel[report.kind])}</Badge>
                  <time className="text-label text-ink-faint" dateTime={new Date(report.createdAt).toISOString()}>
                    {timeAgo(report.createdAt)}
                  </time>
                </div>
                <h3 className="mt-2 font-medium">{report.reason}</h3>
                {report.details && <p className="mt-1 whitespace-pre-wrap text-ink-soft">{report.details}</p>}
                <dl className="mt-3 grid gap-1 text-body sm:grid-cols-[auto_1fr] sm:gap-x-3">
                  <dt className="text-ink-faint">{t('admin.safetyCanvas')}</dt>
                  <dd>
                    {canvas && <span className="mr-2">{canvas.name}</span>}
                    <code>{report.canvasId}</code>
                  </dd>
                  <dt className="text-ink-faint">{t('admin.safetyTarget')}</dt>
                  <dd>{report.targetId ? <code>{report.targetId}</code> : t('admin.safetyDeletedAccount')}</dd>
                  {subject && (
                    <>
                      <dt className="text-ink-faint">{t('admin.safetySubject')}</dt>
                      <dd className="flex flex-wrap items-center gap-2">
                        <span>
                          {subject.name} · {subject.email}
                        </span>
                        {subject.banned ? (
                          <Badge tone="banned">{t('admin.banned')}</Badge>
                        ) : (
                          subject.role !== 'admin' && (
                            <Button variant="bare-danger" size="sm" onClick={() => onBan(subject)}>
                              {t('admin.ban')}
                            </Button>
                          )
                        )}
                      </dd>
                    </>
                  )}
                </dl>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
                  {owner && !owner.banned && owner.role !== 'admin' ? (
                    <Button variant="ghost" className="max-w-full" onClick={() => onViewAs(owner.id, href)}>
                      <span className="truncate">{t('admin.safetyView', { name: owner.name })}</span>
                    </Button>
                  ) : (
                    <Button variant="ghost" asChild>
                      <a href={href}>{t('admin.safetyOpen')}</a>
                    </Button>
                  )}
                  <Button disabled={resolving} onClick={() => setConfirm(report.id)}>
                    {t('admin.safetyResolve')}
                  </Button>
                </div>
                {resolveError === report.id && (
                  <p role="alert" className="mt-2 text-accent-ink">
                    {t('admin.safetyResolveFailed')}
                  </p>
                )}
              </Card>
            </li>
          )
        })}
      </ol>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('admin.safetyConfirm')}
        description={t('admin.safetyDescription')}
        confirmLabel={t('admin.safetyResolve')}
        onConfirm={() => {
          if (confirm) void resolve(confirm)
        }}
      />
    </section>
  )
}
