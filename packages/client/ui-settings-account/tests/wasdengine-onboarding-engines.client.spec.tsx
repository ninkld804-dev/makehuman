// @vitest-environment jsdom
/**
 * WASD Engine's choice of game engines in the Desktop introduction (fork-owned drift spec; `wasdengine/FORK.md` lists
 * the fork changes): while another plugin occupies `settings.account.onboarding.engines`, the introduction leads to its
 * step after the welcome, after the pages on each part of a game while those are drawn, and after upstream's recharge
 * step. The step gets the introduction's heading, its classes, and a way on to the choices, and with
 * `forwardInNavigation` the row that holds each step's action. Back from the first choice returns to it, and Back from
 * it shows the last page or the welcome. Without an occupant the introduction asks nothing about the engines, and a
 * saved engines step without its renderer moves on to the choices.
 */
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
import type { OnboardingAreasOwner } from '../src/client/wasdengine-onboarding-areas.ts'
import { ENGINES_STEP_SLOT, type OnboardingEnginesOwner } from '../src/client/wasdengine-onboarding-engines.ts'
import { OnboardingWorkflowStep } from '../src/client/wasdengine-onboarding-workflow.tsx'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import fork from '../src/client/wasdengine-onboarding.module.css'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const copy = withWasdengineMessages({ en }).en

type Step = DesktopOnboardingState['progress']['step']

function stateAt(step: Step): DesktopOnboardingState {
  return {
    status: 'ready', visible: true, error: null, creditFunded: true,
    progress: { version: 1, step, purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false },
  }
}

/** A stand-in for the slot's occupant: the heading and the action that leaves the step. */
function Engines(owner: OnboardingEnginesOwner) {
  return <div className={owner.classNames.content} data-engines-step>
    <div className={owner.classNames.copy}><h1 id={owner.headingId} ref={owner.heading} tabIndex={-1}>Engines</h1></div>
    <div className={owner.classNames.forward ?? owner.classNames.primaryAction}>
      <button type="button" className={owner.classNames.action} onClick={owner.next}>Engines chosen</button>
    </div>
  </div>
}

/** A stand-in for the pages on each part of a game: two pages, the last of which leaves them. */
function Pages({ page, setPage, next }: OnboardingAreasOwner) {
  const index = Math.min(page, 1)
  return <button type="button" data-areas-page={index} onClick={() => { if (index === 1) next(); else setPage(1) }}>Next part</button>
}

/** The introduction at a saved step, with the parts another plugin draws, the workflow step, and `forwardInNavigation`. */
function mount(step: Step, options: {
  readonly engines: boolean
  readonly areas?: boolean
  readonly workflow?: boolean
  readonly forwardInNavigation?: boolean
}) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const update = vi.fn(async (_change: Parameters<DesktopOnboardingProps['update']>[0]) => true)
  const owners: OnboardingEnginesOwner[] = []
  const renderEngines = (owner: OnboardingEnginesOwner) => {
    owners.push(owner)
    return <Engines {...owner} />
  }
  function App() {
    const [state, setState] = useState(stateAt(step))
    return <DesktopOnboarding locale="en" colorScheme="light" reducedMotion={false} state={state} t={key => copy[key]}
      complete={async () => true} retry={async () => true}
      renderEngines={options.engines ? renderEngines : undefined}
      renderAreas={options.areas ? owner => <Pages {...owner} /> : undefined}
      renderWorkflow={options.workflow ? owner => <OnboardingWorkflowStep {...owner} t={key => copy[key]} /> : undefined}
      forwardInNavigation={options.forwardInNavigation}
      update={async (change) => {
        await update(change)
        setState(current => ({ ...current, progress: { ...current.progress, ...change } }))
        return true
      }}
      account={{ view: { status: 'credential-stored', attempt: null, links: { usageUrl: '', topUpUrl: '' } }, avatar: undefined, failed: false, details: {} }} />
  }
  render(<App />)
  return { update, owners }
}

const click = async (name: string): Promise<void> => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}

/** The step the introduction shows. */
const shownStep = (): string | null => document.querySelector('[data-desktop-onboarding]')?.getAttribute('data-desktop-onboarding') ?? null

it('leads the welcome to the engines, which get the introduction\'s heading and classes, and then to the workflow step', async () => {
  const operations = mount('welcome', { engines: true, workflow: true })
  await click(en.onboardingStart)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'engines' })
  expect(shownStep()).toBe('engines')
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Engines' }))
  expect(document.querySelector('[data-desktop-onboarding]')?.getAttribute('aria-labelledby')).toBe('desktop-onboarding-title')
  expect(operations.owners.at(-1)).toMatchObject({
    headingId: 'desktop-onboarding-title', busy: false,
    classNames: {
      content: `${css.content} ${css.purpose}`, copy: css.copy, subtitle: css.subtitle, cards: css.purposeCards, card: css.card,
      selected: css.selected, cardTop: css.cardTop, cardCheckbox: css.cardCheckbox, indicator: css.indicator,
      cardTitle: css.cardTitle, cardDescription: css.cardDescription, primaryAction: css.primaryAction, action: css.action,
    },
  })
  // Without forwardInNavigation the step keeps its action under its cards, and the introduction offers Skip.
  expect(operations.owners.at(-1)?.classNames.forward).toBeUndefined()
  expect(screen.getByRole('button', { name: en.onboardingSkip })).not.toBeNull()
  await click('Engines chosen')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  expect(screen.getByRole('heading', { level: 1, name: copy.onboardingWorkflow })).not.toBeNull()
})

it('goes back from the first choice to the engines, and from the engines to the welcome', async () => {
  const operations = mount('workflow', { engines: true, workflow: true })
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'engines' })
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'welcome' })
})

it('asks for the engines between the last page on a part of a game and the choices, both ways', async () => {
  const operations = mount('areas', { engines: true, areas: true, workflow: true })
  await click('Next part')
  await click('Next part')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'engines' })
  await click('Engines chosen')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  await click(en.onboardingBack)
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'areas' })
  // Back shows the last page, not the first.
  expect(document.querySelector('[data-areas-page]')?.getAttribute('data-areas-page')).toBe('1')
})

it('leads the engines to the purpose without the workflow step, and back', async () => {
  const operations = mount('engines', { engines: true })
  await click('Engines chosen')
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'purpose' })
  await click(en.onboardingBack)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'engines' })
})

it('leads upstream\'s recharge step to the engines', async () => {
  const operations = mount('credit', { engines: true, workflow: true })
  await click(en.onboardingContinue)
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'engines' })
})

it('hands the engines the row of each step\'s action and offers no Skip with forwardInNavigation', async () => {
  const operations = mount('engines', { engines: true, workflow: true, forwardInNavigation: true })
  expect(operations.owners.at(-1)?.classNames.forward).toBe(fork.forward)
  expect(screen.getByRole('button', { name: en.onboardingBack })).not.toBeNull()
  expect(screen.queryByRole('button', { name: en.onboardingSkip })).toBeNull()
  // The step shows its own action in that row; the introduction adds none for it.
  expect([...document.getElementsByClassName(fork.forward as string)].map(row => row.textContent)).toEqual(['Engines chosen'])
})

it('asks nothing about the engines without their renderer, and moves a saved engines step on to the choices', async () => {
  const fresh = mount('welcome', { engines: false, workflow: true })
  await click(en.onboardingStart)
  expect(fresh.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  cleanup()
  const withWorkflow = mount('engines', { engines: false, workflow: true })
  await act(async () => {})
  expect(withWorkflow.update).toHaveBeenCalledWith({ step: 'workflow' })
  cleanup()
  const withoutWorkflow = mount('engines', { engines: false })
  await act(async () => {})
  expect(withoutWorkflow.update).toHaveBeenCalledWith({ step: 'purpose' })
})

it('moves saved pages on each part of a game without their renderer on to the engines', async () => {
  const operations = mount('areas', { engines: true, workflow: true })
  await act(async () => {})
  expect(operations.update).toHaveBeenCalledWith({ step: 'engines' })
  expect(shownStep()).toBe('engines')
})

it('hands the introduction the engines\' occupant only while one occupies the slot', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let occupied = true
  let state = stateAt('welcome')
  const update = vi.fn(async (change: Parameters<DesktopOnboardingProps['update']>[0]) => {
    state = { ...state, progress: { ...state.progress, ...change } }
    return true
  })
  const renderSlot = vi.fn((key: string, owner: OnboardingEnginesOwner) => key === ENGINES_STEP_SLOT ? <Engines {...owner} /> : null)
  const account = { view: { status: 'credential-stored' as const, attempt: null, links: { usageUrl: '', topUpUrl: '' } }, details: {}, avatar: undefined, failed: false }
  const element = () => <WasdengineDesktopOnboardingEntry
    {...({ ...responsiveHooks({ portal: createDocumentPortal(document) }), ...themeHooks() } as GlobalStandardProps)}
    useOnboarding={select => select(state)} useAccount={select => select(account)}
    setVisible={vi.fn()} update={update} complete={async () => true} retry={async () => true}
    agentsStep={() => false} agentLogos={() => false} areasStep={() => false} enginesStep={() => occupied}
    start={vi.fn(async () => {})} cancel={vi.fn(async () => {})} showLogin={vi.fn()}
    renderSlot={renderSlot as never} t={key => key in copy ? copy[key as keyof typeof copy] : key} />
  const view = render(element())
  await click(en.onboardingStart)
  expect(update).toHaveBeenLastCalledWith({ step: 'engines' })
  view.rerender(element())
  expect(renderSlot).toHaveBeenCalledWith(ENGINES_STEP_SLOT, expect.objectContaining({ headingId: 'desktop-onboarding-title' }))
  expect(document.querySelector('[data-engines-step]')).not.toBeNull()
  occupied = false
  state = stateAt('welcome')
  view.rerender(element())
  await click(en.onboardingStart)
  expect(update).toHaveBeenLastCalledWith({ step: 'purpose' })
})
