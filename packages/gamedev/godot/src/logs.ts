/**
 * Run log storage: a Host-wide monotonic sequence and a bounded per-run ring of entries, which counts the errors and
 * warnings it took, so that a report of them can tell how many the ring no longer holds.
 * @module @deepseek-ai/dsh-godot/src/logs
 */
import type { GodotLogEntry, GodotLogLevel } from './types.ts'

/** Levels counted as errors in run views, digests, and startup reports. */
export const ERROR_LEVELS: ReadonlySet<GodotLogLevel> = new Set(['error', 'script_error', 'shader_error'])

/**
 * Whether an entry is error-level.
 * @param entry - log entry.
 * @returns true for errors, script errors, and shader errors.
 */
export function isErrorEntry(entry: GodotLogEntry): boolean {
  return ERROR_LEVELS.has(entry.level)
}

/** A number of errors, which are entries of the error levels, and of warnings. */
export interface IssueCounts {
  readonly errors: number
  readonly warnings: number
}

/** No errors and no warnings. */
export const NO_ISSUES: IssueCounts = { errors: 0, warnings: 0 }

/**
 * Add up counts of errors and warnings.
 * @param counts - the counts.
 * @returns their sum.
 */
export function addIssues(...counts: readonly IssueCounts[]): IssueCounts {
  return counts.reduce((sum, count) => ({ errors: sum.errors + count.errors, warnings: sum.warnings + count.warnings }), NO_ISSUES)
}

/**
 * Count the errors and warnings among entries.
 * @param entries - the entries.
 * @returns the counts; other levels count as neither.
 */
export function countIssues(entries: readonly GodotLogEntry[]): IssueCounts {
  let errors = 0
  let warnings = 0
  for (const entry of entries) {
    if (isErrorEntry(entry)) errors += 1
    else if (entry.level === 'warning') warnings += 1
  }
  return { errors, warnings }
}

/**
 * Where the reports of a run's errors and warnings stand in its log: the sequence number through which reports
 * covered the entries, and how many of the errors and warnings that the log took they gave, listed or counted as
 * dropped. A report that lists entries through a sequence number leaves out the errors and warnings that the log
 * evicted before it, so those stay unreported until a report counts them.
 */
export interface ReportMark extends IssueCounts {
  readonly seq: number
}

/** The errors and warnings of a log that no report gave. */
export interface UnreportedIssues {
  /** Those that the log holds after the mark, oldest first. */
  readonly entries: GodotLogEntry[]
  /** How many more the log took and no longer holds. */
  readonly dropped: IssueCounts
}

/** Host-wide log sequence; every run of one controller draws from it, so cursors order entries across runs. */
export class LogSequence {
  private last = 0

  /**
   * Issue the next sequence number.
   * @returns the number, starting at 1.
   */
  next(): number {
    this.last += 1
    return this.last
  }
}

/** One page of entries read after a cursor. */
export interface LogPage {
  /** Matching entries, oldest first. */
  readonly entries: readonly GodotLogEntry[]
  /** Cursor for the next read: the last returned entry when the page is full, else the newest examined entry. */
  readonly next: number
  /** Whether entries after the cursor were evicted before this read. */
  readonly missed: boolean
}

/** Fixed-capacity ring of one run's entries; the oldest entry is evicted first. */
export class LogRing {
  private readonly slots: Array<GodotLogEntry | undefined>
  private head = 0
  private size = 0
  private evictedThrough = 0
  private errors = 0
  private warnings = 0

  /**
   * @param capacity - maximum retained entries, at least 1.
   */
  constructor(readonly capacity: number) {
    this.slots = new Array<GodotLogEntry | undefined>(capacity)
  }

  /** Sequence number of the newest retained entry, or of the newest evicted one when the ring is empty. */
  get lastSeq(): number {
    return this.size === 0 ? this.evictedThrough : (this.at(this.size - 1)).seq
  }

  /** The errors and warnings among every entry that the ring took, the evicted ones included. */
  get issues(): IssueCounts {
    return { errors: this.errors, warnings: this.warnings }
  }

  /**
   * Append an entry with a sequence number above every retained one.
   * @param entry - entry to retain.
   */
  push(entry: GodotLogEntry): void {
    if (isErrorEntry(entry)) this.errors += 1
    else if (entry.level === 'warning') this.warnings += 1
    if (this.size < this.capacity) {
      this.slots[(this.head + this.size) % this.capacity] = entry
      this.size += 1
      return
    }
    this.evictedThrough = this.at(0).seq
    this.slots[this.head] = entry
    this.head = (this.head + 1) % this.capacity
  }

  /**
   * Read entries after a cursor.
   * @param after - cursor; entries with a greater sequence number are read.
   * @param limit - maximum entries returned.
   * @param matches - optional filter.
   * @returns the page.
   */
  after(after: number, limit: number, matches: (entry: GodotLogEntry) => boolean = () => true): LogPage {
    const entries: GodotLogEntry[] = []
    let next = after
    for (let index = 0; index < this.size; index += 1) {
      const entry = this.at(index)
      if (entry.seq <= after) continue
      if (entries.length === limit) break
      next = entry.seq
      if (matches(entry)) entries.push(entry)
    }
    return { entries, next, missed: after < this.evictedThrough }
  }

  /**
   * Read the newest entries after a cursor, skipping older ones when more are available.
   * @param after - cursor.
   * @param count - maximum entries.
   * @returns up to `count` entries with a greater sequence number, oldest first.
   */
  newestAfter(after: number, count: number): GodotLogEntry[] {
    const entries: GodotLogEntry[] = []
    for (let index = this.size - 1; index >= 0 && entries.length < count; index -= 1) {
      const entry = this.at(index)
      if (entry.seq <= after) break
      entries.push(entry)
    }
    return entries.reverse()
  }

  /**
   * Read the newest entries.
   * @param count - maximum entries.
   * @returns up to `count` entries, oldest first.
   */
  last(count: number): GodotLogEntry[] {
    const entries: GodotLogEntry[] = []
    for (let index = Math.max(0, this.size - count); index < this.size; index += 1) entries.push(this.at(index))
    return entries
  }

  /**
   * Read every retained entry matching a filter.
   * @param matches - filter.
   * @returns matching entries, oldest first.
   */
  filter(matches: (entry: GodotLogEntry) => boolean): GodotLogEntry[] {
    return this.last(this.size).filter(matches)
  }

  /**
   * The errors and warnings that no report gave: those that the ring holds after a mark, and how many more it took and
   * no longer holds.
   * @param mark - a mark of this ring, or one of no errors and warnings whose sequence number comes before every entry
   *   of the ring.
   * @returns the held entries and the count of the dropped ones.
   */
  unreported(mark: ReportMark): UnreportedIssues {
    const entries = this.filter(entry => entry.seq > mark.seq && (isErrorEntry(entry) || entry.level === 'warning'))
    const held = countIssues(entries)
    return {
      entries,
      dropped: { errors: this.errors - mark.errors - held.errors, warnings: this.warnings - mark.warnings - held.warnings },
    }
  }

  /**
   * The mark of a report that listed the entries that the ring holds through a sequence number: the errors and
   * warnings among them after the mark count as given, and those that the ring evicted stay unreported.
   * @param mark - the mark before the report.
   * @param through - sequence number of the last listed entry; a number past the newest entry stands for it.
   * @returns the mark after the report; the same mark when `through` does not pass it.
   */
  listed(mark: ReportMark, through: number): ReportMark {
    const seq = Math.min(through, this.lastSeq)
    if (seq <= mark.seq) return mark
    const counts = countIssues(this.filter(entry => entry.seq > mark.seq && entry.seq <= seq))
    return { seq, errors: mark.errors + counts.errors, warnings: mark.warnings + counts.warnings }
  }

  /**
   * The mark of a report that gave every error and warning that the ring took: the ones it holds as entries, and the
   * others as a count.
   * @param mark - the mark before the report.
   * @returns the mark after it, at the newest entry.
   */
  reported(mark: ReportMark): ReportMark {
    return { seq: Math.max(mark.seq, this.lastSeq), errors: this.errors, warnings: this.warnings }
  }

  private at(index: number): GodotLogEntry {
    return this.slots[(this.head + index) % this.capacity] as GodotLogEntry
  }
}
