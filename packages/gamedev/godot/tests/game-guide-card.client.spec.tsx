// @vitest-environment jsdom
/**
 * The Game card of the right sidebar's guide: the guide's copy on the capsule with the sweeping border, and picking it
 * opens the Game tab in the guide's place and closes the guide, as the guide's standard card does.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PaneId, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { GameGuideCard, type GameGuideCardProps } from '../src/client/GameGuideCard.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function mount(description?: string) {
  const openTab = vi.fn<SidebarRightTabInfo['tab']['actions']['openTab']>()
  const close = vi.fn<() => void>()
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' as PaneId, isFloating: false },
    tab: {
      id: 'tab-guide' as TabId,
      kind: 'guide',
      contentId: 'sidebar://guide',
      title: 'Start',
      visible: true,
      navigation: { address: 'sidebar://guide', params: undefined, revision: 0 },
      signal: new AbortController().signal,
      actions: { bindCommands: () => () => {}, openResource: vi.fn(), openTab, close },
    },
  }
  const props: GameGuideCardProps = {
    kind: 'godot', title: en['guide.title'], ...description === undefined ? {} : { description }, useTabInfo: () => info,
  }
  const { container } = render(<GameGuideCard {...props} />)
  return { container, openTab, close }
}

it('shows the title, and the description while the guide describes its cards', () => {
  const bare = mount()
  const card = screen.getByRole('button', { name: en['guide.title'] })
  expect(card.getAttribute('data-sidebar-right-guide-entry')).toBe('godot')
  expect(bare.container.querySelector('svg')?.getAttribute('width')).toBe('22')
  cleanup()
  const described = mount(en['guide.description'])
  expect(within(screen.getByRole('button')).getByText(en['guide.description'])).toBeTruthy()
  expect(described.container.querySelector('svg')?.getAttribute('width')).toBe('26')
})

it('opens the Game tab in the guide\'s place, then closes the guide', () => {
  const h = mount()
  fireEvent.click(screen.getByRole('button', { name: en['guide.title'] }))
  expect(h.openTab).toHaveBeenCalledExactlyOnceWith('godot', { replaceTab: true })
  expect(h.close).toHaveBeenCalledOnce()
  expect(h.openTab.mock.invocationCallOrder[0]).toBeLessThan(h.close.mock.invocationCallOrder[0] ?? 0)
})
