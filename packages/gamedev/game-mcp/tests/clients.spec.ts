/**
 * The server names each request's agent from its client information or User-Agent, lists the agents it saw, takes the
 * agents of earlier runs, and names the agents whose latest request carried an earlier token.
 */
import { describe, expect, it } from 'vitest'
import { ClientDirectory, UNKNOWN_CLIENT } from '../src/clients.ts'

const CLIENT_INFO = 'io.modelcontextprotocol/clientInfo'

function initialize(name: string, title?: string) {
  return { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1', ...title === undefined ? {} : { title } } } }
}

function modern(name: string) {
  return { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: { [CLIENT_INFO]: { name, version: '1' } } } }
}

describe('ClientDirectory.identify', () => {
  it('reads the client information of a 2026-07-28 request envelope', () => {
    const clients = new ClientDirectory()
    expect(clients.identify(modern('codex-mcp-client'), 'reqwest/0.12', 1)).toEqual({ id: 'codex-mcp-client', title: 'Codex' })
  })

  it('remembers the client information of an initialize request for later requests with the same User-Agent', () => {
    const clients = new ClientDirectory()
    expect(clients.identify(initialize('claude-code'), 'node', 1)).toEqual({ id: 'claude-code', title: 'Claude Code' })
    expect(clients.identify({ jsonrpc: '2.0', id: 3, method: 'tools/call' }, 'node', 2)).toEqual({ id: 'claude-code', title: 'Claude Code' })
    expect(clients.identify({ jsonrpc: '2.0', id: 3, method: 'tools/call' }, 'other', 3)).toEqual({ id: 'other', title: 'other' })
  })

  it('reads initialize requests inside a batch', () => {
    const clients = new ClientDirectory()
    expect(clients.identify([{ jsonrpc: '2.0', method: 'notifications/initialized' }, initialize('Zed Editor')], 'zed/1', 1))
      .toEqual({ id: 'zed-editor', title: 'Zed Editor' })
  })

  it('uses the title the client gives for a name without a known display name', () => {
    expect(new ClientDirectory().identify(initialize('my-agent', 'My Agent'), '', 1)).toEqual({ id: 'my-agent', title: 'My Agent' })
  })

  it('falls back to the User-Agent product, and to a generic agent for HTTP libraries and missing names', () => {
    const clients = new ClientDirectory()
    expect(clients.identify(undefined, 'claude-code/2.1.0 (cli)', 1)).toEqual({ id: 'claude-code', title: 'Claude Code' })
    expect(clients.identify(undefined, 'codex_cli_rs/0.40.0 (Mac OS 26.0)', 1)).toEqual({ id: 'codex-cli-rs', title: 'Codex' })
    expect(clients.identify(undefined, 'node', 1)).toEqual(UNKNOWN_CLIENT)
    expect(clients.identify(undefined, 'python-httpx/0.28', 1)).toEqual(UNKNOWN_CLIENT)
    expect(clients.identify(undefined, '', 1)).toEqual(UNKNOWN_CLIENT)
    expect(clients.identify(initialize('///'), '', 1)).toEqual(UNKNOWN_CLIENT)
    expect(clients.identify('not a message', '', 1)).toEqual(UNKNOWN_CLIENT)
  })

  it('lists the agents most recent first and keeps the newest eight', () => {
    const clients = new ClientDirectory()
    for (let index = 0; index < 10; index += 1) clients.identify(modern(`agent-${index}`), '', index)
    clients.identify(modern('agent-5'), '', 20)
    const listed = clients.list()
    expect(listed).toHaveLength(8)
    expect(listed[0]).toEqual({ id: 'agent-5', title: 'agent-5', lastSeen: 20 })
    expect(listed.map(client => client.id)).not.toContain('agent-0')
    expect(listed.map(client => client.id)).not.toContain('agent-1')
  })
})

describe('ClientDirectory.restore', () => {
  it('lists the agents of earlier runs before any request, ahead of none, and newer requests ahead of them', () => {
    const clients = new ClientDirectory()
    clients.identify(modern('cursor'), '', 1)
    clients.restore([{ id: 'claude-code', title: 'Claude Code', lastSeen: 5 }, { id: 'codex', title: 'Codex', lastSeen: 4 }])
    expect(clients.list().map(client => client.id)).toEqual(['claude-code', 'codex'])
    clients.identify(modern('codex'), '', 9)
    expect(clients.list()).toEqual([{ id: 'codex', title: 'Codex', lastSeen: 9 }, { id: 'claude-code', title: 'Claude Code', lastSeen: 5 }])
    clients.restore(Array.from({ length: 10 }, (_, index) => ({ id: `agent-${index}`, title: `Agent ${index}`, lastSeen: 10 - index })))
    expect(clients.list().map(client => client.id)).toEqual(['agent-0', 'agent-1', 'agent-2', 'agent-3', 'agent-4', 'agent-5', 'agent-6', 'agent-7'])
    clients.restore([])
    expect(clients.list()).toEqual([])
  })
})

describe('ClientDirectory.refuse', () => {
  it('names the agents whose latest request carried an earlier token, once each, until their User-Agent calls with the current one', () => {
    const clients = new ClientDirectory()
    clients.refuse('claude-code/2.1.0 (cli)', 1)
    clients.refuse('codex_cli_rs/0.40.0', 2)
    clients.refuse('claude-code/2.1.0 (sdk-ts)', 3)
    clients.refuse('node', 4)
    expect(clients.outdated()).toEqual([
      { id: 'agent', title: 'Connected agent', lastSeen: 4 },
      { id: 'claude-code', title: 'Claude Code', lastSeen: 3 },
      { id: 'codex-cli-rs', title: 'Codex', lastSeen: 2 },
    ])
    // The Claude Code whose User-Agent calls with the current token leaves the other one named, by its own request.
    clients.identify(initialize('claude-code'), 'claude-code/2.1.0 (sdk-ts)', 5)
    expect(clients.outdated()).toEqual([
      { id: 'agent', title: 'Connected agent', lastSeen: 4 },
      { id: 'codex-cli-rs', title: 'Codex', lastSeen: 2 },
      { id: 'claude-code', title: 'Claude Code', lastSeen: 1 },
    ])
    clients.identify(undefined, 'claude-code/2.1.0 (cli)', 6)
    clients.identify(undefined, 'node', 7)
    expect(clients.outdated().map(client => client.id)).toEqual(['codex-cli-rs'])
    expect(clients.list().map(client => client.id)).toEqual(['agent', 'claude-code'])
  })

  it('names a refused agent by the client information its User-Agent sent earlier, and keeps the newest eight User-Agents', () => {
    const clients = new ClientDirectory()
    clients.identify(initialize('my-agent', 'My Agent'), 'node', 1)
    clients.refuse('node', 2)
    expect(clients.outdated()).toEqual([{ id: 'my-agent', title: 'My Agent', lastSeen: 2 }])
    for (let index = 0; index < 10; index += 1) clients.refuse(`agent-${index}/1`, 10 + index)
    const named = clients.outdated().map(client => client.id)
    expect(named).toHaveLength(8)
    expect(named[0]).toBe('agent-9')
    expect(named).not.toContain('my-agent')
  })
})
