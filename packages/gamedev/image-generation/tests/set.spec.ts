/**
 * A whole set of images in one `image_generate` call, as a Session's agent calls it: the real tool runtime and executor
 * run each call against a fake WASD Engine API, every path is taken before the first request, the plugin's places are
 * shared by every call, each image is cut out, fitted, and saved as it arrives, a cancelled call keeps what it saved,
 * the images of each request stay within what one request sends, each file once, an image that may have been charged
 * without coming back is not tried again, an image made but not saved stays in the data folder, a slow image is waited
 * for past undici's own time limits and its download past the generation's, and the result shows one numbered picture
 * of the set, with small images enlarged by whole multiples.
 */
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { SHEETS_GITIGNORE } from '@deepseek-ai/dsh-game-mcp/kit'
import { MATCH_SENTENCE } from '../src/spec.ts'
import { callTool, compose, text, type Composition } from './composition.ts'
import { drawnImage, fakeImage, itemPrompt, noiseImage, pngOfSize, solidImage, type FakeRequest } from './fixtures.ts'

const TIMEOUT = 60_000

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

async function composed(config: Parameters<typeof compose>[0] = {}): Promise<Composition> {
  composition = await compose(config)
  return composition
}

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(directory.length + 1)).sort()
}

/** The WASD Engine API's refusal once the account's AI usage and credits are used up, as `billing.limit_message` words it. */
const LIMIT = 'Usage limit reached: the AI usage that the WASD Engine Free plan includes this month, and your credits, are used up. '
  + 'Your AI usage refreshes on December 3 (UTC). Upgrade your plan or turn on auto recharge on your account page at '
  + 'https://app.wasdengine.com/account for more.'

const SAFETY = 'Google\'s safety filters blocked this image (IMAGE_SAFETY). Change the prompt or the images.'

/** A red disc on a transparent background, as Nano Banana draws an icon asked to be transparent. */
async function transparentDisc(size: number): Promise<Buffer> {
  return await drawnImage(size, size, `<circle cx="${String(size / 2)}" cy="${String(size / 2)}" r="${String(size * 0.3)}" fill="#c81e28"/>`)
}

/** Items named `i01.png` to `iNN.png`, each with the prompt `item N`. */
function numbered(count: number): Array<{ path: string; prompt: string }> {
  return Array.from({ length: count }, (_, index) => ({ path: `i${String(index + 1).padStart(2, '0')}.png`, prompt: `item ${String(index + 1)}` }))
}

/** The images a request sent, as base64. */
function sentImages(request: FakeRequest | undefined): string[] {
  return ((request?.body.images ?? []) as Array<{ data: string }>).map(image => image.data)
}

/** The media types of the images a request sent. */
function sentTypes(request: FakeRequest | undefined): string[] {
  return ((request?.body.images ?? []) as Array<{ mime_type: string }>).map(image => image.mime_type)
}

const MIB = 1024 * 1024

/** What a cancelled call's result carries in place of a value. */
const ABORTED = { name: 'AbortError', code: 'ABORTED' }

describe('image_generate with items', () => {
  it('takes every path first, makes 46 images 4 at a time with the style and the shared images, and shows one numbered picture', async () => {
    const current = await composed()
    const game = join(current.work, 'game')
    await mkdir(join(game, 'references', 'icons'), { recursive: true })
    await writeFile(join(game, 'project.godot'), '')
    await writeFile(join(game, 'references', 'icons', 'a.png'), await solidImage(64, 64))
    await writeFile(join(game, 'references', 'icons', 'b.png'), await solidImage(64, 64, 'png', { r: 20, g: 120, b: 220 }))
    current.api.image = await fakeImage(await transparentDisc(512))
    const folder = join(game, 'assets', 'icons')
    const sheet = join(game, '.wasdengine', 'sheets', 'icons-1.jpg')
    const names = Array.from({ length: 46 }, (_, index) => `${index < 20 ? 'dishes' : 'weapons'}/item_${String(index + 1).padStart(2, '0')}.png`)
    let reservedFirst: boolean[] | undefined
    let savedBeforeFifth = 0
    current.api.delayOf = (request) => {
      reservedFirst ??= [...names.map(name => existsSync(join(folder, name))), existsSync(sheet)]
      if (current.api.requests.indexOf(request) === 4) {
        savedBeforeFifth = names.slice(0, 4).filter(name => statSync(join(folder, name)).size > 0).length
      }
      return 30
    }
    const style = 'Cozy flat icon, thick dark outline, soft light from the top left, centered, no text.'
    const result = await callTool(current, 'image_generate', {
      folder: 'game/assets/icons', style, images: ['game/references/icons'], transparent: true, width: 256, height: 256, sheet_small: 48,
      items: names.map(name => ({ path: name, prompt: `An icon of ${name.slice(name.indexOf('/') + 1, -4)}` })),
    })
    expect(result.isError, text(result)).toBe(false)
    expect(reservedFirst).toEqual(Array.from({ length: 47 }, () => true))
    expect(savedBeforeFifth).toBeGreaterThan(0)
    expect(current.api.requests).toHaveLength(46)
    expect(current.api.maxInFlight).toBe(4)
    const shared = sentImages(current.api.requests[0])
    expect(shared).toHaveLength(2)
    for (const [index, request] of current.api.requests.entries()) {
      expect(String(request.body.prompt).startsWith(`${style}\n\n`), String(index)).toBe(true)
      expect(sentImages(request), String(index)).toEqual(shared)
    }
    expect(current.api.requests.map(request => itemPrompt(request, style)).sort()).toEqual(names.map(name => `An icon of ${name.slice(name.indexOf('/') + 1, -4)}`).sort())
    for (const name of names) {
      const meta = await sharp(await readFile(join(folder, name))).metadata()
      expect([meta.format, meta.width, meta.height, meta.hasAlpha], name).toEqual(['png', 256, 256, true])
    }

    const lines = text(result).split('\n')
    expect(lines[0]).toMatch(new RegExp('^Made 46 images \\(Nano Banana 3, 1K, 1:1\\) in \\d+ s, 4 at a time\\. '
      + 'Each has a transparent background, with its art fitted to 256×256\\.$', 'u'))
    expect(lines[1]).toBe(`In game/assets/icons: ${names.map((name, index) => `${String(index + 1)} ${name}`).join(', ')}`)
    const picture = await sharp(await readFile(sheet)).metadata()
    expect(lines.slice(2)).toEqual([`Picture: ${sheet} (${String(picture.width)}×${String(picture.height)}), numbered as above, each image again at 48 px below.`])
    expect(picture.format).toBe('jpeg')
    expect(Math.max(picture.width, picture.height)).toBeLessThanOrEqual(1568)
    expect(picture.width * picture.height).toBeLessThanOrEqual(1_150_000)
    expect(result.content.map(block => block.type)).toEqual(['text', 'image'])
    expect(await readFile(join(game, '.wasdengine', 'sheets', '.gdignore'), 'utf8')).toBe('')
    expect(await readFile(join(game, '.wasdengine', 'sheets', '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)
    expect(current.saved).toHaveLength(1)
    expect(current.saved[0]).toMatchObject({ mediaType: 'image/jpeg', name: 'icons-1.jpg' })
    expect(Buffer.from(current.saved[0]?.data ?? new Uint8Array())).toEqual(await readFile(sheet))

    const value = result.value as { set: { items: Array<{ status: string; generated?: unknown }> }; raw?: { path: string; days: number } }
    expect(value.set.items.every(item => item.status === 'made')).toBe(true)
    expect(value.set.items[0]).toMatchObject({ number: 1, file: names[0], path: join(folder, names[0] ?? ''), transparent: true, generated: { width: 512, height: 512 } })
    expect(value.raw?.path.startsWith(join(current.data, 'raw'))).toBe(true)
    expect((await readdir(value.raw?.path ?? '')).sort()).toEqual(names.map((name, index) => `${String(index + 1).padStart(2, '0')}-${name.slice(name.indexOf('/') + 1)}`).sort())
    const shown = { folder: 'game/assets/icons', items: names.map(path => ({ path, prompt: 'x' })) }
    expect(current.ctx.tools.get('image_generate')?.presentCall?.(shown))
      .toEqual({ card: 'generic', kind: 'edit', title: '46 images in game/assets/icons' })
  }, TIMEOUT)

  it('shares the plugin\'s places between calls that run at once', async () => {
    const current = await composed()
    let open = (): void => {}
    current.api.hold = new Promise<void>((resolve) => { open = resolve })
    const running = Promise.all(['a', 'b'].map(folder => callTool(current, 'image_generate', { folder, items: numbered(6) })))
    // Both calls hold their paths, so both are past their checks, while the four places wait on held answers.
    await vi.waitFor(() => {
      expect(['a', 'b'].every(folder => existsSync(join(current.work, folder, 'i06.png')))).toBe(true)
      expect(current.api.inFlight).toBe(4)
    })
    // Places of each call's own would start the second call's images now.
    await delay(200)
    expect(current.api.requests).toHaveLength(4)
    open()
    const results = await running
    expect(results.map(result => result.isError)).toEqual([false, false])
    expect(current.api.requests).toHaveLength(12)
    expect(current.api.maxInFlight).toBe(4)
    expect(await files(join(current.work, 'a'))).toEqual(numbered(6).map(item => item.path))
  }, TIMEOUT)

  it('makes the first image alone with match_first, then sends it first with every other image', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'references'), { recursive: true })
    await writeFile(join(current.work, 'references', 'look.png'), await solidImage(64, 64))
    let answered = 0
    const startedAfter: number[] = []
    current.api.delayOf = () => {
      startedAfter.push(answered)
      return 20
    }
    current.api.answer = () => {
      answered++
      return undefined
    }
    const result = await callTool(current, 'image_generate', { folder: 'icons', images: ['references/look.png'], match_first: true, items: numbered(5) })
    expect(result.isError, text(result)).toBe(false)
    expect(startedAfter[0]).toBe(0)
    expect(startedAfter.slice(1).every(count => count >= 1)).toBe(true)
    const [first, ...others] = current.api.requests
    expect(sentImages(first)).toHaveLength(1)
    expect(itemPrompt(first ?? { method: '', path: '', token: undefined, body: {} })).toBe('item 1')
    for (const request of others) {
      const images = sentImages(request)
      expect(images).toHaveLength(2)
      expect(images[1]).toBe(sentImages(first)[0])
      const meta = await sharp(Buffer.from(images[0] ?? '', 'base64')).metadata()
      expect([meta.width, meta.height]).toEqual([1024, 1024])
      expect(String(request.body.prompt)).toContain(`\n\n${MATCH_SENTENCE}`)
    }
    expect(text(result).split('\n')[0]).toMatch(/^Made 5 images \(Nano Banana 3, 1K, 1:1\) in \d+ s, 4 at a time\.$/u)
  }, TIMEOUT)

  it('ends a match_first set whose first image was not made, before the others are paid for', async () => {
    const current = await composed()
    current.api.failures.set('/v1/images/generate', { status: 422, message: SAFETY })
    const result = await callTool(current, 'image_generate', { folder: 'icons', match_first: true, items: numbered(3) })
    expect(result.isError).toBe(true)
    expect(text(result)).toBe(`Error: The first image, which the others were to match, was not made: Nano Banana could not make this image: ${SAFETY} Nothing else was made.`)
    expect(result.error?.info).toEqual({ name: 'ImageGenerationError', code: 'IMAGE_DECLINED' })
    expect(current.api.requests).toHaveLength(1)
    expect(await readdir(current.work)).toEqual([])
  }, TIMEOUT)

  it('sends the first image of a match_first set with the others in at most 2 MB, as generated when it fits', async () => {
    const current = await composed()
    const first = async (data: Buffer): Promise<FakeRequest[]> => {
      const image = await fakeImage(data)
      current.api.requests.length = 0
      current.api.answer = request => itemPrompt(request) === 'item 1' ? { image } : undefined
      const result = await callTool(current, 'image_generate', { folder: 'icons', match_first: true, replace: true, items: numbered(2) })
      expect(result.isError, text(result)).toBe(false)
      return current.api.requests
    }
    const exact = await pngOfSize(2 * MIB)
    const [, fits] = await first(exact)
    expect(sentImages(fits)).toEqual([exact.toString('base64')])
    expect(sentTypes(fits)).toEqual(['image/png'])
    const [, over] = await first(await pngOfSize(2 * MIB + 1))
    expect(sentTypes(over)).toEqual(['image/jpeg'])
    expect(Buffer.from(sentImages(over)[0] ?? '', 'base64').byteLength).toBeLessThan(2 * MIB)
    // Noise that stays above 2 MB as a JPEG of its own size is scaled down until it fits.
    const noise = await noiseImage(2000, 2000)
    const [, large] = await first(noise)
    expect(sentTypes(large)).toEqual(['image/jpeg'])
    const scaled = Buffer.from(sentImages(large)[0] ?? '', 'base64')
    expect(scaled.byteLength).toBeLessThanOrEqual(2 * MIB)
    const meta = await sharp(scaled).metadata()
    expect(Math.max(meta.width, meta.height)).toBeLessThan(2000)
    expect((await readFile(join(current.work, 'icons', 'i01.png'))).equals(noise)).toBe(true)
  }, TIMEOUT)

  it('sends at most 14 MB of images in a request, 2 MB of them kept for the first image of a match_first set', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'refs'), { recursive: true })
    const sizes = { 'seven-a.png': 7 * MIB, 'seven-b.png': 7 * MIB, 'six-a.png': 6 * MIB, 'six-b.png': 6 * MIB, 'one-byte-more.png': 6 * MIB + 1 }
    for (const [name, bytes] of Object.entries(sizes)) await writeFile(join(current.work, 'refs', name), await pngOfSize(bytes))
    await writeFile(join(current.work, 'refs', 'tiny.png'), await solidImage(16, 16))
    const call = (args: Record<string, unknown>) => callTool(current, 'image_generate', { folder: 'icons', replace: true, ...args })
    const single = await callTool(current, 'image_generate', { prompt: 'x', path: 'one.png', images: ['refs/seven-a.png', 'refs/seven-b.png'] })
    expect(single.isError, text(single)).toBe(false)
    expect(current.api.requests).toHaveLength(1)
    const over = await callTool(current, 'image_generate', { prompt: 'x', path: 'two.png', images: ['refs/seven-a.png', 'refs/seven-b.png', 'refs/tiny.png'] })
    expect(text(over)).toBe('Error: The images come to 14.0 MB, more than the 14 MB one request sends; pass fewer or smaller images. Nothing was made.')
    const matched = await call({ match_first: true, images: ['refs/six-a.png', 'refs/six-b.png'], items: numbered(2) })
    expect(matched.isError, text(matched)).toBe(false)
    expect(sentImages(current.api.requests.at(-1))).toHaveLength(3)
    const beside = await call({ match_first: true, images: ['refs/six-a.png', 'refs/one-byte-more.png'], items: numbered(2) })
    expect(text(beside)).toBe('Error: The images of items[1] come to 12.0 MB, more than the 12 MB one request sends beside the first image; '
      + 'pass fewer or smaller images. Nothing was made.')
    expect((await call({ images: ['refs/six-a.png', 'refs/one-byte-more.png'], items: numbered(2) })).isError).toBe(false)
    expect(current.api.requests).toHaveLength(5)
  }, TIMEOUT)

  it('sends and counts each image file once a request, where it is first named', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'refs'), { recursive: true })
    for (let index = 1; index <= 14; index++) await writeFile(join(current.work, 'refs', `r${String(index).padStart(2, '0')}.png`), await solidImage(16, 16, 'png', { r: index * 10, g: 0, b: 0 }))
    const shared = Array.from({ length: 13 }, (_, index) => `refs/r${String(index + 1).padStart(2, '0')}.png`)
    // The shared images name two files again; the first item names one of them again and one more, the second the
    // folder of all 14.
    const result = await callTool(current, 'image_generate', {
      folder: 'icons', images: [...shared, 'refs/r01.png', `${current.work}/refs/./r02.png`],
      items: [{ path: 'a.png', prompt: 'item 1', images: ['refs/r03.png', 'refs/r14.png'] }, { path: 'b.png', prompt: 'item 2', images: ['refs'] }],
    })
    expect(result.isError, text(result)).toBe(false)
    const sentBy = (prompt: string): string[] => sentImages(current.api.requests.find(request => itemPrompt(request) === prompt))
    const sharedImages = await Promise.all(shared.map(async name => (await readFile(join(current.work, name))).toString('base64')))
    const last = (await readFile(join(current.work, 'refs', 'r14.png'))).toString('base64')
    expect(sentBy('item 1')).toEqual([...sharedImages, last])
    expect(sentBy('item 2')).toEqual([...sharedImages, last])
  }, TIMEOUT)

  it('ends a cancelled call with its cancellation, keeping the images it saved and giving up the other paths', async () => {
    const current = await composed()
    current.api.answer = request => itemPrompt(request) === 'item 1' ? undefined : { stalled: 'headers' }
    const controller = new AbortController()
    const running = callTool(current, 'image_generate', { folder: 'icons', items: numbered(6) }, current.agent, controller.signal)
    // The first image is saved, and its place went to the fifth while the second to the fourth wait.
    await vi.waitFor(() => {
      expect(statSync(join(current.work, 'icons', 'i01.png'), { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0)
      expect([current.api.requests.length, current.api.inFlight]).toEqual([5, 4])
    })
    controller.abort()
    const result = await running
    expect(result.isError).toBe(true)
    expect(result.error?.info).toEqual(ABORTED)
    expect(await files(join(current.work, 'icons'))).toEqual(['i01.png'])
    expect(await readdir(current.data)).toEqual([])
    expect(current.api.requests).toHaveLength(5)
  }, TIMEOUT)

  it('ends a match_first set cancelled while its first image is made with the cancellation, before the others', async () => {
    const current = await composed()
    current.api.answer = () => ({ stalled: 'headers' })
    const controller = new AbortController()
    const running = callTool(current, 'image_generate', { folder: 'icons', match_first: true, items: numbered(3) }, current.agent, controller.signal)
    await vi.waitFor(() => { expect(current.api.inFlight).toBe(1) })
    controller.abort()
    const result = await running
    expect(result.error?.info).toEqual(ABORTED)
    expect(text(result)).not.toContain('first image')
    expect(current.api.requests).toHaveLength(1)
    expect(await readdir(current.work)).toEqual([])
  }, TIMEOUT)

  it('stops at the usage limit without trying again, keeps the images in flight, and lists the rest to make later', async () => {
    const current = await composed()
    current.api.delayOf = request => itemPrompt(request) === 'item 2' ? 0 : 300
    current.api.answer = request => itemPrompt(request) === 'item 2' ? { failure: { status: 402, message: LIMIT } } : undefined
    const result = await callTool(current, 'image_generate', { folder: 'game/icons', items: numbered(10) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests.map(request => itemPrompt(request)).sort()).toEqual(['item 1', 'item 2', 'item 3', 'item 4'])
    const sheet = join(current.data, 'sheets', 'icons-1.jpg')
    const picture = await sharp(await readFile(sheet)).metadata()
    const lines = text(result).split('\n')
    expect(lines[0]).toMatch(/^Made 3 of 10 images \(Nano Banana 3, 1K, 1:1\) in \d+ s, 4 at a time\.$/u)
    expect(lines.slice(1)).toEqual([
      'In game/icons: 1 i01.png, 3 i03.png, 4 i04.png',
      `Stopped after 3 images: ${LIMIT} Pass this on to the user, then make the other 7 once they have upgraded their WASD Engine plan or turned on `
        + 'auto recharge: 2 i02.png, 5 i05.png, 6 i06.png, 7 i07.png, 8 i08.png, 9 i09.png, 10 i10.png',
      `Picture: ${sheet} (${String(picture.width)}×${String(picture.height)}), numbered as above.`,
    ])
    expect(await files(join(current.work, 'game', 'icons'))).toEqual(['i01.png', 'i03.png', 'i04.png'])
    expect(result.value).toMatchObject({ set: { stop: { reason: LIMIT, usageLimit: true } } })
  }, TIMEOUT)

  it('lists an image the API refused with its reason and no charge, and leaves its cell empty', async () => {
    const current = await composed()
    current.api.answer = request => itemPrompt(request) === 'item 2' ? { failure: { status: 422, message: SAFETY } } : undefined
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(3), sheet: 'shots/icons.jpg' })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(3)
    const lines = text(result).split('\n')
    expect(lines[0]).toMatch(/^Made 2 of 3 images \(Nano Banana 3, 1K, 1:1\) in \d+ s, 3 at a time\.$/u)
    const sheet = join(current.work, 'shots', 'icons.jpg')
    const picture = await sharp(await readFile(sheet)).metadata()
    expect(lines.slice(1)).toEqual([
      'In icons: 1 i01.png, 3 i03.png',
      'Not made (no charge):',
      `2 i02.png: ${SAFETY}`,
      `Picture: ${sheet} (${String(picture.width)}×${String(picture.height)}), numbered as above.`,
    ])
    expect(await files(join(current.work, 'icons'))).toEqual(['i01.png', 'i03.png'])
    expect(result.value).toMatchObject({ set: { items: [{ status: 'made' }, { status: 'failed', reason: SAFETY }, { status: 'made' }] } })
  }, TIMEOUT)

  it('lists an image whose download broke off as made but not saved, without trying it again', async () => {
    const current = await composed()
    current.api.answer = request => itemPrompt(request) === 'item 2' ? { broken: current.api.image } : undefined
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(3) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(3)
    expect(text(result).split('\n').slice(1, 4)).toEqual(['In icons: 1 i01.png, 3 i03.png', 'Made but not saved:', '2 i02.png: its download broke off'])
    expect(await files(join(current.work, 'icons'))).toEqual(['i01.png', 'i03.png'])
    current.api.answer = () => ({ broken: current.api.image })
    const single = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(text(single)).toBe('Error: The image was made but could not be saved: its download broke off.')
  }, TIMEOUT)

  it('waits for an answer up to the generation\'s time limit and for a download up to the call\'s, so a slow download is saved', async () => {
    // Answers by 2 s after each request, and downloads by 7 s after the call starts: 37 s of call, less 30 s to save.
    const current = await composed({ generationTimeoutMs: 2_000, batchTimeoutMs: 37_000 })
    current.api.answer = request => ({ 'item 2': { stalled: 'headers' }, 'item 3': { stalled: 'body' }, 'item 4': { slow: 3_500 } } as const)[itemPrompt(request)]
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(4) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(4)
    expect(text(result).split('\n').slice(1, 6)).toEqual([
      'In icons: 1 i01.png, 4 i04.png',
      'Not made (may have been charged):',
      '2 i02.png: Nano Banana did not answer within 2 s. The image may have been made and charged.',
      'Made but not saved:',
      '3 i03.png: its download broke off',
    ])
    expect(await files(join(current.work, 'icons'))).toEqual(['i01.png', 'i04.png'])
    expect(await readFile(join(current.work, 'icons', 'i04.png'))).toEqual(current.api.image.data)
  }, TIMEOUT)

  it('lists an image whose request may have reached the API without an image coming back as may have been charged, without trying it again', async () => {
    const current = await composed()
    // A 504 without the API's error JSON comes from a server on the way, which may have passed the request on.
    current.api.answer = request => ({ 'item 2': { dropped: true }, 'item 3': { empty: true }, 'item 4': { failure: { status: 504 } } } as const)[itemPrompt(request)]
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(4) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(4)
    expect(text(result).split('\n').slice(1, 6)).toEqual([
      'In icons: 1 i01.png',
      'Not made (may have been charged):',
      `2 i02.png: The connection to WASD Engine at ${current.api.origin} failed before it answered: fetch failed: other side closed (UND_ERR_SOCKET). The image may have been made and charged.`,
      '3 i03.png: WASD Engine answered without an image file. The image may have been made and charged.',
      `4 i04.png: A server between this computer and WASD Engine at ${current.api.origin} answered HTTP 504 before WASD Engine did. The image may have been made and charged.`,
    ])
    expect(result.value).toMatchObject({ set: { items: [{ status: 'made' }, { status: 'unanswered' }, { status: 'unanswered' }, { status: 'unanswered' }] } })
    current.api.answer = () => ({ dropped: true })
    const single = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(text(single)).toBe(`Error: The connection to WASD Engine at ${current.api.origin} failed before it answered: fetch failed: other side closed (UND_ERR_SOCKET). The image may have been made and charged.`)
    expect(current.api.requests).toHaveLength(5)
  }, TIMEOUT)

  it('keeps an image that was made but could not be saved in the data folder, and says where', async () => {
    const current = await composed()
    // Something puts a folder where the image goes while it is made, so the finished image cannot take the path.
    const blocked: Readonly<Record<string, string>> = { 'item 2': join(current.work, 'icons', 'i02.png'), 'a coin': join(current.work, 'coin.png') }
    current.api.delayOf = (request) => {
      const path = blocked[itemPrompt(request)]
      if (path !== undefined) {
        rmSync(path)
        mkdirSync(path)
        writeFileSync(join(path, 'inside.txt'), 'x')
      }
      return 0
    }
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(2) })
    expect(result.isError, text(result)).toBe(false)
    const lines = text(result).split('\n')
    expect(lines.slice(1, 3)).toEqual(['In icons: 1 i01.png', 'Made but not saved:'])
    const kept = /^2 i02\.png: .+; it is kept 7 days at (.+)$/u.exec(lines[3] ?? '')?.[1] ?? ''
    expect(dirname(dirname(kept))).toBe(join(current.data, 'raw'))
    expect(basename(kept)).toBe('02-i02.png')
    expect(await readFile(kept)).toEqual(current.api.image.data)
    expect(result.value).toMatchObject({ set: { items: [{ status: 'made' }, { status: 'unsaved' }] } })
    const single = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(single.error?.info).toEqual({ name: 'ImageGenerationError', code: 'IMAGE_NOT_SAVED' })
    const singleKept = /^Error: The image was made but could not be saved: .+; it is kept 7 days at (.+)\.$/u.exec(text(single))?.[1] ?? ''
    expect(basename(singleKept)).toBe('01-coin.png')
    expect(await readFile(singleKept)).toEqual(current.api.image.data)
    expect(current.api.requests).toHaveLength(3)
  }, TIMEOUT)

  it('tries again an image that Nano Banana answered without, which costs nothing', async () => {
    const current = await composed()
    let refused = false
    current.api.answer = () => {
      if (refused) return undefined
      refused = true
      return { failure: { status: 422, message: 'Nano Banana answered without an image (NO_IMAGE). Try again, or change the prompt.' } }
    }
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(2)
  }, TIMEOUT)

  it('waits for a slow image past the time limits of the process\'s HTTP dispatcher', async () => {
    const current = await composed()
    const previous = getGlobalDispatcher()
    // undici checks these limits about every half second, so it ends a wait for an answer within a second.
    const impatient = new Agent({ headersTimeout: 300, bodyTimeout: 300 })
    setGlobalDispatcher(impatient)
    onTestFinished(async () => {
      setGlobalDispatcher(previous)
      await impatient.close()
    })
    let release = (): void => {}
    current.api.hold = new Promise<void>((resolve) => { release = resolve })
    const plain: unknown = await fetch(`${current.api.origin}/v1/images/generate`, { method: 'POST', body: '{}' }).catch((thrown: unknown) => thrown)
    expect(plain).toMatchObject({ cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } })
    current.api.hold = undefined
    release()
    current.api.delayMs = 2_000
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(result.isError, text(result)).toBe(false)
    expect(await files(current.work)).toEqual(['coin.png'])
  }, TIMEOUT)

  it('waits out a busy answer and says how long the service was busy', async () => {
    const current = await composed()
    let busy = true
    current.api.answer = () => {
      if (!busy) return undefined
      busy = false
      return { failure: { status: 429, message: 'Too many image generations for this account at once. Retry shortly.', retryAfter: '0' } }
    }
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(2) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(3)
    expect(text(result).split('\n')[0]).toMatch(/^Made 2 images \(Nano Banana 3, 1K, 1:1\) in \d+ s, 2 at a time\. The service was busy: 1 wait, 0 s\.$/u)
    expect(result.value).toMatchObject({ waits: { count: 1 } })
  }, TIMEOUT)

  it('starts no image too late for the call to save it, and lists those it did not start', async () => {
    // The last image starts 2 s after the call starts: 37 s of call, less 5 s for one generation and 30 s to save.
    const current = await composed({ maxConcurrent: 1, generationTimeoutMs: 5_000, batchTimeoutMs: 37_000 })
    current.api.delayMs = 2_500
    const result = await callTool(current, 'image_generate', { folder: 'icons', items: numbered(2) })
    expect(result.isError, text(result)).toBe(false)
    expect(current.api.requests).toHaveLength(1)
    expect(text(result).split('\n').slice(1, 3)).toEqual([
      'In icons: 1 i01.png',
      'Not started before the call\'s time limit: 2 i02.png. Call again with only these items.',
    ])
  }, TIMEOUT)

  it('says why no image was made, and gives up every path it took', async () => {
    const current = await composed()
    current.api.failures.set('/v1/images/generate', { status: 422, message: SAFETY })
    const result = await callTool(current, 'image_generate', { folder: 'game/icons', items: numbered(3) })
    expect(result.isError).toBe(true)
    expect(text(result)).toBe(`Error: No image was made: ${SAFETY}`)
    expect(result.error?.info).toEqual({ name: 'ImageGenerationError', code: 'IMAGE_DECLINED' })
    expect(await readdir(current.work)).toEqual([])
    expect(await readdir(current.data)).toEqual([])
  }, TIMEOUT)

  it('puts the picture in the game project\'s .wasdengine/sheets with a new number, else in the data folder', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'game'), { recursive: true })
    await writeFile(join(current.work, 'game', 'project.godot'), '')
    const sheetOf = async (args: Record<string, unknown>): Promise<string | undefined> => {
      const result = await callTool(current, 'image_generate', args)
      expect(result.isError, text(result)).toBe(false)
      return (result.value as { set?: { sheet?: { path: string } } }).set?.sheet?.path
    }
    const item = [{ path: 'coin.png', prompt: 'a coin' }]
    const sheets = join(current.work, 'game', '.wasdengine', 'sheets')
    expect(await sheetOf({ folder: 'game/assets/icons', items: item })).toBe(join(sheets, 'icons-1.jpg'))
    // The folder's own files keep the pictures out of the game and out of git, and stay as a user changes them.
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)
    await writeFile(join(sheets, '.gitignore'), '# mine\n')
    expect(await sheetOf({ folder: 'game/assets/icons', items: item, replace: true })).toBe(join(sheets, 'icons-2.jpg'))
    expect(await sheetOf({ items: [{ path: 'game/art/hero.png', prompt: 'a hero' }] })).toBe(join(sheets, 'art-1.jpg'))
    expect(await files(sheets)).toEqual(['.gdignore', '.gitignore', 'art-1.jpg', 'icons-1.jpg', 'icons-2.jpg'])
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe('# mine\n')
    expect(await sheetOf({ folder: 'loose/icons', items: item })).toBe(join(current.data, 'sheets', 'icons-1.jpg'))
    expect(await sheetOf({ folder: 'game/assets/more', items: item, sheet: 'game/.wasdengine/sheets/named.jpg' })).toBe(join(sheets, 'named.jpg'))
    expect(await files(join(current.data, 'sheets'))).toEqual(['icons-1.jpg'])
  }, TIMEOUT)

  it('enlarges small images by whole multiples on the picture, so that their numbers leave them room', async () => {
    const current = await composed()
    current.api.image = await fakeImage(await transparentDisc(512))
    type Picture = { readonly line: string; readonly data: Buffer; readonly width: number; readonly height: number }
    const pictureOf = async (small: number): Promise<Picture> => {
      const result = await callTool(current, 'image_generate', {
        folder: 'icons', replace: true, transparent: true, width: 32, height: 32, sheet_small: small, items: numbered(4),
      })
      expect(result.isError, text(result)).toBe(false)
      const path = (result.value as { set: { sheet: { path: string } } }).set.sheet.path
      const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
      return { line: text(result).split('\n').at(-1)?.replace(path, '<sheet>') ?? '', data, width: info.width, height: info.height }
    }
    // Cells of 256 px, eight times the images' 32 px: the disc of the first image reaches 80 px right of its cell's middle.
    const copies48 = await pictureOf(48)
    expect([copies48.width, copies48.height]).toEqual([272, 1120])
    const at = (x: number, y: number): number[] => {
      const start = (y * copies48.width + x) * 3
      return [...copies48.data.subarray(start, start + 3)]
    }
    const [red = 0, green = 0, blue = 0] = at(8 + 128 + 80, 8 + 128)
    expect(red).toBeGreaterThan(150)
    expect(Math.max(green, blue)).toBeLessThan(80)
    // A 48 px square holds a 32 px image once; 64 px holds it twice.
    expect(copies48.line).toBe('Picture: <sheet> (272×1120), numbered as above, each image again at up to 48 px below.')
    expect((await pictureOf(64)).line).toBe('Picture: <sheet> (536×608), numbered as above, each image again at 64 px below.')
  }, TIMEOUT)

  it('makes the cells of the picture as wide as a small copy that is larger than they would be', async () => {
    const single = { folder: 'icons', width: 16, height: 16, sheet_small: 128, items: numbered(1) }
    const picture = async (config: Parameters<typeof compose>[0]): Promise<string> => {
      const current = await composed(config)
      try {
        const result = await callTool(current, 'image_generate', single)
        expect(result.isError, text(result)).toBe(false)
        return text(result).split('\n').at(-1)?.replace(join(current.data, 'sheets', 'icons-1.jpg'), '<sheet>') ?? ''
      } finally {
        await current.cleanup()
        composition = undefined
      }
    }
    expect(await picture({})).toBe('Picture: <sheet> (272×408), numbered as above, each image again at 128 px below.')
    expect(await picture({ sheetEnlargeEdge: 16 })).toBe('Picture: <sheet> (144×280), numbered as above, each image again at 128 px below.')
  }, TIMEOUT)

  it('checks every item, file, and image before the first request', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'icons'), { recursive: true })
    await mkdir(join(current.work, 'refs'), { recursive: true })
    await mkdir(join(current.work, 'shots'), { recursive: true })
    await writeFile(join(current.work, 'icons', 'b.png'), 'old')
    await writeFile(join(current.work, 'icons', 'c.png'), 'old')
    await writeFile(join(current.work, 'shots', 'taken.jpg'), 'old')
    for (let index = 1; index <= 15; index++) await writeFile(join(current.work, 'refs', `r${String(index)}.png`), await solidImage(16, 16))
    const before = await files(current.work)
    const refs = Array.from({ length: 10 }, (_, index) => `refs/r${String(index + 1)}.png`)
    const more = Array.from({ length: 5 }, (_, index) => `refs/r${String(index + 11)}.png`)
    // Absolute paths, which reach the checks as they are named.
    const icon = `${current.work}/icons/a.png`
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ items: [{ path: 'a.png', prompt: 'x' }, { path: 'a.png', prompt: 'y' }], folder: 'icons' }, 'items[0] and items[1] name the same file.'],
      [{ items: [{ path: icon, prompt: 'x' }, { path: `${current.work}/icons/./a.png`, prompt: 'y' }] }, 'items[0] and items[1] name the same file.'],
      [{ items: [{ path: icon, prompt: 'x' }, { path: `${current.work}/refs/../icons//a.png`, prompt: 'y' }] }, 'items[0] and items[1] name the same file.'],
      [{ items: [{ path: 'a.jpg', prompt: 'x' }], folder: 'icons', sheet: `${current.work}/icons/./a.jpg` }, 'sheet names the same file as items[0].'],
      [{ items: numbered(3).map((item, index) => ({ ...item, path: ['a.png', 'b.png', 'c.png'][index] })), folder: 'icons' }, '2 files exist: b.png, c.png. Pass replace: true or other paths.'],
      [{ items: [{ path: 'a.png', prompt: 'x', images: more }], images: refs, folder: 'icons' }, 'items[0] sends 15 images with the shared ones; at most 14.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], images: ['refs'], folder: 'icons' }, 'refs holds 15 images; pass at most 14 of them by path.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], folder: 'icons', sheet: 'shots/taken.jpg' }, 'sheet exists: shots/taken.jpg. Pass another name.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], folder: 'icons', sheet: 'shots/new.png' }, 'sheet must end in .jpg or .jpeg.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], folder: 'icons', sheet_small: 8 }, 'sheet_small must be an integer from 16 to 128.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], folder: 'icons', sheet_small: 129 }, 'sheet_small must be an integer from 16 to 128.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], folder: 'icons', width: 16, height: 1024, sheet_small: 128 },
        'sheet_small 128 leaves no room on the picture for the images\' cells; pass a smaller sheet_small, or none.'],
      [{ items: [{ path: 'a.png', prompt: '  ' }], folder: 'icons' }, 'items[0] has no prompt.'],
      [{ items: [{ path: 'a.jpg', prompt: 'x', transparent: true }], folder: 'icons' }, 'items[0]: transparent needs a .png or .webp path.'],
      [{ items: numbered(49), folder: 'icons' }, 'items must hold 1 to 48 images; it holds 49.'],
      [{ items: [{ path: 'a.png', prompt: 'x' }], prompt: 'x', path: 'a.png' }, 'Pass items for a set, or prompt and path for a single image.'],
      [{ prompt: 'x', path: 'a.png', sheet: 'shots/new.jpg', match_first: true }, 'match_first, sheet go with items, not with prompt and path.'],
    ]
    for (const [args, message] of cases) {
      const result = await callTool(current, 'image_generate', args)
      expect(result.isError, message).toBe(true)
      expect(text(result), message).toBe(`Error: ${message} Nothing was made.`)
      expect(result.error?.info, message).toEqual({ name: 'ImageGenerationError', code: 'IMAGE_REFUSED' })
    }
    expect(current.api.requests).toEqual([])
    expect(await files(current.work)).toEqual(before)
  }, TIMEOUT)

  it('takes sets of 1 image up to maxItems, and sheet_small from 16 to 128', async () => {
    const current = await composed({ maxItems: 2 })
    for (const [count, small] of [[1, 16], [2, 128]] as const) {
      const result = await callTool(current, 'image_generate', { folder: 'icons', replace: true, items: numbered(count), sheet_small: small })
      expect(result.isError, text(result)).toBe(false)
      const { set } = result.value as { set: { items: unknown[]; sheet?: { small?: number } } }
      expect(set.items).toHaveLength(count)
      expect(set.sheet?.small).toBe(small)
    }
    expect(text(await callTool(current, 'image_generate', { folder: 'icons', items: numbered(3) })))
      .toBe('Error: items must hold 1 to 2 images; it holds 3. Nothing was made.')
  }, TIMEOUT)

  it('clears what the data folder kept longer than keepDays when it loads', async () => {
    const data = await mkdtemp(join(tmpdir(), 'dsh-image-generation-sweep-'))
    try {
      for (const folder of ['raw/20261101-101010', 'raw/20261205-101010', 'sheets']) await mkdir(join(data, folder), { recursive: true })
      await writeFile(join(data, 'sheets', 'old-1.jpg'), 'old')
      await writeFile(join(data, 'sheets', 'new-1.jpg'), 'new')
      const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      await utimes(join(data, 'raw', '20261101-101010'), old, old)
      await utimes(join(data, 'sheets', 'old-1.jpg'), old, old)
      await composed({ dataRoot: data })
      await vi.waitFor(async () => { expect(await files(data)).toEqual(['sheets/new-1.jpg']) })
      expect(await readdir(join(data, 'raw'))).toEqual(['20261205-101010'])
    } finally {
      await rm(data, { recursive: true, force: true })
    }
  }, TIMEOUT)
})
