/**
 * The input events of a play step: their schema, and the events that the game receives.
 * @module @deepseek-ai/dsh-unreal/src/input
 */
import type { GodotInputEvent } from '@deepseek-ai/dsh-godot'
import type { InferValue } from '@deepseek-ai/dsh-tools'
import { argumentError } from './errors.ts'

/** Most events of one step. */
const MAX_EVENTS = 64

/** Longest wait or hold of one event, in seconds. */
const MAX_SECONDS = 60

/** How long a key or a button stays down when the event names no time, in seconds. */
const TAP_SECONDS = 0.1

/** One input event as a call gives it. */
export const EVENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    key: { type: 'string', description: 'A key by its Unreal name, such as W, SpaceBar, LeftShift, Left, Enter, Escape, or Gamepad_FaceButton_Bottom.' },
    button: { type: 'string', enum: ['left', 'right', 'middle', 'wheel_up', 'wheel_down'], description: 'A mouse button or wheel step, at x and y.' },
    hold: { type: 'number', description: 'key, button: seconds to hold it down. Default: 0.1. The next event does not wait for the release.' },
    pressed: { type: 'boolean', description: 'key, button: true presses it until a later event with false releases it, instead of hold.' },
    x: { type: 'number', description: 'Mouse position in pixels of the game\'s picture, from the left. Default: the middle.' },
    y: { type: 'number', description: 'Mouse position from the top.' },
    dx: { type: 'number', description: 'Mouse movement to the right in pixels, such as to turn the camera.' },
    dy: { type: 'number', description: 'Mouse movement down in pixels.' },
    stick: { type: 'string', enum: ['left_x', 'left_y', 'right_x', 'right_y'], description: 'A gamepad stick\'s axis, moved to value.' },
    value: { type: 'number', description: 'stick: -1 to 1; 0 lets go.' },
    text: { type: 'string', description: 'Characters to type into a focused text field.' },
    wait: { type: 'number', description: 'Seconds until the next event.' },
  },
} as const

/** One input event as a call gives it. */
export type EventArgs = InferValue<typeof EVENT_SCHEMA>

/** The gamepad axes of the harness protocol, by the names of the schema. */
const STICKS = { left_x: 0, left_y: 1, right_x: 2, right_y: 3 } as const

function seconds(value: number, name: string): number {
  if (!(value > 0 && value <= MAX_SECONDS)) throw argumentError(`${name} must be more than 0 and at most ${MAX_SECONDS} seconds.`)
  return value
}

/** The event that the game receives. */
function gameEvent(event: EventArgs, size: { readonly width: number; readonly height: number }): GodotInputEvent {
  const { key, button, stick, text, wait, dx, dy } = event
  const moves = button === undefined && (event.x !== undefined || event.y !== undefined || dx !== undefined || dy !== undefined)
  const kinds = [key, button, stick, text, wait].filter(kind => kind !== undefined).length + (moves ? 1 : 0)
  if (kinds !== 1) throw argumentError('Each event needs exactly one of key, button, stick, text, wait, or a mouse movement with x and y or dx and dy.')
  if (wait !== undefined) return { wait: seconds(wait, 'wait') }
  if (text !== undefined) return { kind: 'text', text }
  if (stick !== undefined) {
    const { value } = event
    if (value === undefined || !(value >= -1 && value <= 1)) throw argumentError('stick needs a value from -1 to 1.')
    return { kind: 'joy_axis', axis: STICKS[stick], value }
  }
  const press = event.pressed === undefined
    ? { pressed: true, hold: seconds(event.hold ?? TAP_SECONDS, 'hold') }
    : { pressed: event.pressed }
  if (key !== undefined) return { kind: 'key', key, ...press }
  const x = event.x ?? size.width / 2
  const y = event.y ?? size.height / 2
  if (!(x >= 0 && x <= size.width && y >= 0 && y <= size.height)) {
    throw argumentError(`x and y must lie in the game's picture, ${size.width}x${size.height}.`)
  }
  if (button !== undefined) return { kind: 'mouse_button', button, x, y, ...button.startsWith('wheel') ? { pressed: true } : press }
  return { kind: 'mouse_motion', x, y, ...dx === undefined ? {} : { dx }, ...dy === undefined ? {} : { dy } }
}

/**
 * Check a step's events.
 * @param events - the events as the call gives them.
 * @param size - the size of the game's picture.
 * @returns the events that the game receives.
 * @throws {UnrealError} `UNREAL_ARGUMENT` for an event that the game could not take.
 */
export function gameEvents(events: readonly EventArgs[], size: { readonly width: number; readonly height: number }): GodotInputEvent[] {
  if (events.length === 0 || events.length > MAX_EVENTS) throw argumentError(`events needs 1 to ${MAX_EVENTS} events.`)
  return events.map(event => gameEvent(event, size))
}
