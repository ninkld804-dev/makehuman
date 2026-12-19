/** The picture of the waveforms of many sounds: its size, each sound's columns, and the panels, ticks, and numbers. */
import { describe, expect, it } from 'vitest'
import type { RgbImage } from '../src/audio/picture.ts'
import {
  drawWaveformSheet, WAVEFORM_PANEL_HEIGHT, WAVEFORM_PANEL_WIDTH, waveformColumns, waveformSheetSize, type LabelPicture,
} from '../src/audio/waveforms.ts'
import { sine, tones } from './signals.ts'

const BACKGROUND = [16, 18, 24]
const PANEL = [30, 34, 46]
const WAVE = [120, 200, 255]
const TICK = [255, 160, 40]

/**
 * The color of one pixel.
 * @param image - the picture.
 * @param x - its column.
 * @param y - its row.
 * @returns red, green, and blue.
 */
function pixel(image: RgbImage, x: number, y: number): number[] {
  return Array.from(image.pixels.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3))
}

/**
 * A label of white pixels, the last column transparent, as wide as asked.
 * @param width - its width.
 * @returns the label, 3 pixels high.
 */
function label(width: number): LabelPicture {
  const data = new Uint8Array(width * 3 * 4)
  for (let index = 0; index < width * 3; index++) data.set([255, 255, 255, index % width === width - 1 ? 0 : 255], index * 4)
  return { data, width, height: 3 }
}

describe('waveformSheetSize', () => {
  it('lays out up to eight panels in a row, and refuses a count that is not a whole number from 1', () => {
    expect(waveformSheetSize(1)).toEqual({ width: 192, height: 72, columns: 1, rows: 1 })
    expect(waveformSheetSize(8)).toEqual({ width: 1480, height: 72, columns: 8, rows: 1 })
    expect(waveformSheetSize(9)).toEqual({ width: 1480, height: 136, columns: 8, rows: 2 })
    expect(waveformSheetSize(64)).toEqual({ width: 1480, height: 520, columns: 8, rows: 8 })
    for (const count of [0, -1, 1.5, Number.NaN]) expect(() => waveformSheetSize(count)).toThrow(RangeError)
  })
})

describe('waveformColumns', () => {
  it('keeps the lowest and highest value of the channel mix under each column, with 0 among them', () => {
    const tone = waveformColumns(sine({ frequency: 1000, amplitude: 0.5, seconds: 1, sampleRate: 48_000, before: 1 }))
    expect(tone.seconds).toBe(2)
    expect([tone.low[0], tone.high[0], tone.low[87], tone.high[87]]).toEqual([0, 0, 0, 0])
    expect(tone.low[100]).toBeCloseTo(-0.5, 3)
    expect(tone.high[100]).toBeCloseTo(0.5, 3)
    const positive = waveformColumns({ sampleRate: 100, channels: 1, frames: 100, samples: new Float32Array(100).fill(0.25) })
    expect([positive.low[50], positive.high[50]]).toEqual([0, 0.25])
    // Opposite channels cancel in the mix.
    const opposite = waveformColumns({ sampleRate: 100, channels: 2, frames: 2, samples: new Float32Array([0.5, -0.5, 0.5, -0.5]) })
    expect(Math.max(...opposite.high, ...opposite.low.map(Math.abs))).toBe(0)
  })

  it('reads at least one frame for each column of a sound with fewer frames than columns, and none of an empty one', () => {
    const few = waveformColumns({ sampleRate: 10, channels: 1, frames: 2, samples: new Float32Array([-0.5, 0.5]) })
    expect([few.low[0], few.high[0], few.low[WAVEFORM_PANEL_WIDTH - 1], few.high[WAVEFORM_PANEL_WIDTH - 1]]).toEqual([-0.5, 0, 0, 0.5])
    const empty = waveformColumns({ sampleRate: 10, channels: 1, frames: 0, samples: new Float32Array(0) })
    expect(empty.seconds).toBe(0)
    expect(empty.low).toHaveLength(WAVEFORM_PANEL_WIDTH)
  })
})

describe('drawWaveformSheet', () => {
  it('draws each sound in its numbered panel, with a tick at each hit', () => {
    const labels: (readonly [string, number])[] = []
    const columns = waveformColumns(tones([[0.5, 0], [0.5, 1]]))
    const sounds = [{ columns, hits: [0.5, 5, Number.NaN] }, {}, ...Array.from({ length: 7 }, () => ({ columns }))]
    const image = drawWaveformSheet(sounds, (text, scale) => {
      labels.push([text, scale])
      return label(4)
    })
    expect({ width: image.width, height: image.height }).toEqual({ width: 1480, height: 136 })
    expect(labels).toEqual(Array.from({ length: 9 }, (_, index) => [String(index + 1), 2]))
    expect(pixel(image, 0, 0)).toEqual(BACKGROUND)
    // Panel 1: silence draws the middle line, the tone spans the panel, and the hits at 0.5 s and past the end are ticks.
    const middle = 8 + WAVEFORM_PANEL_HEIGHT / 2
    expect(pixel(image, 8 + 20, middle)).toEqual(WAVE)
    expect(pixel(image, 8 + 20, middle - 5)).toEqual(PANEL)
    expect(pixel(image, 8 + 120, 8 + 1)).toEqual(WAVE)
    expect(pixel(image, 8 + 120, 8 + WAVEFORM_PANEL_HEIGHT - 2)).toEqual(WAVE)
    expect(pixel(image, 8 + 88, 8)).toEqual(TICK)
    expect(pixel(image, 8 + 89, 8 + 5)).toEqual(TICK)
    expect(pixel(image, 8 + 175, 8)).toEqual(TICK)
    expect(pixel(image, 8 + 176, 8)).toEqual(BACKGROUND)
    // The number at the bottom left, its transparent column showing what lies under it.
    const bottom = 8 + WAVEFORM_PANEL_HEIGHT - 1
    expect(pixel(image, 8, bottom)).toEqual([255, 255, 255])
    expect(pixel(image, 8 + 3, bottom)).toEqual(PANEL)
    // Panel 2 holds no waveform; panel 9 starts the second row.
    expect(pixel(image, 192 + 20, middle)).toEqual(PANEL)
    expect(pixel(image, 8 + 20, 72 + WAVEFORM_PANEL_HEIGHT / 2)).toEqual(WAVE)
  })

  it('clips a number wider than the picture, and refuses an empty set', () => {
    const image = drawWaveformSheet([{}], () => label(400))
    expect(pixel(image, 191, 8 + WAVEFORM_PANEL_HEIGHT - 1)).toEqual([255, 255, 255])
    expect(() => drawWaveformSheet([], () => label(1))).toThrow(RangeError)
  })
})
