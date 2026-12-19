/**
 * WASD Engine game projects (fork-owned; `wasdengine/FORK.md` lists the fork changes): the
 * Create game project dialog. While the Host serves the `gameProject` Remote, the dialog
 * replaces Add workspace: the sidebar button, the add shortcut, the hero picker's add entry,
 * and the `workspace/game-project-request` event open it; it never opens by itself. A request
 * made before the Host answered waits for the answer, which opens the dialog; when the Host
 * does not serve game projects, a request of Add workspace's own openers gets Add workspace,
 * and one of the event ends, as the event does nothing after such an answer. While the
 * Host's first use waits for a game project and none is registered, its title asks for one to
 * get started. It creates the project folder on the Host, adopts it as a Workspace, and opens
 * a new Session in it; Open existing folder hands over to the sidebar's directory flow. While
 * the forge bundle is installed and off, it offers to turn the bundle on, so that a new
 * Session in a project that already has Sessions starts in its own worktree. While the user
 * builds games with another agent, it offers neither: that agent's Sessions never start a
 * turn and so never get a worktree, and the sidebar lists the game projects in place of the
 * Workspace browser, the only surface that shows the directory flow and settles its requests,
 * so no opener asks it for Add workspace then, and New Session's shortcut starts no Session,
 * since the window shows the game projects in place of the conversation. Other plugins add ways
 * to start, such as continuing a game from the account, through `workspace.game-project.actions`
 * at the start of the dialog's footer.
 */
import { useCallback, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { IWorkspaces, WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { GameProjectDefaults, GameProjectNameProblem } from '@deepseek-ai/dsh-api-workspace-controller/types'
// Type-only: pulls the generated `gameProject` and `pluginManager` Remote namespaces.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { Button, Checkbox, IconCloseOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, PropsHooks, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { StartSessionOptions, UiWorkspace } from '../navigation.ts'
import type { WorkspaceShortcutState } from '../shortcuts.ts'
import { de, en, es, fr, ja, pt, ru, zh, type GameProjectKey } from './locales.ts'
import css from './game-project.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Create game project dialog. */
    gameProject: GameProjectKey
  }

  interface SlotMap {
    /**
     * Other ways to start, in `order` at the start of the Create game project dialog's footer, such as continuing a
     * game from the account; declared while the dialog is.
     */
    'workspace.game-project.actions': { kind: 'list'; scope: 'root'; owner: GameProjectActionsOwner }
  }
}

/** Key of the list of other ways to start in the Create game project dialog's footer. */
export const GAME_PROJECT_ACTIONS_SLOT = 'workspace.game-project.actions'

/** What an entry of `workspace.game-project.actions` gets from the dialog. */
export interface GameProjectActionsOwner {
  /** Close the dialog, as Cancel does. */
  readonly close: () => void
  /** Whether a creation runs; an entry stays disabled meanwhile. */
  readonly busy: boolean
}

/** Dictionary namespace of the dialog. */
const NS = 'gameProject'

/** The bundle whose New Session option starts a Session in its own worktree. */
export const WORKTREE_BUNDLE = '@deepseek-ai/dsh-experimental-forge-bundle'

/**
 * Loader entry of the account plugin, whose settings hold the Desktop introduction's progress with the choice of how the
 * user builds games.
 */
export const INTRODUCTION_ENTRY = 'ui-settings-account'

/**
 * A character that the Host counts as visible in a game project name, as `GameProjectController` of
 * `@deepseek-ai/dsh-api-workspace-controller` does: a letter, digit, punctuation mark, symbol, or spacing mark other
 * than a default-ignorable code point and the blank Braille pattern. Create game project waits for one.
 */
const VISIBLE_CHARACTER = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}\p{Mc}]/u

/** The message of each reason the Host gives for a refused name. */
const NAME_PROBLEM_MESSAGES: Readonly<Record<GameProjectNameProblem, GameProjectKey>> = {
  invisible: 'error.invisibleName',
  unportable: 'error.invalidName',
  device: 'error.deviceName',
  git: 'error.gitName',
}

/** What the Host answered about game projects: `off` when it does not serve them. */
export type GameProjectHost =
  | { readonly status: 'pending' }
  | { readonly status: 'off' }
  | ({ readonly status: 'on' } & GameProjectDefaults)

/**
 * The forge bundle's state: `offer` while it is installed and off, which the dialog offers to turn on unless the user
 * builds games with another agent.
 */
export type WorktreeOffer = 'offer' | 'on' | 'unavailable'

/** State the openers and the dialog share. */
export interface GameProjectState {
  readonly host: GameProjectHost
  /** Whether a user action asked for the dialog; while the Host has not answered, the request waits for the answer. */
  readonly requested: boolean
  readonly worktrees: WorktreeOffer
  /**
   * Whether the user builds games with another agent: the introduction's workflow choice `agent`, which Settings › Other
   * agents changes on every platform. A connected agent's Session never starts a turn, so the dialog offers no worktrees,
   * and the sidebar's game list of `@deepseek-ai/dsh-client-ui-game-mcp` replaces the Workspace browser, which alone
   * shows the directory flow, so the dialog offers no Open existing folder.
   */
  readonly otherAgent: boolean
}

/**
 * Outcome of one creation attempt; a failure carries the Host's error code and message, and a refused name the Host's
 * reason.
 */
export type GameProjectOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly problem?: GameProjectNameProblem }

/** Business face of the dialog. */
export interface GameProjectDialogInjected {
  hooks: {
    /** Host answer, open request, worktree offer, and whether the user builds games with another agent. */
    gameProjects: HostObservable<GameProjectState>
    /** The sidebar's directory flow requests, which hide the dialog while a folder is picked. */
    workspaceShortcuts: HostObservable<WorkspaceShortcutState>
    /** Whether a directory flow occupies the sidebar, which Open existing folder needs. */
    directoryFlow: HostObservable<boolean>
  }
  /**
   * Create, adopt, and open a game project, then turn worktrees on when asked.
   * @param name - folder name.
   * @param directory - parent folder.
   * @param worktrees - whether to turn the forge bundle on afterwards.
   * @returns the outcome; never rejects.
   */
  createGameProject: (name: string, directory: string, worktrees: boolean) => Promise<GameProjectOutcome>
  /** Close the dialog and open the sidebar's directory flow. */
  openExistingFolder: () => void
  /** Close a dialog a user action opened. */
  settleGameProject: () => void
}

/** Props of the dialog entry in `shell.overlay`. */
export type GameProjectDialogProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<typeof NS>
  & Omit<GameProjectDialogInjected, 'hooks'>
  & PropsHooks<GameProjectDialogInjected['hooks']>
  & PropsRenderSlots<typeof GAME_PROJECT_ACTIONS_SLOT>

/** Services and requests the dialog builds on. */
export interface GameProjectDependencies {
  readonly workspaces: Pick<IWorkspaces, 'create'>
  readonly startSession: (workspaceId: WorkspaceId, options: StartSessionOptions) => void
  /** The Workspace browser's requests; `add` asks it for Add workspace, which only the browser shows and settles. */
  readonly shortcuts: { readonly state: HostObservable<WorkspaceShortcutState>; readonly add: () => void }
  readonly directoryFlow: HostObservable<boolean>
}

/** The navigation that the keyboard commands of `installWorkspaceShortcuts` call. */
export type ShortcutNavigation = Pick<UiWorkspace, 'startSession' | 'forkSession'>

/** Openers of the dialog, and the keyboard commands' navigation. */
export interface GameProjectControls {
  /**
   * Open the dialog while the Host serves game projects. While the Host has not answered yet, the request waits for the
   * answer, which opens the dialog, or the Workspace browser's Add workspace when the Host does not serve game projects.
   * @returns whether the dialog took the request; false while the Host does not serve game projects or no Host is
   *   asked, and the caller then falls back to Add workspace itself.
   */
  readonly request: () => boolean
  /**
   * The sidebar's add button and the add shortcut: {@link GameProjectControls.request}, or else the Workspace browser's
   * Add workspace, which runs only while the sidebar shows the browser with a directory flow.
   */
  readonly add: () => void
  /**
   * Wrap the navigation of the keyboard commands: New Session starts no Session while the user builds games with another
   * agent, whose window shows the game projects in place of the conversation.
   * @param navigation - the Workspace UI's navigation.
   * @returns the navigation for `installWorkspaceShortcuts`.
   */
  readonly shortcutNavigation: (navigation: ShortcutNavigation) => ShortcutNavigation
}

/**
 * Register the dictionaries, the `workspace/game-project-request` listener, and, while the
 * composition serves the `gameProject` Remote, the dialog; ask the Host whether it serves game
 * projects then and after every reconnection. The worktree option needs the `pluginManager`
 * Remote as well, and stays hidden while the settings service reports that the user builds
 * games with another agent.
 * @param ctx - ui-workspace plugin context.
 * @param dependencies - Workspace adoption, navigation, and the sidebar's directory flow.
 * @returns the dialog's opener and the keyboard commands' navigation.
 */
export function applyGameProjects(ctx: Context, dependencies: GameProjectDependencies): GameProjectControls {
  const state = createSnapshotStore<GameProjectState>({
    host: { status: 'pending' }, requested: false, worktrees: 'unavailable', otherAgent: false,
  })
  const update = (change: Partial<GameProjectState>): void => { state.set({ ...state.getSnapshot(), ...change }) }
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-workspace: game project dictionaries')

  // The settings service holds the introduction's progress, which keeps how the user builds games on every platform;
  // the choice decides the worktree option.
  ctx.inject(['configForms'], (inner) => {
    // The workflow `agent` marks games built with another agent.
    const form = inner.configForms.get<{ readonly workflow?: string | null }>(INTRODUCTION_ENTRY)
    const sync = (): void => {
      // The saved value alone decides, as for the projects view of `@deepseek-ai/dsh-client-ui-game-mcp`, so both agree.
      const otherAgent = form.getSnapshot().value?.workflow === 'agent'
      if (state.getSnapshot().otherAgent !== otherAgent) update({ otherAgent })
    }
    inner.effect(() => {
      const unsubscribe = form.subscribe(sync)
      sync()
      return unsubscribe
    }, 'ui-workspace: game project reads how the user builds games')
  })

  /** The plugin manager while the composition serves it. */
  let plugins: Context['remote']['pluginManager'] | undefined
  ctx.inject(['remote.pluginManager'], (inner) => {
    plugins = inner.remote.pluginManager
    inner.effect(() => () => { plugins = undefined }, 'ui-workspace: game project plugin manager')
  })
  const readWorktreeOffer = (): void => {
    if (plugins === undefined) {
      update({ worktrees: 'unavailable' })
      return
    }
    plugins.listBundles().then((result) => {
      const bundle = result.ok ? result.value.find(entry => entry.name === WORKTREE_BUNDLE) : undefined
      update({ worktrees: bundle === undefined ? 'unavailable' : bundle.enabled ? 'on' : 'offer' })
    }, (reason: unknown) => {
      // Without a plugin list the dialog has no worktree option to offer.
      console.warn('game project: plugin list unavailable:', reason)
      update({ worktrees: 'unavailable' })
    })
  }
  const enableWorktrees = (): void => {
    plugins?.setBundleEnabled(WORKTREE_BUNDLE, true).then((result) => {
      if (result.ok && result.value.application !== 'failed') update({ worktrees: 'on' })
      else console.warn('game project: worktrees were not turned on:', result.ok ? result.value.error : result.error)
    }, (reason: unknown) => { console.warn('game project: worktrees were not turned on:', reason) })
  }
  const settle = (): void => { update({ requested: false }) }
  // Only the Workspace browser shows the directory flow and settles an add request. While the user builds games with
  // another agent the sidebar's game list replaces it, and a request it never settles would keep the dialog closed.
  const addWorkspace = (): void => {
    if (!state.getSnapshot().otherAgent && dependencies.directoryFlow.getSnapshot()) dependencies.shortcuts.add()
  }
  /** Whether the composition serves the `gameProject` Remote, so that the Host's answer comes. */
  let asking = false
  /** Whether an opener of Add workspace made the request that waits for the Host's answer. */
  let addWaits = false

  ctx.inject(['remote.gameProject', 'slots'], (inner) => {
    const remote = inner.remote.gameProject
    let generation = 0
    const answer = (host: Exclude<GameProjectHost, { readonly status: 'pending' }>): void => {
      const { host: before, requested } = state.getSnapshot()
      const add = addWaits && before.status === 'pending' && requested
      addWaits = false
      // No request waits on a Host without game projects; one of Add workspace's openers gets Add workspace instead.
      update(host.status === 'on' ? { host } : { host, requested: false })
      if (host.status === 'off' && add) addWorkspace()
    }
    const readHost = (): void => {
      const current = ++generation
      remote.defaults().then((result) => {
        if (current !== generation) return
        answer(result.ok ? { status: 'on', ...result.value } : { status: 'off' })
        if (result.ok && result.value.required) readWorktreeOffer()
      }, (_reason: unknown) => {
        // A Host without game projects keeps Add workspace as upstream ships it.
        if (current === generation) answer({ status: 'off' })
      })
    }
    inner.effect(() => {
      asking = true
      return () => {
        asking = false
        addWaits = false
        generation += 1
        update({ host: { status: 'pending' }, requested: false })
      }
    }, 'ui-workspace: game project Host answer')
    readHost()
    inner.on('connection/reset', readHost)

    const createGameProject = async (name: string, directory: string, worktrees: boolean): Promise<GameProjectOutcome> => {
      try {
        const created = await remote.create({ name, directory })
        if (!created.ok) {
          const { error } = created
          return error.code === 'gameProject/invalid-name'
            ? { ok: false, code: error.code, message: error.message, problem: error.details.problem }
            : { ok: false, code: error.code, message: error.message }
        }
        // Adoption is idempotent and merges the row into the Client list that navigation reads.
        const workspace = await dependencies.workspaces.create({ path: created.value.workspace.path })
        settle()
        dependencies.startSession(workspace.workspaceId, { clearPreviousDraft: false })
      } catch (error: unknown) {
        return { ok: false, code: 'gameProject/create-failed', message: error instanceof Error ? error.message : String(error) }
      }
      if (worktrees) enableWorktrees()
      return { ok: true }
    }
    const injected = (): GameProjectDialogInjected => ({
      hooks: { gameProjects: state, workspaceShortcuts: dependencies.shortcuts.state, directoryFlow: dependencies.directoryFlow },
      createGameProject,
      openExistingFolder: () => {
        settle()
        addWorkspace()
      },
      settleGameProject: settle,
    })
    inner.slots.inject('shell.overlay', () => inner.slots.register({
      name: 'shell.overlay', id: 'workspace.game-project', locale: NS, inject: injected,
      children: { 'workspace.game-project.actions': { kind: 'list', scope: 'root' } },
    }, GameProjectDialog))
  })
  /**
   * Ask for the dialog.
   * @param add - whether an opener of Add workspace asks, which gets Add workspace when the Host that the request
   *   waited for does not serve game projects.
   * @returns whether the dialog took the request.
   */
  const open = (add: boolean): boolean => {
    const { host } = state.getSnapshot()
    // At each launch the Host's answer waits for its Documents lookup; a request meanwhile waits for the answer.
    if (host.status === 'off' || (host.status === 'pending' && !asking)) return false
    if (host.status === 'pending' && add) addWaits = true
    update({ requested: true })
    readWorktreeOffer()
    return true
  }
  ctx.on('workspace/game-project-request', () => { open(false) })
  const request = (): boolean => open(true)
  return {
    request,
    add: () => { if (!request()) addWorkspace() },
    shortcutNavigation: navigation => ({
      startSession: (workspaceId, options) => {
        if (!state.getSnapshot().otherAgent) navigation.startSession(workspaceId, options)
      },
      forkSession: (sessionId, onCreated, options) => navigation.forkSession(sessionId, onCreated, options),
    }),
  }
}

/**
 * The `shell.overlay` entry: the dialog while a user action asked for it, titled for the
 * first game project while first use waits for one and none is registered; nothing while
 * the sidebar's directory flow picks a folder, for a Peer that may not create one, or while
 * the Host does not serve game projects.
 * @param props - shared state, the creation and hand-over callbacks, and the locale seat.
 * @returns the dialog, or null.
 */
export function GameProjectDialog({
  useGameProjects, useWorkspaceShortcuts, useDirectoryFlow, useWorkspaces, useRemoteAccess,
  createGameProject, openExistingFolder, settleGameProject, renderSlot, t,
}: GameProjectDialogProps) {
  const host = useGameProjects(state => state.host)
  const requested = useGameProjects(state => state.requested)
  const offerWorktrees = useGameProjects(state => state.worktrees === 'offer' && !state.otherAgent)
  // Only the Workspace browser shows the directory flow and settles its requests; while the user builds games with
  // another agent the sidebar shows the game list instead, so Open existing folder has no flow to open, and a request
  // the browser never settled picks nothing and must not hide the dialog from every later one.
  const browserShown = useGameProjects(state => !state.otherAgent)
  const picking = useWorkspaceShortcuts(state => state.addRequested || state.directoryBusy) && browserShown
  const flowAvailable = useDirectoryFlow(occupied => occupied) && browserShown
  const empty = useWorkspaces(state => state.phase === 'ready' && state.items.length === 0)
  const mayCreate = useRemoteAccess('gameProject/create')
  const mayAdopt = useRemoteAccess('workspace/create')
  const renderActions = useCallback(
    (busy: boolean) => renderSlot(GAME_PROJECT_ACTIONS_SLOT, { close: settleGameProject, busy }),
    [renderSlot, settleGameProject],
  )
  if (host.status !== 'on' || !mayCreate || !mayAdopt || picking || !requested) return null
  return (
    <GameProjectForm
      first={host.required && empty}
      suggested={host.directory}
      offerWorktrees={offerWorktrees}
      flowAvailable={flowAvailable}
      createGameProject={createGameProject}
      openExistingFolder={openExistingFolder}
      close={settleGameProject}
      actions={renderActions}
      t={t}
    />
  )
}

/** One opening of the dialog: the draft and the in-flight attempt live and die with it. */
function GameProjectForm({ first, suggested, offerWorktrees, flowAvailable, createGameProject, openExistingFolder, close, actions, t }: {
  /** Whether this is the first game project, which the title asks for to get started. */
  first: boolean
  suggested: string | null
  /** Whether the dialog offers to turn the forge bundle on. */
  offerWorktrees: boolean
  /** Whether the dialog offers Open existing folder: the sidebar shows the Workspace browser and its directory flow. */
  flowAvailable: boolean
  createGameProject: GameProjectDialogInjected['createGameProject']
  openExistingFolder: () => void
  close: () => void
  /** The entries of `workspace.game-project.actions`, given whether a creation runs. */
  actions: (busy: boolean) => ReactNode
  t: GameProjectDialogProps['t']
}) {
  const [name, setName] = useState('')
  const [directory, setDirectory] = useState(suggested ?? '')
  const [isolate, setIsolate] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // IME composition: Enter that commits a composition must not submit.
  const composing = useRef(false)
  const trimmedName = name.trim()
  const trimmedDirectory = directory.trim()
  const blocked = creating || !VISIBLE_CHARACTER.test(trimmedName) || trimmedDirectory === ''
  const title = first ? t('title.required') : t('title')
  const dismiss = useCallback((): void => {
    if (!creating) close()
  }, [close, creating])
  const submit = useCallback((): void => {
    if (blocked) return
    setCreating(true)
    setError(null)
    void createGameProject(trimmedName, trimmedDirectory, offerWorktrees && isolate).then((outcome) => {
      // A created project closes the dialog through the project list or the settled request.
      if (outcome.ok) return
      setCreating(false)
      switch (outcome.code) {
        case 'gameProject/exists':
          setError(t('error.exists', { name: trimmedName }))
          break
        case 'gameProject/invalid-name':
          setError(t(NAME_PROBLEM_MESSAGES[outcome.problem ?? 'unportable'], { name: trimmedName }))
          break
        case 'gameProject/invalid-directory':
          setError(t('error.invalidDirectory'))
          break
        default:
          setError(t('error.failed', { message: outcome.message }))
      }
    })
  }, [blocked, createGameProject, isolate, offerWorktrees, t, trimmedDirectory, trimmedName])
  const enter = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !composing.current) {
      event.preventDefault()
      submit()
    }
  }
  return (
    <Modal open headless title={title} onClose={dismiss} className={css.dialog as string}>
      <div className={css.header}>
        <h2 className={css.title}>{title}</h2>
        <button type="button" className={css.close} aria-label={t('action.close')} disabled={creating} onClick={dismiss}>
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
      <div className={css.body}>
        <p className={css.description}>{t('description')}</p>
        <label className={css.field}>
          <span className={css.label}>{t('field.name')}</span>
          <input
            className={css.input}
            value={name}
            placeholder={t('placeholder.name')}
            data-modal-autofocus
            disabled={creating}
            onChange={(event) => { setName(event.target.value); setError(null) }}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={() => { composing.current = false }}
            onKeyDown={enter}
          />
        </label>
        <label className={css.field}>
          <span className={css.label}>{t('field.location')}</span>
          <input
            className={css.input}
            value={directory}
            spellCheck={false}
            disabled={creating}
            onChange={(event) => { setDirectory(event.target.value); setError(null) }}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={() => { composing.current = false }}
            onKeyDown={enter}
          />
          <span className={css.hint}>{suggested === null ? t('hint.noLocation') : t('hint.location')}</span>
        </label>
        {offerWorktrees && (
          <div className={css.option}>
            <Checkbox checked={isolate} disabled={creating} onChange={setIsolate} label={t('worktrees.label')} />
            <span className={css.hint}>{t('worktrees.hint')}</span>
          </div>
        )}
        {error !== null && <div className={css.error} role="alert">{error}</div>}
      </div>
      <div className={css.footer}>
        {actions(creating)}
        {flowAvailable && (
          <Button variant="ghost" className={css.secondary} disabled={creating} onClick={openExistingFolder}>
            {t('action.openExisting')}
          </Button>
        )}
        <Button variant="outline" disabled={creating} onClick={dismiss}>{t('action.cancel')}</Button>
        <Button variant="primary" disabled={blocked} onClick={submit}>{creating ? t('action.creating') : t('action.create')}</Button>
      </div>
    </Modal>
  )
}
