/** The sheet of a godot_play call's shots: its grid within the image limits of agents, and the drawn JPEG file. */
import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { AGENT_IMAGE_LIMITS, drawPlaySheet, playSheetGrid } from '../src/play-sheet.ts'

const WINDOWS = [[1280, 720], [1920, 1080], [720, 1280], [640, 360], [3840, 2160], [64, 36]] as const

/**
 * A PNG file of one color.
 * @param width - its width.
 * @param height - its height.
 * @param color - its red, green, and blue.
 * @returns the file's bytes.
 */
async function solid(width: number, height: number, [r, g, b]: readonly [number, number, number]): Promise<Buffer> {
  return await sharp({ create: { width, height, channels: 3, background: { r, g, b } } }).png().toBuffer()
}

describe('playSheetGrid', () => {
  it('gives the tile widths that the godot_play description names for a 1280x720 window', () => {
    expect(playSheetGrid(1, 1280, 720)).toMatchObject({ columns: 1, rows: 1, cellWidth: 1280, cellHeight: 720, gap: 0 })
    const widths = Object.fromEntries([2, 3, 4, 6, 9, 16].map(count => [count, playSheetGrid(count, 1280, 720).cellWidth]))
    expect(widths).toEqual({ 2: 1010, 3: 825, 4: 715, 6: 584, 9: 476, 16: 357 })
  })

  it('keeps the sheet of 1 to 16 shots within the limits, with touching tiles no larger than the window', () => {
    for (const [width, height] of WINDOWS) {
      for (let count = 1; count <= 16; count++) {
        const grid = playSheetGrid(count, width, height)
        const name = `${count} shots of ${width}x${height}`
        expect(grid.columns * grid.rows, name).toBeGreaterThanOrEqual(count)
        expect(Math.max(grid.width, grid.height), name).toBeLessThanOrEqual(AGENT_IMAGE_LIMITS.maxEdge)
        expect(grid.width * grid.height, name).toBeLessThanOrEqual(AGENT_IMAGE_LIMITS.maxPixels)
        expect(grid.cellWidth, name).toBeLessThanOrEqual(width)
        expect(grid.cellHeight, name).toBeLessThanOrEqual(height)
        expect([grid.width, grid.height], name).toEqual([grid.columns * grid.cellWidth, grid.rows * grid.cellHeight])
      }
    }
    // A small window's shots keep its size until the sheet runs out of room.
    expect(playSheetGrid(4, 640, 360)).toMatchObject({ columns: 1, rows: 4, cellWidth: 640, cellHeight: 360 })
    expect(playSheetGrid(5, 640, 360)).toMatchObject({ columns: 2, rows: 3, cellWidth: 584, cellHeight: 328 })
  })
})

describe('drawPlaySheet', () => {
  it('draws the shots as tiles in step order, fits a region into its tile, and leaves the tile of a shot it cannot decode empty', async () => {
    const red = [220, 30, 30] as const
    const blue = [30, 30, 220] as const
    const shots = [await solid(64, 36, red), await solid(16, 36, blue), Buffer.from('not a png')]
    const sheet = await drawPlaySheet(shots, 64, 36)
    expect(sheet.grid).toMatchObject({ count: 3, columns: 1, rows: 3, cellWidth: 64, cellHeight: 36, width: 64, height: 108 })
    expect(sheet.notDrawn).toEqual([{ shot: 3, reason: expect.any(String) as string }])
    const image = sharp(sheet.data)
    expect(await image.metadata()).toMatchObject({ format: 'jpeg', width: 64, height: 108 })
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number): number[] => {
      const offset = (y * info.width + x) * info.channels
      return [...data.subarray(offset, offset + 3)]
    }
    const near = (pixel: readonly number[], color: readonly number[]): boolean =>
      pixel.every((value, index) => Math.abs(value - (color[index] ?? 0)) <= 24)
    const dark = [24, 24, 27]
    // Points away from the numbers in the tiles' top left corners.
    expect(near(at(56, 30), red), String(at(56, 30))).toBe(true)
    // The second shot, a narrow region, is centered in its tile at its own proportions.
    expect(near(at(32, 66), blue), String(at(32, 66))).toBe(true)
    expect(near(at(56, 66), dark), String(at(56, 66))).toBe(true)
    expect(near(at(56, 102), dark), String(at(56, 102))).toBe(true)
  })
})
