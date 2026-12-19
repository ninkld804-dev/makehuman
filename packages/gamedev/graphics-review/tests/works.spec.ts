/**
 * What `graphics_review` remembers of the works it reviewed: the reviews its caller allows a work, which review each
 * call makes, and the text of the last; places that calls at the same time take and a failed call gives back, and the
 * turns those calls take; a work forgotten once its last review is older than the memory, six hours by default, but
 * never while a call reviews it; and the bound on the works remembered. The tool for connected agents shows the same
 * under an injected clock, with three reviews of a batch and one of a view of the running game, counted apart, with
 * four calls of one batch at once, and with calls that their agent cancels or that run out of time while the reviewer
 * works.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameToolCatalog, type McpCallResult } from '@deepseek-ai/dsh-game-mcp/src/catalog.ts'
import type { GameMcpCall } from '@deepseek-ai/dsh-game-mcp'
import { Config } from '../src/index.ts'
import { graphicsReviewMcpProvider } from '../src/mcp.ts'
import type { ReviewRequest } from '../src/review.ts'
import type { GraphicsReviewHost } from '../src/tools.ts'
import { REVIEWS, ReviewedWorks, type ReviewKind } from '../src/works.ts'

let folder: string | undefined

afterEach(async () => {
  if (folder !== undefined) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const call: GameMcpCall = {
  client: { id: 'claude-code', title: 'Claude Code' },
  signal: new AbortController().signal,
  session: () => Promise.reject(new Error('the review needs no Session')),
  reveal: () => {},
}

const LIMITS = { maxBytes: 1024 * 1024, maxEdge: 1568, maxPixels: 1_150_000, minPixels: 0 }

/** The tool's time limit for connected agents in these specs. */
const TIMEOUT_MS = 60_000

/** What a batch's closing line asks for before its last review. */
const AGAIN = 'then review this work again with a new image of all of it, the same work, and previous with what you changed and which notes '
  + 'you left and why.'

/** The closing line of a batch's first review that lists something to fix first. */
const FIRST = `Review 1 of 3 of "props". Make its Fix first changes in one pass, ${AGAIN}`

/** The closing line of a batch's second review that lists something to fix first. */
const SECOND = `Review 2 of 3 of "props". Make its Fix first changes in one pass, ${AGAIN}`

/** The closing line of a batch's third review. */
const LAST = 'Review 3 of 3 of "props", its last. Make its Fix first changes in one pass and move on.'

/** The refusal of a batch's fourth review. */
const REFUSAL = '"props" has had 3 graphics reviews, all that a batch gets. Finish what the last review says is still wrong, then move on.'

/**
 * A connected agent's `graphics_review` on one image in a folder of its own.
 * @param host - the provider's host without its limits and time limit.
 * @returns a call of the tool with the given work, of the given kind or a batch, which the given signal cancels.
 */
async function connected(
  host: Pick<GraphicsReviewHost, 'memoryMs' | 'now' | 'review'>,
): Promise<(work: string, kind?: ReviewKind, signal?: AbortSignal) => Promise<McpCallResult>> {
  folder = await mkdtemp(join(tmpdir(), 'dsh-graphics-review-works-'))
  const image = join(folder, 'sheet.png')
  await writeFile(image, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#336699' } }).png().toBuffer())
  const catalog = new GameToolCatalog(() => [graphicsReviewMcpProvider({ limits: LIMITS, timeoutMs: TIMEOUT_MS, ...host })], () => {})
  const [entry] = catalog.tools()
  return (work, kind = 'batch', signal = call.signal) =>
    catalog.run(entry!, { image, kind, work, subject: 'eight props on a neutral stage' }, { ...call, signal })
}

/**
 * The text of a result.
 * @param result - the result.
 * @returns its text blocks, joined.
 */
function text(result: McpCallResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** The signal of a call that is never cancelled. */
const LIVE = new AbortController().signal

describe('ReviewedWorks', () => {
  it('gives a work the reviews its caller allows, numbers each, and keeps the text of the last for the next', async () => {
    expect(REVIEWS).toEqual({ batch: 3, game: 1 })
    const works = new ReviewedWorks(60_000, () => 0)
    for (const [number, earlier] of [[1, undefined], [2, 'notes 1'], [3, 'notes 2']] as const) {
      const place = works.start('props', 3)!
      expect(await place.turn(LIVE)).toEqual({ number, earlier })
      place.given(`notes ${String(number)}`)
    }
    expect(works.start('props', 3)).toBeUndefined()
    const view = works.start('dungeon', 1)!
    expect(await view.turn(LIVE)).toEqual({ number: 1, earlier: undefined })
    view.given('view notes')
    expect(works.start('dungeon', 1)).toBeUndefined()
  })

  it('lets calls at the same time take only the places left, and gives back the place of a call that fails', async () => {
    const works = new ReviewedWorks(60_000, () => 0)
    const one = works.start('props', 2)!
    const failed = works.start('props', 2)!
    expect(works.start('props', 2)).toBeUndefined()
    failed[Symbol.dispose]()
    const two = works.start('props', 2)!
    const second = two.turn(LIVE)
    expect(await one.turn(LIVE)).toEqual({ number: 1, earlier: undefined })
    one.given('one')
    expect(await second).toEqual({ number: 2, earlier: 'one' })
    two.given('two')
    // A place whose review was counted stays taken.
    one[Symbol.dispose]()
    expect(works.start('props', 2)).toBeUndefined()
  })

  it('gives each call its turn once the calls before it end, with the number of a call before it that failed', async () => {
    const works = new ReviewedWorks(60_000, () => 0)
    const failing = works.start('props', 3)!
    const next = works.start('props', 3)!
    const last = works.start('props', 3)!
    const turns: string[] = []
    const nextTurn = next.turn(LIVE).then((turn) => {
      turns.push('next')
      return turn
    })
    const lastTurn = last.turn(LIVE).then((turn) => {
      turns.push('last')
      return turn
    })
    expect(await failing.turn(LIVE)).toEqual({ number: 1, earlier: undefined })
    turns.push('failing')
    failing[Symbol.dispose]()
    expect(await nextTurn).toEqual({ number: 1, earlier: undefined })
    next.given('notes 1')
    expect(await lastTurn).toEqual({ number: 2, earlier: 'notes 1' })
    expect(turns).toEqual(['failing', 'next', 'last'])
  })

  it('ends the wait of a call that is cancelled with its reason, and gives its place back once it ends', async () => {
    const works = new ReviewedWorks(60_000, () => 0)
    const one = works.start('props', 2)!
    const waiting = works.start('props', 2)!
    const cancel = new AbortController()
    const turn = waiting.turn(cancel.signal)
    cancel.abort(new Error('The agent cancelled the call.'))
    await expect(turn).rejects.toThrow('The agent cancelled the call.')
    await expect(waiting.turn(cancel.signal)).rejects.toThrow('The agent cancelled the call.')
    waiting[Symbol.dispose]()
    const again = works.start('props', 2)!
    expect(await one.turn(LIVE)).toEqual({ number: 1, earlier: undefined })
    one.given('one')
    expect(await again.turn(LIVE)).toEqual({ number: 2, earlier: 'one' })
  })

  it('forgets a work once its last review is older than the memory, but never while a call reviews it', async () => {
    let clock = 0
    const works = new ReviewedWorks(1000, () => clock)
    works.start('props', 2)!.given('notes')
    clock = 1000
    const kept = works.start('props', 2)!
    expect(await kept.turn(LIVE)).toEqual({ number: 2, earlier: 'notes' })
    kept[Symbol.dispose]()
    clock = 1001
    const anew = works.start('props', 2)!
    expect(await anew.turn(LIVE)).toEqual({ number: 1, earlier: undefined })
    anew.given('new notes')
    const reviewing = works.start('props', 2)!
    clock = 10_000
    expect(works.start('props', 2)).toBeUndefined()
    reviewing.given('last notes')
    expect(works.start('props', 2)).toBeUndefined()
  })

  it('forgets the work reviewed longest ago past a thousand works, but never one under review', async () => {
    const works = new ReviewedWorks(60_000, () => 0)
    const reviewing = works.start('reviewing', 2)!
    for (let index = 0; index < 1000; index += 1) works.start(`work ${String(index)}`, 2)!.given('notes')
    const oldest = works.start('work 0', 2)!
    expect((await oldest.turn(LIVE)).earlier).toBeUndefined()
    oldest[Symbol.dispose]()
    const next = works.start('work 1', 2)!
    expect((await next.turn(LIVE)).earlier).toBe('notes')
    next[Symbol.dispose]()
    // The work under review is still remembered with its place taken.
    expect(works.start('reviewing', 1)).toBeUndefined()
    reviewing.given('late notes')
  })
})

describe('graphics_review\'s count for connected agents', () => {
  it('remembers a work for six hours by default, and refuses a memory of nothing', () => {
    expect(Config({}).reviewMemoryMs).toBe(6 * 60 * 60 * 1000)
    expect(() => Config({ reviewMemoryMs: 0 })).toThrow()
  })

  it('reviews a work anew once its last review is older than the memory, without the earlier notes', async () => {
    let clock = 0
    const requests: Omit<ReviewRequest, 'addons' | 'tools'>[] = []
    const run = await connected({
      memoryMs: 60_000,
      now: () => clock,
      review: (request) => {
        requests.push(request)
        return Promise.resolve(`**Fix first:** note ${String(requests.length)}`)
      },
    })
    expect(text(await run('props'))).toContain(FIRST)
    clock = 30_000
    expect(text(await run('props'))).toContain(SECOND)
    clock = 60_000
    expect(text(await run('props'))).toContain(LAST)
    clock = 120_000
    expect(await run('props')).toMatchObject({ isError: true })
    clock = 120_001
    expect(text(await run('props'))).toContain(FIRST)
    expect(requests.map(request => [request.count, request.earlier])).toEqual([
      [{ number: 1, of: 3 }, undefined],
      [{ number: 2, of: 3 }, '**Fix first:** note 1'],
      [{ number: 3, of: 3 }, '**Fix first:** note 2'],
      [{ number: 1, of: 3 }, undefined],
    ])
  })

  it('gives a view of the running game one review, counted apart from a batch of the same name', async () => {
    const requests: Omit<ReviewRequest, 'addons' | 'tools'>[] = []
    const run = await connected({
      memoryMs: 60_000,
      now: () => 0,
      review: (request) => {
        requests.push(request)
        return Promise.resolve('**Fix first:** Light the corridor.')
      },
    })
    expect(text(await run('props', 'game'))).toContain('Review 1 of 1 of "props", its last. Make its Fix first changes in one pass and move on.')
    expect(await run('props', 'game')).toEqual({
      isError: true,
      content: [{
        type: 'text',
        text: '"props" has had 1 graphics review, all that a view of the running game gets. Finish what the last review says is still wrong, '
          + 'then move on.',
      }],
    })
    expect(text(await run('props'))).toContain(FIRST)
    expect(requests.map(request => request.count)).toEqual([{ number: 1, of: 1 }, { number: 1, of: 3 }])
  })

  it('gives back the place of a call that its agent cancels or that runs out of time while the reviewer works', async () => {
    const started: AbortSignal[] = []
    const run = await connected({
      memoryMs: 60_000,
      now: () => 0,
      review: (_request, exec) => {
        started.push(exec.signal)
        if (started.length > 2) return Promise.resolve('**Fix first:** Bevel the crates.')
        // The first two reviews last until their call ends.
        return new Promise<string>((_resolve, reject) => {
          exec.signal.addEventListener('abort', () => { reject(exec.signal.reason as Error) }, { once: true })
        })
      },
    })
    const cancel = new AbortController()
    const cancelled = run('props', 'batch', cancel.signal)
    await vi.waitFor(() => { expect(started).toHaveLength(1) })
    cancel.abort(new Error('The agent cancelled the call.'))
    expect(await cancelled).toEqual({ isError: true, content: [{ type: 'text', text: 'The agent cancelled the call.' }] })
    // The tool's time limit runs on a clock that the spec moves.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const late = run('props')
      await vi.waitFor(() => { expect(started).toHaveLength(2) })
      vi.advanceTimersByTime(TIMEOUT_MS)
      expect(await late).toEqual({ isError: true, content: [{ type: 'text', text: `tool call timed out after ${String(TIMEOUT_MS)}ms` }] })
    } finally {
      vi.useRealTimers()
    }
    expect(text(await run('props'))).toContain(FIRST)
    expect(text(await run('props'))).toContain(SECOND)
    expect(text(await run('props'))).toContain(LAST)
    expect(await run('props')).toEqual({ isError: true, content: [{ type: 'text', text: REFUSAL }] })
    expect(started).toHaveLength(5)
  })

  it('lets four calls of one batch at the same time take its three places, refuses the fourth before any request, and reviews the three in turn', async () => {
    const requests: Omit<ReviewRequest, 'addons' | 'tools'>[] = []
    const answers: Array<(review: string) => void> = []
    const run = await connected({
      memoryMs: 60_000,
      now: () => 0,
      review: (request) => {
        requests.push(request)
        return new Promise<string>((resolve) => { answers.push(resolve) })
      },
    })
    const runs = [run('props'), run('props'), run('props'), run('props')]
    const refused = await Promise.race(runs)
    expect(refused).toEqual({ isError: true, content: [{ type: 'text', text: REFUSAL }] })
    // Each review is asked for once the one before it has arrived.
    for (const number of [1, 2, 3]) {
      await vi.waitFor(() => { expect(requests).toHaveLength(number) })
      answers[number - 1]!(`**Fix first:** note ${String(number)}`)
    }
    const lines = (await Promise.all(runs)).filter(result => result.isError !== true).map(result => text(result).split('\n').at(-1))
    expect(lines.toSorted()).toEqual([FIRST, SECOND, LAST])
    expect(requests.map(request => [request.count, request.earlier])).toEqual([
      [{ number: 1, of: 3 }, undefined],
      [{ number: 2, of: 3 }, '**Fix first:** note 1'],
      [{ number: 3, of: 3 }, '**Fix first:** note 2'],
    ])
  })
})
