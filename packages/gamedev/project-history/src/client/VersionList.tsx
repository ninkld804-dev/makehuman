/**
 * The versions of a game project in the History tab, newest first and grouped by day, each with what saved it, when,
 * on which computer, how many files it changed, and whether the account holds it. A version opens to list the files it
 * changed, each of which can be restored alone. Restore brings back the whole version and Undo turn takes back one
 * agent turn, each after the user confirms; the result shows in a toast. Whenever the project's versions change on this
 * computer, the list reads again as many of the newest pages as it shows, so it lists every version from the newest to
 * where it stops, and none that the project no longer has.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import {
  Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconLoadingOutlineRegular, Modal, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChangedFileView, HistoryPage, VersionId, VersionView } from '../types.ts'
import type { Outcome, Translate } from './model.ts'
import { dateTimeText, doneText, failureText, fileName, filesText, timeText, versionDays, versionTitle } from './model.ts'
import type { HistoryOperations } from './operations.ts'
import css from './HistoryTab.module.css'

/** Props of {@link VersionList}. */
export interface VersionListProps {
  /** The project folder. */
  readonly directory: string
  /** Counts the changes to the project's versions on this computer; a new count reads the pages the list shows again. */
  readonly revision: number
  /** Whether the project backs up to the signed-in account, so that versions the account lacks say so. */
  readonly backedUp: boolean
  readonly operations: Pick<HistoryOperations, 'versions' | 'changes' | 'restore' | 'undoTurn'>
  readonly t: Translate
}

/** What the user asked to bring back, waiting for confirmation. */
type Pending =
  | { readonly kind: 'restore'; readonly version: VersionView }
  | { readonly kind: 'undo'; readonly version: VersionView }
  | { readonly kind: 'file'; readonly version: VersionView; readonly path: string }

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly message: string }
  | ({ readonly state: 'ready' } & ShownVersions)

/** A toast's text and whether it reports success. */
interface Notice {
  readonly text: string
  readonly success: boolean
  readonly seq: number
}

/**
 * How long a toast holds, in milliseconds: time to read its text, from 3 to 10 seconds.
 * @param text - the toast's text.
 * @returns the hold.
 */
function readingHold(text: string): number {
  return Math.min(10_000, Math.max(3_000, text.length * 70))
}

/** The versions a list shows, newest first, whether older ones follow, and how many pages they came in. */
interface ShownVersions {
  readonly versions: readonly VersionView[]
  readonly more: boolean
  /** The pages read: the newest page, then each older page that Load more added. */
  readonly pages: number
}

/**
 * Read a project's newest versions, page after page from the newest, each page starting before the previous page's last
 * version, until no older versions follow or as many pages are read as the list shows. Every page is read anew, so the
 * versions miss none between the newest and the last one read, and hold none that the project no longer has.
 * @param page - read the page of versions saved before a time, or the newest page for null.
 * @param pages - the pages the list shows, asked before each further page, so that a page Load more adds meanwhile is
 * read too; at least one page is read.
 * @param current - whether the reload still matters; once it does not, no further page is read.
 * @returns the versions with the pages read, the failure of a page, or undefined once the reload stopped mattering.
 */
async function readNewest(
  page: (before: number | null) => Promise<Outcome<HistoryPage>>,
  pages: () => number,
  current: () => boolean,
): Promise<Outcome<ShownVersions> | undefined> {
  const versions: VersionView[] = []
  let read = 0
  let more = false
  do {
    const answer = await page(versions.at(-1)?.createdAt ?? null)
    if (!current()) return undefined
    if (!answer.ok) return answer
    versions.push(...answer.value.versions)
    more = answer.value.more
    read += 1
  } while (more && read < pages())
  return { ok: true, value: { versions, more, pages: read } }
}

/**
 * Render a project's versions.
 * @param props - the folder, its revision, the operations, and copy.
 * @returns the list.
 */
export function VersionList({ directory, revision, backedUp, operations, t }: VersionListProps): ReactNode {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState<Pending | undefined>(undefined)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const shown = useRef<ShownVersions>({ versions: [], more: false, pages: 0 })
  const notices = useRef(0)
  const { versions: readVersions, undoTurn, restore } = operations

  useEffect(() => {
    let current = true
    const page = (before: number | null): Promise<Outcome<HistoryPage>> => readVersions(directory, before)
    void readNewest(page, () => shown.current.pages, () => current).then((answer) => {
      if (answer === undefined || !current) return
      if (!answer.ok) {
        // A failed reload keeps the versions the list shows.
        if (shown.current.versions.length === 0) setLoaded({ state: 'failed', message: answer.message })
        return
      }
      shown.current = answer.value
      setLoaded({ state: 'ready', ...answer.value })
    })
    return () => { current = false }
  }, [directory, readVersions, revision])

  const loadMore = useCallback(() => {
    const listed = shown.current
    const last = listed.versions.at(-1)
    if (last === undefined) return
    setLoadingMore(true)
    setMoreFailed(undefined)
    void readVersions(directory, last.createdAt).then((answer) => {
      setLoadingMore(false)
      // A reload replaced the list meanwhile, so this page may not follow the list's new last version.
      if (shown.current !== listed) return
      if (!answer.ok) {
        setMoreFailed(answer.message)
        return
      }
      const known = new Set(listed.versions.map(version => version.id))
      const added = answer.value.versions.filter(version => !known.has(version.id))
      shown.current = { versions: [...listed.versions, ...added], more: answer.value.more, pages: listed.pages + 1 }
      setLoaded({ state: 'ready', ...shown.current })
    })
  }, [directory, readVersions])

  const notify = useCallback((text: string, success: boolean): void => {
    notices.current += 1
    setNotice({ text, success, seq: notices.current })
  }, [])

  const confirm = useCallback((): void => {
    if (pending === undefined) return
    setWorking(true)
    const run = async (): Promise<void> => {
      if (pending.kind === 'undo') {
        const answer = await undoTurn(directory, pending.version.id)
        notify(answer.ok ? doneText('undone', answer.value.changed.length, t, answer.value.kept?.folder ?? null) : failureText(answer, t), answer.ok)
        return
      }
      const answer = await restore(directory, pending.version.id, pending.kind === 'file' ? [pending.path] : null)
      notify(answer.ok ? doneText('restored', answer.value.changed.length, t, answer.value.kept?.folder ?? null) : failureText(answer, t), answer.ok)
    }
    void run().finally(() => {
      setWorking(false)
      setPending(undefined)
    })
  }, [directory, notify, pending, restore, t, undoTurn])
  const cancel = useCallback(() => { setPending(undefined) }, [])

  const toggle = useCallback((id: string): void => {
    setOpen((before) => {
      const next = new Set(before)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const noticeSeq = notice?.seq
  const clearNotice = useCallback(() => {
    setNotice(current => (current?.seq === noticeSeq ? undefined : current))
  }, [noticeSeq])

  if (loaded.state === 'loading') return <p className={css.message} role="status">{t('list.loading')}</p>
  if (loaded.state === 'failed') return <p className={css.message} role="alert">{t('list.failed', { message: loaded.message })}</p>
  if (loaded.versions.length === 0) return <p className={css.message}>{t('list.empty')}</p>

  const days = versionDays(loaded.versions, Date.now(), t)
  return (
    <div className={css.versions}>
      {days.map(day => (
        <section key={day.key} className={css.day} aria-label={day.title}>
          <h3 className={css.dayTitle}>{day.title}</h3>
          <ul className={css.rows}>
            {day.versions.map(version => (
              <VersionRow
                key={version.id}
                version={version}
                directory={directory}
                backedUp={backedUp}
                open={open.has(version.id)}
                disabled={working}
                onToggle={toggle}
                onAsk={setPending}
                changes={operations.changes}
                t={t}
              />
            ))}
          </ul>
        </section>
      ))}
      {loaded.more && (
        <div className={css.more}>
          <Button variant="ghost" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? t('list.loading') : t('list.more')}
          </Button>
          {moreFailed !== undefined && <p className={css.failure} role="alert">{t('list.failed', { message: moreFailed })}</p>}
        </div>
      )}
      {pending !== undefined && (
        <ConfirmDialog pending={pending} working={working} onConfirm={confirm} onCancel={cancel} t={t} />
      )}
      {notice !== undefined && (
        <Toast
          key={notice.seq}
          text={notice.text}
          {...notice.success ? { tone: 'success' as const } : {}}
          holdMs={readingHold(notice.text)}
          onDone={clearNotice}
        />
      )}
    </div>
  )
}

/** Props of one version's row. */
interface VersionRowProps {
  readonly version: VersionView
  readonly directory: string
  readonly backedUp: boolean
  readonly open: boolean
  readonly disabled: boolean
  /** Shows or hides the files a version changed, given the version's id. */
  readonly onToggle: (id: string) => void
  /** Asks to confirm bringing back a version or one of its files. */
  readonly onAsk: (pending: Pending) => void
  readonly changes: HistoryOperations['changes']
  readonly t: Translate
}

/**
 * One version: its title and time, what it changed, and its actions; open, the files it changed.
 * @param props - the version and its actions.
 * @returns the row.
 */
function VersionRow({ version, directory, backedUp, open, disabled, onToggle, onAsk, changes, t }: VersionRowProps): ReactNode {
  const toggle = useCallback(() => { onToggle(version.id) }, [onToggle, version.id])
  const restore = useCallback(() => { onAsk({ kind: 'restore', version }) }, [onAsk, version])
  const undo = useCallback(() => { onAsk({ kind: 'undo', version }) }, [onAsk, version])
  const restoreFile = useCallback((path: string) => { onAsk({ kind: 'file', version, path }) }, [onAsk, version])
  const title = versionTitle(version, t)
  const meta = [filesText(version.filesChanged, t)]
  if (!version.here) meta.push(t('version.on', { device: version.deviceName }))
  return (
    <li className={css.row} data-kind={version.kind}>
      <div className={css.rowMain}>
        <button
          type="button"
          className={css.toggle}
          aria-expanded={open}
          aria-label={open ? t('action.hideFiles') : t('action.showFiles')}
          disabled={version.filesChanged === 0}
          onClick={toggle}
        >
          {open ? <IconChevronDownOutlineRegular size={14} /> : <IconChevronRightOutlineRegular size={14} />}
        </button>
        <div className={css.rowText}>
          <span className={css.rowTitle} title={title}>{title}</span>
          <span className={css.rowMeta}>
            <time dateTime={new Date(version.createdAt).toISOString()}>{timeText(version.createdAt, t)}</time>
            {meta.map(part => <span key={part}>{part}</span>)}
            {version.latest && <span className={css.tag}>{t('version.latest')}</span>}
            {backedUp && !version.backedUp && <span className={css.tagMuted}>{t('version.local')}</span>}
          </span>
        </div>
        <div className={css.rowActions}>
          {version.kind === 'turn' && version.turnStart !== undefined && version.filesChanged > 0 && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={undo}>{t('action.undo')}</Button>
          )}
          <Button variant="ghost" size="sm" disabled={disabled} onClick={restore}>{t('action.restore')}</Button>
        </div>
      </div>
      {open && (
        <ChangedFiles directory={directory} version={version.id} disabled={disabled} onRestoreFile={restoreFile} changes={changes} t={t} />
      )}
    </li>
  )
}

/**
 * The files a version changed, each with its own Restore unless the version deleted it.
 * @param props - the version, the read, and the file action.
 * @returns the file list.
 */
function ChangedFiles({ directory, version, disabled, onRestoreFile, changes, t }: {
  readonly directory: string
  readonly version: VersionId
  readonly disabled: boolean
  readonly onRestoreFile: (path: string) => void
  readonly changes: HistoryOperations['changes']
  readonly t: Translate
}): ReactNode {
  const [files, setFiles] = useState<Outcome<readonly ChangedFileView[]> | undefined>(undefined)
  useEffect(() => {
    let current = true
    void changes(directory, version).then((answer) => { if (current) setFiles(answer) })
    return () => { current = false }
  }, [changes, directory, version])
  if (files === undefined) {
    return (
      <p className={css.filesMessage} role="status">
        <IconLoadingOutlineRegular size={14} className={css.spinner} />
        {t('files.loading')}
      </p>
    )
  }
  if (!files.ok) return <p className={css.filesMessage} role="alert">{t('files.failed', { message: files.message })}</p>
  return (
    <ul className={css.files}>
      {files.value.map(file => <ChangedFileRow key={file.path} file={file} disabled={disabled} onRestoreFile={onRestoreFile} t={t} />)}
    </ul>
  )
}

/**
 * One file a version changed, with its Restore unless the version deleted it.
 * @param props - the file, whether actions wait, the file action, and copy.
 * @returns the file's row.
 */
function ChangedFileRow({ file, disabled, onRestoreFile, t }: {
  readonly file: ChangedFileView
  readonly disabled: boolean
  readonly onRestoreFile: (path: string) => void
  readonly t: Translate
}): ReactNode {
  const restore = useCallback(() => { onRestoreFile(file.path) }, [file.path, onRestoreFile])
  return (
    <li className={css.file} data-change={file.change}>
      <span className={css.change}>{t(`change.${file.change}`)}</span>
      <span className={css.path} title={file.path}>{file.path}</span>
      {file.change !== 'deleted' && (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={restore}>{t('action.restoreFile')}</Button>
      )}
    </li>
  )
}

/** The words of a confirmation: its title, what it does, and its button. */
interface ConfirmCopy {
  readonly title: string
  readonly body: string
  readonly action: string
}

/**
 * The words that confirm what waits for confirmation.
 * @param pending - the restore, the file's restore, or the undo.
 * @param t - project history's copy.
 * @returns the confirmation's words.
 */
function confirmCopy(pending: Pending, t: Translate): ConfirmCopy {
  const time = dateTimeText(pending.version.createdAt, t)
  switch (pending.kind) {
    case 'undo': {
      const label = pending.version.label.trim()
      const body = label === '' ? t('confirm.undoBodyUnnamed') : t('confirm.undoBody', { label })
      return { title: t('confirm.undoTitle'), body, action: t('action.undo') }
    }
    case 'file':
      return {
        title: t('confirm.restoreFileTitle', { file: fileName(pending.path) }),
        body: t('confirm.restoreFileBody', { time }),
        action: t('action.restoreFile'),
      }
    case 'restore':
      return { title: t('confirm.restoreTitle'), body: t('confirm.restoreBody', { time }), action: t('action.restore') }
    default:
      return assertNever(pending, 'Pending.kind')
  }
}

/**
 * The confirmation of a restore, a file's restore, or an undo.
 * @param props - what waits for confirmation, whether it runs, and the answers.
 * @returns the dialog.
 */
function ConfirmDialog({ pending, working, onConfirm, onCancel, t }: {
  readonly pending: Pending
  readonly working: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
  readonly t: Translate
}): ReactNode {
  const close = useCallback(() => { if (!working) onCancel() }, [onCancel, working])
  const copy = confirmCopy(pending, t)
  return (
    <Modal
      open
      onClose={close}
      title={copy.title}
      closeLabel={t('confirm.close')}
      description={copy.body}
      footer={(
        <>
          <Button variant="ghost" disabled={working} onClick={onCancel}>{t('confirm.cancel')}</Button>
          <Button variant="primary" disabled={working} onClick={onConfirm} data-modal-autofocus="">{copy.action}</Button>
        </>
      )}
    />
  )
}
