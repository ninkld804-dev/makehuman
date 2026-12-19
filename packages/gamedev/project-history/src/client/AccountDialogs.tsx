/**
 * The account's dialogs: Continue a game, which the Create game project dialog offers while the account backs up games,
 * and the dialog that opens a read-only copy of a game from a link. Continue a game lists the account's games, newest
 * first, each with its latest version and the computer that saved it, warns of changes another computer has not
 * uploaded, and opens, downloads, or restores each game.
 */
import { useCallback, useEffect, type ReactNode } from 'react'
import { Button, fileSizeText, IconDownloadOutlineRegular, IconWarningOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { AccountProjectView } from '../types.ts'
import type { ContinueState } from './continue.ts'
import type { CopyState } from './copy-links.ts'
import type { NS } from './locales.ts'
import { agoText, dateText, failureText, type Translate } from './model.ts'
import css from './AccountDialogs.module.css'

/** Registration-side face of the Continue a game button in the Create game project dialog. */
export interface ContinueButtonInjected {
  readonly hooks: {
    /** Whether the account backs up games; bound as `useOffer`. */
    readonly offer: HostObservable<boolean>
  }
  /** Read whether the account backs up games. */
  readonly readOffer: () => void
  /** Show the Continue a game dialog. */
  readonly openContinue: () => void
}

/** Props of {@link ContinueButton}. */
export type ContinueButtonProps =
  & Pick<PropsRuntime<'workspace.game-project.actions'>, 'close' | 'busy'>
  & InjectFace<ContinueButtonInjected>
  & PropsLocale<typeof NS>

/**
 * Render the button that leaves the Create game project dialog for Continue a game.
 * @param props - the dialog's close and busy state, the offer, and copy.
 * @returns the button, or null while the account backs up no games.
 */
export function ContinueButton({ close, busy, useOffer, readOffer, openContinue, t }: ContinueButtonProps): ReactNode {
  const offered = useOffer(value => value)
  // Each opening of the Create game project dialog reads the offer again, so a sign-in since shows it.
  useEffect(() => { readOffer() }, [readOffer])
  const leave = useCallback(() => {
    close()
    openContinue()
  }, [close, openContinue])
  if (!offered) return null
  return (
    <Button
      variant="ghost"
      icon={<IconDownloadOutlineRegular size={16} />}
      disabled={busy}
      onClick={leave}
    >
      {t('continue.button')}
    </Button>
  )
}

/** Registration-side face of the Continue a game dialog. */
export interface ContinueDialogInjected {
  readonly hooks: {
    /** What the dialog shows; bound as `useContinue`. */
    readonly continue: HostObservable<ContinueState>
  }
  readonly close: () => void
  readonly reload: () => void
  readonly openHere: (projectId: string, directory: string) => void
  readonly download: (projectId: string) => void
  readonly restore: (projectId: string) => void
}

/** Props of {@link ContinueDialog}. */
export type ContinueDialogProps = InjectFace<ContinueDialogInjected> & PropsLocale<typeof NS>

/**
 * Render the Continue a game dialog while it is open.
 * @param props - the dialog's state, its actions, and copy.
 * @returns the dialog, or null.
 */
export function ContinueDialog({ useContinue, close, reload, openHere, download, restore, t }: ContinueDialogProps): ReactNode {
  const state = useContinue(value => value)
  if (!state.open) return null
  const { loaded } = state
  let body: ReactNode
  if (loaded.state === 'loading') body = <p className={css.message} role="status">{t('continue.loading')}</p>
  else if (loaded.state === 'failed') {
    body = (
      <div className={css.message} role="alert">
        <p>{t('continue.failed', { message: loaded.message })}</p>
        <Button variant="outline" size="sm" onClick={reload}>{t('project.retry')}</Button>
      </div>
    )
  } else if (!loaded.view.signedIn) body = <p className={css.message}>{t('continue.signedOut')}</p>
  else if (loaded.view.projects.length === 0) body = <p className={css.message}>{t('continue.empty')}</p>
  else {
    const now = Date.now()
    body = (
      <ul className={css.games}>
        {loaded.view.projects.map(project => (
          <GameRow
            key={project.id}
            project={project}
            now={now}
            working={state.working}
            failure={state.failed?.projectId === project.id ? failureText(state.failed.failure, t) : undefined}
            openHere={openHere}
            download={download}
            restore={restore}
            t={t}
          />
        ))}
      </ul>
    )
  }
  return (
    <Modal
      open
      onClose={close}
      title={t('continue.title')}
      closeLabel={t('continue.close')}
      description={t('continue.description')}
      contentClassName={css.content ?? ''}
    >
      {body}
    </Modal>
  )
}

/**
 * One of the account's games: its name, size, and latest version, its warnings, and its action.
 * @param props - the game, the running action, its failure, the actions, and copy.
 * @returns the row.
 */
function GameRow({ project, now, working, failure, openHere, download, restore, t }: {
  readonly project: AccountProjectView
  readonly now: number
  readonly working: string | undefined
  readonly failure: string | undefined
  readonly openHere: (projectId: string, directory: string) => void
  readonly download: (projectId: string) => void
  readonly restore: (projectId: string) => void
  readonly t: Translate
}): ReactNode {
  const { id, directory } = project
  const restoreGame = useCallback(() => { restore(id) }, [id, restore])
  const openGame = useCallback(() => { if (directory !== null) openHere(id, directory) }, [directory, id, openHere])
  const downloadGame = useCallback(() => { download(id) }, [download, id])
  const busy = working !== undefined
  const running = working === project.id
  const latest = project.latest
  let summary: string | undefined
  if (latest !== null) {
    const label = latest.label.trim()
    const time = agoText(latest.createdAt, now, t)
    summary = label === ''
      ? t('continue.latestUnnamed', { time, device: latest.deviceName })
      : t('continue.latest', { label, time, device: latest.deviceName })
  }
  let action: ReactNode
  if (project.deletedAt !== null) {
    action = (
      <Button variant="outline" size="sm" disabled={busy || project.purgeAt === null} onClick={restoreGame}>
        {t('continue.restore')}
      </Button>
    )
  } else if (directory !== null) {
    action = <Button variant="primary" size="sm" disabled={busy} onClick={openGame}>{t('continue.open')}</Button>
  } else {
    action = (
      <Button variant="primary" size="sm" disabled={busy} onClick={downloadGame}>
        {running ? t('continue.downloading') : t('continue.download')}
      </Button>
    )
  }
  return (
    <li className={css.game}>
      <div className={css.gameMain}>
        <div className={css.gameText}>
          <span className={css.gameName}>{project.name}</span>
          <span className={css.gameMeta}>
            {fileSizeText(project.bytes)}
            {project.directory !== null && project.deletedAt === null && <> · {t('continue.here')}</>}
          </span>
          {summary !== undefined && <span className={css.gameMeta} title={summary}>{summary}</span>}
          {project.deletedAt !== null && project.purgeAt !== null && (
            <span className={css.gameMeta}>{t('continue.deleted', { date: dateText(project.purgeAt, t) })}</span>
          )}
        </div>
        {action}
      </div>
      {project.deletedAt === null && project.waiting.map(waiting => (
        <p key={waiting.deviceName} className={css.waiting}>
          <IconWarningOutlineRegular size={14} className={css.warning} />
          {t('continue.waiting', { device: waiting.deviceName, size: fileSizeText(waiting.bytes), time: agoText(waiting.since, now, t) })}
        </p>
      ))}
      {failure !== undefined && <p className={css.failure} role="alert">{failure}</p>}
    </li>
  )
}

/** Registration-side face of the dialog that opens a read-only copy of a game from a link. */
export interface CopyDialogInjected {
  readonly hooks: {
    /** What the dialog shows; bound as `useCopy`. */
    readonly copy: HostObservable<CopyState>
  }
  /** Download the copy and show it. */
  readonly open: () => void
  /** Close the dialog. */
  readonly close: () => void
}

/** Props of {@link CopyDialog}. */
export type CopyDialogProps = InjectFace<CopyDialogInjected> & PropsLocale<typeof NS>

/**
 * Render the dialog while a link asks to open a read-only copy of a game: what the copy is, Open copy, and why the
 * last try failed.
 * @param props - the dialog's state, its actions, and copy.
 * @returns the dialog, or null.
 */
export function CopyDialog({ useCopy, open, close, t }: CopyDialogProps): ReactNode {
  const state = useCopy(value => value)
  if (state.projectId === undefined) return null
  return (
    <Modal
      open
      onClose={close}
      title={t('copy.title')}
      closeLabel={t('confirm.close')}
      description={t('copy.description')}
      footer={(
        <>
          <Button variant="ghost" disabled={state.working} onClick={close}>{t('confirm.cancel')}</Button>
          <Button variant="primary" disabled={state.working} data-modal-autofocus="" onClick={open}>
            {state.working ? t('copy.opening') : t('copy.open')}
          </Button>
        </>
      )}
    >
      <div className={css.dialogBody}>
        <p>{t('copy.details')}</p>
        {state.failed !== undefined && <p className={css.failure} role="alert">{copyFailureText(state.failed, t)}</p>}
      </div>
    </Modal>
  )
}

/** The message of a failed copy: the copy's own for a game this account cannot copy and for a signed-out app. */
function copyFailureText(failure: { readonly code: string; readonly message: string }, t: Translate): string {
  switch (failure.code) {
    case 'projectHistory/not-found': return t('copy.notFound')
    case 'projectHistory/signed-out': return t('copy.signedOut')
    default: return failureText(failure, t)
  }
}
