/**
 * The value of an `image_generate` call and its text for the agent. A single image keeps the fields it always had; a
 * set adds `set`, with every item's number, file, and outcome, and the picture of the set. The text names every file,
 * what the tool did to the images, what to check, what was not made and why, and where the picture is.
 * @module @deepseek-ai/dsh-image-generation/src/result
 */
import type { InferValue } from '@deepseek-ai/dsh-tools'
import { ATTACHED_IMAGE_SCHEMA, kilobytes } from '@deepseek-ai/dsh-game-mcp/kit'
import { MODEL_NAME } from './spec.ts'

const STRING = { type: 'string', required: true } as const
const INTEGER = { type: 'integer', required: true } as const
const PIXEL_SIZE = { type: 'object', additionalProperties: false, properties: { width: INTEGER, height: INTEGER } } as const

/**
 * What became of one image of a set: `made` and saved; `unsaved`, made and charged but not saved; `failed`, refused or
 * never sent, without a charge; `unanswered`, sent without an image coming back, which the API may have made and
 * charged; or not started, because the service stayed `busy`, the call's `time` ran out, or the set `stopped`. A
 * cancelled call has no value: it ends with its cancellation.
 */
export const ITEM_STATUSES = ['made', 'unsaved', 'failed', 'unanswered', 'busy', 'time', 'stopped'] as const

/** What the tool did to an image, beside its file, as both forms of the value hold it. */
const TREATMENT = {
  transparent: { type: 'boolean', description: 'Whether the image was asked for with a transparent background.' },
  frame: { ...PIXEL_SIZE, description: 'The exact size asked for.' },
  asGenerated: {
    type: 'boolean',
    description: 'Whether the image was saved as generated, in place of the transparent background and size asked for; its note says why.',
  },
  generated: { ...PIXEL_SIZE, description: 'The image as generated, when the tool changed it.' },
  note: { type: 'string', description: 'What to check in the image.' },
} as const

const ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    number: INTEGER,
    file: { ...STRING, description: 'The path as the result lists it.' },
    path: { ...STRING, description: 'Absolute path of the file.' },
    status: { type: 'string', enum: ITEM_STATUSES, required: true },
    width: { type: 'integer' },
    height: { type: 'integer' },
    bytes: { type: 'integer' },
    replaced: { type: 'boolean' },
    ...TREATMENT,
    reason: { type: 'string', description: 'Why the image was not made or not saved.' },
  },
} as const

const SET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    folder: { type: 'string', description: 'The folder the files are listed in.' },
    items: { type: 'array', required: true, items: ITEM_SCHEMA },
    sizes: { type: 'array', required: true, items: { type: 'string' } },
    aspectRatios: { type: 'array', required: true, items: { type: 'string' } },
    seconds: { type: 'number', required: true },
    atOnce: { ...INTEGER, description: 'Images made at a time.' },
    sheet: {
      type: 'object',
      additionalProperties: false,
      description: 'The picture of the set.',
      properties: { path: STRING, width: INTEGER, height: INTEGER, small: { type: 'integer' } },
    },
    sheetError: { type: 'string', description: 'Why the picture could not be drawn.' },
    stop: {
      type: 'object',
      additionalProperties: false,
      description: 'Why the set stopped.',
      properties: { reason: STRING, usageLimit: { type: 'boolean', required: true } },
    },
  },
} as const

/** The schema of an `image_generate` value. */
export const IMAGE_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', description: 'Absolute path of the single image\'s file.' },
    file: { type: 'string', description: 'The path as the call named it.' },
    format: { type: 'string', enum: ['png', 'jpeg', 'webp'] },
    width: { type: 'integer' },
    height: { type: 'integer' },
    bytes: { type: 'integer' },
    replaced: { type: 'boolean' },
    images: { type: 'array', items: { type: 'string' }, description: 'The images sent, as the call named them.' },
    aspectRatio: { type: 'string' },
    size: { type: 'string' },
    ...TREATMENT,
    set: SET_SCHEMA,
    waits: {
      type: 'object',
      additionalProperties: false,
      description: 'Busy answers the call waited on, and its seconds of waiting.',
      properties: { count: INTEGER, seconds: { type: 'number', required: true } },
    },
    raw: {
      type: 'object',
      additionalProperties: false,
      description: 'Where the images as generated are kept, and for how many days.',
      properties: { path: STRING, days: INTEGER },
    },
    nudge: { type: 'integer', description: 'Images made at a time, when the call followed another single image within a minute.' },
    picture: ATTACHED_IMAGE_SCHEMA,
  },
} as const

/** The value of an `image_generate` call. */
export type ImageValue = InferValue<typeof IMAGE_VALUE_SCHEMA>

/** One image of a set's value. */
export type SetItemValue = NonNullable<ImageValue['set']>['items'][number]

/** What the tool did to an image. */
type Treatment = Pick<SetItemValue, 'transparent' | 'frame'>

/**
 * A length of time as results say it, such as `9 s` or `3 min 9 s`.
 * @param seconds - the time.
 * @returns the text.
 */
export function duration(seconds: number): string {
  const whole = Math.round(seconds)
  if (whole < 60) return `${String(whole)} s`
  const rest = whole % 60
  return `${String(Math.floor(whole / 60))} min${rest === 0 ? '' : ` ${String(rest)} s`}`
}

/** The waits of a call, as the end of its first line says them. */
function waitsText(waits: ImageValue['waits']): string {
  if (waits === undefined || waits.count === 0) return ''
  return ` The service was busy: ${String(waits.count)} ${waits.count === 1 ? 'wait' : 'waits'}, ${duration(waits.seconds)}.`
}

/** A size as results say it. */
function pixels(size: { readonly width: number; readonly height: number }): string {
  return `${String(size.width)}×${String(size.height)}`
}

/** The images of a set, by number and file. */
function listed(items: readonly SetItemValue[]): string {
  return items.map(item => `${String(item.number)} ${item.file}`).join(', ')
}

/** Whether two images were treated alike. */
function sameTreatment(left: Treatment, right: Treatment): boolean {
  return left.transparent === right.transparent && left.frame?.width === right.frame?.width && left.frame?.height === right.frame?.height
}

/** Whether an image asked to be transparent was saved as generated, because it came back without art on a transparent background. */
function asGenerated(item: SetItemValue): boolean {
  return item.asGenerated === true
}

/**
 * What the tool did to every image of a set, as one sentence, or empty when it did nothing.
 * @param treatment - what it did to each image it changed.
 * @param except - whether some images were saved as generated instead.
 */
function treatmentSentence(treatment: Treatment, except: boolean): string {
  const { transparent, frame } = treatment
  const but = except ? ', except those marked as generated' : ''
  if (transparent === true && frame !== undefined) return ` Each has a transparent background, with its art fitted to ${pixels(frame)}${but}.`
  if (transparent === true) return ` Each has a transparent background${but}.`
  if (frame !== undefined) return ` Each was cropped around its center and scaled to ${pixels(frame)}.`
  return ''
}

/** What the tool did to one image of a set whose images it treated differently, or empty when it did nothing. */
function treatmentTag(treatment: Treatment): string {
  const { transparent, frame } = treatment
  if (transparent === true && frame !== undefined) return ` (transparent, fitted to ${pixels(frame)})`
  if (transparent === true) return ' (transparent)'
  if (frame !== undefined) return ` (cropped to ${pixels(frame)})`
  return ''
}

/** Lines of images grouped by the same reason, in the order of their first image. */
function reasonLines(items: readonly SetItemValue[]): string[] {
  const groups = new Map<string, SetItemValue[]>()
  for (const item of items) {
    const reason = item.reason ?? ''
    groups.set(reason, [...groups.get(reason) ?? [], item])
  }
  return [...groups].map(([reason, group]) => `${listed(group)}: ${reason}`)
}

/** The sentence after "Stopped after N images:" and the images the stop left. */
function stopLine(set: NonNullable<ImageValue['set']>, made: number, left: readonly SetItemValue[]): string {
  const stop = set.stop
  const after = `Stopped after ${String(made)} ${made === 1 ? 'image' : 'images'}: ${stop?.reason ?? 'the image service refused the set.'}`
  const other = `the other ${String(left.length)}`
  if (stop?.usageLimit === true) {
    return `${after} Pass this on to the user, then make ${other} once they have upgraded their WASD Engine plan or turned on auto recharge: ${listed(left)}`
  }
  return `${after} Not made: ${listed(left)}`
}

/**
 * The lines of a set's images that were not made or not saved.
 * @param set - the set's value.
 * @param made - how many images were made and saved.
 * @returns the lines, empty when every image was made.
 */
export function unmadeLines(set: NonNullable<ImageValue['set']>, made: number): string[] {
  const of = (...statuses: ReadonlyArray<SetItemValue['status']>): SetItemValue[] => set.items.filter(item => statuses.includes(item.status))
  const lines: string[] = []
  const failed = of('failed', 'busy').map(item => item.status === 'busy'
    ? { ...item, reason: 'the image service stayed busy. Call again with only these items.' }
    : item)
  if (failed.length > 0) lines.push('Not made (no charge):', ...reasonLines(failed))
  const unanswered = of('unanswered')
  if (unanswered.length > 0) lines.push('Not made (may have been charged):', ...reasonLines(unanswered))
  const late = of('time')
  if (late.length > 0) lines.push(`Not started before the call's time limit: ${listed(late)}. Call again with only these items.`)
  const stopped = of('stopped')
  if (stopped.length > 0) lines.push(stopLine(set, made, stopped))
  const unsaved = of('unsaved')
  if (unsaved.length > 0) lines.push('Made but not saved:', ...reasonLines(unsaved))
  return lines
}

/**
 * Whether the small copy of every image made is the size of its square on its longer side: true when each image is at
 * least that size, which the picture scales down, or a whole fraction of it, which the picture enlarges by a whole
 * multiple; any other smaller image keeps a smaller copy.
 * @param made - the images made.
 * @param small - the side of the squares.
 * @returns true when every copy fills its square's side.
 */
function copiesFill(made: readonly SetItemValue[], small: number): boolean {
  return made.every((item) => {
    const longer = Math.max(item.width ?? 0, item.height ?? 0)
    return longer >= small || small % longer === 0
  })
}

/** The text of a set. */
function renderSet(value: ImageValue, set: NonNullable<ImageValue['set']>): string {
  const made = set.items.filter(item => item.status === 'made')
  const count = set.items.length
  const changed = made.filter(item => !asGenerated(item))
  const [first] = changed
  const alike = first !== undefined && changed.every(item => sameTreatment(item, first))
  const madeText = made.length === count ? `${String(count)} ${count === 1 ? 'image' : 'images'}` : `${String(made.length)} of ${String(count)} images`
  const atOnce = set.atOnce > 1 ? `, ${String(set.atOnce)} at a time` : ''
  const lines = [
    `Made ${madeText} (${MODEL_NAME}, ${set.sizes.join(' and ')}, ${set.aspectRatios.join(' and ')}) in ${duration(set.seconds)}${atOnce}.`
      + `${waitsText(value.waits)}${alike ? treatmentSentence(first, changed.length < made.length) : ''}`,
  ]
  const tag = (item: SetItemValue): string => asGenerated(item) ? ' (as generated)' : alike ? '' : treatmentTag(item)
  const files = made.map(item => `${String(item.number)} ${item.file}${tag(item)}`).join(', ')
  if (made.length > 0) lines.push(set.folder === undefined ? `Files: ${files}` : `In ${set.folder}: ${files}`)
  const checks = made.filter(item => item.note !== undefined)
  if (checks.length > 0) lines.push('Check:', ...checks.map(item => `${String(item.number)} ${item.file}: ${item.note ?? ''}`))
  lines.push(...unmadeLines(set, made.length))
  const raw = checks.length > 0 && value.raw !== undefined ? ` The images as generated are kept ${String(value.raw.days)} days in ${value.raw.path}.` : ''
  if (set.sheet !== undefined) {
    const { small: side } = set.sheet
    const small = side === undefined ? '' : `, each image again at ${copiesFill(made, side) ? '' : 'up to '}${String(side)} px below`
    lines.push(`Picture: ${set.sheet.path} (${pixels(set.sheet)}), numbered as above${small}.${raw}`)
  } else {
    lines.push(`${set.sheetError === undefined ? '' : `The picture could not be drawn: ${set.sheetError}`}${raw}`.trim())
  }
  return lines.filter(line => line !== '').join('\n')
}

/** The text of a single image. */
function renderSingle(value: ImageValue): string {
  const width = value.width ?? 0
  const height = value.height ?? 0
  const generated = value.generated
  const transparent = value.transparent === true && value.asGenerated !== true
  const changed = generated === undefined || value.asGenerated === true ? '' : transparent
    ? `, art fitted from ${pixels(generated)}`
    : `, cropped and scaled from ${pixels(generated)}`
  const sent = value.images?.length ?? 0
  const made = sent === 0 ? '' : ` Made from ${sent === 1 ? '1 image' : `${String(sent)} images`}.`
  const check = value.note === undefined ? '' : ` Check: ${value.note}`
  const raw = value.note !== undefined && value.raw !== undefined ? ` The image as generated is kept ${String(value.raw.days)} days in ${value.raw.path}.` : ''
  const nudge = value.nudge === undefined ? '' : ` To make several images, pass them as items in one call: ${String(value.nudge)} are made at a time.`
  return `Saved a ${String(width)}×${String(height)} image${transparent ? ' with a transparent background' : ''} `
    + `(${MODEL_NAME}, ${value.size ?? ''}, ${value.aspectRatio ?? ''}${changed}) to ${value.file ?? ''} `
    + `(${kilobytes(value.bytes ?? 0)}${value.replaced === true ? ', replaced' : ''}).${made}${check}${raw}${waitsText(value.waits)}${nudge}`
}

/**
 * The text of an `image_generate` value: a set's lines, or a single image's one line.
 * @param value - the value.
 * @returns the text.
 */
export function renderImageValue(value: ImageValue): string {
  return value.set === undefined ? renderSingle(value) : renderSet(value, value.set)
}
