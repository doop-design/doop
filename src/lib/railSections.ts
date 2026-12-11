import { create } from 'zustand'

const STORAGE_KEY = 'doop-rail-sections'

function readFolded(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function writeFolded(folded: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(folded))
  } catch {
    // private mode: the choice lasts as long as the page
  }
}

/** The fold id of a workspace's rows under its own row in the rail. */
export const workspaceFold = (workspaceId: string) => `workspace:${workspaceId}`

/**
 * Which groups of the rail are folded away (Workspaces, Explore, Resources,
 * Agents), and which workspaces have their rows folded (`workspaceFold`), by
 * id. Per browser, like the rail's own collapsed state, and shared by every
 * rail on the page: the desktop one and the phone drawer.
 */
export const useRailSections = create<{ folded: string[]; toggle: (id: string) => void }>((set) => ({
  folded: readFolded(),
  toggle: (id) =>
    set(({ folded }) => {
      const next = folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id]
      writeFolded(next)
      return { folded: next }
    }),
}))
