/**
 * The library's entry in the `game-mcp/activity` waterfall, in a Host composition with the real tool, prompt, Agent,
 * and Typert services: busy while a game of the library runs, last busy when a read last found it busy, busy with a
 * warning while the system's list of processes cannot be read, absent where the plugin keeps no library, and gone with
 * the plugin.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { GameActivity } from '@deepseek-ai/dsh-game-mcp'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WasdPlugins from '../src/index.ts'
import { LIBRARY_ACTIVITY } from '../src/library.ts'

/** The read of the system's list of processes, which the spec answers. */
const system = vi.hoisted(() => ({ running: vi.fn<(folder: string, signal: AbortSignal) => Promise<boolean>>() }))
vi.mock('../src/library-process.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/library-process.ts')>(),
  systemRunning: () => system.running,
}))

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  system.running.mockReset()
})

/** The plugin in a Host composition, and a read of the waterfall that puts another source's entry after its own. */
async function compose(library: boolean) {
  const root = await mkdtemp(join(tmpdir(), 'wasd-library-activity-'))
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const other: GameActivity = { source: 'connected-agents', busy: false }
  ctx.on('game-mcp/activity', async next => [...await next(), other])
  provideWorkingDirectoryFixture(ctx, root)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(TypertRegistry)
  const fiber = ctx.plugin(WasdPlugins, WasdPlugins.Config({ dataRoot: join(root, 'data'), library }))
  await fiber
  const activity = async () => (await ctx.waterfall('game-mcp/activity', () => Promise.resolve([]))).filter(entry => entry !== other)
  return { ctx, root, fiber, activity }
}

// The library holds games, and reads the list of processes, only on systems with desktop builds.
describe.runIf(process.platform === 'darwin' || process.platform === 'win32')('the library in game-mcp/activity', () => {
  it('is busy while a game of the library runs, keeps when it last was, and goes with the plugin', async () => {
    system.running.mockResolvedValue(false)
    const { ctx, root, fiber, activity } = await compose(true)
    expect(await activity()).toEqual([{ source: LIBRARY_ACTIVITY, busy: false }])
    expect(system.running).toHaveBeenLastCalledWith(join(root, 'data', 'library'), expect.any(AbortSignal))
    system.running.mockResolvedValue(true)
    const before = Date.now()
    const [busy] = await activity()
    expect(busy).toMatchObject({ source: LIBRARY_ACTIVITY, busy: true })
    expect(busy?.lastBusyAt).toBeGreaterThanOrEqual(before)
    system.running.mockResolvedValue(false)
    expect(await activity()).toEqual([{ source: LIBRARY_ACTIVITY, busy: false, lastBusyAt: busy?.lastBusyAt }])
    // The library's listener hands the waterfall on, so the other sources' entries remain.
    expect(await ctx.waterfall('game-mcp/activity', () => Promise.resolve([]))).toHaveLength(2)
    await fiber.dispose()
    expect(await activity()).toEqual([])
  })

  it('counts the library as busy, and warns, while the system\'s list of processes cannot be read', async () => {
    system.running.mockRejectedValue(new Error('ps: Operation not permitted'))
    const { ctx, activity } = await compose(true)
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    expect(await activity()).toEqual([{ source: LIBRARY_ACTIVITY, busy: true, lastBusyAt: expect.any(Number) as number }])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ps: Operation not permitted'))
  })
})

it('adds no entry where the plugin keeps no library', async () => {
  const { ctx, activity } = await compose(false)
  expect(ctx.get('wasdPlugins')).toBeDefined()
  expect(await activity()).toEqual([])
  expect(system.running).not.toHaveBeenCalled()
})
