/**
 * The Export / Share button of a game project: in the Session header after the agent preset label, in the New Session
 * row before the branch controls while the Session is blank, since the header shows no actions until the first prompt,
 * and among each project's actions in the projects view, which replaces the conversation while the user builds games
 * with another agent. It opens a dialog with three choices: share the game on WASD Engine's Explore page, share it with
 * a private link that stays off Explore, or export it on this computer for Windows, macOS, the Web, Android, and iOS,
 * as files to share or upload anywhere, each platform listed with its mark (`PlatformLogo.tsx`). Sharing names the
 * project's last release and whether the choice changes who can find the game, and takes optional release notes; it
 * lists the Windows and macOS builds that every share includes, which players install with the WASD Engine app, as
 * fixed rows, and offers the Web build, which the game's page then also plays in browsers, as the one checkbox, checked
 * each time the dialog opens, since the Web build is recommended. It offers to release as a new game once the project
 * has a game, and says when the folder releases the same game as another folder, as a copy does. In a Session, each
 * choice asks the Session's agent to do the work, so the recording, the builds, and the upload run as a turn the user
 * watches in the chat; the button shows only for a Session of a game project whose Peer may prompt it. In the projects
 * view, the dialog's last button shows instead the prompt that asks the other agent for the same work, written from the
 * choices by fixed rules, for the user to copy into that agent; it sends nothing.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Button, Checkbox, IconCheckOutlineRegular, IconDownloadOutlineRegular, IconGlobeOutlineRegular, IconLinkOutlineRegular,
  IconLoadingOutlineRegular, IconShareOutlineRegular, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PlatformLogo } from './PlatformLogo.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WasdDesktopPlatform, WasdMobilePlatform, WasdProjectView, WasdVisibility } from '../types.ts'
import type { NS, WasdPluginsUiKey } from './locales.ts'
import css from './ExportShareButton.module.css'

/** Longest release notes the dialog takes; the release tool keeps at most 1000 characters. */
export const NOTES_LIMIT = 1000

/** The desktop platforms every share builds and offers as downloads, in the order they build. */
export const DESKTOP_PLATFORMS: readonly WasdDesktopPlatform[] = ['windows', 'macos']

/** A platform the Export choice builds files for: a desktop platform, `web`, or a mobile platform. */
export type ExportPlatform = WasdDesktopPlatform | 'web' | WasdMobilePlatform

/** The platforms the Export choice offers, in the order it lists and builds them. */
export const EXPORT_PLATFORMS: readonly ExportPlatform[] = ['windows', 'macos', 'web', 'android', 'ios']

/** The platforms the Export choice starts with checked: the desktop builds, which need nothing else on this computer. */
export const DEFAULT_EXPORT_PLATFORMS: readonly ExportPlatform[] = ['windows', 'macos']

/**
 * Which game a share from the dialog goes to: `linked`, the project's game, or a new game for a project without one;
 * `same`, the project's game, chosen for a folder that shares it with another folder; `new`, a new game.
 */
export type ReleaseTarget = 'linked' | 'same' | 'new'

/** What the dialog asks the agent to share. */
export interface ShareRequest {
  /** Who can find the game from this version on. */
  readonly visibility: WasdVisibility
  /** Release notes; empty asks the agent to write them. */
  readonly notes: string
  /** Which game the release goes to. */
  readonly target: ReleaseTarget
  /** Whether the release also builds the Web version, which the game's page then also plays in browsers. */
  readonly web: boolean
}

/** What the dialog's choice asks for: a share on WASD Engine, or an export for platforms. */
export type ExportShareAction =
  | { readonly kind: 'share'; readonly request: ShareRequest }
  | { readonly kind: 'export'; readonly platforms: readonly ExportPlatform[] }

/**
 * Where a button registration sits: `header` among the Session header actions, or `newSession` in the New Session
 * row, which shows the button only while the Session is blank, at the row's control height.
 */
export type ExportSharePlacement = 'header' | 'newSession'

/** Registration-side placement and operations of the Export / Share button. */
export interface ExportShareInjected {
  /** The registration's slot. */
  readonly placement: ExportSharePlacement
  /**
   * Read what a project released.
   * @param projectDir - absolute game project folder.
   * @returns the project's view, or the reason it could not be read.
   */
  readonly readProject: (projectDir: string) => Promise<{ readonly view: WasdProjectView } | { readonly error: string }>
  /**
   * Ask the Session's agent to share the game on WASD Engine.
   * @param sessionId - the Session.
   * @param request - visibility, notes, target game, and whether to add the Web build.
   * @returns undefined once the prompt is queued, else why it was not.
   */
  readonly startShare: (sessionId: SessionId, request: ShareRequest) => Promise<string | undefined>
  /**
   * Ask the Session's agent to export the game for platforms.
   * @param sessionId - the Session.
   * @param platforms - the platforms, in {@link EXPORT_PLATFORMS} order.
   * @returns undefined once the prompt is queued, else why it was not.
   */
  readonly startExport: (sessionId: SessionId, platforms: readonly ExportPlatform[]) => Promise<string | undefined>
}

/** Props of {@link ExportShareButton}; the New Session options pass the same Session props as the header actions. */
export type ExportShareButtonProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<typeof NS> & InjectFace<ExportShareInjected>

/** Registration-side operations of {@link ProjectExportShareButton}. */
export interface ProjectExportShareInjected {
  /** Read what a project released, as {@link ExportShareInjected.readProject} does. */
  readonly readProject: ExportShareInjected['readProject']
  /**
   * The prompt that asks the agent building the game for the dialog's choice.
   * @param projectDir - absolute game project folder.
   * @param action - the share or the export.
   * @returns the prompt.
   */
  readonly prompt: (projectDir: string, action: ExportShareAction) => string
  /**
   * Put the prompt on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
}

/** Props of {@link ProjectExportShareButton}: one project of the projects view. */
export type ProjectExportShareButtonProps = PropsRuntime<'game-mcp.projects.actions'> & PropsLocale<typeof NS> & InjectFace<ProjectExportShareInjected>

/** How long the copy button says that the prompt was copied, or how to copy it, in milliseconds. */
const COPIED_MS = 2000

/**
 * What the dialog's last button does: in a Session, ask the Session's agent and return undefined once the prompt is
 * queued, else why it was not; in the projects view, write the prompt for the agent that builds the game.
 */
type DialogMode =
  | { readonly placement: ExportSharePlacement; readonly send: (action: ExportShareAction) => Promise<string | undefined> }
  | {
    readonly placement: 'project'
    readonly title: string
    readonly prompt: (action: ExportShareAction) => string
    readonly copyText: (text: string) => Promise<boolean>
  }

type Loaded = { readonly state: 'loading' } | { readonly state: 'ready'; readonly view: WasdProjectView } | { readonly state: 'failed'; readonly message: string }

/** The dialog's three choices. */
type Choice = 'explore' | 'private' | 'export'

/** One choice's icon, label, hint, and confirm button. */
interface ChoiceCopy {
  readonly choice: Choice
  readonly icon: typeof IconGlobeOutlineRegular
  readonly label: WasdPluginsUiKey
  readonly hint: WasdPluginsUiKey
  readonly confirm: WasdPluginsUiKey
}

/** The choices in the order the dialog lists them. */
const CHOICES: readonly ChoiceCopy[] = [
  { choice: 'explore', icon: IconGlobeOutlineRegular, label: 'share.explore', hint: 'share.exploreHint', confirm: 'share.confirmExplore' },
  { choice: 'private', icon: IconLinkOutlineRegular, label: 'share.private', hint: 'share.privateHint', confirm: 'share.confirmPrivate' },
  { choice: 'export', icon: IconDownloadOutlineRegular, label: 'share.export', hint: 'share.exportHint', confirm: 'share.confirmExport' },
]

const PLATFORM_LABELS: Readonly<Record<ExportPlatform, WasdPluginsUiKey>> = {
  windows: 'desktop.windows', macos: 'desktop.macos', web: 'export.web', android: 'export.android', ios: 'export.ios',
}
const PLATFORM_HINTS: Readonly<Record<ExportPlatform, WasdPluginsUiKey>> = {
  windows: 'export.windowsHint', macos: 'export.macosHint', web: 'export.webHint', android: 'export.androidHint', ios: 'export.iosHint',
}

/**
 * A set of platforms with one switched.
 * @param order - every platform of the list, in its order.
 * @param platforms - the platforms.
 * @param platform - the platform to switch.
 * @param on - whether it is in the set afterwards.
 * @returns the platforms in the list's order.
 */
function toggled<P extends ExportPlatform>(order: readonly P[], platforms: readonly P[], platform: P, on: boolean): P[] {
  return order.filter(item => item === platform ? on : platforms.includes(item))
}

/**
 * One platform of a list: its checkbox, mark, and name, and what it builds when the list says so. The whole row toggles
 * the checkbox, which takes the name as its label and the hint as its description.
 * @param props.platform - the platform.
 * @param props.name - the platform's localized name.
 * @param props.hint - what the platform builds; absent in a list of names only.
 * @param props.checked - whether the platform is in the set.
 * @param props.onChange - receives the requested checked state and the row's platform.
 * @param props.disabled - whether the row refuses changes.
 * @param props.id - unique prefix of the row's element ids.
 * @returns the row.
 */
function PlatformOption({ platform, name, hint, checked, onChange, disabled, id }: {
  readonly platform: ExportPlatform
  readonly name: string
  readonly hint?: string
  readonly checked: boolean
  readonly onChange: (next: boolean, platform: ExportPlatform) => void
  readonly disabled: boolean
  readonly id: string
}) {
  return (
    <label className={css.platform}>
      <input
        type="checkbox"
        className={css.platformBox}
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-name`}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        onChange={(event) => { onChange(event.target.checked, platform) }}
      />
      <PlatformLogo platform={platform} size={16} className={css.platformLogo} />
      <span className={css.platformText}>
        <span id={`${id}-name`} className={css.platformName}>{name}</span>
        {hint !== undefined && <span id={`${id}-hint`} className={css.hint}>{hint}</span>}
      </span>
    </label>
  )
}

/**
 * Render the Export / Share button of a Session and its dialog.
 * @param props - composed slot props.
 * @returns the button, or null when the Session has no game project, its Peer may not prompt it, or the New Session
 * row shows a Session that is no longer blank, whose header has the button.
 */
export function ExportShareButton({
  sessionId, useWorkspaces, useAccess, useSession, t, placement, readProject, startShare, startExport,
}: ExportShareButtonProps) {
  const projectDir = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const mayPrompt = useAccess('session/prompt')
  const blank = useSession(state => state.blank)
  if (projectDir === undefined || !mayPrompt || (placement === 'newSession' && !blank)) return null
  const send = (action: ExportShareAction): Promise<string | undefined> =>
    action.kind === 'share' ? startShare(sessionId, action.request) : startExport(sessionId, action.platforms)
  return <ExportShareDialog projectDir={projectDir} mode={{ placement, send }} readProject={readProject} t={t} />
}

/**
 * Render the Export / Share button of a project in the projects view and its dialog, whose last button shows the prompt
 * for the agent that builds the game.
 * @param props - composed slot props.
 * @returns the button.
 */
export function ProjectExportShareButton({ projectDir, title, t, readProject, prompt, copyText }: ProjectExportShareButtonProps) {
  return (
    <ExportShareDialog projectDir={projectDir} readProject={readProject} t={t}
      mode={{ placement: 'project', title, prompt: action => prompt(projectDir, action), copyText }} />
  )
}

/**
 * The button and its dialog.
 * @param props.projectDir - absolute game project folder.
 * @param props.mode - where the button sits and what the dialog's last button does.
 * @param props.readProject - reads what the project released.
 * @param props.t - copy.
 * @returns the button and the dialog.
 */
function ExportShareDialog({ projectDir, mode, readProject, t }: {
  readonly projectDir: string
  readonly mode: DialogMode
  readonly readProject: ExportShareInjected['readProject']
  readonly t: ExportShareButtonProps['t']
}) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [choice, setChoice] = useState<Choice>('explore')
  const [notes, setNotes] = useState('')
  const [newGame, setNewGame] = useState(false)
  const [web, setWeb] = useState(true)
  const [platforms, setPlatforms] = useState<readonly ExportPlatform[]>(DEFAULT_EXPORT_PLATFORMS)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [prompt, setPrompt] = useState<string>()
  const [copied, setCopied] = useState<'agent.copied' | 'agent.copyFailed'>()
  const promptArea = useRef<HTMLTextAreaElement>(null)
  const options = useRef<HTMLDivElement>(null)
  // Set by Back, so that the choices take the focus from the prompt view's buttons, which leave with it.
  const returning = useRef(false)
  const id = useId()
  useEffect(() => {
    if (copied === undefined) return
    const timer = setTimeout(() => { setCopied(undefined) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [copied])
  useEffect(() => {
    if (prompt !== undefined) {
      promptArea.current?.focus()
      return
    }
    if (!returning.current) return
    returning.current = false
    options.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus()
  }, [prompt])

  const show = (): void => {
    setOpen(true)
    setFailure(undefined)
    setPrompt(undefined)
    setNewGame(false)
    setWeb(true)
    setChoice('explore')
    setLoaded({ state: 'loading' })
    void readProject(projectDir).then((result) => {
      setLoaded('view' in result ? { state: 'ready', view: result.view } : { state: 'failed', message: result.error })
      // A private game's next share is private too unless the user picks Explore.
      if ('view' in result && result.view.game?.visibility === 'private') setChoice(current => current === 'explore' ? 'private' : current)
    })
  }
  const close = useCallback((): void => {
    if (!sending) setOpen(false)
  }, [sending])
  const view = loaded.state === 'ready' ? loaded.view : undefined
  const game = view?.game
  const sharedWith = view?.sharedWith
  const notGodot = view !== undefined && !view.godot
  const sharing = choice !== 'export'
  const confirm = useCallback(async (): Promise<void> => {
    const target: ReleaseTarget = game === undefined ? 'linked' : newGame ? 'new' : sharedWith === undefined ? 'linked' : 'same'
    const action: ExportShareAction = sharing
      ? { kind: 'share', request: { visibility: choice === 'private' ? 'private' : 'public', notes: notes.trim(), target, web } }
      : { kind: 'export', platforms }
    if (mode.placement === 'project') {
      setCopied(undefined)
      setPrompt(mode.prompt(action))
      return
    }
    setSending(true)
    setFailure(undefined)
    const refused = await mode.send(action)
    setSending(false)
    if (refused !== undefined) {
      setFailure(t(sharing ? 'share.failed' : 'export.failed', { message: refused }))
      return
    }
    setNotes('')
    setOpen(false)
  }, [choice, game, mode, newGame, notes, platforms, sharedWith, sharing, t, web])
  const onConfirm = useCallback((): void => { void confirm() }, [confirm])
  const copy = useCallback((): void => {
    if (prompt === undefined || mode.placement !== 'project') return
    void mode.copyText(prompt).then((accepted) => {
      setCopied(accepted ? 'agent.copied' : 'agent.copyFailed')
      if (accepted) return
      // A host that refuses clipboard writes, such as an embedded browser, still copies a keyboard selection.
      promptArea.current?.focus()
      promptArea.current?.select()
    })
  }, [mode, prompt])
  const back = useCallback((): void => {
    returning.current = true
    setPrompt(undefined)
  }, [])
  const togglePlatform = useCallback((on: boolean, platform: ExportPlatform): void => {
    setPlatforms(current => toggled(EXPORT_PLATFORMS, current, platform, on))
  }, [])
  // Releasing to the project's game changes who can find it when the choice differs from the game's visibility.
  const change = game === undefined || newGame
    ? undefined
    : choice === 'private' && game.visibility === 'public' ? t('share.toPrivate', { title: game.title })
      : choice === 'explore' && game.visibility === 'private' ? t('share.toPublic', { title: game.title }) : undefined
  const confirmLabel = mode.placement === 'project' ? 'agent.createPrompt' : CHOICES.find(item => item.choice === choice)?.confirm ?? 'share.confirmExplore'
  const blocked = sending || notGodot || loaded.state === 'loading' || (choice === 'export' && platforms.length === 0)

  return (
    <>
      <button type="button" className={css.trigger} data-placement={mode.placement} onClick={show} title={t('share.tooltip')}
        aria-label={mode.placement === 'project' ? t('share.projectLabel', { title: mode.title }) : undefined}>
        <IconShareOutlineRegular size={14} className={css.icon} />
        {t('share.button')}
      </button>
      <Modal
        open={open}
        onClose={close}
        className={css.dialog ?? ''}
        contentClassName={css.content ?? ''}
        title={t('share.title')}
        closeLabel={t('share.close')}
        description={t(prompt === undefined ? 'share.description' : 'agent.promptDescription')}
        footer={prompt !== undefined
          ? (
            <div className={css.footer}>
              <Button variant="ghost" onClick={back}>{t('agent.back')}</Button>
              <Button variant="primary" onClick={copy}>{t(copied ?? 'agent.copy')}</Button>
            </div>
          )
          : (
            <div className={css.footer}>
              <Button variant="ghost" onClick={close} disabled={sending}>{t('share.cancel')}</Button>
              <Button
                variant="primary"
                onClick={onConfirm}
                disabled={blocked}
                icon={sending ? <IconLoadingOutlineRegular size={16} className={css.spinner} /> : undefined}
              >
                {t(confirmLabel)}
              </Button>
            </div>
          )}
      >
        {prompt !== undefined
          ? (
            <div className={css.body}>
              <div className={css.field}>
                <label className={css.label} htmlFor={`${id}-prompt`}>{t('agent.prompt')}</label>
                <textarea
                  id={`${id}-prompt`}
                  ref={promptArea}
                  className={`${css.notes} ${css.prompt}`}
                  readOnly
                  rows={10}
                  value={prompt}
                  onFocus={(event) => { event.currentTarget.select() }}
                />
              </div>
            </div>
          )
          : (
            <div ref={options} className={css.body}>
              <div className={css.choices} role="radiogroup" aria-label={t('share.choice')}>
                {CHOICES.map(({ choice: value, icon: Icon, label, hint }) => (
                  <label key={value} className={css.choice} data-selected={choice === value ? '' : undefined}>
                    <input
                      type="radio"
                      name={`${id}-choice`}
                      className={css.radio}
                      value={value}
                      checked={choice === value}
                      disabled={sending}
                      aria-describedby={`${id}-${value}-hint`}
                      onChange={() => { setChoice(value) }}
                      {...value === 'explore' ? { 'data-modal-autofocus': true } : {}}
                    />
                    <Icon size={18} className={css.choiceIcon} />
                    <span className={css.choiceText}>
                      <span className={css.choiceLabel}>{t(label)}</span>
                      <span id={`${id}-${value}-hint`} className={css.hint}>{t(hint)}</span>
                    </span>
                  </label>
                ))}
              </div>
              {loaded.state === 'loading' && <p className={css.status}><IconLoadingOutlineRegular size={14} className={css.spinner} /></p>}
              {loaded.state === 'failed' && <p className={css.warning}>{t('share.loadFailed', { message: loaded.message })}</p>}
              {notGodot && <p className={css.warning}>{t('share.notGodot')}</p>}
              {sharing && game !== undefined && (
                <p className={css.status}>
                  {t('share.latest', { version: game.version })}
                  {' · '}
                  {t(game.visibility === 'private' ? 'share.isPrivate' : 'share.onExplore')}
                  {' · '}
                  <a href={game.url} target="_blank" rel="noreferrer noopener">{t('share.open')}</a>
                </p>
              )}
              {sharing && change !== undefined && <p className={css.notice}>{change}</p>}
              {sharing && game !== undefined && sharedWith !== undefined && <p className={css.warning}>{t('share.copy', { folder: sharedWith })}</p>}
              {sharing && (
                <>
                  <div className={css.field}>
                    <label className={css.label} htmlFor={`${id}-notes`}>{t('share.notes')}</label>
                    <textarea
                      id={`${id}-notes`}
                      aria-describedby={`${id}-notes-hint`}
                      className={css.notes}
                      value={notes}
                      maxLength={NOTES_LIMIT}
                      rows={3}
                      placeholder={t('share.notesPlaceholder')}
                      onChange={(event) => { setNotes(event.currentTarget.value) }}
                      disabled={sending || notGodot}
                    />
                    <span id={`${id}-notes-hint`} className={css.hint}>{t('share.notesHint')}</span>
                  </div>
                  <fieldset className={css.field}>
                    <legend className={css.label}>{t('share.platforms')}</legend>
                    <div className={css.platformList}>
                      {DESKTOP_PLATFORMS.map(platform => (
                        <div key={platform} className={css.platform} data-included="">
                          <IconCheckOutlineRegular size={16} className={css.included} />
                          <PlatformLogo platform={platform} size={16} className={css.platformLogo} />
                          <span className={css.platformText}>
                            <span className={css.platformName}>{t(PLATFORM_LABELS[platform])}</span>
                            <span className={css.hint}>{t('share.included')}</span>
                          </span>
                        </div>
                      ))}
                      <PlatformOption
                        platform="web"
                        id={`${id}-web`}
                        name={t('share.web')}
                        hint={t('share.webHint')}
                        checked={web}
                        onChange={setWeb}
                        disabled={sending || notGodot}
                      />
                    </div>
                    <span className={css.fieldNote}>{t('share.platformsHint')}</span>
                  </fieldset>
                  {game !== undefined && (
                    <div className={css.field}>
                      <Checkbox checked={newGame} onChange={setNewGame} label={t('share.newGame')} disabled={sending || notGodot} />
                      <span className={css.hint}>{t('share.newGameHint', { title: game.title })}</span>
                    </div>
                  )}
                </>
              )}
              {!sharing && (
                <fieldset className={css.field}>
                  <legend className={css.label}>{t('export.platforms')}</legend>
                  <div className={css.platformList}>
                    {EXPORT_PLATFORMS.map(platform => (
                      <PlatformOption
                        key={platform}
                        platform={platform}
                        id={`${id}-export-${platform}`}
                        name={t(PLATFORM_LABELS[platform])}
                        hint={t(PLATFORM_HINTS[platform])}
                        checked={platforms.includes(platform)}
                        onChange={togglePlatform}
                        disabled={sending || notGodot}
                      />
                    ))}
                  </div>
                  <span className={css.fieldNote}>{t('export.where')}</span>
                </fieldset>
              )}
              {failure !== undefined && <p className={css.warning} role="alert">{failure}</p>}
            </div>
          )}
      </Modal>
    </>
  )
}
