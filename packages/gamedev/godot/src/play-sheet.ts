/**
 * The image of a `godot_play` call that takes several shots: one sheet of numbered tiles without gaps, in step order,
 * with the largest tiles that keep the sheet within the image limits of the agents that receive it.
 * @module @deepseek-ai/dsh-godot/src/play-sheet
 */
import type { Buffer } from 'node:buffer'
import { drawSheet, sheetGrid, type SheetGrid } from '@deepseek-ai/dsh-game-mcp/kit'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import type sharp from 'sharp'

const requireSharp = createLazyRequire<typeof sharp>('sharp', import.meta.url)

/** The largest image that agents receive unresized: its longest side and its pixels. */
export const AGENT_IMAGE_LIMITS = { maxEdge: 1568, maxPixels: 1_150_000 } as const

/** JPEG quality of a sheet of shots. */
const SHEET_QUALITY = 90

/** The color between and around the shots, and around a shot that does not fill its tile. */
const SHEET_BACKGROUND = { r: 24, g: 24, b: 27 } as const

/**
 * The grid of a sheet of shots: the number of columns that gives the largest tile while the sheet stays within
 * {@link AGENT_IMAGE_LIMITS}, tiles of the window's aspect ratio no larger than the window, and no gaps.
 * @param count - the shots, at least 1.
 * @param windowWidth - the game window's width in pixels.
 * @param windowHeight - the game window's height in pixels.
 * @returns the grid.
 */
export function playSheetGrid(count: number, windowWidth: number, windowHeight: number): SheetGrid {
  return sheetGrid(count, windowWidth / windowHeight, AGENT_IMAGE_LIMITS, { gap: 0, maxCell: Math.max(windowWidth, windowHeight) })
}

/** A drawn sheet of shots: the JPEG file, its grid, and the shots it could not draw. */
export interface PlaySheet {
  readonly data: Buffer
  readonly grid: SheetGrid
  /** The shots, from 1, that could not be decoded, each with the decoder's message; their tiles stay empty. */
  readonly notDrawn: ReadonlyArray<{ readonly shot: number; readonly reason: string }>
}

/**
 * Draw shots as one sheet: each shot scaled to fit its tile, keeping its proportions, over a dark background, with its
 * number in the tile's top left corner, as a JPEG file at 4:4:4.
 * @param shots - PNG files of the shots, in order; at least 1.
 * @param windowWidth - the game window's width in pixels.
 * @param windowHeight - the game window's height in pixels.
 * @returns the sheet.
 */
export async function drawPlaySheet(shots: readonly Buffer[], windowWidth: number, windowHeight: number): Promise<PlaySheet> {
  const grid = playSheetGrid(shots.length, windowWidth, windowHeight)
  const cells = shots.map((image, index) => ({ image, number: index + 1 }))
  const drawn = await drawSheet(requireSharp(), cells, grid, { format: 'jpeg', quality: SHEET_QUALITY, background: SHEET_BACKGROUND })
  return { data: drawn.data, grid, notDrawn: drawn.notDrawn.map(cell => ({ shot: cell.index + 1, reason: cell.reason })) }
}
