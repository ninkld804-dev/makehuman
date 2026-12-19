// @vitest-environment jsdom
/** A closed portalled menu re-rendered by a busy owner schedules no render of its own. */
import { useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Menu } from '../src/client/Menu.tsx'

afterEach(() => { document.body.replaceChildren() })

/** Resolve once the macrotasks that React's scheduler queued so far have run. */
async function idle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
}

it('follows an owner that renders on every frame of a backlog without an update-depth error', async () => {
  let frame = 0
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const getSnapshot = (): number => frame
  function Owner() {
    const current = useSyncExternalStore(subscribe, getSnapshot)
    return (
      <Menu open={false} portal onClose={vi.fn()} anchor={<button type="button">More {current}</button>}>
        <span>Views</span>
      </Menu>
    )
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  root.render(<Owner />)
  await idle()
  // Frames arrive back to back, as queued stream messages do: React renders each one
  // synchronously in a microtask and gets no macrotask for Default-priority work between them.
  const failures: unknown[] = []
  for (let next = 1; next <= 120; next++) {
    frame = next
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        failures.push(error)
      }
    }
    for (let drain = 0; drain < 4; drain++) await Promise.resolve()
  }
  await idle()
  expect(failures).toEqual([])
  expect(container.textContent).toBe('More 120')
  root.unmount()
})
