import type { GodotSession } from '@deepseek-ai/dsh-godot'
import { describe, expect, it } from 'vitest'
import { clip, formatGameIssues, formatIssues, issuesOf, takeIssues } from '../src/report.ts'

const entry = (level: string, message: string): { level: string; message: string } => ({ level, message })

describe('clip', () => {
  it('shortens a long text and says by how much', () => {
    expect(clip('short', 5)).toBe('short')
    expect(clip('longer', 5)).toBe('longe… (1 more characters)')
  })
})

describe('issuesOf', () => {
  it('counts equal entries once, errors first, and leaves printed lines out', () => {
    expect(issuesOf([entry('warning', 'w'), entry('stdout', 'hello'), entry('stderr', 'x'), entry('error', 'e'), entry('warning', 'w')], 2)).toEqual({
      entries: [{ level: 'error', message: 'e', count: 1 }, { level: 'warning', message: 'w', count: 2 }],
      more: 2,
    })
  })

  it('lists at most twelve, with long messages shortened', () => {
    const { entries, more } = issuesOf(Array.from({ length: 15 }, (_, index) => entry('error', `${index}${'x'.repeat(700)}`)))
    expect([entries.length, more]).toEqual([12, 3])
    expect(entries[0]?.message).toMatch(/^0x{599}… \(101 more characters\)$/u)
  })
})

describe('takeIssues', () => {
  const run = (entries: readonly object[], errors = 0, warnings = 0): object => ({ entries, dropped: { errors, warnings } })
  const session = (replaced: readonly object[], current?: object): GodotSession => ({
    takeUnreported: () => ({ replaced, ...current === undefined ? {} : { current } }),
  }) as Partial<GodotSession> as GodotSession
  const old = { level: 'error', message: 'old', count: 1 }

  it('keeps what earlier games logged apart from the current one\'s', () => {
    const report = takeIssues(session([run([entry('error', 'old')]), run([entry('error', 'old')], 1, 2)], run([entry('warning', 'new')], 4)))
    expect(report).toEqual({ issues: { entries: [{ level: 'warning', message: 'new', count: 1 }], more: 4 }, earlier: { entries: [{ ...old, count: 2 }], more: 3 } })
    expect(formatGameIssues(report)).toBe('The game logged:\n- warning: new\n- 4 more.\n\nAn earlier game, which has ended, logged:\n- error (2 times): old\n- 3 more.')
  })

  it('leaves out games that logged nothing, also when there is no current one', () => {
    expect(takeIssues(session([run([])]))).toEqual({ issues: { entries: [], more: 0 } })
    expect(formatGameIssues(takeIssues(session([run([])], run([]))))).toBe('')
    const report = takeIssues(session([run([], 1)]))
    expect(report).toEqual({ issues: { entries: [], more: 0 }, earlier: { entries: [], more: 1 } })
    expect(formatGameIssues(report)).toBe('An earlier game, which has ended, logged:\n- 1 more.')
  })
})

describe('formatIssues', () => {
  it('writes one line for each, and nothing for none', () => {
    expect(formatIssues({ entries: [], more: 0 }, 'The game')).toBe('')
    expect(formatIssues({ entries: [{ level: 'error', message: 'e', count: 1 }, { level: 'warning', message: 'w', count: 3 }], more: 4 }, 'The game'))
      .toBe('The game logged:\n- error: e\n- warning (3 times): w\n- 4 more.')
    expect(formatIssues({ entries: [], more: 1 }, 'The editor')).toBe('The editor logged:\n- 1 more.')
  })
})
