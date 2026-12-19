/**
 * Validation of input events at the tool and Remote boundaries, and mapping of agent coordinates from
 * screenshot pixels to game window pixels.
 * @module @deepseek-ai/dsh-godot/src/input
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { GODOT_ERROR } from './errors.ts'
import type { ScreenshotFrame } from './runs.ts'
import type { GodotInputEvent, GodotInputModifiers } from './types.ts'

// Zod 4 numbers exclude NaN and the infinities.
const coordinate = z.number()
const hold = z.number().min(0).optional()
const device = z.number().int().min(0).optional()
const modifiers = {
  shift: z.boolean().optional(),
  ctrl: z.boolean().optional(),
  alt: z.boolean().optional(),
  meta: z.boolean().optional(),
}

const WaitEvent = z.strictObject({ wait: z.number().min(0) })

/** The event kinds other than mouse motion, which tool calls and the Game tab give alike. */
const OTHER_KINDS = [
  z.strictObject({
    kind: z.literal('key'), key: z.string().min(1).optional(), keycode: z.number().int().positive().optional(), pressed: z.boolean(),
    echo: z.boolean().optional(), unicode: z.number().int().min(0).optional(), hold, ...modifiers,
  }).refine(event => event.key !== undefined || event.keycode !== undefined, 'a key event needs key or keycode'),
  z.strictObject({ kind: z.literal('text'), text: z.string().min(1) }),
  z.strictObject({
    kind: z.literal('mouse_button'), button: z.enum(['left', 'right', 'middle', 'wheel_up', 'wheel_down', 'wheel_left', 'wheel_right']),
    pressed: z.boolean(), x: coordinate, y: coordinate, double: z.boolean().optional(), factor: z.number().optional(), hold, ...modifiers,
  }),
  z.strictObject({ kind: z.literal('action'), action: z.string().min(1), pressed: z.boolean(), strength: z.number().min(0).max(1).optional(), hold }),
  z.strictObject({ kind: z.literal('joy_button'), device, button: z.number().int().min(0), pressed: z.boolean() }),
  z.strictObject({ kind: z.literal('joy_axis'), device, axis: z.number().int().min(0), value: z.number().min(-1).max(1) }),
  z.strictObject({ kind: z.literal('focus'), focused: z.boolean() }),
] as const

const KindEvent = z.discriminatedUnion('kind', [
  ...OTHER_KINDS,
  z.strictObject({ kind: z.literal('mouse_motion'), x: coordinate, y: coordinate, dx: coordinate.optional(), dy: coordinate.optional(), ...modifiers }),
])

/** The events of a tool call, whose mouse motion may give only its relative motion. */
const ToolKindEvent = z.discriminatedUnion('kind', [
  ...OTHER_KINDS,
  z.strictObject({
    kind: z.literal('mouse_motion'), x: coordinate.optional(), y: coordinate.optional(), dx: coordinate.optional(), dy: coordinate.optional(), ...modifiers,
  })
    .refine(event => (event.x === undefined) === (event.y === undefined), 'give x and y together')
    .refine(event => event.x !== undefined || event.dx !== undefined || event.dy !== undefined, 'a mouse_motion event needs x and y, or dx or dy'),
])

/** A mouse motion that a tool call gives by its relative motion alone, as a game that captures the mouse reads it. */
export type RelativeMouseMotion = { readonly kind: 'mouse_motion'; readonly x?: number; readonly y?: number; readonly dx?: number; readonly dy?: number } & GodotInputModifiers

/** An input event as a tool call gives it: a game input event, or a mouse motion without a position. */
export type ToolInputEvent = GodotInputEvent | RelativeMouseMotion

/** An input event, or another argument of a call, that fails validation. Its code is `GODOT_ARGUMENT`. */
export class GodotInputError extends HarnessError {
  override name = 'GodotInputError'

  /**
   * @param message - why, for the model.
   * @param options - the failure that caused it.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, GODOT_ERROR.argument, options)
  }
}

/**
 * Validate events from a tool call or the Game tab.
 * @param events - candidate events.
 * @param limit - most events accepted.
 * @returns the events.
 * @throws {GodotInputError} naming the first invalid event and field.
 */
export function parseInputEvents(events: readonly unknown[], limit: number): GodotInputEvent[] {
  // Zod types absent optional fields as `| undefined`; parsed objects omit them, as GodotInputEvent requires.
  return parseEvents(events, limit, KindEvent).map(event => event as GodotInputEvent)
}

/**
 * Validate the events of a tool call, whose mouse motion may give `dx` or `dy` without `x` and `y`; see
 * {@link placeRelativeMotion}.
 * @param events - candidate events.
 * @param limit - most events accepted.
 * @returns the events.
 * @throws {GodotInputError} naming the first invalid event and field.
 */
export function parseToolInputEvents(events: readonly unknown[], limit: number): ToolInputEvent[] {
  // Zod types absent optional fields as `| undefined`; parsed objects omit them, as ToolInputEvent requires.
  return parseEvents(events, limit, ToolKindEvent).map(event => event as ToolInputEvent)
}

function parseEvents<S extends z.ZodType>(
  events: readonly unknown[], limit: number, kinds: S,
): Array<z.infer<typeof WaitEvent> | z.infer<S>> {
  if (events.length === 0) throw new GodotInputError('events must contain at least one event.')
  if (events.length > limit) throw new GodotInputError(`events may contain at most ${limit} events; split the sequence into several calls.`)
  return events.map((event, index) => {
    const schema = typeof event === 'object' && event !== null && 'wait' in event ? WaitEvent : kinds
    const parsed = schema.safeParse(event)
    if (!parsed.success) {
      const problems = parsed.error.issues.map(issue => issue.path.length === 0 ? issue.message : `${issue.path.join('.')}: ${issue.message}`)
      throw new GodotInputError(`events[${index}] is invalid: ${problems.join('; ')}`)
    }
    return parsed.data
  })
}

/** A game window size in pixels. */
export interface WindowSize {
  /** Width in pixels. */
  readonly width: number
  /** Height in pixels. */
  readonly height: number
}

/** Largest window side Godot renders: its maximum texture size. */
const MAX_WINDOW_SIDE = 16_384

/**
 * Validate the window size of a run request.
 * @param width - requested width in pixels, or undefined.
 * @param height - requested height in pixels, or undefined.
 * @returns the size, or undefined when neither is given.
 * @throws {GodotInputError} when only one is given or either is not an integer from 1 to 16384.
 */
export function parseWindowSize(width: number | undefined, height: number | undefined): WindowSize | undefined {
  if (width === undefined && height === undefined) return undefined
  if (width === undefined || height === undefined) throw new GodotInputError('Give width and height together.')
  for (const side of [width, height]) {
    if (!Number.isInteger(side) || side < 1 || side > MAX_WINDOW_SIDE) {
      throw new GodotInputError(`width and height must be integers from 1 to ${MAX_WINDOW_SIDE}.`)
    }
  }
  return { width, height }
}

/**
 * Whether any event carries a pointer position or motion.
 * @param events - validated events.
 * @returns true when a mouse button or motion event is present.
 */
export function hasPointerEvents(events: readonly ToolInputEvent[]): boolean {
  return events.some(event => 'kind' in event && (event.kind === 'mouse_button' || event.kind === 'mouse_motion'))
}

/**
 * Whether any event names a pointer position.
 * @param events - validated events.
 * @returns true when a mouse button event, or a mouse motion with `x` and `y`, is present.
 */
export function hasPointerPositions(events: readonly ToolInputEvent[]): boolean {
  return events.some(event => 'kind' in event && (event.kind === 'mouse_button' || (event.kind === 'mouse_motion' && event.x !== undefined)))
}

/**
 * Map pointer coordinates from a screenshot's pixels to game window pixels; a screenshot of a region of the window
 * maps into that region. Relative motion scales without the region's offset.
 * @param events - validated events in screenshot pixels.
 * @param frame - the screenshot they refer to.
 * @returns the events in window pixels.
 */
export function screenshotToWindow(events: readonly GodotInputEvent[], frame: ScreenshotFrame): GodotInputEvent[]

/**
 * Map the pointer coordinates of a tool call's events from a screenshot's pixels to game window pixels.
 * @param events - validated events in screenshot pixels, mouse motions possibly without a position.
 * @param frame - the screenshot they refer to.
 * @returns the events in window pixels; a motion without a position keeps none.
 */
export function screenshotToWindow(events: readonly ToolInputEvent[], frame: ScreenshotFrame): ToolInputEvent[]

export function screenshotToWindow(events: readonly ToolInputEvent[], frame: ScreenshotFrame): ToolInputEvent[] {
  const scaleX = (frame.regionWidth ?? frame.windowWidth) / frame.width
  const scaleY = (frame.regionHeight ?? frame.windowHeight) / frame.height
  const left = frame.x ?? 0
  const top = frame.y ?? 0
  return events.map((event) => {
    if (!('kind' in event)) return event
    if (event.kind === 'mouse_button') return { ...event, x: left + event.x * scaleX, y: top + event.y * scaleY }
    if (event.kind !== 'mouse_motion') return event
    return {
      ...event,
      ...event.x === undefined || event.y === undefined ? {} : { x: left + event.x * scaleX, y: top + event.y * scaleY },
      ...event.dx === undefined ? {} : { dx: event.dx * scaleX },
      ...event.dy === undefined ? {} : { dy: event.dy * scaleY },
    }
  })
}

/**
 * Give each mouse motion without a position the window's center as its position, where the pointer of a game that
 * captures the mouse stays.
 * @param events - events in window pixels.
 * @param window - the game window's size.
 * @returns the events, each with a position where it needs one.
 */
export function placeRelativeMotion(events: readonly ToolInputEvent[], window: WindowSize): GodotInputEvent[] {
  return events.map(event => isPlaced(event) ? event : { ...event, x: window.width / 2, y: window.height / 2 })
}

function isPlaced(event: ToolInputEvent): event is GodotInputEvent {
  return !('kind' in event) || event.kind !== 'mouse_motion' || (event.x !== undefined && event.y !== undefined)
}
