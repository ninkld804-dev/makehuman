/**
 * The errors and warnings that a tool's result reports: those that the game and the editor logged since the last
 * report, equal ones once.
 * @module @deepseek-ai/dsh-unreal/src/report
 */
import type { GodotSession } from '@deepseek-ai/dsh-godot'
import type { InferValue } from '@deepseek-ai/dsh-tools'

/** Most errors and warnings that a result lists. */
const MAX_ISSUES = 12

/** Most characters of a listed message. */
const MESSAGE_CHARS = 600

/** The schema of a result's errors and warnings. */
export const ISSUES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entries: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          level: { type: 'string', required: true },
          message: { type: 'string', required: true },
          count: { type: 'integer', required: true, description: 'How often it was logged.' },
        },
      },
    },
    more: { type: 'integer', required: true, description: 'Errors and warnings that the entries leave out.' },
  },
  description: 'New errors and warnings, errors first.',
} as const

/** A result's errors and warnings. */
export type Issues = InferValue<typeof ISSUES_SCHEMA>

/** The schema's properties of the errors and warnings that the Session's games logged. */
export const GAME_ISSUES_SCHEMA = {
  issues: { ...ISSUES_SCHEMA, required: true },
  earlier: { ...ISSUES_SCHEMA, description: 'Those of games that ended before this one started, when no result reported them yet.' },
} as const

/** The errors and warnings that the Session's games logged. */
export interface GameIssues {
  /** Those of the current game. */
  issues: Issues
  /** Those of games that ended before it started; absent for none. */
  earlier?: Issues
}

/**
 * Shorten a text.
 * @param text - the text.
 * @param limit - most characters.
 * @returns the text, or its start with a note of how much is missing.
 */
export function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}… (${text.length - limit} more characters)`
}

/**
 * Report errors and warnings.
 * @param entries - the log entries, oldest first; only errors and warnings count.
 * @param dropped - errors and warnings that the log no longer holds.
 * @returns the report: equal entries once, errors first, at most {@link MAX_ISSUES}.
 */
export function issuesOf(entries: ReadonlyArray<{ readonly level: string; readonly message: string }>, dropped = 0): Issues {
  const counts = new Map<string, { level: string; message: string; count: number }>()
  for (const { level, message } of entries) {
    if (level === 'stdout' || level === 'stderr') continue
    const issue = counts.get(`${level}\n${message}`)
    if (issue === undefined) counts.set(`${level}\n${message}`, { level, message: clip(message, MESSAGE_CHARS), count: 1 })
    else issue.count++
  }
  const all = [...counts.values()].sort((left, right) => Number(left.level === 'warning') - Number(right.level === 'warning'))
  return { entries: all.slice(0, MAX_ISSUES), more: Math.max(0, all.length - MAX_ISSUES) + dropped }
}

/**
 * Take the errors and warnings of the Session's games that no result reported yet.
 * @param session - the Session's game state.
 * @returns the report.
 */
export function takeIssues(session: GodotSession): GameIssues {
  const { replaced, current } = session.takeUnreported()
  const earlier = unreportedIssues(replaced)
  return { issues: unreportedIssues(current === undefined ? [] : [current]), ...hasIssues(earlier) ? { earlier } : {} }
}

/** What one game logged that no result reported. */
type Unreported = NonNullable<ReturnType<GodotSession['takeUnreported']>['current']>

function unreportedIssues(runs: readonly Unreported[]): Issues {
  return issuesOf(runs.flatMap(run => run.entries), runs.reduce((sum, { dropped }) => sum + dropped.errors + dropped.warnings, 0))
}

function hasIssues({ entries, more }: Issues): boolean {
  return entries.length > 0 || more > 0
}

/**
 * Put errors and warnings into words.
 * @param issues - the report.
 * @param source - what logged them, such as `The editor`.
 * @returns one line for each, or an empty string for none.
 */
export function formatIssues(issues: Issues, source: string): string {
  if (!hasIssues(issues)) return ''
  const { entries, more } = issues
  return [
    `${source} logged:`,
    ...entries.map(({ level, message, count }) => `- ${level}${count === 1 ? '' : ` (${count} times)`}: ${message}`),
    ...more === 0 ? [] : [`- ${more} more.`],
  ].join('\n')
}

/**
 * Put the errors and warnings of the Session's games into words.
 * @param report - the report.
 * @returns the current game's, then those of games that ended before it, or an empty string for none.
 */
export function formatGameIssues(report: GameIssues): string {
  const { issues, earlier } = report
  const parts = [formatIssues(issues, 'The game'), ...earlier === undefined ? [] : [formatIssues(earlier, 'An earlier game, which has ended,')]]
  return parts.filter(part => part !== '').join('\n\n')
}
