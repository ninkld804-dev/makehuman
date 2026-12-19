/**
 * WASD Engine: the Host gets nearly all of the time that the shell waits for it to stop, because the shell installs no
 * update after a Host that stopped without its plugins (fork-owned; `wasdengine/FORK.md` lists the fork changes).
 */
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { installProxyFromEnvironment } from '@deepseek-ai/dsh-http-proxy'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { afterEach, expect, it, vi } from 'vitest'
import { runProfile } from '../../cli/src/profile-boot.ts'
import { DESKTOP_SHUTDOWN_TIMEOUT_MS } from '../../desktop-host/src/wasdengine-shutdown.ts'
import { DesktopHostProcess } from '../src/host-process.ts'

vi.mock('node:child_process', async importOriginal => ({ ...await importOriginal<typeof import('node:child_process')>(), spawn: vi.fn() }))
vi.mock('@deepseek-ai/dsh-app-boot', async importOriginal => ({
  ...await importOriginal<typeof import('@deepseek-ai/dsh-app-boot')>(), boot: vi.fn(), installFailLoud: vi.fn(),
}))
vi.mock('@deepseek-ai/dsh-http-proxy', () => ({ installProxyFromEnvironment: vi.fn() }))

const homes: string[] = []

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

/** A Host process as the shell sees it, which stops `stopMs` after the shell asks it to. */
class StandInHost extends EventEmitter {
  connected = true
  exitCode: number | null = null
  readonly signalCode = null
  readonly kill = vi.fn(() => true)

  constructor(private readonly stopMs: number) { super() }

  send({ type }: { type: string }, sent: (error: Error | null) => void): boolean {
    sent(null)
    if (type === 'shutdown') {
      setTimeout(() => {
        this.emit('message', { type: 'shutdown-complete' })
        this.connected = false
        this.exitCode = 0
        this.emit('close', 0)
      }, this.stopMs)
    }
    return true
  }
}

it('lets a Host that takes all of its time stop by itself, so the update installs', async () => {
  vi.useFakeTimers()
  const child = new StandInHost(DESKTOP_SHUTDOWN_TIMEOUT_MS)
  vi.mocked(spawn).mockReturnValue(child as never)
  const host = new DesktopHostProcess('node', '/runtime', '/profile')
  const started = expect(host.start()).rejects.toThrow('dsh desktop host stopped')
  const stopped = expect(host.stop(true)).resolves.toBeUndefined()
  await vi.advanceTimersByTimeAsync(DESKTOP_SHUTDOWN_TIMEOUT_MS)
  await Promise.all([started, stopped])
  expect(child.kill).not.toHaveBeenCalled()
})

it('waits for the plugins as long as the caller of runProfile says before the process exits without them', async () => {
  const home = mkdtempSync(join(tmpdir(), 'wasd-host-shutdown-'))
  homes.push(home)
  mkdirSync(join(home, 'runtime'))
  for (const folder of [home, join(home, 'runtime')]) writeFileSync(join(folder, 'package.json'), '{"name":"test","version":"1.0.0"}')
  vi.stubEnv('DSH_HOME', home)
  // runProfile writes the suffix into the environment, which unstubAllEnvs then restores.
  vi.stubEnv('DSH_USER_AGENT_SUFFIX', undefined)
  vi.spyOn(process, 'on').mockReturnValue(process)
  const exit = vi.spyOn(process, 'exit').mockReturnValue(undefined as never)
  const ctx = new Context()
  ctx.provide('loader', { create: vi.fn() })
  ctx.provide('hmr', {})
  vi.mocked(installProxyFromEnvironment).mockResolvedValue(async () => {})
  vi.mocked(boot).mockImplementation(async (_name, _root, _patches, setup) => {
    await setup?.(ctx)
    return ctx
  })
  const { shutdown } = await runProfile({
    environment: createLaunchEnvironmentSnapshot([]), profile: 'desktop', patchFiles: [], args: [], shutdownTimeoutMs: DESKTOP_SHUTDOWN_TIMEOUT_MS,
    resolvedProfile: {
      profile: { skippedBundles: [], name: 'desktop', dir: home, patchPath: join(home, 'cordis.patch.yml'), patches: [], layers: [] },
      installAnchor: join(home, 'runtime/package.json'),
    },
  })
  const { promise, resolve } = Promise.withResolvers<undefined>()
  const dispose = vi.spyOn(ctx.fiber, 'dispose').mockReturnValue(promise)
  vi.useFakeTimers()
  const ended = shutdown.shutdown(0)
  await vi.advanceTimersByTimeAsync(DESKTOP_SHUTDOWN_TIMEOUT_MS - 1)
  expect(exit).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(exit).toHaveBeenCalledExactlyOnceWith(0)
  resolve(undefined)
  await ended
  dispose.mockRestore()
  await ctx.fiber.dispose()
})
