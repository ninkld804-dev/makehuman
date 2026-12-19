/**
 * The game projects that the main column lists while the user builds games through another agent: the slots that other
 * plugins fill for each project's tile, its picture (the devlog's latest clip), its Play button (Playtest), and its
 * actions beside the title (Export / Share and Create devlog), the slot under the projects (the add-ons' pages on each
 * part of a game), and the order of the projects, most recently active first.
 */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Key of the list of a game project's actions beside its title in the projects view. */
export const PROJECT_ACTIONS_SLOT = 'game-mcp.projects.actions'

/** Key of the picture that fills a game project's tile in the projects view. */
export const PROJECT_COVER_SLOT = 'game-mcp.projects.cover'

/** Key of the button in the middle of a game project's tile in the projects view. */
export const PROJECT_PLAY_SLOT = 'game-mcp.projects.play'

/** Key of the section under the game projects in the projects view. */
export const PROJECT_AREAS_SLOT = 'game-mcp.projects.areas'

/** The game project whose actions the slot holds. */
export interface AgentProjectOwner {
  /** The project's Workspace. */
  readonly workspaceId: WorkspaceId
  /** The project folder, an absolute path, which the agent passes to WASD Engine's tools as `project`. */
  readonly projectDir: string
  /** The project's title. */
  readonly title: string
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * The actions of one game project in the projects view that the main column shows while the user builds games
     * through another agent, in `order` beside the project's title; declared while that view is.
     */
    'game-mcp.projects.actions': { kind: 'list'; scope: 'root'; owner: AgentProjectOwner }
    /**
     * The picture that fills one game project's square tile in the projects view, over the view's placeholder, which
     * shows wherever the picture leaves the tile empty; declared while that view is.
     */
    'game-mcp.projects.cover': { kind: 'single'; scope: 'root'; owner: AgentProjectOwner }
    /**
     * The button in the middle of one game project's tile in the projects view, which the tile shows once the project's
     * folder holds a game or cannot be read; declared while that view is.
     */
    'game-mcp.projects.play': { kind: 'single'; scope: 'root'; owner: AgentProjectOwner }
    /**
     * The section under the game projects, or under the setup prompt while the view lists none, as wide as the view's
     * column, which shows what the agent can make with WASD Engine; declared while that view is. The column's side
     * padding is the CSS length `--dsh-game-projects-inset`, through which the section may run content to the view's
     * edges.
     */
    'game-mcp.projects.areas': { kind: 'single'; scope: 'root'; owner: Record<never, never> }
  }
}

/** One project as the projects view lists it. */
export interface AgentProjectRow extends AgentProjectOwner {
  /** Milliseconds since the epoch of the latest change to the project or to one of its Sessions. */
  readonly activeAt: number
  /** Whether the window shows one of the project's Sessions, whose tabs, such as its Game tab, the right column shows. */
  readonly current: boolean
}

/**
 * The game projects, most recently active first.
 * @param workspaces - the registered game projects.
 * @param sessions - the Session list, whose rows give each Session's latest change and whether the window shows it.
 * @returns one row per project; projects that were active at the same time keep the registry's order.
 */
export function projectRows(workspaces: readonly WorkspaceView[], sessions: SessionListState): AgentProjectRow[] {
  const rows = workspaces.map((workspace) => {
    const summaries = workspace.sessionIds.flatMap((id) => {
      const summary = sessions.byId[id]
      return summary === undefined ? [] : [summary]
    })
    const updated = Date.parse(workspace.updatedAt)
    return {
      workspaceId: workspace.workspaceId,
      projectDir: workspace.path,
      title: workspace.title,
      activeAt: Math.max(Number.isNaN(updated) ? 0 : updated, ...summaries.map(summary => summary.updatedAt)),
      current: summaries.some(summary => (summary.retainedBy.mainView ?? 0) > 0),
    }
  })
  return rows.sort((a, b) => b.activeAt - a.activeAt)
}

/**
 * A project's letter on its tile's placeholder and in the sidebar's game list: the first character of its title.
 * @param title - the project's title.
 * @returns its first character, uppercased, or an empty string for an empty title.
 */
export function initial(title: string): string {
  return Array.from(title.trim())[0]?.toLocaleUpperCase() ?? ''
}
