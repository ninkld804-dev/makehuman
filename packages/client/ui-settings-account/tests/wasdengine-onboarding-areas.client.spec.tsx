// @vitest-environment jsdom
/**
 * WASD Engine's pages on each part of a game in the Desktop introduction (fork-owned drift spec; `wasdengine/FORK.md`
 * lists the fork changes): while another plugin occupies `settings.account.onboarding.areas`, the welcome's Start leads
 * to its pages, which get the introduction's heading, classes, page number, and a way on to the choices. The
 * introduction's Back turns the pages back one page and, on the first, goes back to the welcome; Back from the first
 * choice shows the last page again. With `forwardInNavigation` the pages also get the row that holds each step's action,
 * and the footer offers no Skip. Without an occupant the welcome leads to the choices, and a saved pages step without its
 * renderer moves on to them.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import { DesktopOnboarding } from '../src/client/DesktopOnboarding.tsx'
import css from '../src/client/DesktopOnboarding.module.css'
import type { DesktopOnboardingProps, DesktopOnboardingState } from '../src/client/onboarding-contract.ts'
import { en } from '../src/client/locales.ts'
import { WasdengineDesktopOnboardingEntry } from '../src/client/wasdengine-onboarding-agents.tsx'
import { AREAS_STEP_SLOT, type OnboardingAreasOwner } from '../src/client/wasdengine-onboarding-areas.ts'
import { OnboardingWorkflowStep } from '../src/client/wasdengine-onboarding-workflow.tsx'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import fork from '../src/client/wasdengine-onboarding.module.css'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const copy = withWasdengineMessages({ en }).en

/** How many pages the stand-in occupant has. */
const PAGES = 3

function stateAt(step: DesktopOnboardingState['progress']['step']): DesktopOnboardingState {
  return {
    status: 'ready', visible: true, error: null, creditFunded: false,
    progress: { version: 1, step, purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false },
  }
}

/** A stand-in for the slot's occupant: numbered pages whose action turns to the next and leaves after the last. */
function Pages(owner: OnboardingAreasOwner) {
  const index = Math.min(owner.page, PAGES - 1)
  const { page, setPage } = owner
  useEffect(() => { if (page !== index) setPage(index) }, [page, index, setPage])
  return <div className={owner.classNames.copy} data-areas-page={index}>
    <h1 id={owner.headingId} ref={owner.heading} tabIndex={-1}>Part {index + 1}</h1>
    <button type="button" className={owner.classNames.action}
      onClick={() => { if (index === PAGES - 1) owner.next(); else setPage(index + 1) }}>Next part</button>
  </div>
}

/** The page the introduction shows, or the step without one. */
const shownPage = (): string | null => document.querySelector('[data-areas-page]')?.getAttribute('data-areas-page') ?? null

/** The introduction at a saved step, with or without the pages' renderer, the workflow step, and `forwardInNavigation`. */
function mount(
  step: DesktopOnboardingState['progress']['step'], options: { areas: boolean; workflow: boolean; forwardInNavigation?: boolean },
) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const update = vi.fn(async (_change: Parameters<DesktopOnboardingProps['update']>[0]) => true)
  const owners: OnboardingAreasOwner[] = []
  const renderAreas = (owner: OnboardingAreasOwner) => {
    owners.push(owner)
    return <Pages {...owner} />
  }
  function App() {
    const [state, setState] = useState(stateAt(step))
    return <DesktopOnboarding locale="en" colorScheme="light" reducedMotion={false} state={state} t={key => copy[key]}
      complete={async () => true} retry={async () => true}
      renderAreas={options.areas ? renderAreas : undefined} forwardInNavigation={options.forwardInNavigation}
      renderWorkflow={options.workflow ? owner => <OnboardingWorkflowStep {...owner} t={key => copy[key]} /> : undefined}
      update={async (change) => {
        const saved = await update(change)
        setState(current => ({ ...current, progress: saved ? { ...current.progress, ...change } : current.progress }))
        return saved
      }}
      account={{ view: { status: 'credential-stored', attempt: null, links: { usageUrl: '', topUpUrl: '' } }, avatar: undefined, failed: false, details: {} }} />
  }
  render(<App />)
  return { update, owners }
}

const click = async (name: string): Promise<void> => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}

it('leads the welcome to the pages, which get the introduction\'s heading and classes, and Back turns them back to the welcome', async () => {
  const operations = mount('welcome', { areas: true, workflow: true })
  await click(en.onboardingStart)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'areas' })
  expect(shownPage()).toBe('0')
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Part 1' }))
  expect(operations.owners.at(-1)).toMatchObject({
    headingId: 'desktop-onboarding-title', busy: false, page: 0,
    classNames: { copy: css.copy, subtitle: css.subtitle, action: css.action },
  })
  expect(document.querySelector('[data-desktop-onboarding="areas"]')?.getAttribute('aria-labelledby')).toBe('desktop-onboarding-title')
  expect(operations.owners.at(-1)?.classNames.forward).toBeUndefined()
  expect(screen.getByRole('button', { name: en.onboardingSkip })).not.toBeNull()
  // Turning the pages saves nothing: the introduction keeps the page while it shows.
  await click('Next part')
  await click('Next part')
  expect(shownPage()).toBe('2')
  expect(operations.update).toHaveBeenCalledTimes(1)
  await click(en.onboardingBack)
  expect(shownPage()).toBe('1')
  await click(en.onboardingBack)
  expect(shownPage()).toBe('0')
  expect(operations.update).toHaveBeenCalledTimes(1)
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'welcome' })
  expect(document.querySelector('[data-desktop-onboarding="welcome"]')).not.toBeNull()
})

it('leaves the last page for the workflow step, whose Back shows the last page again', async () => {
  const operations = mount('areas', { areas: true, workflow: true })
  for (let page = 0; page < PAGES; page++) await click('Next part')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  expect(screen.getByRole('heading', { level: 1, name: copy.onboardingWorkflow })).not.toBeNull()
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'areas' })
  expect(shownPage()).toBe(String(PAGES - 1))
  // The occupant set the page past the last to the last page's number, so Back turns back from it.
  expect(operations.owners.at(-1)?.page).toBe(PAGES - 1)
  await click(en.onboardingBack)
  expect(shownPage()).toBe(String(PAGES - 2))
})

it('leads the last page to the purpose without the workflow step, and Back from the purpose shows the last page', async () => {
  const operations = mount('areas', { areas: true, workflow: false })
  for (let page = 0; page < PAGES; page++) await click('Next part')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'purpose' })
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'areas' })
  expect(shownPage()).toBe(String(PAGES - 1))
})

it('hands the pages the row of each step\'s action and offers no Skip with forwardInNavigation', async () => {
  const operations = mount('areas', { areas: true, workflow: true, forwardInNavigation: true })
  expect(operations.owners.at(-1)?.classNames.forward).toBe(fork.forward)
  expect(screen.getByRole('button', { name: en.onboardingBack })).not.toBeNull()
  expect(screen.queryByRole('button', { name: en.onboardingSkip })).toBeNull()
  // The pages show their own action in that row; the introduction adds none for them.
  expect(document.getElementsByClassName(fork.forward as string)).toHaveLength(0)
  for (let page = 0; page < PAGES; page++) await click('Next part')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
})

it('leads the welcome to the choices without the pages, and Back from them to the welcome', async () => {
  const operations = mount('welcome', { areas: false, workflow: true })
  await click(en.onboardingStart)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'welcome' })
  expect(operations.owners).toEqual([])
})

it('moves a saved pages step without their renderer on to the choices', async () => {
  const withWorkflow = mount('areas', { areas: false, workflow: true })
  await act(async () => {})
  expect(withWorkflow.update).toHaveBeenCalledWith({ step: 'workflow' })
  cleanup()
  const withoutWorkflow = mount('areas', { areas: false, workflow: false })
  await act(async () => {})
  expect(withoutWorkflow.update).toHaveBeenCalledWith({ step: 'purpose' })
})

it('hands the introduction the pages\' occupant only while one occupies the slot', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let occupied = true
  let state = stateAt('welcome')
  const update = vi.fn(async (change: Parameters<DesktopOnboardingProps['update']>[0]) => {
    state = { ...state, progress: { ...state.progress, ...change } }
    return true
  })
  const renderSlot = vi.fn((key: string, owner: OnboardingAreasOwner) => key === AREAS_STEP_SLOT ? <Pages {...owner} /> : null)
  const account = { view: { status: 'credential-stored' as const, attempt: null, links: { usageUrl: '', topUpUrl: '' } }, details: {}, avatar: undefined, failed: false }
  const element = () => <WasdengineDesktopOnboardingEntry
    {...({ ...responsiveHooks({ portal: createDocumentPortal(document) }), ...themeHooks() } as GlobalStandardProps)}
    useOnboarding={select => select(state)} useAccount={select => select(account)}
    setVisible={vi.fn()} update={update} complete={async () => true} retry={async () => true}
    agentsStep={() => false} agentLogos={() => false} areasStep={() => occupied} enginesStep={() => false}
    start={vi.fn(async () => {})} cancel={vi.fn(async () => {})} showLogin={vi.fn()}
    renderSlot={renderSlot as never} t={key => key in copy ? copy[key as keyof typeof copy] : key} />
  const view = render(element())
  await click(en.onboardingStart)
  expect(update).toHaveBeenLastCalledWith({ step: 'areas' })
  view.rerender(element())
  expect(renderSlot).toHaveBeenCalledWith(AREAS_STEP_SLOT, expect.objectContaining({ page: 0, headingId: 'desktop-onboarding-title' }))
  expect(shownPage()).toBe('0')
  occupied = false
  state = stateAt('welcome')
  view.rerender(element())
  await click(en.onboardingStart)
  expect(update).toHaveBeenLastCalledWith({ step: 'purpose' })
})
