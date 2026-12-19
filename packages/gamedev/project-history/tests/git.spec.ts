/**
 * The end of a store's Git commands: one that its signal ends goes together with the programs it started, which would
 * keep its output open, and once the app closes no command starts, while one without a signal runs to its end.
 */
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findSystemGit } from '@deepseek-ai/dsh-git-runtime'
import { StoreGit } from '../src/git.ts'

const git = await findSystemGit()

let root: string
let stopped: AbortController

/** A Git whose commands end as the test's app closes. */
function storeGit(timeoutMs = 60_000): StoreGit {
  if (git === undefined) throw new Error('git is required')
  return new StoreGit(git.path, root, root, { timeoutMs, outputMaxBytes: 1024 * 1024, bigFileBytes: 1024 * 1024 }, stopped.signal)
}

/** The arguments of a Git command that starts a shell, which says that it runs and then takes some seconds. */
function slow(seconds: number): string[] {
  return ['-c', `alias.slow=!echo running > running.txt; sleep ${String(seconds)}; echo done`, 'slow']
}

/** Wait until the command of {@link slow} runs. */
async function running(): Promise<void> {
  while (await stat(join(root, 'running.txt')).then(() => false, () => true)) await new Promise(settle => setTimeout(settle, 20))
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-project-git-')))
  stopped = new AbortController()
  await storeGit().run({ args: ['init', '--quiet', root], outsideStore: true })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe.skipIf(git === undefined)('StoreGit', () => {
  // Each test is shorter than its Git command, whose output the sleeping program would keep open.
  it('ends a command together with the programs it started when its signal aborts', async () => {
    const ended = new AbortController()
    const command = storeGit().run({ args: slow(120), signal: ended.signal })
    const failed = expect(command).rejects.toThrow('was cancelled')
    await running()
    ended.abort()
    await failed
  }, 30_000)

  it('ends a command together with the programs it started when it runs longer than its time', async () => {
    await expect(storeGit(1_000).run({ args: slow(120) })).rejects.toThrow('ran longer than 1000 ms')
  }, 30_000)

  it('starts no command once the app closes, and lets one that takes no signal run to its end', async () => {
    const command = storeGit().run({ args: slow(1) })
    await running()
    stopped.abort()
    await expect(storeGit().text(['--version'])).rejects.toThrow('was cancelled')
    expect((await command).stdout.toString('utf8').trim()).toBe('done')
  }, 30_000)
})
