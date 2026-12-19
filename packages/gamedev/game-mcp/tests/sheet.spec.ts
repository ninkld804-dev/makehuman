/**
 * The numbered sheets of the kit: the grid's measured layouts and limits, where cells and their numbers go, the pixel
 * font, the checkerboard, how a picture fits its cell, and the sharp calls `drawSheet` makes, on a stand-in for sharp
 * that records them (the plugins that pass their own sharp draw real sheets in their tests); and the files that keep a
 * game project's sheets folder out of the game and out of git.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cellOrigin, cellPlacements, checkerboard, drawLabel, drawSheet, fitInto, markSheetsFolder, SHEET_GAP, sheetGrid, SHEETS_GITIGNORE,
  type RawPicture, type SheetGrid, type SheetImage, type SheetLimits, type SheetSharp,
} from '../src/kit.ts'

/** The limits of a picture an agent receives. */
const LIMITS: SheetLimits = { maxEdge: 1568, maxPixels: 1_150_000 }

/** The largest cell's sides with a given number of columns, by trying every longer side: the reference for `sheetGrid`. */
function largestCellArea(count: number, columns: number, aspect: number, gap: number): number {
  const rows = Math.ceil(count / columns)
  const stretch = Math.max(aspect, 1 / aspect)
  for (let side = LIMITS.maxEdge; side >= 1; side--) {
    const shorter = Math.max(1, Math.ceil(side / stretch - 0.5 - 1e-9))
    const [cellWidth, cellHeight] = aspect >= 1 ? [side, shorter] : [shorter, side]
    const width = gap + columns * (cellWidth + gap)
    const height = gap + rows * (cellHeight + gap)
    if (width <= LIMITS.maxEdge && height <= LIMITS.maxEdge && width * height <= LIMITS.maxPixels) return cellWidth * cellHeight
  }
  return 0
}

function withinLimits(grid: SheetGrid): boolean {
  return grid.width <= LIMITS.maxEdge && grid.height <= LIMITS.maxEdge && grid.width * grid.height <= LIMITS.maxPixels
}

describe('sheetGrid', () => {
  it('gives the measured layouts of a 1280x720 game window’s screenshots, tiles touching', () => {
    const layouts = [1, 2, 3, 4, 6, 9, 16].map((count) => {
      const grid = sheetGrid(count, 1280 / 720, LIMITS, { gap: 0, maxCell: 1280 })
      expect(withinLimits(grid)).toBe(true)
      return `${String(count)}: ${String(grid.cellWidth)}x${String(grid.cellHeight)} in ${String(grid.columns)}`
    })
    expect(layouts).toEqual([
      '1: 1280x720 in 1',
      '2: 1010x568 in 1',
      '3: 825x464 in 1',
      '4: 715x402 in 2',
      '6: 584x328 in 2',
      '9: 476x268 in 3',
      '16: 357x201 in 4',
    ])
    expect(sheetGrid(4, 1280 / 720, LIMITS, { gap: 0, maxCell: 1280 })).toEqual({
      count: 4, columns: 2, rows: 2, cellWidth: 715, cellHeight: 402, gap: 0, width: 1430, height: 804,
    })
  })

  it('stays within the limits for 1 to 64 pictures, square, wide, or tall, and no other column count gives larger cells', () => {
    for (const aspect of [1, 16 / 9, 9 / 16]) {
      for (const gap of [0, SHEET_GAP]) {
        for (let count = 1; count <= 64; count++) {
          const grid = sheetGrid(count, aspect, LIMITS, { gap })
          expect(withinLimits(grid), `${String(count)} at ${String(aspect)}`).toBe(true)
          expect(grid.columns * grid.rows).toBeGreaterThanOrEqual(count)
          expect(grid.columns * (grid.rows - 1)).toBeLessThan(count)
          let largest = 0
          for (let columns = 1; columns <= count; columns++) largest = Math.max(largest, largestCellArea(count, columns, aspect, gap))
          expect(grid.cellWidth * grid.cellHeight, `${String(count)} at ${String(aspect)}`).toBe(largest)
        }
      }
    }
  })

  it('leaves room under the cells for a small copy of every picture: 46 icons shown again at 48 pixels', () => {
    const grid = sheetGrid(46, 1, LIMITS, { small: 48 })
    expect(grid).toEqual({
      count: 46,
      columns: 7,
      rows: 7,
      cellWidth: 132,
      cellHeight: 132,
      gap: SHEET_GAP,
      width: 988,
      height: 1156,
      small: { size: 48, columns: 17, rows: 3, top: 988 },
    })
    expect(withinLimits(grid)).toBe(true)
    expect(grid.small!.top + grid.small!.rows * (48 + SHEET_GAP)).toBe(grid.height)
  })

  it('caps the cell at maxCell and the columns at maxColumns, and lays tall pictures in tall cells', () => {
    expect(sheetGrid(12, 1, LIMITS, { maxCell: 256 })).toMatchObject({
      columns: 3, rows: 4, cellWidth: 256, cellHeight: 256, width: 800, height: 1064,
    })
    expect(sheetGrid(3, 1, LIMITS, { maxColumns: 1 })).toMatchObject({ columns: 1, rows: 3, cellWidth: 512, cellHeight: 512, height: 1568 })
    expect(sheetGrid(4, 9 / 16, LIMITS, { gap: 0 })).toMatchObject({ columns: 2, cellWidth: 402, cellHeight: 715 })
  })

  it('refuses numbers out of range, and limits that not even 1-pixel cells fit', () => {
    for (const count of [0, 1.5, Number.NaN]) expect(() => sheetGrid(count, 1, LIMITS)).toThrow(RangeError)
    for (const aspect of [0, -1, Number.POSITIVE_INFINITY]) expect(() => sheetGrid(1, aspect, LIMITS)).toThrow(RangeError)
    expect(() => sheetGrid(1, 1, LIMITS, { gap: -1 })).toThrow("A sheet's gap is a whole number of pixels, not -1.")
    expect(() => sheetGrid(1, 1, LIMITS, { small: 0 })).toThrow("A sheet's small copies is a whole number from 1, not 0.")
    expect(() => sheetGrid(1, 1, LIMITS, { maxCell: 0.5 })).toThrow("A sheet's largest cell is a whole number from 1, not 0.5.")
    expect(() => sheetGrid(1, 1, LIMITS, { maxColumns: 0 })).toThrow("A sheet's most columns is a whole number from 1, not 0.")
    expect(() => sheetGrid(2, 1, { maxEdge: 20, maxPixels: 400 })).toThrow(
      '2 pictures do not fit on one sheet within 20 px a side and 400 pixels.',
    )
    expect(() => sheetGrid(1, 1, LIMITS, { small: 2000 })).toThrow(RangeError)
  })
})

describe('cellOrigin and cellPlacements', () => {
  const grid = sheetGrid(4, 1, LIMITS, { maxCell: 100 })

  it('finds the cells in reading order, a gap apart and a gap from the edges', () => {
    expect(grid).toMatchObject({ columns: 2, rows: 2, cellWidth: 100, width: 224, height: 224 })
    expect([0, 1, 2, 3].map(index => cellOrigin(grid, index))).toEqual([
      { left: 8, top: 8 }, { left: 116, top: 8 }, { left: 8, top: 116 }, { left: 116, top: 116 },
    ])
  })

  it('places the background at the corner, the picture centered, and the number in the corner over both', () => {
    const background = checkerboard(100, 100)
    const picture: RawPicture = { data: Buffer.alloc(40 * 30 * 4), width: 40, height: 30 }
    const placements = cellPlacements(grid, 3, picture, { number: 4, background })
    expect(placements.map(({ picture: drawn, left, top }) => [drawn.width, drawn.height, left, top])).toEqual([
      [100, 100, 116, 116],
      [40, 30, 146, 151],
      [18, 22, 116, 116],
    ])
    expect(placements[0]?.picture).toBe(background)
    expect(placements[2]?.picture).toEqual(drawLabel('4', 2))
  })

  it('sizes the number by the cell unless told, and leaves out what a cell lacks', () => {
    const large = sheetGrid(1, 1, LIMITS, { maxCell: 500 })
    expect(cellPlacements(large, 0, undefined, { number: 7 })).toEqual([{ picture: drawLabel('7', 4), left: 8, top: 8 }])
    expect(cellPlacements(sheetGrid(1, 1, LIMITS, { maxCell: 300 }), 0, undefined, { number: 7 })[0]?.picture).toEqual(drawLabel('7', 3))
    expect(cellPlacements(grid, 0, undefined, { number: 12, labelScale: 1 })[0]?.picture).toEqual(drawLabel('12', 1))
    expect(cellPlacements(grid, 0, undefined)).toEqual([])
  })

  it('draws a number smaller where it does not fit its cell, and cuts it to a cell too small for it even at size 1', () => {
    const strip = sheetGrid(1, 100, LIMITS, { gap: 0 })
    expect(strip).toMatchObject({ cellWidth: 1568, cellHeight: 16 })
    expect(cellPlacements(strip, 0, undefined, { number: 1 })).toEqual([{ picture: drawLabel('1', 1), left: 0, top: 0 }])
    const told = cellPlacements(sheetGrid(1, 1, LIMITS, { maxCell: 50 }), 0, undefined, { number: 12, labelScale: 4 })
    expect(told[0]?.picture).toEqual(drawLabel('12', 3))

    const tiles = sheetGrid(3, 1, LIMITS, { gap: 0, maxCell: 8 })
    expect(tiles).toMatchObject({ columns: 1, rows: 3, cellWidth: 8, cellHeight: 8, width: 8, height: 24 })
    const [cut] = cellPlacements(tiles, 2, undefined, { number: 3 })
    expect(cut).toMatchObject({ left: 0, top: 16, picture: { width: 8, height: 8 } })
    /** The top-left 8x8 pixels of a picture. */
    const corner = (picture: RawPicture): number[][] => Array.from({ length: 64 }, (_, pixel) => {
      const offset = (Math.floor(pixel / 8) * picture.width + (pixel % 8)) * 4
      return [...picture.data.subarray(offset, offset + 4)]
    })
    expect(corner(cut!.picture)).toEqual(corner(drawLabel('3', 1)))
  })

  it('keeps every placement within its cell, whatever the grid and the number', () => {
    const grids = [
      sheetGrid(1, 100, LIMITS, { gap: 0 }),
      sheetGrid(1, 200, LIMITS),
      sheetGrid(3, 1, LIMITS, { gap: 0, maxCell: 8 }),
      sheetGrid(12, 1, LIMITS, { gap: 0, maxCell: 16 }),
      sheetGrid(150, 1, LIMITS, { gap: 0, maxCell: 16 }),
      sheetGrid(46, 1, LIMITS, { small: 48 }),
      sheetGrid(16, 1280 / 720, LIMITS, { gap: 0, maxCell: 1280 }),
    ]
    for (const each of grids) {
      const background = checkerboard(each.cellWidth, each.cellHeight)
      const fit = fitInto(4000, 3000, each.cellWidth, each.cellHeight, false)
      const photo: RawPicture = { data: Buffer.alloc(fit.width * fit.height * 4), width: fit.width, height: fit.height }
      for (let index = 0; index < each.count; index++) {
        const origin = cellOrigin(each, index)
        const [right, bottom] = [origin.left + each.cellWidth, origin.top + each.cellHeight]
        for (const { picture, left, top } of cellPlacements(each, index, photo, { number: index + 1, background })) {
          const where = `cell ${String(index)} of ${String(each.count)} at ${String(each.cellWidth)}x${String(each.cellHeight)}`
          expect(left >= origin.left && top >= origin.top, where).toBe(true)
          expect(left + picture.width <= right && top + picture.height <= bottom, where).toBe(true)
        }
      }
    }
  })
})

describe('drawLabel', () => {
  /** The rows of a label at scale 1 as text, `#` for a white pixel, without the padding. */
  function rowsOf(label: RawPicture): string[] {
    const rows: string[] = []
    for (let y = 2; y < label.height - 2; y++) {
      let row = ''
      for (let x = 2; x < label.width - 2; x++) row += label.data[(y * label.width + x) * 4] === 255 ? '#' : ' '
      rows.push(row)
    }
    return rows
  }

  it('draws every digit, each its own, white on a dark box', () => {
    const digits = '0123456789'.split('').map(digit => rowsOf(drawLabel(digit, 1)).join('\n'))
    expect(new Set(digits).size).toBe(10)
    expect(rowsOf(drawLabel('8', 1))).toEqual([' ### ', '#   #', '#   #', ' ### ', '#   #', '#   #', ' ### '])
    expect(rowsOf(drawLabel('10', 1))).toEqual([
      '  #    ### ', ' ##   #   #', '  #   #  ##', '  #   # # #', '  #   ##  #', '  #   #   #', ' ###   ### ',
    ])
    const label = drawLabel('3', 1)
    expect([label.width, label.height]).toEqual([9, 11])
    expect([...label.data.subarray(0, 4)]).toEqual([17, 17, 20, 224])
  })

  it('scales its pixels and skips characters it has no glyph for', () => {
    const label = drawLabel('42', 3)
    expect([label.width, label.height]).toEqual([(2 * 6 - 1) * 3 + 12, 7 * 3 + 12])
    expect(drawLabel('4?2', 3)).toEqual(label)
    expect([drawLabel('?', 1).width, drawLabel('?', 1).height]).toEqual([5, 11])
  })
})

describe('checkerboard and fitInto', () => {
  it('draws 8-pixel squares of two grays', () => {
    const board = checkerboard(16, 16)
    const shade = (x: number, y: number): number[] => [...board.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)]
    expect([shade(0, 0), shade(7, 7), shade(8, 0), shade(0, 8), shade(8, 8)]).toEqual([
      [58, 58, 58, 255], [58, 58, 58, 255], [44, 44, 44, 255], [44, 44, 44, 255], [58, 58, 58, 255],
    ])
  })

  it('enlarges by whole multiples only when asked and when it fits twice, and otherwise only shrinks to fit', () => {
    expect(fitInto(16, 16, 100, 100, true)).toEqual({ width: 96, height: 96, nearest: true })
    expect(fitInto(16, 16, 100, 100, false)).toEqual({ width: 16, height: 16, nearest: false })
    expect(fitInto(60, 60, 100, 100, true)).toEqual({ width: 60, height: 60, nearest: false })
    expect(fitInto(400, 200, 100, 100, true)).toEqual({ width: 100, height: 50, nearest: false })
    expect(fitInto(1000, 1, 10, 10, false)).toEqual({ width: 10, height: 1, nearest: false })
  })
})

/** What the stand-in for sharp saw: each call in order, and the pictures composited onto the sheet. */
interface SharpRecord {
  readonly calls: string[]
  readonly composited: Array<{
    readonly input: Buffer
    readonly width: number
    readonly height: number
    readonly left: number
    readonly top: number
  }>
}

/**
 * A stand-in for sharp that records the calls `drawSheet` makes. An image file is the text `<width>x<height>`; other
 * bytes fail to decode with a two-line message, and the text `throw` throws a string. As sharp does, it refuses to
 * composite a picture wider or taller than the image under it.
 */
function fakeSharp(): SharpRecord & { readonly sharp: SheetSharp } {
  const record: SharpRecord = { calls: [], composited: [] }
  const image = (name: string, size: { width: number; height: number }): SheetImage => {
    const self: SheetImage = {
      metadata: async () => ({ autoOrient: { ...size } }),
      autoOrient: () => { record.calls.push(`${name}.autoOrient`); return self },
      ensureAlpha: () => { record.calls.push(`${name}.ensureAlpha`); return self },
      resize: (width, height, options) => {
        record.calls.push(`${name}.resize ${String(width)}x${String(height)}${options.kernel === undefined ? '' : ` ${options.kernel}`}`)
        size = { width, height }
        return self
      },
      composite: (images) => {
        record.calls.push(`${name}.composite ${String(images.length)}`)
        if (images.some(({ raw }) => raw.width > size.width || raw.height > size.height)) {
          throw new Error('Image to composite must have same dimensions or smaller')
        }
        record.composited.push(...images.map(({ input, raw, left, top }) => ({ input, width: raw.width, height: raw.height, left, top })))
        return self
      },
      jpeg: (options) => { record.calls.push(`${name}.jpeg ${JSON.stringify(options)}`); return self },
      png: (options) => { record.calls.push(`${name}.png ${JSON.stringify(options)}`); return self },
      raw: () => { record.calls.push(`${name}.raw`); return self },
      toBuffer: async () => ({ data: Buffer.alloc(size.width * size.height * 4, name.length), info: { ...size } }),
    }
    return self
  }
  const sharp: SheetSharp = (
    input: Buffer | { readonly create: { readonly width: number; readonly height: number; readonly background: object } },
    options?: { readonly limitInputPixels?: number; readonly raw?: { readonly width: number; readonly height: number } },
  ): SheetImage => {
    if (!Buffer.isBuffer(input)) {
      record.calls.push(`create ${String(input.create.width)}x${String(input.create.height)} ${JSON.stringify(input.create.background)}`)
      return image('sheet', input.create)
    }
    if (options?.raw !== undefined) {
      record.calls.push(`raw ${String(options.raw.width)}x${String(options.raw.height)}`)
      return image('pixels', options.raw)
    }
    const text = input.toString()
    record.calls.push(`file ${text} limit ${String(options?.limitInputPixels)}`)
    if (text === 'throw') throw 'not a picture'
    const match = /^(\d+)x(\d+)$/u.exec(text)
    if (match === null) throw new Error('Input buffer contains unsupported image format\nvips: unknown header')
    return image('file', { width: Number(match[1]), height: Number(match[2]) })
  }
  return { ...record, sharp }
}

describe('drawSheet', () => {
  const file = (width: number, height: number): Buffer => Buffer.from(`${String(width)}x${String(height)}`)

  it('decodes each image at its cell size, centers it over a checkerboard with its number, and encodes a JPEG', async () => {
    const grid = sheetGrid(4, 1, LIMITS, { maxCell: 100 })
    const raw: RawPicture = { data: Buffer.alloc(50 * 50 * 4, 9), width: 50, height: 50 }
    const fake = fakeSharp()
    const sheet = await drawSheet(fake.sharp, [
      { image: file(300, 150), number: 1 },
      { image: raw, number: 2 },
      { image: Buffer.from('<html>'), number: 3 },
      { number: 4 },
    ], grid)
    expect(fake.calls).toEqual([
      'file 300x150 limit 144000000',
      'file.autoOrient',
      'file.ensureAlpha',
      'file.resize 100x50',
      'file.raw',
      'file <html> limit 144000000',
      'create 224x224 {"r":24,"g":24,"b":27,"alpha":1}',
      'sheet.composite 10',
      'sheet.jpeg {"quality":88,"chromaSubsampling":"4:4:4","mozjpeg":true}',
    ])
    expect(fake.composited.map(({ width, height, left, top }) => [width, height, left, top])).toEqual([
      [100, 100, 8, 8], [100, 50, 8, 33], [18, 22, 8, 8],
      [100, 100, 116, 8], [50, 50, 141, 33], [18, 22, 116, 8],
      [100, 100, 8, 116], [18, 22, 8, 116],
      [100, 100, 116, 116], [18, 22, 116, 116],
    ])
    expect(fake.composited[0]?.input).toEqual(checkerboard(100, 100).data)
    expect(fake.composited[4]?.input).toBe(raw.data)
    expect(fake.composited[5]?.input).toEqual(drawLabel('2', 2).data)
    expect(sheet).toMatchObject({
      width: 224,
      height: 224,
      notDrawn: [{ index: 2, reason: 'Input buffer contains unsupported image format' }],
    })
  })

  it('draws small copies under the cells, on a color, as a PNG, enlarging small pixel art by whole multiples when asked', async () => {
    const grid = sheetGrid(2, 1, LIMITS, { maxCell: 64, small: 16 })
    expect(grid).toMatchObject({ columns: 1, rows: 2, width: 80, height: 176, small: { size: 16, columns: 3, rows: 1, top: 152 } })
    const fake = fakeSharp()
    const sheet = await drawSheet(fake.sharp, [
      { image: file(16, 16) },
      { image: { data: Buffer.alloc(8 * 4 * 4), width: 8, height: 4 } },
    ], grid, { format: 'png', background: { r: 10, g: 20, b: 30 }, enlargeSmall: true })
    expect(fake.calls).toEqual([
      'file 16x16 limit 144000000', 'file.autoOrient', 'file.ensureAlpha', 'file.resize 64x64 nearest', 'file.raw',
      'file 16x16 limit 144000000', 'file.autoOrient', 'file.ensureAlpha', 'file.raw',
      'raw 8x4', 'pixels.resize 64x32 nearest', 'pixels.raw',
      'raw 8x4', 'pixels.resize 16x8 nearest', 'pixels.raw',
      'create 80x176 {"r":24,"g":24,"b":27,"alpha":1}',
      'sheet.composite 8',
      'sheet.png {"compressionLevel":9}',
    ])
    expect(fake.composited.map(({ width, height, left, top }) => [width, height, left, top])).toEqual([
      [64, 64, 8, 8], [64, 64, 8, 8], [16, 16, 8, 152], [16, 16, 8, 152],
      [64, 64, 8, 80], [64, 32, 8, 96], [16, 16, 32, 152], [16, 8, 32, 156],
    ])
    expect([...fake.composited[0]!.input.subarray(0, 8)]).toEqual([10, 20, 30, 255, 10, 20, 30, 255])
    expect(sheet).toMatchObject({ width: 80, height: 176, notDrawn: [] })
  })

  it('draws grids whose cells are smaller than their numbers: a wide strip with tiles touching, and 8-pixel tiles', async () => {
    for (const [grid, size] of [
      [sheetGrid(1, 100, LIMITS, { gap: 0 }), [1600, 16]],
      [sheetGrid(3, 1, LIMITS, { gap: 0, maxCell: 8 }), [8, 8]],
    ] as const) {
      const fake = fakeSharp()
      const cells = Array.from({ length: grid.count }, (_, index) => ({ image: file(size[0], size[1]), number: index + 1 }))
      const sheet = await drawSheet(fake.sharp, cells, grid, { format: 'png' })
      expect(sheet).toMatchObject({ width: grid.width, height: grid.height, notDrawn: [] })
      expect(fake.composited.every(({ width, height, left, top }) => left + width <= grid.width && top + height <= grid.height)).toBe(true)
    }
  })

  it('takes a JPEG quality, reads a thrown value that is not an Error, and refuses more cells than the grid holds', async () => {
    const grid = sheetGrid(1, 1, LIMITS, { maxCell: 32 })
    const fake = fakeSharp()
    const sheet = await drawSheet(fake.sharp, [{ image: Buffer.from('throw'), number: 1 }], grid, { quality: 70 })
    expect(sheet.notDrawn).toEqual([{ index: 0, reason: 'not a picture' }])
    expect(fake.calls.at(-1)).toBe('sheet.jpeg {"quality":70,"chromaSubsampling":"4:4:4","mozjpeg":true}')
    await expect(drawSheet(fake.sharp, [{}, {}], grid)).rejects.toThrow(new RangeError('2 cells do not fit in a grid of 1.'))
  })
})

describe('markSheetsFolder', () => {
  it('gives the folder an empty .gdignore and a .gitignore of every picture the tools draw there, and keeps files it holds', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-sheets-'))
    try {
      await markSheetsFolder(folder)
      expect((await readdir(folder)).sort()).toEqual(['.gdignore', '.gitignore'])
      expect(await readFile(join(folder, '.gdignore'), 'utf8')).toBe('')
      expect(await readFile(join(folder, '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)
      // Image sets draw JPEGs, Blender draws PNG sheets, and a stopped sheet run leaves its PNG work file.
      expect(SHEETS_GITIGNORE.split('\n').filter(line => line !== '' && !line.startsWith('#'))).toEqual(['*.jpg', '*.png'])
      await writeFile(join(folder, '.gitignore'), '# mine\n')
      await markSheetsFolder(folder)
      expect(await readFile(join(folder, '.gitignore'), 'utf8')).toBe('# mine\n')
      await expect(markSheetsFolder(join(folder, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})
