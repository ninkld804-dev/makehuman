/**
 * Whether a game of the library runs, read from this Mac's real list of processes: a program started from inside the
 * library's folder counts while it runs, also through a link that names the folder, and stops counting once it ends.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { systemRunning } from '../src/library-process.ts'

it.runIf(process.platform === 'darwin')('counts a program from the library\'s folder while it runs', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-wasd-ps-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const library = join(root, 'library')
  await mkdir(join(library, 'game'), { recursive: true })
  // The system lists a program by the path it was started from, so a link to Node in the folder stands in for a game.
  await symlink(process.execPath, join(library, 'game', 'Sky Keep'))
  await symlink(library, join(root, 'link'))
  const running = systemRunning('darwin')
  const signal = new AbortController().signal
  expect(await running(library, signal)).toBe(false)
  const game = spawn(join(library, 'game', 'Sky Keep'), ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', env: {} })
  const exited = once(game, 'exit')
  onTestFinished(async () => {
    game.kill()
    await exited
  })
  await once(game, 'spawn')
  expect(await running(library, signal)).toBe(true)
  expect(await running(join(root, 'link'), signal)).toBe(true)
  expect(await running(join(root, 'elsewhere'), signal)).toBe(false)
  game.kill()
  await exited
  expect(await running(library, signal)).toBe(false)
})
