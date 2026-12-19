/**
 * WASDEngine fork spec for the automatic update restart: a ready update installs in the `automatic` mode once the
 * computer's input, the app's sound, the shell, the Host's tasks and agents, and the game tools have all been quiet for
 * the idle time, and the next launch learns from a marker whether the main window was shown.
 * `wasdengine/FORK.md` (repository root) runs this spec after every upstream merge.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopIdleInspection } from '../src/host-process.ts'
import type { DesktopUpdateState } from '../src/ipc.ts'
import type { DesktopUpdateInstallMode } from '../src/update-coordinator.ts'
import {
  RESTART_MARKER_FILE, RESTART_MARKER_MS, WasdengineIdleRestart, discardRestartMarker, resolveWasdengineIdleRestartConfig,
  takeRestartMarker, writeRestartMarker, type WasdengineIdleRestartOptions,
} from '../src/wasdengine-update-restart.ts'

const VERSION = '1.2.0'
const CONFIG = { idleMs: 600_000, checkMs: 60_000 }

let state: DesktopUpdateState
let revision: number
let allowed: boolean
let inputIdleMs: number
let audible: boolean
let inspection: DesktopIdleInspection
const inspect = vi.fn((): Promise<DesktopIdleInspection> | undefined => Promise.resolve(inspection))
const install = vi.fn(async (_version: string, _revision?: number, _mode?: DesktopUpdateInstallMode): Promise<DesktopUpdateState> => state)
const log = vi.fn()
const updates = { get state() { return state }, get revision() { return revision }, install }

function create(overrides: Partial<WasdengineIdleRestartOptions> = {}): WasdengineIdleRestart {
  return new WasdengineIdleRestart({
    updates: () => updates, config: CONFIG, allowed: () => allowed, inputIdleMs: () => inputIdleMs,
    audible: () => audible, inspect, log, ...overrides,
  })
}

function publish(restart: WasdengineIdleRestart, next: DesktopUpdateState): void {
  state = next
  restart.published(next)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  state = { phase: 'idle' }
  revision = 0
  allowed = true
  inputIdleMs = CONFIG.idleMs
  audible = false
  inspection = { activeTasks: false, agentsQuietMs: CONFIG.idleMs, games: [{ source: 'connected-agents', busy: false }] }
  inspect.mockImplementation(() => Promise.resolve(inspection))
  install.mockImplementation(async () => state)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('resolveWasdengineIdleRestartConfig', () => {
  it('waits ten minutes of quiet and checks every minute unless the environment says otherwise', () => {
    expect(resolveWasdengineIdleRestartConfig({})).toEqual({ idleMs: 600_000, checkMs: 60_000 })
    expect(resolveWasdengineIdleRestartConfig({ WASD_DESKTOP_UPDATE_IDLE_MS: '5000', WASD_DESKTOP_UPDATE_IDLE_CHECK_MS: '1000' }))
      .toEqual({ idleMs: 5000, checkMs: 1000 })
    expect(() => resolveWasdengineIdleRestartConfig({ WASD_DESKTOP_UPDATE_IDLE_MS: '10' })).toThrow('WASD_DESKTOP_UPDATE_IDLE_MS')
  })
})

describe('WasdengineIdleRestart', () => {
  it('installs a ready update in the automatic mode once everything has been quiet for the idle time', async () => {
    const restart = create()
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs - 1)
    expect(install).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(inspect).toHaveBeenCalledOnce()
    expect(install).toHaveBeenCalledExactlyOnceWith(VERSION, 0, 'automatic')
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`installing ${VERSION} automatically`))
  })

  it('arms nothing for states other than a ready update and disarms a check when the update stops being ready', async () => {
    const restart = create()
    for (const next of [{ phase: 'idle' }, { phase: 'available', version: VERSION }, { phase: 'downloading', version: VERSION, percent: 3 },
      { phase: 'ready' }] satisfies DesktopUpdateState[]) {
      publish(restart, next)
    }
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 3)
    expect(inspect).not.toHaveBeenCalled()
    publish(restart, { phase: 'ready', version: VERSION })
    publish(restart, { phase: 'installing', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 3)
    expect(inspect).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
  })

  it('keeps one check armed when the same ready update is published again', async () => {
    const restart = create()
    allowed = false
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs / 2)
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs / 2)
    allowed = true
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledOnce()
  })

  it.each([
    ['the shell does not allow it', () => { allowed = false }, 'shell'],
    ['the computer had input within the idle time', () => { inputIdleMs = CONFIG.idleMs - 1 }, 'input'],
    ['a page plays sound', () => { audible = true }, 'sound'],
    ['no Host runs', () => { inspect.mockReturnValue(undefined) }, 'host'],
    ['the Host cannot report its activity', () => { inspect.mockRejectedValue(new Error('Host stopped')) }, 'host'],
    ['a task runs', () => { inspection = { ...inspection, activeTasks: true } }, 'tasks'],
    ['an agent ran within the idle time', () => { inspection = { ...inspection, agentsQuietMs: CONFIG.idleMs - 1 } }, 'agents'],
    ['a connected agent calls a game tool', () => { inspection = { ...inspection, games: [{ source: 'connected-agents', busy: true }] } },
      'game:connected-agents'],
    ['a game ran within the idle time', () => {
      inspection = { ...inspection, games: [{ source: 'connected-agents', busy: false }, { source: 'library', busy: false, quietMs: 1000 }] }
    }, 'game:library'],
  ] as const)('waits while %s', async (_name, block, blocker) => {
    block()
    const restart = create()
    await expect(restart.blocker()).resolves.toBe(blocker)
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 3)
    expect(install).not.toHaveBeenCalled()
  })

  it('asks the Host only after the shell, input, and sound pass, and reads them again after its answer', async () => {
    const restart = create()
    allowed = false
    await restart.blocker()
    expect(inspect).not.toHaveBeenCalled()
    allowed = true
    const answer = Promise.withResolvers<DesktopIdleInspection>()
    inspect.mockReturnValueOnce(answer.promise)
    const blocker = restart.blocker()
    inputIdleMs = 0
    answer.resolve(inspection)
    await expect(blocker).resolves.toBe('input')
  })

  it('counts a game entry without a busy time since the Host started as quiet', async () => {
    inspection = { ...inspection, games: [{ source: 'library', busy: false }] }
    await expect(create().blocker()).resolves.toBeUndefined()
  })

  it('checks again after the check interval once the activity stops', async () => {
    const restart = create()
    audible = true
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 2)
    expect(install).not.toHaveBeenCalled()
    audible = false
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledExactlyOnceWith(VERSION, 0, 'automatic')
  })

  it('installs nothing when the update changes while the Host answers', async () => {
    const restart = create()
    const answer = Promise.withResolvers<DesktopIdleInspection>()
    inspect.mockReturnValueOnce(answer.promise)
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    revision = 1
    state = { phase: 'checking' }
    answer.resolve(inspection)
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 2)
    expect(install).not.toHaveBeenCalled()
  })

  it('checks the update that became ready while the Host answered', async () => {
    const restart = create()
    const answer = Promise.withResolvers<DesktopIdleInspection>()
    inspect.mockReturnValueOnce(answer.promise)
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    publish(restart, { phase: 'ready', version: '1.3.0' })
    answer.resolve(inspection)
    await vi.advanceTimersByTimeAsync(0)
    expect(install).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledExactlyOnceWith('1.3.0', 0, 'automatic')
  })

  it('checks again after an installation that started a task returned the update to ready', async () => {
    const restart = create()
    install.mockImplementationOnce(async () => {
      publish(restart, { phase: 'installing', version: VERSION })
      publish(restart, { phase: 'ready', version: VERSION })
      return state
    })
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledTimes(2)
  })

  it('stops the automatic installations of a version whose installation failed, and keeps those of the next version', async () => {
    const restart = create()
    install.mockImplementationOnce(async () => {
      publish(restart, { phase: 'error', failedOperation: 'install', version: VERSION, message: 'Host stop failed' })
      return state
    })
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledOnce()
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 3)
    expect(install).toHaveBeenCalledOnce()
    publish(restart, { phase: 'ready', version: '1.3.0' })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenLastCalledWith('1.3.0', 0, 'automatic')
  })

  it('logs an installation that did not start and checks again', async () => {
    const restart = create()
    install.mockRejectedValueOnce(new Error('desktop update: confirmed target is not ready'))
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('confirmed target is not ready'))
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledTimes(2)
  })

  it('waits when reading the shell throws, and checks again', async () => {
    let reads = 0
    const restart = create({ inputIdleMs: () => { reads++; if (reads === 1) throw new Error('powerMonitor unavailable'); return CONFIG.idleMs } })
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('powerMonitor unavailable'))
    expect(install).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    expect(install).toHaveBeenCalledOnce()
  })

  it('stops checking once disposed', async () => {
    const restart = create()
    publish(restart, { phase: 'ready', version: VERSION })
    restart.dispose()
    publish(restart, { phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs * 3)
    expect(inspect).not.toHaveBeenCalled()
  })
})

describe('restart marker', () => {
  let userData: string
  beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'wasd-restart-marker-')) })
  afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

  it('hands the next launch whether the window was shown, once', () => {
    writeRestartMarker(userData, { version: VERSION, visible: false, at: 1_000 })
    expect(takeRestartMarker(userData, VERSION, 1_000 + RESTART_MARKER_MS)).toEqual({ version: VERSION, visible: false, at: 1_000 })
    expect(existsSync(join(userData, RESTART_MARKER_FILE))).toBe(false)
    expect(takeRestartMarker(userData, VERSION, 2_000)).toBeUndefined()
  })

  it('ignores and deletes a marker that is too old, from the future, of a version that did not install, or unreadable', () => {
    for (const [text, now] of [
      [JSON.stringify({ version: '1.1.9', visible: true, at: 1_000 }), 1_000],
      [JSON.stringify({ version: VERSION, visible: true, at: 1_000 }), 1_001 + RESTART_MARKER_MS],
      [JSON.stringify({ version: VERSION, visible: true, at: 5_000 }), 4_999],
      [JSON.stringify({ version: VERSION, visible: 'yes', at: 1_000 }), 1_000],
      ['{"version"', 1_000],
      ['null', 1_000],
    ] as const) {
      writeFileSync(join(userData, RESTART_MARKER_FILE), text)
      expect(takeRestartMarker(userData, VERSION, now)).toBeUndefined()
      expect(existsSync(join(userData, RESTART_MARKER_FILE))).toBe(false)
    }
  })

  it('discards the marker of a failed installation and accepts a missing one', () => {
    writeRestartMarker(userData, { version: VERSION, visible: true, at: 1_000 })
    expect(JSON.parse(readFileSync(join(userData, RESTART_MARKER_FILE), 'utf8'))).toEqual({ version: VERSION, visible: true, at: 1_000 })
    discardRestartMarker(userData)
    discardRestartMarker(userData)
    expect(takeRestartMarker(userData, VERSION, 1_000)).toBeUndefined()
  })
})
