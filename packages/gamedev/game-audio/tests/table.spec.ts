/**
 * How the Host reads the `.wav` files of one `audio_review` table: four small files at once and a file over 16 MiB
 * alone beside them, and no file started once the call ends, which rejects after the reads in progress stopped.
 */
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reviewTable, type TableHost } from '../src/table.ts'
import { pcmWav, toneWav } from './signals.ts'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, open: vi.fn(actual.open) }
})

const { open: realOpen } = await vi.importActual<typeof fs>('node:fs/promises')

/** Bytes of each large file: over the 16 MiB from which the Host reads one file at a time. */
const LARGE_BYTES = 17 * 1024 * 1024

let folder = ''

beforeEach(async () => {
  folder = await fs.mkdtemp(join(tmpdir(), 'dsh-game-audio-table-'))
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) await fs.writeFile(join(folder, `${name}.wav`), toneWav([[0.1, 0.25]], 8000))
  for (const name of ['x', 'y']) {
    // A data chunk that runs to the end of a sparse file: 17 MiB of silence.
    await fs.writeFile(join(folder, `${name}.wav`), pcmWav({ sampleRate: 8000, frames: 0, dataLength: LARGE_BYTES - 44 }))
    await fs.truncate(join(folder, `${name}.wav`), LARGE_BYTES)
  }
})

afterEach(async () => {
  vi.mocked(fs.open).mockReset()
  await fs.rm(folder, { recursive: true, force: true })
})

/** The caps of the tables; the windows are never asked, since every sound is a `.wav` file. */
const HOST: TableHost = {
  scanLimits: { maxFolders: 10, maxSounds: 10 },
  maxReviewSeconds: 1,
  maxPreviewBytes: 32 * 1024 * 1024,
  maxReviewSounds: 64,
  measure: () => Promise.reject(new Error('no window measures a .wav file')),
}

/**
 * Hold every file the Host opens until a gate opens, recording the names it opened and how many handles it closed.
 * @returns the names in the order the Host opened them, the count of closed handles, how many files had opened when
 * each file's handle closed, and the gate.
 */
function holdOpens(): {
  readonly asked: string[]
  readonly closed: () => number
  readonly openedAtClose: ReadonlyMap<string, number>
  readonly gate: PromiseWithResolvers<undefined>
} {
  const asked: string[] = []
  const openedAtClose = new Map<string, number>()
  let closed = 0
  const gate = Promise.withResolvers<undefined>()
  vi.mocked(fs.open).mockImplementation(async (path, flags) => {
    const name = basename(String(path))
    asked.push(name)
    await gate.promise
    const handle = await realOpen(path, flags)
    const close = handle.close.bind(handle)
    handle.close = async () => {
      closed += 1
      openedAtClose.set(name, asked.length)
      await close()
    }
    return handle
  })
  return { asked, closed: () => closed, openedAtClose, gate }
}

/**
 * Review the eight files in one table.
 * @param signal - the call's cancellation.
 * @returns the table.
 */
function review(signal: AbortSignal): ReturnType<typeof reviewTable> {
  const targets = ['a', 'b', 'c', 'd', 'e', 'f', 'x', 'y'].map(name => ({ absolute: join(folder, `${name}.wav`), path: `${name}.wav` }))
  const pictures = { seesImages: () => Promise.resolve(false), keep: () => Promise.resolve([]) }
  return reviewTable(HOST, pictures, {} as never, { signal } as never, { project: folder, targets, picture: false })
}

it('reads four small files at once and a large file alone beside them', async () => {
  const { asked, openedAtClose, gate } = holdOpens()
  const table = review(new AbortController().signal)
  await vi.waitFor(() => { expect(asked).toHaveLength(5) })
  await new Promise((resolve) => { setImmediate(resolve) })
  expect(asked.toSorted()).toEqual(['a.wav', 'b.wav', 'c.wav', 'd.wav', 'x.wav'])
  gate.resolve(undefined)
  const { table: measured } = await table
  expect(measured.rows.map(row => [row.path, row.problem, row.silent])).toEqual([
    ...['a', 'b', 'c', 'd', 'e', 'f'].map(name => [`${name}.wav`, undefined, undefined]),
    ['x.wav', undefined, true],
    ['y.wav', undefined, true],
  ])
  // The second large file opened only once the first one's file closed; small files may open before or after it.
  expect(asked.indexOf('y.wav')).toBeGreaterThanOrEqual(openedAtClose.get('x.wav') ?? Number.POSITIVE_INFINITY)
})

it('starts no file once its call ends, and rejects after the reads in progress stopped', async () => {
  const { asked, closed, gate } = holdOpens()
  const ended = new AbortController()
  const table = review(ended.signal)
  await vi.waitFor(() => { expect(asked).toHaveLength(5) })
  ended.abort(new Error('the turn was cancelled'))
  gate.resolve(undefined)
  await expect(table).rejects.toThrow('the turn was cancelled')
  expect(closed()).toBe(5)
  expect(asked).toHaveLength(5)
})
