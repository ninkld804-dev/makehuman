/** The add-on tool for agents connected through WASD Engine's MCP server. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadCatalog } from '../src/catalog.ts'
import { gameAddonMcpProvider, MCP_DESCRIPTION, MCP_PROVIDER_ID } from '../src/mcp.ts'
import { mcpInstructions } from '../src/prompt.ts'
import { TOOL_NAME, type GameAddonToolHost } from '../src/tools.ts'
import { scratch, writeCatalog, type Scratch } from './fixtures.ts'

let dir: Scratch | undefined

afterEach(async () => {
  await dir?.cleanup()
  dir = undefined
})

async function host(): Promise<{ host: GameAddonToolHost; catalog: Awaited<ReturnType<typeof loadCatalog>> }> {
  dir = await scratch('mcp')
  const catalog = await loadCatalog(await writeCatalog(dir.root))
  // The provider reads only the catalog; the calls below stop in preparation, before the manager would run.
  const guides = new Map([['test-look', { name: 'test-look', description: 'Make a game look finished.', body: '# Look\n', folder: dir.root }]])
  return { catalog, host: { manager: { catalog } as GameAddonToolHost['manager'], guides, resultChars: 8192, batchChars: 40_000, project: requested => Promise.resolve(requested ?? '/none') } }
}

describe('gameAddonMcpProvider', () => {
  it('offers game_addons under the game prefix, requires absolute projects, and needs one for changes', async () => {
    const provider = gameAddonMcpProvider((await host()).host)
    expect(provider.id).toBe(MCP_PROVIDER_ID)
    const [tool] = provider.tools()
    expect(tool?.name).toBe(TOOL_NAME)
    expect(tool?.name.startsWith(`${provider.id}_`)).toBe(true)
    expect(tool?.readOnly).toBe(false)
    const parameters = tool?.definition.parameters as { properties: { project: { description: string } } }
    expect(parameters.properties.project.description).toMatch(/^Absolute path/u)
    const call = { client: { id: 'claude-code', title: 'Claude Code' }, signal: new AbortController().signal, session: vi.fn(), reveal: vi.fn() }
    await expect(tool!.prepare!({ action: 'search', project: 'relative' }, call)).rejects.toThrow(/project must be an absolute path/u)
    await expect(tool!.prepare!({ action: 'search', project: 'relative' }, call)).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    await expect(tool!.prepare!({ action: 'install', id: 'x' }, call)).rejects.toThrow(/action install needs project/u)
    await expect(tool!.prepare!({ action: 'install', id: 'x' }, call)).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    expect(await tool!.prepare!({ action: 'search', query: 'camera' }, call)).toEqual({ args: { action: 'search', query: 'camera' } })
    expect(await tool!.prepare!({ action: 'remove', id: 'x', project: '/games/a' }, call)).toEqual({ args: { action: 'remove', id: 'x', project: '/games/a' } })
    expect(call.session).not.toHaveBeenCalled()
    expect(await provider.status(new AbortController().signal)).toEqual({ state: 'ready' })
  })

  it('sends connected agents to action search for the catalog, which the server instructions do not repeat', async () => {
    const { host: toolHost } = await host()
    const provider = gameAddonMcpProvider(toolHost)
    expect(provider.instructions).toBe(mcpInstructions([{ name: 'test-look', description: 'Make a game look finished.' }]))
    expect(provider.instructions).toContain('wasd_addons.enable')
    // The guides that go with the add-ons are read through the guide action, since connected agents have no skills.
    expect(provider.instructions).toContain('read it with action guide and its name as id:\n- test-look: Make a game look finished.')
    expect(provider.instructions).toContain('Read the catalog\'s index with action search and no query before you plan a game')
    expect(provider.instructions).not.toContain('test-camera')
  })

  it('says what the add-ons add in its line of the server instructions, and asks for the catalog\'s index before a game is planned in the tool\'s description', async () => {
    const provider = gameAddonMcpProvider((await host()).host)
    expect(provider.description).toBe(MCP_DESCRIPTION)
    // The server instructions say in their first step when to read the index and install, so the line names only the jobs.
    expect(MCP_DESCRIPTION).toBe('Tested Godot add-ons that do common jobs better than new code, from light, effects, and terrain '
      + 'to characters, AI, cameras, menus, and HUD.')
    // Every provider's description shares the overview's 4,096 characters, so this one grows no longer.
    expect(MCP_DESCRIPTION.length).toBeLessThanOrEqual(141)
    const [tool] = provider.tools()
    expect(tool?.description).toBe(`${tool?.definition.description ?? ''} Before you plan a game, read the catalog's index with action search and no query.`)
  })
})
