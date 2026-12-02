import { useState } from 'react'
import {
  FRAME_STATUS_CATEGORIES,
  MAX_FRAME_STATUSES,
  MAX_FRAME_STATUS_NAME,
  parseFrameStatuses,
  type FrameStatus,
  type FrameStatusCategory,
} from '../../shared/frameStatuses'
import type { WorkspaceDetail } from '../../shared/types'
import { api, errorMessage } from '../lib/api'
import { posthog } from '../lib/posthog'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { CATEGORY_LABEL, StatusDot } from './FrameApproval'
import { Button } from './ui/button'
import { CardHeader, CardDescription, CardTitle, SettingsCard } from './ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'
import { IconButton } from './ui/icon-button'
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, TrashIcon } from './ui/icons'
import { Input } from './ui/input'
import { Pressable } from './ui/pressable'

/** The colours a status can wear: the palette's neutrals, status colours and brand. */
const SWATCHES = ['#9c9b99', '#6366f1', '#8b5cf6', '#d97706', '#e11d48', '#16a34a', '#0d9488', '#0177d3']

const CATEGORY_MEANING: Record<FrameStatusCategory, PlainMessageKey> = {
  draft: 'workspace.statusesDraftMeaning',
  review: 'workspace.statusesReviewMeaning',
  approved: 'workspace.statusesApprovedMeaning',
  done: 'workspace.statusesDoneMeaning',
}

function newId(): string {
  return `s${Math.random().toString(36).slice(2, 10)}`
}

/** Workspace → General → Frame statuses: the statuses its canvases' frames
 *  move through, grouped by their fixed categories. Admins edit; members read. */
export function FrameStatusesCard({
  ws,
  admin,
  onChange,
  onToast,
}: {
  ws: WorkspaceDetail
  admin: boolean
  onChange: () => void
  onToast: (message: string) => void
}) {
  const t = useT()
  const [draft, setDraft] = useState<FrameStatus[]>(ws.frameStatuses)
  /* the list as last saved: from the details, or from our own save's answer, which lands before the details
     are fetched again */
  const [seen, setSeen] = useState(ws.frameStatuses)
  const dirty = JSON.stringify(draft) !== JSON.stringify(seen)
  /* fresh details (another admin's change, our reload) replace the list unless it is being edited */
  const [incoming, setIncoming] = useState(ws.frameStatuses)
  if (ws.frameStatuses !== incoming) {
    setIncoming(ws.frameStatuses)
    setSeen(ws.frameStatuses)
    if (!dirty) setDraft(ws.frameStatuses)
  }
  const [busy, setBusy] = useState(false)
  const problem = dirty ? parseFrameStatuses(draft) : undefined
  const error = typeof problem === 'string' ? problem : undefined

  function update(id: string, patch: Partial<FrameStatus>) {
    setDraft((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }
  function move(id: string, by: -1 | 1) {
    setDraft((list) => {
      const status = list.find((s) => s.id === id)
      if (!status) return list
      const same = list.filter((s) => s.category === status.category)
      const at = same.indexOf(status)
      const other = same[at + by]
      if (!other) return list
      const i = list.indexOf(status)
      const j = list.indexOf(other)
      const next = [...list]
      next[i] = other
      next[j] = status
      return next
    })
  }
  function add(category: FrameStatusCategory) {
    setDraft((list) => {
      const last = list.reduce((at, s, i) => (s.category === category ? i : at), -1)
      const status: FrameStatus = {
        id: newId(),
        name: t('workspace.statusesNewName'),
        color: SWATCHES[1]!,
        category,
      }
      return [...list.slice(0, last + 1), status, ...list.slice(last + 1)]
    })
  }
  function remove(id: string) {
    setDraft((list) => list.filter((s) => s.id !== id))
  }

  async function save(statuses: FrameStatus[] | null) {
    setBusy(true)
    try {
      const summary = await api.setWorkspaceFrameStatuses(ws.id, statuses)
      posthog.capture('workspace_frame_statuses_changed', {
        count: summary.frameStatuses.length,
        custom: summary.frameStatusesCustom,
      })
      setDraft(summary.frameStatuses)
      setSeen(summary.frameStatuses)
      onChange()
      onToast(t('workspace.statusesSaved'))
    } catch (caught) {
      onToast(errorMessage(caught, t('workspace.statusesFailed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard>
      <CardHeader>
        <CardTitle>{t('workspace.statusesTitle')}</CardTitle>
        <CardDescription>{t('workspace.statusesDescription')}</CardDescription>
      </CardHeader>
      {FRAME_STATUS_CATEGORIES.map((category) => {
        const items = draft.filter((s) => s.category === category)
        return (
          <section
            key={category}
            className="border-b border-line-soft px-4 py-3 last:border-b-0 sm:px-[22px]"
            aria-label={t(CATEGORY_LABEL[category])}
          >
            <div className="mb-2 flex items-baseline gap-2">
              <span className="text-label font-medium text-ink">{t(CATEGORY_LABEL[category])}</span>
              <span className="text-caption text-ink-faint">{t(CATEGORY_MEANING[category])}</span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {items.map((status, index) => (
                <li key={status.id} className="flex items-center gap-2" data-status={status.id}>
                  {admin ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Pressable
                          disabled={busy}
                          className="flex size-8 flex-none items-center justify-center rounded-row hover:bg-paper-deep"
                          aria-label={t('workspace.statusesColor', { name: status.name })}
                        >
                          <StatusDot status={status} />
                        </Pressable>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent width="sm" align="start">
                        <div className="grid grid-cols-4 gap-1 p-1">
                          {SWATCHES.map((color) => (
                            <DropdownMenuItem
                              key={color}
                              className="justify-center"
                              aria-label={color}
                              disabled={busy}
                              onSelect={() => update(status.id, { color })}
                            >
                              <StatusDot status={{ ...status, color }} />
                            </DropdownMenuItem>
                          ))}
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="flex size-8 flex-none items-center justify-center">
                      <StatusDot status={status} />
                    </span>
                  )}
                  {admin ? (
                    <Input
                      variant="well"
                      className="max-w-[320px]"
                      value={status.name}
                      maxLength={MAX_FRAME_STATUS_NAME}
                      disabled={busy}
                      aria-label={t('workspace.statusesName')}
                      onChange={(event) => update(status.id, { name: event.target.value })}
                    />
                  ) : (
                    <span className="text-body text-ink">{status.name}</span>
                  )}
                  {admin && (
                    <span className="flex items-center">
                      <IconButton
                        size="sm"
                        aria-label={t('workspace.statusesMoveUp', { name: status.name })}
                        disabled={busy || index === 0}
                        onClick={() => move(status.id, -1)}
                      >
                        <ArrowUpIcon size="rail" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        aria-label={t('workspace.statusesMoveDown', { name: status.name })}
                        disabled={busy || index === items.length - 1}
                        onClick={() => move(status.id, 1)}
                      >
                        <ArrowDownIcon size="rail" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="danger"
                        aria-label={t('workspace.statusesRemove', { name: status.name })}
                        disabled={busy || items.length === 1}
                        onClick={() => remove(status.id)}
                      >
                        <TrashIcon size="rail" />
                      </IconButton>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {admin && (
              <Button
                size="inline"
                variant="bare"
                className="mt-2"
                disabled={busy || draft.length >= MAX_FRAME_STATUSES}
                onClick={() => add(category)}
              >
                <PlusIcon size="rail" />
                {t('workspace.statusesAdd')}
              </Button>
            )}
          </section>
        )
      })}
      {admin && (
        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 sm:px-[22px]">
          <Button size="sm" variant="primary" disabled={busy || !dirty || !!error} onClick={() => void save(draft)}>
            {t('common.save')}
          </Button>
          {dirty && (
            <Button size="sm" disabled={busy} onClick={() => setDraft(seen)}>
              {t('common.cancel')}
            </Button>
          )}
          {ws.frameStatusesCustom && !dirty && (
            <Button size="sm" disabled={busy} onClick={() => void save(null)}>
              {t('workspace.statusesReset')}
            </Button>
          )}
          {error ? (
            <span className="text-caption text-accent-ink">{error}</span>
          ) : (
            <span className="text-caption text-ink-faint">{t('workspace.statusesRemoveHint')}</span>
          )}
        </div>
      )}
    </SettingsCard>
  )
}
