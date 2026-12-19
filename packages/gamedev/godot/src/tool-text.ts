/**
 * The text of the Godot tools' results: log entries and the closing report of new errors and warnings, printed lines,
 * the outcome of a step, an input, and a start wait, and the text and image blocks of a result.
 */
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { IssueCounts } from './logs.ts'
import type { CapturedScreenshot, ImageValue, ScreenshotValue } from './tool-parts.ts'
import type { GodotLogEntry } from './types.ts'

/** Most characters of text in one tool result. */
export const TEXT_BUDGET = 6000

/** Longest log message quoted in a result. */
export const MESSAGE_CHARS = 500

/** A log entry as tools report it. */
export interface ToolLogEntry {
  readonly seq: number
  readonly source: string
  readonly level: string
  readonly message: string
  readonly file?: string
  readonly line?: number
  readonly function?: string
}

/** An error or warning as a result reports it: the entry, how often it was logged, and where it points in the project. */
export interface ReportedLogEntry extends ToolLogEntry {
  /** How many equal entries were logged, when more than one. */
  readonly count?: number
  /** The line of the project script that the entry names, as the file holds it. */
  readonly lineText?: string
  /** The project script that called the engine or add-on code that logged the entry, as `file:line (function)`. */
  readonly caller?: string
  /** The step of a `godot_play` call that first logged the entry. */
  readonly step?: number
  /** The step that last logged it, when later than `step`. */
  readonly lastStep?: number
}

/**
 * The closing report of a result: the errors and warnings logged since the Session's previous Godot call, first those
 * of the games that restarts replaced, with how many of them a full log discarded before a result listed them; or that
 * none were while a game runs.
 */
export interface Digest {
  /**
   * The new errors and warnings that the games which restarts replaced logged, equal entries counted once; absent when
   * there are none.
   */
  newErrorsBeforeRestart?: ReportedLogEntry[]
  /** How many more of them the report leaves out. */
  moreNewErrorsBeforeRestart?: number
  /** How many new errors and warnings the full logs of those games discarded; absent when none. */
  droppedBeforeRestart?: IssueCounts
  /** The new errors and warnings of the current game, equal entries counted once; absent when none are new. */
  newErrors?: ReportedLogEntry[]
  /** How many more new errors and warnings the report leaves out. */
  moreNewErrors?: number
  /** How many new errors and warnings the current game's full log discarded before a result listed them; absent when none. */
  dropped?: IssueCounts
  /** Whether the result says that nothing new was logged: true only when none are new or discarded and a game runs. */
  clean?: boolean
}

/** Most lines that a `godot_eval` result quotes of what its code printed. */
export const PRINTED_LINES = 20

/** Most characters of the lines that a `godot_eval` result quotes of what its code printed. */
export const PRINTED_CHARS = 1500

/**
 * Text cut to a length.
 * @param text - the text.
 * @param limit - most characters.
 * @returns the text, or its start and an ellipsis.
 */
export function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/**
 * Report a log entry compactly.
 * @param entry - stored entry.
 * @returns the entry without run id, time, and backtrace, with its message shortened.
 */
export function toolLogEntry(entry: GodotLogEntry): ToolLogEntry {
  return {
    seq: entry.seq,
    source: entry.source,
    level: entry.level,
    message: clip(entry.message, MESSAGE_CHARS),
    ...entry.file === undefined ? {} : { file: entry.file },
    ...entry.line === undefined ? {} : { line: entry.line },
    ...entry.function === undefined ? {} : { function: entry.function },
  }
}

/**
 * Format a log entry.
 * @param entry - reported entry.
 * @returns `[level] file:line (function): message`, naming the source when it is not the game and the count of equal
 *   entries, after the step that logged it, if any; then, on lines of their own, the source line it names as
 *   `    line: text`, and the project script that called it as `    called from file:line (function)`.
 */
export function formatLogEntry(entry: ReportedLogEntry): string {
  const step = entry.step === undefined ? '' : entry.lastStep === undefined ? `step ${entry.step} ` : `steps ${entry.step} to ${entry.lastStep} `
  const source = entry.source === 'game' ? '' : `, ${entry.source}`
  const count = entry.count === undefined ? '' : `, ${entry.count} times`
  const line = entry.line === undefined ? '' : `:${entry.line}`
  const fn = entry.function === undefined ? '' : ` (${entry.function})`
  const location = entry.file === undefined ? '' : `${entry.file}${line}${fn}: `
  const lineText = entry.lineText === undefined || entry.line === undefined ? '' : `\n    ${entry.line}: ${entry.lineText}`
  const caller = entry.caller === undefined ? '' : `\n    called from ${entry.caller}`
  return `${step}[${entry.level}${source}${count}] ${location}${entry.message}${lineText}${caller}`
}

/**
 * Format the closing report of a result.
 * @param digest - report fields.
 * @returns the new errors and warnings of the games that restarts replaced and of the current game, each list followed by
 *   how many of its entries a full log discarded, `No new errors or warnings.` when the report says that none are new,
 *   or an empty string.
 */
export function formatDigest(digest: Digest): string {
  const lines = [
    ...digest.newErrorsBeforeRestart === undefined ? [] : [
      'New errors and warnings that the game logged before it restarted:',
      ...digest.newErrorsBeforeRestart.map(formatLogEntry),
      ...digest.moreNewErrorsBeforeRestart === undefined ? [] : [`… and ${digest.moreNewErrorsBeforeRestart} more.`],
    ],
    ...digest.droppedBeforeRestart === undefined
      ? []
      : [`Before the restart, the log was full and discarded ${describeIssueCounts(digest.droppedBeforeRestart)} that no result listed.`],
    ...digest.newErrors === undefined ? [] : [
      'New errors and warnings since your last Godot call:',
      ...digest.newErrors.map(formatLogEntry),
      ...digest.moreNewErrors === undefined ? [] : [`… and ${digest.moreNewErrors} more; read them with godot_logs.`],
    ],
    ...digest.dropped === undefined
      ? []
      : [`The log was full and discarded ${describeIssueCounts(digest.dropped)} that no result listed; godot_logs shows the entries it still holds.`],
  ]
  if (lines.length === 0) return digest.clean === true ? 'No new errors or warnings.' : ''
  return lines.join('\n')
}

/** A number of errors and warnings in words, such as `2 errors and 1 warning`; a count of 0 is left out. */
function describeIssueCounts(counts: IssueCounts): string {
  return [
    ...counts.errors === 0 ? [] : [`${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}`],
    ...counts.warnings === 0 ? [] : [`${counts.warnings} ${counts.warnings === 1 ? 'warning' : 'warnings'}`],
  ].join(' and ')
}

/**
 * The sentence that says how code failed in the game.
 * @param message - the game's message, such as `the code stopped at an error:` and the errors by line of the code.
 * @returns the message as a sentence about the code.
 */
export function describeCodeError(message: string): string {
  return message.startsWith('the code ') ? `The code ${message.slice('the code '.length)}` : `The code stopped at an error: ${message}`
}

/**
 * Format the errors and warnings of a game's start.
 * @param issues - the listed entries.
 * @param more - how many more groups of equal entries there are.
 * @param discarded - whether the full log discarded errors or warnings that the list lacks, which the closing report
 *   counts.
 * @returns the list; for an empty one, the sentence that says none were logged, or nothing when the log discarded some.
 */
export function formatStartupIssues(issues: readonly ReportedLogEntry[], more: number, discarded = false): string {
  if (issues.length === 0) return discarded ? '' : 'No errors or warnings were logged while importing and starting.'
  const rest = more > 0 ? `\n… and ${more} more; read them with godot_logs.` : ''
  return `Errors and warnings logged while importing and starting:\n${issues.map(formatLogEntry).join('\n')}${rest}`
}

/**
 * Format the lines that code printed, as a section of a result.
 * @param printed - the lines and how many were left out.
 * @returns `Printed:` and the lines, or an empty string when nothing was printed.
 */
export function formatPrinted(printed: { readonly printed?: readonly string[]; readonly morePrinted?: number }): string {
  if (printed.printed === undefined) return ''
  const more = printed.morePrinted === undefined ? '' : `\n… and ${printed.morePrinted} more lines; read them with godot_logs.`
  return `Printed:\n${printed.printed.join('\n')}${more}`
}

/** Join text sections and keep them within a budget. */
function finishText(budget: number, sections: readonly string[]): string {
  const text = sections.filter(section => section !== '').join('\n\n')
  return text.length > budget ? `${text.slice(0, budget - 30)}\n… (output shortened)` : text
}

/**
 * A result of text alone.
 * @param sections - the result's sections; empty ones are left out.
 * @returns the text block: the sections joined by blank lines, shortened past `TEXT_BUDGET` characters.
 */
export function textResult(...sections: string[]): ContentBlock[] {
  return textResultWithin(TEXT_BUDGET, ...sections)
}

/**
 * A result of text alone, within a budget of its own.
 * @param budget - most characters of the text.
 * @param sections - the result's sections; empty ones are left out.
 * @returns the text block: the sections joined by blank lines, shortened past `budget` characters.
 */
export function textResultWithin(budget: number, ...sections: string[]): ContentBlock[] {
  return [{ type: 'text', text: finishText(budget, sections) }]
}

/**
 * The image block of a screenshot in a result value.
 * @param shot - the screenshot.
 * @returns the block that shows its image.
 */
export function screenshotBlocks(shot: ScreenshotValue): ContentBlock[] {
  return imageBlocks(shot.image)
}

/**
 * The image block of a stored image.
 * @param image - the image the attachment store keeps.
 * @returns the block that shows it to the model.
 */
export function imageBlocks(image: ImageValue): ContentBlock[] {
  // The value holds the reference that the attachment store returned, so its id is a stored attachment id.
  return [{ type: 'image', attachment: { ...image, attachmentId: brandString<AttachmentId>(image.attachmentId) } }]
}

/**
 * Read a point a call gives as [x, y, z].
 * @param value - the call's list.
 * @param name - the parameter, for the error.
 * @returns the point.
 * @throws when the list is not three finite numbers.
 */
export function point(value: readonly number[], name: string): readonly [number, number, number] {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new Error(`${name} must be [x, y, z], three numbers.`)
  return [value[0] as number, value[1] as number, value[2] as number]
}

/**
 * A number as a result writes it.
 * @param value - the number.
 * @returns a whole number as it is, and another with two decimals.
 */
export function numberText(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

/**
 * A file size as a result writes it.
 * @param bytes - the size.
 * @returns whole kilobytes, at least 1, below a megabyte, and megabytes with one decimal from there.
 */
export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * The line of a result that describes a screenshot: its size and the part of the game window it shows.
 * @param shot - the screenshot.
 * @returns the line.
 */
export function describeScreenshot(shot: CapturedScreenshot): string {
  const paused = shot.paused ? ' (paused)' : ''
  if (shot.x !== undefined && shot.y !== undefined && shot.regionWidth !== undefined && shot.regionHeight !== undefined) {
    return `Screenshot at frame ${shot.frame}${paused}: ${shot.width}x${shot.height} px showing the ${shot.regionWidth}x${shot.regionHeight} px region at (${shot.x}, ${shot.y}) of a ${shot.windowWidth}x${shot.windowHeight} px game window. Mouse coordinates for godot_input are pixels of this image, which map into that region.`
  }
  const smaller = shot.width < shot.windowWidth ? ' To see detail at the window\'s own pixels, pass region.' : ''
  return `Screenshot at frame ${shot.frame}${paused}: ${shot.width}x${shot.height} px of a ${shot.windowWidth}x${shot.windowHeight} px game window. Mouse coordinates for godot_input are pixels of this image.${smaller}`
}

/** The screenshot fields of a result that may end with a screenshot. */
export interface ScreenshotOutcome {
  readonly screenshot?: ScreenshotValue
  readonly screenshotError?: string
}

/**
 * What a step of game time did.
 * @param step - the frames it ran and how it ended.
 * @returns the sentence.
 */
export function describeStep(step: { readonly frames?: number; readonly endedEarly?: boolean; readonly timedOut?: boolean }): string {
  if (step.frames === undefined) return ''
  if (step.endedEarly === true) return `Ran ${step.frames} frames before a pause, a resume, or a newer step ended the step. `
  if (step.timedOut === true) return `Ran ${step.frames} frames before the step reached its real-time limit. `
  return `Ran ${step.frames} frames. `
}

/** The completion facts of an input sequence, as `godot_input` returns them. */
interface InputOutcome {
  readonly events: number
  readonly frames: number
  readonly seconds: number
  readonly frame: number
  readonly timedOut: boolean
}

/**
 * What the input of a call did.
 * @param input - the events sent and how the game took them.
 * @returns the sentence.
 */
export function describeInput(input: InputOutcome): string {
  const span = `over ${input.frames} frames (${input.seconds.toFixed(2)} s)`
  return input.timedOut
    ? `The input ended at its real-time limit after ${input.events} of its events, ${span}; the keys and buttons it held were released, and the game is at frame ${input.frame}.`
    : `Sent ${input.events} events ${span}; the game is at frame ${input.frame}.`
}

/** The game time a `godot_run` call let pass after the start; paused when the game was paused, so none passed. */
export interface StartWait {
  readonly frames: number
  readonly seconds: number
  readonly timedOut: boolean
  readonly paused: boolean
}

/**
 * The sentence of a `godot_run` result about the game time it let pass after the start.
 * @param waited - the wait, or undefined when the call asked for none.
 * @returns the sentence, or nothing without a wait.
 */
export function describeStartWait(waited: StartWait | undefined): string {
  if (waited === undefined) return ''
  if (waited.paused) return 'The game is paused, so no game time passed for wait; resume it with godot_control.'
  if (waited.timedOut) return `The wait ended at its real-time limit after ${waited.seconds.toFixed(2)} s of game time (${waited.frames} frames).`
  return `Waited ${waited.frames} frames (${waited.seconds.toFixed(2)} s of game time).`
}

/**
 * The text of a call that acted and then showed the game.
 * @param outcome - what the call did and the screenshot it took.
 * @param action - what the call did, as the result names it.
 * @returns the result's text.
 */
export function describeOutcome(outcome: ScreenshotOutcome, action: string): string {
  if (outcome.screenshot !== undefined) return describeScreenshot(outcome.screenshot)
  return outcome.screenshotError === undefined ? '' : `The screenshot after ${action} failed: ${outcome.screenshotError}`
}
