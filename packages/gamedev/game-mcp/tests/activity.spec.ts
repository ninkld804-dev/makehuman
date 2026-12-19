/** The connected agents' entry of `game-mcp/activity`: running calls and when the latest one started or ended. */
import { expect, it } from 'vitest'
import { CONNECTED_AGENTS_ACTIVITY, CallActivity } from '../src/activity.ts'

it('counts overlapping calls and keeps the time the latest one started or ended', () => {
  let clock = 100
  const calls = new CallActivity(() => clock)
  expect(calls.report()).toEqual({ source: CONNECTED_AGENTS_ACTIVITY, busy: false })
  const first = calls.begin()
  clock = 200
  const second = calls.begin()
  expect(calls.report()).toEqual({ source: CONNECTED_AGENTS_ACTIVITY, busy: true, lastBusyAt: 200 })
  clock = 300
  first[Symbol.dispose]()
  first[Symbol.dispose]()
  expect(calls.report()).toEqual({ source: CONNECTED_AGENTS_ACTIVITY, busy: true, lastBusyAt: 300 })
  clock = 400
  second[Symbol.dispose]()
  expect(calls.report()).toEqual({ source: CONNECTED_AGENTS_ACTIVITY, busy: false, lastBusyAt: 400 })
})
