/**
 * WASDEngine fork test of the update restart in Electron: the launch update's window and windows that refuse to close
 * must not keep the app from quitting to install, which mocked windows cannot show. WASD Engine 1.2.0 and 1.2.1 stopped
 * at "Restarting into version …" because their launch update window could not be closed.
 * Built-artifact regression: run after `pnpm run build`, which emits the `apps/desktop/lib/types` modules that the
 * fixture imports.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execa } from 'execa'
import { expect, it } from 'vitest'
import { UPDATE_QUIT_CLOSE_MS } from '../src/wasdengine-update-quit.ts'

const require = createRequire(import.meta.url)
const desktop = join(import.meta.dirname, '..')
const modules = join(desktop, 'lib', 'types')
const fixture = join(import.meta.dirname, 'fixtures', 'wasdengine-update-quit.mjs')
const hasDisplay = process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)

interface QuitReport {
  /** `install` once macOS reached the updater's native step, `quit` once the app quit, `stuck` when neither came. */
  readonly outcome: 'install' | 'quit' | 'stuck'
  readonly windows: number
  readonly elapsedMs: number
}

async function quit(scenario: string): Promise<QuitReport> {
  if (!existsSync(join(modules, 'wasdengine-update-quit.js'))) throw new Error(`missing the built Desktop modules in ${modules}; run pnpm run build`)
  const electron: unknown = require('electron')
  if (typeof electron !== 'string') throw new Error('Electron executable is unavailable')
  const userData = await mkdtemp(join(tmpdir(), 'wasd-update-quit-'))
  try {
    const result = await execa(electron, [fixture, modules, join(desktop, 'renderer'), userData, scenario], {
      env: { ELECTRON_RUN_AS_NODE: undefined }, timeout: 45_000, forceKillAfterDelay: 5_000, reject: false,
    })
    const report = join(userData, 'update-quit.json')
    if (!existsSync(report)) throw new Error(`the fixture wrote no report: ${result.stdout}\n${result.stderr}`)
    return JSON.parse(readFileSync(report, 'utf8')) as QuitReport
  } finally {
    await rm(userData, { recursive: true, force: true, maxRetries: 5 })
  }
}

// Linux Electron needs a display server.
it.skipIf(!hasDisplay)('closes the launch update window at once when the update installs', { retry: 0 }, async () => {
  const report = await quit('launch-install')
  expect(report).toMatchObject({ outcome: process.platform === 'darwin' ? 'install' : 'quit', windows: 0 })
  expect(report.elapsedMs).toBeLessThan(UPDATE_QUIT_CLOSE_MS)
})

it.skipIf(!hasDisplay)('quits when the user quits while the launch update window shows the restart', { retry: 0 }, async () => {
  const report = await quit('launch-quit')
  expect(report).toMatchObject({ outcome: 'quit', windows: 0 })
  expect(report.elapsedMs).toBeLessThan(UPDATE_QUIT_CLOSE_MS)
})

it.skipIf(!hasDisplay)('installs although windows refuse to close', { retry: 0 }, async () => {
  const report = await quit('stubborn')
  expect(report).toMatchObject({ outcome: process.platform === 'darwin' ? 'install' : 'quit', windows: 0 })
  expect(report.elapsedMs).toBeGreaterThanOrEqual(UPDATE_QUIT_CLOSE_MS)
})
