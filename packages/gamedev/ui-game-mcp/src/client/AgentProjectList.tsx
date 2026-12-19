/**
 * The sidebar's game list while the user builds games with another agent, in place of the Workspace browser with its
 * folders of Sessions: the Game Projects heading over one button per game project, most recently active first, with
 * the project whose Session the window shows marked as current. A button opens the project's Session and expands its
 * right column (`open-game.ts`), so the projects view in the main column marks its tile and the right column shows the
 * project's tabs, such as its Game tab. In the rail, each game shows as its initial, named by a tooltip.
 */
import { useMemo } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import { initial, projectRows } from './projects.ts'
import css from './AgentProjectList.module.css'

/** Registration-side operations of {@link AgentProjectList}, which the projects view shares for its tiles. */
export interface AgentProjectListInjected {
  /**
   * Open the game project: the window shows its Session and expands the Session's right column.
   * @param workspaceId - the project.
   */
  readonly open: (workspaceId: WorkspaceId) => void
}

/** Props of {@link AgentProjectList}. */
export type AgentProjectListProps = PropsRuntime<'sidebar.workspaces'> & PropsLocale<typeof NS> & InjectFace<AgentProjectListInjected>

/**
 * Render the game list.
 * @param props - the column state, the Workspace and Session lists, the section scroller, the open operation, and copy.
 * @returns the section.
 */
export function AgentProjectList({ wide, useWorkspaces, useSessions, useSectionScroller, open, t }: AgentProjectListProps) {
  const workspaces = useWorkspaces(state => state.items)
  const sessions = useSessions(state => state)
  const rows = useMemo(() => projectRows(workspaces, sessions), [workspaces, sessions])
  const { bindScrollerRef } = useSectionScroller()
  return <section className={css.root} data-collapsed={!wide} aria-label={t('projects.list')}>
    {wide && <h2 className={css.heading}>{t('projects.list')}</h2>}
    <ul ref={bindScrollerRef} className={css.list}>
      {rows.map(row => <li key={row.workspaceId}>
        <Tooltip label={row.title} delayMs={500} disabled={wide}>
          <button type="button" className={css.row} aria-label={row.title} aria-current={row.current ? 'true' : undefined}
            title={wide ? row.projectDir : undefined} onClick={() => { open(row.workspaceId) }}>
            <span className={css.badge} aria-hidden="true">{initial(row.title)}</span>
            {wide && <span className={css.title}>{row.title}</span>}
          </button>
        </Tooltip>
      </li>)}
    </ul>
  </section>
}
