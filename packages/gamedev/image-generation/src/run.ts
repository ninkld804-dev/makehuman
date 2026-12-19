/**
 * Making what one `image_generate` call asks for: every path taken before the first request, one request per image
 * through the set runner of `@deepseek-ai/dsh-game-mcp/kit` (as many at once as the plugin's limiter allows across all
 * of its calls, busy answers waited out, failures sorted by what they mean), each image fitted or cropped to its size
 * and saved as it arrives, the image as generated kept in the data folder when the tool changed it, an image paid for but
 * not saved kept there too, and the numbered picture of a set or the preview of a single image drawn at the end. A
 * cancelled call ends with its cancellation and keeps the files it saved; a call that made no image ends with an
 * {@link ImageGenerationError} that says why.
 * @module @deepseek-ai/dsh-image-generation/src/run
 */
import { writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  markSheetsFolder, runSet, writeWhole, type DrawnSheet, type NotStartedReason, type RawPicture, type SetFailure, type SetLimiter,
  type SetOutcome, type SheetGrid,
} from '@deepseek-ai/dsh-game-mcp/kit'
import { classifyFailure, ImageRequestError, MAYBE_CHARGED, type ImageApi } from './api.ts'
import { defaultMargin, findArt, type Side } from './art.ts'
import type { ImageDataFolder } from './data.ts'
import { codeOf, IMAGE_ERROR, imageError, ImageGenerationError, type ImageErrorCode } from './errors.ts'
import {
  coverCrop, encodeForSaving, fitArt, fitWithin, MATCH_IMAGE_BYTES, rgbaPixels, thumbnail, type SavedImage,
} from './files.ts'
import { drawPreview, drawSetPicture } from './picture.ts'
import { releaseAll, reserveNumbered, reservePath, type Reservation } from './reserve.ts'
import { unmadeLines, type ImageValue, type SetItemValue } from './result.ts'
import type { CallSpec, ItemSpec } from './spec.ts'
import type { GeneratedImage, ImageFormat, SentImage } from './types.ts'

/**
 * Time a call keeps at its end to save the files and draw the picture: no image starts later than the call's time limit
 * less this and a generation's, and no download runs past the call's time limit less this.
 */
export const FINISH_MARGIN_MS = 30_000

/** The code of the end of the time a call keeps for its images to arrive. */
const CALL_TIME = 'IMAGE_CALL_TIME'

/** The note of an image asked to be transparent that came back without a transparent pixel. */
const NOT_TRANSPARENT = 'the image came back without a transparent background, so it was saved as generated. Make it again.'

/** The note of an image asked to be transparent that came back with nothing on it. */
const NO_ART = 'the image came back transparent everywhere, so it was saved as generated. Make it again.'

/** The extension of the file of an image as generated, by its type. */
const EXTENSIONS = { png: 'png', jpeg: 'jpg', webp: 'webp' } as const

/** The reasons an item of a call that goes on did not start: every reason of the runner but the call's cancellation. */
type NotStarted = Exclude<NotStartedReason, 'cancelled'>

/** What became of one item of a call that its cancellation did not end. */
type ItemOutcome =
  | Exclude<SetOutcome<MadeImage>, { readonly status: 'not_started' }>
  | { readonly status: 'not_started'; readonly reason: NotStarted }

/** Why a single image did not start, by the runner's reason. */
const SINGLE_NOT_STARTED = {
  busy: 'The image service stayed busy, so no image was made. Wait a minute, then try again.',
  time: 'The call ran out of time before the image could start. Try again.',
  stopped: 'The image was not made.',
} as const satisfies Record<NotStarted, string>

/** The code of a call that made no image because its items did not start, by the runner's reason. */
const NOT_STARTED_CODES = {
  busy: IMAGE_ERROR.busy,
  time: IMAGE_ERROR.notMade,
  stopped: IMAGE_ERROR.notMade,
} as const satisfies Record<NotStarted, ImageErrorCode>

/** What running a call needs from the plugin. */
export interface RunHost {
  /** The WASD Engine image API. */
  readonly api: ImageApi
  /** The plugin's limit on generations at once, shared by all of its calls. */
  readonly limiter: SetLimiter
  /** Time limit of one generation. */
  readonly generationTimeoutMs: number
  /** Time limit of one call. */
  readonly batchTimeoutMs: number
  /** Busy answers one image may meet before its set ends. */
  readonly busyRetries: number
  /** Most time one call waits on busy answers. */
  readonly busyWaitMs: number
  /** Longest side of a single image's preview. */
  readonly previewEdge: number
  /** The plugin's data folder. */
  readonly data: ImageDataFolder
}

/** When a call started. */
export interface CallClock {
  /** `performance.now()` at the start. */
  readonly started: number
  /** The time of day at the start, which names the folder of the images as generated. */
  readonly at: Date
}

/** The paths a call holds while it runs. */
export interface CallReservations {
  /** One for each item, in item order. */
  readonly items: readonly Reservation[]
  /** The picture of a set. */
  readonly sheet: Reservation | undefined
}

/** A picture that a result shows the caller: the picture of a set, or the preview of a single image. */
export interface ShownImage {
  readonly data: Buffer
  readonly mediaType: 'image/jpeg'
  readonly width: number
  readonly height: number
  /** A name for the image, such as the picture's file name. */
  readonly name: string
}

/** What a call made. */
export interface MadeCall {
  /** The call's value, without the stored picture. */
  readonly value: ImageValue
  /** The picture to show the caller, when one was drawn. */
  readonly image: ShownImage | undefined
}

/** An image that was made, and so paid for, but could not be saved. */
class SaveFailure extends Error {
  override name = 'SaveFailure'
  /**
   * @param detail - why it could not be saved.
   * @param options - the error that stopped the save.
   */
  constructor(readonly detail: string, options: ErrorOptions) {
    super(`the image was made but could not be saved: ${detail}`, options)
  }
}

/** Text that ends as a sentence: with its own final stop, else a period. */
function sentence(text: string): string {
  return /[.!?]$/u.test(text) ? text : `${text}.`
}

/**
 * The outcomes of a run of a call that goes on.
 * @param outcomes - the runner's outcomes.
 * @param signal - the call's signal.
 * @returns the outcomes.
 * @throws the call's cancellation once it is cancelled, the only time the runner ends an item `cancelled`.
 */
function going(outcomes: ReadonlyArray<SetOutcome<MadeImage>>, signal: AbortSignal): ItemOutcome[] {
  signal.throwIfAborted()
  return outcomes.map((outcome): ItemOutcome => {
    if (outcome.status !== 'not_started') return outcome
    const { reason } = outcome
    if (reason === 'cancelled') throw new TypeError('An image of a call that goes on was not started for its cancellation.')
    return { status: 'not_started', reason }
  })
}

/** One image made and saved. */
interface MadeImage {
  readonly width: number
  readonly height: number
  readonly bytes: number
  /** The saved file's bytes, kept only for a single image's preview. */
  readonly data: Buffer | undefined
  /** The size of the image as generated. */
  readonly generated: { readonly width: number; readonly height: number }
  /** Whether the image was saved as generated in place of the transparent background and size its item asked for. */
  readonly asGenerated: boolean
  readonly note: string | undefined
  /** Absolute path of the image as generated, when the tool changed the image and could keep it. */
  readonly raw: string | undefined
  /** Its pixels for its cell in the picture of a set. */
  readonly thumb: RawPicture | undefined
}

/** A saved image, whether it was saved as generated in place of what its item asked for, and what to check in it. */
interface FinishedImage {
  readonly saved: SavedImage
  readonly asGenerated: boolean
  readonly note: string | undefined
}

/**
 * Take every path a call writes before any image is paid for: each item's file, then a set's picture, a new numbered
 * file unless the call named one.
 * @param spec - the call's set.
 * @returns the reservations, which {@link makeImages} gives up.
 * @throws Error when a path was taken meanwhile or cannot be made; every path taken is given up first.
 */
export async function reserveCall(spec: CallSpec): Promise<CallReservations> {
  const taken: Reservation[] = []
  try {
    for (const item of spec.items) taken.push(await reservePath(item.path, item.listed, spec.replace))
    const { sheet } = spec
    if (sheet === undefined) return { items: taken, sheet: undefined }
    const picture = sheet.path === undefined
      ? await reserveNumbered(sheet.folder, sheet.name)
      : await reservePath(sheet.path, sheet.named ?? sheet.path, false)
    return { items: taken, sheet: picture }
  } catch (error) {
    await releaseAll(taken)
    throw error
  }
}

/** Words joined with commas and a final "and". */
function joinAnd(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`
}

/** The note of art that runs into sides of the image, or undefined when it runs into none. */
function cutOffNote(sides: readonly Side[]): string | undefined {
  if (sides.length === 0) return undefined
  return `the art is cut off at the ${joinAnd(sides)} ${sides.length === 1 ? 'edge' : 'edges'} of the generated image.`
}

/**
 * An image as its item asks to save it: on its transparent background with its art fitted to its size, cropped and
 * scaled to its size, or in its file type. An image asked to be transparent that came back without a transparent pixel,
 * or with nothing on it, is saved as generated, with a note that says so.
 * @param item - the item.
 * @param image - the image as generated.
 * @returns the file, whether it was saved as generated in place of what the item asked for, and its note.
 */
async function finishImage(item: ItemSpec, image: GeneratedImage): Promise<FinishedImage> {
  const { frame } = item
  if (item.transparent) {
    const pixels = await rgbaPixels(image)
    const art = findArt(pixels)
    if (!art.transparent) return { saved: await encodeForSaving(image, item.format), asGenerated: true, note: NOT_TRANSPARENT }
    if (art.box === undefined) return { saved: await encodeForSaving(image, item.format), asGenerated: true, note: NO_ART }
    const note = cutOffNote(art.cutOff)
    if (frame === undefined) return { saved: await encodeForSaving(image, item.format), asGenerated: false, note }
    const margin = frame.margin ?? defaultMargin(frame.width, frame.height, art.fill)
    return { saved: await fitArt(pixels, art.box, frame.width, frame.height, margin, item.format), asGenerated: false, note }
  }
  if (frame !== undefined) {
    return { saved: await coverCrop(image, frame.width, frame.height, item.format), asGenerated: false, note: undefined }
  }
  return { saved: await encodeForSaving(image, item.format), asGenerated: false, note: undefined }
}

/**
 * Generate one image, which the API answers within the generation's time limit and which downloads by `end`.
 * @param end - the `performance.now()` by which the image has arrived: the call's time limit less the time it keeps to
 * save the files.
 * @throws {@link SaveFailure} when the API answered with the image, which it charged, but the image did not arrive
 * whole, also when `end` cut its download off; ImageRequestError of kind `timeout` when `end` came before the API
 * answered, which the API may still have made and charged; the call's cancellation once the call is cancelled; the
 * API's errors otherwise, its `timeout` among them.
 */
async function generate(
  host: RunHost, item: ItemSpec, images: readonly SentImage[], signal: AbortSignal, end: number,
): Promise<GeneratedImage> {
  const limit = deadline(signal, Math.max(1, end - performance.now()), CALL_TIME)
  try {
    return await host.api.generate({
      prompt: item.prompt, images, aspectRatio: item.aspectRatio, size: item.size, transparent: item.transparent,
    }, limit.signal)
  } catch (error) {
    // A cancelled call ends with its cancellation, also while an image was arriving.
    signal.throwIfAborted()
    if (error instanceof ImageRequestError) {
      if (error.kind === 'lost') throw new SaveFailure('its download broke off', { cause: error })
      throw error
    }
    if (timeoutOf(limit.signal, CALL_TIME) === undefined) throw error
    throw new ImageRequestError(`The call ran out of time before Nano Banana answered. ${MAYBE_CHARGED}`, undefined, { kind: 'timeout' })
  } finally {
    limit[Symbol.dispose]()
  }
}

/** The size the pixels of each image of a set are kept at for the picture: its cell's, or its small copy's when larger. */
function thumbnailBox(grid: SheetGrid): { readonly width: number; readonly height: number } {
  const small = grid.small?.size ?? 0
  return { width: Math.max(grid.cellWidth, small), height: Math.max(grid.cellHeight, small) }
}

/**
 * Run a call's set: one request per image in item order, each image saved when it arrives; with `match_first`, the
 * first image alone, then the others with it. Every path the call did not write is given up at the end.
 * @param spec - the call's set.
 * @param reservations - the call's paths, from {@link reserveCall}.
 * @param host - the plugin's API, limiter, limits, and data folder.
 * @param exec - the call, whose signal cancels the requests in flight.
 * @param clock - when the call started.
 * @param preview - whether to draw a single image's preview.
 * @returns the value and the picture to show.
 * @throws the call's cancellation once it is cancelled; a `HarnessError` that says why when no image was made: an
 * {@link ImageRequestError} for a single image the API refused, else an {@link ImageGenerationError}.
 */
export async function makeImages(
  spec: CallSpec, reservations: CallReservations, host: RunHost, exec: ToolRunContext, clock: CallClock, preview: boolean,
): Promise<MadeCall> {
  try {
    return await new CallRun(spec, reservations, host, exec, clock).run(preview)
  } finally {
    // A written file is no longer the empty file of its reservation, so this removes only the paths not written.
    await releaseAll([...reservations.items, ...reservations.sheet === undefined ? [] : [reservations.sheet]])
  }
}

/** One call's run: its requests, the files it saves, and its value. */
class CallRun {
  /** What the last failed attempt at each item threw. */
  readonly #errors = new Map<ItemSpec, unknown>()
  /** The grid of a set's picture, or undefined for a single image. */
  readonly #grid: SheetGrid | undefined
  /** This call's folder of images as generated, made at the first one. */
  #rawFolder: Promise<string> | undefined
  /** The first image of a `match_first` set, as it is sent with the others. */
  #first: SentImage | undefined

  /**
   * @param spec - the call's set.
   * @param reservations - the call's paths.
   * @param host - the plugin's API, limiter, limits, and data folder.
   * @param exec - the call.
   * @param clock - when the call started.
   */
  constructor(
    private readonly spec: CallSpec,
    private readonly reservations: CallReservations,
    private readonly host: RunHost,
    private readonly exec: ToolRunContext,
    private readonly clock: CallClock,
  ) {
    this.#grid = spec.sheet?.grid
  }

  /**
   * Make every image and build the value.
   * @param preview - whether to draw a single image's preview.
   * @returns the value and the picture to show.
   * @throws the call's cancellation once it is cancelled; a `HarnessError` when no image was made.
   */
  async run(preview: boolean): Promise<MadeCall> {
    const { spec, host, exec } = this
    const [head, ...rest] = spec.items
    let outcomes: ItemOutcome[]
    let waits: { readonly count: number; readonly seconds: number }
    if (spec.matchFirst && head !== undefined && rest.length > 0) {
      const first = await runSet([head], this.#make, this.#options(host.busyWaitMs))
      const [outcome] = going(first.outcomes, exec.signal)
      if (outcome?.status !== 'made') throw this.#firstNotMade(head, outcome)
      const later = await runSet(rest, this.#make, this.#options(Math.max(0, host.busyWaitMs - first.waits.seconds * 1000)))
      outcomes = [outcome, ...going(later.outcomes, exec.signal)]
      waits = { count: first.waits.count + later.waits.count, seconds: first.waits.seconds + later.waits.seconds }
    } else {
      const run = await runSet(spec.items, this.#make, this.#options(host.busyWaitMs))
      outcomes = going(run.outcomes, exec.signal)
      waits = run.waits
    }
    const called = waits.count === 0 ? {} : { waits: { count: waits.count, seconds: Math.round(waits.seconds * 10) / 10 } }
    return spec.form === 'single' ? await this.#single(outcomes, called, preview) : await this.#set(outcomes, called)
  }

  /** The runner's options for one run, with the busy waiting the call has left. */
  #options(busyWaitMs: number) {
    return {
      limiter: this.host.limiter,
      classify: (error: unknown, item: ItemSpec): SetFailure => {
        this.#errors.set(item, error)
        return classifyFailure(error)
      },
      busyRetries: this.host.busyRetries,
      busyWaitMs,
      deadline: this.clock.started + this.host.batchTimeoutMs - this.host.generationTimeoutMs - FINISH_MARGIN_MS,
      signal: this.exec.signal,
    }
  }

  /** Make, save, and keep one image; the runner calls it for each attempt. */
  readonly #make = async (item: ItemSpec, _index: number, signal: AbortSignal): Promise<MadeImage> => {
    const { spec, host, clock } = this
    const own = item.images.flatMap(path => spec.sent.get(path) ?? [])
    const images = this.#first !== undefined && item.index > 0 ? [this.#first, ...own] : own
    const generated = await generate(host, item, images, signal, clock.started + host.batchTimeoutMs - FINISH_MARGIN_MS)
    let finished: FinishedImage | undefined
    try {
      finished = await finishImage(item, generated)
      if (spec.matchFirst && item.index === 0) this.#first = await fitWithin(generated.data, MATCH_IMAGE_BYTES)
      await writeWhole(item.path, finished.saved.data)
    } catch (error) {
      // The image is paid for: the file it was to be, else the image as generated, stays in the data folder.
      const kept = finished === undefined
        ? await this.#keep(item, generated.data, generated.format)
        : await this.#keep(item, finished.saved.data, item.format)
      const why = error instanceof Error ? error.message : String(error)
      throw new SaveFailure(kept === undefined ? why : `${why}; it is kept ${String(host.data.keepDays)} days at ${kept}`, { cause: error })
    }
    const { saved } = finished
    return {
      width: saved.width,
      height: saved.height,
      bytes: saved.data.byteLength,
      data: spec.form === 'single' ? saved.data : undefined,
      generated: { width: generated.width, height: generated.height },
      asGenerated: finished.asGenerated,
      note: finished.note,
      raw: item.frame !== undefined && !finished.asGenerated ? await this.#keep(item, generated.data, generated.format) : undefined,
      thumb: this.#grid === undefined ? undefined : await this.#thumbnail(saved.data, this.#grid),
    }
  }

  /**
   * Keep a file of an image in this call's folder of the data folder, as `NN-name.ext`: the image as generated of an
   * image the tool changed, or the image of one that could not be saved.
   * @param item - the image's item.
   * @param data - the file's bytes.
   * @param format - the file's type, which names its extension.
   * @returns its path, or undefined when the data folder refused it.
   */
  async #keep(item: ItemSpec, data: Buffer, format: ImageFormat): Promise<string | undefined> {
    try {
      this.#rawFolder ??= this.host.data.rawFolder(this.clock.at)
      const name = `${String(item.number).padStart(2, '0')}-${basename(item.path, extname(item.path))}.${EXTENSIONS[format]}`
      const path = join(await this.#rawFolder, name)
      await writeFile(path, data)
      return path
    } catch {
      // The data folder only spares a new generation: a saved file stands without its image as generated, and the
      // line of an image that could not be saved says why without naming a copy.
      return undefined
    }
  }

  /**
   * The pixels of a saved image for its cell of the picture.
   * @returns them, or undefined, which leaves the cell empty under its number, when the file cannot be read back.
   */
  async #thumbnail(file: Buffer, grid: SheetGrid): Promise<RawPicture | undefined> {
    const box = thumbnailBox(grid)
    try {
      return await thumbnail(file, box.width, box.height)
    } catch {
      // The file is saved, which the result says; only its cell in the picture stays empty.
      return undefined
    }
  }

  /** The error of a `match_first` set whose first image was not made, with the code of what stopped it. */
  #firstNotMade(head: ItemSpec, outcome: ItemOutcome | undefined): ImageGenerationError {
    const error = this.#errors.get(head)
    if (error instanceof SaveFailure) {
      return new ImageGenerationError(`The first image, which the others were to match, was made but could not be saved: ${sentence(error.detail)} `
        + 'Nothing else was made.', IMAGE_ERROR.notSaved, { cause: error })
    }
    let why: string = SINGLE_NOT_STARTED.stopped
    let code: string = IMAGE_ERROR.notMade
    if (outcome?.status === 'not_started') {
      why = SINGLE_NOT_STARTED[outcome.reason]
      code = NOT_STARTED_CODES[outcome.reason]
    } else if (outcome?.status === 'failed' || outcome?.status === 'stopped') {
      why = error instanceof Error ? error.message : outcome.reason
      code = codeOf(error, IMAGE_ERROR.notMade)
    }
    return new ImageGenerationError(`The first image, which the others were to match, was not made: ${why} Nothing else was made.`, code, { cause: error })
  }

  /** The value of a single image, or the error that says why it was not made. */
  async #single(outcomes: readonly ItemOutcome[], called: Pick<ImageValue, 'waits'>, preview: boolean): Promise<MadeCall> {
    const { spec, host } = this
    const [item] = spec.items
    const [outcome] = outcomes
    if (item === undefined || outcome === undefined) throw new ImageGenerationError(SINGLE_NOT_STARTED.stopped, IMAGE_ERROR.notMade)
    if (outcome.status === 'not_started') throw new ImageGenerationError(SINGLE_NOT_STARTED[outcome.reason], NOT_STARTED_CODES[outcome.reason])
    if (outcome.status !== 'made') {
      const error = this.#errors.get(item)
      if (error instanceof SaveFailure) {
        throw new ImageGenerationError(`The image was made but could not be saved: ${sentence(error.detail)}`, IMAGE_ERROR.notSaved, { cause: error })
      }
      throw imageError(error ?? outcome.reason, IMAGE_ERROR.notMade)
    }
    const made = outcome.value
    const value: ImageValue = {
      path: item.path,
      file: item.listed,
      format: item.format,
      width: made.width,
      height: made.height,
      bytes: made.bytes,
      replaced: this.reservations.items[0]?.replaced ?? false,
      images: [...spec.sentNames],
      aspectRatio: item.aspectRatio,
      size: item.size,
      ...item.transparent ? { transparent: true } : {},
      ...item.frame === undefined ? {} : { frame: { width: item.frame.width, height: item.frame.height }, generated: made.generated },
      ...made.asGenerated ? { asGenerated: true } : {},
      ...made.note === undefined ? {} : { note: made.note },
      ...called,
      ...made.raw === undefined ? {} : { raw: { path: made.raw, days: host.data.keepDays } },
    }
    if (!preview || made.data === undefined) return { value, image: undefined }
    let drawn: DrawnSheet | undefined
    try {
      drawn = await drawPreview(made.data, made.width, made.height, host.previewEdge)
    } catch {
      drawn = undefined
    }
    // The image is saved and paid for, and the text names its file, which the caller can open: a preview that could
    // not be drawn is left out.
    if (drawn === undefined) return { value, image: undefined }
    const name = `${basename(item.path, extname(item.path))}-preview.jpg`
    return { value, image: { data: drawn.data, mediaType: 'image/jpeg', width: drawn.width, height: drawn.height, name } }
  }

  /** The value of one image of a set. */
  #itemValue(item: ItemSpec, outcome: ItemOutcome): SetItemValue {
    const base = {
      number: item.number,
      file: item.listed,
      path: item.path,
      ...item.transparent ? { transparent: true } : {},
      ...item.frame === undefined ? {} : { frame: { width: item.frame.width, height: item.frame.height } },
    }
    const error = this.#errors.get(item)
    switch (outcome.status) {
      case 'made': {
        const made = outcome.value
        return {
          ...base,
          status: 'made',
          width: made.width,
          height: made.height,
          bytes: made.bytes,
          replaced: this.reservations.items[item.index]?.replaced ?? false,
          ...item.frame === undefined ? {} : { generated: made.generated },
          ...made.asGenerated ? { asGenerated: true } : {},
          ...made.note === undefined ? {} : { note: made.note },
        }
      }
      case 'failed':
        if (error instanceof SaveFailure) return { ...base, status: 'unsaved', reason: error.detail }
        if (error instanceof ImageRequestError && (error.kind === 'unanswered' || error.kind === 'timeout')) {
          return { ...base, status: 'unanswered', reason: outcome.reason }
        }
        // A refusal of the request names what to change in it, which the set lists after the image's file.
        if (error instanceof ImageRequestError && error.apiMessage !== undefined && [400, 413, 422].includes(error.status ?? 0)) {
          return { ...base, status: 'failed', reason: error.apiMessage }
        }
        return { ...base, status: 'failed', reason: outcome.reason }
      case 'stopped':
        return { ...base, status: 'stopped', reason: outcome.reason }
      case 'not_started':
        return { ...base, status: outcome.reason }
    }
  }

  /** The value of a set, with its picture drawn and saved, or the error that says why no image was made. */
  async #set(outcomes: readonly ItemOutcome[], called: Pick<ImageValue, 'waits'>): Promise<MadeCall> {
    const { spec, host } = this
    const items = spec.items.map((item, index) => this.#itemValue(item, outcomes[index] ?? { status: 'not_started', reason: 'stopped' }))
    const stopper = spec.items.find((_item, index) => outcomes[index]?.status === 'stopped')
    const stopError = stopper === undefined ? undefined : this.#errors.get(stopper)
    const usageLimit = stopError instanceof ImageRequestError && stopError.status === 402
    const stop = stopper === undefined ? undefined : {
      reason: usageLimit ? stopError.apiMessage ?? 'Usage limit reached.' : items[stopper.index]?.reason ?? SINGLE_NOT_STARTED.stopped,
      usageLimit,
    }
    const set = {
      ...spec.folder === undefined ? {} : { folder: spec.folder },
      items,
      sizes: [...new Set(spec.items.map(item => item.size))],
      aspectRatios: [...new Set(spec.items.map(item => item.aspectRatio))],
      seconds: 0,
      atOnce: Math.min(host.limiter.max, spec.items.length),
      ...stop === undefined ? {} : { stop },
    }
    if (!items.some(item => item.status === 'made')) throw this.#nothingMade(set, stopError)

    const kept = outcomes.some(outcome => outcome.status === 'made' && outcome.value.raw !== undefined)
    const rawFolder = kept ? await this.#rawFolder : undefined
    let picture: { path: string; width: number; height: number; small?: number } | undefined
    let sheetError: string | undefined
    let image: ShownImage | undefined
    const { sheet: reservation } = this.reservations
    const grid = this.#grid
    if (reservation !== undefined && grid !== undefined) {
      try {
        const cells = spec.items.map((item, index) => {
          const outcome = outcomes[index]
          return { number: item.number, image: outcome?.status === 'made' ? outcome.value.thumb : undefined }
        })
        const drawn = await drawSetPicture(cells, grid, spec.sheet?.color)
        if (spec.sheet?.inProject === true) await markSheetsFolder(dirname(reservation.path))
        await writeWhole(reservation.path, drawn.data)
        const small = grid.small?.size
        picture = { path: reservation.path, width: drawn.width, height: drawn.height, ...small === undefined ? {} : { small } }
        image = { data: drawn.data, mediaType: 'image/jpeg', width: drawn.width, height: drawn.height, name: basename(reservation.path) }
      } catch (error) {
        sheetError = error instanceof Error ? error.message : String(error)
      }
    }
    const value: ImageValue = {
      set: {
        ...set,
        seconds: Math.round((performance.now() - this.clock.started) / 100) / 10,
        ...picture === undefined ? {} : { sheet: picture },
        ...sheetError === undefined ? {} : { sheetError },
      },
      ...called,
      ...rawFolder === undefined ? {} : { raw: { path: rawFolder, days: host.data.keepDays } },
    }
    return { value, image }
  }

  /**
   * The error of a set of which no image was made: the one reason when every image shares it, with the code of its
   * failure, else the lines of the images not made.
   * @param set - the set's value.
   * @param stopError - what stopped the set, if it stopped.
   * @returns the error.
   */
  #nothingMade(set: NonNullable<ImageValue['set']>, stopError: unknown): ImageGenerationError {
    const { items } = set
    // The set stopped at its first answers: the reason says what the user or the agent can do.
    if (items.every(item => item.status === 'stopped')) {
      const why = stopError instanceof Error ? stopError.message : set.stop?.reason ?? SINGLE_NOT_STARTED.stopped
      return new ImageGenerationError(`No image was made: ${why}`, codeOf(stopError, IMAGE_ERROR.notMade), { cause: stopError })
    }
    const [first] = items
    const [head] = this.spec.items
    if (first !== undefined && head !== undefined && items.every(item => item.status === first.status && item.reason === first.reason)) {
      const error = this.#errors.get(head)
      switch (first.status) {
        case 'failed':
        case 'unanswered':
          return new ImageGenerationError(`No image was made: ${first.reason ?? SINGLE_NOT_STARTED.stopped}`, codeOf(error, IMAGE_ERROR.notMade), { cause: error })
        case 'unsaved':
          return new ImageGenerationError(`The images were made but could not be saved: ${sentence(first.reason ?? '')}`, IMAGE_ERROR.notSaved, { cause: error })
        case 'busy':
          return new ImageGenerationError('No image was made: the image service stayed busy. Wait a minute, then try again.', IMAGE_ERROR.busy)
        case 'time':
          return new ImageGenerationError('No image was made: the call ran out of time before an image could start. Try again.', IMAGE_ERROR.notMade)
        case 'made':
        case 'stopped':
          break
      }
    }
    return new ImageGenerationError(['No image was made.', ...unmadeLines(set, 0)].join('\n'), IMAGE_ERROR.notMade)
  }
}
