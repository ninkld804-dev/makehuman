/**
 * `writeWhole` of the kit for game tool plugins: a file appears whole or not at all, and on Windows a rename that
 * another program's hold refuses for a moment, as an antivirus scan does to a new file, is tried again before the
 * write fails.
 */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { writeWhole } from '../src/kit.ts'

const state = vi.hoisted(() => ({
  renameAttempts: 0,
  /** Codes the next renames fail with, in order. */
  renameFailures: [] as string[],
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: (async (...args: Parameters<typeof actual.rename>) => {
      state.renameAttempts += 1
      const code = state.renameFailures.shift()
      if (code !== undefined) throw Object.assign(new Error(`${code}: injected rename failure`), { code })
      await actual.rename(...args)
    }),
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  state.renameAttempts = 0
  state.renameFailures.length = 0
})

async function temporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-write-whole-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  return folder
}

/** Write `new` over a file that holds `old` while the renames fail with `failures`, running the waits at once. */
async function replaceWhile(platform: NodeJS.Platform, failures: readonly string[]): Promise<{ folder: string; written: Promise<void> }> {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
  vi.useFakeTimers()
  const folder = await temporaryFolder()
  await writeFile(join(folder, 'icon.png'), 'old')
  state.renameFailures.push(...failures)
  const written = writeWhole(join(folder, 'icon.png'), Buffer.from('new'))
  // Each test awaits the outcome; a rejection that comes before it does is not an unhandled one.
  written.catch(() => undefined)
  await vi.waitFor(() => { expect(state.renameAttempts).toBeGreaterThan(0) })
  await vi.runAllTimersAsync()
  return { folder, written }
}

describe('writeWhole', () => {
  it('writes the file and its folder, leaving no temporary file', async () => {
    const folder = await temporaryFolder()
    await writeWhole(join(folder, 'art', 'icon.png'), Buffer.from('new'))
    expect(await readFile(join(folder, 'art', 'icon.png'), 'utf8')).toBe('new')
    expect(await readdir(join(folder, 'art'))).toEqual(['icon.png'])
  })

  it('tries a rename that Windows refuses while another program holds the file again, and then writes the file', async () => {
    const { folder, written } = await replaceWhile('win32', ['EBUSY', 'EPERM', 'EACCES'])
    await written
    expect(state.renameAttempts).toBe(4)
    expect(await readFile(join(folder, 'icon.png'), 'utf8')).toBe('new')
    expect(await readdir(folder)).toEqual(['icon.png'])
  })

  it('fails after about 3 s of refused renames on Windows, keeping the earlier file and removing the temporary one', async () => {
    const { folder, written } = await replaceWhile('win32', Array.from({ length: 7 }, () => 'EPERM'))
    await expect(written).rejects.toMatchObject({ code: 'EPERM' })
    expect(state.renameAttempts).toBe(7)
    expect(await readFile(join(folder, 'icon.png'), 'utf8')).toBe('old')
    expect(await readdir(folder)).toEqual(['icon.png'])
  })

  it('fails at once for a refused rename outside Windows, and for any other failure on Windows', async () => {
    for (const [platform, code] of [['darwin', 'EPERM'], ['linux', 'EBUSY'], ['win32', 'EISDIR']] as const) {
      state.renameAttempts = 0
      const { folder, written } = await replaceWhile(platform, [code])
      await expect(written, platform).rejects.toMatchObject({ code })
      expect(state.renameAttempts, platform).toBe(1)
      expect(await readdir(folder), platform).toEqual(['icon.png'])
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})
