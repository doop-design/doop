import { useEffect, useState } from 'react'
import type { AdminUser, AdminWorkspace } from '../../shared/api/admin'
import type { GivenRole } from '../../shared/api/workspaces'
import { adminApi, ApiError, errorMessage } from '../lib/api'
import { useT } from '../lib/i18n'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Callout } from './ui/callout'
import { Field } from './ui/field'
import { IconButton } from './ui/icon-button'
import { CheckIcon, CopyIcon, EyeClosedIcon, EyeIcon, SyncIcon } from './ui/icons'
import { Input } from './ui/input'
import { Modal, ModalActions, ModalLede, ModalTitle } from './ui/modal'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

const NO_WORKSPACE = '__none__'

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGITS = '23456789'
const SYMBOLS = '!@#$%&*-_=+'
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS

function randomChar(alphabet: string): string {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return alphabet[buf[0]! % alphabet.length]!
}

function generatePassword(length = 16): string {
  const chars = [randomChar(UPPER), randomChar(LOWER), randomChar(DIGITS), randomChar(SYMBOLS)]
  while (chars.length < length) chars.push(randomChar(ALL_CHARS))
  const shuffle = new Uint32Array(chars.length)
  crypto.getRandomValues(shuffle)
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffle[i]! % (i + 1)
    const tmp = chars[i]!
    chars[i] = chars[j]!
    chars[j] = tmp
  }
  return chars.join('')
}

function createFailureMessage(err: unknown, t: ReturnType<typeof useT>): string {
  if (!(err instanceof ApiError)) return t('admin.createUserFailed')
  if (err.status === 409) return t('admin.createUserExists')
  if (err.status === 402) return t('admin.addToWorkspaceNeedsPlan')
  if (err.status === 404) return t('admin.addToWorkspaceGone')
  if (err.status === 400) return errorMessage(err, t('admin.createUserInvalid'))
  return errorMessage(err, t('admin.createUserFailed'))
}

interface CreatedResult {
  user: AdminUser
  password: string
  workspaceName: string | null
}

export function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: (user: AdminUser) => void }) {
  const t = useT()
  const [list, setList] = useState<AdminWorkspace[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<'user' | 'admin'>('user')
  const [workspaceId, setWorkspaceId] = useState(NO_WORKSPACE)
  const [workspaceRole, setWorkspaceRole] = useState<GivenRole>('member')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedResult | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)

  function loadWorkspaces() {
    setLoadFailed(false)
    adminApi
      .workspaces()
      .then((next) => {
        setList(next)
        setWorkspaceId((current) =>
          current === NO_WORKSPACE || next.some((w) => w.id === current) ? current : NO_WORKSPACE,
        )
      })
      .catch(() => setLoadFailed(true))
  }

  // oxlint-disable-next-line react/set-state-in-effect -- the list loads once when the dialog opens
  useEffect(() => loadWorkspaces(), [])

  async function submit() {
    const cleanName = name.trim()
    const cleanEmail = email.trim().toLowerCase()
    if (!cleanName || !cleanEmail || password.length < 8 || busy) return
    setBusy(true)
    setError(null)
    try {
      const hasWorkspace = workspaceId !== NO_WORKSPACE
      const result = await adminApi.createUser({
        name: cleanName,
        email: cleanEmail,
        password,
        role,
        ...(hasWorkspace ? { workspaceId, workspaceRole } : {}),
      })
      const { workspaceId: assignedId, ...user } = result
      const workspaceName = assignedId ? (list?.find((w) => w.id === assignedId)?.name ?? null) : null
      onCreated(user)
      setCreated({ user, password, workspaceName })
      setCopied(false)
      setCopyError(false)
    } catch (err) {
      setError(createFailureMessage(err, t))
      if (err instanceof ApiError && err.status === 404) loadWorkspaces()
    } finally {
      setBusy(false)
    }
  }

  async function copyCredentials() {
    if (!created) return
    if (!navigator.clipboard?.writeText) {
      setCopyError(true)
      return
    }
    try {
      await navigator.clipboard.writeText(`Email: ${created.user.email}\nPassword: ${created.password}`)
      setCopied(true)
      setCopyError(false)
    } catch {
      setCopyError(true)
    }
  }

  function resetForm() {
    setCreated(null)
    setName('')
    setEmail('')
    setPassword(generatePassword())
    setShowPassword(false)
    setRole('user')
    setWorkspaceId(NO_WORKSPACE)
    setWorkspaceRole('member')
    setError(null)
    setCopied(false)
    setCopyError(false)
  }

  if (created) {
    return (
      <Modal onClose={onClose} size="md">
        <ModalTitle>{t('admin.createUserDoneTitle')}</ModalTitle>
        <ModalLede>
          {created.workspaceName
            ? t('admin.createUserDoneWithWorkspace', { name: created.user.name, workspace: created.workspaceName })
            : t('admin.createUserDone', { name: created.user.name })}
        </ModalLede>
        <div className="mt-4 flex flex-col gap-2.5 rounded-pill border border-line bg-paper p-3.5 text-body">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink">{created.user.name}</span>
            {created.user.role === 'admin' && <Badge tone="admin">{t('admin.roleAdmin')}</Badge>}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-caption text-ink-faint">{t('admin.createUserEmail')}</span>
            <span className="break-all font-mono text-body text-ink">{created.user.email}</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-caption text-ink-faint">{t('admin.createUserPassword')}</span>
            <span className="break-all font-mono text-body text-ink">{created.password}</span>
          </div>
          {created.workspaceName && (
            <div className="flex flex-col gap-1">
              <span className="text-caption text-ink-faint">{t('admin.workspace')}</span>
              <span className="text-body text-ink">{created.workspaceName}</span>
            </div>
          )}
        </div>
        {copyError && (
          <Callout tone="error" className="mt-3">
            {t('admin.copyFailed')}
          </Callout>
        )}
        <ModalActions>
          <Button variant="default" onClick={() => void copyCredentials()}>
            {copied ? <CheckIcon size="rail" /> : <CopyIcon size="rail" />}
            {copied ? t('admin.credentialsCopied') : t('admin.copyCredentials')}
          </Button>
          <Button variant="ghost" onClick={resetForm}>
            {t('admin.createAnother')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('admin.done')}
          </Button>
        </ModalActions>
      </Modal>
    )
  }

  return (
    <Modal onClose={onClose} size="md">
      <ModalTitle>{t('admin.createUserTitle')}</ModalTitle>
      <ModalLede>{t('admin.createUserLede')}</ModalLede>
      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Field label={t('admin.createUserName')} labelVariant="form">
          <Input
            variant="well"
            required
            maxLength={120}
            value={name}
            disabled={busy}
            placeholder={t('admin.createUserNamePlaceholder')}
            aria-label={t('admin.createUserName')}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={t('admin.createUserEmail')} labelVariant="form">
          <Input
            variant="well"
            type="email"
            required
            value={email}
            disabled={busy}
            placeholder={t('admin.createUserEmailPlaceholder')}
            aria-label={t('admin.createUserEmail')}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label={t('admin.createUserPassword')} labelVariant="form">
          <div className="flex items-center gap-2">
            <Input
              variant="mono"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              value={password}
              disabled={busy}
              placeholder={t('admin.createUserPasswordPlaceholder')}
              aria-label={t('admin.createUserPassword')}
              onChange={(event) => setPassword(event.target.value)}
            />
            <IconButton
              size="md"
              aria-label={t(showPassword ? 'admin.hidePassword' : 'admin.showPassword')}
              disabled={busy}
              onClick={() => setShowPassword((shown) => !shown)}
            >
              {showPassword ? <EyeClosedIcon size="rail" /> : <EyeIcon size="rail" />}
            </IconButton>
            <Button
              size="sm"
              variant="default"
              disabled={busy}
              onClick={() => {
                setPassword(generatePassword())
                setShowPassword(true)
              }}
            >
              <SyncIcon size="rail" />
              {t('admin.generatePassword')}
            </Button>
          </div>
        </Field>
        <Field label={t('admin.instanceRole')} labelVariant="form">
          <Select value={role} disabled={busy} onValueChange={(value) => setRole(value as 'user' | 'admin')}>
            <SelectTrigger aria-label={t('admin.instanceRole')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="user">{t('admin.instanceRoleUser')}</SelectItem>
              <SelectItem value="admin">{t('admin.instanceRoleAdmin')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={t('admin.createUserWorkspaceOptional')} labelVariant="form">
          <Select value={workspaceId} disabled={busy || (!list && !loadFailed)} onValueChange={setWorkspaceId}>
            <SelectTrigger aria-label={t('admin.createUserWorkspaceOptional')}>
              <SelectValue
                placeholder={
                  list
                    ? t('admin.defaultWorkspaceNone')
                    : loadFailed
                      ? t('admin.addToWorkspaceLoadFailed')
                      : t('admin.loading')
                }
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_WORKSPACE}>{t('admin.defaultWorkspaceNone')}</SelectItem>
              {list?.map((workspace) => (
                <SelectItem key={workspace.id} value={workspace.id}>
                  {workspace.name} · {t('admin.memberCount', { count: workspace.memberCount })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {loadFailed && (
          <Button variant="link" size="inline" className="self-start" onClick={loadWorkspaces}>
            {t('admin.tryAgain')}
          </Button>
        )}
        {workspaceId !== NO_WORKSPACE && (
          <Field label={t('admin.workspaceRole')} labelVariant="form">
            <Select
              value={workspaceRole}
              disabled={busy}
              onValueChange={(value) => setWorkspaceRole(value as GivenRole)}
            >
              <SelectTrigger aria-label={t('admin.workspaceRole')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">{t('admin.workspaceRoleMember')}</SelectItem>
                <SelectItem value="admin">{t('admin.workspaceRoleAdmin')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}
        {error && <Callout tone="error">{error}</Callout>}
        <ModalActions>
          <Button variant="bare" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !name.trim() || !email.trim() || password.length < 8}
          >
            {t('admin.createUserSubmit')}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  )
}
