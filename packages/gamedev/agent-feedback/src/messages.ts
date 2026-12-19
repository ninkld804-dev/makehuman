/**
 * The failure messages a usage report carries beside its failure codes: the message a failed call's tool gave, without
 * terminal escape sequences and other control characters, without what identifies the user or could unlock an account
 * (`scrub.ts`), and at most {@link MAX_MESSAGE_CHARS} characters, keeping its start and its end.
 * @module @deepseek-ai/dsh-agent-feedback/src/messages
 */
import { stripVTControlCharacters } from 'node:util'
import { scrubFeedback, type UserTraces } from './scrub.ts'

/** The most characters of one failure message a report carries: the most the site keeps of one. */
export const MAX_MESSAGE_CHARS = 4000

/**
 * The most characters of a message that are scrubbed: a longer message keeps the first and the last half of these, each
 * cut where a line or a word ends, so that the cut leaves no part of a word, such as a secret, for the scrub to miss.
 */
const SCRUBBED_CHARS = 32_000

/** The most characters of a message that are read at all: a longer message keeps the first and the last half of these. */
const READ_CHARS = 4 * SCRUBBED_CHARS

/** What stands where a message was cut. */
const CUT = '\n…\n'

/** What the user's failure messages lose before a report carries them. */
export interface MessageScrub {
  /** The user's home folder and account name. */
  readonly traces: UserTraces
  /** Whether this computer's file system ignores the case of paths, as on macOS and Windows. */
  readonly ignoreCase: boolean
}

/** Whether a UTF-16 code unit is the first half of a surrogate pair. */
function highSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/**
 * The first `length` code units of a text, one fewer when the last would split a surrogate pair.
 * @param text - the text.
 * @param length - the most code units to keep.
 * @returns the start of the text.
 */
function start(text: string, length: number): string {
  return text.slice(0, highSurrogate(text.charCodeAt(length - 1)) ? length - 1 : length)
}

/**
 * The last `length` code units of a text, one fewer when the first would split a surrogate pair.
 * @param text - the text.
 * @param length - the most code units to keep.
 * @returns the end of the text.
 */
function end(text: string, length: number): string {
  const from = text.length - length
  return text.slice(highSurrogate(text.charCodeAt(from - 1)) ? from + 1 : from)
}

/**
 * A text of at most `limit` code units: the text itself, or its start and its end around {@link CUT}.
 * @param text - the text.
 * @param limit - the most code units, more than the length of {@link CUT}.
 * @param words - whether the start and the end also leave out the part of a word or line at their cut.
 * @returns the text, cut in the middle when it is longer.
 */
function ends(text: string, limit: number, words: boolean): string {
  if (text.length <= limit) return text
  const room = limit - CUT.length
  let head = start(text, Math.ceil(room / 2))
  let tail = end(text, Math.floor(room / 2))
  if (words) {
    head = head.replace(/\S*$/u, '')
    tail = tail.replace(/^\S*/u, '')
  }
  return `${head}${CUT}${tail}`
}

/**
 * The text without terminal escape sequences, with each line break as `\n`, each tab as a space, and without the other
 * control characters.
 * @param text - the text.
 * @returns the plain text.
 */
function plain(text: string): string {
  let kept = ''
  for (const character of stripVTControlCharacters(text).replace(/\r\n?/gu, '\n')) {
    const code = character.codePointAt(0) as number
    if (character === '\n') kept += character
    else if (character === '\t') kept += ' '
    else if (code >= 0x20 && (code < 0x7f || code > 0x9f)) kept += character
  }
  return kept
}

/**
 * A failed call's message as a usage report carries it.
 * @param text - the message the call's tool gave.
 * @param scrub - the user's traces on this computer, which the message loses.
 * @returns the message without escape sequences, control characters, trailing spaces, blank lines beyond one in a row,
 *   and the user's traces and secrets, at most {@link MAX_MESSAGE_CHARS} characters; undefined when nothing is left.
 */
export function failureMessage(text: string, scrub: MessageScrub): string | undefined {
  const scrubbed = scrubFeedback(ends(plain(ends(text, READ_CHARS, false)), SCRUBBED_CHARS, true), scrub.traces, scrub.ignoreCase)
  const lines = scrubbed.split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/gu, '\n\n').trim()
  return lines === '' ? undefined : ends(lines, MAX_MESSAGE_CHARS, false)
}
