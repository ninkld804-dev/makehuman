/**
 * `asset_sheet` in a real tool runtime: it expands folders in name order, reads the images on the Host, draws the first
 * configured number of them on one numbered picture within the limits of a picture an agent receives, saves the
 * picture as a new file, by default in the `.wasdengine/sheets` folder of the Godot project that holds the images, and
 * returns it with each image's number; it enlarges no image past its own largest whole multiple and draws each small
 * copy from a picture at least its size, stops at the call's cancellation, and refuses what it may not read or write.
 */
import { chmod, mkdir, mkdtemp, open, readdir, readFile, rm, stat, symlink, writeFile, type FileHandle } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fitInto, SHEETS_GITIGNORE } from '@deepseek-ai/dsh-game-mcp/kit'
import { TOOL_ABORTED_BEFORE_DISPATCH, type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import sharp, { type Metadata, type OutputInfo, type Sharp } from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/index.ts'
import {
  assetSheetGrid, commonFolder, MAX_SHEET_NUMBER, sheetStem, UNREADABLE_IMAGE, writeNewFile,
  type MeasuredImage, type PixelSize, type SheetLook,
} from '../src/sheet.ts'
import { ASSET_ERROR } from '../src/tools.ts'
import { callTool, compose, text, type Composition } from './composition.ts'

/** The sharp the plugin loads: sharp's CommonJS build, whose methods a test replaces to cancel a call midway. */
const pluginSharp = createRequire(import.meta.url)('sharp') as typeof sharp

let composition: Composition | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  await composition?.cleanup()
  composition = undefined
})

async function composed(config: Partial<Config> = {}): Promise<Composition> {
  composition = await compose(config)
  return composition
}

/** A color: red, green, and blue from 0 to 255. */
interface Color {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** The color of the images the tests write. */
const ORANGE: Color = { r: 200, g: 80, b: 40 }

/**
 * Write a PNG image of one color into the project.
 * @param c - the composition.
 * @param path - workspace path.
 * @param width - its width.
 * @param height - its height.
 * @param alpha - its opacity, from 0 to 1.
 * @param color - its color.
 */
async function image(c: Composition, path: string, width: number, height: number, alpha = 1, color = ORANGE): Promise<void> {
  await mkdir(dirname(join(c.work, path)), { recursive: true })
  await sharp({ create: { width, height, channels: 4, background: { ...color, alpha } } }).png().toFile(join(c.work, path))
}

/**
 * The size of a picture file.
 * @param path - absolute path.
 * @returns its size as a result names it.
 */
async function size(path: string): Promise<string> {
  const { width, height } = await sharp(path).metadata()
  return `${String(width)}×${String(height)}`
}

/**
 * The RGB color of one pixel of a picture file.
 * @param path - absolute path.
 * @param x - column.
 * @param y - row.
 * @returns red, green, and blue.
 */
async function pixel(path: string, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const offset = (y * info.width + x) * info.channels
  return [...data.subarray(offset, offset + 3)]
}

/**
 * The size of the box around the pixels of one color in a picture file.
 * @param path - absolute path.
 * @param color - the color.
 * @returns the box's width and height; 0 × 0 when no pixel has the color.
 */
async function colorBox(path: string, color: Color): Promise<PixelSize> {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let [left, top, right, bottom] = [info.width, info.height, -1, -1]
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const offset = (y * info.width + x) * info.channels
      if (data[offset] !== color.r || data[offset + 1] !== color.g || data[offset + 2] !== color.b) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  return right < 0 ? { width: 0, height: 0 } : { width: right - left + 1, height: bottom - top + 1 }
}

/**
 * The message and code of a call's failure.
 * @param result - the call's result.
 * @returns the message, without the `Error: ` the model sees before it, and the code; both undefined for a success.
 */
function failure(result: ToolExecutionResult): { message: string | undefined; code: string | undefined } {
  return { message: result.error?.message, code: result.error?.info?.code }
}

/**
 * An image of a set as the sheet measures it.
 * @param pixels - its upright size.
 * @returns the measured image.
 */
function measured(pixels: PixelSize): MeasuredImage {
  return { source: { path: 'a.png', absolute: '' }, size: pixels, notDrawn: undefined }
}

/** The limits of a picture an agent receives, as the plugin's configuration sets them by default. */
const LIMITS = { maxEdge: 1568, maxPixels: 1_150_000 }

describe('asset_sheet', () => {
  it('draws a folder\'s images in name order on one numbered picture, saves it as a new file in .wasdengine/sheets, and returns it', async () => {
    const c = await composed()
    for (const path of ['icons/apple.png', 'icons/dishes/boiled_egg.png', 'icons/dishes/baked_potato.png', 'icons/weapons/sword.png']) {
      await image(c, path, 256, 256, 0.5)
    }
    // A folder adds only the image types sharp reads.
    await writeFile(join(c.work, 'icons', 'readme.txt'), 'notes')
    await writeFile(join(c.work, 'icons', 'frame.tga'), 'tga')
    const result = await callTool(c, 'asset_sheet', { paths: ['icons'] })
    expect(result.isError, text(result)).toBeFalsy()
    const sheets = join(c.work, '.wasdengine', 'sheets')
    const sheet = join(sheets, 'icons-1.jpg')
    expect(text(result)).toBe([
      `Drew 4 images of ${c.work}, all 256×256 with transparency, on ${sheet} (${await size(sheet)}).`,
      'In icons: 1 apple.png, 2 dishes/baked_potato.png, 3 dishes/boiled_egg.png, 4 weapons/sword.png',
    ].join('\n'))
    expect(result.content.filter(block => block.type === 'image')).toHaveLength(1)
    expect(c.saved).toEqual([expect.objectContaining({ mediaType: 'image/jpeg', name: 'icons-1.jpg' })])
    expect(c.saved[0]?.data).toEqual(await readFile(sheet))
    // Godot skips the hidden folder and its .gdignore, and git its pictures.
    expect(await readFile(join(sheets, '.gdignore'), 'utf8')).toBe('')
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)
    // A file named again counts once, and the next sheet of the folder takes the next free number.
    const again = await callTool(c, 'asset_sheet', { paths: ['icons', 'icons/apple.png'] })
    expect(text(again)).toContain(`Drew 4 images of ${c.work}, all 256×256 with transparency, on ${join(sheets, 'icons-2.jpg')} (`)
    // The project folder's walk skips the hidden sheets folder.
    const project = await callTool(c, 'asset_sheet', { paths: ['.'] })
    expect(text(project)).toContain(`on ${join(sheets, 'images-1.jpg')} (`)
    expect(text(project)).toContain('In the project folder: 1 art/hero_walk_01.png, 2 art/hero.png, 3 icons/apple.png,')
  })

  it('names each image\'s size when the sizes differ, marks the fewer of transparent and opaque images, and keeps an empty numbered cell for a file it cannot read', async () => {
    const c = await composed()
    await image(c, 'ui/a.png', 64, 64, 0.5)
    await image(c, 'ui/b.png', 128, 64)
    await image(c, 'ui/c.png', 32, 32, 0.5)
    await writeFile(join(c.work, 'ui', 'frame.tga'), 'not a picture that sharp reads')
    const result = await callTool(c, 'asset_sheet', { paths: ['ui', 'ui/frame.tga'], sheet: 'review/ui.jpg' })
    expect(result.isError, text(result)).toBeFalsy()
    const sheet = join(c.work, 'review', 'ui.jpg')
    expect(text(result)).toBe([
      `Drew 3 of 4 images of ${c.work}, from 32×32 to 128×64, 2 of them with transparency, on ${sheet} (${await size(sheet)}).`,
      'In ui: 1 a.png (64×64), 2 b.png (128×64, opaque), 3 c.png (32×32), 4 frame.tga',
      `Not drawn: 4 ui/frame.tga ${UNREADABLE_IMAGE}`,
    ].join('\n'))
    await image(c, 'ui/d.png', 32, 32)
    const opaque = text(await callTool(c, 'asset_sheet', { paths: ['ui/b.png', 'ui/d.png', 'ui/a.png'] }))
    expect(opaque).toContain('from 32×32 to 128×64, 1 of them with transparency, on')
    expect(opaque).toContain('In ui: 1 b.png (128×64), 2 d.png (32×32), 3 a.png (64×64, transparent)')
    // Of two sizes with one area, the narrower comes first.
    await image(c, 'shapes/tall.png', 32, 64)
    await image(c, 'shapes/wide.png', 64, 32)
    const shapes = text(await callTool(c, 'asset_sheet', { paths: ['shapes'] }))
    expect(shapes).toContain(`Drew 2 images of ${c.work}, from 32×64 to 64×32 without transparency, on`)
    expect(shapes).toContain('In shapes: 1 tall.png (32×64), 2 wide.png (64×32)')
  })

  it('keeps the number of an image whose data is cut short, with the decoder\'s reason, and draws the others', async () => {
    const c = await composed()
    await image(c, 'sprites/a.png', 64, 64)
    await image(c, 'sprites/c.png', 64, 64)
    const noise = Buffer.alloc(64 * 64 * 4)
    for (let offset = 0; offset < noise.length; offset++) noise[offset] = (offset * 37) % 251
    const whole = await sharp(noise, { raw: { width: 64, height: 64, channels: 4 } }).png({ compressionLevel: 0 }).toBuffer()
    // Its header, which gives its size, is whole, and its pixels end halfway.
    await writeFile(join(c.work, 'sprites', 'b.png'), whole.subarray(0, Math.floor(whole.length / 2)))
    const result = await callTool(c, 'asset_sheet', { paths: ['sprites'] })
    expect(result.isError, text(result)).toBeFalsy()
    const lines = text(result).split('\n')
    expect(lines[0]).toContain(`Drew 2 of 3 images of ${c.work}, all 64×64 without transparency, on`)
    expect(lines[1]).toBe('In sprites: 1 a.png, 2 b.png, 3 c.png')
    expect(lines[2]).toMatch(/^Not drawn: 2 sprites\/b\.png could not be drawn: \S.*\.$/u)
    expect(lines).toHaveLength(3)
  })

  it('draws each image again at the size the game shows it, over the color the call names, into the file it names', async () => {
    const c = await composed()
    for (let index = 1; index <= 46; index++) await image(c, `icons/icon_${String(index)}.png`, 256, 256, 0)
    const result = await callTool(c, 'asset_sheet', { paths: ['icons'], small: 48, color: '#203040', sheet: 'review/icons.png' })
    expect(result.isError, text(result)).toBeFalsy()
    const sheet = join(c.work, 'review', 'icons.png')
    expect(text(result).split('\n')[0]).toBe(`Drew 46 images of ${c.work}, all 256×256 with transparency, on ${sheet} (${await size(sheet)}), each again at 48 px below.`)
    expect(c.saved).toEqual([expect.objectContaining({ mediaType: 'image/png', name: 'icons.png' })])
    const { width, height, format } = await sharp(sheet).metadata()
    expect(format).toBe('png')
    expect(Math.max(width, height)).toBeLessThanOrEqual(LIMITS.maxEdge)
    expect(width * height).toBeLessThanOrEqual(LIMITS.maxPixels)
    const look: SheetLook = { limits: LIMITS, enlargeEdge: 256, small: 48, background: { r: 32, g: 48, b: 64 }, format: 'png' }
    const grid = assetSheetGrid(Array.from({ length: 46 }, () => measured({ width: 256, height: 256 })), look)
    expect([grid.width, grid.height]).toEqual([width, height])
    // The clear icons show the color in the middle of their cells and of their small copies.
    expect(await pixel(sheet, grid.gap + Math.floor(grid.cellWidth / 2), grid.gap + Math.floor(grid.cellHeight / 2))).toEqual([32, 48, 64])
    const copies = grid.small
    expect(copies?.size).toBe(48)
    expect(await pixel(sheet, grid.gap + 24, (copies?.top ?? 0) + 24)).toEqual([32, 48, 64])
  })

  it('draws each small copy from a picture at least its size when the cells are smaller than the copies', async () => {
    const c = await composed()
    // Every pixel of the icons differs from its neighbors, so a copy enlarged from a smaller picture shows blocks of one color.
    const gradient = Buffer.alloc(256 * 256 * 4)
    for (let index = 0; index < 256 * 256; index++) gradient.set([index % 256, Math.floor(index / 256), 200, 255], index * 4)
    const icon = await sharp(gradient, { raw: { width: 256, height: 256, channels: 4 } }).png().toBuffer()
    await mkdir(join(c.work, 'icons'))
    for (let index = 1; index <= 46; index++) await writeFile(join(c.work, 'icons', `icon_${String(index).padStart(2, '0')}.png`), icon)
    const result = await callTool(c, 'asset_sheet', { paths: ['icons'], small: 128, color: '#000000', sheet: 'review/copies.png' })
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result).split('\n')[0]).toContain(', each again at 128 px below.')
    const look: SheetLook = { limits: LIMITS, enlargeEdge: 256, small: 128, background: { r: 0, g: 0, b: 0 }, format: 'png' }
    const grid = assetSheetGrid(Array.from({ length: 46 }, () => measured({ width: 256, height: 256 })), look)
    expect(grid.cellWidth).toBeLessThan(64)
    // The first copy fills its square of 128 pixels on the black background.
    const { data } = await sharp(join(c.work, 'review', 'copies.png'))
      .extract({ left: grid.gap, top: grid.small?.top ?? 0, width: 128, height: 128 })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const color = (x: number, y: number): number => data.readUIntBE((y * 128 + x) * 3, 3)
    expect([color(0, 0), color(127, 0), color(0, 127), color(127, 127)].every(value => value !== 0)).toBe(true)
    // Few of its 2 × 2 blocks, at either alignment, have one color.
    for (const shift of [0, 1]) {
      let blocks = 0
      let uniform = 0
      for (let y = shift; y + 1 < 128; y += 2) {
        for (let x = shift; x + 1 < 128; x += 2) {
          blocks += 1
          if (color(x, y) === color(x + 1, y) && color(x, y) === color(x, y + 1) && color(x, y) === color(x + 1, y + 1)) uniform += 1
        }
      }
      expect(uniform / blocks).toBeLessThan(0.1)
    }
  })

  it('enlarges small pixel art by whole multiples without smoothing, and never past its configured side', async () => {
    const c = await composed()
    const halves = Buffer.alloc(16 * 16 * 4)
    for (let offset = 0; offset < halves.length; offset += 4) {
      const right = (offset / 4) % 16 >= 8
      halves.set(right ? [0, 0, 255, 255] : [255, 0, 0, 255], offset)
    }
    await mkdir(join(c.work, 'sprites'))
    await sharp(halves, { raw: { width: 16, height: 16, channels: 4 } }).png().toFile(join(c.work, 'sprites', 'gem.png'))
    const result = await callTool(c, 'asset_sheet', { paths: ['sprites/gem.png'], sheet: 'review/gem.png' })
    const sheet = join(c.work, 'review', 'gem.png')
    // One 16-pixel image fills a cell of 256 pixels, 16 times its size, with an 8-pixel gap around it.
    expect(text(result)).toContain(`Drew 1 image of ${c.work}, 16×16 without transparency, on ${sheet} (272×272).`)
    expect(await pixel(sheet, 8 + 127, 200)).toEqual([255, 0, 0])
    expect(await pixel(sheet, 8 + 128, 200)).toEqual([0, 0, 255])
    await c.cleanup()
    const smaller = await composed({ sheetEnlargeEdge: 100 })
    await mkdir(join(smaller.work, 'sprites'))
    await sharp(halves, { raw: { width: 16, height: 16, channels: 4 } }).png().toFile(join(smaller.work, 'sprites', 'gem.png'))
    const capped = await callTool(smaller, 'asset_sheet', { paths: ['sprites'] })
    // 96 is the largest multiple of 16 within 100.
    expect(text(capped)).toContain('(112×112).')
  })

  it('enlarges each image of a mixed set by at most its own largest whole multiple, and none longer than half the enlarging side', async () => {
    const c = await composed()
    const blue = { r: 40, g: 80, b: 200 }
    await image(c, 'mixed/a.png', 64, 64)
    await image(c, 'mixed/b.png', 512, 256, 1, blue)
    await image(c, 'large/a.png', 300, 300)
    await image(c, 'large/b.png', 1024, 1024, 1, blue)
    // The 64-pixel image goes 4 times into 256 pixels; cells as large as the 512-pixel image would draw it 8 times.
    const mixed = await callTool(c, 'asset_sheet', { paths: ['mixed'], color: '#000000', sheet: 'review/mixed.png' })
    expect(mixed.isError, text(mixed)).toBeFalsy()
    expect(await colorBox(join(c.work, 'review', 'mixed.png'), ORANGE)).toEqual({ width: 256, height: 256 })
    // A 300-pixel image keeps its size beside a larger one.
    const large = await callTool(c, 'asset_sheet', { paths: ['large'], color: '#000000', sheet: 'review/large.png' })
    expect(large.isError, text(large)).toBeFalsy()
    expect(await colorBox(join(c.work, 'review', 'large.png'), ORANGE)).toEqual({ width: 300, height: 300 })
  })

  it('draws the first configured number of images in name order and says how to draw the rest', async () => {
    const c = await composed()
    for (let index = 1; index <= 65; index++) await image(c, `tiles/tile_${String(index).padStart(2, '0')}.png`, 8, 8)
    const result = await callTool(c, 'asset_sheet', { paths: ['tiles'] })
    expect(result.isError, text(result)).toBeFalsy()
    const lines = text(result).split('\n')
    expect(lines[0]).toContain(`Drew 64 images of ${c.work}, all 8×8 without transparency, on`)
    expect(lines[1]).toMatch(/^In tiles: 1 tile_01\.png, .*, 64 tile_64\.png$/u)
    expect(lines.at(-1)).toBe('The picture holds the first 64 of 65 images; pass the rest, or folders below these, in another call.')
    expect(result).toMatchObject({ value: { found: 65 } })
    // The configured number of images draws them all and says nothing more.
    await rm(join(c.work, 'tiles', 'tile_65.png'))
    const drawn = await callTool(c, 'asset_sheet', { paths: ['tiles'] })
    expect(drawn.isError, text(drawn)).toBeFalsy()
    expect(text(drawn).split('\n')).toHaveLength(2)
    expect(drawn.value).not.toHaveProperty('found')
  })

  it('saves the sheet of a Godot project inside the project folder in that game\'s own folder', async () => {
    const c = await composed()
    await mkdir(join(c.work, 'game'))
    await writeFile(join(c.work, 'game', 'project.godot'), '[application]\n')
    await image(c, 'game/art/ui/button.png', 32, 16)
    const result = await callTool(c, 'asset_sheet', { paths: ['game/art'] })
    // The sheet is named after the deepest folder that holds every image.
    expect(text(result)).toContain(`on ${join(c.work, 'game', '.wasdengine', 'sheets', 'ui-1.jpg')} (`)
    expect(text(result)).toContain('In game/art/ui: 1 button.png')
  })

  it('gives two calls at once on one folder two numbered files, each a whole picture', async () => {
    const c = await composed()
    for (const name of ['a', 'b', 'c']) await image(c, `icons/${name}.png`, 32, 32)
    const results = await Promise.all([callTool(c, 'asset_sheet', { paths: ['icons'] }), callTool(c, 'asset_sheet', { paths: ['icons'] })])
    const sheets = join(c.work, '.wasdengine', 'sheets')
    const drew = /^Drew 3 images of .*, all 32×32 without transparency, on (.+\.jpg) \(\d+×\d+\)\.$/mu
    const saved = results.map(result => drew.exec(text(result))?.[1])
    expect(saved.toSorted()).toEqual([join(sheets, 'icons-1.jpg'), join(sheets, 'icons-2.jpg')])
    expect((await readdir(sheets)).toSorted()).toEqual(['.gdignore', '.gitignore', 'icons-1.jpg', 'icons-2.jpg'])
    for (const path of saved) {
      // Decoding reads every byte of the picture, so a file cut short fails here.
      const decoded = await sharp(path).raw().toBuffer({ resolveWithObject: true })
      expect(decoded.info.width).toBeGreaterThan(0)
      expect(await readFile(path ?? '')).toEqual(c.saved[0]?.data)
    }
  })

  it('refuses a sheet without a name once its folder holds every numbered name', async () => {
    const c = await composed()
    await image(c, 'icons/a.png', 16, 16)
    const sheets = join(c.work, '.wasdengine', 'sheets')
    await mkdir(sheets, { recursive: true })
    for (let first = 1; first <= MAX_SHEET_NUMBER; first += 500) {
      const count = Math.min(500, MAX_SHEET_NUMBER - first + 1)
      await Promise.all(Array.from({ length: count }, (_, index) => writeFile(join(sheets, `icons-${String(first + index)}.jpg`), '')))
    }
    const result = await callTool(c, 'asset_sheet', { paths: ['icons'] })
    expect(failure(result)).toEqual({ message: '.wasdengine/sheets holds 10000 sheets named icons; pass sheet to name a new file.', code: ASSET_ERROR.exists })
    const named = await callTool(c, 'asset_sheet', { paths: ['icons'], sheet: 'review/icons.jpg' })
    expect(named.isError, text(named)).toBeFalsy()
  })

  it('saves the picture for a model that does not accept images and says that it is not attached', async () => {
    const c = await composed()
    await image(c, 'sprites/one.png', 32, 32)
    const result = await callTool(c, 'asset_sheet', { paths: ['sprites'] }, c.blind)
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result).split('\n').at(-1)).toBe('Your model does not accept images, so the picture is not attached.')
    expect(result.content.filter(block => block.type === 'image')).toEqual([])
    expect(c.saved).toEqual([])
    // One image of 32 pixels is drawn 8 times its size, in a cell of 256 pixels.
    expect(await size(join(c.work, '.wasdengine', 'sheets', 'sprites-1.jpg'))).toBe('272×272')
  })

  it('stops at the call\'s cancellation, before it starts, while it reads the images, and while it draws them, and saves nothing', async () => {
    const c = await composed()
    for (const name of ['a', 'b', 'c']) await image(c, `icons/${name}.png`, 32, 32)
    const before = new AbortController()
    before.abort(new Error('Stop before'))
    const skipped = await callTool(c, 'asset_sheet', { paths: ['icons'] }, c.agent, before.signal)
    expect(failure(skipped).code).toBe(TOOL_ABORTED_BEFORE_DISPATCH)
    const prototype = pluginSharp.prototype as Sharp
    // The first image's header is read, or its pixels decoded, and the call is cancelled before the next image.
    const reading = new AbortController()
    vi.spyOn(prototype, 'metadata').mockImplementationOnce(() => {
      reading.abort(new Error('Stop reading'))
      return Promise.resolve({ autoOrient: { width: 32, height: 32 } } as Metadata)
    })
    const read = await callTool(c, 'asset_sheet', { paths: ['icons'] }, c.agent, reading.signal)
    expect(read.error).toEqual({ message: 'Stop reading', info: { name: 'AbortError', code: 'ABORTED' } })
    const drawing = new AbortController()
    vi.spyOn(prototype, 'toBuffer').mockImplementationOnce(() => {
      drawing.abort(new Error('Stop drawing'))
      return Promise.resolve({ data: Buffer.alloc(32 * 32 * 4), info: { width: 32, height: 32 } as OutputInfo })
    })
    const drawn = await callTool(c, 'asset_sheet', { paths: ['icons'] }, c.agent, drawing.signal)
    expect(drawn.error).toEqual({ message: 'Stop drawing', info: { name: 'AbortError', code: 'ABORTED' } })
    await expect(stat(join(c.work, '.wasdengine'))).rejects.toThrow()
    expect(c.saved).toEqual([])
  })

  it('refuses a sheet that exists, paths outside the project, models, other files, and arguments out of range, each with its code', async () => {
    const c = await composed({ maxSheetImages: 2 })
    await image(c, 'sprites/one.png', 16, 16)
    await image(c, 'sprites/two.png', 16, 16)
    await image(c, 'sprites/more/three.png', 16, 16)
    await mkdir(join(c.work, 'review'))
    await writeFile(join(c.work, 'review', 'old.jpg'), 'old')
    const refusals: Array<[Record<string, unknown>, string, string]> = [
      [{ paths: ['sprites/one.png'], sheet: 'review/old.jpg' }, 'review/old.jpg exists; pass another name.', ASSET_ERROR.exists],
      [{ paths: ['../elsewhere/x.png'] }, `../elsewhere/x.png is not inside the project folder ${c.work}.`, ASSET_ERROR.outside],
      [{ paths: ['models/knight.glb'] }, 'models/knight.glb is a 3D model; look at it with asset_view.', ASSET_ERROR.format],
      [{ paths: ['notes.txt'] }, 'notes.txt is not an image; asset_sheet draws .png, .jpg, .jpeg, .webp, and .gif files.', ASSET_ERROR.format],
      [{ paths: ['sprites/missing.png'] }, `No file or folder at sprites/missing.png in ${c.work}.`, ASSET_ERROR.missing],
      [{ paths: ['sprites/one.png', 'sprites/two.png', 'sprites/more'] }, 'paths names 3 files or folders, more than the 2 images one sheet draws.', ASSET_ERROR.argument],
      [{ paths: [] }, 'paths names no images: pass image files or folders, relative to the project folder.', ASSET_ERROR.argument],
      [{ paths: ['art/ui'] }, 'art/ui holds no .png, .jpg, .jpeg, .webp, or .gif images.', ASSET_ERROR.argument],
      [{ paths: ['art/ui', 'models'] }, 'art/ui, models hold no .png, .jpg, .jpeg, .webp, or .gif images.', ASSET_ERROR.argument],
      [{ paths: ['art/hero.png'] }, `No image could be drawn:\n1 art/hero.png ${UNREADABLE_IMAGE}`, ASSET_ERROR.format],
      [{ paths: ['sprites/one.png'], color: 'red' }, 'color must be #rrggbb, such as #1d2330, not red.', ASSET_ERROR.argument],
      [{ paths: ['sprites/one.png'], small: 8 }, 'small must be an integer from 16 to 128.', ASSET_ERROR.argument],
      [{ paths: ['sprites/one.png'], sheet: 'review/new.gif' }, 'sheet must name a new .jpg file, such as review/icons.jpg, not review/new.gif.', ASSET_ERROR.argument],
      [{ paths: ['sprites/one.png'], sheet: '../outside.jpg' }, 'is not a file inside the project folder', ASSET_ERROR.outside],
      [{ paths: ['sprites/one.png'], sheet: 'sprites/one.png/sheet.jpg' }, 'sprites/one.png/sheet.jpg cannot be written: a file has the name of one of its folders.', ASSET_ERROR.argument],
    ]
    for (const [args, message, code] of refusals) {
      const result = await callTool(c, 'asset_sheet', args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(text(result)).toContain(message)
      expect(failure(result).code, JSON.stringify(args)).toBe(code)
    }
    expect(await readFile(join(c.work, 'review', 'old.jpg'), 'utf8')).toBe('old')
    // A folder that holds more images than one sheet draws is drawn in part.
    const first = await callTool(c, 'asset_sheet', { paths: ['sprites'] })
    expect(first.isError, text(first)).toBeFalsy()
    expect(text(first).split('\n').at(-1)).toBe('The picture holds the first 2 of 3 images; pass the rest, or folders below these, in another call.')
  })

  it('refuses images and sheet folders that a link leads to outside the project', async () => {
    const c = await composed()
    const outside = await mkdtemp(join(tmpdir(), 'dsh-game-assets-sheet-outside-'))
    try {
      await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toFile(join(outside, 'secret.png'))
      await symlink(outside, join(c.work, 'elsewhere'))
      await symlink(join(outside, 'secret.png'), join(c.work, 'secret.png'))
      await image(c, 'sprites/one.png', 16, 16)
      for (const path of ['elsewhere', 'secret.png']) {
        const result = await callTool(c, 'asset_sheet', { paths: [path] })
        expect(text(result)).toContain(`${path} leads outside the project folder ${c.work} through a link, so asset_sheet does not read it.`)
      }
      const written = await callTool(c, 'asset_sheet', { paths: ['sprites'], sheet: 'elsewhere/new/sheet.jpg' })
      expect(text(written)).toContain(`elsewhere/new/sheet.jpg leads outside the project folder ${c.work} through a link, so asset_sheet does not write there.`)
      // Nothing was made outside the project.
      await expect(readFile(join(outside, 'new', 'sheet.jpg'))).rejects.toThrow()
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe('asset_sheet with links and folders it cannot read', () => {
  it('draws the images that a link in a folder leads to elsewhere in the project, and none from outside it', async () => {
    const c = await composed()
    const outside = await mkdtemp(join(tmpdir(), 'dsh-game-assets-sheet-outside-'))
    try {
      await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toFile(join(outside, 'secret.png'))
      await image(c, 'shared/coin.png', 16, 16)
      await image(c, 'sprites/hero.png', 16, 16)
      await symlink(join('..', 'shared'), join(c.work, 'sprites', 'shared'))
      await symlink(outside, join(c.work, 'sprites', 'elsewhere'))
      const result = await callTool(c, 'asset_sheet', { paths: ['sprites'] })
      expect(result.isError, text(result)).toBeFalsy()
      expect(text(result).split('\n')[1]).toBe('In sprites: 1 hero.png, 2 shared/coin.png')
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  // POSIX permissions keep a folder from the user, though not from root.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says how many folders below the paths it could not read, and refuses a folder the call names that it cannot read', async () => {
    const c = await composed()
    await image(c, 'sprites/hero.png', 16, 16)
    await image(c, 'sprites/locked/coin.png', 16, 16)
    await chmod(join(c.work, 'sprites', 'locked'), 0o000)
    try {
      const result = await callTool(c, 'asset_sheet', { paths: ['sprites'] })
      expect(result.isError, text(result)).toBeFalsy()
      expect(text(result).split('\n').slice(1)).toEqual(['In sprites: 1 hero.png', '1 folder could not be read, so its images are not on the picture.'])
      expect(result).toMatchObject({ value: { unreadable: 1 } })
      const refused = await callTool(c, 'asset_sheet', { paths: ['sprites/locked'] })
      expect(refused.isError).toBe(true)
      expect(failure(refused)).toEqual({
        message: 'sprites/locked cannot be read: permission denied; pass folders and images that WASD Engine may read.',
        code: ASSET_ERROR.unreadable,
      })
    } finally {
      await chmod(join(c.work, 'sprites', 'locked'), 0o700)
    }
  })
})

describe('the sheet helpers', () => {
  it('keeps every layout of 1 to 64 images within the limits of a picture an agent receives, and refuses only 63 or more copies of 128 pixels', () => {
    let refused = 0
    for (const count of [1, 2, 3, 7, 12, 30, 46, 63, 64]) {
      for (const [width, height] of [[8, 8], [16, 16], [100, 100], [256, 256], [1024, 1024], [4096, 2048], [64, 128]] as const) {
        for (const small of [undefined, 16, 48, 128]) {
          const images = Array.from({ length: count }, () => measured({ width, height }))
          const look: SheetLook = { limits: LIMITS, enlargeEdge: 256, small, background: 'checkerboard', format: 'jpeg' }
          if (count >= 63 && small === 128) {
            expect(() => assetSheetGrid(images, look)).toThrow(RangeError)
            refused += 1
            continue
          }
          const grid = assetSheetGrid(images, look)
          expect(Math.max(grid.width, grid.height)).toBeLessThanOrEqual(LIMITS.maxEdge)
          expect(grid.width * grid.height).toBeLessThanOrEqual(LIMITS.maxPixels)
          expect(grid.small?.size).toBe(small)
          // A cell is never larger than the image, or its largest whole multiple within the enlarging side.
          const longest = Math.max(width, height)
          const largestCell = longest >= 256 ? longest : longest * Math.floor(256 / longest)
          expect(Math.max(grid.cellWidth, grid.cellHeight)).toBeLessThanOrEqual(largestCell)
        }
      }
    }
    expect(refused).toBe(14)
  })

  it('makes no cell into which the kit enlarges an image of a mixed set past its own largest whole multiple', () => {
    const look: SheetLook = { limits: LIMITS, enlargeEdge: 256, small: undefined, background: 'checkerboard', format: 'jpeg' }
    const sides = [8, 16, 30, 64, 100, 129, 200, 256, 300, 512, 1024]
    for (const first of sides) {
      for (const second of sides) {
        const square = { width: first, height: first }
        for (const sizes of [[square, { width: second, height: second }], [square, { width: second * 2, height: second }]]) {
          const grid = assetSheetGrid(sizes.map(pixels => measured(pixels)), look)
          for (const { width, height } of sizes) {
            // The kit draws a picture that fits its cell at least twice at the largest whole multiple that fits.
            const drawn = fitInto(width, height, grid.cellWidth, grid.cellHeight, true)
            const longest = Math.max(width, height)
            const largestMultiple = Math.max(1, Math.floor(256 / longest))
            expect(Math.max(drawn.width, drawn.height), JSON.stringify(sizes)).toBeLessThanOrEqual(longest * largestMultiple)
          }
        }
      }
    }
  })

  it('gives cells the images\' shape when they share one, and square cells otherwise', () => {
    const tall = (count: number, height: number): MeasuredImage[] => Array.from({ length: count }, () => measured({ width: 64, height }))
    const look: SheetLook = { limits: LIMITS, enlargeEdge: 256, small: undefined, background: 'checkerboard', format: 'jpeg' }
    const shared = assetSheetGrid(tall(4, 128), look)
    expect(shared.cellHeight).toBe(shared.cellWidth * 2)
    const mixed = assetSheetGrid([...tall(2, 128), ...tall(2, 64)], look)
    expect(mixed.cellHeight).toBe(mixed.cellWidth)
  })

  it('names a sheet after the folder that holds all of its images', () => {
    expect(commonFolder(['assets/icons/dishes/a.png', 'assets/icons/weapons/b.png'])).toBe('assets/icons')
    expect(commonFolder(['assets/icons/a.png'])).toBe('assets/icons')
    expect(commonFolder(['art/a.png', 'ui/b.png'])).toBe('')
    expect(commonFolder(['a.png'])).toBe('')
    expect(sheetStem('assets/Icons')).toBe('icons')
    expect(sheetStem('ui/UI Kit (v2)')).toBe('ui-kit-v2')
    expect(sheetStem('art/角色')).toBe('角色')
    expect(sheetStem('')).toBe('images')
    expect(sheetStem('art/***')).toBe('images')
    expect(sheetStem(`art/${'long-'.repeat(20)}`)).toBe('long-'.repeat(10).slice(0, 48).replace(/-+$/u, ''))
  })

  it('writes a new file only where nothing has the path, replacing no file and no link, and leaves no part of a file it could not write', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dsh-game-assets-sheet-write-'))
    try {
      expect(await writeNewFile(join(folder, 'a.jpg'), Buffer.from('first'))).toBe(true)
      expect(await writeNewFile(join(folder, 'a.jpg'), Buffer.from('second'))).toBe(false)
      expect(await readFile(join(folder, 'a.jpg'), 'utf8')).toBe('first')
      await symlink(join(folder, 'target.jpg'), join(folder, 'link.jpg'))
      expect(await writeNewFile(join(folder, 'link.jpg'), Buffer.from('through the link'))).toBe(false)
      await expect(readFile(join(folder, 'target.jpg'))).rejects.toThrow()
      // A disk that fills up after part of the file is written.
      const handle = await open(join(folder, 'a.jpg'), 'r')
      const prototype = Object.getPrototypeOf(handle) as FileHandle
      await handle.close()
      vi.spyOn(prototype, 'writeFile').mockImplementationOnce(async function (this: FileHandle) {
        await this.write(Buffer.from('part'))
        throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
      })
      await expect(writeNewFile(join(folder, 'b.jpg'), Buffer.from('whole'))).rejects.toThrow('ENOSPC')
      await expect(stat(join(folder, 'b.jpg'))).rejects.toThrow()
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})
