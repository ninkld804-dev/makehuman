/** Log storage keeps a bounded ring with Host-wide cursors; console parsing extracts engine messages. */
import { describe, expect, it } from 'vitest'
import { isErrorEntry, LogRing, LogSequence } from '../src/logs.ts'
import {
  consoleLines, crashSummary, describeEditorStall, describeExit, formatSeconds, lastEditorProgress, lastLines, parseEngineOutput,
} from '../src/output.ts'
import type { GodotLogEntry } from '../src/types.ts'

function entry(seq: number, level: GodotLogEntry['level'] = 'stdout'): GodotLogEntry {
  return { seq, runId: 'r', source: 'game', level, message: `m${seq}`, time: seq }
}

describe('LogRing', () => {
  it('evicts the oldest entries and reports reads that missed them', () => {
    const ring = new LogRing(3)
    expect(ring.lastSeq).toBe(0)
    for (const seq of [2, 4, 6, 8]) ring.push(entry(seq, seq === 4 ? 'error' : 'stdout'))
    expect(ring.last(10).map(item => item.seq)).toEqual([4, 6, 8])
    expect(ring.last(2).map(item => item.seq)).toEqual([6, 8])
    expect(ring.lastSeq).toBe(8)
    expect(ring.after(0, 10)).toMatchObject({ next: 8, missed: true })
    expect(ring.after(2, 10)).toMatchObject({ missed: false })
    expect(ring.after(4, 1)).toEqual({ entries: [entry(6)], next: 6, missed: false })
    expect(ring.after(8, 5)).toEqual({ entries: [], next: 8, missed: false })
    expect(ring.after(0, 10, isErrorEntry).entries.map(item => item.seq)).toEqual([4])
    expect(ring.filter(item => item.seq > 4).map(item => item.seq)).toEqual([6, 8])
  })

  it('pages filtered reads so the cursor never skips an unread match', () => {
    const ring = new LogRing(10)
    for (const [seq, level] of [[1, 'error'], [2, 'stdout'], [3, 'error'], [4, 'error']] as const) ring.push(entry(seq, level))
    const first = ring.after(0, 2, isErrorEntry)
    expect(first.entries.map(item => item.seq)).toEqual([1, 3])
    expect(first.next).toBe(3)
    expect(ring.after(first.next, 2, isErrorEntry).entries.map(item => item.seq)).toEqual([4])
  })

  it('reads the newest entries after a cursor', () => {
    const ring = new LogRing(5)
    for (const seq of [1, 2, 3, 4]) ring.push(entry(seq))
    expect(ring.newestAfter(1, 2).map(item => item.seq)).toEqual([3, 4])
    expect(ring.newestAfter(2, 10).map(item => item.seq)).toEqual([3, 4])
    expect(ring.newestAfter(4, 10)).toEqual([])
    const empty = new LogRing(1)
    expect(empty.newestAfter(0, 1)).toEqual([])
  })

  it('counts the errors and warnings it took and gives those that no report gave', () => {
    const ring = new LogRing(3)
    for (const [seq, level] of [[1, 'error'], [2, 'warning'], [3, 'stdout'], [4, 'shader_error'], [5, 'stdout'], [6, 'stdout']] as const) {
      ring.push(entry(seq, level))
    }
    expect(ring.issues).toEqual({ errors: 2, warnings: 1 })
    const start = { seq: 0, errors: 0, warnings: 0 }
    expect(ring.unreported(start)).toEqual({ entries: [entry(4, 'shader_error')], dropped: { errors: 1, warnings: 1 } })
    // A list of the entries that the ring holds leaves the evicted ones unreported.
    const listed = ring.listed(start, 6)
    expect(listed).toEqual({ seq: 6, errors: 1, warnings: 0 })
    expect(ring.unreported(listed)).toEqual({ entries: [], dropped: { errors: 1, warnings: 1 } })
    expect(ring.listed(listed, 5)).toBe(listed)
    expect(ring.listed(start, 4)).toEqual({ seq: 4, errors: 1, warnings: 0 })
    expect(ring.listed(start, 100)).toEqual(listed)
    // A report that gives them all, listed or counted, leaves none.
    const reported = ring.reported(listed)
    expect(reported).toEqual({ seq: 6, errors: 2, warnings: 1 })
    expect(ring.unreported(reported)).toEqual({ entries: [], dropped: { errors: 0, warnings: 0 } })
    ring.push(entry(7, 'warning'))
    ring.push(entry(8, 'stdout'))
    ring.push(entry(9, 'stdout'))
    ring.push(entry(10, 'error'))
    expect(ring.unreported(reported)).toEqual({ entries: [entry(10, 'error')], dropped: { errors: 0, warnings: 1 } })
  })

  it('issues increasing sequence numbers', () => {
    const sequence = new LogSequence()
    expect([sequence.next(), sequence.next()]).toEqual([1, 2])
    expect(isErrorEntry(entry(1, 'shader_error'))).toBe(true)
    expect(isErrorEntry(entry(1, 'warning'))).toBe(false)
  })
})

describe('engine output', () => {
  const output = [
    '\u001b[1mGodot Engine v4.7.2\u001b[0m\r',
    'SCRIPT ERROR: Parse Error: Expected ":".',
    '          at: GDScript::reload (res://broken.gd:4)',
    '          GDScript backtrace (most recent call first):',
    'ERROR: Parameter "singleton" is null.',
    '   at: (editor/editor_node.cpp:6618)',
    'WARNING: ObjectDB instances leaked at exit.',
    'SHADER ERROR: bad shader',
    '   at: bogus line',
    'WARNING: spaced',
    '   at:  (res://y.gd:3)',
    'plain text',
    '   at: stray (res://x.gd:1)',
    '',
  ].join('\n')

  it('extracts prefixed messages with the location that follows them', () => {
    expect(parseEngineOutput(output, 'stderr', false)).toEqual([
      { level: 'script_error', message: 'Parse Error: Expected ":".', file: 'res://broken.gd', line: 4, function: 'GDScript::reload' },
      { level: 'error', message: 'Parameter "singleton" is null.', file: 'editor/editor_node.cpp', line: 6618 },
      { level: 'warning', message: 'ObjectDB instances leaked at exit.' },
      { level: 'shader_error', message: 'bad shader' },
      { level: 'warning', message: 'spaced', file: 'res://y.gd', line: 3 },
    ])
  })

  it('keeps plain lines at the stream level when asked', () => {
    const parsed = parseEngineOutput(output, 'stdout', true)
    expect(parsed[0]).toEqual({ level: 'stdout', message: 'Godot Engine v4.7.2' })
    expect(parsed.map(line => line.message)).toContain('plain text')
    expect(parsed.map(line => line.message)).toContain('   at: bogus line')
  })

  it('summarizes crashes and tails', () => {
    expect(crashSummary('x\nhandle_crash: Program crashed with signal 11\ny')).toBe('Program crashed with signal 11')
    expect(crashSummary('fine')).toBeUndefined()
    expect(lastLines('a\n\nb\nc\n', 2)).toBe('b\nc')
    expect(consoleLines('a\r\nb')).toEqual(['a', 'b'])
    expect(formatSeconds(1500)).toBe('1.5 s')
    expect(formatSeconds(60_000)).toBe('60 s')
    expect(describeExit({ exitCode: 3, signal: null })).toBe('exit code 3')
    expect(describeExit({ exitCode: null, signal: 'SIGKILL' })).toBe('signal SIGKILL')
  })
})

describe('editor progress', () => {
  // What Godot 4.7's headless editor prints into a pipe: its rich text as ANSI escape sequences.
  const BANNER = 'Godot Engine v4.7.2.stable.wasd.4 - https://godotengine.org\n'
  const STARTED = '[   0% ] \u001b[90m\u001b[1mfirst_scan_filesystem\u001b[22m | Started Project initialization (5 steps)\u001b[39m\u001b[0m\n'
  const SCANNING = '[   0% ] \u001b[90m\u001b[1mfirst_scan_filesystem\u001b[22m | Analyse de la structure des fichiers\u001b[39m\u001b[0m\n'
  const DONE = '\u001b[32m[ DONE ]\u001b[39m \u001b[1mfirst_scan_filesystem\u001b[22m\n\u001b[0m\n'

  it('finds the last progress line, the step of a running task or the end of a finished one', () => {
    expect(lastEditorProgress(BANNER)).toBeUndefined()
    expect(lastEditorProgress(`${BANNER}${STARTED}${SCANNING}WARNING: a warning\n`)).toEqual({ task: 'first_scan_filesystem', step: 'Analyse de la structure des fichiers' })
    expect(lastEditorProgress(`${BANNER}${STARTED}${SCANNING}${DONE}`)).toEqual({ task: 'first_scan_filesystem' })
  })

  it('says where a run that reached its deadline stood and how long it printed nothing', () => {
    expect(describeEditorStall(`${BANNER}${STARTED}${SCANNING}`, 590_000)).toBe(
      'Godot\'s last progress line was "first_scan_filesystem | Analyse de la structure des fichiers", and it printed nothing in its last 590 s.',
    )
    expect(describeEditorStall(`${BANNER}${STARTED}${DONE}`, 12_000)).toBe(
      'Godot\'s last progress line said first_scan_filesystem was done, and it printed nothing in its last 12 s.',
    )
    expect(describeEditorStall(BANNER, 598_400)).toBe(
      'Godot printed no progress, so it had not begun scanning the project\'s files, and it printed nothing in its last 598.4 s.',
    )
  })
})
