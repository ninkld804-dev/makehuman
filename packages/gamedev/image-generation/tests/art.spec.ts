/**
 * The art of images made on a transparent background and its fitting to an exact size, on drawn fixtures: the
 * rectangle of the pixels more than 3% opaque, a faint glow kept in it, the sides the art touches, an image without a
 * transparent pixel or with nothing on it, and the margins; and the notes and treatment as a call's result says them.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultMargin, findArt, type Art } from '../src/art.ts'
import { fitArt, rgbaPixels } from '../src/files.ts'
import { callTool, compose, text, type Composition } from './composition.ts'
import { drawnImage, fakeImage, itemPrompt, solidImage } from './fixtures.ts'

const SIZE = 512
const DISC = `<circle cx="256" cy="256" r="${String(SIZE * 0.3)}" fill="#c81e28"/>`
/** A disc at the bottom that runs past the image's bottom edge. */
const LOW_DISC = '<circle cx="256" cy="400" r="120" fill="#c81e28"/>'

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/** The art of shapes drawn on a transparent background, or on a flat color. */
async function artOf(shapes: string, background?: string): Promise<Art> {
  const data = await drawnImage(SIZE, SIZE, shapes, background)
  return findArt(await rgbaPixels({ data, format: 'png', width: SIZE, height: SIZE }))
}

describe('findArt', () => {
  it('finds the rectangle of art drawn on a transparent background and how much of it the art fills', async () => {
    const art = await artOf(DISC)
    expect(art.box).toEqual({ left: 102, top: 102, width: 308, height: 308 })
    expect(art.fill).toBeCloseTo(Math.PI / 4, 1)
    expect([art.transparent, art.cutOff]).toEqual([true, []])
  })

  it('keeps a faint glow more than 3% opaque in the rectangle, and leaves a fainter one out', async () => {
    const glow = await artOf(`<circle cx="256" cy="256" r="200" fill="#ffd040" fill-opacity="0.1"/>${DISC}`)
    expect(glow.box).toEqual({ left: 56, top: 56, width: 400, height: 400 })
    const fainter = await artOf(`<circle cx="256" cy="256" r="200" fill="#ffd040" fill-opacity="0.02"/>${DISC}`)
    expect(fainter.box).toEqual({ left: 102, top: 102, width: 308, height: 308 })
  })

  it('names the sides that the art touches', async () => {
    expect((await artOf(LOW_DISC)).cutOff).toEqual(['bottom'])
  })

  it('tells an image without a transparent pixel from one with nothing on it', async () => {
    const opaque = await artOf(DISC, '#ffffff')
    expect([opaque.transparent, opaque.box]).toEqual([false, { left: 0, top: 0, width: SIZE, height: SIZE }])
    const empty = await artOf('')
    expect([empty.transparent, empty.box, empty.fill]).toEqual([true, undefined, 0])
  })

  it('reads every image as RGBA, opaque where it has no alpha channel', async () => {
    const jpeg = await rgbaPixels({ data: await solidImage(8, 4, 'jpeg'), format: 'jpeg', width: 8, height: 4 })
    expect(jpeg.data.byteLength).toBe(8 * 4 * 4)
    expect(findArt(jpeg).transparent).toBe(false)
    const gray = await sharp({ create: { width: 8, height: 4, channels: 4, background: { r: 128, g: 128, b: 128, alpha: 0 } } })
      .toColourspace('b-w').png().toBuffer()
    expect((await sharp(gray).metadata()).channels).toBe(2)
    const grayPixels = await rgbaPixels({ data: gray, format: 'png', width: 8, height: 4 })
    expect(grayPixels.data.byteLength).toBe(8 * 4 * 4)
    expect(findArt(grayPixels).box).toBeUndefined()
  })
})

describe('fitting art', () => {
  it('fits the art inside a size that is not square, with no margin when the call passes 0', async () => {
    const data = await drawnImage(SIZE, SIZE, DISC)
    const pixels = await rgbaPixels({ data, format: 'png', width: SIZE, height: SIZE })
    const { box, fill } = findArt(pixels)
    if (box === undefined) throw new Error('the disc was not found')
    const fitted = await fitArt(pixels, box, 300, 200, 0, 'png')
    expect([fitted.width, fitted.height]).toEqual([300, 200])
    const raw = await sharp(fitted.data).raw().toBuffer({ resolveWithObject: true })
    const alphaAt = (x: number, y: number): number => raw.data[(y * 300 + x) * 4 + 3] ?? 0
    expect([alphaAt(150, 0), alphaAt(150, 199), alphaAt(150, 100)].every(alpha => alpha > 0)).toBe(true)
    expect(Array.from({ length: 200 }, (_, y) => alphaAt(49, y)).every(alpha => alpha === 0)).toBe(true)
    const margin = await fitArt(pixels, box, 256, 256, defaultMargin(256, 256, fill), 'webp')
    const meta = await sharp(margin.data).metadata()
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['webp', 256, 256, true])
  })

  it('leaves 4% to 8% of the smaller side around the art, more for art that fills its rectangle', () => {
    expect(defaultMargin(256, 256, Math.PI / 4)).toBe(20)
    expect(defaultMargin(256, 256, 0.2)).toBe(10)
    expect(defaultMargin(512, 256, 1)).toBe(20)
  })
})

describe('transparent images in a call\'s result', () => {
  it('asks for a transparent background and saves the image as generated when no size is asked for', async () => {
    const current = composition = await compose()
    current.api.image = await fakeImage(await drawnImage(SIZE, SIZE, DISC))
    const result = await callTool(current, 'image_generate', { prompt: 'a gem', path: 'gem.png', transparent: true })
    expect(result.isError, text(result)).toBe(false)
    expect(text(result))
      .toMatch(/^Saved a 512×512 image with a transparent background \(Nano Banana 3, 1K, 1:1\) to gem\.png \(\d+ KB\)\.$/u)
    expect(current.api.requests.map(request => [request.body.transparent, request.body.prompt]))
      .toEqual([[true, 'a gem\n\nThe subject touches no edge of the image.']])
    expect(await readFile(join(current.work, 'gem.png'))).toEqual(current.api.image.data)
    expect(result.value).toMatchObject({ transparent: true })
    expect(result.value).not.toHaveProperty('raw')
    expect(result.value).not.toHaveProperty('generated')
  })

  it('saves an image that came back without a transparent background as generated, and says so', async () => {
    const current = composition = await compose()
    current.api.image = await fakeImage(await drawnImage(SIZE, SIZE, DISC, '#ffffff'))
    const result = await callTool(current, 'image_generate', { prompt: 'a gem', path: 'gem.png', transparent: true, width: 128, height: 128 })
    expect(result.isError, text(result)).toBe(false)
    expect(text(result)).toMatch(new RegExp('^Saved a 512×512 image \\(Nano Banana 3, 1K, 1:1\\) to gem\\.png \\(\\d+ KB\\)\\. '
      + 'Check: the image came back without a transparent background, so it was saved as generated\\. Make it again\\.$', 'u'))
    expect(result.value).toMatchObject({
      transparent: true, asGenerated: true, frame: { width: 128, height: 128 }, generated: { width: SIZE, height: SIZE },
    })
    expect(result.value).not.toHaveProperty('raw')
    expect(await readFile(join(current.work, 'gem.png'))).toEqual(current.api.image.data)
  })

  it('saves an image that came back with nothing on it as generated, and says so', async () => {
    const current = composition = await compose()
    current.api.image = await fakeImage(await drawnImage(SIZE, SIZE, ''))
    const result = await callTool(current, 'image_generate', { prompt: 'a gem', path: 'gem.webp', transparent: true })
    expect(result.isError, text(result)).toBe(false)
    expect(text(result)).toContain(' Check: the image came back transparent everywhere, so it was saved as generated. Make it again.')
    const meta = await sharp(join(current.work, 'gem.webp')).metadata()
    expect([meta.format, meta.width, meta.hasAlpha]).toEqual(['webp', SIZE, true])
  })

  it('lists the images to check in a set, and where the images as generated are kept', async () => {
    const current = composition = await compose()
    const plain = await fakeImage(await drawnImage(SIZE, SIZE, DISC))
    const low = await fakeImage(await drawnImage(SIZE, SIZE, LOW_DISC))
    current.api.answer = request => ({ image: itemPrompt(request) === 'a pie' ? low : plain })
    const result = await callTool(current, 'image_generate', {
      folder: 'icons', transparent: true, width: 64, height: 64,
      items: [{ path: 'coin.png', prompt: 'a coin' }, { path: 'pie.png', prompt: 'a pie' }],
    })
    expect(result.isError, text(result)).toBe(false)
    const raw = (result.value as { raw?: { path: string } }).raw?.path ?? ''
    const lines = text(result).split('\n')
    expect(lines[0]).toMatch(/ Each has a transparent background, with its art fitted to 64×64\.$/u)
    expect(lines.slice(1, 4)).toEqual([
      'In icons: 1 coin.png, 2 pie.png',
      'Check:',
      '2 pie.png: the art is cut off at the bottom edge of the generated image.',
    ])
    expect(lines[4]?.endsWith(`, numbered as above. The images as generated are kept 7 days in ${raw}.`)).toBe(true)
    expect(current.api.requests.every(request => request.body.transparent === true)).toBe(true)
  })

  it('marks an image of a set that came back without a transparent background as generated, apart from the others', async () => {
    const current = composition = await compose()
    const plain = await fakeImage(await drawnImage(SIZE, SIZE, DISC))
    const opaque = await fakeImage(await drawnImage(SIZE, SIZE, DISC, '#ffffff'))
    current.api.answer = request => ({ image: itemPrompt(request) === 'a gem' ? opaque : plain })
    const result = await callTool(current, 'image_generate', {
      folder: 'icons', transparent: true, width: 64, height: 64,
      items: [{ path: 'coin.png', prompt: 'a coin' }, { path: 'gem.png', prompt: 'a gem' }],
    })
    expect(result.isError, text(result)).toBe(false)
    const lines = text(result).split('\n')
    expect(lines[0]).toMatch(/ Each has a transparent background, with its art fitted to 64×64, except those marked as generated\.$/u)
    expect(lines.slice(1, 4)).toEqual([
      'In icons: 1 coin.png, 2 gem.png (as generated)',
      'Check:',
      '2 gem.png: the image came back without a transparent background, so it was saved as generated. Make it again.',
    ])
    expect((result.value as { set: { items: unknown[] } }).set.items[1]).toMatchObject({ transparent: true, asGenerated: true })
    const sizes = await Promise.all(['coin.png', 'gem.png'].map(async name => (await sharp(join(current.work, 'icons', name)).metadata()).width))
    expect(sizes).toEqual([64, SIZE])
  })

  it('tags each image with what the tool did when the images of a set were treated differently', async () => {
    const current = composition = await compose()
    current.api.image = await fakeImage(await drawnImage(SIZE, SIZE, DISC))
    const result = await callTool(current, 'image_generate', {
      folder: 'icons',
      items: [
        { path: 'coin.png', prompt: 'a coin', transparent: true, width: 64, height: 64 },
        { path: 'gem.png', prompt: 'a gem', transparent: true },
        { path: 'map.png', prompt: 'a map', width: 128, height: 128 },
      ],
    })
    expect(result.isError, text(result)).toBe(false)
    expect(text(result).split('\n')[1]).toBe('In icons: 1 coin.png (transparent, fitted to 64×64), 2 gem.png (transparent), 3 map.png (cropped to 128×128)')
    expect(current.api.requests.map(request => [itemPrompt(request), request.body.transparent]).sort())
      .toEqual([['a coin', true], ['a gem', true], ['a map', undefined]])
  })
})
