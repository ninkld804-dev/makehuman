/**
 * The History tab of the right Sidebar: the backup card and the versions of the game project a Session works in, read
 * while the tab shows. The folder is the Session's working folder, or else its Workspace's folder. A folder that keeps
 * no versions says why: it is not a game project, it is too large, or Git is missing.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { BackupSettingsView } from '../types.ts'
import { BackupCard } from './BackupCard.tsx'
import type { NS } from './locales.ts'
import type { HistoryOperations } from './operations.ts'
import type { StatusEntry } from './statuses.ts'
import { VersionList } from './VersionList.tsx'
import css from './HistoryTab.module.css'

/**
 * The statuses of game project folders, by folder; bound as `useStatus(directory)`. A type literal, so that it satisfies
 * the renderer's keyed-hooks record.
 */
export type StatusHooks = {
  readonly status: (directory: string) => HostObservable<StatusEntry>
}

/** Registration-side face of the History tab of one Session. */
export interface HistoryTabInjected extends HistoryOperations {
  /** The Session whose project the tab shows. */
  readonly sessionId: SessionId
  readonly keyedHooks: StatusHooks
}

/** Props of {@link HistoryTab}. */
export type HistoryTabProps =
  & Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useTabInfo' | 'useSessions' | 'useWorkspaces'>
  & InjectFace<HistoryTabInjected>
  & PropsLocale<typeof NS>

/**
 * The folder whose history a Session shows: its working folder, or else its Workspace's folder.
 * @param cwd - the Session's working folder, if known.
 * @param workspacePath - its Workspace's folder, if any.
 * @returns the folder, or undefined when the Session names none.
 */
export function projectFolder(cwd: string | undefined, workspacePath: string | undefined): string | undefined {
  return cwd ?? workspacePath
}

/**
 * Render the History tab of a Session; it reads only while it shows.
 * @param props - the tab's seats, the Session's face, and copy.
 * @returns the tab body.
 */
export function HistoryTab(props: HistoryTabProps): ReactNode {
  const { sessionId, useSessions, useWorkspaces, useTabInfo, t } = props
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const workspacePath = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const directory = projectFolder(cwd, workspacePath)
  const { visible } = useTabInfo().tab
  if (directory === undefined) {
    return (
      <div className={css.tab}>
        <p className={css.message}>{t('project.noFolder')}</p>
      </div>
    )
  }
  if (!visible) return null
  return (
    <div className={css.tab}>
      <ProjectHistory key={directory} directory={directory} {...props} />
    </div>
  )
}

/**
 * The history of one folder: what keeps it from having versions, or its backup card and versions.
 * @param props - the folder, the operations, and copy.
 * @returns the tab's content.
 */
function ProjectHistory({ directory, useStatus, t, ...operations }: HistoryTabProps & { readonly directory: string }): ReactNode {
  const entry = useStatus(directory)
  const status = entry?.status
  const [settings, setSettings] = useState<BackupSettingsView | undefined>(undefined)
  const { backupSettings, refresh } = operations
  const readSettings = useCallback(() => {
    void backupSettings().then((answer) => { if (answer.ok) setSettings(answer.value) })
  }, [backupSettings])
  useEffect(() => { readSettings() }, [readSettings])
  const retry = useCallback(() => { refresh(directory) }, [directory, refresh])

  if (status === undefined) {
    if (entry?.failed === undefined) return <p className={css.message} role="status">{t('project.loading')}</p>
    return (
      <div className={css.message} role="alert">
        <p>{t('project.failed', { message: entry.failed })}</p>
        <Button variant="outline" size="sm" onClick={retry}>{t('project.retry')}</Button>
      </div>
    )
  }
  switch (status.history) {
    case 'not-a-project': return <p className={css.message}>{t('project.notAProject')}</p>
    case 'read-only-copy': return <p className={css.message}>{t('project.readOnlyCopy')}</p>
    case 'too-large': return <p className={css.message}>{t('project.tooLarge')}</p>
    case 'no-space': return <p className={css.message}>{t('project.noSpace')}</p>
    case 'git-missing': return <p className={css.message}>{t('project.gitMissing')}</p>
    case 'on': break
  }
  const backedUp = status.sync.state !== 'signed-out' && status.sync.state !== 'other-account'
  return (
    <>
      <BackupCard status={status} settings={settings} operations={operations} t={t} />
      <VersionList directory={directory} revision={status.revision} backedUp={backedUp} operations={operations} t={t} />
      <p className={css.note}>{t('list.secrets')}</p>
    </>
  )
}

/**
 * Render the History tab's chip title.
 * @param props - copy.
 * @returns the clock glyph and the tab's name.
 */
export function HistoryTabTitle({ t }: PropsLocale<typeof NS>): ReactNode {
  return (
    <>
      <IconClockOutlineRegular size={16} />
      <span className={css.chipTitle}>{t('tab.title')}</span>
    </>
  )
}
