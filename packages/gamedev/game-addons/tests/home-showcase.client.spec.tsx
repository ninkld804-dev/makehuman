// @vitest-environment jsdom
/**
 * The blank home's frame layer: on the blank home it holds the Conversation's scroll body and the section on each part
 * of a game under it; elsewhere it adds no section, and the scroll body it wraps stays the same element either way.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createAreaCatalog } from '../src/client/area-catalog.ts'
import { HomeShowcase, type HomeShowcaseProps } from '../src/client/HomeShowcase.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en)

/** The frame layer around a stand-in scroll body, on the blank home or not. */
function frame(hero: boolean): HomeShowcaseProps {
  return {
    ...({} as HomeShowcaseProps),
    hero,
    useCatalog: bindSnapshotSelector(createAreaCatalog(async () => undefined)),
    copyText: vi.fn(async (_text: string) => true),
    t,
    children: <div data-conversation-scroll="">composer</div>,
  }
}

const section = (): HTMLElement | null => screen.queryByRole('heading', { level: 2, name: en['areas.heading'] })

it('adds the section under the scroll body on the blank home, and nothing elsewhere', () => {
  const view = render(<HomeShowcase {...frame(true)} />)
  const layer = view.container.firstElementChild
  expect(layer?.hasAttribute('data-game-addons-home')).toBe(true)
  const body = view.container.querySelector('[data-conversation-scroll]')
  expect(body?.parentElement).toBe(layer)
  expect(section()).not.toBeNull()
  // The section follows the scroll body.
  expect(body?.compareDocumentPosition(section()!) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

  view.rerender(<HomeShowcase {...frame(false)} />)
  expect(layer?.hasAttribute('data-game-addons-home')).toBe(false)
  expect(section()).toBeNull()
  expect(view.container.querySelector('[data-conversation-scroll]')).toBe(body)
})
