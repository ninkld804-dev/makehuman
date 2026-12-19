/**
 * One picture of the waveforms of many sounds, for agents that judge a set of sounds at once: a numbered panel per
 * sound, eight to a row, each drawing the channel mix over the sound's own length at full scale, with a tick at each
 * hit. A sound's panel is reduced to its pixel columns as soon as the sound is measured, so a set of long sounds need
 * not stay in memory until the picture is drawn. The numbers come from a label drawer that the caller passes, so that
 * this module stays free of Node and browser APIs; the Host tools pass the pixel font of `@deepseek-ai/dsh-game-mcp/kit`.
 *
 * @module
 */

import { finish, finiteSample, type AudioSamples, type MeasureSteps } from './measure.ts'
import type { RgbImage } from './picture.ts'

/** Width of one sound's panel in pixels. */
export const WAVEFORM_PANEL_WIDTH = 176

/** Height of one sound's panel in pixels. */
export const WAVEFORM_PANEL_HEIGHT = 56

/** Space between panels and around the picture, in pixels. */
const GAP = 8

/** Most panels in a row. */
export const WAVEFORM_COLUMNS = 8

/** Size of one pixel of the numbers' font. */
const LABEL_SCALE = 2

/** Height and width of a hit's tick at the top of its panel. */
const TICK_HEIGHT = 6
const TICK_WIDTH = 2

const BACKGROUND = [16, 18, 24] as const
const PANEL = [30, 34, 46] as const
const WAVE = [120, 200, 255] as const
const TICK = [255, 160, 40] as const

/** The waveform of one sound as its panel draws it. */
export interface WaveformColumns {
  /** Lowest value of the channel mix in the stretch of the sound under each pixel column of the panel. */
  readonly low: Float32Array
  /** Highest value of the channel mix under each pixel column. */
  readonly high: Float32Array
  /** Length of the sound in seconds, which places its hits. */
  readonly seconds: number
}

/** One sound of a waveform sheet. */
export interface WaveformSound {
  /** The sound's waveform; absent for a sound without samples to draw, whose panel stays empty under its number. */
  readonly columns?: WaveformColumns
  /** Seconds from the start of the sound to each hit, drawn as ticks at the top of its panel. */
  readonly hits?: readonly number[]
}

/** A label as the label drawer returns it: RGBA pixels, rows from top to bottom. */
export interface LabelPicture {
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

/**
 * Draws a sound's number.
 * @param text - the number.
 * @param scale - size of one font pixel.
 * @returns the label.
 */
export type DrawLabel = (text: string, scale: number) => LabelPicture

/** The size of a waveform sheet. */
export interface WaveformSheetSize {
  readonly width: number
  readonly height: number
  readonly columns: number
  readonly rows: number
}

/**
 * The size of the sheet of a number of sounds.
 * @param count - the sounds, at least 1.
 * @returns the picture's size in pixels and its panels across and down.
 * @throws {RangeError} for a count that is not a whole number from 1.
 */
export function waveformSheetSize(count: number): WaveformSheetSize {
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`a waveform sheet needs a whole number of sounds from 1, not ${String(count)}`)
  const columns = Math.min(WAVEFORM_COLUMNS, count)
  const rows = Math.ceil(count / columns)
  return {
    width: GAP + columns * (WAVEFORM_PANEL_WIDTH + GAP),
    height: GAP + rows * (WAVEFORM_PANEL_HEIGHT + GAP),
    columns,
    rows,
  }
}

/**
 * Paint a rectangle, cut to a clip rectangle.
 * @param image - the picture.
 * @param area - left, top, right, and bottom of the rectangle, right and bottom outside it.
 * @param clip - left, top, right, and bottom that the rectangle is cut to.
 * @param color - its color.
 */
function fill(
  image: RgbImage,
  area: readonly [number, number, number, number],
  clip: readonly [number, number, number, number],
  color: readonly [number, number, number],
): void {
  const left = Math.max(area[0], clip[0])
  const right = Math.min(area[2], clip[2])
  for (let y = Math.max(area[1], clip[1]); y < Math.min(area[3], clip[3]); y++) {
    for (let x = left; x < right; x++) image.pixels.set(color, (y * image.width + x) * 3)
  }
}

/**
 * Reduce a sound to the columns of its panel in steps of one column: for each pixel column, the lowest and highest
 * value of the channel mix in its stretch of the sound, with 0 among them, so silence draws as the middle line.
 * @param audio - the sound.
 * @returns the steps, which end with the columns and the sound's length.
 */
export function* waveformColumnsSteps(audio: AudioSamples): MeasureSteps<WaveformColumns> {
  const { channels, frames, samples, sampleRate } = audio
  const low = new Float32Array(WAVEFORM_PANEL_WIDTH)
  const high = new Float32Array(WAVEFORM_PANEL_WIDTH)
  if (frames < 1 || channels < 1) return { low, high, seconds: 0 }
  for (let x = 0; x < WAVEFORM_PANEL_WIDTH; x++) {
    const from = Math.floor(x * frames / WAVEFORM_PANEL_WIDTH)
    const to = Math.max(from + 1, Math.floor((x + 1) * frames / WAVEFORM_PANEL_WIDTH))
    for (let frame = from; frame < to; frame++) {
      let mix = 0
      for (let channel = 0; channel < channels; channel++) mix += finiteSample(samples[frame * channels + channel])
      mix /= channels
      if (mix < (low[x] ?? 0)) low[x] = mix
      if (mix > (high[x] ?? 0)) high[x] = mix
    }
    yield
  }
  return { low, high, seconds: frames / sampleRate }
}

/**
 * Reduce a sound to the columns of its panel at once, as {@link waveformColumnsSteps} does in steps.
 * @param audio - the sound.
 * @returns the columns and the sound's length.
 */
export function waveformColumns(audio: AudioSamples): WaveformColumns {
  return finish(waveformColumnsSteps(audio))
}

/**
 * Draw one sound's waveform into its panel: for each pixel column, a line from its lowest to its highest value.
 * @param image - the picture.
 * @param left - the panel's left edge.
 * @param top - the panel's top edge.
 * @param columns - the sound's columns.
 */
function drawWave(image: RgbImage, left: number, top: number, columns: WaveformColumns): void {
  const middle = top + WAVEFORM_PANEL_HEIGHT / 2
  const reach = WAVEFORM_PANEL_HEIGHT / 2 - 1
  const panel = [left, top, left + WAVEFORM_PANEL_WIDTH, top + WAVEFORM_PANEL_HEIGHT] as const
  for (let x = 0; x < WAVEFORM_PANEL_WIDTH; x++) {
    const high = finiteSample(columns.high[x])
    const low = finiteSample(columns.low[x])
    fill(image, [left + x, Math.round(middle - high * reach), left + x + 1, Math.round(middle - low * reach) + 1], panel, WAVE)
  }
}

/**
 * Lay a label over the picture, blending its pixels by their alpha.
 * @param image - the picture.
 * @param label - the label.
 * @param left - where its left edge goes.
 * @param top - where its top edge goes.
 */
function blend(image: RgbImage, label: LabelPicture, left: number, top: number): void {
  for (let y = 0; y < label.height; y++) {
    const row = top + y
    if (row < 0 || row >= image.height) continue
    for (let x = 0; x < label.width; x++) {
      const column = left + x
      if (column < 0 || column >= image.width) continue
      const from = (y * label.width + x) * 4
      const alpha = (label.data[from + 3] ?? 0) / 255
      const to = (row * image.width + column) * 3
      for (let channel = 0; channel < 3; channel++) {
        const under = image.pixels[to + channel] ?? 0
        image.pixels[to + channel] = Math.round(under + ((label.data[from + channel] ?? 0) - under) * alpha)
      }
    }
  }
}

/**
 * Draw the waveforms of a set of sounds on one picture, in order: panel 1 is the first sound. Each panel spans its
 * sound's own length and full scale, with an orange tick at each hit and the sound's number at its bottom left.
 * @param sounds - the sounds, at least 1.
 * @param drawLabel - draws a number in white on a dark box.
 * @returns the picture; {@link waveformSheetSize} gives its size.
 * @throws {RangeError} for an empty set.
 */
export function drawWaveformSheet(sounds: readonly WaveformSound[], drawLabel: DrawLabel): RgbImage {
  const size = waveformSheetSize(sounds.length)
  const image: RgbImage = { width: size.width, height: size.height, pixels: new Uint8Array(size.width * size.height * 3) }
  const whole = [0, 0, size.width, size.height] as const
  fill(image, whole, whole, BACKGROUND)
  for (const [index, sound] of sounds.entries()) {
    const left = GAP + (index % size.columns) * (WAVEFORM_PANEL_WIDTH + GAP)
    const top = GAP + Math.floor(index / size.columns) * (WAVEFORM_PANEL_HEIGHT + GAP)
    const panel = [left, top, left + WAVEFORM_PANEL_WIDTH, top + WAVEFORM_PANEL_HEIGHT] as const
    fill(image, panel, whole, PANEL)
    const columns = sound.columns
    if (columns !== undefined) {
      drawWave(image, left, top, columns)
      for (const time of sound.hits ?? []) {
        if (!Number.isFinite(time) || !(columns.seconds > 0)) continue
        const x = left + Math.max(0, Math.min(WAVEFORM_PANEL_WIDTH - 1, Math.round(time / columns.seconds * WAVEFORM_PANEL_WIDTH)))
        fill(image, [x, top, x + TICK_WIDTH, top + TICK_HEIGHT], panel, TICK)
      }
    }
    const label = drawLabel(String(index + 1), LABEL_SCALE)
    blend(image, label, left, top + WAVEFORM_PANEL_HEIGHT - label.height)
  }
  return image
}
