/**
 * Desktop tabs grouped by team, as Chrome groups tabs. A tab's team is the
 * workspace its canvas lives in, null for a personal canvas, and undefined
 * until the canvas has been opened once and said which (tabs from before
 * teams were recorded). Tabs of one team always sit together: the strip keeps
 * the teams in the order each was first opened and every team's tabs in the
 * order they were opened or dragged into. Pure, so the order is testable.
 */

export type TeamTab = { id: string; name: string; team?: string | null }

/** The group a tab is in: its workspace id, 'personal', or 'unknown'. */
export function tabGroupKey(tab: Pick<TeamTab, 'team'>): string {
  if (tab.team === undefined) return 'unknown'
  return tab.team === null ? 'personal' : `ws:${tab.team}`
}

export type TabGroup<T extends TeamTab> = { key: string; team: string | null | undefined; tabs: T[] }

/** The tabs as their groups, each group where its first tab was. */
export function groupTabs<T extends TeamTab>(tabs: readonly T[]): TabGroup<T>[] {
  const groups: TabGroup<T>[] = []
  for (const tab of tabs) {
    const key = tabGroupKey(tab)
    const group = groups.find((g) => g.key === key)
    if (group) group.tabs.push(tab)
    else groups.push({ key, team: tab.team, tabs: [tab] })
  }
  return groups
}

/** The tabs with every team's tabs together: the order the strip shows and stores. */
export function groupedOrder<T extends TeamTab>(tabs: readonly T[]): T[] {
  return groupTabs(tabs).flatMap((g) => g.tabs)
}

/** Whether the strip draws group chips: only once tabs of two teams are open
 *  (a personal canvas counts as one); tabs whose team is not known yet never decide it. */
export function showsTabGroups(tabs: readonly TeamTab[]): boolean {
  return new Set(tabs.filter((t) => t.team !== undefined).map(tabGroupKey)).size > 1
}

const COLLAPSED_KEY = 'doop-tab-groups-collapsed'

/** The groups collapsed to their chip, as the strip last left them (Chrome keeps them across restarts). */
export function readCollapsed(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}

export function writeCollapsed(keys: ReadonlySet<string>) {
  try {
    if (keys.size) localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]))
    else localStorage.removeItem(COLLAPSED_KEY)
  } catch {
    /* private mode: collapsed for this window only */
  }
}
