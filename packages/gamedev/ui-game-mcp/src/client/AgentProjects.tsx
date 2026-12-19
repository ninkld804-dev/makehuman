/**
 * The main column while the user builds games through another agent, in place of the conversation: the Your games
 * heading over the game projects, most recently active first, as square tiles in a left-aligned grid. A click on a
 * tile's square outside its pills opens the project as its button in the sidebar's game list does: the window shows its
 * Session and expands the Session's right column (`open-game.ts`). Other plugins fill each tile:
 * `game-mcp.projects.cover` with its picture, the devlog's latest clip, over a placeholder that shows while it has none;
 * `game-mcp.projects.play` with the Play pill in its middle, which shows the game in the right column's Game tab; and
 * `game-mcp.projects.actions` with the labeled buttons under its title, such as Export / Share and Create devlog, which
 * give a prompt for the agent. The middle of the tile follows the project's folder (`ProjectButtons.tsx`):
 * while it holds no game yet, Start developing alone opens a dialog that writes the start of a prompt for the agent;
 * once it holds one, Keep developing beside the Play pill opens a dialog with a prompt that continues the game. While
 * the window lists no project, the view shows the New game tile, which looks like a project's tile and opens the Create
 * game project dialog as the Build button's first click does, with the untitled setup prompt that connects an agent
 * beside it and as tall as its square, or under it where the column is narrow; otherwise the sidebar's agent status row
 * opens the prompt. Under the projects, or under the tile and the prompt, `game-mcp.projects.areas` holds a section on
 * what the agent can make with WASD Engine, such as the add-ons' pages on each part of a game. The top strip's right end
 * holds the switch back to the built-in agent (`WorkflowToggle.tsx`), where the conversation header shows it otherwise.
 */
import { useEffect, useId, useMemo, useRef } from 'react'
import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentProjectListInjected } from './AgentProjectList.tsx'
import { AgentLogos, PromptBox, type AgentSetupInjected } from './AgentSetup.tsx'
import type { NS } from './locales.ts'
import { ProjectButtons, type ProjectButtonsInjected } from './ProjectButtons.tsx'
import { WorkflowToggle, type WorkflowToggleInjected } from './WorkflowToggle.tsx'
import { initial, PROJECT_ACTIONS_SLOT, PROJECT_AREAS_SLOT, PROJECT_COVER_SLOT, PROJECT_PLAY_SLOT, projectRows } from './projects.ts'
import { agentName } from './source.ts'
import css from './AgentProjects.module.css'
import buttons from './ProjectButtons.module.css'

/**
 * Registration-side dependencies of the projects view: the setup's, the tile buttons' read of a project's folder, the
 * switch's progress and save, the opening of a project that the sidebar's game list shares, and the New game tile's
 * request for the Create game project dialog.
 */
export type AgentProjectsInjected = AgentSetupInjected & ProjectButtonsInjected & WorkflowToggleInjected & AgentProjectListInjected & {
  /** Open the Create game project dialog, as the Build button's first click does while no project exists. */
  readonly newGame: () => void
}

/** Props of {@link AgentProjects}. */
export type AgentProjectsProps = PropsRuntime<'main'> & PropsLocale<typeof NS> & InjectFace<AgentProjectsInjected>
  & PropsRenderSlots<'game-mcp.projects.actions' | 'game-mcp.projects.cover' | 'game-mcp.projects.play' | 'game-mcp.projects.areas'>

/**
 * Render the projects view.
 * @param props - the Session and game project lists, the followed server, the slots' renderer, and copy.
 * @returns the view, which fills the main column.
 */
export function AgentProjects({
  useServer, useWorkspaces, useSessions, useOnboarding, copyText, projectState, open, newGame, setWorkflow, focusHandoff,
  renderSlot, t,
}: AgentProjectsProps) {
  const snapshot = useServer(value => value)
  const workspaces = useWorkspaces(state => state.items)
  const sessions = useSessions(state => state)
  const rows = useMemo(() => projectRows(workspaces, sessions), [workspaces, sessions])
  const client = snapshot.view?.clients[0]
  const connected = client !== undefined
  const agent = (client === undefined ? null : agentName(client)) ?? t('develop.agent')
  const headingId = useId()
  const currentTile = useRef<HTMLLIElement>(null)
  const current = rows.find(row => row.current)?.workspaceId
  // A project opened from the sidebar's game list scrolls into view.
  useEffect(() => { currentTile.current?.scrollIntoView({ block: 'nearest' }) }, [current])
  const emptyHint = connected ? 'projects.emptyConnected' : 'projects.emptyHint'
  return <div className={css.page}>
    <div className={css.toolbar} data-window-drag>
      <WorkflowToggle useOnboarding={useOnboarding} setWorkflow={setWorkflow} focusHandoff={focusHandoff} t={t} />
    </div>
    <div className={css.body}>
      <div className={css.column}>
        <h1 id={headingId} className={css.title}>{t('projects.title')}</h1>
        {rows.length === 0
          ? <div className={css.start}>
            <button type="button" className={css.newGame} onClick={() => { newGame() }}
              aria-labelledby={`${headingId}-new`} aria-describedby={`${headingId}-new-hint`}>
              <span className={css.tile}>
                <span className={css.placeholder} aria-hidden="true">+</span>
                <span className={css.play}>
                  <span className={`${buttons.develop} ${css.newPill}`} aria-hidden="true">
                    <IconPlusOutlineRegular size={16} />
                    {t('projects.new')}
                  </span>
                </span>
              </span>
              <span className={css.projectText}>
                <span id={`${headingId}-new`} className={css.projectTitle}>{t('projects.newTitle')}</span>
                <span id={`${headingId}-new-hint`} className={css.newHint}>{t('projects.newHint')}</span>
              </span>
            </button>
            <section className={css.empty} aria-label={t('title')}>
              <p className={css.emptyHint}>{t(emptyHint)}</p>
              <AgentLogos label={t('logos.label')} />
              <PromptBox snapshot={snapshot} copyText={copyText} fill t={t} />
            </section>
          </div>
          : <ul className={css.projects} aria-label={t('projects.list')}>
            {rows.map((row) => {
              const owner = { workspaceId: row.workspaceId, projectDir: row.projectDir, title: row.title }
              return <li key={row.workspaceId} ref={row.current ? currentTile : undefined} className={css.project}
                data-current={row.current ? '' : undefined}>
                <div className={css.tile}>
                  <span className={css.placeholder} aria-hidden="true">{initial(row.title)}</span>
                  <div className={css.cover}>{renderSlot(PROJECT_COVER_SLOT, owner)}</div>
                  <button type="button" className={css.open} aria-label={t('projects.open', { title: row.title })}
                    aria-current={row.current ? 'true' : undefined} onClick={() => { open(row.workspaceId) }} />
                  <div className={css.play}>
                    <div className={css.playRow}>
                      <ProjectButtons project={owner} agent={agent} projectState={projectState} copyText={copyText} t={t}
                        play={<div className={css.playSlot}>{renderSlot(PROJECT_PLAY_SLOT, owner)}</div>} />
                    </div>
                  </div>
                </div>
                <div className={css.projectText}>
                  <span className={css.projectTitle} title={row.title}>{row.title}</span>
                  <span className={css.projectPath} title={row.projectDir}>{row.projectDir}</span>
                </div>
                <div className={css.actions}>{renderSlot(PROJECT_ACTIONS_SLOT, owner)}</div>
              </li>
            })}
          </ul>}
        {renderSlot(PROJECT_AREAS_SLOT, {})}
      </div>
    </div>
  </div>
}
