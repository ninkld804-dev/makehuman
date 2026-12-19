/**
 * WASD Engine: what stopping the Host now would interrupt, as the Desktop app's automatic update restart reads it
 * before it restarts the app (fork-owned; `wasdengine/FORK.md` lists the fork changes): upstream's active tasks, how
 * long no agent has started or finished running, and the game tools' `game-mcp/activity` entries, which
 * `ctx.gameMcp.activity()` collects, each with how long it has been quiet. The times are durations measured in the
 * Host, so the shell never compares two processes' clocks.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-game-mcp'
import type {} from '@deepseek-ai/dsh-jobs'
import { hasDesktopActiveTasks } from './update-tasks.ts'

/** One `game-mcp/activity` entry as the shell receives it. */
export interface DesktopIdleActivity {
  /** What the entry counts, such as `connected-agents` or `library`. */
  readonly source: string
  /** Whether the work runs now. */
  readonly busy: boolean
  /** Milliseconds since the work last ran; absent when it has not run since the Host started. */
  readonly quietMs?: number
}

/** What stopping the Host now would interrupt. */
export interface DesktopIdleInspection {
  /** Running agents, queued messages, or live jobs, as the update restart's task check counts them. */
  readonly activeTasks: boolean
  /** Milliseconds since an agent last started or finished running, or since the inspection was installed when none has. */
  readonly agentsQuietMs: number
  /** The game tools' entries, in the order the waterfall returned them. */
  readonly games: readonly DesktopIdleActivity[]
}

/**
 * Register the idle inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject.
 * @param now - Milliseconds since the epoch.
 * @returns Inspector that reads the agents, the jobs, and the game tools' activity.
 */
export function installDesktopIdleInspection(ctx: Context, now: () => number = Date.now): () => Promise<DesktopIdleInspection> {
  let stopped = false
  let agentsChanged = now()
  ctx.effect(() => () => { stopped = true })
  ctx.on('agent/status', () => { agentsChanged = now() })
  return async () => {
    if (stopped) throw new Error('desktop idle: Host is stopping')
    const agents = ctx.get('agents')
    const jobs = ctx.get('jobs')
    if (agents === undefined || jobs === undefined) throw new Error('desktop idle: task services are unavailable')
    const activeTasks = hasDesktopActiveTasks(agents.list(), jobs)
    // Without the game tools' server, no game tool reports activity.
    const entries = await ctx.get('gameMcp')?.activity() ?? []
    const at = now()
    return {
      activeTasks,
      agentsQuietMs: Math.max(0, at - agentsChanged),
      games: entries.map(entry => ({
        source: entry.source,
        busy: entry.busy,
        ...entry.lastBusyAt === undefined ? {} : { quietMs: Math.max(0, at - entry.lastBusyAt) },
      })),
    }
  }
}
