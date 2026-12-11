import { useEffect } from 'react'
import { create } from 'zustand'
import type { WorkspaceSummary } from '../../shared/types'
import { api } from './api'
import { useUserEvents } from '../hooks/use-user-events'

/**
 * The teams the signed-in person belongs to (a team is a workspace: its
 * canvases, people, fonts, library and plan), shared by every surface that
 * shows them: the rail's team switcher and the desktop tab groups. Null until
 * the first list arrives. Pages that fetch the list anyway (Home, the rail)
 * hand it in with setTeams, so nothing opens a second stream for it.
 */
export const useTeams = create<{ teams: WorkspaceSummary[] | null }>(() => ({ teams: null }))

let loading: Promise<void> | null = null

/** Read the list again; a call while one is in flight shares it. */
function refreshTeams(): Promise<void> {
  loading ??= api
    .listWorkspaces()
    .then((res) => useTeams.setState({ teams: res.workspaces }))
    .catch(() => {}) // the last list stays; the next read tries again
    .finally(() => {
      loading = null
    })
  return loading
}

/** Put a list a page already fetched, or a write answered with. */
export function setTeams(teams: WorkspaceSummary[]) {
  useTeams.setState({ teams })
}

/** Change one team in place, as a write to it answers. */
export function patchTeam(team: WorkspaceSummary) {
  const { teams } = useTeams.getState()
  if (teams) useTeams.setState({ teams: teams.map((t) => (t.id === team.id ? team : t)) })
}

/** While `enabled`, reads the list when nobody has yet, again when `wanted`
 *  names a team it does not hold (a canvas of a team joined since), and
 *  whenever the server says the person's teams changed (a team's picture or
 *  name, a team joined or left), so a page that stays open keeps up. */
export function useTeamsLoaded(wanted: readonly string[], enabled = true) {
  const teams = useTeams((s) => s.teams)
  useUserEvents((event) => {
    if (event.type === 'canvases' && useTeams.getState().teams !== null) void refreshTeams()
  }, enabled)
  const missing = enabled && (teams === null || wanted.some((id) => !teams.some((t) => t.id === id)))
  useEffect(() => {
    if (missing) void refreshTeams()
  }, [missing])
  return teams
}

/** Whether a canvas belongs under Personal rather than one of the person's
 *  `teams`: a canvas of a workspace they are not in (one they were invited
 *  to) is theirs to find here too. */
export function isPersonalCanvas(canvas: { workspaceId?: string | null }, teams: ReadonlySet<string>): boolean {
  return !canvas.workspaceId || !teams.has(canvas.workspaceId)
}

const LAST_TEAM_KEY = 'doop-team'

/** The team the rail showed last, for pages that show none of their own
 *  (Automations, Community): 'personal' or a workspace id. Per browser. */
export function readLastTeam(): string {
  try {
    return localStorage.getItem(LAST_TEAM_KEY) || 'personal'
  } catch {
    return 'personal'
  }
}

export function rememberTeam(team: string) {
  try {
    localStorage.setItem(LAST_TEAM_KEY, team)
  } catch {
    /* private mode: the pick lasts as long as the page */
  }
}
