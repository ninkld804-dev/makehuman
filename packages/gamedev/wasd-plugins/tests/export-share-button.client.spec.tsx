// @vitest-environment jsdom
/**
 * The Export / Share button of the Session header and the New Session row: shown for a game project's Session the Peer
 * may prompt, in the New Session row only while the Session is blank, it opens a dialog with three choices. Sharing on
 * Explore or with a private link names the last release and whether the choice changes who can find the game, takes
 * notes, lists the Windows and macOS builds every share includes and offers the Web build as the one platform to check,
 * offers a new game once the project has one, says when the folder is a copy, and asks the agent to share; exporting
 * takes the platforms, desktop, Web, and mobile, and asks the agent to build them. In the projects view the button
 * names its project, and the dialog shows the prompt for the agent that builds the game instead, with the project
 * folder among the tools' arguments, to copy or, where the window refuses the clipboard, to select.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  ExportShareButton, ProjectExportShareButton, type ExportShareButtonProps, type ExportShareInjected, type ExportSharePlacement,
  type ProjectExportShareButtonProps, type ProjectExportShareInjected,
} from '../src/client/ExportShareButton.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { agentPrompt, exportCalls, shareArguments } from '../src/client/mount.ts'
import type { WasdProjectView } from '../src/types.ts'

afterEach(() => { cleanup() })

const t = makeTranslate(en)
const SESSION = brandString<SessionId>('session-1')
const PUBLIC_GAME: WasdProjectView = { godot: true, game: { title: 'Neon Drift', url: 'https://site.test/games/neon', version: 3, visibility: 'public' } }
const PRIVATE_GAME: WasdProjectView = { godot: true, game: { title: 'Neon Drift', url: 'https://site.test/games/neon-x7k2', version: 2, visibility: 'private' } }

function button(options: {
  readonly path?: string
  readonly mayPrompt?: boolean
  readonly placement?: ExportSharePlacement
  readonly blank?: boolean
  readonly view?: WasdProjectView
  readonly startShare?: ExportShareInjected['startShare']
  readonly startExport?: ExportShareInjected['startExport']
} = {}) {
  const session = createSnapshotStore({ ...sessionSnapshot(SESSION), blank: options.blank ?? false })
  const workspaces = createSnapshotStore<WorkspaceSnapshot>({
    items: options.path === undefined ? [] : [{
      workspaceId: brandString<WorkspaceId>('w1'), path: options.path, title: 'Game', sessionIds: [SESSION],
      createdAt: '2026-11-09T00:00:00Z', updatedAt: '2026-11-09T00:00:00Z',
    }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  })
  const readProject = vi.fn<ExportShareInjected['readProject']>(() => Promise.resolve({ view: options.view ?? { godot: true } }))
  const startShare = vi.fn<ExportShareInjected['startShare']>(options.startShare ?? (() => Promise.resolve(undefined)))
  const startExport = vi.fn<ExportShareInjected['startExport']>(options.startExport ?? (() => Promise.resolve(undefined)))
  const props: ExportShareButtonProps = {
    ...({} as ExportShareButtonProps),
    sessionId: SESSION,
    useWorkspaces: bindSnapshotSelector(workspaces),
    useAccess: () => options.mayPrompt ?? true,
    useSession: bindSnapshotSelector(session),
    t,
    placement: options.placement ?? 'header',
    readProject,
    startShare,
    startExport,
  }
  render(<ExportShareButton {...props} />)
  return { readProject, startShare, startExport }
}

async function openDialog(): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['share.button'] })) })
  return screen.getByRole('dialog', { name: en['share.title'] })
}

async function confirm(dialog: HTMLElement, label: string): Promise<void> {
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: label })) })
}

/** The text of the element an attribute of a control names, as assistive technology reads it. */
function named(control: HTMLElement, attribute: 'aria-labelledby' | 'aria-describedby'): string | undefined {
  const id = control.getAttribute(attribute)
  return id === null ? undefined : document.getElementById(id)?.textContent ?? undefined
}

const name = (box: HTMLInputElement): string | undefined => named(box, 'aria-labelledby')
const description = (box: HTMLInputElement): string | undefined => named(box, 'aria-describedby')
/** The platform whose mark the checkbox's row shows. */
const mark = (box: HTMLInputElement): string | null | undefined => box.closest('label')?.querySelector('[data-platform-logo]')?.getAttribute('data-platform-logo')

describe('ExportShareButton', () => {
  it('shows only for a game project Session the Peer may prompt', () => {
    button({})
    expect(screen.queryByRole('button', { name: en['share.button'] })).toBeNull()
    cleanup()
    button({ path: '/games/neon', mayPrompt: false })
    expect(screen.queryByRole('button', { name: en['share.button'] })).toBeNull()
    cleanup()
    button({ path: '/games/neon' })
    expect(screen.getByRole('button', { name: en['share.button'] }).title).toBe(en['share.tooltip'])
  })

  it('shows in the New Session row only while the Session is blank, and in the header either way', () => {
    button({ path: '/games/neon', placement: 'newSession', blank: true })
    expect(screen.getByRole('button', { name: en['share.button'] }).getAttribute('data-placement')).toBe('newSession')
    cleanup()
    // A Session that is no longer blank shows its header, which has the button.
    button({ path: '/games/neon', placement: 'newSession', blank: false })
    expect(screen.queryByRole('button', { name: en['share.button'] })).toBeNull()
    cleanup()
    button({ path: '/games/neon', placement: 'header', blank: true })
    expect(screen.getByRole('button', { name: en['share.button'] }).getAttribute('data-placement')).toBe('header')
  })

  it('offers the three choices, starting on Explore, and asks the agent to share there with the notes and the Web build', async () => {
    const { readProject, startShare } = button({ path: '/games/neon', view: PUBLIC_GAME })
    const dialog = await openDialog()
    expect(readProject).toHaveBeenCalledWith('/games/neon')
    const choices = within(dialog).getByRole('radiogroup', { name: en['share.choice'] })
    expect(within(choices).getAllByRole('radio').map(radio => radio.getAttribute('value'))).toEqual(['explore', 'private', 'export'])
    expect(within(choices).getByRole<HTMLInputElement>('radio', { name: new RegExp(en['share.explore'], 'u') }).checked).toBe(true)
    expect(within(dialog).getByText(/Latest release: version 3 · On Explore/u)).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: en['share.open'] }).getAttribute('href')).toBe('https://site.test/games/neon')
    const notes = within(dialog).getByRole('textbox', { name: en['share.notes'] })
    expect(notes.getAttribute('aria-describedby')).toBeTruthy()
    fireEvent.change(notes, { target: { value: '  New boss  ' } })
    // The Web build starts checked, as recommended.
    const web = within(dialog).getByRole<HTMLInputElement>('checkbox', { name: en['share.web'] })
    expect(web.checked).toBe(true)
    await confirm(dialog, en['share.confirmExplore'])
    expect(startShare).toHaveBeenCalledWith(SESSION, { visibility: 'public', notes: 'New boss', target: 'linked', web: true })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shares a private link, and says when the choice takes the game off Explore or puts it on', async () => {
    const shared = button({ path: '/games/neon', view: PUBLIC_GAME })
    let dialog = await openDialog()
    expect(within(dialog).queryByText(t('share.toPrivate', { title: 'Neon Drift' }))).toBeNull()
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(en['share.private'], 'u') }))
    expect(within(dialog).getByText(t('share.toPrivate', { title: 'Neon Drift' }))).toBeTruthy()
    await confirm(dialog, en['share.confirmPrivate'])
    expect(shared.startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'private', notes: '', target: 'linked', web: true })
    cleanup()

    // A private game's dialog starts on the private link, and Explore says the game joins it.
    const unlisted = button({ path: '/games/neon', view: PRIVATE_GAME })
    dialog = await openDialog()
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: new RegExp(en['share.private'], 'u') }).checked).toBe(true)
    expect(within(dialog).getByText(/Latest release: version 2 · Private link/u)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(en['share.explore'], 'u') }))
    expect(within(dialog).getByText(t('share.toPublic', { title: 'Neon Drift' }))).toBeTruthy()
    await confirm(dialog, en['share.confirmExplore'])
    expect(unlisted.startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'public', notes: '', target: 'linked', web: true })
  })

  it('exports for the checked platforms, the two desktop ones at first, and needs at least one', async () => {
    const { startExport, startShare } = button({ path: '/games/neon' })
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(en['share.export'], 'u') }))
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    expect(within(dialog).getByText(en['export.where'])).toBeTruthy()
    const boxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes.map(name)).toEqual([en['desktop.windows'], en['desktop.macos'], en['export.web'], en['export.android'], en['export.ios']])
    expect(boxes.map(box => box.checked)).toEqual([true, true, false, false, false])
    // Each row shows its platform's mark, and its checkbox is described by what the platform builds.
    expect(boxes.map(mark)).toEqual(['windows', 'macos', 'web', 'android', 'ios'])
    expect(boxes.map(description)).toEqual([
      en['export.windowsHint'], en['export.macosHint'], en['export.webHint'], en['export.androidHint'], en['export.iosHint'],
    ])
    const [windows, macos] = boxes as [HTMLInputElement, HTMLInputElement]
    fireEvent.click(windows)
    fireEvent.click(macos)
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: en['share.confirmExport'] }).disabled).toBe(true)
    // The platforms build in the order the list shows them, whatever order they were checked in.
    fireEvent.click(within(dialog).getByRole('checkbox', { name: en['export.ios'] }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: en['export.web'] }))
    fireEvent.click(macos)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: en['export.android'] }))
    await confirm(dialog, en['share.confirmExport'])
    expect(startExport).toHaveBeenCalledWith(SESSION, ['macos', 'web', 'android', 'ios'])
    expect(startShare).not.toHaveBeenCalled()
  })

  it('lists the desktop builds every share includes, each with its mark, and offers the Web build as the one platform to check', async () => {
    button({ path: '/games/neon' })
    const dialog = await openDialog()
    const platforms = within(dialog).getByRole('group', { name: en['share.platforms'] })
    // Windows and macOS are rows without a control.
    const included = [...platforms.querySelectorAll('[data-included]')]
    expect(included.map(row => row.querySelector('[data-platform-logo]')?.getAttribute('data-platform-logo'))).toEqual(['windows', 'macos'])
    expect(included.map(row => row.textContent)).toEqual([en['desktop.windows'] + en['share.included'], en['desktop.macos'] + en['share.included']])
    const boxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes.map(name)).toEqual([en['share.web']])
    expect(boxes.map(mark)).toEqual(['web'])
    expect(boxes.map(description)).toEqual([en['share.webHint']])
    expect(within(platforms).getByText(en['share.platformsHint'])).toBeTruthy()
  })

  it('offers to release as a new game once the project has a game', async () => {
    const { startShare } = button({ path: '/games/neon' })
    let dialog = await openDialog()
    expect(within(dialog).queryByRole('checkbox', { name: en['share.newGame'] })).toBeNull()
    await confirm(dialog, en['share.confirmExplore'])
    expect(startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'public', notes: '', target: 'linked', web: true })
    cleanup()

    const released = button({ path: '/games/neon', view: PUBLIC_GAME })
    dialog = await openDialog()
    const newGame = within(dialog).getByRole<HTMLInputElement>('checkbox', { name: en['share.newGame'] })
    expect(newGame.checked).toBe(false)
    expect(within(dialog).getByText(t('share.newGameHint', { title: 'Neon Drift' }))).toBeTruthy()
    fireEvent.click(newGame)
    // Unchecking the Web build releases the downloads only.
    fireEvent.click(within(dialog).getByRole('checkbox', { name: en['share.web'] }))
    // A new game starts with the visibility chosen, so nothing changes for the existing game.
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(en['share.private'], 'u') }))
    expect(within(dialog).queryByText(t('share.toPrivate', { title: 'Neon Drift' }))).toBeNull()
    await confirm(dialog, en['share.confirmPrivate'])
    expect(released.startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'private', notes: '', target: 'new', web: false })
    // The choices start over each time the dialog opens, the Web build checked again.
    dialog = await openDialog()
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: en['share.newGame'] }).checked).toBe(false)
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: new RegExp(en['share.explore'], 'u') }).checked).toBe(true)
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: en['share.web'] }).checked).toBe(true)
  })

  it('says when the folder shares its game with another, and sends the choice of the same game unless a new game is checked', async () => {
    const view: WasdProjectView = { ...PUBLIC_GAME, sharedWith: '/games/neon' }
    const { startShare } = button({ path: '/games/neon copy', view })
    let dialog = await openDialog()
    expect(within(dialog).getByText(t('share.copy', { folder: '/games/neon' }))).toBeTruthy()
    await confirm(dialog, en['share.confirmExplore'])
    expect(startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'public', notes: '', target: 'same', web: true })
    dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('checkbox', { name: en['share.newGame'] }))
    await confirm(dialog, en['share.confirmExplore'])
    expect(startShare).toHaveBeenLastCalledWith(SESSION, { visibility: 'public', notes: '', target: 'new', web: true })
  })

  it('keeps the dialog open with the reason when the prompt is refused, and refuses a project without project.godot', async () => {
    button({ path: '/games/neon', startShare: () => Promise.resolve('The Session is not open.'), startExport: () => Promise.resolve('Busy.') })
    let dialog = await openDialog()
    await confirm(dialog, en['share.confirmExplore'])
    expect(screen.getByRole('alert').textContent).toBe('Could not start sharing. The Session is not open.')
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(en['share.export'], 'u') }))
    await confirm(dialog, en['share.confirmExport'])
    expect(screen.getByRole('alert').textContent).toBe('Could not start the export. Busy.')
    cleanup()
    button({ path: '/games/empty', view: { godot: false } })
    dialog = await openDialog()
    expect(screen.getByText(en['share.notGodot'])).toBeTruthy()
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: en['share.confirmExplore'] }).disabled).toBe(true)
  })
})

/**
 * The button of a project in the projects view, whose prompt the real rules write.
 * @param options - the project's state and the window's clipboard.
 * @returns the injected operations.
 */
function projectButton(options: { readonly view?: WasdProjectView; readonly copyText?: ProjectExportShareInjected['copyText'] } = {}) {
  const readProject = vi.fn<ProjectExportShareInjected['readProject']>(() => Promise.resolve({ view: options.view ?? { godot: true } }))
  const prompt = vi.fn<ProjectExportShareInjected['prompt']>((projectDir, action) => agentPrompt(t, projectDir, action))
  const copyText = vi.fn<ProjectExportShareInjected['copyText']>(options.copyText ?? (() => Promise.resolve(true)))
  const props: ProjectExportShareButtonProps = {
    ...({} as ProjectExportShareButtonProps),
    workspaceId: brandString<WorkspaceId>('w1'),
    projectDir: '/games/neon',
    title: 'Neon Drift',
    t,
    readProject,
    prompt,
    copyText,
  }
  render(<ProjectExportShareButton {...props} />)
  return { readProject, prompt, copyText }
}

async function openProjectDialog(): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Export / Share Neon Drift' })) })
  return screen.getByRole('dialog', { name: en['share.title'] })
}

describe('ProjectExportShareButton', () => {
  it('names its project, and shows the prompt for the agent that builds the game instead of asking a Session', async () => {
    const { readProject, prompt, copyText } = projectButton({ view: PUBLIC_GAME })
    expect(screen.getByRole('button', { name: 'Export / Share Neon Drift' }).getAttribute('data-placement')).toBe('project')
    const dialog = await openProjectDialog()
    expect(readProject).toHaveBeenCalledWith('/games/neon')
    fireEvent.change(within(dialog).getByRole('textbox', { name: en['share.notes'] }), { target: { value: '  New boss  ' } })
    await confirm(dialog, en['agent.createPrompt'])
    const share = { kind: 'share', request: { visibility: 'public', notes: 'New boss', target: 'linked', web: true } } as const
    expect(prompt).toHaveBeenCalledExactlyOnceWith('/games/neon', share)
    const field = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: en['agent.prompt'] })
    expect(field.readOnly).toBe(true)
    expect(field.value).toBe(agentPrompt(t, '/games/neon', share))
    expect(document.activeElement).toBe(field)
    expect(within(dialog).getByText(en['agent.promptDescription'])).toBeTruthy()
    await confirm(dialog, en['agent.copy'])
    expect(copyText).toHaveBeenCalledWith(field.value)
    expect(within(dialog).getByRole('button', { name: en['agent.copied'] })).toBeTruthy()
  })

  it('goes back to the choice it made, and selects the prompt when the window refuses the clipboard', async () => {
    const { prompt } = projectButton({ copyText: () => Promise.resolve(false) })
    const dialog = await openProjectDialog()
    const exportChoice = () => within(dialog).getByRole<HTMLInputElement>('radio', { name: new RegExp(en['share.export'], 'u') })
    fireEvent.click(exportChoice())
    await confirm(dialog, en['agent.createPrompt'])
    expect(prompt).toHaveBeenCalledExactlyOnceWith('/games/neon', { kind: 'export', platforms: ['windows', 'macos'] })
    const field = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: en['agent.prompt'] })
    expect(field.value).toContain('- `wasd_export_desktop` {"project":"/games/neon","platforms":["windows","macos"]}')
    await confirm(dialog, en['agent.copy'])
    expect(within(dialog).getByRole('button', { name: en['agent.copyFailed'] })).toBeTruthy()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
    await confirm(dialog, en['agent.back'])
    expect(exportChoice().checked).toBe(true)
    expect(document.activeElement).toBe(exportChoice())
  })
})

describe('prompt copy', () => {
  const SHARE_KEYS = [
    'share.prompt', 'share.promptWithNotes', 'share.promptNewGame', 'share.promptNewGameWithNotes', 'share.promptSameGame', 'share.promptSameGameWithNotes',
  ] as const

  it('asks the agent, in every language, to release or export the game as it is and to report the Web check instead of fixing it', () => {
    for (const key of SHARE_KEYS) {
      expect(en[key], key).toContain('Keep the game as it is: change none of its files, and if wasd_release_game stops because its Web check found problems, tell me what the check found instead of fixing them.')
    }
    expect(en['export.prompt']).toContain('without changing any of its files')
    // Each translation names the release tool in that sentence as well as in the call it asks for.
    for (const [language, copy] of Object.entries({ zh, ja, es, fr, de, ru, pt })) {
      for (const key of SHARE_KEYS) expect(copy[key].split('wasd_release_game').length - 1, `${language} ${key}`).toBe(2)
      expect(copy['export.prompt'], language).toMatch(/web|веб/iu)
    }
  })
})

describe('prompt arguments', () => {
  it('quote the visibility, whether the Web build is checked, and the game choice of a project that has a game', () => {
    expect(shareArguments({ visibility: 'public', notes: '', target: 'linked', web: false })).toBe('{"visibility":"public","web":false}')
    expect(shareArguments({ visibility: 'private', notes: 'x', target: 'new', web: true })).toBe('{"visibility":"private","web":true,"new_game":true}')
    expect(shareArguments({ visibility: 'public', notes: '', target: 'same', web: false })).toBe('{"visibility":"public","web":false,"new_game":false}')
    expect(shareArguments({ visibility: 'public', notes: '', target: 'linked', web: false }, '/games/neon')).toBe('{"project":"/games/neon","visibility":"public","web":false}')
  })

  it('name the project folder first for an agent outside WASD Engine, in the user\'s language', () => {
    expect(agentPrompt(t, '/games/neon', { kind: 'export', platforms: ['ios'] })).toBe(
      'Use WASD Engine\'s MCP tools on the game project in /games/neon, and pass that folder as project to each tool that takes one.\n\n'
      + t('export.prompt', { calls: '- `wasd_export_mobile` {"project":"/games/neon","platforms":["ios"]}' }),
    )
    const share = { kind: 'share', request: { visibility: 'private', notes: 'x', target: 'linked', web: false } } as const
    expect(agentPrompt(makeTranslate(ja), '/games/neon', share)).toMatch(/^\/games\/neon にあるゲームプロジェクト/u)
    expect(agentPrompt(t, '/games/neon', share)).toContain('{"project":"/games/neon","visibility":"private","web":false}')
  })

  it('list the export\'s tool calls with their arguments, one line each, desktop then Web then mobile', () => {
    expect(exportCalls(['windows', 'macos'])).toBe('- `wasd_export_desktop` {"platforms":["windows","macos"]}')
    expect(exportCalls(['macos', 'web', 'android', 'ios'])).toBe([
      '- `wasd_export_desktop` {"platforms":["macos"]}', '- `wasd_export_web` {"zip":true}', '- `wasd_export_mobile` {"platforms":["android","ios"]}',
    ].join('\n'))
    expect(exportCalls(['web'])).toBe('- `wasd_export_web` {"zip":true}')
    expect(exportCalls(['macos', 'web'], '/games/neon')).toBe([
      '- `wasd_export_desktop` {"project":"/games/neon","platforms":["macos"]}', '- `wasd_export_web` {"project":"/games/neon","zip":true}',
    ].join('\n'))
    expect(makeTranslate(en)('export.prompt', { calls: exportCalls(['ios']) })).toBe(
      'Export this game as it is now with these tool calls, one after another, without changing any of its files, then tell me where each file is, how to open, install, or upload it, and what any Web check found:\n- `wasd_export_mobile` {"platforms":["ios"]}',
    )
  })
})
