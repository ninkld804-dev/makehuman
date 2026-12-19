// @vitest-environment jsdom
/**
 * WASDEngine fork spec for the Create game project dialog: it opens only on request, such as
 * the `workspace/game-project-request` event, titled for the first game project while the
 * Host's first use waits for one, replaces Add workspace while the Host serves game projects,
 * creates, adopts, and opens a project, and offers worktrees while the forge bundle is off and
 * Open existing folder while the sidebar has a directory flow, neither while the user builds
 * games with another agent, whose New Session shortcut then starts no Session.
 */
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId, WorkspaceSnapshot, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import {
  allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, responsiveHooks, TestRemote, themeHooks,
} from '@deepseek-ai/dsh-client-test-runtime'
import { createWorkspaceShortcutControls } from '../src/client/shortcuts.ts'
import {
  applyGameProjects, GAME_PROJECT_ACTIONS_SLOT, GameProjectDialog, WORKTREE_BUNDLE,
  type GameProjectActionsOwner, type GameProjectDialogInjected, type GameProjectDialogProps, type GameProjectOutcome, type GameProjectState,
} from '../src/client/wasdengine/game-project.tsx'
import { en } from '../src/client/wasdengine/locales.ts'

afterEach(cleanup)

/**
 * The dialog's render of its one child slot, handing each owner it renders with to the spec's actions.
 * @param actions - what the spec renders for an owner.
 * @returns the render function.
 */
function renderActions(actions: ((owner: GameProjectActionsOwner) => ReactNode) | undefined): GameProjectDialogProps['renderSlot'] {
  const render = (_name: typeof GAME_PROJECT_ACTIONS_SLOT, owner: GameProjectActionsOwner): ReactNode => actions?.(owner) ?? null
  return render as GameProjectDialogProps['renderSlot']
}

const t = makeTranslate(en) as never
const DOCUMENTS = '/home/dev/Documents/WASD Engine'

const snapshot = (items: readonly WorkspaceView[], phase: WorkspaceSnapshot['phase'] = 'ready'): WorkspaceSnapshot => ({
  items, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase, error: null,
})
const project: WorkspaceView = {
  workspaceId: 'space-frogs' as WorkspaceId, path: `${DOCUMENTS}/Space Frogs`, title: 'Space Frogs', sessionIds: [],
  createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
}

function standard(workspaces: WorkspaceSnapshot, access = true): GlobalStandardProps {
  const store = createSnapshotStore(workspaces)
  return {
    useSessions: bindSnapshotSelector(createSnapshotStore({ ids: [], byId: {}, phase: 'ready' as const, projectionsBySession: {} })),
    useSessionStatus: bindSnapshotSelector(createSnapshotStore(new Map())),
    useSessionRetainInfo: () => undefined,
    usePanelInfo: selector => selector({ activePanelId: null }),
    useContextMenu: contextMenuHook(),
    useResource: () => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} }),
    useWorkspaces: bindSnapshotSelector(store),
    ...responsiveHooks(),
    ...themeHooks(),
    ...allowAllAccess,
    useRemoteAccess: () => access,
  }
}

interface DialogOptions {
  readonly state?: Partial<GameProjectState>
  readonly workspaces?: WorkspaceSnapshot
  readonly access?: boolean
  readonly flow?: boolean
  readonly outcome?: GameProjectOutcome
  /** The entries that plugins add to `workspace.game-project.actions`. */
  readonly actions?: (owner: GameProjectActionsOwner) => ReactNode
}

function dialog(options: DialogOptions = {}) {
  const state = createSnapshotStore<GameProjectState>({
    host: { status: 'on', directory: DOCUMENTS, required: true }, requested: true, worktrees: 'unavailable', otherAgent: false,
    ...options.state,
  })
  const shortcuts = createWorkspaceShortcutControls()
  const createGameProject = vi.fn<GameProjectDialogInjected['createGameProject']>(async () => options.outcome ?? { ok: true })
  const openExistingFolder = vi.fn()
  const settleGameProject = vi.fn(() => { state.set({ ...state.getSnapshot(), requested: false }) })
  render(
    <GameProjectDialog
      {...standard(options.workspaces ?? snapshot([]), options.access)}
      t={t}
      useGameProjects={bindSnapshotSelector(state)}
      useWorkspaceShortcuts={bindSnapshotSelector(shortcuts.state)}
      useDirectoryFlow={bindSnapshotSelector(createSnapshotStore(options.flow ?? true))}
      createGameProject={createGameProject}
      openExistingFolder={openExistingFolder}
      settleGameProject={settleGameProject}
      renderSlot={renderActions(options.actions)}
    />,
  )
  return { state, shortcuts, createGameProject, openExistingFolder, settleGameProject }
}

const nameField = (): HTMLInputElement => screen.getByPlaceholderText<HTMLInputElement>('My game')
const createButton = (): HTMLElement => screen.getByRole('button', { name: 'Create game project' })
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })

describe('Create game project dialog', () => {
  it('offers the other ways to start that plugins add, which close the dialog and wait while a creation runs', async () => {
    let resolve: (outcome: GameProjectOutcome) => void = () => {}
    const owners: GameProjectActionsOwner[] = []
    const { createGameProject, settleGameProject } = dialog({
      actions: (owner) => {
        owners.push(owner)
        return <button type="button" disabled={owner.busy} onClick={owner.close}>Continue from your account…</button>
      },
    })
    expect(screen.getByRole('button', { name: 'Continue from your account…' })).toHaveProperty('disabled', false)
    createGameProject.mockImplementation(() => new Promise((done) => { resolve = done }))
    fireEvent.change(nameField(), { target: { value: 'Space Frogs' } })
    fireEvent.click(createButton())
    expect(screen.getByRole('button', { name: 'Continue from your account…' })).toHaveProperty('disabled', true)
    await act(async () => { resolve({ ok: false, code: 'gameProject/create-failed', message: 'disk full' }) })
    fireEvent.click(screen.getByRole('button', { name: 'Continue from your account…' }))
    expect(settleGameProject).toHaveBeenCalledOnce()
    expect(owners.at(-1)?.busy).toBe(false)
  })

  it('asks for the first game project while first use waits for one and none is registered', () => {
    dialog()
    expect(screen.getByRole('dialog', { name: 'Create a game project to get started' })).toBeTruthy()
    cleanup()
    dialog({ workspaces: snapshot([project]) })
    expect(screen.getByRole('dialog', { name: 'Create a game project' })).toBeTruthy()
    cleanup()
    dialog({ state: { host: { status: 'on', directory: DOCUMENTS, required: false } } })
    expect(screen.getByRole('dialog', { name: 'Create a game project' })).toBeTruthy()
  })

  it('never opens by itself, even while first use waits for a game project and none is registered', () => {
    const { state } = dialog({ state: { requested: false } })
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { state.set({ ...state.getSnapshot(), requested: true }) })
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('stays closed while the Host has not answered, does not serve game projects, or the Peer may not create one', () => {
    dialog({ state: { host: { status: 'pending' } } })
    dialog({ state: { host: { status: 'off' } } })
    dialog({ access: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('hides while the sidebar picks a folder and returns when the pick is cancelled', () => {
    const { shortcuts } = dialog()
    act(() => { shortcuts.directoryBusy(true) })
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { shortcuts.directoryBusy(false) })
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('creates the named project in the suggested location', async () => {
    const { createGameProject } = dialog()
    expect(screen.getByDisplayValue(DOCUMENTS)).toBeTruthy()
    expect(createButton().hasAttribute('disabled')).toBe(true)
    fireEvent.change(nameField(), { target: { value: '  Space Frogs ' } })
    fireEvent.click(createButton())
    expect(createGameProject).toHaveBeenCalledWith('Space Frogs', DOCUMENTS, false)
    expect(screen.getByRole('button', { name: 'Creating…' }).hasAttribute('disabled')).toBe(true)
    await settle()
  })

  it('asks for a location when the Host found no Documents folder', () => {
    const { createGameProject } = dialog({ state: { host: { status: 'on', directory: null, required: true } } })
    expect(screen.getByText('Enter the full path of the folder that will hold the project.')).toBeTruthy()
    fireEvent.change(nameField(), { target: { value: 'Space Frogs' } })
    expect(createButton().hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByDisplayValue(''), { target: { value: '/games' } })
    fireEvent.keyDown(nameField(), { key: 'Enter' })
    expect(createGameProject).toHaveBeenCalledWith('Space Frogs', '/games', false)
  })

  it.each([
    ['gameProject/exists', undefined, 'Space Frogs', 'A folder named “Space Frogs” is already there. Choose another name, or open the existing folder.'],
    ['gameProject/invalid-name', 'unportable', 'Space: Frogs', 'Use a name without / \\ : * ? " < > | that doesn’t end with a period.'],
    // A refusal without a reason gets the message of the characters a folder name cannot hold.
    ['gameProject/invalid-name', undefined, 'Space: Frogs', 'Use a name without / \\ : * ? " < > | that doesn’t end with a period.'],
    ['gameProject/invalid-name', 'device', 'con.txt', '“con.txt” is a name that Windows keeps for a device. Choose another name.'],
    ['gameProject/invalid-name', 'git', '.git', '“.git” is the name of Git’s own folder. Choose another name.'],
    ['gameProject/invalid-name', 'invisible', 'Space Frogs', 'Use a name with at least one visible character.'],
    ['gameProject/invalid-directory', undefined, 'Space Frogs', 'Enter the full path of a folder.'],
    ['gameProject/create-failed', undefined, 'Space Frogs', 'Couldn’t create the game project: disk full'],
  ] as const)('explains a %s refusal (%s) and keeps the draft', async (code, problem, name, message) => {
    dialog({ outcome: { ok: false, code, message: 'disk full', ...problem === undefined ? {} : { problem } } })
    fireEvent.change(nameField(), { target: { value: name } })
    fireEvent.click(createButton())
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(nameField().value).toBe(name)
    expect(createButton().hasAttribute('disabled')).toBe(false)
  })

  it('offers Create only once the name has a visible character, as the Host requires', () => {
    const { createGameProject } = dialog()
    for (const value of ['   ', '\u200b', '\u200d\u3164', '\u2800']) {
      fireEvent.change(nameField(), { target: { value } })
      expect(createButton().hasAttribute('disabled'), JSON.stringify(value)).toBe(true)
      fireEvent.keyDown(nameField(), { key: 'Enter' })
    }
    expect(createGameProject).not.toHaveBeenCalled()
    fireEvent.change(nameField(), { target: { value: '\u200bFrogs' } })
    expect(createButton().hasAttribute('disabled')).toBe(false)
  })

  it('offers worktrees while the forge bundle is off and passes the choice on', () => {
    const { createGameProject } = dialog({ state: { worktrees: 'offer' } })
    const option = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Keep parallel sessions apart with Git worktrees' })
    expect(option.checked).toBe(true)
    fireEvent.change(nameField(), { target: { value: 'Space Frogs' } })
    fireEvent.click(createButton())
    expect(createGameProject).toHaveBeenLastCalledWith('Space Frogs', DOCUMENTS, true)
    cleanup()

    const unchecked = dialog({ state: { worktrees: 'offer' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(nameField(), { target: { value: 'Space Frogs' } })
    fireEvent.click(createButton())
    expect(unchecked.createGameProject).toHaveBeenLastCalledWith('Space Frogs', DOCUMENTS, false)
  })

  it('offers no worktrees while the user builds games with another agent, and turns none on', () => {
    const { state, createGameProject } = dialog({ state: { worktrees: 'offer', otherAgent: true } })
    expect(screen.queryByRole('checkbox')).toBeNull()
    // Choosing WASD Engine on its own in Settings offers the option again, checked.
    act(() => { state.set({ ...state.getSnapshot(), otherAgent: false }) })
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Keep parallel sessions apart with Git worktrees' }).checked).toBe(true)
    act(() => { state.set({ ...state.getSnapshot(), otherAgent: true }) })
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.change(nameField(), { target: { value: 'Space Frogs' } })
    fireEvent.click(createButton())
    expect(createGameProject).toHaveBeenLastCalledWith('Space Frogs', DOCUMENTS, false)
  })

  it('opens an existing folder through the sidebar flow, offered only while a flow is composed', () => {
    const { openExistingFolder } = dialog()
    fireEvent.click(screen.getByRole('button', { name: 'Open existing folder…' }))
    expect(openExistingFolder).toHaveBeenCalledTimes(1)
    cleanup()
    dialog({ flow: false })
    expect(screen.queryByRole('button', { name: 'Open existing folder…' })).toBeNull()
  })

  it('offers no Open existing folder while the user builds games with another agent, whose sidebar shows no flow', () => {
    const { state } = dialog({ state: { otherAgent: true } })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open existing folder…' })).toBeNull()
    // Choosing WASD Engine on its own in Settings brings the Workspace browser back, and with it the button.
    act(() => { state.set({ ...state.getSnapshot(), otherAgent: false }) })
    expect(screen.getByRole('button', { name: 'Open existing folder…' })).toBeTruthy()
  })

  it('opens while the sidebar shows the game list, even after an Add workspace request that no browser settled', () => {
    const { state, shortcuts } = dialog({ state: { otherAgent: true, requested: false } })
    act(() => { shortcuts.add() })
    act(() => { state.set({ ...state.getSnapshot(), requested: true }) })
    expect(screen.getByRole('dialog')).toBeTruthy()
    // With the Workspace browser back, the request is its own again: it picks a folder first.
    act(() => { state.set({ ...state.getSnapshot(), otherAgent: false }) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the dialog with Cancel, Close, or Escape, the first game project\'s as well', () => {
    const { state, settleGameProject } = dialog()
    expect(screen.getByRole('dialog', { name: 'Create a game project to get started' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { state.set({ ...state.getSnapshot(), requested: true }) })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    act(() => { state.set({ ...state.getSnapshot(), requested: true }) })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(settleGameProject).toHaveBeenCalledTimes(3)
  })
})

describe('game project registration', () => {
  interface BenchOptions {
    readonly gameProject?: boolean
    readonly required?: boolean
    readonly bundle?: { enabled: boolean } | undefined
    /** The Host's answer to `defaults`, which settles when the test says so; by default it answers at once. */
    readonly answer?: Promise<unknown>
    /** Whether the user builds games with another agent, so that the sidebar shows the game list. */
    readonly otherAgent?: boolean
  }

  async function bench(options: BenchOptions = {}) {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SlotRegistry).await()
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({ name: 'root', children: { 'shell.overlay': { kind: 'list', scope: 'root' } } } as never, () => null)
    const locale = new LocaleRuntime(ctx)
    ctx.provide('locale', locale)
    if (options.otherAgent === true) {
      const form = createSnapshotStore({ status: 'ready' as const, writable: true, value: { step: 'done', workflow: 'agent' } })
      ctx.provide('configForms', { get: () => form })
    }
    const defaults = vi.fn(() => options.answer
      ?? Promise.resolve({ ok: true as const, value: { directory: DOCUMENTS, required: options.required ?? true } }))
    const create = vi.fn(async (request: { name: string; directory: string }) => ({
      ok: true as const, value: { workspace: { ...project, path: `${request.directory}/${request.name}` }, git: true },
    }))
    const bundles = options.bundle === undefined ? [] : [{ name: WORKTREE_BUNDLE, enabled: options.bundle.enabled }]
    const listBundles = vi.fn(async () => ({ ok: true as const, value: bundles }))
    const setBundleEnabled = vi.fn(async () => ({ ok: true as const, value: { application: 'applied' as const } }))
    new TestRemote(ctx, {
      ...options.gameProject === false ? {} : { gameProject: { defaults, create } },
      pluginManager: { listBundles, setBundleEnabled },
    })
    const adopt = vi.fn(async (input: { path: string }) => ({ ...project, path: input.path }))
    const startSession = vi.fn()
    const shortcuts = createWorkspaceShortcutControls()
    const add = vi.spyOn(shortcuts, 'add')
    const controls = applyGameProjects(ctx, {
      workspaces: { create: adopt },
      startSession,
      shortcuts: { state: shortcuts.state, add: shortcuts.add },
      directoryFlow: createSnapshotStore(true),
    })
    await settle()
    const face = (): GameProjectDialogInjected => {
      const registration = slots.entries('shell.overlay').find(candidate => candidate.options.id === 'workspace.game-project')
      if (registration?.inject === undefined) throw new Error('the dialog is not registered')
      const injected: object = registration.inject()
      return injected as GameProjectDialogInjected
    }
    return { ctx, slots, controls, shortcuts, defaults, create, listBundles, setBundleEnabled, adopt, startSession, add, face }
  }

  /** Render the registered dialog over its own hooks, as the overlay does. */
  function show(injected: GameProjectDialogInjected): void {
    render(
      <GameProjectDialog
        {...standard(snapshot([]))}
        t={t}
        useGameProjects={bindSnapshotSelector(injected.hooks.gameProjects)}
        useWorkspaceShortcuts={bindSnapshotSelector(injected.hooks.workspaceShortcuts)}
        useDirectoryFlow={bindSnapshotSelector(injected.hooks.directoryFlow)}
        createGameProject={injected.createGameProject}
        openExistingFolder={injected.openExistingFolder}
        settleGameProject={injected.settleGameProject}
        renderSlot={() => null}
      />,
    )
  }

  it('keeps Add workspace while the composition serves no game projects', async () => {
    const { controls, slots } = await bench({ gameProject: false })
    expect(controls.request()).toBe(false)
    expect(slots.entries('shell.overlay')).toEqual([])
  })

  it('opens on request once the Host serves game projects, and asks again after a reconnection', async () => {
    const { ctx, controls, defaults, listBundles, face } = await bench({ required: false, bundle: { enabled: false } })
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'on', directory: DOCUMENTS, required: false }, requested: false })
    expect(listBundles).not.toHaveBeenCalled()
    expect(controls.request()).toBe(true)
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ requested: true, worktrees: 'offer' })
    ctx.emit('connection/reset')
    await settle()
    expect(defaults).toHaveBeenCalledTimes(2)
  })

  it('reads the worktree offer at startup when first use waits for a game project', async () => {
    const { face, listBundles } = await bench({ bundle: { enabled: true } })
    expect(listBundles).toHaveBeenCalledTimes(1)
    expect(face().hooks.gameProjects.getSnapshot().worktrees).toBe('on')
  })

  it('creates, adopts, and opens the project, then turns worktrees on when asked', async () => {
    const { controls, create, adopt, startSession, setBundleEnabled, face } = await bench({ bundle: { enabled: false } })
    controls.request()
    await expect(face().createGameProject('Space Frogs', DOCUMENTS, true)).resolves.toEqual({ ok: true })
    expect(create).toHaveBeenCalledWith({ name: 'Space Frogs', directory: DOCUMENTS })
    expect(adopt).toHaveBeenCalledWith({ path: `${DOCUMENTS}/Space Frogs` })
    expect(startSession).toHaveBeenCalledWith(project.workspaceId, { clearPreviousDraft: false })
    expect(setBundleEnabled).toHaveBeenCalledWith(WORKTREE_BUNDLE, true)
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ requested: false, worktrees: 'on' })
  })

  it('reports a Host refusal without adopting anything', async () => {
    const { create, adopt, startSession, face } = await bench()
    create.mockResolvedValueOnce({ ok: false, error: { code: 'gameProject/exists', message: 'taken', details: { path: '/x' } } } as never)
    await expect(face().createGameProject('Taken', DOCUMENTS, false)).resolves.toEqual({ ok: false, code: 'gameProject/exists', message: 'taken' })
    // A refused name carries the Host's reason, which picks the dialog's message.
    create.mockResolvedValueOnce({
      ok: false, error: { code: 'gameProject/invalid-name', message: 'reserved', details: { name: 'CON', problem: 'device' } },
    } as never)
    await expect(face().createGameProject('CON', DOCUMENTS, false))
      .resolves.toEqual({ ok: false, code: 'gameProject/invalid-name', message: 'reserved', problem: 'device' })
    expect(adopt).not.toHaveBeenCalled()
    expect(startSession).not.toHaveBeenCalled()
  })

  it('opens on the game project request event while the Host serves game projects', async () => {
    const { ctx, face } = await bench()
    expect(face().hooks.gameProjects.getSnapshot().requested).toBe(false)
    ctx.emit('workspace/game-project-request')
    expect(face().hooks.gameProjects.getSnapshot().requested).toBe(true)
  })

  it('reads whether the user builds games with another agent', async () => {
    const { ctx, face } = await bench()
    const otherAgent = (): boolean => face().hooks.gameProjects.getSnapshot().otherAgent
    expect(otherAgent()).toBe(false)
    const form = createSnapshotStore<{
      status: 'loading' | 'ready' | 'unavailable'
      writable: boolean
      value: { step?: string; workflow?: string | null } | undefined
    }>({ status: 'loading', writable: false, value: undefined })
    const get = vi.fn(() => form)
    ctx.provide('configForms', { get })
    await settle()
    expect(get).toHaveBeenCalledExactlyOnceWith('ui-settings-account')
    expect(otherAgent()).toBe(false)
    form.set({ status: 'ready', writable: true, value: { step: 'agents', workflow: 'agent' } })
    expect(otherAgent()).toBe(true)
    form.set({ status: 'ready', writable: true, value: { step: 'done', workflow: 'standalone' } })
    expect(otherAgent()).toBe(false)
    form.set({ status: 'ready', writable: true, value: { step: 'done', workflow: null } })
    expect(otherAgent()).toBe(false)
  })

  it('hands Open existing folder to the sidebar flow', async () => {
    const { controls, add, face } = await bench()
    controls.request()
    face().openExistingFolder()
    expect(add).toHaveBeenCalledTimes(1)
    expect(face().hooks.gameProjects.getSnapshot().requested).toBe(false)
  })

  it('opens the dialog for an add request made before the Host answered, once the Host serves game projects', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { controls, shortcuts, add, face } = await bench({ answer: answer.promise })
    show(face())
    act(() => { controls.add() })
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'pending' }, requested: true })
    expect(add).not.toHaveBeenCalled()
    expect(shortcuts.state.getSnapshot().addRequested).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    answer.resolve({ ok: true, value: { directory: DOCUMENTS, required: true } })
    await settle()
    expect(screen.getByRole('dialog', { name: 'Create a game project to get started' })).toBeTruthy()
  })

  it('opens the request event\'s dialog once the Host that it waited for serves game projects', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { ctx, face } = await bench({ answer: answer.promise })
    ctx.emit('workspace/game-project-request')
    expect(face().hooks.gameProjects.getSnapshot().requested).toBe(true)
    answer.resolve({ ok: true, value: { directory: DOCUMENTS, required: false } })
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'on' }, requested: true })
  })

  it('ends the request event\'s request, without Add workspace, when the Host that it waited for serves no game projects', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { ctx, add, face } = await bench({ answer: answer.promise })
    ctx.emit('workspace/game-project-request')
    answer.reject(new Error('the Host did not answer'))
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'off' }, requested: false })
    expect(add).not.toHaveBeenCalled()
  })

  it('gives an add request that waited Add workspace when the Host does not serve game projects', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { controls, shortcuts, add, face } = await bench({ answer: answer.promise })
    controls.add()
    answer.reject(new Error('the Host did not answer'))
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'off' }, requested: false })
    expect(add).toHaveBeenCalledTimes(1)
    expect(shortcuts.state.getSnapshot().addRequested).toBe(true)
    // Later requests go to Add workspace at once.
    shortcuts.closeAdd()
    expect(controls.request()).toBe(false)
    controls.add()
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('opens the dialog for an add request made before the Host answered while the sidebar shows the game list', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { controls, shortcuts, add, face } = await bench({ answer: answer.promise, otherAgent: true })
    expect(face().hooks.gameProjects.getSnapshot().otherAgent).toBe(true)
    show(face())
    act(() => { controls.add() })
    answer.resolve({ ok: true, value: { directory: DOCUMENTS, required: true } })
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(add).not.toHaveBeenCalled()
    expect(shortcuts.state.getSnapshot().addRequested).toBe(false)
  })

  it('asks for no Add workspace, which only the hidden Workspace browser settles, while the sidebar shows the game list', async () => {
    const answer = Promise.withResolvers<unknown>()
    const { controls, shortcuts, add, face } = await bench({ answer: answer.promise, otherAgent: true })
    // A request that waited for an answer without game projects, a later one, and Open existing folder.
    controls.add()
    answer.reject(new Error('the Host did not answer'))
    await settle()
    expect(face().hooks.gameProjects.getSnapshot()).toMatchObject({ host: { status: 'off' }, requested: false })
    controls.add()
    face().openExistingFolder()
    expect(add).not.toHaveBeenCalled()
    expect(shortcuts.state.getSnapshot().addRequested).toBe(false)
  })
  it('starts no Session from New Session\'s shortcut while the user builds games with another agent, and forks as before', async () => {
    const { ctx, controls } = await bench()
    const navigation = { startSession: vi.fn(), forkSession: vi.fn(async (_sessionId: SessionId) => 'child' as SessionId) }
    const keyboard = controls.shortcutNavigation(navigation)
    keyboard.startSession()
    expect(navigation.startSession).toHaveBeenCalledExactlyOnceWith(undefined, undefined)
    const form = createSnapshotStore<{ status: 'ready'; writable: boolean; value: { step: string; workflow: string } }>({
      status: 'ready', writable: true, value: { step: 'done', workflow: 'agent' },
    })
    ctx.provide('configForms', { get: () => form })
    await settle()
    keyboard.startSession(project.workspaceId, { clearPreviousDraft: false })
    expect(navigation.startSession).toHaveBeenCalledOnce()
    const onCreated = vi.fn()
    await expect(keyboard.forkSession('parent' as SessionId, onCreated, { atSeq: 3 })).resolves.toBe('child')
    expect(navigation.forkSession).toHaveBeenCalledExactlyOnceWith('parent', onCreated, { atSeq: 3 })
    // Choosing WASD Engine on its own in Settings brings New Session back.
    form.set({ status: 'ready', writable: true, value: { step: 'done', workflow: 'standalone' } })
    keyboard.startSession(project.workspaceId)
    expect(navigation.startSession).toHaveBeenLastCalledWith(project.workspaceId, undefined)
  })
})
