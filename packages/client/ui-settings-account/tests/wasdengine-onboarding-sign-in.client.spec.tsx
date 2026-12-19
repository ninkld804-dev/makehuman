// @vitest-environment jsdom
/**
 * WASD Engine's sign-in as the last step of the Desktop introduction (fork-owned drift spec;
 * `wasdengine/FORK.md` lists the fork changes): a signed-out user makes the choices first, and the last choice, the
 * setup of another agent, and a confirmed Skip, which the introduction offers without `forwardInNavigation`, lead to
 * the sign-in step, which draws the account's sign-in dialog over the introduction without its Back and Skip footer.
 * The dialog is a required sign-in, with no close button, and Escape and a click outside do not leave it; signing in
 * ends the introduction with the outcome chosen before it, and a signed-in user's last choice or Skip ends it at once.
 * The account menu's and Get started's sign-in dialogs wait while the introduction covers the window, the workflow
 * step's With another agent card shows the agents' logos in place of its icon, and WASD Engine's entry offers no Skip.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import { makeTranslate, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import { AccountMenu } from '../src/client/AccountMenu.tsx'
import { AccountOnboarding } from '../src/client/AccountOnboarding.tsx'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import { DesktopOnboarding } from '../src/client/DesktopOnboarding.tsx'
import type { DesktopOnboardingState, OnboardingChange } from '../src/client/onboarding-contract.ts'
import {
  AGENT_LOGOS_SLOT, WasdengineDesktopOnboardingEntry, type OnboardingAgentsOwner,
} from '../src/client/wasdengine-onboarding-agents.tsx'
import { OnboardingSignInStep } from '../src/client/wasdengine-onboarding-sign-in.tsx'
import { OnboardingWorkflowStep } from '../src/client/wasdengine-onboarding-workflow.tsx'
import { en } from '../src/client/locales.ts'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import fork from '../src/client/wasdengine-onboarding.module.css'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const copy = withWasdengineMessages({ en }).en
const t = makeTranslate(en)
const links = { usageUrl: '', topUpUrl: '' }
const theme: ThemeSnapshot = {
  preference: 'dark', fontSizes: { text: 14, code: 11, terminal: 13 }, fontFamilies: { text: '', code: '', terminal: '' },
  active: { id: 'dark', colorScheme: 'dark', tokens: {} }, themes: [], revision: 0,
}

function account(status: AccountView['status'] | undefined, extra: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    view: status === undefined ? undefined : { status, attempt: null, links }, details: {}, avatar: undefined, failed: false, ...extra,
  }
}

type Progress = DesktopOnboardingState['progress']

function progressAt(step: Progress['step'], choices: Partial<Progress> = {}): Progress {
  return {
    version: 1, step, purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false,
    ...choices,
  }
}

/** The introduction with a stand-in setup step and sign-in; `signIn` stores the sign-in. */
function mount(step: Progress['step'], options: { signedIn?: boolean; agents?: boolean; progress?: Partial<Progress> } = {}) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const complete = vi.fn(async (_reason: 'completed' | 'skipped') => true)
  const update = vi.fn(async (_change: OnboardingChange) => true)
  const agents = options.agents ?? true
  let signIn: () => void = () => {}
  function App() {
    const [signedIn, setSignedIn] = useState(options.signedIn ?? false)
    signIn = () => { setSignedIn(true) }
    const [state, setState] = useState<DesktopOnboardingState>({
      status: 'ready', visible: true, error: null, creditFunded: false, progress: progressAt(step, options.progress),
    })
    return <DesktopOnboarding locale="en" colorScheme="light" reducedMotion={false} state={state} t={key => copy[key]}
      complete={complete} retry={async () => true} account={account(signedIn ? 'credential-stored' : 'signed-out')}
      renderAgents={agents ? (owner: OnboardingAgentsOwner) => <div className={owner.classNames.content}>
        <h1 id={owner.headingId} ref={owner.heading} tabIndex={-1}>Set up with another agent</h1>
        <button type="button" onClick={owner.next}>Done setting up</button>
      </div> : undefined}
      renderWorkflow={agents ? owner => <OnboardingWorkflowStep {...owner} t={key => copy[key]} /> : undefined}
      renderSignIn={() => <div data-sign-in-step />}
      update={async (change) => {
        const saved = await update(change)
        setState(current => ({ ...current, progress: saved ? { ...current.progress, ...change } : current.progress }))
        return saved
      }} />
  }
  render(<App />)
  return { complete, update, signIn: () => act(async () => { signIn() }) }
}

it('leads a signed-out user from the detail level to the sign-in, without Back or Skip, and ends the introduction once signed in', async () => {
  const operations = mount('process', { progress: { workflow: 'standalone', purpose: 'development', process: 'standard' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.onboardingEnter })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'signin' })
  expect(document.querySelector('[data-desktop-onboarding="signin"] [data-sign-in-step]')).not.toBeNull()
  expect(screen.queryByRole('button', { name: copy.onboardingBack })).toBeNull()
  expect(screen.queryByRole('button', { name: copy.onboardingSkip })).toBeNull()
  expect(operations.complete).not.toHaveBeenCalled()
  await operations.signIn()
  expect(operations.complete).toHaveBeenCalledExactlyOnceWith('completed')
})

it('leads the setup of another agent and the purpose that skips the detail level to the sign-in', async () => {
  const agent = mount('agents', { progress: { workflow: 'agent' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done setting up' })) })
  expect(agent.update).toHaveBeenLastCalledWith({ step: 'signin' })
  cleanup()
  const office = mount('purpose', { progress: { workflow: 'standalone', purpose: 'office' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.onboardingContinue })) })
  expect(office.update).toHaveBeenLastCalledWith({ step: 'signin' })
  expect(agent.complete).not.toHaveBeenCalled()
  expect(office.complete).not.toHaveBeenCalled()
})

it('saves a signed-out Skip for the sign-in, which then ends the introduction as skipped', async () => {
  const operations = mount('workflow')
  fireEvent.click(screen.getByRole('button', { name: copy.onboardingSkip }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.onboardingEnter })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'signin', completion: 'skipped' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(operations.complete).not.toHaveBeenCalled()
  await operations.signIn()
  expect(operations.complete).toHaveBeenCalledExactlyOnceWith('skipped')
})

it('ends a signed-in user\'s introduction at the last choice and on Skip, without the sign-in', async () => {
  const last = mount('process', { signedIn: true, progress: { workflow: 'standalone', purpose: 'development', process: 'standard' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.onboardingEnter })) })
  expect(last.complete).toHaveBeenCalledExactlyOnceWith('completed')
  cleanup()
  const skip = mount('purpose', { signedIn: true, progress: { workflow: 'standalone' } })
  fireEvent.click(screen.getByRole('button', { name: copy.onboardingSkip }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.onboardingEnter })) })
  expect(skip.complete).toHaveBeenCalledExactlyOnceWith('skipped')
  expect([...last.update.mock.calls, ...skip.update.mock.calls]).toEqual([])
})

it('ends a saved sign-in step at once for a user who is already signed in', async () => {
  const operations = mount('signin', { signedIn: true, progress: { completion: 'skipped' } })
  await vi.waitFor(() => { expect(operations.complete).toHaveBeenCalledExactlyOnceWith('skipped') })
})

it('moves a saved setup step whose plugin is gone to the sign-in of a signed-out user', async () => {
  const operations = mount('agents', { agents: false, progress: { workflow: 'agent' } })
  await vi.waitFor(() => { expect(operations.update).toHaveBeenCalledWith({ step: 'signin' }) })
  expect(operations.complete).not.toHaveBeenCalled()
})

it('draws the account\'s sign-in dialog without a close button, which Escape and a click outside do not leave', () => {
  const props = { start: vi.fn(async () => {}), cancel: vi.fn(async () => {}), showLogin: vi.fn() }
  render(<OnboardingSignInStep account={account('signed-out')} colorScheme="dark" t={t} {...props} />)
  expect(screen.queryByRole('button', { name: en.close })).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  const mask = document.querySelector('[role="presentation"] > [aria-hidden="true"]')
  expect(mask).not.toBeNull()
  fireEvent.click(mask!)
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(props.showLogin).not.toHaveBeenCalled()
  expect(props.cancel).not.toHaveBeenCalled()
})

it('dismisses the account menu\'s sign-in request once each of its starts settles, and draws nothing once the sign-in is stored', async () => {
  const refusal = new Error('account start failed')
  const props = { start: vi.fn(async () => {}), cancel: vi.fn(async () => {}), showLogin: vi.fn() }
  props.start.mockRejectedValueOnce(refusal)
  const view = render(<OnboardingSignInStep account={account('signed-out')} colorScheme="dark" t={t} {...props} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.signIn })) })
  expect(screen.getByRole('heading', { name: en.failureTitle })).toBeTruthy()
  expect(props.showLogin.mock.calls).toEqual([[false]])
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.retry })) })
  expect(props.start).toHaveBeenCalledTimes(2)
  expect(props.showLogin.mock.calls).toEqual([[false], [false]])
  view.rerender(<OnboardingSignInStep account={account('credential-stored')} colorScheme="dark" t={t} {...props} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(props.showLogin).toHaveBeenCalledTimes(2)
})

/** The account plugin's injected face for its dialogs, over a changeable account. */
function accountProps(current: () => AccountSnapshot) {
  return {
    ...({} as GlobalStandardProps), t,
    useAccount: <T,>(select: (snapshot: AccountSnapshot) => T) => select(current()),
    useTheme: <T,>(select: (snapshot: ThemeSnapshot) => T) => select(theme),
    hooks: { account: { getSnapshot: current, subscribe: () => () => {} } },
    hasRunningAccountTasks: vi.fn(async () => false), contactUs: vi.fn(), showLogin: vi.fn(), setOnboarding: vi.fn(),
    refreshAccount: vi.fn(async () => {}), avatarFailed: vi.fn(),
    start: vi.fn(async () => {}), cancel: vi.fn(async () => {}), signOut: vi.fn(async () => {}),
  }
}

it('holds Get started\'s and the account menu\'s sign-in dialogs while the introduction covers the window', () => {
  let current = account('signed-out', { loginVisible: true })
  const props = accountProps(() => current)
  const getStarted = () => <AccountOnboarding {...props} complete={vi.fn()} useApiKey={vi.fn()} />
  const menu = () => <AccountMenu {...props} settingsOpen={false} wide openOnboarding={vi.fn()} openSettings={() => {}} />
  for (const element of [getStarted, menu]) {
    current = { ...current, desktopOnboardingVisible: true }
    const view = render(element())
    expect(screen.queryByRole('dialog')).toBeNull()
    current = { ...current, desktopOnboardingVisible: false }
    view.rerender(element())
    expect(screen.getByRole('dialog')).toBeTruthy()
    cleanup()
  }
})

it('shows the agents\' logos on the With another agent card in place of its icon', () => {
  const owner = { heading: { current: null }, busy: false, workflow: null, onSelect: vi.fn(), onContinue: vi.fn() }
  const view = render(<OnboardingWorkflowStep {...owner} t={key => copy[key]} agentLogos={() => <span data-agent-logos />} />)
  const cards = () => screen.getAllByRole('radio')
  expect(cards()[1]?.querySelector('[data-agent-logos]')?.parentElement?.className).toBe(fork.agentLogos)
  expect(cards()[1]?.querySelector('svg')).toBeNull()
  expect(cards()[0]?.querySelector('[data-agent-logos]')).toBeNull()
  expect(cards()[0]?.querySelector('svg')).not.toBeNull()
  view.rerender(<OnboardingWorkflowStep {...owner} t={key => copy[key]} />)
  expect(cards()[1]?.querySelector('[data-agent-logos]')).toBeNull()
  expect(cards()[1]?.querySelector('svg')).not.toBeNull()
})

it('hands the introduction the logos\' occupant, the account\'s sign-in dialog, and no Skip', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  let state: DesktopOnboardingState = { status: 'ready', visible: true, error: null, creditFunded: false, progress: progressAt('workflow') }
  const renderSlot = vi.fn((key: string) => key === AGENT_LOGOS_SLOT ? <span data-agent-logos /> : null)
  const start = vi.fn(async () => {})
  const element = () => <WasdengineDesktopOnboardingEntry
    {...({ ...responsiveHooks({ portal: createDocumentPortal(document) }), ...themeHooks() } as GlobalStandardProps)}
    useOnboarding={select => select(state)} useAccount={select => select(account('signed-out'))}
    setVisible={vi.fn()} update={async () => true} complete={async () => true} retry={async () => true}
    agentsStep={() => true} agentLogos={() => true} areasStep={() => false} enginesStep={() => false}
    start={start} cancel={vi.fn(async () => {})} showLogin={vi.fn()}
    renderSlot={renderSlot as never} t={key => key in copy ? copy[key as keyof typeof copy] : key} />
  const view = render(element())
  expect(renderSlot).toHaveBeenCalledWith(AGENT_LOGOS_SLOT, {})
  expect(screen.getAllByRole('radio')[1]?.querySelector('[data-agent-logos]')).not.toBeNull()
  expect(screen.getByRole('button', { name: copy.onboardingBack })).not.toBeNull()
  expect(screen.queryByRole('button', { name: copy.onboardingSkip })).toBeNull()
  state = { ...state, progress: progressAt('signin') }
  view.rerender(element())
  expect(screen.getByRole('dialog')).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.signIn })) })
  expect(start).toHaveBeenCalledOnce()
})
