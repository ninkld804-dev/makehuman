// @vitest-environment jsdom
/**
 * WASD Engine's workflow step and setup of another agent in the Desktop introduction (fork-owned drift spec;
 * `wasdengine/FORK.md` lists the fork changes): while another plugin occupies `settings.account.onboarding.agents`,
 * the welcome leads to the workflow step, whose With another agent leads to that plugin's step and WASD Engine on its
 * own to the purpose and detail level, which then finish a signed-in user's introduction. The setup step gets the
 * introduction's heading and classes, Back returns to the workflow step, and it offers no Skip. With
 * `forwardInNavigation`, which WASD Engine's entry passes, no step offers Skip: the row under the page shows each step's
 * action, the setup's Continue included, at its right once the step has its choice, in the box of Back's row, and the
 * steps show none of their own. Without it, the other steps offer Skip and each step shows its own action, the setup's
 * through a finish action. Without an occupant the introduction asks nothing about another agent and finishes as
 * upstream's does; a saved setup step whose occupant is gone finishes it, and a saved workflow step without its
 * renderer moves on to the purpose and clears the choice made there.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopOnboarding } from '../src/client/DesktopOnboarding.tsx'
import type { DesktopOnboardingProps, DesktopOnboardingState } from '../src/client/onboarding-contract.ts'
import type { OnboardingAgentsOwner } from '../src/client/wasdengine-onboarding-agents.tsx'
import { OnboardingWorkflowStep } from '../src/client/wasdengine-onboarding-workflow.tsx'
import { en } from '../src/client/locales.ts'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import fork from '../src/client/wasdengine-onboarding.module.css'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const copy = withWasdengineMessages({ en }).en

function mount(step: DesktopOnboardingState['progress']['step'], withAgents: boolean,
  choices: Partial<Pick<DesktopOnboardingState['progress'], 'purpose' | 'workflow'>> = {},
  { forwardInNavigation = true, status = 'ready', setup = withAgents }:
  { forwardInNavigation?: boolean; status?: DesktopOnboardingState['status']; setup?: boolean } = {}) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const complete = vi.fn(async (_reason: 'completed' | 'skipped') => true)
  const update = vi.fn(async (_change: Parameters<DesktopOnboardingProps['update']>[0]) => true)
  const owners: OnboardingAgentsOwner[] = []
  const renderAgents = (owner: OnboardingAgentsOwner) => {
    owners.push(owner)
    return <div className={owner.classNames.content} data-agents-step>
      <div className={owner.classNames.copy}><h1 id={owner.headingId} ref={owner.heading} tabIndex={-1}>Set up with another agent</h1></div>
      {owner.next !== undefined && <div className={owner.classNames.primaryAction}>
        <button type="button" className={owner.classNames.action} onClick={owner.next}>Done setting up</button>
      </div>}
    </div>
  }
  function App() {
    const [state, setState] = useState<DesktopOnboardingState>({
      status, visible: true, error: null, creditFunded: false,
      progress: {
        version: 1, step, purpose: choices.purpose ?? null, process: null, workflow: choices.workflow ?? null,
        completion: null, usage: 'compact', developerTools: false,
      },
    })
    return <DesktopOnboarding locale="en" colorScheme="light" reducedMotion={false} state={state} t={key => copy[key]} complete={complete} retry={async () => true}
      forwardInNavigation={forwardInNavigation} renderAgents={setup ? renderAgents : undefined}
      renderWorkflow={withAgents ? owner => <OnboardingWorkflowStep {...owner} t={key => copy[key]} /> : undefined}
      update={async (change) => {
        const saved = await update(change)
        setState(current => ({ ...current, progress: saved ? { ...current.progress, ...change } : current.progress }))
        return saved
      }}
      account={{ view: { status: 'credential-stored', attempt: null, links: { usageUrl: '', topUpUrl: '' } }, avatar: undefined, failed: false, details: {} }} />
  }
  render(<App />)
  return { complete, update, owners }
}

/** The step's action in the row under the page, or null while the row shows none. */
function forwardAction(): HTMLButtonElement | null {
  return document.getElementsByClassName(fork.forward as string)[0]?.querySelector('button') ?? null
}

/** The declarations of the rules of a sheet next to the source whose selector is `selector`, in order. */
function declarations(sheet: string, selector: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/client', sheet), 'utf8')
  for (const [, rule, body] of source.matchAll(/^([^{}\n]+)\{([^}]*)\}/gm)) {
    if (rule?.trim() !== selector) continue
    for (const declaration of (body ?? '').split(';')) {
      const colon = declaration.indexOf(':')
      if (colon > 0) found.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim())
    }
  }
  return found
}

it('asks after the welcome how the user builds games, with Back and no Skip', async () => {
  const operations = mount('welcome', true)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingStart })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
  const heading = screen.getByRole('heading', { level: 1, name: copy.onboardingWorkflow })
  expect(document.activeElement).toBe(heading)
  const radios = screen.getAllByRole('radio')
  expect(radios.map(radio => radio.textContent)).toEqual([
    `${copy.onboardingWorkflowStandalone}${copy.onboardingWorkflowStandaloneDescription}`,
    `${copy.onboardingWorkflowAgent}${copy.onboardingWorkflowAgentDescription}`,
  ])
  expect(radios.map(radio => radio.getAttribute('aria-checked'))).toEqual(['false', 'false'])
  expect(screen.queryByRole('button', { name: en.onboardingContinue })).toBeNull()
  expect(screen.queryByRole('button', { name: en.onboardingSkip })).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingBack })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'welcome' })
})

it('leads With another agent to the setup step, which finishes the introduction', async () => {
  const operations = mount('workflow', true)
  await act(async () => { fireEvent.click(screen.getByRole('radio', { name: new RegExp(copy.onboardingWorkflowAgent) })) })
  expect(operations.update).toHaveBeenLastCalledWith({ workflow: 'agent' })
  expect(screen.getByRole('radio', { name: new RegExp(copy.onboardingWorkflowAgent) }).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('button', { name: en.onboardingContinue })).toBe(forwardAction())
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'agents' })
  expect(operations.complete).not.toHaveBeenCalled()
  expect(document.querySelector('[data-desktop-onboarding="agents"] [data-agents-step]')).not.toBeNull()
  const heading = screen.getByRole('heading', { level: 1 })
  expect(document.activeElement).toBe(heading)
  expect(document.querySelector('[data-desktop-onboarding="agents"]')?.getAttribute('aria-labelledby')).toBe(heading.id)
  const owner = operations.owners.at(-1)!
  expect(owner.busy).toBe(false)
  expect(owner.next).toBeUndefined()
  expect(owner.classNames.content.split(' ')).toContain(fork.agents)
  expect(screen.queryByRole('button', { name: en.onboardingSkip })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Done setting up' })).toBeNull()
  expect(screen.getByRole('button', { name: en.onboardingContinue })).toBe(forwardAction())
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(operations.complete).toHaveBeenCalledExactlyOnceWith('completed')
})

it('leads WASD Engine on its own to the purpose, whose Back returns to the workflow step', async () => {
  const operations = mount('workflow', true)
  await act(async () => { fireEvent.click(screen.getByRole('radio', { name: new RegExp(copy.onboardingWorkflowStandalone) })) })
  expect(operations.update).toHaveBeenLastCalledWith({ workflow: 'standalone' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'purpose' })
  expect(screen.getByRole('checkbox', { name: copy.onboardingOffice })).not.toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingBack })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
})

it('moves the choice with the arrow keys', async () => {
  const operations = mount('workflow', true, { workflow: 'standalone' })
  const standalone = screen.getByRole('radio', { name: new RegExp(copy.onboardingWorkflowStandalone) })
  expect(standalone.tabIndex).toBe(0)
  await act(async () => { fireEvent.keyDown(standalone, { key: 'ArrowRight' }) })
  expect(operations.update).toHaveBeenLastCalledWith({ workflow: 'agent' })
  const agent = screen.getByRole('radio', { name: new RegExp(copy.onboardingWorkflowAgent) })
  expect(document.activeElement).toBe(agent)
  expect(agent.tabIndex).toBe(0)
})

it('finishes after the detail level and after the purpose that skips it, without the setup step', async () => {
  const fromProcess = mount('process', true, { workflow: 'standalone' })
  expect(forwardAction()).toBeNull()
  await act(async () => { fireEvent.click(screen.getAllByRole('radio')[0]!) })
  expect(screen.getByRole('button', { name: en.onboardingEnter })).toBe(forwardAction())
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingEnter })) })
  expect(fromProcess.complete).toHaveBeenCalledExactlyOnceWith('completed')
  expect(fromProcess.update).not.toHaveBeenCalledWith({ step: 'agents' })
  cleanup()
  const fromPurpose = mount('purpose', true, { workflow: 'standalone' })
  await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: copy.onboardingOffice })) })
  expect(screen.getByRole('button', { name: en.onboardingContinue })).toBe(forwardAction())
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(fromPurpose.complete).toHaveBeenCalledExactlyOnceWith('completed')
  expect(fromPurpose.update).not.toHaveBeenCalledWith({ step: 'agents' })
})

it('waits while the introduction saves, as the steps\' own actions do', () => {
  const operations = mount('agents', true, { workflow: 'agent' }, { status: 'saving' })
  const action = forwardAction()!
  expect(action.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(action)
  expect(operations.complete).not.toHaveBeenCalled()
})

it('offers Skip and each step\'s own action, the setup\'s through its finish action, without forwardInNavigation', async () => {
  const operations = mount('workflow', true, { workflow: 'agent' }, { forwardInNavigation: false })
  expect(screen.getByRole('button', { name: en.onboardingSkip })).not.toBeNull()
  expect(forwardAction()).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'agents' })
  expect(operations.owners.at(-1)?.next).toBeTypeOf('function')
  expect(screen.queryByRole('button', { name: en.onboardingSkip })).toBeNull()
  expect(forwardAction()).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done setting up' })) })
  expect(operations.complete).toHaveBeenCalledExactlyOnceWith('completed')
})

it('puts the row of the step\'s action in the box of Back\'s row, as high as Back', () => {
  const navigation = declarations('DesktopOnboarding.module.css', '.navigation')
  const forward = declarations('wasdengine-onboarding.module.css', '.forward')
  for (const property of ['position', 'bottom', 'left', 'width', 'transform']) {
    expect(forward.get(property), property).toBe(navigation.get(property))
  }
  const back = declarations('DesktopOnboarding.module.css', '.navigation button')
  expect(back.get('padding')).toBe('0')
  expect(forward.get('height')).toBe(back.get('line-height'))
})

it('finishes after With another agent while no plugin sets another agent up', async () => {
  const operations = mount('workflow', true, { workflow: 'agent' }, { setup: false })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingContinue })) })
  expect(operations.complete).toHaveBeenCalledExactlyOnceWith('completed')
  expect(operations.update).not.toHaveBeenCalled()
})

it('returns from the setup step to the workflow step', async () => {
  const operations = mount('agents', true, { workflow: 'agent' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingBack })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'workflow' })
})

it('asks nothing about another agent and finishes after the detail level, as upstream does, without an occupant', async () => {
  const operations = mount('welcome', false)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingStart })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'purpose' })
  await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: copy.onboardingDevelopment })) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingBack })) })
  expect(operations.update).toHaveBeenLastCalledWith({ step: 'welcome' })
  cleanup()
  const process = mount('process', false)
  await act(async () => { fireEvent.click(screen.getAllByRole('radio')[0]!) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.onboardingEnter })) })
  expect(process.complete).toHaveBeenCalledExactlyOnceWith('completed')
  expect(process.update).not.toHaveBeenCalledWith({ step: 'agents' })
})

it('finishes a saved setup step whose occupant is gone, and moves a saved workflow step on to the purpose without its choice', async () => {
  const agents = mount('agents', false, { workflow: 'agent' })
  expect(agents.complete).toHaveBeenCalledExactlyOnceWith('completed')
  cleanup()
  const workflow = mount('workflow', false, { workflow: 'agent' })
  await act(async () => {})
  expect(workflow.update).toHaveBeenCalledExactlyOnceWith({ step: 'purpose', workflow: null })
  expect(document.querySelector('[data-desktop-onboarding="purpose"]')).not.toBeNull()
  expect(workflow.complete).not.toHaveBeenCalled()
})
