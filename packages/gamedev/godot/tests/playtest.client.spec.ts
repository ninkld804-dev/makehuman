/**
 * Playtest of a game project from the projects view: the window shows the project's Session, the right column takes its
 * Game tab, and the game starts once its state arrives, unless a game runs or starts, Godot is not ready, the user moved
 * to another Session, or the wait runs out; a project whose Session the window cannot show fails Playtest.
 */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import type { GodotRunView, GodotRuntimeView } from '../src/types.ts'
import type { GameFailure } from '../src/client/actions.ts'
import { PLAYTEST_POLL_MS, PLAYTEST_WAIT_MS, playtest, type PlaytestServices } from '../src/client/playtest.ts'
import type { GameSnapshot } from '../src/client/source.ts'
import { READY, run } from './client-fixtures.client.ts'

const S1 = SessionId('s1')
const S2 = SessionId('s2')
const PROJECT = brandString<WorkspaceId>('workspace-asteroids')

/**
 * The game state of a Session.
 * @param current - its run, or null.
 * @param runtime - the runtime.
 * @returns the snapshot.
 */
function game(current: GodotRunView | null, runtime: GodotRuntimeView = READY): GameSnapshot {
  return { state: { run: current, runtime, logs: [], cursor: 0 }, disconnected: false }
}

/**
 * A window whose clock only the waits advance; each wait applies the next queued change.
 * @returns the services and the state they read.
 */
function fakeWindow() {
  let clock = 0
  const state = {
    screen: undefined as SessionId | undefined,
    // Whether the right column adopted the layout of the Session on screen, so its Game tab can open.
    adopted: false,
    game: { state: null, disconnected: false } as GameSnapshot,
    listeners: new Set<() => void>(),
  }
  const changes: (() => void)[] = []
  const services = {
    showProject: vi.fn(async (_workspaceId: WorkspaceId) => S1),
    onScreen: () => state.screen,
    showTab: vi.fn((sessionId: SessionId) => sessionId === state.screen && state.adopted),
    game: vi.fn((_sessionId: SessionId): ReturnType<PlaytestServices['game']> => ({
      getSnapshot: () => state.game,
      subscribe: (listener: () => void) => {
        state.listeners.add(listener)
        return () => { state.listeners.delete(listener) }
      },
    })),
    play: vi.fn(async (_sessionId: SessionId): Promise<GameFailure | undefined> => undefined),
    now: () => clock,
    pause: vi.fn(async (ms: number) => {
      clock += ms
      changes.shift()?.()
    }),
  } satisfies PlaytestServices
  /** Show the project's Session with its Game tab and its state at once. */
  const ready = (snapshot: GameSnapshot): void => {
    state.screen = S1
    state.adopted = true
    state.game = snapshot
  }
  return { services, state, changes, ready, elapsed: () => clock }
}

describe('playtest', () => {
  it('shows the project\'s Session, waits until the window shows it with its Game tab and for its state, follows the game meanwhile, then starts it', async () => {
    const w = fakeWindow()
    const following: number[] = []
    w.changes.push(
      () => { w.state.screen = S1 },
      () => { w.state.adopted = true },
      () => {
        following.push(w.state.listeners.size)
        w.state.game = game(null)
      },
    )
    await expect(playtest(w.services, PROJECT)).resolves.toBeUndefined()
    expect(w.services.showProject).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(w.services.showTab.mock.calls.every(([sessionId]) => sessionId === S1)).toBe(true)
    expect(w.services.game).toHaveBeenCalledExactlyOnceWith(S1)
    expect(w.services.play).toHaveBeenCalledExactlyOnceWith(S1)
    expect(w.services.pause.mock.calls).toEqual([[PLAYTEST_POLL_MS], [PLAYTEST_POLL_MS], [PLAYTEST_POLL_MS]])
    // The game's stream stays followed while Playtest waits for the state, and released after.
    expect(following).toEqual([1])
    expect(w.state.listeners.size).toBe(0)
  })

  it('returns the failure of the start', async () => {
    const w = fakeWindow()
    w.ready(game(run('r1', { phase: 'exited', exitCode: 0 })))
    const failure: GameFailure = { issue: 'noProject', message: 'no project.godot' }
    w.services.play.mockResolvedValueOnce(failure)
    await expect(playtest(w.services, PROJECT)).resolves.toBe(failure)
    expect(w.services.pause).not.toHaveBeenCalled()
  })

  it.each([
    ['a game runs', game(run('r1', { phase: 'running' }))],
    ['a game starts', game(run('r1', { phase: 'preparing' }))],
    ['Godot installs', game(null, { state: 'installing' })],
    ['Godot is missing', game(null, { state: 'missing', message: 'Install Godot' })],
    ['no engine runs on this computer', game(null, { state: 'unsupported' })],
  ])('leaves the game to the Game tab when %s', async (_case, snapshot) => {
    const w = fakeWindow()
    w.ready(snapshot)
    await expect(playtest(w.services, PROJECT)).resolves.toBeUndefined()
    expect(w.services.showTab).toHaveBeenCalledWith(S1)
    expect(w.services.play).not.toHaveBeenCalled()
  })

  it('stops waiting for the state once the user moves to another Session', async () => {
    const w = fakeWindow()
    w.state.screen = S1
    w.state.adopted = true
    w.changes.push(() => { w.state.screen = S2 })
    await expect(playtest(w.services, PROJECT)).resolves.toBeUndefined()
    expect(w.services.pause).toHaveBeenCalledOnce()
    expect(w.services.play).not.toHaveBeenCalled()
    expect(w.state.listeners.size).toBe(0)
  })

  it('gives up after the wait when the Game tab never opens or the state never arrives', async () => {
    const tabless = fakeWindow()
    tabless.state.screen = S1
    await expect(playtest(tabless.services, PROJECT)).resolves.toBeUndefined()
    expect(tabless.elapsed()).toBe(PLAYTEST_WAIT_MS)
    expect(tabless.services.game).not.toHaveBeenCalled()

    const stateless = fakeWindow()
    stateless.state.screen = S1
    stateless.state.adopted = true
    await expect(playtest(stateless.services, PROJECT)).resolves.toBeUndefined()
    expect(stateless.elapsed()).toBe(PLAYTEST_WAIT_MS)
    expect(stateless.services.play).not.toHaveBeenCalled()
    expect(stateless.state.listeners.size).toBe(0)
  })

  it('returns without starting a game of a Session the window does not retain', async () => {
    const w = fakeWindow()
    w.ready(game(null))
    w.services.game.mockReturnValueOnce(undefined)
    await expect(playtest(w.services, PROJECT)).resolves.toBeUndefined()
    expect(w.services.play).not.toHaveBeenCalled()
  })

  it('fails when the window cannot show the project\'s Session', async () => {
    const w = fakeWindow()
    w.services.showProject.mockRejectedValueOnce(new Error('the Host refused the Session'))
    await expect(playtest(w.services, PROJECT)).rejects.toThrow('the Host refused the Session')
    expect(w.services.showTab).not.toHaveBeenCalled()
    expect(w.services.play).not.toHaveBeenCalled()
  })
})
