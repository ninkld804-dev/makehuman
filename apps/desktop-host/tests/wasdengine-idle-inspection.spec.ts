/**
 * WASDEngine fork spec for the Host's idle inspection, which the Desktop app's automatic update restart reads: the
 * active tasks by upstream's rule, how long no agent has changed status, and the game tools' activity entries as
 * durations. `wasdengine/FORK.md` (repository root) runs this spec after every upstream merge.
 */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GameActivity } from '@deepseek-ai/dsh-game-mcp'
import { type JobId, JobRegistry } from '@deepseek-ai/dsh-jobs'
import type { JobStatus, JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installDesktopIdleInspection } from '../src/wasdengine-idle-inspection.ts'

type AgentState = { id: SessionId; status: 'idle' | 'running'; inbox: { nextTurn: object[]; nextStep: object[] } }

let ctx: Context
let clock: number
let inspect: ReturnType<typeof installDesktopIdleInspection>
const agents: AgentState[] = []
const jobs: JobStatus[] = []

/** A registry whose only served member is the roster the task rule reads. */
class RosterOnlyJobRegistry extends JobRegistry {
  readonly events = { subscribe: () => () => {} }
  start(): never { throw new Error('unsupported') }
  list(): JobView[] {
    return jobs.map((status, index) => ({
      id: brandString<JobId>(`bash-${index + 1}`), kind: 'bash', label: 'sleep 60', status, startedAt: 0,
      output: { total: 0, earliest: 0 },
    }))
  }
  get(): never { throw new Error('unsupported') }
  read(): never { throw new Error('unsupported') }
  readAt(): never { throw new Error('unsupported') }
  kill(): never { throw new Error('unsupported') }
  wait(): never { throw new Error('unsupported') }
  remove(): never { throw new Error('unsupported') }
  attachController(): () => void { return () => {} }
}

beforeEach(() => {
  agents.length = 0
  jobs.length = 0
  clock = 1_000_000
  ctx = new Context()
  // Narrow service doubles exercise the inspector against a real Cordis event lifecycle.
  ctx.provide('agents', { list: () => agents } as never)
  new RosterOnlyJobRegistry(ctx)
  inspect = installDesktopIdleInspection(ctx, () => clock)
})

afterEach(async () => { await ctx.fiber.dispose() })

describe('Desktop Host idle inspection', () => {
  it('reports no tasks, the time since installation for agents, and no game entries without game tools', async () => {
    clock += 5_000
    expect(await inspect()).toEqual({ activeTasks: false, agentsQuietMs: 5_000, games: [] })
  })

  it('counts running agents, queued messages, and live jobs as tasks', async () => {
    agents.push({ id: brandString<SessionId>('busy'), status: 'running', inbox: { nextTurn: [], nextStep: [] } })
    expect((await inspect()).activeTasks).toBe(true)
    agents[0]!.status = 'idle'
    agents[0]!.inbox.nextTurn.push({ queued: true })
    expect((await inspect()).activeTasks).toBe(true)
    agents[0]!.inbox.nextTurn.length = 0
    jobs.push('running')
    expect((await inspect()).activeTasks).toBe(true)
    jobs[0] = 'completed'
    expect((await inspect()).activeTasks).toBe(false)
  })

  it('measures agent quiet from the last status change', async () => {
    clock += 60_000
    ctx.emit('agent/status', { agent: {} as never, status: 'running' })
    clock += 2_000
    ctx.emit('agent/status', { agent: {} as never, status: 'idle' })
    clock += 3_000
    expect((await inspect()).agentsQuietMs).toBe(3_000)
  })

  it('turns each game activity entry into a duration measured in the Host', async () => {
    const entries: GameActivity[] = [{ source: 'connected-agents', busy: false, lastBusyAt: clock - 250 },
      { source: 'library', busy: true }]
    ctx.provide('gameMcp', { activity: async () => entries } as never)
    expect((await inspect()).games).toEqual([{ source: 'connected-agents', busy: false, quietMs: 250 },
      { source: 'library', busy: true }])
    entries[0] = { source: 'connected-agents', busy: false, lastBusyAt: clock + 10 }
    expect((await inspect()).games[0]).toEqual({ source: 'connected-agents', busy: false, quietMs: 0 })
  })

  it('rejects without the task services and once its context stops', async () => {
    const bare = new Context()
    const unavailable = installDesktopIdleInspection(bare)
    await expect(unavailable()).rejects.toThrow('task services are unavailable')
    await bare.fiber.dispose()
    await expect(unavailable()).rejects.toThrow('Host is stopping')
  })
})
