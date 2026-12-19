// @vitest-environment jsdom
/**
 * The buttons in the middle of a game project's tile: Start developing alone while the project's folder holds no game,
 * the Play button and Keep developing once it holds one, the Play button alone while it cannot be read, and neither
 * until the first read settles; the folder is read again when the window regains focus or becomes visible, and every
 * 5 seconds while the window shows and the folder holds no game or cannot be read, and a dialog stays open while the
 * folder changes. Keep developing's dialog gives the start of a prompt that continues the game and copies it without
 * the mark where the user goes on.
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { en } from '../src/client/locales.ts'
import { mountButtons, settle, shown, TOOLS } from './project-buttons-fixture.client.tsx'

afterEach(cleanup)

/** The text of each button on the tile, in order. */
const buttons = (): (string | null)[] => screen.queryAllByRole('button').map(button => button.textContent)

const KEEP = 'Keep developing my Dungeon Crawler Demo. Look at what the game has so far and keep to its style, then '

it('shows Start developing alone while the folder holds no game, then the Play button and Keep developing', async () => {
  const { projectState } = mountButtons(['empty', 'started', 'unreadable'])
  expect(buttons()).toEqual([])
  await settle()
  expect(projectState).toHaveBeenCalledWith('/Users/me/Games/Dungeon Crawler Demo')
  expect(buttons()).toEqual([en['start.button']])
  expect(screen.getByRole('button', { name: 'Start developing Dungeon Crawler Demo' })).toBeTruthy()
  act(() => { window.dispatchEvent(new Event('focus')) })
  await settle()
  expect(buttons()).toEqual(['Play Dungeon Crawler Demo', en['keep.button']])
  expect(screen.getByRole('button', { name: 'Keep developing Dungeon Crawler Demo' })).toBeTruthy()
  // A window that becomes visible reads again; a folder that cannot be read offers the Play button alone.
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  try {
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
  } finally {
    Reflect.deleteProperty(document, 'visibilityState')
  }
  expect(projectState).toHaveBeenCalledTimes(3)
  expect(buttons()).toEqual(['Play Dungeon Crawler Demo'])
})

it('reads a folder without a game, or that cannot be read, again 5 seconds after each read while the window shows', async () => {
  vi.useFakeTimers()
  let visibility: DocumentVisibilityState = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  const wait = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
  try {
    const { projectState } = mountButtons(['empty', 'unreadable', 'started'])
    await wait(0)
    expect(buttons()).toEqual([en['start.button']])
    await wait(4999)
    expect(projectState).toHaveBeenCalledOnce()
    // The read comes without a focus or visibility change.
    await wait(1)
    expect(projectState).toHaveBeenCalledTimes(2)
    expect(buttons()).toEqual(['Play Dungeon Crawler Demo'])
    // A hidden window reads nothing until it shows again.
    visibility = 'hidden'
    await wait(5000)
    expect(projectState).toHaveBeenCalledTimes(2)
    visibility = 'visible'
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(0)
    expect(buttons()).toEqual(['Play Dungeon Crawler Demo', en['keep.button']])
    // A folder that holds a game is read again only when the window regains focus or becomes visible.
    await wait(60_000)
    expect(projectState).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'visibilityState')
  }
})

it('keeps Start developing\'s dialog open while the agent starts the game, then shows the game\'s buttons', async () => {
  mountButtons(['empty', 'started'])
  fireEvent.click(await screen.findByRole('button', { name: 'Start developing Dungeon Crawler Demo' }))
  const dialog = screen.getByRole('dialog', { name: 'Start developing Dungeon Crawler Demo' })
  act(() => { window.dispatchEvent(new Event('focus')) })
  await settle()
  expect(screen.getByRole('dialog')).toBe(dialog)
  fireEvent.click(within(dialog).getAllByRole('button', { name: en['develop.close'] })[0]!)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(buttons()).toEqual(['Play Dungeon Crawler Demo', en['keep.button']])
})

it('gives Keep developing\'s prompt, which continues the game, and copies it without the mark where the user goes on', async () => {
  const { copyText } = mountButtons(['started'])
  fireEvent.click(await screen.findByRole('button', { name: 'Keep developing Dungeon Crawler Demo' }))
  const dialog = screen.getByRole('dialog', { name: 'Keep developing Dungeon Crawler Demo' })
  expect(within(dialog).getByText('Copy the start of a prompt, then paste it into Claude Code and finish it with what you want next.'))
    .toBeTruthy()
  expect(within(dialog).getByText(TOOLS)).toBeTruthy()
  expect(shown(dialog)).toBe(`${KEEP}finish in Claude Code`)
  fireEvent.click(within(dialog).getByRole('button', { name: en['develop.copy'] }))
  await settle()
  expect(copyText).toHaveBeenCalledWith(`${TOOLS}\n\n${KEEP}`)
  expect(within(dialog).getByRole('button', { name: 'Copied. Paste it into Claude Code' })).toBeTruthy()
  const steps = within(within(dialog).getByRole('list', { name: en['develop.steps'] })).getAllByRole('listitem')
  expect(steps.map(step => [step.textContent, step.hasAttribute('data-done')])).toEqual([
    ['Copy the prompt', true],
    ['Paste it into Claude Code', false],
    ['Finish the sentence with your idea, then send it', false],
  ])
  // A dialog opened again starts with the prompt not yet copied.
  fireEvent.click(within(dialog).getAllByRole('button', { name: en['develop.close'] })[0]!)
  fireEvent.click(screen.getByRole('button', { name: 'Keep developing Dungeon Crawler Demo' }))
  expect(screen.getByRole('button', { name: en['develop.copy'] })).toBeTruthy()
})
