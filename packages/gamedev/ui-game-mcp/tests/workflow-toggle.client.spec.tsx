// @vitest-environment jsdom
/**
 * The Build page's switch between WASD Engine's built-in agent and the user's own agent: two radio buttons that show the
 * saved `workflow` choice, the built-in agent until the user chooses, save a new choice and show it while it saves, say
 * when a save fails, wait while the choice loads or cannot change, and hand the keyboard focus to the switch of the view
 * that a keyboard choice brings.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import { en } from '../src/client/locales.ts'
import { WorkflowToggle, type WorkflowToggleInjected } from '../src/client/WorkflowToggle.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const t = makeTranslate(en)

function onboardingSnapshot(
  workflow: OnboardingSettings['workflow'],
  fields: Partial<Pick<ConfigFormSnapshot<OnboardingSettings>, 'status' | 'writable'>> = {},
): ConfigFormSnapshot<OnboardingSettings> {
  return {
    status: 'ready', writable: true, base: {}, user: {}, revision: 1,
    value: { version: 1, step: 'done', usage: 'compact', developerTools: false, ...workflow === undefined ? {} : { workflow } },
    ...fields,
  }
}

/** A focus hand-off with the mount's semantics: one pending request, which the next switch to mount takes. */
function handoff(pending = false) {
  const state = { pending }
  const focusHandoff: WorkflowToggleInjected['focusHandoff'] = {
    request: vi.fn((value: boolean) => { state.pending = value }),
    take: () => {
      const taken = state.pending
      state.pending = false
      return taken
    },
  }
  return { state, focusHandoff }
}

function toggle(
  onboarding: ConfigFormSnapshot<OnboardingSettings> = onboardingSnapshot(undefined),
  focus = handoff(),
) {
  const onboardingStore = createSnapshotStore<ConfigFormSnapshot<OnboardingSettings>>(onboarding)
  const setWorkflow = vi.fn<WorkflowToggleInjected['setWorkflow']>(async () => true)
  const view = render(<WorkflowToggle useOnboarding={bindSnapshotSelector(onboardingStore)} setWorkflow={setWorkflow}
    focusHandoff={focus.focusHandoff} t={t} />)
  return { onboardingStore, setWorkflow, view, focus }
}

const radio = (name: string) => screen.getByRole('radio', { name })
const builtIn = () => radio(en['workflow.switch.builtIn'])
const own = () => radio(en['workflow.switch.agent'])

describe('WorkflowToggle', () => {
  it('offers the built-in agent and the user\'s own agent, the built-in one until the user chooses', () => {
    toggle()
    const group = screen.getByRole('radiogroup', { name: en['workflow.label'] })
    expect([...group.querySelectorAll('[role="radio"]')].map(option => option.textContent))
      .toEqual([en['workflow.switch.builtIn'], en['workflow.switch.agent']])
    expect(builtIn().getAttribute('aria-checked')).toBe('true')
    expect(own().getAttribute('aria-checked')).toBe('false')
    // The checked option is the group's one tab stop.
    expect([builtIn().tabIndex, own().tabIndex]).toEqual([0, -1])
  })

  it('shows the saved choice', () => {
    toggle(onboardingSnapshot('agent'))
    expect(own().getAttribute('aria-checked')).toBe('true')
    expect(builtIn().getAttribute('aria-checked')).toBe('false')
  })

  it('saves a choice and shows it while it saves', async () => {
    const { onboardingStore, setWorkflow } = toggle()
    let accept: (accepted: boolean) => void = () => {}
    setWorkflow.mockImplementation(() => new Promise<boolean>((resolve) => { accept = resolve }))
    fireEvent.click(own())
    expect(setWorkflow).toHaveBeenCalledExactlyOnceWith('agent')
    expect(own().getAttribute('aria-checked')).toBe('true')
    await act(async () => {
      onboardingStore.set(onboardingSnapshot('agent'))
      accept(true)
    })
    expect(own().getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leaves the checked choice alone', () => {
    const { setWorkflow } = toggle()
    fireEvent.click(builtIn())
    expect(setWorkflow).not.toHaveBeenCalled()
  })

  it.each(['refused', 'rejected'] as const)('says a %s choice was not saved for a few seconds and shows the saved one again', async (failure) => {
    vi.useFakeTimers()
    const { setWorkflow } = toggle(onboardingSnapshot('agent'))
    if (failure === 'refused') setWorkflow.mockResolvedValue(false)
    else setWorkflow.mockRejectedValue(new Error('Disconnected'))
    await act(async () => { fireEvent.click(builtIn()) })
    expect(screen.getByRole('alert').textContent).toBe(en['workflow.failed'])
    expect(own().getAttribute('aria-checked')).toBe('true')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('waits while the choice loads or cannot change, and shows nothing where the Host keeps no introduction', () => {
    const { onboardingStore, setWorkflow, view } = toggle(onboardingSnapshot(undefined, { status: 'loading' }))
    expect(screen.getByRole('radiogroup').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(own())
    expect(setWorkflow).not.toHaveBeenCalled()
    act(() => { onboardingStore.set(onboardingSnapshot('agent', { writable: false })) })
    expect(own().getAttribute('aria-checked')).toBe('true')
    fireEvent.click(builtIn())
    expect(setWorkflow).not.toHaveBeenCalled()
    act(() => { onboardingStore.set(onboardingSnapshot(undefined)) })
    expect(screen.getByRole('radiogroup').getAttribute('aria-disabled')).toBeNull()
    act(() => { onboardingStore.set(onboardingSnapshot(undefined, { status: 'unavailable' })) })
    expect(view.container.innerHTML).toBe('')
  })

  it('chooses with the arrow keys and asks the next view\'s switch to take the focus', async () => {
    const { setWorkflow, focus } = toggle()
    builtIn().focus()
    await act(async () => { fireEvent.keyDown(builtIn(), { key: 'ArrowRight' }) })
    expect(setWorkflow).toHaveBeenCalledExactlyOnceWith('agent')
    expect(document.activeElement).toBe(own())
    expect(focus.state.pending).toBe(true)
  })

  it('asks for the hand-off from a keyboard activation only, and withdraws it when the save fails', async () => {
    const { setWorkflow, focus } = toggle()
    // A pointer click reports its click count; Enter or Space on a focused button reports none.
    await act(async () => { fireEvent.click(own(), { detail: 1 }) })
    expect(focus.focusHandoff.request).toHaveBeenLastCalledWith(false)
    // The Host kept the built-in agent, so the user's own agent is still the other choice.
    setWorkflow.mockResolvedValue(false)
    await act(async () => { fireEvent.click(own(), { detail: 0 }) })
    expect(vi.mocked(focus.focusHandoff.request).mock.calls).toEqual([[false], [true], [false]])
    expect(focus.state.pending).toBe(false)
  })

  it('takes the focus on its checked option when a keyboard choice brought its view', () => {
    const focus = handoff(true)
    toggle(onboardingSnapshot('agent'), focus)
    expect(document.activeElement).toBe(own())
    expect(focus.state.pending).toBe(false)
  })
})
