// @vitest-environment jsdom
/**
 * The setup for another agent: the Desktop introduction's step after its With another agent choice, with the
 * introduction's heading and classes, and Continue unless the introduction shows its own, and the Other agents section
 * of Settings, which also changes how the user builds games. Both show the agents' logos, the setup prompt with its copy
 * button and selection fallback, and the server's state; the With another agent card shows the logos in one decorative
 * row.
 */
import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  AGENT_LOGOS, AgentLogoRow, AgentSetupSection, AgentSetupStep, type AgentSetupInjected, type AgentSetupSectionInjected,
  type AgentSetupSectionProps, type AgentSetupStepProps,
} from '../src/client/AgentSetup.tsx'
import { en } from '../src/client/locales.ts'
import type { ServerSnapshot } from '../src/client/source.ts'
import type { GameMcpView } from '@deepseek-ai/dsh-game-mcp/types'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const t = makeTranslate(en)

const CLASS_NAMES = { content: 'content', copy: 'copy', subtitle: 'subtitle', primaryAction: 'primary-action', action: 'action' }

function listening(overrides: Partial<GameMcpView> = {}): GameMcpView {
  return { state: 'listening', url: 'http://127.0.0.1:9273/mcp', prompt: 'Set up the WASD Engine MCP server…', clients: [], outdated: [], ...overrides }
}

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

function section(
  snapshot: ServerSnapshot,
  copyText: AgentSetupInjected['copyText'] = async () => true,
  onboarding: ConfigFormSnapshot<OnboardingSettings> = onboardingSnapshot(undefined),
) {
  const store = createSnapshotStore<ServerSnapshot>(snapshot)
  const onboardingStore = createSnapshotStore<ConfigFormSnapshot<OnboardingSettings>>(onboarding)
  const copy = vi.fn(copyText)
  const setWorkflow = vi.fn<AgentSetupSectionInjected['setWorkflow']>(async () => true)
  const props: AgentSetupSectionProps = {
    ...({} as GlobalStandardProps), close: () => {}, useServer: bindSnapshotSelector(store),
    useOnboarding: bindSnapshotSelector(onboardingStore), copyText: copy, setWorkflow, t,
  }
  render(<AgentSetupSection {...props} />)
  return { store, onboardingStore, copy, setWorkflow }
}

function step(busy = false, action = true) {
  const store = createSnapshotStore<ServerSnapshot>({ view: listening(), disconnected: false })
  const next = vi.fn<() => void>()
  const heading = createRef<HTMLHeadingElement>()
  const props: AgentSetupStepProps = {
    ...({} as GlobalStandardProps), heading, headingId: 'desktop-onboarding-title', busy, next: action ? next : undefined, classNames: CLASS_NAMES,
    useServer: bindSnapshotSelector(store), copyText: async () => true, t,
  }
  const view = render(<AgentSetupStep {...props} />)
  return { next, heading, view }
}

describe('AgentLogoRow', () => {
  it('shows every agent\'s logo in one decorative row, named by each tile\'s title', () => {
    const { container } = render(<AgentLogoRow />)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryAllByRole('img')).toEqual([])
    const logos = [...container.querySelectorAll('img')]
    expect(logos.map(logo => [logo.getAttribute('src'), logo.getAttribute('alt'), logo.parentElement?.title]))
      .toEqual(AGENT_LOGOS.map(([name, , src]) => [src, '', name]))
  })
})

describe('AgentSetupSection', () => {
  it('shows the agents that connect by their logos, as the website does', () => {
    section({ view: listening(), disconnected: false })
    const list = screen.getByRole('list', { name: en['logos.label'] })
    const logos = within(list).getAllByRole('img')
    expect(logos.map(logo => logo.getAttribute('alt'))).toEqual(['ChatGPT', 'Claude', 'Gemini', 'Grok', 'MiniMax', 'DeepSeek', 'Kimi', 'GLM'])
    expect(logos.map(logo => logo.getAttribute('src'))).toEqual(AGENT_LOGOS.map(([, , src]) => src))
    expect(within(list).getAllByRole('listitem').map(item => item.title)).toEqual(AGENT_LOGOS.map(([name]) => name))
  })

  it('titles itself and shows the prompt while the server starts and waits for an agent', () => {
    const { store } = section({ view: null, disconnected: false })
    expect(screen.getByRole('region', { name: en.title })).toBeTruthy()
    expect(screen.getByText(en.description)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(en['status.starting'])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.copy }).disabled).toBe(true)
    act(() => { store.set({ view: listening(), disconnected: false }) })
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] }).value).toBe('Set up the WASD Engine MCP server…')
    expect(screen.getByRole('status').textContent).toBe(en['status.waiting'])
  })

  it('copies the prompt, and says so for a moment', async () => {
    vi.useFakeTimers()
    const { copy } = section({ view: listening(), disconnected: false })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.copy })) })
    expect(copy).toHaveBeenCalledWith('Set up the WASD Engine MCP server…')
    expect(screen.getByRole('button', { name: en.copied })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(2000) })
    expect(screen.getByRole('button', { name: en.copy })).toBeTruthy()
  })

  it('selects the prompt for the keyboard when the host refuses the clipboard', async () => {
    section({ view: listening(), disconnected: false }, async () => false)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.copy })) })
    const area = screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] })
    expect(screen.getByRole('button', { name: en.copyFailed })).toBeTruthy()
    expect(document.activeElement).toBe(area)
    expect(area.selectionEnd - area.selectionStart).toBe(area.value.length)
  })

  it('names the connected agent', () => {
    section({ view: listening({ clients: [{ id: 'claude-code', title: 'Claude Code', lastSeen: 1 }] }), disconnected: false })
    expect(screen.getByRole('status').textContent).toBe('Claude Code is connected.')
  })

  it('asks to paste the prompt again into an agent that sent an earlier token, before naming the connected agent', () => {
    const { store } = section({
      view: listening({ clients: [{ id: 'claude-code', title: 'Claude Code', lastSeen: 1 }], outdated: [{ id: 'codex', title: 'Codex', lastSeen: 2 }] }),
      disconnected: false,
    })
    expect(screen.getByRole('status').textContent).toBe('Codex tried to connect with an old token. Paste this prompt into it again.')
    act(() => { store.set({ view: listening({ outdated: [{ id: 'agent', title: 'Connected agent', lastSeen: 2 }] }), disconnected: false }) })
    expect(screen.getByRole('status').textContent).toBe(en['status.outdatedAgent'])
  })

  it('says that another WASD Engine serves the agents while the server stands by, with the same prompt', () => {
    section({ view: listening({ state: 'standby', clients: [{ id: 'claude-code', title: 'Claude Code', lastSeen: 1 }] }), disconnected: false })
    expect(screen.getByRole('status').textContent).toBe(en['status.standby'])
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] }).value).toBe('Set up the WASD Engine MCP server…')
  })

  it('reports a failed server and a lost connection to the Host', () => {
    const { store } = section({ view: { state: 'failed', message: 'Port 9273 is taken.', clients: [], outdated: [] }, disconnected: false })
    expect(screen.getByRole('status').textContent).toBe('The MCP server is not running. Port 9273 is taken.')
    act(() => { store.set({ view: listening(), disconnected: true }) })
    expect(screen.getByRole('status').textContent).toBe(en['status.disconnected'])
  })
})

describe('AgentSetupSection workflow', () => {
  const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(name) })

  it('offers how the user builds games, WASD Engine on its own until the user chooses', () => {
    section({ view: listening(), disconnected: false })
    const group = screen.getByRole('group', { name: en['workflow.label'] })
    expect(within(group).getAllByRole('radio').map(input => input.parentElement?.textContent)).toEqual([
      `${en['workflow.standalone']}${en['workflow.standaloneDescription']}`,
      `${en['workflow.agent']}${en['workflow.agentDescription']}`,
    ])
    expect(radio(en['workflow.standalone']).checked).toBe(true)
    expect(radio(en['workflow.agent']).checked).toBe(false)
  })

  it('saves a choice and shows it while it saves', async () => {
    const { onboardingStore, setWorkflow } = section({ view: listening(), disconnected: false })
    let accept: (accepted: boolean) => void = () => {}
    setWorkflow.mockImplementation(() => new Promise<boolean>((resolve) => { accept = resolve }))
    fireEvent.click(radio(en['workflow.agent']))
    expect(setWorkflow).toHaveBeenCalledExactlyOnceWith('agent')
    expect(radio(en['workflow.agent']).checked).toBe(true)
    await act(async () => {
      onboardingStore.set(onboardingSnapshot('agent'))
      accept(true)
    })
    expect(radio(en['workflow.agent']).checked).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each(['refused', 'rejected'] as const)('says a %s choice was not saved and shows the saved one again', async (failure) => {
    const { setWorkflow } = section({ view: listening(), disconnected: false }, undefined, onboardingSnapshot('agent'))
    if (failure === 'refused') setWorkflow.mockResolvedValue(false)
    else setWorkflow.mockRejectedValue(new Error('Disconnected'))
    await act(async () => { fireEvent.click(radio(en['workflow.standalone'])) })
    expect(screen.getByRole('alert').textContent).toBe(en['workflow.failed'])
    expect(radio(en['workflow.agent']).checked).toBe(true)
  })

  it('waits while the choice loads or cannot change, and hides it where the Host keeps no introduction', () => {
    const { onboardingStore } = section({ view: listening(), disconnected: false }, undefined, onboardingSnapshot(undefined, { status: 'loading' }))
    const group = screen.getByRole<HTMLFieldSetElement>('group', { name: en['workflow.label'] })
    expect(group.disabled).toBe(true)
    act(() => { onboardingStore.set(onboardingSnapshot('agent', { writable: false })) })
    expect(group.disabled).toBe(true)
    expect(radio(en['workflow.agent']).checked).toBe(true)
    act(() => { onboardingStore.set(onboardingSnapshot(undefined)) })
    expect(group.disabled).toBe(false)
    act(() => { onboardingStore.set(onboardingSnapshot(undefined, { status: 'unavailable' })) })
    expect(screen.queryByRole('group', { name: en['workflow.label'] })).toBeNull()
  })
})

describe('AgentSetupStep', () => {
  it('draws the introduction\'s page with its classes, a heading the introduction can focus, and the logos', () => {
    const { heading, view } = step()
    const title = screen.getByRole('heading', { level: 1, name: en.title })
    expect(title.id).toBe('desktop-onboarding-title')
    expect(heading.current).toBe(title)
    expect(title.tabIndex).toBe(-1)
    expect(title.parentElement?.className).toBe('copy')
    expect(screen.getByText(en.description).className).toBe('subtitle')
    expect((view.container.firstElementChild as HTMLElement).className).toBe('content')
    expect(screen.getAllByRole('img')).toHaveLength(AGENT_LOGOS.length)
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] }).value).toBe('Set up the WASD Engine MCP server…')
    const action = screen.getByRole('button', { name: en.continue })
    expect(action.classList.contains('action')).toBe(true)
    expect(action.parentElement?.className).toBe('primary-action')
  })

  it('finishes the introduction with Continue, whether or not an agent connected', () => {
    const { next } = step()
    fireEvent.click(screen.getByRole('button', { name: en.continue }))
    expect(next).toHaveBeenCalledOnce()
  })

  it('shows no Continue when the introduction shows its own', () => {
    step(false, false)
    expect(screen.getByRole('heading', { level: 1, name: en.title })).not.toBeNull()
    expect(screen.queryByRole('button', { name: en.continue })).toBeNull()
    expect(document.querySelector('.primary-action')).toBeNull()
  })

  it('waits while the introduction is busy', () => {
    const { next } = step(true)
    const action = screen.getByRole('button', { name: en.continue })
    expect(action.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(action)
    expect(next).not.toHaveBeenCalled()
  })
})
