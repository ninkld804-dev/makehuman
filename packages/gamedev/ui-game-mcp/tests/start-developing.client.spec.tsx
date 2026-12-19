// @vitest-environment jsdom
/**
 * Start developing's dialog, which a game project's tile opens while the project's folder holds no game: it loads every
 * choice's picture as it opens, offers a dimension first and then the cameras and art styles of the chosen one as
 * picture cards, writes the prompt under them as the choices change, and copies the prompt, or selects it for a
 * keyboard copy when the host refuses; Advanced leaves the whole game to the user.
 */
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { en } from '../src/client/locales.ts'
import { START_PICTURES } from '../src/client/start-art.ts'
import { mountButtons as mount, settle, shown, TOOLS } from './project-buttons-fixture.client.tsx'

afterEach(cleanup)

/** Open the dialog. */
async function open(): Promise<HTMLElement> {
  const start = await screen.findByRole('button', { name: 'Start developing Dungeon Crawler Demo' })
  fireEvent.click(start)
  return screen.getByRole('dialog', { name: 'Start developing Dungeon Crawler Demo' })
}

/**
 * The options of one of the dialog's choices.
 * @param dialog - the dialog.
 * @param legend - the choice's name.
 * @returns the options' names, in order.
 */
function options(dialog: HTMLElement, legend: string): string[] {
  return within(within(dialog).getByRole('group', { name: legend })).getAllByRole('radio').map(radio => radio.getAttribute('aria-labelledby') ?? '')
    .map(id => document.getElementById(id)?.textContent ?? '')
}

it('offers the dimension first, then the cameras and art styles that the chosen dimension suits', async () => {
  mount(['empty'])
  const dialog = await open()
  expect(within(dialog).getByText('Pick a few basics to begin a prompt, then paste it into Claude Code and finish it with your idea.')).toBeTruthy()
  expect(options(dialog, en['start.dimension'])).toEqual(['2D', '2.5D', '3D'])
  expect(within(dialog).queryByRole('group', { name: en['start.camera'] })).toBeNull()
  expect(within(dialog).getByText(en['start.pickDimension'])).toBeTruthy()
  expect(shown(dialog)).toBe('Create my Dungeon Crawler Demo as a game, where the player finish in Claude Code')

  fireEvent.click(within(dialog).getByRole('radio', { name: '3D' }))
  expect(options(dialog, en['start.camera'])).toEqual(['First-person', 'Third-person', 'Top-down'])
  expect(options(dialog, en['start.style'])).toEqual(['Low poly', 'Toon', 'Voxel', 'Realistic'])
  expect(within(dialog).getByRole('radio', { name: 'First-person' }).getAttribute('aria-describedby')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('radio', { name: 'First-person' }))
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Low poly' }))
  expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Low poly' }).checked).toBe(true)
  expect(shown(dialog)).toBe('Create my Dungeon Crawler Demo as a 3D first-person game in a low-poly style, where the player finish in Claude Code')

  // 2D has neither first-person nor low poly, so both are cleared; top-down stays where both offer it.
  fireEvent.click(within(dialog).getByRole('radio', { name: '2D' }))
  expect(options(dialog, en['start.camera'])).toEqual(['Side view', 'Top-down'])
  expect(options(dialog, en['start.style'])).toEqual(['Pixel art', 'Hand-drawn', 'Flat vector'])
  expect(within(dialog).getAllByRole<HTMLInputElement>('radio').filter(radio => radio.checked).map(radio => radio.value)).toEqual(['2d'])
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Top-down' }))
  fireEvent.click(within(dialog).getByRole('radio', { name: '3D' }))
  expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Top-down' }).checked).toBe(true)
  expect(shown(dialog)).toBe('Create my Dungeon Crawler Demo as a 3D top-down game, where the player finish in Claude Code')
})

it('loads every choice\'s picture as the dialog opens, before a dimension shows its cameras and art styles', async () => {
  const loads = vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
  try {
    mount(['empty'])
    await settle()
    expect(loads).not.toHaveBeenCalled()
    await open()
    expect(START_PICTURES).toHaveLength(17)
    expect(new Set(loads.mock.calls.map(([src]) => src))).toEqual(new Set(START_PICTURES))
  } finally {
    loads.mockRestore()
  }
})

it('copies the prompt without the mark where the user goes on, and marks the first step done', async () => {
  const { copyText } = mount(['empty'])
  const dialog = await open()
  fireEvent.click(within(dialog).getByRole('radio', { name: '2.5D' }))
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Isometric' }))
  fireEvent.click(within(dialog).getByRole('button', { name: en['develop.copy'] }))
  await settle()
  expect(copyText).toHaveBeenCalledWith(`${TOOLS}\n\nCreate my Dungeon Crawler Demo as a 2.5D isometric game, where the player `)
  expect(within(dialog).getByRole('button', { name: 'Copied. Paste it into Claude Code' })).toBeTruthy()
  const steps = within(within(dialog).getByRole('list', { name: en['develop.steps'] })).getAllByRole('listitem')
  expect(steps.map(step => [step.textContent, step.hasAttribute('data-done')])).toEqual([
    ['Copy the prompt', true],
    ['Paste it into Claude Code', false],
    ['Finish the sentence with your idea, then send it', false],
  ])
})

it('selects the prompt for a keyboard copy when the host refuses the clipboard write', async () => {
  mount(['empty'], false)
  const dialog = await open()
  fireEvent.click(within(dialog).getByRole('button', { name: en['develop.copy'] }))
  await settle()
  expect(within(dialog).getByRole('button', { name: en['develop.copyFailed'] })).toBeTruthy()
  const selected = window.getSelection()?.toString() ?? ''
  expect(selected).toContain(TOOLS)
  expect(selected).toContain('Create my Dungeon Crawler Demo as a game, where the player ')
  expect(selected).not.toContain('finish in Claude Code')
})

it('gives only the first words in Advanced', async () => {
  const { copyText } = mount(['empty'])
  const dialog = await open()
  fireEvent.click(within(dialog).getByRole('radio', { name: '3D' }))
  fireEvent.click(within(dialog).getByRole('tab', { name: en['start.advanced'] }))
  expect(within(dialog).queryByRole('group', { name: en['start.dimension'] })).toBeNull()
  expect(within(dialog).getByText('Skip the choices: copy the first words and describe your whole game in Claude Code.')).toBeTruthy()
  expect(shown(dialog)).toBe('Create my Dungeon Crawler Demo as a finish in Claude Code')
  fireEvent.click(within(dialog).getByRole('button', { name: en['develop.copy'] }))
  await settle()
  expect(copyText).toHaveBeenCalledWith(`${TOOLS}\n\nCreate my Dungeon Crawler Demo as a `)
  // Quick start keeps the choices made before.
  fireEvent.click(within(dialog).getByRole('tab', { name: en['start.quick'] }))
  expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: '3D' }).checked).toBe(true)
})
