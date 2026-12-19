import { describe, expect, it } from 'vitest'
import { gameEvents, type EventArgs } from '../src/input.ts'

const SIZE = { width: 1280, height: 720 }

describe('gameEvents', () => {
  it('turns the events of a step into those of the game', () => {
    expect(gameEvents([
      { key: 'W' }, { key: 'LeftShift', hold: 2 }, { key: 'E', pressed: true }, { key: 'E', pressed: false },
      { button: 'left' }, { button: 'right', x: 10, y: 20, pressed: true }, { button: 'wheel_up', x: 0, y: 720 },
      { dx: 40 }, { x: 5, dy: -3 }, { stick: 'left_y', value: -1 }, { text: 'héllo' }, { wait: 0.5 },
    ], SIZE)).toEqual([
      { kind: 'key', key: 'W', pressed: true, hold: 0.1 },
      { kind: 'key', key: 'LeftShift', pressed: true, hold: 2 },
      { kind: 'key', key: 'E', pressed: true },
      { kind: 'key', key: 'E', pressed: false },
      { kind: 'mouse_button', button: 'left', x: 640, y: 360, pressed: true, hold: 0.1 },
      { kind: 'mouse_button', button: 'right', x: 10, y: 20, pressed: true },
      { kind: 'mouse_button', button: 'wheel_up', x: 0, y: 720, pressed: true },
      { kind: 'mouse_motion', x: 640, y: 360, dx: 40 },
      { kind: 'mouse_motion', x: 5, y: 360, dy: -3 },
      { kind: 'joy_axis', axis: 1, value: -1 },
      { kind: 'text', text: 'héllo' },
      { wait: 0.5 },
    ])
  })

  it('refuses what the game could not take', () => {
    const refused: readonly (readonly EventArgs[])[] = [
      [], Array.from({ length: 65 }, () => ({ wait: 1 })), [{}], [{ key: 'W', text: 'x' }], [{ key: 'W', dx: 1 }], [{ key: 'W', hold: 0 }], [{ button: 'left', hold: 61 }], [{ wait: 0 }],
      [{ wait: Number.NaN }], [{ stick: 'left_x' }], [{ stick: 'left_x', value: 1.5 }], [{ button: 'left', x: 1281 }], [{ y: -1 }], [{ x: -1 }], [{ button: 'left', y: 721 }],
    ]
    for (const events of refused) expect(() => gameEvents(events, SIZE), JSON.stringify(events)).toThrow(expect.objectContaining({ code: 'UNREAL_ARGUMENT' }))
  })
})
