// @vitest-environment jsdom
/**
 * WASD Engine's art on the Desktop introduction's welcome step (fork-owned drift spec; `wasdengine/FORK.md` lists the
 * fork changes): while another plugin occupies `settings.account.onboarding.welcome-art`, the welcome step shows that
 * plugin's art in place of upstream's still picture, in the art's box and with the page's palette and reduced-motion
 * setting, and names the page area where the art may follow the pointer. Without a renderer, while the slot is empty,
 * and once the occupant reports that it cannot draw, the step shows the still picture; a report holds until the
 * welcome step shows again.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import { DesktopOnboarding } from '../src/client/DesktopOnboarding.tsx'
import css from '../src/client/DesktopOnboarding.module.css'
import type { DesktopOnboardingProps, DesktopOnboardingState } from '../src/client/onboarding-contract.ts'
import { en } from '../src/client/locales.ts'
import { WasdengineDesktopOnboardingEntry } from '../src/client/wasdengine-onboarding-agents.tsx'
import {
  WELCOME_ART_SLOT, type OnboardingWelcomeArtOwner, type RenderOnboardingWelcomeArt,
} from '../src/client/wasdengine-onboarding-welcome-art.tsx'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import fork from '../src/client/wasdengine-onboarding.module.css'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const copy = withWasdengineMessages({ en }).en

function stateAt(step: DesktopOnboardingState['progress']['step']): DesktopOnboardingState {
  return {
    status: 'ready', visible: true, error: null, creditFunded: false,
    progress: { version: 1, step, purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false },
  }
}

/** The page's own picture of the welcome step. */
const still = (): Element | null => document.querySelector(`.${css.welcomeIllustration}`)

/** The stand-in art of another plugin. */
const art = (): Element | null => document.querySelector('[data-welcome-art]')

/** The introduction on its welcome step, with a stand-in for the slot's occupant that records what it is given. */
function mount(options: { occupant?: 'art' | 'empty'; colorScheme?: 'light' | 'dark'; reducedMotion?: boolean } = {}) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const owners: OnboardingWelcomeArtOwner[] = []
  const renderWelcomeArt: RenderOnboardingWelcomeArt = (owner, picture) => {
    owners.push(owner)
    // An empty slot renders its fallback, the still picture.
    return options.occupant === 'empty' ? picture : <div className={owner.className} data-welcome-art />
  }
  function App() {
    const [state, setState] = useState(stateAt('welcome'))
    const update: DesktopOnboardingProps['update'] = async (change) => {
      setState(current => ({ ...current, progress: { ...current.progress, ...change } }))
      return true
    }
    return <DesktopOnboarding locale="en" colorScheme={options.colorScheme ?? 'dark'} reducedMotion={options.reducedMotion ?? false}
      state={state} t={key => copy[key]} complete={async () => true} retry={async () => true} update={update}
      renderWelcomeArt={options.occupant === undefined ? undefined : renderWelcomeArt}
      account={{ view: { status: 'credential-stored', attempt: null, links: { usageUrl: '', topUpUrl: '' } }, avatar: undefined, failed: false, details: {} }} />
  }
  render(<App />)
  return { owners }
}

it('shows another plugin\'s art in place of the still picture, in the art\'s box with the palette and motion setting', () => {
  const { owners } = mount({ occupant: 'art', colorScheme: 'dark', reducedMotion: true })
  expect(art()?.className).toBe(fork.welcomeArt)
  expect(art()?.closest('[data-desktop-onboarding="welcome"]')).not.toBeNull()
  expect(still()).toBeNull()
  expect(owners.at(-1)).toMatchObject({
    className: fork.welcomeArt, pointerAreaClassName: fork.welcomePointerArea, colorScheme: 'dark', reducedMotion: true,
  })
  // The step's copy and its action stay as they are.
  expect(screen.getByRole('button', { name: en.onboardingStart })).not.toBeNull()
  cleanup()
  expect(mount({ occupant: 'art', colorScheme: 'light' }).owners.at(-1)).toMatchObject({ colorScheme: 'light', reducedMotion: false })
})

it('shows the still picture without a renderer and while the slot is empty', () => {
  mount()
  expect(still()?.querySelector('img')).not.toBeNull()
  expect(art()).toBeNull()
  cleanup()
  const { owners } = mount({ occupant: 'empty' })
  expect(owners).not.toEqual([])
  expect(still()?.querySelector('img')).not.toBeNull()
  expect(art()).toBeNull()
})

it('shows the still picture once the art reports that it cannot draw, until the welcome step shows again', async () => {
  const { owners } = mount({ occupant: 'art' })
  const report = owners.at(-1)?.unavailable
  act(() => { report?.() })
  expect(art()).toBeNull()
  expect(still()?.querySelector('img')).not.toBeNull()
  // A second report, as from a lost WebGL context after a failed start, changes nothing.
  act(() => { report?.() })
  expect(still()).not.toBeNull()
  // The report is the same callback at every render, so an occupant's effects that name it do not run again.
  expect(new Set(owners.map(owner => owner.unavailable)).size).toBe(1)

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingStart })) })
  expect(document.querySelector('[data-desktop-onboarding="welcome"]')).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingBack })) })
  expect(document.querySelector('[data-desktop-onboarding="welcome"]')).not.toBeNull()
  expect(art()).not.toBeNull()
  expect(still()).toBeNull()
})

it('hands the welcome step the slot\'s occupant, with the still picture as the empty slot\'s fallback', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let occupied = true
  const state = stateAt('welcome')
  const account = { view: { status: 'signed-out' as const, attempt: null, links: { usageUrl: '', topUpUrl: '' } }, details: {}, avatar: undefined, failed: false }
  const renderSlot = vi.fn((key: string, owner: OnboardingWelcomeArtOwner, options?: { fallback?: unknown }) => {
    if (key !== WELCOME_ART_SLOT) return null
    return occupied ? <div className={owner.className} data-welcome-art /> : options?.fallback
  })
  const element = () => <WasdengineDesktopOnboardingEntry
    {...({
      ...responsiveHooks({ portal: createDocumentPortal(document), matches: query => query === '(prefers-reduced-motion: reduce)' }),
      ...themeHooks({ colorScheme: 'dark' }),
    } as GlobalStandardProps)}
    useOnboarding={select => select(state)} useAccount={select => select(account)}
    setVisible={vi.fn()} update={async () => true} complete={async () => true} retry={async () => true}
    agentsStep={() => false} agentLogos={() => false} areasStep={() => false} enginesStep={() => false}
    start={vi.fn(async () => {})} cancel={vi.fn(async () => {})} showLogin={vi.fn()}
    renderSlot={renderSlot as never} t={key => key in copy ? copy[key as keyof typeof copy] : key} />
  const view = render(element())
  const [slot, owner, options] = renderSlot.mock.lastCall ?? []
  expect(slot).toBe(WELCOME_ART_SLOT)
  expect(owner).toEqual({
    className: fork.welcomeArt, pointerAreaClassName: fork.welcomePointerArea, colorScheme: 'dark', reducedMotion: true,
    unavailable: owner?.unavailable,
  })
  expect(owner?.unavailable).toBeTypeOf('function')
  expect(options?.fallback).toBeTruthy()
  expect(art()?.className).toBe(fork.welcomeArt)
  expect(still()).toBeNull()
  occupied = false
  view.rerender(element())
  expect(art()).toBeNull()
  expect(still()?.querySelector('img')).not.toBeNull()
})

it('places the pointer area over the page under the strip that drags the window, where clicks pass through it', () => {
  // jsdom lays nothing out and tests no hits: these declarations are what keep the area off the strip, which stays
  // the window's handle on macOS, and out of the way of the page's own controls.
  const sheet = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/wasdengine-onboarding.module.css'), 'utf8')
  const rule = /\.welcomePointerArea\s*\{([^{}]*)\}/.exec(sheet.replace(/\/\*[\s\S]*?\*\//g, ' '))
  const declarations = (rule?.[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
  expect(declarations).toEqual(['position: absolute', 'inset: 52px 0 0', 'pointer-events: none'])
})
