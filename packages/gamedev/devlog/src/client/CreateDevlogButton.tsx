/**
 * The Create devlog button of a game project: in the Session header after Export / Share, in the New Session row while
 * the Session is blank, since the header shows no actions until the first prompt, and among each project's actions in
 * the projects view, which replaces the conversation while the user builds games with another agent. It opens a dialog
 * that lists the devlog's entries, newest first, each with a checkbox and the videos and images it links, each
 * previewed with a checkbox of its own; a video plays while the pointer rests on it. Entries that a rendered devlog
 * video covers start unchecked, the others checked with their clips. The dialog also takes the video's shape and the
 * user's notes. In a Session, Next starts the devlog video: a Session of the project opens, the devlog Remote makes the
 * video's folder, and that Session gets the prompt to make it; the button shows only for a Session of a game project
 * whose Peer may prompt it. When the video does not start after navigation to that Session took the dialog away, that
 * Session's own button shows why in a toast.
 * In the projects view, Create prompt makes the folder the same way and shows the prompt that asks the other agent to
 * make the video, written from the choices by fixed rules, for the user to copy into that agent; it sends nothing.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Button, IconLoadingOutlineRegular, IconPlayOutlineRegular, IconWarningOutlineRegular, Modal, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  DevlogEntryView, DevlogEpisodeEntry, DevlogEpisodeRequest, DevlogMediaView, DevlogProjectView, DevlogVideoFormat,
} from '../types.ts'
import type { DevlogUiKey, NS } from './locales.ts'
import css from './CreateDevlogButton.module.css'

/** Longest notes the dialog takes, as the Remote does. */
export const NOTES_LIMIT = 2000

/** The shapes the dialog offers, in its order. */
export const FORMATS: readonly DevlogVideoFormat[] = ['landscape', 'vertical']

/**
 * Where a button registration sits: `header` among the Session header actions, or `newSession` in the New Session
 * row, which shows the button only while the Session is blank.
 */
export type CreateDevlogPlacement = 'header' | 'newSession'

/** Why Next started no devlog video. */
export interface DevlogStartRefusal {
  /** The reason, which follows "Could not start the devlog video." */
  readonly message: string
  /** The Session that navigation opened for the video, left without its prompt, or undefined when it opened none. */
  readonly sessionId: SessionId | undefined
}

/** A refusal left for the Create devlog button of the Session that opened for the video. */
export interface DevlogRefusalNotice {
  readonly sessionId: SessionId
  readonly message: string
  /** Counts the refusals, so that each one shows its own toast. */
  readonly seq: number
}

/** Registration-side placement and operations of the Create devlog button. */
export interface CreateDevlogInjected {
  readonly hooks: {
    /** The refusal that waits for its Session's Create devlog button, or null; bound as `useRefusal`. */
    readonly refusal: ObservableSnapshot<DevlogRefusalNotice | null>
  }
  /** The registration's slot. */
  readonly placement: CreateDevlogPlacement
  /**
   * Read a project's devlog.
   * @param projectDir - absolute game project folder.
   * @returns the devlog, or the reason it could not be read.
   */
  readonly readDevlog: (projectDir: string) => Promise<{ readonly view: DevlogProjectView } | { readonly error: string }>
  /**
   * The address of a devlog file's preview.
   * @param projectDir - absolute game project folder.
   * @param path - the file, as {@link DevlogMediaView} gives it.
   * @returns the address, or undefined where the page cannot load one.
   */
  readonly mediaUrl: (projectDir: string, path: string) => string | undefined
  /**
   * Start a devlog video in a Session of the project's Workspace.
   * @param workspaceId - the project's Workspace.
   * @param projectDir - absolute game project folder.
   * @param request - the entries and clips, the shape, and the notes.
   * @returns undefined once the Session got its prompt, else why not, with the Session that opened for the video.
   */
  readonly start: (workspaceId: WorkspaceId, projectDir: string, request: DevlogEpisodeRequest) => Promise<DevlogStartRefusal | undefined>
  /**
   * Leave a refusal for the Create devlog button of the Session that opened for the video, which shows it in a toast.
   * @param sessionId - the Session that opened for the video.
   * @param message - why the video did not start.
   */
  readonly reportRefusal: (sessionId: SessionId, message: string) => void
  /**
   * Drop a refusal once a button shows its toast; a newer refusal stays.
   * @param seq - the refusal's count.
   */
  readonly dismissRefusal: (seq: number) => void
}

/** Props of {@link CreateDevlogButton}; the New Session options pass the same Session props as the header actions. */
export type CreateDevlogButtonProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<typeof NS> & InjectFace<CreateDevlogInjected>

/** Registration-side operations of {@link ProjectCreateDevlogButton}. */
export interface ProjectCreateDevlogInjected {
  /** Read a project's devlog, as {@link CreateDevlogInjected.readDevlog} does. */
  readonly readDevlog: CreateDevlogInjected['readDevlog']
  /** The address of a devlog file's preview, as {@link CreateDevlogInjected.mediaUrl} gives it. */
  readonly mediaUrl: CreateDevlogInjected['mediaUrl']
  /**
   * Make the devlog video's folder and write the prompt that asks the agent building the game to make the video.
   * @param projectDir - absolute game project folder.
   * @param request - the entries and clips, the shape, and the notes.
   * @returns the prompt, or why the folder could not be made.
   */
  readonly prompt: (
    projectDir: string, request: DevlogEpisodeRequest,
  ) => Promise<{ readonly prompt: string } | { readonly refused: string }>
  /**
   * Put the prompt on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
}

/** Props of {@link ProjectCreateDevlogButton}: one project of the projects view. */
export type ProjectCreateDevlogButtonProps = PropsRuntime<'game-mcp.projects.actions'> & PropsLocale<typeof NS> & InjectFace<ProjectCreateDevlogInjected>

/** How long the copy button says that the prompt was copied, or how to copy it, in milliseconds. */
const COPIED_MS = 2000

/**
 * How long a refusal's toast holds before it fades, in milliseconds: time to read its text, from 3 to 8 seconds.
 * @param text - the toast's text.
 * @returns the hold.
 */
function readingHold(text: string): number {
  return Math.min(8_000, Math.max(3_000, text.length * 80))
}

/**
 * What Next does: in a Session, start the devlog video there and return undefined once its Session got the prompt,
 * else why not, and hand a refusal that comes after the dialog left the page to the Session that opened for the video;
 * in the projects view, make the video's folder and write the prompt for the agent that builds the game.
 */
type DialogMode =
  | {
    readonly placement: CreateDevlogPlacement
    readonly send: (request: DevlogEpisodeRequest) => Promise<DevlogStartRefusal | undefined>
    readonly report: (refusal: DevlogStartRefusal) => void
  }
  | {
    readonly placement: 'project'
    readonly title: string
    readonly prompt: (request: DevlogEpisodeRequest) => Promise<{ readonly prompt: string } | { readonly refused: string }>
    readonly copyText: (text: string) => Promise<boolean>
  }

type Loaded = { readonly state: 'loading' } | { readonly state: 'ready'; readonly view: DevlogProjectView } | { readonly state: 'failed'; readonly message: string }

/** What the dialog has chosen: the clips of each checked entry, by {@link entryKey}. */
export type Choice = ReadonlyMap<string, ReadonlySet<string>>

/**
 * The key of an entry, unique among the devlog's entries.
 * @param entry - the entry.
 * @returns its date, title, and occurrence.
 */
export function entryKey(entry: Pick<DevlogEntryView, 'date' | 'title' | 'occurrence'>): string {
  return `${entry.date}\n${entry.title}\n${String(entry.occurrence)}`
}

/**
 * The choice a dialog starts with: every entry no rendered devlog video covers, with its clips that exist.
 * @param entries - the devlog's entries.
 * @returns the choice.
 */
export function initialChoice(entries: readonly DevlogEntryView[]): Choice {
  return fullChoice(entries.filter(entry => entry.episode === undefined))
}

/**
 * Every entry with its clips that exist.
 * @param entries - the entries.
 * @returns the choice.
 */
export function fullChoice(entries: readonly DevlogEntryView[]): Choice {
  return new Map(entries.map(entry => [entryKey(entry), new Set(entry.media.filter(file => file.exists).map(file => file.path))]))
}

/**
 * The entries of a choice, in the devlog's order, each with its chosen clips in the order it links them.
 * @param entries - the devlog's entries.
 * @param choice - the choice.
 * @returns the entries the request names.
 */
export function chosenEntries(entries: readonly DevlogEntryView[], choice: Choice): DevlogEpisodeEntry[] {
  return entries.flatMap((entry): DevlogEpisodeEntry[] => {
    const clips = choice.get(entryKey(entry))
    if (clips === undefined) return []
    return [{
      date: entry.date,
      title: entry.title,
      ...entry.occurrence === 1 ? {} : { occurrence: entry.occurrence },
      media: entry.media.map(file => file.path).filter(path => clips.has(path)),
    }]
  })
}

/**
 * A file's name, for labels.
 * @param path - the path.
 * @returns its last segment.
 */
function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * The preview of one video or image: a video plays, muted, while the pointer rests on it.
 * @param props.url - the preview's address; absent shows the file's name only.
 * @param props.file - the file.
 * @param props.label - what the preview stands for, for assistive technology.
 * @returns the preview.
 */
function Preview({ url, file, label }: { readonly url: string | undefined; readonly file: DevlogMediaView; readonly label: string }) {
  if (url === undefined || !file.exists) return <span className={css.noPreview}>{fileName(file.path)}</span>
  if (file.kind === 'image') return <img className={css.preview} src={url} alt={label} loading="lazy" />
  return (
    <video
      className={css.preview}
      src={url}
      aria-label={label}
      muted
      loop
      playsInline
      preload="metadata"
      onMouseEnter={(event) => { void event.currentTarget.play().catch(() => { /* A preview that cannot play stays still. */ }) }}
      onMouseLeave={(event) => {
        event.currentTarget.pause()
        event.currentTarget.currentTime = 0
      }}
    />
  )
}

/**
 * Render the Create devlog button of a Session and its dialog, and the toast of a refusal left for the Session.
 * @param props - composed slot props.
 * @returns the button, or null when the Session has no game project, its Peer may not prompt it, or the New Session
 * row shows a Session that is no longer blank, whose header has the button.
 */
export function CreateDevlogButton({
  sessionId, useWorkspaces, useAccess, useSession, useRefusal, t, placement, readDevlog, mediaUrl, start, reportRefusal, dismissRefusal,
}: CreateDevlogButtonProps) {
  const projectDir = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const workspaceId = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.workspaceId)
  const mayPrompt = useAccess('session/prompt')
  const blank = useSession(state => state.blank)
  const refusal = useRefusal(state => state?.sessionId === sessionId ? state : null)
  const visible = projectDir !== undefined && workspaceId !== undefined && mayPrompt && !(placement === 'newSession' && !blank)
  // A shown button takes the refusal as its toast shows, so a toast that the user leaves before it fades does not come back.
  const [shown, setShown] = useState<DevlogRefusalNotice | null>(null)
  useEffect(() => {
    if (!visible || refusal === null) return
    setShown(refusal)
    dismissRefusal(refusal.seq)
  }, [visible, refusal, dismissRefusal])
  const toastDone = useCallback((): void => { setShown(null) }, [])
  if (!visible) return null
  const send = (request: DevlogEpisodeRequest): Promise<DevlogStartRefusal | undefined> => start(workspaceId, projectDir, request)
  const report = (refused: DevlogStartRefusal): void => {
    if (refused.sessionId !== undefined) reportRefusal(refused.sessionId, refused.message)
  }
  return (
    <>
      <CreateDevlogDialog projectDir={projectDir} mode={{ placement, send, report }} readDevlog={readDevlog} mediaUrl={mediaUrl} t={t} />
      {shown !== null && <RefusalToast key={shown.seq} refusal={shown} done={toastDone} t={t} />}
    </>
  )
}

/**
 * The toast of a refusal left for a Session, held long enough to read the reason.
 * @param props.refusal - the refusal.
 * @param props.done - called once the toast has faded.
 * @param props.t - copy.
 * @returns the toast.
 */
function RefusalToast({ refusal, done, t }: {
  readonly refusal: DevlogRefusalNotice
  readonly done: () => void
  readonly t: CreateDevlogButtonProps['t']
}) {
  const text = t('devlog.failed', { message: refusal.message })
  return <Toast text={text} icon={<IconWarningOutlineRegular />} holdMs={readingHold(text)} onDone={done} />
}

/**
 * Render the Create devlog button of a project in the projects view and its dialog, whose last button shows the prompt
 * for the agent that builds the game.
 * @param props - composed slot props.
 * @returns the button.
 */
export function ProjectCreateDevlogButton({
  projectDir, title, t, readDevlog, mediaUrl, prompt, copyText,
}: ProjectCreateDevlogButtonProps) {
  return (
    <CreateDevlogDialog projectDir={projectDir} readDevlog={readDevlog} mediaUrl={mediaUrl} t={t}
      mode={{ placement: 'project', title, prompt: request => prompt(projectDir, request), copyText }} />
  )
}

/**
 * The button and its dialog.
 * @param props.projectDir - absolute game project folder.
 * @param props.mode - where the button sits and what the dialog's last button does.
 * @param props.readDevlog - reads the project's devlog.
 * @param props.mediaUrl - addresses a devlog file's preview.
 * @param props.t - copy.
 * @returns the button and the dialog.
 */
function CreateDevlogDialog({ projectDir, mode, readDevlog, mediaUrl, t }: {
  readonly projectDir: string
  readonly mode: DialogMode
  readonly readDevlog: CreateDevlogInjected['readDevlog']
  readonly mediaUrl: CreateDevlogInjected['mediaUrl']
  readonly t: CreateDevlogButtonProps['t']
}) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [choice, setChoice] = useState<Choice>(new Map())
  const [format, setFormat] = useState<DevlogVideoFormat>('landscape')
  const [notes, setNotes] = useState('')
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [prompt, setPrompt] = useState<string>()
  const [copied, setCopied] = useState<'devlog.copied' | 'devlog.copyFailed'>()
  // The last prompt of this opening, by its request, so that Back and Create prompt again make no second folder.
  const written = useRef<{ readonly request: string; readonly prompt: string }>(undefined)
  // Counts the openings and closings: a devlog read applies only while the opening that started it is the open one, so
  // a slow read never replaces a later opening's devlog or resets the choice made there.
  const opening = useRef(0)
  // Whether the dialog is on the page: navigation to the video's Session takes away a dialog of another Session while
  // Next waits, and that Session shows the refusal instead.
  const present = useRef(false)
  useEffect(() => {
    present.current = true
    return () => { present.current = false }
  }, [])
  const promptArea = useRef<HTMLTextAreaElement>(null)
  const options = useRef<HTMLDivElement>(null)
  // Set by Back, so that the dialog's fields take the focus from the prompt view's buttons, which leave with it.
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
    options.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus()
  }, [prompt])

  const show = (): void => {
    const turn = ++opening.current
    setOpen(true)
    setFailure(undefined)
    setPrompt(undefined)
    written.current = undefined
    setLoaded({ state: 'loading' })
    void readDevlog(projectDir).then((result) => {
      if (turn !== opening.current) return
      if ('view' in result) {
        setLoaded({ state: 'ready', view: result.view })
        setChoice(initialChoice(result.view.entries))
      } else {
        setLoaded({ state: 'failed', message: result.error })
      }
    })
  }
  const hide = useCallback((): void => {
    opening.current += 1
    setOpen(false)
  }, [])
  const close = useCallback((): void => {
    if (!sending) hide()
  }, [hide, sending])
  const entries = loaded.state === 'ready' ? loaded.view.entries : []
  const toggleEntry = (entry: DevlogEntryView, on: boolean): void => {
    setChoice((current) => {
      const next = new Map(current)
      if (on) next.set(entryKey(entry), new Set(entry.media.filter(file => file.exists).map(file => file.path)))
      else next.delete(entryKey(entry))
      return next
    })
  }
  const toggleClip = (entry: DevlogEntryView, path: string, on: boolean): void => {
    setChoice((current) => {
      const next = new Map(current)
      const clips = new Set(current.get(entryKey(entry)) ?? [])
      if (on) clips.add(path)
      else clips.delete(path)
      next.set(entryKey(entry), clips)
      return next
    })
  }
  const confirm = useCallback(async (): Promise<void> => {
    const request: DevlogEpisodeRequest = { entries: chosenEntries(entries, choice), format, notes: notes.trim() }
    if (mode.placement === 'project') {
      const key = JSON.stringify(request)
      if (written.current?.request === key) {
        setCopied(undefined)
        setPrompt(written.current.prompt)
        return
      }
      setSending(true)
      setFailure(undefined)
      const outcome = await mode.prompt(request)
      setSending(false)
      if ('refused' in outcome) {
        setFailure(t('devlog.failed', { message: outcome.refused }))
        return
      }
      written.current = { request: key, prompt: outcome.prompt }
      setCopied(undefined)
      setPrompt(outcome.prompt)
      return
    }
    setSending(true)
    setFailure(undefined)
    const refused = await mode.send(request)
    if (!present.current) {
      if (refused !== undefined) mode.report(refused)
      return
    }
    setSending(false)
    if (refused !== undefined) {
      setFailure(t('devlog.failed', { message: refused.message }))
      return
    }
    setNotes('')
    hide()
  }, [choice, entries, format, hide, mode, notes, t])
  const onConfirm = useCallback((): void => { void confirm() }, [confirm])
  const copy = useCallback((): void => {
    if (prompt === undefined || mode.placement !== 'project') return
    void mode.copyText(prompt).then((accepted) => {
      setCopied(accepted ? 'devlog.copied' : 'devlog.copyFailed')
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
  const blocked = sending || loaded.state !== 'ready' || (entries.length > 0 && choice.size === 0)
  const formatLabels: Readonly<Record<DevlogVideoFormat, readonly [DevlogUiKey, DevlogUiKey]>> = {
    landscape: ['devlog.landscape', 'devlog.landscapeHint'],
    vertical: ['devlog.vertical', 'devlog.verticalHint'],
  }

  return (
    <>
      <button type="button" className={css.trigger} data-placement={mode.placement} onClick={show} title={t('devlog.tooltip')}
        aria-label={mode.placement === 'project' ? t('devlog.projectLabel', { title: mode.title }) : t('devlog.button')}>
        <IconPlayOutlineRegular size={14} className={css.icon} />
        <span className={css.triggerLabel}>{t('devlog.button')}</span>
      </button>
      <Modal
        open={open}
        onClose={close}
        className={css.dialog ?? ''}
        contentClassName={css.content ?? ''}
        title={t('devlog.title')}
        closeLabel={t('devlog.close')}
        description={t(prompt !== undefined ? 'devlog.promptDescription' : mode.placement === 'project' ? 'devlog.projectDescription' : 'devlog.description')}
        footer={prompt !== undefined
          ? (
            <div className={css.footer}>
              <Button variant="ghost" onClick={back}>{t('devlog.back')}</Button>
              <Button variant="primary" onClick={copy}>{t(copied ?? 'devlog.copy')}</Button>
            </div>
          )
          : (
            <div className={css.footer}>
              <Button variant="ghost" onClick={close} disabled={sending}>{t('devlog.cancel')}</Button>
              <Button
                variant="primary"
                onClick={onConfirm}
                disabled={blocked}
                icon={sending ? <IconLoadingOutlineRegular size={16} className={css.spinner} /> : undefined}
              >
                {t(mode.placement === 'project' ? 'devlog.createPrompt' : 'devlog.next')}
              </Button>
            </div>
          )}
      >
        {prompt !== undefined
          ? (
            <div className={css.body}>
              <div className={css.field}>
                <label className={css.label} htmlFor={`${id}-prompt`}>{t('devlog.promptLabel')}</label>
                <textarea
                  id={`${id}-prompt`}
                  ref={promptArea}
                  className={`${css.notes} ${css.prompt}`}
                  readOnly
                  rows={12}
                  value={prompt}
                  onFocus={(event) => { event.currentTarget.select() }}
                />
              </div>
            </div>
          )
          : (
            <div ref={options} className={css.body}>
              {loaded.state === 'failed'
                ? <p className={css.warning} role="alert">{t('devlog.loadFailed', { message: loaded.message })}</p>
                : loaded.state === 'loading' && <p className={css.status}><IconLoadingOutlineRegular size={14} className={css.spinner} /></p>}
              {loaded.state === 'ready' && entries.length === 0 && <p className={css.notice}>{t('devlog.empty')}</p>}
              {entries.length > 0 && (
                <fieldset className={css.field}>
                  <div className={css.listHead}>
                    <legend className={css.label}>{t('devlog.changes')}</legend>
                    <span className={css.hint}>{t('devlog.selected', { count: String(choice.size), total: String(entries.length) })}</span>
                    <span className={css.listActions}>
                      <button type="button" className={css.link} disabled={sending} onClick={() => { setChoice(fullChoice(entries)) }}>{t('devlog.selectAll')}</button>
                      <button type="button" className={css.link} disabled={sending} onClick={() => { setChoice(new Map()) }}>{t('devlog.selectNone')}</button>
                    </span>
                  </div>
                  <ul className={css.entries}>
                    {[...entries].reverse().map((entry) => {
                      const clips = choice.get(entryKey(entry))
                      const entryId = `${id}-${entries.indexOf(entry)}`
                      return (
                        <li key={entryKey(entry)} className={css.entry} data-chosen={clips === undefined ? undefined : ''}>
                          <label className={css.entryHead}>
                            <input
                              type="checkbox"
                              className={css.box}
                              checked={clips !== undefined}
                              disabled={sending}
                              aria-describedby={entry.summary === '' ? undefined : `${entryId}-summary`}
                              onChange={(event) => { toggleEntry(entry, event.target.checked) }}
                            />
                            <span className={css.entryTitle}>{entry.title}</span>
                            <span className={css.date}>{entry.date}</span>
                            {entry.episode !== undefined && <span className={css.badge}>{t('devlog.inVideo')}</span>}
                          </label>
                          {entry.summary !== '' && <p id={`${entryId}-summary`} className={css.summary}>{entry.summary}</p>}
                          {entry.media.length === 0
                            ? <p className={css.hint}>{t(mode.placement === 'project' ? 'devlog.noClipsAgent' : 'devlog.noClips')}</p>
                            : (
                              <div className={css.clips}>
                                {entry.media.map((file) => {
                                  const label = t('devlog.useClip', { name: fileName(file.path) })
                                  return (
                                    <label key={file.path} className={css.clip} data-missing={file.exists ? undefined : ''} title={file.exists ? fileName(file.path) : t('devlog.missing')}>
                                      <Preview url={mediaUrl(projectDir, file.path)} file={file} label={fileName(file.path)} />
                                      <input
                                        type="checkbox"
                                        className={css.clipBox}
                                        aria-label={label}
                                        checked={clips?.has(file.path) ?? false}
                                        disabled={sending || clips === undefined || !file.exists}
                                        onChange={(event) => { toggleClip(entry, file.path, event.target.checked) }}
                                      />
                                    </label>
                                  )
                                })}
                              </div>
                            )}
                        </li>
                      )
                    })}
                  </ul>
                </fieldset>
              )}
              <fieldset className={css.field}>
                <legend className={css.label}>{t('devlog.format')}</legend>
                <div className={css.formats} role="radiogroup">
                  {FORMATS.map((value) => {
                    const [name, hint] = formatLabels[value]
                    return (
                      <label key={value} className={css.format} data-selected={format === value ? '' : undefined}>
                        <input
                          type="radio"
                          name={`${id}-format`}
                          className={css.radio}
                          value={value}
                          checked={format === value}
                          disabled={sending}
                          aria-describedby={`${id}-${value}-hint`}
                          onChange={() => { setFormat(value) }}
                        />
                        <span className={css.formatName}>{t(name)}</span>
                        <span id={`${id}-${value}-hint`} className={css.hint}>{t(hint)}</span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
              <div className={css.field}>
                <label className={css.label} htmlFor={`${id}-notes`}>{t('devlog.notes')}</label>
                <textarea
                  id={`${id}-notes`}
                  className={css.notes}
                  value={notes}
                  maxLength={NOTES_LIMIT}
                  rows={3}
                  placeholder={t('devlog.notesPlaceholder')}
                  onChange={(event) => { setNotes(event.currentTarget.value) }}
                  disabled={sending}
                />
                <span className={css.hint}>{t('devlog.usage')}</span>
              </div>
              {failure !== undefined && <p className={css.warning} role="alert">{failure}</p>}
            </div>
          )}
      </Modal>
    </>
  )
}
