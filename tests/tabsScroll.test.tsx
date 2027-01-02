// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashContent } from '../src/components/ui/dash'
import { Tabs, TabsList, TabsTrigger } from '../src/components/ui/tabs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PANES = [
  ['members', 'Участники'],
  ['groups', 'Группы'],
  ['fonts', 'Шрифты'],
  ['agents', 'Агенты'],
  ['libraries', 'Библиотеки'],
  ['billing', 'Оплата'],
  ['general', 'Настройки'],
] as const

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const renderTabs = (value: string) =>
  act(async () =>
    root.render(
      <DashContent>
        <Tabs value={value}>
          <TabsList variant="card">
            {PANES.map(([id, label]) => (
              <TabsTrigger key={id} value={id}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </DashContent>,
    ),
  )

describe('card TabsList mobile scrolling', () => {
  it('constrains the tab bar to scroll horizontally without stretching DashContent', async () => {
    await renderTabs('members')

    const content = host.querySelector<HTMLElement>('[data-slot="dash-content"]')!
    const tabsRoot = host.querySelector<HTMLElement>('[data-slot="tabs"]')!
    const list = host.querySelector<HTMLElement>('[data-slot="tabs-list"]')!
    const triggers = [...host.querySelectorAll<HTMLElement>('[data-slot="tabs-trigger"]')]

    expect(content.classList.contains('overflow-x-hidden')).toBe(true)
    expect(tabsRoot.classList.contains('min-w-0')).toBe(true)
    expect(tabsRoot.classList.contains('max-w-full')).toBe(true)
    expect(list.classList.contains('overflow-x-auto')).toBe(true)
    expect(list.classList.contains('justify-start')).toBe(true)
    expect(list.classList.contains('min-w-0')).toBe(true)
    expect(list.classList.contains('max-w-full')).toBe(true)
    expect(triggers).toHaveLength(7)
    for (const trigger of triggers) {
      expect(trigger.classList.contains('shrink-0')).toBe(true)
    }
  })

  it('scrolls the active tab into view when the card tab list overflows', async () => {
    await renderTabs('members')

    const list = host.querySelector<HTMLElement>('[data-slot="tabs-list"]')!
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 620 })
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 340 })

    const triggers = [...host.querySelectorAll<HTMLElement>('[data-slot="tabs-trigger"]')]
    const general = triggers[triggers.length - 1]!
    const scrollIntoView = vi.fn()
    general.scrollIntoView = scrollIntoView

    await renderTabs('general')

    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })
})
