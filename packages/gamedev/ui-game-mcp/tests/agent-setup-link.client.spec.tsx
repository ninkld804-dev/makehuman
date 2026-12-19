// @vitest-environment jsdom
/**
 * The agent status row at the sidebar foot: Connected to the agent with a green check once an agent has called WASD
 * Engine, a prompt to reconnect until then, a warning to set an agent up again once it sent an earlier token, the
 * server's start and stop, the label alone in the rail's tooltip, and a dialog with the setup prompt that says how to
 * reconnect while no agent is connected. An agent that named itself in none of its requests is named in the window's
 * language, not by the Host's English stand-in.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameMcpView } from '@deepseek-ai/dsh-game-mcp/types'
import { agentLinkState, AgentSetupLink, type AgentSetupLinkProps } from '../src/client/AgentSetupLink.tsx'
import { en } from '../src/client/locales.ts'
import type { ServerSnapshot } from '../src/client/source.ts'

afterEach(cleanup)

const t = makeTranslate(en)
const CLAUDE = { id: 'claude-code', title: 'Claude Code', lastSeen: 1 }
/** The Host's stand-in for an agent that named itself in none of its requests. */
const UNNAMED = { id: 'agent', title: 'Connected agent', lastSeen: 1 }

function server(clients: GameMcpView['clients'] = [], overrides: Partial<GameMcpView> = {}): ServerSnapshot {
  return {
    view: { state: 'listening', url: 'http://127.0.0.1:9273/mcp', prompt: 'Set up the WASD Engine MCP server…', clients, outdated: [], ...overrides },
    disconnected: false,
  }
}

function view(wide: boolean, snapshot = server()) {
  const serverStore = createSnapshotStore<ServerSnapshot>(snapshot)
  const props = {
    ...({} as GlobalStandardProps), wide, useServer: bindSnapshotSelector(serverStore), copyText: async () => true, t,
  } as AgentSetupLinkProps
  render(<AgentSetupLink {...props} />)
  return serverStore
}

it('reads the state from the server: starting, stopped, waiting for a reconnect, connected, or set up with an earlier token', () => {
  expect(agentLinkState({ view: null, disconnected: false })).toEqual({ kind: 'starting' })
  expect(agentLinkState({ ...server([CLAUDE]), disconnected: true })).toEqual({ kind: 'starting' })
  expect(agentLinkState({ view: { state: 'failed', message: 'port held', clients: [], outdated: [] }, disconnected: false })).toEqual({ kind: 'failed' })
  expect(agentLinkState(server())).toEqual({ kind: 'reconnect' })
  expect(agentLinkState(server([CLAUDE]))).toEqual({ kind: 'connected', name: 'Claude Code' })
  expect(agentLinkState(server([UNNAMED]))).toEqual({ kind: 'connected', name: null })
  // A server on standby, whose agents another WASD Engine serves with the same token, reads as a listening one.
  expect(agentLinkState(server([], { state: 'standby' }))).toEqual({ kind: 'reconnect' })
  expect(agentLinkState(server([CLAUDE], { state: 'standby' }))).toEqual({ kind: 'connected', name: 'Claude Code' })
  // An agent that sent an earlier token comes first, since its calls fail until it is set up again.
  expect(agentLinkState(server([CLAUDE], { outdated: [{ ...CLAUDE, id: 'codex', title: 'Codex' }] }))).toEqual({ kind: 'outdated', name: 'Codex' })
  expect(agentLinkState(server([], { outdated: [UNNAMED] }))).toEqual({ kind: 'outdated', name: null })
})

it('asks to reconnect the agent until one calls, then says it is connected', () => {
  const serverStore = view(true)
  const reconnect = screen.getByRole('button', { name: en['link.reconnect'] })
  expect(reconnect.textContent).toBe(en['link.reconnect'])
  expect(reconnect.getAttribute('data-state')).toBe('reconnect')
  fireEvent.click(reconnect)
  expect(screen.getByText(en['link.reconnectHint'])).toBeTruthy()
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] }).value).toBe('Set up the WASD Engine MCP server…')
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(screen.queryByRole('textbox')).toBeNull()
  act(() => { serverStore.set(server([CLAUDE])) })
  const connected = screen.getByRole('button', { name: 'Connected to Claude Code' })
  expect(connected.getAttribute('data-state')).toBe('connected')
  fireEvent.click(connected)
  expect(screen.getByText(en['link.connectedHint'])).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('Claude Code is connected.')
})

it('asks to set up an agent again that sent an earlier token, with the prompt', () => {
  const serverStore = view(true, server([], { outdated: [CLAUDE] }))
  const outdated = screen.getByRole('button', { name: 'Set up Claude Code again' })
  expect(outdated.getAttribute('data-state')).toBe('outdated')
  fireEvent.click(outdated)
  expect(screen.getByRole('dialog', { name: 'Set up Claude Code again' })).toBeTruthy()
  expect(screen.getByText(en.description)).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('Claude Code tried to connect with an old token. Paste this prompt into it again.')
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['prompt.label'] }).value).toBe('Set up the WASD Engine MCP server…')
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  // Set up again, the agent calls with the current token.
  act(() => { serverStore.set(server([CLAUDE])) })
  expect(screen.getByRole('button', { name: 'Connected to Claude Code' })).toBeTruthy()
  act(() => { serverStore.set(server([], { outdated: [UNNAMED] })) })
  expect(screen.getByRole('button', { name: en['link.outdatedAgent'] }).textContent).toBe('Set up your agent again')
})

it('shows the icon alone in the rail', () => {
  view(false, server([CLAUDE]))
  expect(screen.getByRole('button', { name: 'Connected to Claude Code' }).textContent).toBe('')
})

it('names an agent that named itself in none of its requests in the window\'s language', () => {
  view(true, server([UNNAMED]))
  const connected = screen.getByRole('button', { name: en['link.connectedAgent'] })
  expect(connected.textContent).toBe('Connected to your agent')
  fireEvent.click(connected)
  expect(screen.getByRole('status').textContent).toBe('Your agent is connected.')
  expect(screen.queryByText(/Connected agent/)).toBeNull()
})
