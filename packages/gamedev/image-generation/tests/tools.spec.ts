/**
 * The image tool's single images as a Session's agent calls it: the real tool runtime and executor run each call
 * against a fake WASD Engine API with the account's token, the image lands in the Session's working directory, and
 * the result shows the image itself to a model that sees images. The API client tells a request that was never sent
 * from one the API may have charged, and a 502 or 504 that the API made itself from one that a server on the way
 * answered, also when an error's body breaks off; its time limit covers the wait for the answer and not the image's
 * download; and the set runner learns what each failure means.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import sharp from 'sharp'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { classifyFailure, ImageApi, ImageRequestError } from '../src/api.ts'
import * as ImageGeneration from '../src/index.ts'
import { closestAspectRatio } from '../src/spec.ts'
import { callTool, compose, text, TOKEN, type Composition } from './composition.ts'
import { drawnImage, fakeImage, solidImage } from './fixtures.ts'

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

function kilobytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** One image a request sent, decoded. */
interface Sent {
  readonly type: string
  readonly data: Buffer
  readonly format: string | undefined
  readonly width: number | undefined
}

/** The images a request sent, decoded. */
async function sent(body: Record<string, unknown>): Promise<Sent[]> {
  const images = body.images as Array<{ mime_type: string; data: string }>
  return await Promise.all(images.map(async (image) => {
    const data = Buffer.from(image.data, 'base64')
    const meta = await sharp(data).metadata()
    return { type: image.mime_type, data, format: meta.format, width: meta.width }
  }))
}

/** The WASD Engine API's refusal once the account's AI usage and credits are used up, as `billing.limit_message` words it. */
const LIMIT = 'Usage limit reached: the AI usage that the WASD Engine Free plan includes this month, and your credits, are used up. '
  + 'Your AI usage refreshes on December 3 (UTC). Upgrade your plan or turn on auto recharge on your account page at '
  + 'https://app.wasdengine.com/account for more.'

/** What a refused call's result carries in place of a value. */
const REFUSED = { name: 'ImageGenerationError', code: 'IMAGE_REFUSED' }

/** A red disc on a transparent background, as Nano Banana draws an icon asked to be transparent. */
async function transparentDisc(size = 1024): Promise<Buffer> {
  return await drawnImage(size, size, `<circle cx="${String(size / 2)}" cy="${String(size / 2)}" r="${String(size * 0.3)}" fill="#c81e28"/>`)
}

describe('image_generate with prompt and path', () => {
  it('makes an image from a prompt and saves it under the working directory with the account token', async () => {
    const current = await composed()
    const result = await callTool(current, 'image_generate', { prompt: '  A red health potion, flat magenta background  ', path: 'art/items/potion.png' })
    expect(result.isError).toBe(false)
    const saved = await readFile(join(current.work, 'art', 'items', 'potion.png'))
    expect(saved).toEqual(current.api.image.data)
    expect(text(result)).toBe(`Saved a 1024×1024 image (Nano Banana 3, 1K, 1:1) to art/items/potion.png (${kilobytes(saved.byteLength)}).`)
    expect(result.value).toMatchObject({ format: 'png', width: 1024, height: 1024, replaced: false, images: [], aspectRatio: '1:1', size: '1K' })
    expect(current.api.requests).toEqual([{
      method: 'POST', path: '/v1/images/generate', token: TOKEN,
      body: { prompt: 'A red health potion, flat magenta background', images: [], aspect_ratio: '1:1', size: '1K' },
    }])
    expect(current.account.resolved).toEqual([`${current.api.origin}/v1/images/generate`])
    expect(await files(current.work)).toEqual(['art/items/potion.png'])
  })

  it('shows the image itself, at most previewEdge pixels on a side, to a model that sees images, and the text alone to one that does not', async () => {
    const current = await composed({ previewEdge: 512 })
    current.api.image = await fakeImage(await solidImage(1600, 900))
    const result = await callTool(current, 'image_generate', { prompt: 'A title screen', path: 'art/title.png', aspect_ratio: '16:9' })
    expect(result.isError).toBe(false)
    expect(result.content.map(block => block.type)).toEqual(['text', 'image'])
    expect(result.content[1]).toMatchObject({ type: 'image', attachment: { attachmentId: 'a1', mediaType: 'image/jpeg', name: 'title-preview.jpg' } })
    const [preview] = current.saved
    const meta = await sharp(Buffer.from(preview?.data ?? new Uint8Array())).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 512, 288])
    const blind = await callTool(current, 'image_generate', { prompt: 'A title screen', path: 'art/title_2.png', aspect_ratio: '16:9' }, current.blind)
    expect(blind.content.map(block => block.type)).toEqual(['text'])
    expect(current.saved).toHaveLength(1)
  })

  it('writes the file type its extension names, converting the image the API returned', async () => {
    const current = await composed()
    current.api.image = { data: await solidImage(1376, 768), type: 'image/png', width: 1376, height: 768 }
    for (const [path, format] of [['ui/title.jpg', 'jpeg'], ['ui/title.JPEG', 'jpeg'], ['ui/title.webp', 'webp']] as const) {
      const result = await callTool(current, 'image_generate', { prompt: 'A title screen mockup', path, aspect_ratio: '16:9', size: '2K' })
      expect(result.isError, path).toBe(false)
      const meta = await sharp(await readFile(join(current.work, path))).metadata()
      expect([meta.format, meta.width, meta.height], path).toEqual([format, 1376, 768])
      expect(result.value, path).toMatchObject({ format, aspectRatio: '16:9', size: '2K' })
    }
    expect(current.api.requests.map(request => [request.body.aspect_ratio, request.body.size])).toEqual([['16:9', '2K'], ['16:9', '2K'], ['16:9', '2K']])
  })

  it('sends the images to edit or match, unchanged when the API takes them, and keeps the first image\'s shape', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'art'), { recursive: true })
    const wide = await solidImage(1600, 900)
    await writeFile(join(current.work, 'art', 'scene.png'), wide)
    await writeFile(join(current.work, 'art', 'photo.jpg'), await solidImage(3000, 1500, 'jpeg'))
    await writeFile(join(current.work, 'art', 'anim.gif'), await solidImage(64, 32, 'gif'))
    await writeFile(join(current.work, 'art', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#8e63ff"/></svg>')
    const result = await callTool(current, 'image_generate', {
      prompt: 'Repaint the scene at night, keeping the logo',
      path: 'art/scene_night.png',
      images: ['art/scene.png', 'art/photo.jpg', 'art/anim.gif', join(current.work, 'art', 'logo.svg')],
    })
    expect(result.isError).toBe(false)
    expect(text(result)).toMatch(/ Made from 4 images\.$/u)
    expect(result.value).toMatchObject({ images: ['art/scene.png', 'art/photo.jpg', 'art/anim.gif', join(current.work, 'art', 'logo.svg')] })
    const body = current.api.requests[0]?.body ?? {}
    expect(body.aspect_ratio).toBe('16:9')
    // An opaque image leaves the field out, which an API that predates it would refuse.
    expect(body).not.toHaveProperty('transparent')
    const [scene, photo, gif, svg] = await sent(body)
    expect(scene).toMatchObject({ type: 'image/png', data: wide })
    expect(photo).toMatchObject({ type: 'image/jpeg', format: 'jpeg', width: 2048 })
    // A GIF is converted; whether it keeps an alpha channel, and so becomes PNG, is libvips' call.
    expect(gif?.type === 'image/png' || gif?.type === 'image/jpeg').toBe(true)
    expect(gif?.width).toBe(64)
    expect(svg).toMatchObject({ type: 'image/png', format: 'png', width: 1024 })
  })

  it('sends every image of a folder named in images, in name order, and each file once', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'references', 'icons', 'more'), { recursive: true })
    for (const name of ['icon10.png', 'icon2.png', 'icon1.jpg', '.hidden.png', 'notes.txt', 'more/deep.png']) {
      await writeFile(join(current.work, 'references', 'icons', name), name.endsWith('.txt') ? 'text' : await solidImage(32, 32, name.endsWith('.jpg') ? 'jpeg' : 'png'))
    }
    const images = ['references/icons', 'references/icons/icon2.png', `${current.work}/references/icons/./icon10.png`]
    const result = await callTool(current, 'image_generate', { prompt: 'A coin in this style', path: 'art/coin.png', images })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ images: ['references/icons/icon1.jpg', 'references/icons/icon2.png', 'references/icons/icon10.png'] })
    expect(await sent(current.api.requests[0]?.body ?? {})).toHaveLength(3)
  })

  it('asks for a transparent background, fits the art to an exact size, and keeps the image as generated', async () => {
    const current = await composed()
    current.api.image = await fakeImage(await transparentDisc())
    const result = await callTool(current, 'image_generate', { prompt: 'A red gem icon', path: 'icons/gem.png', transparent: true, width: 256, height: 256 })
    expect(result.isError).toBe(false)
    const saved = await readFile(join(current.work, 'icons', 'gem.png'))
    expect(text(result)).toBe(`Saved a 256×256 image with a transparent background (Nano Banana 3, 1K, 1:1, art fitted from 1024×1024) to icons/gem.png (${kilobytes(saved.byteLength)}).`)
    const meta = await sharp(saved).metadata()
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['png', 256, 256, true])
    const { data } = await sharp(saved).raw().toBuffer({ resolveWithObject: true })
    expect([data[3], data[(128 * 256 + 128) * 4 + 3]]).toEqual([0, 255])
    expect(current.api.requests[0]?.body).toMatchObject({ prompt: 'A red gem icon\n\nThe subject touches no edge of the image.', transparent: true })
    expect(result.value).toMatchObject({ transparent: true, frame: { width: 256, height: 256 }, generated: { width: 1024, height: 1024 } })
    expect(result.value).not.toHaveProperty('asGenerated')
    const raw = (result.value as { raw?: { path: string; days: number } }).raw
    expect(raw?.days).toBe(7)
    expect(await readFile(raw?.path ?? '')).toEqual(current.api.image.data)
    expect(raw?.path.startsWith(join(current.data, 'raw'))).toBe(true)
  })

  it('crops an image around its center and scales it to an exact size, which needs the size that holds it', async () => {
    const current = await composed()
    current.api.image = await fakeImage(await solidImage(2752, 1536))
    const refused = await callTool(current, 'image_generate', { prompt: 'A title background', path: 'art/title_bg.jpg', width: 2560, height: 1440 })
    expect(text(refused)).toBe('Error: width 2560 × height 1440 needs size 2K. Nothing was made.')
    const result = await callTool(current, 'image_generate', { prompt: 'A title background', path: 'art/title_bg.jpg', width: 2560, height: 1440, size: '2K' })
    expect(result.isError).toBe(false)
    expect(text(result)).toMatch(new RegExp('^Saved a 2560×1440 image \\(Nano Banana 3, 2K, 16:9, cropped and scaled from 2752×1536\\) to art/title_bg\\.jpg \\(\\d+ KB\\)\\.$', 'u'))
    const meta = await sharp(await readFile(join(current.work, 'art', 'title_bg.jpg'))).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 2560, 1440])
    expect(current.api.requests.map(request => request.body.aspect_ratio)).toEqual(['16:9'])
  })

  it('checks every argument and file before the paid request', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'art', 'folder.png'), { recursive: true })
    await writeFile(join(current.work, 'art', 'taken.png'), 'old')
    await writeFile(join(current.work, 'art', 'notes.png'), 'not an image')
    const fifteen = Array.from({ length: 15 }, (_, index) => `art/ref${String(index + 1)}.png`)
    for (const ref of fifteen) await writeFile(join(current.work, ref), 'x')
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ prompt: 'a coin', path: 'art/coin.gif' }, 'path must end in .png, .jpg, .jpeg, or .webp'],
      [{ prompt: '   ', path: 'art/coin.png' }, 'prompt must not be empty.'],
      [{ prompt: 'x'.repeat(10_001), path: 'art/coin.png' }, 'prompt must be at most 10000 characters'],
      [{ prompt: 'a coin', path: 'art/taken.png' }, 'art/taken.png already exists. Pass replace: true to overwrite it'],
      [{ prompt: 'a coin', path: 'art/folder.png', replace: true }, 'art/folder.png is a folder'],
      [{ prompt: 'a coin', path: 'art/coin.png', images: ['art/missing.png'] }, 'art/missing.png does not exist.'],
      [{ prompt: 'a coin', path: 'art/coin.png', images: ['art/notes.png'] }, 'art/notes.png is not an image file WASD Engine can read'],
      [{ prompt: 'a coin', path: 'art/coin.png', images: fifteen }, 'images sends 15 images; at most 14.'],
      [{ prompt: 'a coin', path: 'art/coin.jpg', transparent: true }, 'transparent needs a .png or .webp path.'],
      [{ prompt: 'a coin', path: 'art/coin.png', width: 64 }, 'width and height go together; pass both.'],
      [{ prompt: 'a coin', path: 'art/coin.png', width: 64, height: 8 }, 'height must be an integer from 16 to 4096.'],
      [{ prompt: 'a coin', path: 'art/coin.png', folder: 'art' }, 'folder goes with items, not with prompt and path.'],
      [{ prompt: 'a coin' }, 'Pass items for a set, or prompt and path for a single image.'],
    ]
    for (const [args, message] of cases) {
      const result = await callTool(current, 'image_generate', args)
      expect(result.isError, JSON.stringify(args).slice(0, 80)).toBe(true)
      expect(result.error?.info, JSON.stringify(args).slice(0, 80)).toEqual(REFUSED)
      expect(text(result)).toContain(message)
      expect(text(result)).toMatch(/ Nothing was made\.$/u)
    }
    expect(current.api.requests).toEqual([])
    expect(await readFile(join(current.work, 'art', 'taken.png'), 'utf8')).toBe('old')
  })

  it('counts a prompt\'s characters as the API does, so 10000 emoji pass and one more is refused before the request', async () => {
    const current = await composed()
    const exact = await callTool(current, 'image_generate', { prompt: '\u{1F3AE}'.repeat(10_000), path: 'art/pad.png' })
    expect(exact.isError, text(exact)).toBe(false)
    const over = await callTool(current, 'image_generate', { prompt: '\u{1F3AE}'.repeat(10_001), path: 'art/pad_2.png' })
    expect(text(over)).toBe('Error: prompt must be at most 10000 characters with style and the tool\'s own sentences; it has 10001. Nothing was made.')
    expect(current.api.requests).toHaveLength(1)
  })

  it('gives a path to one of two parallel calls, so the other is refused before it is charged', async () => {
    const current = await composed()
    const results = await Promise.all([1, 2].map(() => callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/coin.png' })))
    expect(results.map(result => result.isError).sort()).toEqual([false, true])
    const refused = results.find(result => result.isError) as (typeof results)[number]
    expect(text(refused)).toMatch(/art\/coin\.png already exists/u)
    expect(current.api.requests).toHaveLength(1)
    expect(await readFile(join(current.work, 'art', 'coin.png'))).toEqual(current.api.image.data)
  })

  it('refuses network paths, which Windows would open on another computer, before any request', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'art'), { recursive: true })
    await writeFile(join(current.work, 'art', 'ok.png'), await solidImage(64, 64))
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ prompt: 'a coin', path: '\\\\attacker.example\\share\\coin.png' }, 'is a network path; pass a path on this computer.'],
      [{ prompt: 'a coin', path: '//attacker.example/share/coin.png' }, 'is a network path'],
      [{ prompt: 'a coin', path: 'art/coin.png', images: ['\\\\?\\UNC\\attacker.example\\share\\ref.png'] }, 'is a network path'],
      [{ prompt: 'a coin', path: 'art/coin.png', images: ['art/ok.png', '//attacker.example/share/ref.png'] }, 'is a network path'],
    ]
    for (const [args, message] of cases) {
      const result = await callTool(current, 'image_generate', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(text(result)).toContain(message)
    }
    expect(current.api.requests).toEqual([])
    expect(await files(current.work)).toEqual(['art/ok.png'])
  })

  it('leaves no file or folder behind when the image is not made', async () => {
    const current = await composed()
    current.api.failures.set('/v1/images/generate', { status: 422, message: 'Google\'s safety filters blocked this image (IMAGE_SAFETY). Change the prompt or the images.' })
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/items/new/coin.png' })
    expect(result.isError).toBe(true)
    expect(await readdir(current.work)).toEqual([])
  })

  it('ends a cancelled call with its cancellation, and gives up its path', async () => {
    const current = await composed()
    current.api.answer = () => ({ stalled: 'headers' })
    const controller = new AbortController()
    const running = callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/items/coin.png' }, current.agent, controller.signal)
    await vi.waitFor(() => { expect(current.api.inFlight).toBe(1) })
    controller.abort()
    const result = await running
    expect(result.isError).toBe(true)
    expect(result.error?.info).toEqual({ name: 'AbortError', code: 'ABORTED' })
    expect(current.api.requests).toHaveLength(1)
    expect(await readdir(current.work)).toEqual([])
  })

  it('keeps a saved image whose preview cannot be drawn, and answers with the text alone', async () => {
    const current = await composed()
    current.api.image = { data: Buffer.from('not a picture'), type: 'image/png', width: 1024, height: 1024 }
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/coin.png' })
    expect(result.isError, text(result)).toBe(false)
    expect(text(result)).toBe('Saved a 1024×1024 image (Nano Banana 3, 1K, 1:1) to art/coin.png (1 KB).')
    expect(result.content.map(block => block.type)).toEqual(['text'])
    expect(current.saved).toEqual([])
    expect(await readFile(join(current.work, 'art', 'coin.png'))).toEqual(current.api.image.data)
  })

  it('replaces a file only when asked', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'art'), { recursive: true })
    await writeFile(join(current.work, 'art', 'coin.png'), 'old')
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/coin.png', replace: true })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain(', replaced).')
    expect(await readFile(join(current.work, 'art', 'coin.png'))).toEqual(current.api.image.data)
  })

  it('tells a caller that makes single images one after another to pass a set', async () => {
    const current = await composed()
    const first = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'art/coin.png' })
    expect(text(first)).not.toContain('items')
    const second = await callTool(current, 'image_generate', { prompt: 'a gem', path: 'art/gem.png' })
    expect(text(second)).toMatch(/\)\. To make several images, pass them as items in one call: 4 are made at a time\.$/u)
    const other = await callTool(current, 'image_generate', { prompt: 'a key', path: 'art/key.png' }, current.blind)
    expect(text(other)).not.toContain('items')
  })

  it('asks the user to sign in while WASD Engine is signed out, without a request', async () => {
    const current = await composed()
    current.account.signedIn = false
    const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
    expect(result.isError).toBe(true)
    expect(result.error?.info).toEqual({ name: 'ImageRequestError', code: 'IMAGE_ACCOUNT' })
    expect(text(result)).toContain('WASD Engine is signed out, and images are made through the signed-in account. Ask the user to sign in to WASD Engine, then try again.')
    expect(current.api.requests).toEqual([])
  })

  it('words the API\'s refusals for the agent, tries again what may pass, and writes nothing', async () => {
    const current = await composed()
    const path = '/v1/images/generate'
    const request = (code: string) => ({ name: 'ImageRequestError', code })
    const cases: Array<[number, string | undefined, string, number, { name: string; code: string }]> = [
      // The API's message names the account page where the user pays; the agent passes it on.
      [402, LIMIT, `${LIMIT} Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.`, 1,
        request('IMAGE_USAGE_LIMIT')],
      [422, 'Google\'s safety filters blocked this image (IMAGE_SAFETY). Change the prompt or the images.', 'Nano Banana could not make this image: Google\'s safety filters blocked this image (IMAGE_SAFETY). Change the prompt or the images.', 1,
        request('IMAGE_DECLINED')],
      // A busy API is waited out: five more tries, then the call gives up.
      [429, 'Too many image generations for this account at once. Retry shortly.', 'The image service stayed busy, so no image was made. Wait a minute, then try again.', 6,
        { name: 'ImageGenerationError', code: 'IMAGE_BUSY' }],
      [503, 'The image service is temporarily unavailable. Try again later.', 'WASD Engine could not make this image (HTTP 503): The image service is temporarily unavailable. Try again later.', 2,
        request('IMAGE_UNAVAILABLE')],
      // The API's own 504 costs nothing and is tried again; one that a server on the way answered may have been charged.
      [504, 'The image service timed out. Try again.', 'WASD Engine could not make this image (HTTP 504): The image service timed out. Try again.', 2,
        request('IMAGE_UNAVAILABLE')],
      [502, undefined, `A server between this computer and WASD Engine at ${current.api.origin} answered HTTP 502 before WASD Engine did. `
        + 'The image may have been made and charged.', 1, request('IMAGE_UNAVAILABLE')],
      [401, 'Invalid token.', 'The WASD Engine sign-in has expired. Ask the user to sign in to WASD Engine again, then try again.', 1, request('IMAGE_ACCOUNT')],
    ]
    for (const [status, message, expected, tries, info] of cases) {
      const before = current.api.requests.length
      current.api.failures.set(path, { status, retryAfter: '0', ...message === undefined ? {} : { message } })
      const result = await callTool(current, 'image_generate', { prompt: 'a coin', path: 'coin.png' })
      expect(result.isError, String(status)).toBe(true)
      expect(text(result), String(status)).toBe(`Error: ${expected}`)
      expect(result.error?.info, String(status)).toEqual(info)
      expect(current.api.requests.length - before, String(status)).toBe(tries)
    }
    expect(current.account.rejected).toEqual([TOKEN])
    expect(await files(current.work)).toEqual([])
  }, 30_000)

  it('registers the tool for the plugin\'s lifetime', async () => {
    const current = await composed()
    expect(current.ctx.tools.get('image_generate')).toBeDefined()
    await current.unload()
    expect(current.ctx.tools.get('image_generate')).toBeUndefined()
  })

  it('takes a data folder and checks its configuration when it loads', () => {
    const ctx = new Context()
    expect(() => { ImageGeneration.apply(ctx, ImageGeneration.Config({ apiOrigin: 'https://api.example/v1', dataRoot: '/data' })) })
      .toThrow('Image generation plugin: apiOrigin must be an HTTP or HTTPS origin without a path, got "https://api.example/v1".')
    for (const apiOrigin of ['ftp://api.example', 'not a url']) expect(() => ImageGeneration.Config({ apiOrigin, dataRoot: '/data' }), apiOrigin).toThrow()
    expect(() => ImageGeneration.Config({} as never)).toThrow('dataRoot')
    expect(() => { ImageGeneration.apply(ctx, ImageGeneration.Config({ dataRoot: 'data' })) }).toThrow('Image generation plugin: dataRoot must be an absolute path, got "data".')
    expect(() => { ImageGeneration.apply(ctx, ImageGeneration.Config({ dataRoot: '/data', batchTimeoutMs: 360_000 })) })
      .toThrow('Image generation plugin: batchTimeoutMs (360000) must exceed generationTimeoutMs (330000) by more than 30000')
    expect(() => ImageGeneration.Config({ dataRoot: '/data', sheetEnlargeEdge: 0 })).toThrow()
    expect(ImageGeneration.Config({ dataRoot: '/data' })).toEqual({
      apiOrigin: 'https://api.wasdengine.com', dataRoot: '/data', generationTimeoutMs: 330_000, batchTimeoutMs: 900_000, maxItems: 48,
      maxConcurrent: 4, busyRetries: 5, busyWaitMs: 120_000, keepDays: 7, previewEdge: 1024, sheetEnlargeEdge: 256,
    })
  })
})

describe('closestAspectRatio', () => {
  it('picks the supported shape nearest an image\'s', () => {
    expect([
      closestAspectRatio(1000, 1000), closestAspectRatio(1600, 900), closestAspectRatio(900, 1600), closestAspectRatio(1200, 1000),
      closestAspectRatio(2400, 1000), closestAspectRatio(4000, 1000), closestAspectRatio(64, 600), closestAspectRatio(3, 2),
    ]).toEqual(['1:1', '16:9', '9:16', '5:4', '21:9', '4:1', '1:8', '3:2'])
  })
})

describe('classifyFailure', () => {
  it('tells the set runner what each failure means for the image and the set', () => {
    const status = (code: number, retryAfterSeconds?: number) => classifyFailure(new ImageRequestError('x', code, { retryAfterSeconds }))
    expect(status(429, 3)).toEqual({ kind: 'busy', retryAfterSeconds: 3 })
    expect([402, 401, 403].map(code => status(code))).toEqual([{ kind: 'stop' }, { kind: 'stop' }, { kind: 'stop' }])
    expect(status(503)).toEqual({ kind: 'retry_then_stop', afterMs: 5000 })
    expect([502, 504].map(code => status(code))).toEqual([{ kind: 'retry', afterMs: 2000, times: 1 }, { kind: 'retry', afterMs: 2000, times: 1 }])
    expect([400, 413, 422, 500].map(code => status(code))).toEqual([{ kind: 'fail' }, { kind: 'fail' }, { kind: 'fail' }, { kind: 'fail' }])
    expect(classifyFailure(new ImageRequestError('x', undefined, { kind: 'unsent' }))).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    expect(classifyFailure(new ImageRequestError('x', 422, { kind: 'no-image' }))).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    // A request that may have reached the API without an image coming back may have been charged: trying it again could pay twice.
    expect(classifyFailure(new ImageRequestError('x', undefined))).toEqual({ kind: 'fail' })
    expect(classifyFailure(new ImageRequestError('x', 200, { kind: 'unanswered' }))).toEqual({ kind: 'fail' })
    expect([502, 504].map(code => classifyFailure(new ImageRequestError('x', code, { kind: 'unanswered' })))).toEqual([{ kind: 'fail' }, { kind: 'fail' }])
    expect(classifyFailure(new ImageRequestError('x', undefined, { kind: 'signed-out' }))).toEqual({ kind: 'stop' })
    expect(classifyFailure(new ImageRequestError('x', undefined, { kind: 'timeout' }))).toEqual({ kind: 'fail' })
    expect(classifyFailure(new ImageRequestError('x', 200, { kind: 'lost' }))).toEqual({ kind: 'fail' })
    // A failure on this computer after the image was made is not tried again, which would pay for the image twice.
    expect(classifyFailure(new Error('disk full'))).toEqual({ kind: 'fail' })
  })
})

/** A client of the image API whose every request gets this answer, or fails with this error. */
function imageApi(answer: typeof fetch, generationTimeoutMs = 330_000): ImageApi {
  return new ImageApi({
    apiOrigin: 'https://api.example', access: async () => ({ token: 'token', reject: async () => {} }), generationTimeoutMs, fetch: answer,
  })
}

/** One generation's request. */
const COIN = { prompt: 'a coin', images: [], aspectRatio: '1:1', size: '1K', transparent: false } as const

/** What one generation of the client throws. */
async function generationError(api: ImageApi): Promise<ImageRequestError> {
  const error: unknown = await api.generate(COIN, new AbortController().signal).catch((thrown: unknown) => thrown)
  if (!(error instanceof ImageRequestError)) throw new Error(`expected an ImageRequestError, got ${String(error)}`)
  return error
}

/** The `TypeError` that `fetch` throws when its connection fails with this code. */
function fetchFailed(code: string): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
}

/** The API's error answer, as its gateway words every error it makes itself, with the header it sets. */
function apiError(status: number, message: string): () => Promise<Response> {
  const body = JSON.stringify({ type: 'error', error: { type: 'api_error', message } })
  return async () => new Response(body, { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' } })
}

/** An answer with this status and these headers whose body breaks off after its first bytes. */
function brokenAnswer(status: number, headers: Record<string, string> = {}): () => Promise<Response> {
  return async () => {
    const parts = [new TextEncoder().encode('{"type":"error",')]
    return new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        const part = parts.shift()
        if (part === undefined) controller.error(new TypeError('terminated'))
        else controller.enqueue(part)
      },
    }), { status, headers })
  }
}

describe('ImageApi', () => {
  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])('names a request that %s kept from being sent, which costs nothing', async (code) => {
    const error = await generationError(imageApi(() => Promise.reject(fetchFailed(code))))
    expect(error).toMatchObject({ kind: 'unsent', status: undefined, message: `Cannot reach WASD Engine at https://api.example: fetch failed: ${code}` })
  })

  it.each(['ECONNRESET', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', undefined])('says that an image whose connection met %s may have been charged', async (code) => {
    const error = await generationError(imageApi(() => Promise.reject(code === undefined ? new TypeError('fetch failed') : fetchFailed(code))))
    expect(error).toMatchObject({
      kind: 'unanswered', status: undefined, code: 'IMAGE_REQUEST',
      message: `The connection to WASD Engine at https://api.example failed before it answered: fetch failed${code === undefined ? '' : `: ${code}`}. The image may have been made and charged.`,
    })
  })

  it('takes only the API\'s 422 for an answer without an image, which costs nothing', async () => {
    const refusal = (status: number) => apiError(status, 'Nano Banana answered without an image (NO_IMAGE). Try again, or change the prompt.')
    expect(await generationError(imageApi(refusal(422)))).toMatchObject({ kind: 'no-image', status: 422, code: 'IMAGE_DECLINED' })
    expect(await generationError(imageApi(refusal(400)))).toMatchObject({ kind: 'status', status: 400, code: 'IMAGE_REQUEST' })
    expect(await generationError(imageApi(async () => new Response('', { status: 200, headers: { 'content-type': 'image/png' } })))).toMatchObject({
      kind: 'unanswered', status: 200, code: 'IMAGE_REQUEST', message: 'WASD Engine answered without an image file. The image may have been made and charged.',
    })
  })

  it('tries again only the 502 and 504 that the API made itself, and says that another may have been charged', async () => {
    const own = await generationError(imageApi(apiError(504, 'The image service timed out. Try again.')))
    expect(own).toMatchObject({ kind: 'status', status: 504, message: 'WASD Engine could not make this image (HTTP 504): The image service timed out. Try again.' })
    expect(classifyFailure(own)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    // A load balancer's page, and a proxy's JSON with a request id of its own.
    const others: Array<[number, string, Record<string, string>]> = [
      [502, '<html><body>502 Bad Gateway</body></html>', { 'content-type': 'text/html' }],
      [504, JSON.stringify({ error: { message: 'upstream timed out' } }), { 'content-type': 'application/json', 'x-request-id': 'proxy' }],
    ]
    for (const [status, body, headers] of others) {
      const error = await generationError(imageApi(async () => new Response(body, { status, headers })))
      expect(error, String(status)).toMatchObject({
        kind: 'unanswered', status, code: 'IMAGE_UNAVAILABLE',
        message: `A server between this computer and WASD Engine at https://api.example answered HTTP ${String(status)} before WASD Engine did. `
          + 'The image may have been made and charged.',
      })
      expect(classifyFailure(error), String(status)).toEqual({ kind: 'fail' })
    }
  })

  it('words an error by its status alone when its body breaks off, a 502 or 504 as the API\'s own only with its request id', async () => {
    const limit = await generationError(imageApi(brokenAnswer(402)))
    expect(limit).toMatchObject({
      kind: 'status', status: 402, code: 'IMAGE_USAGE_LIMIT',
      message: 'Usage limit reached. Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.',
    })
    expect(classifyFailure(limit)).toEqual({ kind: 'stop' })
    expect(classifyFailure(await generationError(imageApi(brokenAnswer(429, { 'retry-after': '3' }))))).toEqual({ kind: 'busy', retryAfterSeconds: 3 })
    expect(classifyFailure(await generationError(imageApi(brokenAnswer(503))))).toEqual({ kind: 'retry_then_stop', afterMs: 5000 })
    const own = await generationError(imageApi(brokenAnswer(502, { 'x-request-id': 'req_1' })))
    expect(own).toMatchObject({ kind: 'status', status: 502, code: 'IMAGE_UNAVAILABLE', message: 'WASD Engine could not make this image (HTTP 502). Try again later.' })
    expect(classifyFailure(own)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    expect(await generationError(imageApi(brokenAnswer(504)))).toMatchObject({ kind: 'unanswered', status: 504 })
  })

  it('ends with the caller\'s cancellation while the body of an error is read', async () => {
    const controller = new AbortController()
    const answered = Promise.withResolvers<undefined>()
    // As fetch does, the request's signal errors the body of its answer.
    const api = imageApi(async (_url, init) => new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        const signal = init?.signal
        signal?.addEventListener('abort', () => { stream.error(signal.reason) })
        answered.resolve(undefined)
      },
    }), { status: 502 }))
    const generation = api.generate(COIN, controller.signal)
    await answered.promise
    controller.abort(new Error('cancelled'))
    await expect(generation).rejects.toThrow('cancelled')
  })

  it('waits for the answer up to the generation\'s time limit, and for the image\'s download past it', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const unanswered = generationError(imageApi(async (_url, init) => await new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener('abort', () => { reject(signal.reason as Error) })
    }), 30_000))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await unanswered).toMatchObject({
      kind: 'timeout', status: undefined, code: 'IMAGE_REQUEST', message: 'Nano Banana did not answer within 30 s. The image may have been made and charged.',
    })
    const image = await solidImage(16, 16)
    const slow = imageApi(async () => new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array(image.subarray(0, 8)))
        setTimeout(() => {
          stream.enqueue(new Uint8Array(image.subarray(8)))
          stream.close()
        }, 60_000)
      },
    }), { headers: { 'content-type': 'image/png', 'x-image-width': '16', 'x-image-height': '16' } }), 30_000)
    const made = slow.generate(COIN, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await made).toEqual({ data: image, format: 'png', width: 16, height: 16 })
  })
})
