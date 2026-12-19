/** The entries that Godot tool results report, grouped with their source lines and callers, and the lines the game printed. */
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isListedEntry, isPrintedEntry, isReportedEntry, printedFields, printedLines, reportEntries, ScriptLines } from '../src/log-report.ts'
import { formatLogEntry } from '../src/tool-text.ts'
import type { GodotLogEntry } from '../src/types.ts'

let folder: string | undefined
afterEach(async () => {
  if (folder !== undefined) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

/**
 * A project folder with a script `player.gd` and an add-on script, both last changed at `changed`.
 * @param changed - their modification time, in milliseconds since the epoch.
 * @returns the folder.
 */
async function project(changed: number): Promise<string> {
  folder = await mkdtemp(join(tmpdir(), 'dsh-godot-report-'))
  await writeFile(join(folder, 'player.gd'), 'extends Node\nfunc _process(_delta):\n\tpass   \n\n')
  await mkdir(join(folder, 'addons', 'kit'), { recursive: true })
  await writeFile(join(folder, 'addons', 'kit', 'kit.gd'), 'extends Node\nfunc connect_all():\n')
  for (const file of ['player.gd', join('addons', 'kit', 'kit.gd')]) await utimes(join(folder, file), changed / 1000, changed / 1000)
  return folder
}

let seq = 0
function entry(fields: Partial<GodotLogEntry> & Pick<GodotLogEntry, 'level' | 'message'>): GodotLogEntry {
  seq += 1
  return { seq, runId: 'r', source: 'game', time: 2_000_000_000_000, ...fields }
}

describe('reportEntries', () => {
  it('counts equal entries once, quotes the project script line an entry names, and names the project script that called engine code', async () => {
    const dir = await project(1_000_000_000_000)
    const slow = { level: 'warning', message: 'slow', file: 'res://player.gd', line: 2, function: '_process' } as const
    const engine = entry({
      level: 'error', message: 'Invalid call', file: 'core/object.cpp', line: 900, function: 'emit_signalp',
      backtrace: [{ function: 'connect_all', file: 'res://addons/kit/kit.gd', line: 2 }, { function: '_ready', file: 'res://main.gd', line: 7 }],
    })
    const entries = [entry(slow), engine, entry(slow), entry({ ...slow, line: 3 }), entry({ ...slow, line: 4 })]
    const steps = new Map(entries.map((item, index) => [item.seq, [1, 1, 3, 2, 2][index] as number]))
    const report = await reportEntries(entries, 10, { projectDir: dir, stepOf: value => steps.get(value) })
    expect(report.more).toBe(0)
    expect(report.entries.map(formatLogEntry)).toEqual([
      'steps 1 to 3 [warning, 2 times] res://player.gd:2 (_process): slow\n    2: func _process(_delta):',
      'step 1 [error] core/object.cpp:900 (emit_signalp): Invalid call\n    called from res://main.gd:7 (_ready)',
      // A line that holds only white space, or none, is not quoted.
      'step 2 [warning] res://player.gd:3 (_process): slow\n    3: \tpass',
      'step 2 [warning] res://player.gd:4 (_process): slow',
    ])
  })

  it('quotes no line of a script that changed after the entry, of an add-on, of code a call gave, or of a file outside the project', async () => {
    const dir = await project(2_500_000_000_000)
    const lines = new ScriptLines(dir)
    expect(await lines.line('res://player.gd', 2, 2_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://player.gd', 2, 3_000_000_000_000)).toBe('func _process(_delta):')
    expect(await lines.line('res://addons/kit/kit.gd', 2, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://wasd_eval_3.gd', 1, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://main.tscn::GDScript_1', 1, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://../outside.gd', 1, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://missing.gd', 1, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://player.gd', 0, 3_000_000_000_000)).toBeUndefined()
    expect(await lines.line('res://player.gd', 99, 3_000_000_000_000)).toBeUndefined()
    // An entry in code that a call gave names no caller.
    const report = await reportEntries([
      entry({ level: 'script_error', message: 'boom', file: 'res://wasd_eval_3.gd', line: 1, backtrace: [{ function: '_ready', file: 'res://player.gd', line: 2 }] }),
      entry({ level: 'error', message: 'no script', file: 'core/variant.cpp', line: 5, backtrace: [{ function: 'f', file: 'res://addons/kit/kit.gd', line: 2 }] }),
    ], 10, { projectDir: dir })
    expect(report.entries.map(formatLogEntry)).toEqual(['[script_error] res://wasd_eval_3.gd:1: boom', '[error] core/variant.cpp:5: no script'])
  })

  it('counts the copies of an entry that the import step and the game both logged once, and shows the game\'s', async () => {
    const dir = await project(1_000_000_000_000)
    const parse = { level: 'script_error', message: 'Parse Error: Expected ":".', file: 'res://player.gd', line: 1, function: 'GDScript::reload' } as const
    const both = await reportEntries([entry({ ...parse, source: 'import' }), entry(parse)], 10, { projectDir: dir })
    expect(both.entries.map(formatLogEntry)).toEqual(['[script_error, 2 times] res://player.gd:1 (GDScript::reload): Parse Error: Expected ":".\n    1: extends Node'])
    // Copies that only the import step logged keep its tag.
    const imported = await reportEntries([entry({ ...parse, source: 'import' }), entry({ ...parse, source: 'import' })], 10, { projectDir: dir })
    expect(imported.entries.map(formatLogEntry)).toEqual(['[script_error, import, 2 times] res://player.gd:1 (GDScript::reload): Parse Error: Expected ":".\n    1: extends Node'])
  })

  it('quotes no line of a script that changed after the game started for an entry of the game, as the game runs the scripts it started with', async () => {
    const dir = await project(1_500_000_000_000)
    const slow = { level: 'warning', message: 'slow', file: 'res://player.gd', line: 2, function: '_process', time: 2_000_000_000_000 } as const
    const options = { projectDir: dir, spawnedAt: 1_000_000_000_000 }
    expect((await reportEntries([entry(slow)], 10, options)).entries.map(formatLogEntry)).toEqual(['[warning] res://player.gd:2 (_process): slow'])
    // The import step reads the scripts as they are when it runs.
    expect((await reportEntries([entry({ ...slow, source: 'import' })], 10, options)).entries.map(formatLogEntry))
      .toEqual(['[warning, import] res://player.gd:2 (_process): slow\n    2: func _process(_delta):'])
    expect((await reportEntries([entry(slow)], 10, { ...options, spawnedAt: 1_600_000_000_000 })).entries.map(formatLogEntry))
      .toEqual(['[warning] res://player.gd:2 (_process): slow\n    2: func _process(_delta):'])
  })

  it('quotes a script that changed within the millisecond of the entry, as entry times hold whole milliseconds', async () => {
    const dir = await project(1_000_000_000_000)
    await utimes(join(dir, 'player.gd'), 2_000_000_000.0006, 2_000_000_000.0006)
    expect(await new ScriptLines(dir).line('res://player.gd', 2, 2_000_000_000_000)).toBe('func _process(_delta):')
    expect(await new ScriptLines(dir).line('res://player.gd', 2, 1_999_999_999_999)).toBeUndefined()
  })

  it('reports at most the limit of groups and counts the rest', async () => {
    const dir = await project(1_000_000_000_000)
    const entries = Array.from({ length: 14 }, (_, index) => entry({ level: 'error', message: `e${index % 12}` }))
    const report = await reportEntries(entries, 10, { projectDir: dir })
    expect(report.entries.map(item => [item.message, item.count])).toEqual([
      ['e0', 2], ['e1', 2], ...Array.from({ length: 8 }, (_, index) => [`e${index + 2}`, undefined]),
    ])
    expect(report.more).toBe(2)
  })
})

describe('entry kinds', () => {
  it('tells reported, printed, and listed entries apart', () => {
    expect(['stdout', 'stderr', 'warning', 'error', 'script_error', 'shader_error'].map(level => isReportedEntry(entry({ level: level as GodotLogEntry['level'], message: 'm' }))))
      .toEqual([false, false, true, true, true, true])
    expect(isPrintedEntry(entry({ level: 'stdout', message: 'm' }))).toBe(true)
    expect(isPrintedEntry(entry({ level: 'stdout', message: 'm', source: 'process' }))).toBe(false)
    // A failure lists the entries of its code's script that came before it; another script's, or a later one, it does not.
    const listed = { file: 'res://wasd_eval_12.gd', throughSeq: 40 }
    expect(isListedEntry(listed, entry({ level: 'error', message: 'm', file: 'res://wasd_eval_12.gd', seq: 40 }))).toBe(true)
    expect(isListedEntry(listed, entry({ level: 'error', message: 'm', file: 'res://wasd_eval_12.gd', seq: 41 }))).toBe(false)
    expect(isListedEntry(listed, entry({ level: 'error', message: 'm', file: 'res://wasd_eval_11.gd', seq: 39 }))).toBe(false)
    expect(isListedEntry(listed, entry({ level: 'error', message: 'm', file: 'res://player.gd', seq: 39 }))).toBe(false)
    expect(isListedEntry(listed, entry({ level: 'error', message: 'm', seq: 39 }))).toBe(false)
    expect(isListedEntry(undefined, entry({ level: 'error', message: 'm', file: 'res://wasd_eval_12.gd', seq: 39 }))).toBe(false)
  })
})

describe('printedLines', () => {
  it('keeps the first printed lines within the line and character limits and counts the rest', () => {
    const entries = [
      entry({ level: 'stdout', message: 'a\nb' }),
      entry({ level: 'warning', message: 'not printed' }),
      entry({ level: 'stderr', message: 'c' }),
      entry({ level: 'stdout', message: 'd' }),
    ]
    expect(printedLines(entries, 3, 100)).toEqual({ lines: ['a', 'b', 'c'], more: 1 })
    expect(printedLines(entries, 10, 3)).toEqual({ lines: ['a', 'b'], more: 2 })
    expect(printedFields(printedLines(entries, 10, 100))).toEqual({ printed: ['a', 'b', 'c', 'd'] })
    expect(printedFields(printedLines(entries, 1, 100))).toEqual({ printed: ['a'], morePrinted: 3 })
    expect(printedFields(printedLines([], 1, 100))).toEqual({})
  })
})
