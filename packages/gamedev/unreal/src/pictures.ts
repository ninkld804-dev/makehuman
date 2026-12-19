/**
 * The pictures of a tool call: the shots of the running game, drawn on one numbered sheet when there are several, and
 * the images that the editor's tools return.
 * @module @deepseek-ai/dsh-unreal/src/pictures
 */
import type { Buffer } from 'node:buffer'
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { drawSheet, modelSeesImages, sheetGrid, type SheetGrid } from '@deepseek-ai/dsh-game-mcp/kit'
import type { ATTACHED_IMAGE_SCHEMA } from '@deepseek-ai/dsh-game-mcp/kit'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import type { InferValue, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type sharp from 'sharp'

const requireSharp = createLazyRequire<typeof sharp>('sharp', import.meta.url)

/** An image that a result attaches. */
export type AttachedImage = InferValue<typeof ATTACHED_IMAGE_SCHEMA>

/** An image to attach. */
export interface Picture {
  readonly data: Buffer
  readonly mediaType: 'image/png' | 'image/jpeg'
  readonly name: string
  readonly width: number
  readonly height: number
}

/**
 * The content blocks of a result's images.
 * @param images - the attached images; an absent one adds nothing.
 * @returns one block for each image.
 */
export function imageBlocks(...images: ReadonlyArray<AttachedImage | undefined>): { type: 'image'; attachment: ImageAttachmentRef }[] {
  // The surface that kept the image branded its id; the result's schema holds it as a string.
  return images.flatMap(image => image === undefined ? [] : [{ type: 'image', attachment: image as ImageAttachmentRef }])
}

/** Keeps the images of one call for its result. */
export type KeepPicture = (picture: Picture) => Promise<AttachedImage>

/** How the callers of the tools receive images. */
export interface PictureSurface {
  /**
   * Get ready to keep a call's images.
   * @param exec - the call.
   * @returns how to keep them, or undefined when the caller's model takes no images.
   */
  pictures(exec: ToolRunContext): Promise<KeepPicture | undefined>
}

/** The largest image that agents receive unresized: its longest side and its pixels. */
const IMAGE_LIMITS = { maxEdge: 1568, maxPixels: 1_150_000 } as const

/** JPEG quality of a shot, from 0 to 1, and of a sheet, from 0 to 100. */
const SHOT_QUALITY = 0.92
const SHEET_QUALITY = 90

/** The color around a shot that does not fill its tile. */
const SHEET_BACKGROUND = { r: 24, g: 24, b: 27 } as const

/** A shot of the game. */
export interface Shot {
  /** The JPEG file. */
  readonly image: Buffer
  readonly width: number
  readonly height: number
}

/** A game that takes shots. */
export interface ShotSource {
  /**
   * Capture the game's picture.
   * @param maxWidth - the largest width.
   * @param signal - cancellation.
   * @param jpegQuality - quality from 0 to 1; a PNG without it.
   * @returns the image and its size.
   */
  screenshot(maxWidth: number, signal: AbortSignal, jpegQuality?: number): Promise<{
    readonly meta: { readonly width: number; readonly height: number }
    readonly image: Buffer
  }>
}

/** The tiles of a number of shots of one size, the largest that keep the sheet within what agents receive unresized. */
function shotGrid(count: number, size: { readonly width: number; readonly height: number }): SheetGrid {
  return sheetGrid(count, size.width / size.height, IMAGE_LIMITS, { gap: 0, maxCell: Math.max(size.width, size.height) })
}

/**
 * Take a shot at the size at which the agent sees it.
 * @param game - the running game.
 * @param size - the size of its picture.
 * @param count - how many shots share the image.
 * @param signal - cancellation.
 * @returns the shot.
 */
export async function takeShot(
  game: ShotSource, size: { readonly width: number; readonly height: number }, count: number, signal: AbortSignal,
): Promise<Shot> {
  const { meta, image } = await game.screenshot(Math.min(size.width, shotGrid(count, size).cellWidth), signal, SHOT_QUALITY)
  return { image, width: meta.width, height: meta.height }
}

/**
 * Attach shots: one as it is, several as numbered tiles of one sheet.
 * @param shots - the shots, at least one.
 * @param keep - keeps the image for the result.
 * @returns the attached image.
 */
export async function attachShots(shots: readonly [Shot, ...Shot[]], keep: KeepPicture): Promise<AttachedImage> {
  const [first] = shots
  if (shots.length === 1) return await keep({ data: first.image, mediaType: 'image/jpeg', name: 'unreal-game.jpg', width: first.width, height: first.height })
  const grid = shotGrid(shots.length, first)
  const cells = shots.map(({ image }, index) => ({ image, number: index + 1 }))
  const { data } = await drawSheet(requireSharp(), cells, grid, { format: 'jpeg', quality: SHEET_QUALITY, background: SHEET_BACKGROUND })
  return await keep({ data, mediaType: 'image/jpeg', name: 'unreal-shots.jpg', width: grid.width, height: grid.height })
}

/**
 * Attach an image that one of the editor's tools returned, scaled down to what agents receive unresized.
 * @param data - the image file.
 * @param name - the file name to show.
 * @param keep - keeps the image for the result.
 * @returns the attached image.
 */
export async function attachImage(data: Buffer, name: string, keep: KeepPicture): Promise<AttachedImage> {
  const image = requireSharp()(data)
  const { width, height } = await image.metadata()
  const scale = Math.min(1, IMAGE_LIMITS.maxEdge / Math.max(width, height), Math.sqrt(IMAGE_LIMITS.maxPixels / (width * height)))
  const png = await image.resize({ width: Math.max(1, Math.floor(width * scale)) }).png().toBuffer({ resolveWithObject: true })
  return await keep({ data: png.data, mediaType: 'image/png', name, width: png.info.width, height: png.info.height })
}

/**
 * The images of the Session's own tools, which become attachments that the Session's model receives.
 * @param ctx - the plugin's context, with the optional attachment and model services.
 * @returns the surface.
 */
export function sessionPictures(ctx: Context): PictureSurface {
  return {
    async pictures(exec) {
      const attachments = ctx.get('attachments')
      if (attachments === undefined || !await modelSeesImages(ctx, exec)) return undefined
      return async ({ data, mediaType, name }) => await attachments.saveImage({ data, mediaType, name })
    },
  }
}
