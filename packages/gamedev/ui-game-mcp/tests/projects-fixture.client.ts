/** Game projects and Session rows for the projects view's specs. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * A registered game project.
 * @param name - the project's id suffix and folder name.
 * @param updatedAt - the project's last change, as ISO-8601.
 * @param sessionIds - the project's Sessions.
 * @returns the project.
 */
export function project(name: string, updatedAt: string, sessionIds: readonly string[] = []): WorkspaceView {
  return {
    workspaceId: brandString<WorkspaceId>(`workspace-${name}`),
    path: `/Users/me/Games/${name}`,
    title: name,
    sessionIds: sessionIds.map(id => brandString<SessionId>(id)),
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt,
  }
}

/**
 * A Session list holding the given rows.
 * @param rows - each Session's id, last change in milliseconds, and whether the window shows it.
 * @returns the list.
 */
export function sessionList(rows: readonly (readonly [id: string, updatedAt: number, shown?: boolean])[]): SessionListState {
  const byId: Record<SessionId, SessionSummary> = {}
  for (const [id, updatedAt, shown = false] of rows) {
    const sessionId = brandString<SessionId>(id)
    byId[sessionId] = {
      id: sessionId, displayTitle: id, running: false, blank: true, updatedAt,
      retainedBy: shown ? { mainView: 1 } : {},
    }
  }
  return { ids: Object.keys(byId).map(id => brandString<SessionId>(id)), byId, phase: 'ready', projectionsBySession: {} }
}
