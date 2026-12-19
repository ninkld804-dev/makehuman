// @vitest-environment jsdom
/**
 * The Create devlog button of the Session header and the New Session row: shown for a game project's Session the Peer
 * may prompt, in the New Session row only while the Session is blank, it opens a dialog that lists the devlog's
 * entries newest first with their clips, previewed from the media route and chosen with checkboxes, entries that a
 * devlog video covers left unchecked, then the format and notes, and a read of an earlier opening never replaces a later
 * one's; Next starts the devlog video with the chosen entries and clips, opening the Session before the video's folder
 * is made, so a Session that does not open leaves no folder. A refusal shows in the dialog while the dialog is on the
 * page; once navigation took it away, the button of the Session that opened shows the refusal in a toast until it fades,
 * and no other Session's button does. The prompt it sends names the skill, the folder, the shape,
 * each change with its clips, and the notes, in the user's language. In the projects view the button names its
 * project, and Create prompt shows the prompt for the agent that builds the game instead, which names the project folder
 * and the skill's steps with WASD Engine's tools; the same choice reuses its prompt, and the prompt copies or, where the
 * window refuses the clipboard, is selected.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  CreateDevlogButton, ProjectCreateDevlogButton, type CreateDevlogButtonProps, type CreateDevlogInjected, type CreateDevlogPlacement,
  type DevlogStartRefusal, type ProjectCreateDevlogButtonProps, type ProjectCreateDevlogInjected,
} from '../src/client/CreateDevlogButton.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type DevlogUiKey } from '../src/client/locales.ts'
import { CREATE_DEVLOG_ORDER, devlogAgentPrompt, devlogPrompt, mediaUrl, refusalNotices, sessionStart } from '../src/client/mount.ts'
import type { DevlogEntryView, DevlogEpisodeRequest, DevlogEpisodeStart, DevlogProjectView } from '../src/types.ts'

afterEach(() => { cleanup() })

const t = makeTranslate(en)
const SESSION = brandString<SessionId>('session-1')
/** The blank Session that navigation opens for a devlog video from {@link SESSION}'s header. */
const OPENED = brandString<SessionId>('session-2')
const WORKSPACE = brandString<WorkspaceId>('workspace-1')
const PROJECT = '/games/cube'

const VIEW: DevlogProjectView = {
  projectDir: PROJECT,
  entries: [
    {
      date: '2026-11-20', title: 'First level', occurrence: 1, summary: 'A meadow with three paths.',
      media: [{ path: 'devlog/videos/level.mp4', kind: 'video', exists: true }], episode: 'devlog/episodes/2026-11-21',
    },
    {
      date: '2026-11-28', title: 'Double jump', occurrence: 1, summary: 'Second jump at 70% height.', media: [
        { path: 'devlog/videos/jump.mp4', kind: 'video', exists: true },
        { path: 'devlog/images/jump.png', kind: 'image', exists: true },
        { path: 'devlog/videos/lost.mp4', kind: 'video', exists: false },
      ],
    },
    { date: '2026-11-30', title: 'Faster loading', occurrence: 1, summary: '', media: [] },
  ],
  episodes: [{ folder: 'devlog/episodes/2026-11-21', number: 1, created: '2026-11-21T10:00:00.000Z', video: 'devlog/episodes/2026-11-21/cube-devlog-1.mp4' }],
}

/**
 * One Create devlog button of a Session of the project's Workspace.
 * @param options - the Session, whether it has a game project, whether its Peer may prompt it, the placement, whether
 * it is blank, the devlog read, Next's start, and the refusals the buttons share.
 * @returns the injected operations, and the unmount that navigation away from the Session does.
 */
function setup(options: {
  readonly sessionId?: SessionId
  readonly project?: boolean
  readonly mayPrompt?: boolean
  readonly placement?: CreateDevlogPlacement
  readonly blank?: boolean
  readonly read?: CreateDevlogInjected['readDevlog']
  readonly start?: CreateDevlogInjected['start']
  readonly refusals?: ReturnType<typeof refusalNotices>
} = {}) {
  const sessionId = options.sessionId ?? SESSION
  const items = options.project === false ? [] : [{
    workspaceId: WORKSPACE, path: PROJECT, title: 'Cube', sessionIds: [SESSION, OPENED], createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
  }]
  const workspaces = createSnapshotStore<WorkspaceSnapshot>({ items, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })
  const readDevlog = vi.fn<CreateDevlogInjected['readDevlog']>(options.read ?? (() => Promise.resolve({ view: VIEW })))
  const start = vi.fn<CreateDevlogInjected['start']>(options.start ?? (() => Promise.resolve(undefined)))
  const refusals = options.refusals ?? refusalNotices()
  const reportRefusal = vi.fn<CreateDevlogInjected['reportRefusal']>(refusals.reportRefusal)
  const dismissRefusal = vi.fn<CreateDevlogInjected['dismissRefusal']>(refusals.dismissRefusal)
  const props: CreateDevlogButtonProps = {
    ...({} as CreateDevlogButtonProps),
    sessionId,
    useWorkspaces: bindSnapshotSelector(workspaces),
    useAccess: () => options.mayPrompt ?? true,
    useSession: bindSnapshotSelector(createSnapshotStore({ ...sessionSnapshot(sessionId), blank: options.blank ?? false })),
    useRefusal: bindSnapshotSelector(refusals.hooks.refusal),
    t,
    placement: options.placement ?? 'header',
    readDevlog,
    mediaUrl: (projectDir, path) => `https://host/api/devlog.media?root=${projectDir}&path=${path}`,
    start,
    reportRefusal,
    dismissRefusal,
  }
  const { unmount } = render(<CreateDevlogButton {...props} />)
  return { readDevlog, start, reportRefusal, dismissRefusal, unmount }
}

async function openDialog(): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['devlog.button'] })) })
  return screen.getByRole('dialog', { name: en['devlog.title'] })
}

const entryBox = (dialog: HTMLElement, title: string): HTMLInputElement => {
  const row = within(dialog).getByText(title).closest('label')
  if (row === null) throw new Error(`no row for ${title}`)
  return within(row).getByRole('checkbox')
}
const clipBox = (dialog: HTMLElement, name: string): HTMLInputElement => within(dialog).getByRole('checkbox', { name: `Use ${name}` })

describe('CreateDevlogButton', () => {
  it('shows only for a game project\'s Session the Peer may prompt, and in the New Session row only while it is blank', () => {
    setup({ project: false })
    setup({ mayPrompt: false })
    setup({ placement: 'newSession', blank: false })
    expect(screen.queryByRole('button', { name: en['devlog.button'] })).toBeNull()
    cleanup()
    setup({ placement: 'newSession', blank: true })
    expect(screen.getByRole('button', { name: en['devlog.button'] }).getAttribute('data-placement')).toBe('newSession')
    expect(CREATE_DEVLOG_ORDER).toBeGreaterThan(-9)
    expect(CREATE_DEVLOG_ORDER).toBeLessThan(-8)
  })

  it('carries its name for a narrow header, which shows the icon alone', () => {
    setup()
    const button = screen.getByRole('button', { name: en['devlog.button'] })
    expect(button.getAttribute('aria-label')).toBe(en['devlog.button'])
    expect(button.title).toBe(en['devlog.tooltip'])
  })

  it('lists the entries newest first with their clips, leaving out the ones a devlog video covers', async () => {
    const { readDevlog } = setup()
    const dialog = await openDialog()
    expect(readDevlog).toHaveBeenCalledWith(PROJECT)
    const titles = within(dialog).getAllByRole('listitem').map(item => item.querySelector('label span')?.textContent)
    expect(titles).toEqual(['Faster loading', 'Double jump', 'First level'])
    expect([entryBox(dialog, 'Faster loading').checked, entryBox(dialog, 'Double jump').checked, entryBox(dialog, 'First level').checked]).toEqual([true, true, false])
    expect(within(dialog).getByText(en['devlog.inVideo'])).toBeTruthy()
    expect(within(dialog).getByText(en['devlog.noClips'])).toBeTruthy()
    expect(within(dialog).getByText('2 of 3 selected')).toBeTruthy()
    expect([clipBox(dialog, 'jump.mp4').checked, clipBox(dialog, 'jump.png').checked, clipBox(dialog, 'lost.mp4').checked]).toEqual([true, true, false])
    expect(clipBox(dialog, 'lost.mp4').disabled).toBe(true)
    expect(clipBox(dialog, 'level.mp4').disabled).toBe(true)
    const video = dialog.querySelector('video')
    expect(video?.getAttribute('src')).toBe(`https://host/api/devlog.media?root=${PROJECT}&path=devlog/videos/jump.mp4`)
    expect(video?.muted).toBe(true)
    expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('jump.png')
    expect(within(dialog).getByText('lost.mp4')).toBeTruthy()
  })

  it('starts the video with the chosen entries, clips, format, and notes, then closes', async () => {
    const { start } = setup()
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(clipBox(dialog, 'jump.png')) })
    await act(async () => { fireEvent.click(entryBox(dialog, 'First level')) })
    expect(clipBox(dialog, 'level.mp4').checked).toBe(true)
    await act(async () => { fireEvent.click(entryBox(dialog, 'Faster loading')) })
    await act(async () => { fireEvent.click(within(dialog).getByRole('radio', { name: /Vertical/u })) })
    fireEvent.change(within(dialog).getByLabelText(en['devlog.notes']), { target: { value: '  Keep it upbeat.  ' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    expect(start).toHaveBeenCalledWith(WORKSPACE, PROJECT, {
      entries: [
        { date: '2026-11-20', title: 'First level', media: ['devlog/videos/level.mp4'] },
        { date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/jump.mp4'] },
      ],
      format: 'vertical',
      notes: 'Keep it upbeat.',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the choice and clips of each of two entries with one date and title apart, and starts the video with the chosen one', async () => {
    const polish = (occurrence: number, clip: string): DevlogEntryView => ({
      date: '2026-12-05', title: 'Polish', occurrence, summary: '', media: [{ path: clip, kind: 'video', exists: true }],
    })
    const entries = [polish(1, 'devlog/videos/polish.mp4'), polish(2, 'devlog/videos/polish-2.mp4')]
    const { start } = setup({ read: () => Promise.resolve({ view: { projectDir: PROJECT, entries, episodes: [] } }) })
    const dialog = await openDialog()
    const rows = within(dialog).getAllByRole('listitem')
    const entryOf = (row: HTMLElement): HTMLInputElement => within(row).getAllByRole('checkbox')[0] as HTMLInputElement
    const [newer, older] = rows.map(entryOf)
    if (newer === undefined || older === undefined) throw new Error('expected two rows')
    await act(async () => { fireEvent.click(clipBox(dialog, 'polish-2.mp4')) })
    expect([clipBox(dialog, 'polish-2.mp4').checked, clipBox(dialog, 'polish.mp4').checked]).toEqual([false, true])
    await act(async () => { fireEvent.click(older) })
    expect([newer.checked, older.checked]).toEqual([true, false])
    expect(within(dialog).getByText('1 of 2 selected')).toBeTruthy()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    expect(start).toHaveBeenCalledWith(WORKSPACE, PROJECT, {
      entries: [{ date: '2026-12-05', title: 'Polish', occurrence: 2, media: [] }], format: 'landscape', notes: '',
    })
  })

  it('chooses all or none, and needs a choice while the devlog has entries', async () => {
    setup()
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.selectNone'] })) })
    expect(within(dialog).getByText('0 of 3 selected')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en['devlog.next'] }).hasAttribute('disabled')).toBe(true)
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.selectAll'] })) })
    expect(within(dialog).getByText('3 of 3 selected')).toBeTruthy()
    expect(entryBox(dialog, 'First level').checked).toBe(true)
  })

  it('offers a video of the game as it is when the devlog is empty', async () => {
    const { start } = setup({ read: () => Promise.resolve({ view: { projectDir: PROJECT, entries: [], episodes: [] } }) })
    const dialog = await openDialog()
    expect(within(dialog).getByText(en['devlog.empty'])).toBeTruthy()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    expect(start).toHaveBeenCalledWith(WORKSPACE, PROJECT, { entries: [], format: 'landscape', notes: '' })
  })

  it('keeps the devlog and the choice of a reopened dialog when the read of an earlier opening finishes late', async () => {
    let late: ((result: Awaited<ReturnType<CreateDevlogInjected['readDevlog']>>) => void) | undefined
    let reads = 0
    setup({ read: () => ++reads === 1 ? new Promise((resolve) => { late = resolve }) : Promise.resolve({ view: VIEW }) })
    const loading = await openDialog()
    await act(async () => { fireEvent.click(within(loading).getByRole('button', { name: en['devlog.cancel'] })) })
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(entryBox(dialog, 'Double jump')) })
    expect(within(dialog).getByText('1 of 3 selected')).toBeTruthy()
    await act(async () => { late?.({ view: { ...VIEW, entries: VIEW.entries.slice(2) } }) })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3)
    expect(entryBox(dialog, 'Double jump').checked).toBe(false)
    expect(within(dialog).getByText('1 of 3 selected')).toBeTruthy()
  })

  it('says why the devlog could not be read or the video could not start, and stays open', async () => {
    setup({ read: () => Promise.resolve({ error: 'The disk is gone.' }) })
    const unreadable = await openDialog()
    expect(within(unreadable).getByRole('alert').textContent).toBe('Could not read the devlog. The disk is gone.')
    expect(within(unreadable).getByRole('button', { name: en['devlog.next'] }).hasAttribute('disabled')).toBe(true)
    cleanup()
    // In the New Session row, navigation reuses the dialog's own blank Session, so the dialog stays to say why.
    const { reportRefusal } = setup({
      placement: 'newSession', blank: true, start: () => Promise.resolve({ message: 'The disk is full.', sessionId: SESSION }),
    })
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    expect(within(dialog).getByRole('alert').textContent).toBe('Could not start the devlog video. The disk is full.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(reportRefusal).not.toHaveBeenCalled()
  })

  it('shows a refusal that comes after navigation took the dialog away in a toast over the Session that opened, until it fades', async () => {
    let finish: ((refusal: DevlogStartRefusal | undefined) => void) | undefined
    const refusals = refusalNotices()
    const asking = setup({ refusals, start: () => new Promise((resolve) => { finish = resolve }) })
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    // Navigation to the blank Session that opened for the video takes the header and its dialog away.
    asking.unmount()
    setup({ refusals, sessionId: OPENED, placement: 'newSession', blank: true })
    setup({ refusals })
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    await act(async () => { finish?.({ message: 'The disk is full.', sessionId: OPENED }) })
    expect(asking.reportRefusal).toHaveBeenCalledExactlyOnceWith(OPENED, 'The disk is full.')
    const [toast, ...others] = screen.getAllByRole('alert')
    expect(others).toEqual([])
    expect(toast?.textContent).toBe('Could not start the devlog video. The disk is full.')
    await act(async () => { vi.advanceTimersByTime(9_000) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(refusals.hooks.refusal.getSnapshot()).toBeNull()
  })

  it('shows a refusal once: a toast that the user leaves before it fades does not come back', async () => {
    const refusals = refusalNotices()
    refusals.reportRefusal(OPENED, 'The disk is full.')
    // The user leaves the Session that opened while its toast shows.
    const opened = setup({ refusals, sessionId: OPENED, placement: 'newSession', blank: true })
    expect(screen.getByRole('alert').textContent).toBe('Could not start the devlog video. The disk is full.')
    expect(refusals.hooks.refusal.getSnapshot()).toBeNull()
    opened.unmount()
    setup({ refusals, sessionId: OPENED, placement: 'newSession', blank: true })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a refusal for a Session whose button is not shown until one is', () => {
    const refusals = refusalNotices()
    refusals.reportRefusal(OPENED, 'The disk is full.')
    // The New Session row of a Session that is no longer blank shows no button.
    setup({ refusals, sessionId: OPENED, placement: 'newSession', blank: false })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(refusals.hooks.refusal.getSnapshot()).toMatchObject({ sessionId: OPENED })
    setup({ refusals, sessionId: OPENED })
    expect(screen.getByRole('alert').textContent).toBe('Could not start the devlog video. The disk is full.')
  })

  it('leaves no refusal when navigation opened no Session for the video after the dialog left', async () => {
    let finish: ((refusal: DevlogStartRefusal | undefined) => void) | undefined
    const asking = setup({ start: () => new Promise((resolve) => { finish = resolve }) })
    const dialog = await openDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['devlog.next'] })) })
    asking.unmount()
    await act(async () => { finish?.({ message: en['devlog.sessionTaken'], sessionId: undefined }) })
    expect(asking.reportRefusal).not.toHaveBeenCalled()
  })

  it('keeps a newer refusal when the toast of an older one fades', () => {
    const { hooks, reportRefusal, dismissRefusal } = refusalNotices()
    reportRefusal(OPENED, 'The disk is full.')
    const older = hooks.refusal.getSnapshot()?.seq
    reportRefusal(OPENED, 'The devlog is gone.')
    dismissRefusal(older ?? 0)
    expect(hooks.refusal.getSnapshot()).toMatchObject({ sessionId: OPENED, message: 'The devlog is gone.' })
    dismissRefusal(hooks.refusal.getSnapshot()?.seq ?? 0)
    expect(hooks.refusal.getSnapshot()).toBeNull()
  })
})

/**
 * The button of a project in the projects view.
 * @param options - the prompt's outcome and the window's clipboard.
 * @returns the injected operations.
 */
function projectSetup(options: { readonly prompt?: ProjectCreateDevlogInjected['prompt']; readonly copyText?: ProjectCreateDevlogInjected['copyText'] } = {}) {
  const readDevlog = vi.fn<ProjectCreateDevlogInjected['readDevlog']>(() => Promise.resolve({ view: VIEW }))
  const prompt = vi.fn<ProjectCreateDevlogInjected['prompt']>(options.prompt ?? ((_projectDir, request) => Promise.resolve({ prompt: `Make a ${request.format} devlog.` })))
  const copyText = vi.fn<ProjectCreateDevlogInjected['copyText']>(options.copyText ?? (() => Promise.resolve(true)))
  const props: ProjectCreateDevlogButtonProps = {
    ...({} as ProjectCreateDevlogButtonProps),
    workspaceId: WORKSPACE,
    projectDir: PROJECT,
    title: 'Cube',
    t,
    readDevlog,
    mediaUrl: () => undefined,
    prompt,
    copyText,
  }
  render(<ProjectCreateDevlogButton {...props} />)
  return { readDevlog, prompt, copyText }
}

async function openProjectDialog(): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create devlog for Cube' })) })
  return screen.getByRole('dialog', { name: en['devlog.title'] })
}

async function press(dialog: HTMLElement, label: string): Promise<void> {
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: label })) })
}

const promptField = (dialog: HTMLElement): HTMLTextAreaElement => within(dialog).getByRole('textbox', { name: en['devlog.promptLabel'] })

describe('ProjectCreateDevlogButton', () => {
  it('names its project, and shows the prompt for the agent that builds the game instead of starting a Session', async () => {
    const { readDevlog, prompt, copyText } = projectSetup()
    expect(screen.getByRole('button', { name: 'Create devlog for Cube' }).getAttribute('data-placement')).toBe('project')
    const dialog = await openProjectDialog()
    expect(readDevlog).toHaveBeenCalledWith(PROJECT)
    expect(within(dialog).getByText(en['devlog.projectDescription'])).toBeTruthy()
    expect(within(dialog).getByText(en['devlog.noClipsAgent'])).toBeTruthy()
    await press(dialog, en['devlog.createPrompt'])
    expect(prompt).toHaveBeenCalledExactlyOnceWith(PROJECT, {
      entries: [
        { date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/jump.mp4', 'devlog/images/jump.png'] },
        { date: '2026-11-30', title: 'Faster loading', media: [] },
      ],
      format: 'landscape',
      notes: '',
    })
    const field = promptField(dialog)
    expect(field.readOnly).toBe(true)
    expect(field.value).toBe('Make a landscape devlog.')
    expect(document.activeElement).toBe(field)
    expect(within(dialog).getByText(en['devlog.promptDescription'])).toBeTruthy()
    await press(dialog, en['devlog.copy'])
    expect(copyText).toHaveBeenCalledWith('Make a landscape devlog.')
    expect(within(dialog).getByRole('button', { name: en['devlog.copied'] })).toBeTruthy()
  })

  it('goes back to the choice, reuses the prompt and its folder for the same choice, and writes a new one for a changed choice', async () => {
    const { prompt } = projectSetup()
    const dialog = await openProjectDialog()
    await press(dialog, en['devlog.createPrompt'])
    await press(dialog, en['devlog.back'])
    expect(document.activeElement).toBe(entryBox(dialog, 'Faster loading'))
    await press(dialog, en['devlog.createPrompt'])
    expect(prompt).toHaveBeenCalledOnce()
    expect(promptField(dialog).value).toBe('Make a landscape devlog.')
    await press(dialog, en['devlog.back'])
    await act(async () => { fireEvent.click(within(dialog).getByRole('radio', { name: /Vertical/u })) })
    await press(dialog, en['devlog.createPrompt'])
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(prompt.mock.calls[1]?.[1].format).toBe('vertical')
    expect(promptField(dialog).value).toBe('Make a vertical devlog.')
  })

  it('says why the video\'s folder could not be made, and selects the prompt when the window refuses the clipboard', async () => {
    projectSetup({ prompt: () => Promise.resolve({ refused: 'The disk is full.' }) })
    let dialog = await openProjectDialog()
    await press(dialog, en['devlog.createPrompt'])
    expect(within(dialog).getByRole('alert').textContent).toBe('Could not start the devlog video. The disk is full.')
    expect(within(dialog).queryByRole('textbox', { name: en['devlog.promptLabel'] })).toBeNull()
    cleanup()
    projectSetup({ copyText: () => Promise.resolve(false) })
    dialog = await openProjectDialog()
    await press(dialog, en['devlog.createPrompt'])
    await press(dialog, en['devlog.copy'])
    const field = promptField(dialog)
    expect(within(dialog).getByRole('button', { name: en['devlog.copyFailed'] })).toBeTruthy()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
  })
})

const REQUEST: DevlogEpisodeRequest = { entries: [], format: 'landscape', notes: '' }
const STARTED: DevlogEpisodeStart = { folder: 'devlog/episodes/2026-12-01', number: 3, entries: [] }

/**
 * Next's start over stand-ins of the Workspace navigation, the Sessions, and the devlog Remote.
 * @param options - how the navigation ends, whether the Session opens with its conversation, why the Remote refuses the
 * video's folder, how sending ends, and the copy.
 * @returns the start, each step it took in order, and the prompts it sent.
 */
function startBench(options: {
  readonly navigation?: 'superseded' | Error
  readonly conversation?: boolean
  readonly refused?: string
  readonly send?: () => Promise<void>
  readonly t?: Parameters<typeof sessionStart>[1]
} = {}) {
  const steps: string[] = []
  const sent: string[] = []
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  ctx.provide('uiWorkspace', {
    openWorkspace: (workspaceId: WorkspaceId, beforeOpen: (sessionId: SessionId) => void): Promise<void> => {
      steps.push(`open ${workspaceId}`)
      if (options.navigation instanceof Error) return Promise.reject(options.navigation)
      if (options.navigation === undefined) beforeOpen(SESSION)
      return Promise.resolve()
    },
  })
  const conversation = {
    send: (text: string): Promise<void> => {
      steps.push('send the prompt')
      sent.push(text)
      return options.send?.() ?? Promise.resolve()
    },
  }
  ctx.provide('sessions', {
    using: async (
      target: SessionId,
      retain: { readonly source: string },
      operation: (reference: { readonly ready: Promise<void> }) => Promise<DevlogStartRefusal | undefined>,
    ): Promise<DevlogStartRefusal | undefined> => {
      steps.push(`hold ${target} for ${retain.source}`)
      return await operation({ ready: Promise.resolve() })
    },
    scope: () => options.conversation === false ? undefined : { get: (name: string) => name === 'conversation' ? conversation : undefined },
  })
  ctx.provide('remote', {
    devlog: {
      startEpisode: (projectDir: string) => {
        steps.push(`make the folder in ${projectDir}`)
        const { refused } = options
        return Promise.resolve(refused === undefined ? { ok: true, value: STARTED } : { ok: false, error: { message: refused } })
      },
    },
  })
  return { start: sessionStart(ctx, options.t ?? t), steps, sent }
}

describe('the devlog video\'s Session', () => {
  it('opens the Session before the video\'s folder is made, holds it until the prompt is sent, and sends the prompt there', async () => {
    const { start, steps, sent } = startBench()
    expect(await start(WORKSPACE, PROJECT, REQUEST)).toBeUndefined()
    expect(steps).toEqual(['open workspace-1', 'hold session-1 for devlogVideo', 'make the folder in /games/cube', 'send the prompt'])
    expect(sent).toEqual([devlogPrompt(t, PROJECT, STARTED, REQUEST)])
  })

  it('makes no folder for a Session that does not open, and says why in the user\'s language, with the Session that opened', async () => {
    const taken = startBench({ navigation: 'superseded' })
    expect(await taken.start(WORKSPACE, PROJECT, REQUEST)).toEqual({ message: en['devlog.sessionTaken'], sessionId: undefined })
    expect(taken.steps).toEqual(['open workspace-1'])
    const refused = startBench({ navigation: new Error('The Workspace folder is gone.') })
    expect(await refused.start(WORKSPACE, PROJECT, REQUEST)).toEqual({ message: 'The Workspace folder is gone.', sessionId: undefined })
    expect(refused.steps).toEqual(['open workspace-1'])
    const closed = startBench({ conversation: false, t: makeTranslate(zh) })
    expect(await closed.start(WORKSPACE, PROJECT, REQUEST)).toEqual({ message: zh['devlog.sessionNotOpen'], sessionId: SESSION })
    expect(closed.steps).toEqual(['open workspace-1', 'hold session-1 for devlogVideo'])
  })

  it('says why the video\'s folder could not be made, sending nothing, or why the prompt could not be sent, with the Session that opened', async () => {
    const refused = startBench({ refused: 'The disk is full.' })
    expect(await refused.start(WORKSPACE, PROJECT, REQUEST)).toEqual({ message: 'The disk is full.', sessionId: SESSION })
    expect(refused.steps).toEqual(['open workspace-1', 'hold session-1 for devlogVideo', 'make the folder in /games/cube'])
    const { start } = startBench({ send: () => Promise.reject(new Error('conversation.send failed: busy: The Session is busy.')) })
    expect(await start(WORKSPACE, PROJECT, REQUEST)).toEqual({ message: 'conversation.send failed: busy: The Session is busy.', sessionId: SESSION })
  })
})

describe('devlog video prompt', () => {
  const started = {
    folder: 'devlog/episodes/2026-12-01',
    number: 3,
    entries: [{ date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/jump.mp4', 'devlog/images/jump.png'] }, { date: '2026-11-30', title: 'Faster loading', media: [] }],
  }

  it('names the skill, the shape, the notes, and the folder, the devlog, and each change\'s clips by their paths in the project folder', () => {
    expect(devlogPrompt(t, PROJECT, started, { format: 'landscape', notes: 'Use my voice.' })).toBe(
      'Make devlog #3 of this game with the devlog-video skill: a landscape video, 1920x1080, one to four minutes long. Keep its files in '
      + '/games/cube/devlog/episodes/2026-12-01, whose episode.json lists what it covers. Cover these changes from /games/cube/devlog/DEVLOG.md:\n'
      + '- 2026-11-28 · Double jump (clips: /games/cube/devlog/videos/jump.mp4, /games/cube/devlog/images/jump.png)\n'
      + '- 2026-11-30 · Faster loading (no clip; record one)\n\n'
      + 'My notes: Use my voice.')
    // A Windows project folder keeps its separators.
    expect(devlogPrompt(t, 'C:\\Games\\Cube\\', started, { format: 'landscape', notes: '' })).toContain(
      'Keep its files in C:\\Games\\Cube\\devlog\\episodes\\2026-12-01, whose episode.json lists what it covers. Cover these changes from '
      + 'C:\\Games\\Cube\\devlog\\DEVLOG.md:\n- 2026-11-28 · Double jump (clips: C:\\Games\\Cube\\devlog\\videos\\jump.mp4, ')
  })

  it('asks for a video of the game as it is without entries, in the user\'s language', () => {
    const empty = { ...started, entries: [] }
    expect(devlogPrompt(t, PROJECT, empty, { format: 'vertical', notes: '' })).toBe('Make devlog #3 of this game with the devlog-video skill: a vertical video, 1080x1920, '
      + 'under a minute long about the game as it is now, since its devlog has no entries yet. Keep its files in /games/cube/devlog/episodes/2026-12-01.')
    expect(devlogPrompt(makeTranslate(zh), PROJECT, started, { format: 'vertical', notes: '' })).toContain('一段竖屏视频，1080x1920，一分钟以内')
  })

  it('writes the prompt for another agent: the project folder, the video, the skill\'s steps with WASD Engine\'s tools, and the notes last', () => {
    expect(devlogAgentPrompt(t, PROJECT, started, { format: 'vertical', notes: 'Use my voice.' }).split('\n\n')).toEqual([
      'Use WASD Engine\'s MCP tools on the game project in /games/cube, and pass that folder as project to each tool that takes one. The paths below are inside it.',
      'Make devlog #3 of this game: a vertical video, 1080x1920, under a minute long. Keep its files in devlog/episodes/2026-12-01, whose episode.json '
      + 'lists what it covers. Cover these changes from devlog/DEVLOG.md:\n'
      + '- 2026-11-28 · Double jump (clips: devlog/videos/jump.mp4, devlog/images/jump.png)\n'
      + '- 2026-11-30 · Faster loading (no clip; record one)',
      en['devlog.agentSteps'].replace('{number}', '3'),
      'My notes, which win over the steps above: Use my voice.',
    ])
  })

  it('names WASD Engine\'s tools in place of the skill in every language, and asks another agent for a video of the game as it is without entries', () => {
    for (const copy of [en, zh, ja, es, fr, de, ru, pt]) {
      const prompt = devlogAgentPrompt(makeTranslate(copy), PROJECT, { ...started, entries: [] }, { format: 'landscape', notes: '' })
      expect(prompt.split('\n\n')).toHaveLength(3)
      expect(prompt).not.toContain('devlog-video')
      for (const name of ['godot_run', 'godot_input', 'godot_record', 'elevenlabs_speech', 'elevenlabs_voices', 'elevenlabs_music', 'blender_edit_video', 'burn_captions', '["--fixed-fps", "30"]', 'Devlog #3', PROJECT]) {
        expect(prompt).toContain(name)
      }
    }
  })

  it('gives every language every key, and keeps the prompt\'s placeholders', () => {
    const keys = Object.keys(en).sort()
    for (const copy of [zh, ja, es, fr, de, ru, pt]) {
      expect(Object.keys(copy).sort()).toEqual(keys)
      for (const key of keys as DevlogUiKey[]) {
        const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1] as string).sort()
        expect(placeholders(copy[key]), key).toEqual(placeholders(en[key]))
      }
    }
  })

  it('addresses previews on the Host\'s media route, only from pages the route serves', () => {
    expect(mediaUrl('https://app.test/dsh/', '/games/cube', 'devlog/videos/jump one.mp4'))
      .toBe('https://app.test/dsh/api/devlog.media?root=%2Fgames%2Fcube&path=devlog%2Fvideos%2Fjump+one.mp4')
    expect(mediaUrl('dsh-app://app/', '/games/cube', 'devlog/videos/a.mp4')).toBe('dsh-app://app/api/devlog.media?root=%2Fgames%2Fcube&path=devlog%2Fvideos%2Fa.mp4')
    expect(mediaUrl('file:///index.html', '/games/cube', 'devlog/videos/a.mp4')).toBeUndefined()
  })
})
