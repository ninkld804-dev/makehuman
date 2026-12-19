/**
 * The log entries that tool results report: errors and warnings with equal entries counted once, the line of the
 * project script an entry names, and the project script that called the engine or add-on code that logged it; the
 * entries that a failure's message lists itself; and the lines that the game printed.
 * @module @deepseek-ai/dsh-godot/src/log-report
 */
import { readFile, stat } from 'node:fs/promises'
import { isErrorEntry } from './logs.ts'
import { resolveProjectPath } from './project.ts'
import type { ListedEntries } from './run.ts'
import { clip, toolLogEntry, type ReportedLogEntry } from './tool-text.ts'
import type { GodotLogEntry } from './types.ts'

/** Longest source line quoted under an entry. */
const SOURCE_LINE_CHARS = 300

/** Largest script whose lines a result quotes; a larger file is not read. */
const SOURCE_FILE_BYTES = 2 * 1024 * 1024

/** The path under which the game compiles the code of `godot_eval` and of the tools that run code. */
const EVAL_SCRIPT = /^res:\/\/wasd_eval_\d+\.gd$/

/** The files whose lines a result quotes: GDScript and C# scripts. */
const SCRIPT_FILE = /\.(?:gd|cs)$/

/**
 * Whether results report an entry in their errors and warnings.
 * @param entry - the entry.
 * @returns true for warnings, errors, script errors, and shader errors.
 */
export function isReportedEntry(entry: GodotLogEntry): boolean {
  return isErrorEntry(entry) || entry.level === 'warning'
}

/**
 * Whether a failure's message lists an entry itself, as the message of code that stopped at an error lists the errors
 * of the code's script.
 * @param listed - the entries that the failure lists, or undefined for a failure that lists none.
 * @param entry - the entry.
 * @returns true for an entry of the listed file logged before the failure arrived.
 */
export function isListedEntry(listed: ListedEntries | undefined, entry: GodotLogEntry): boolean {
  return listed !== undefined && entry.file === listed.file && entry.seq <= listed.throughSeq
}

/**
 * Whether a file is a script of the project itself: a `res://` script outside `addons/`, not code a call gave, and not
 * a script built into a scene.
 * @param file - the entry's or frame's file.
 * @returns true for such a script.
 */
function isProjectScript(file: string): boolean {
  return file.startsWith('res://') && !file.startsWith('res://addons/') && !EVAL_SCRIPT.test(file) && !file.includes('::')
}

/** What a report needs beyond the entries. */
export interface ReportOptions {
  /** The project folder, in which `res://` paths resolve. */
  readonly projectDir: string
  /**
   * When the game process started, in milliseconds since the epoch. The game runs its scripts as they were then, so an
   * entry that the game logged quotes no line of a script that changed later; undefined before the start.
   */
  readonly spawnedAt?: number | undefined
  /** The step of a `godot_play` call that logged an entry, by its sequence number; undefined outside steps. */
  readonly stepOf?: ((seq: number) => number | undefined) | undefined
}

/** The reported entries and how many groups of equal entries were left out. */
export interface EntryReport {
  readonly entries: ReportedLogEntry[]
  readonly more: number
}

interface EntryGroup {
  /** The entry that the report shows: the first that did not come from the import step, else the first. */
  shown: GodotLogEntry
  count: number
  firstStep: number | undefined
  lastStep: number | undefined
}

/**
 * Report entries: equal entries (same level, file, line, and message, whether the import step or the game logged them)
 * count once, in the order of their first appearance, at most `limit` of them, and a group shows the import step as its
 * source only when the import step logged all of it; an entry in a project script carries its source line, unless the
 * file changed after the entry was logged, or, for an entry of the game, after the game started, or cannot be read; and
 * an entry in engine or add-on code carries the first project script of its backtrace.
 * @param entries - the entries, oldest first.
 * @param limit - most reported groups.
 * @param options - the project folder, the start of the game, and the steps of a `godot_play` call.
 * @returns the reported entries and the number of groups left out.
 */
export async function reportEntries(entries: readonly GodotLogEntry[], limit: number, options: ReportOptions): Promise<EntryReport> {
  const groups = new Map<string, EntryGroup>()
  for (const entry of entries) {
    const key = JSON.stringify([entry.level, entry.file ?? '', entry.line ?? 0, entry.message])
    const step = options.stepOf?.(entry.seq)
    const group = groups.get(key)
    if (group === undefined) {
      groups.set(key, { shown: entry, count: 1, firstStep: step, lastStep: step })
      continue
    }
    group.count += 1
    if (group.shown.source === 'import' && entry.source !== 'import') group.shown = entry
    group.firstStep ??= step
    if (step !== undefined) group.lastStep = step
  }
  const listed = [...groups.values()].slice(0, limit)
  const sources = new ScriptLines(options.projectDir)
  const reported = await Promise.all(listed.map(async (group): Promise<ReportedLogEntry> => {
    const { shown } = group
    // The import step reads the files as they are when it runs, the game as they were when it started.
    const since = shown.source === 'import' || options.spawnedAt === undefined ? shown.time : Math.min(shown.time, options.spawnedAt)
    const lineText = await sources.line(shown.file, shown.line, since)
    const caller = callerOf(shown)
    return {
      ...toolLogEntry(shown),
      ...group.count > 1 ? { count: group.count } : {},
      ...lineText === undefined ? {} : { lineText },
      ...caller === undefined ? {} : { caller },
      ...group.firstStep === undefined ? {} : { step: group.firstStep },
      ...group.lastStep === undefined || group.lastStep === group.firstStep ? {} : { lastStep: group.lastStep },
    }
  }))
  return { entries: reported, more: groups.size - listed.length }
}

/**
 * The project script that called the engine or add-on code that logged an entry.
 * @param entry - the entry.
 * @returns `file:line (function)` of the first project script in its backtrace, or undefined for an entry in a project
 *   script or without one.
 */
function callerOf(entry: GodotLogEntry): string | undefined {
  if (entry.file === undefined || isProjectScript(entry.file) || EVAL_SCRIPT.test(entry.file)) return undefined
  const frame = entry.backtrace?.find(candidate => isProjectScript(candidate.file))
  if (frame === undefined) return undefined
  return `${frame.file}:${frame.line}${frame.function === '' ? '' : ` (${frame.function})`}`
}

/** The lines of the project scripts that one result quotes, each file read once. */
export class ScriptLines {
  private readonly files = new Map<string, Promise<ScriptText | undefined>>()

  /**
   * @param projectDir - the project folder, in which `res://` paths resolve.
   */
  constructor(private readonly projectDir: string) {}

  /**
   * The source line that an error or warning names.
   * @param file - the `res://` file it names.
   * @param line - the 1-based line it names.
   * @param time - the latest time at which the file still held the code that logged it, such as when the entry was
   *   logged, in whole milliseconds since the epoch.
   * @returns the line without trailing white space, cut to `SOURCE_LINE_CHARS`, or undefined when the file is not a
   *   script of the project outside `addons/`, the line is blank or missing, or the file changed after the millisecond of
   *   `time` or cannot be read.
   */
  async line(file: string | undefined, line: number | undefined, time: number): Promise<string | undefined> {
    if (file === undefined || !isProjectScript(file) || !SCRIPT_FILE.test(file) || line === undefined || line < 1) return undefined
    let text = this.files.get(file)
    if (text === undefined) {
      text = this.read(file)
      this.files.set(file, text)
    }
    const script = await text
    // A file time holds fractions of a millisecond, so a change within the millisecond of `time` counts as before it.
    if (script === undefined || Math.floor(script.changedAt) > time) return undefined
    const source = script.lines[line - 1]?.trimEnd()
    return source === undefined || source.trim() === '' ? undefined : clip(source, SOURCE_LINE_CHARS)
  }

  private async read(file: string): Promise<ScriptText | undefined> {
    const path = resolveProjectPath(this.projectDir, this.projectDir, file)
    if (path === undefined) return undefined
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size > SOURCE_FILE_BYTES) return undefined
      return { changedAt: info.mtimeMs, lines: (await readFile(path, 'utf8')).split(/\r?\n/) }
    } catch {
      // The line only adds to the entry: a file that moved, vanished, or cannot be read leaves the entry without one.
      return undefined
    }
  }
}

/** A script's lines and when it last changed. */
interface ScriptText {
  readonly changedAt: number
  readonly lines: readonly string[]
}

/** Lines that the game printed, as many as a result shows, and how many it left out. */
export interface PrintedLines {
  readonly lines: string[]
  readonly more: number
}

/**
 * Whether an entry is a line the game printed, such as with `print` or `printerr`.
 * @param entry - the entry.
 * @returns true for the game's standard output and error entries.
 */
export function isPrintedEntry(entry: GodotLogEntry): boolean {
  return entry.source === 'game' && (entry.level === 'stdout' || entry.level === 'stderr')
}

/**
 * The lines the game printed, from the first, within limits.
 * @param entries - log entries, oldest first; entries that are not printed lines are skipped.
 * @param maxLines - most lines.
 * @param maxChars - most characters of all lines; a longer line is cut to fit.
 * @returns the lines and the number left out.
 */
export function printedLines(entries: readonly GodotLogEntry[], maxLines: number, maxChars: number): PrintedLines {
  const all = entries.filter(isPrintedEntry).flatMap(entry => entry.message.split('\n'))
  const lines: string[] = []
  let room = maxChars
  for (const line of all) {
    if (lines.length >= maxLines || room <= 0) break
    const shown = clip(line, room)
    lines.push(shown)
    room -= shown.length + 1
  }
  return { lines, more: all.length - lines.length }
}

/**
 * The result fields of printed lines.
 * @param printed - the lines and how many were left out.
 * @returns `printed` and `morePrinted`, each only when it has something.
 */
export function printedFields(printed: PrintedLines): { printed?: string[]; morePrinted?: number } {
  return {
    ...printed.lines.length === 0 ? {} : { printed: printed.lines },
    ...printed.more === 0 ? {} : { morePrinted: printed.more },
  }
}
