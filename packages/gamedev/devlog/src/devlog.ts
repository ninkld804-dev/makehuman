/**
 * The game's devlog: the `devlog/` folder of a game project, whose `DEVLOG.md` holds the substantive changes to the game
 * under the date each was added, oldest first, so the user can make devlogs from it later, beside the entries' videos in
 * `videos/` and images in `images/`. Adding an entry appends it under a `## YYYY-MM-DD` heading of the computer's local
 * date, which the entry shares with the entries added earlier that day, and never rewrites what the file holds. The
 * entry's videos move into `videos/` and its images are copied into `images/`, each named after the date and the entry's
 * title, and the entry links them. The folder is self-contained, so its links work wherever it is copied; an empty
 * `.gdignore` keeps Godot from importing it, so its files never become part of the game or its exports, and a
 * `.gitattributes` merges `DEVLOG.md` by union, so the entries that two branches add, such as those of Sessions in
 * parallel worktrees, merge without a conflict. Each name is taken only while no other file has it, a file already in
 * its folder stays where it is, and an entry that fails while it is written puts back the files it moved and removes the
 * copies it made. One {@link Devlog} adds the entries of each project one at a time, so parallel calls keep every entry
 * whole.
 * @module @deepseek-ai/dsh-devlog/src/devlog
 */
import { constants } from 'node:fs'
import { appendFile, copyFile, link, lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, relative, resolve, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { insideFolder, isNetworkShare } from './paths.ts'

/** The devlog's folder in the project folder. */
export const DEVLOG_FOLDER = 'devlog'

/** The devlog's file, in {@link DEVLOG_FOLDER}. */
export const DEVLOG_FILE = 'DEVLOG.md'

/** The folder of the entries' videos, in {@link DEVLOG_FOLDER}. */
export const VIDEOS_FOLDER = 'videos'

/** The folder of the entries' images, in {@link DEVLOG_FOLDER}. */
export const IMAGES_FOLDER = 'images'

/** What the devlog folder's `.gitattributes` holds: `DEVLOG.md` merges by union, keeping the entries of both sides. */
export const DEVLOG_GITATTRIBUTES = '# The entries that two branches add to the devlog merge without a conflict.\nDEVLOG.md merge=union\n'

/** Extensions of the video files an entry keeps. */
export const VIDEO_EXTENSIONS: readonly string[] = ['.mp4', '.webm', '.mov']

/** Extensions of the image files an entry keeps. */
export const IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp', '.gif']

/** Longest title, in characters. */
export const MAX_TITLE_CHARS = 100

/** Longest part of a file name taken from the title. */
const MAX_SLUG = 48

/** What a new `DEVLOG.md` starts with, before its first date heading. */
export const DEVLOG_HEADER = '# Devlog\n\n'
  + 'The substantive changes to this game, under the date each was made, oldest first, for making devlogs. Each entry\'s '
  + `videos are in ${VIDEOS_FOLDER}/ and its images in ${IMAGES_FOLDER}/ beside this file, named after the entry's date and title.\n`

/** Error codes of the devlog's expected failures. */
export const DEVLOG_ERROR = {
  /** A title or details that the devlog does not take. */
  argument: 'DEVLOG_ARGUMENT',
  /** The project folder is missing or is not a folder. */
  project: 'DEVLOG_PROJECT',
  /** A media file that is missing, not a file, or not a video or image. */
  media: 'DEVLOG_MEDIA',
  /** A media file, or the devlog's own folder, outside the project folder. */
  outside: 'DEVLOG_OUTSIDE_PROJECT',
  /** `devlog/DEVLOG.md` is something other than a file. */
  file: 'DEVLOG_FILE',
} as const

/** Error codes of a file system that has no hard links. */
const NO_HARD_LINKS: ReadonlySet<string> = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK'])

/** Limits of one entry. */
export interface DevlogLimits {
  /** Most videos and images one entry keeps. */
  readonly maxMedia: number
  /** Longest details text, in characters. */
  readonly maxDetailsChars: number
}

/** One entry as a call asks for it. */
export interface DevlogEntryRequest {
  /** The change in a few words. */
  readonly title: string
  /** What changed and why, as Markdown. */
  readonly details: string
  /** Videos and images that show the change: absolute paths, or paths relative to the project folder. */
  readonly media: readonly string[]
}

/** What a media file is. */
export type MediaKind = 'video' | 'image'

/** How a media file reached its folder. */
export type MediaAction = 'moved' | 'copied' | 'kept'

/** One video or image of an added entry. */
export interface FiledMedia {
  /** Where the file is now: a `/`-separated path in the project folder. */
  readonly path: string
  /** Where the call named it: a `/`-separated path in the project folder; for a kept file, the same as `path`. */
  readonly from: string
  /** Whether the file moved, was copied, or was in its folder already. */
  readonly action: MediaAction
}

/** An added entry. */
export interface AddedEntry {
  /** Absolute path of the project folder, all symbolic links resolved. */
  readonly project: string
  /** The date the entry is under, as YYYY-MM-DD. */
  readonly date: string
  /** The entry's title, as written. */
  readonly title: string
  /** The entry's videos and images, in the order the call named them. */
  readonly media: readonly FiledMedia[]
}

/** One media file before it is filed. */
interface MediaSource {
  /** Absolute path, all symbolic links resolved. */
  readonly real: string
  /** `/`-separated path in the project folder. */
  readonly inside: string
  readonly kind: MediaKind
  /** Lowercase extension with its dot. */
  readonly extension: string
}

/** A filed file and how to undo its filing. */
interface Filed {
  readonly source: MediaSource
  readonly destination: string
  readonly action: MediaAction
}

function fail(message: string, code: string): never {
  throw new HarnessError(message, code)
}

/**
 * Whether an error is a missing path.
 * @param error - the file system's error.
 * @returns true for ENOENT and ENOTDIR.
 */
export function missing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * The computer's local date.
 * @param now - the time.
 * @returns the date as YYYY-MM-DD.
 */
export function localDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * The part of a media file's name that comes from the entry's title: lowercase letters and digits of any script, joined
 * by hyphens.
 * @param title - the entry's title.
 * @returns the name part, such as `double-jump`; `change` for a title without a letter or digit.
 */
export function titleSlug(title: string): string {
  // Marks stay, so that a letter written with one, such as a kana with its voicing mark, keeps its meaning.
  const slug = title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/gu, '')
  // The first code points, so a letter outside the Basic Multilingual Plane is never cut in half.
  let cut = ''
  let count = 0
  for (const character of slug) {
    if (count === MAX_SLUG) break
    cut += character
    count += 1
  }
  return cut.replace(/-+$/u, '') || 'change'
}

/**
 * A title as one heading line: without line breaks, control characters, or leading `#`.
 * @param title - the title a call gives.
 * @returns the title.
 * @throws {HarnessError} `DEVLOG_ARGUMENT` for an empty or overlong title.
 */
export function checkedTitle(title: string): string {
  const line = title.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/^#+\s*/u, '')
  if (line === '') fail('title must name the change in a few words, such as "Double jump and coyote time".', DEVLOG_ERROR.argument)
  if (line.length > MAX_TITLE_CHARS) {
    fail(`title must be at most ${String(MAX_TITLE_CHARS)} characters; name the change in a few words and put the rest in details.`, DEVLOG_ERROR.argument)
  }
  return line
}

/** A line that opens a fenced code block: a backtick fence whose info string holds no backtick, or a tilde fence. */
const OPENING_FENCE = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/u

/** A line that can close a fenced code block: the fence alone, followed only by spaces or tabs. */
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u

/**
 * The fence with which a line opens a fenced code block.
 * @param line - a line outside fenced code.
 * @returns the fence, or undefined for a line that opens no block.
 */
function openingFence(line: string): string | undefined {
  const opening = OPENING_FENCE.exec(line)
  return opening?.[1] ?? opening?.[2]
}

/**
 * Whether a line closes the fenced code block that a fence opened: a fence of the same character, at least as long.
 * @param fence - the opening fence.
 * @param line - a line inside the block.
 * @returns whether the block ends at the line.
 */
function closesFence(fence: string, line: string): boolean {
  const closing = CLOSING_FENCE.exec(line)?.[1]
  return closing !== undefined && closing[0] === fence[0] && closing.length >= fence.length
}

/**
 * Markdown text's fenced code blocks as CommonMark reads them: a block opens at a line of three or more backticks or
 * tildes after up to three spaces, unless a backtick fence's info string holds a backtick, as a line that starts with
 * inline code does, and closes at a line of the same character, at least as many, with nothing after them but spaces
 * or tabs, or else at the end of the text.
 * @param text - the text.
 * @returns the lines outside the blocks, in order, and the opening fence of a block still open at the end, which would
 * take in any text appended after it.
 */
function fencedCode(text: string): { readonly outside: string[]; readonly open: string | undefined } {
  const outside: string[] = []
  let open: string | undefined
  for (const line of text.split(/\r?\n/u)) {
    if (open === undefined) {
      open = openingFence(line)
      if (open === undefined) outside.push(line)
    } else if (closesFence(open, line)) {
      open = undefined
    }
  }
  return { outside, open }
}

/** An HTML block that CommonMark ends only at a line that holds its end marker, past any number of blank lines. */
interface RawHtmlBlock {
  /** Its first line, after up to three spaces, which also starts it right under a paragraph's line. */
  readonly start: RegExp
  /** What ends it anywhere in a line, its first line included. */
  readonly end: RegExp
  /**
   * The end marker that a message names.
   * @param start - the match of the block's first line.
   * @returns the marker.
   */
  readonly marker: (start: RegExpExecArray) => string
}

/** CommonMark's HTML blocks of kinds 1 to 5, in its order; the blocks of kinds 6 and 7 end at a blank line. */
const RAW_HTML_BLOCKS: readonly RawHtmlBlock[] = [
  {
    start: /^ {0,3}<(pre|script|style|textarea)(?:[ \t>]|$)/iu,
    end: /<\/(?:pre|script|style|textarea)>/iu,
    marker: start => `</${(start[1] ?? '').toLowerCase()}>`,
  },
  { start: /^ {0,3}<!--/u, end: /-->/u, marker: () => '-->' },
  { start: /^ {0,3}<\?/u, end: /\?>/u, marker: () => '?>' },
  { start: /^ {0,3}<![A-Za-z]/u, end: />/u, marker: () => '>' },
  { start: /^ {0,3}<!\[CDATA\[/u, end: /\]\]>/u, marker: () => ']]>' },
]

/**
 * The HTML block of kinds 1 to 5 that a line starts.
 * @param line - a line outside fenced code and HTML blocks.
 * @returns what ends the block and the end marker that a message names, or undefined for a line that starts none.
 */
function rawHtmlBlock(line: string): { readonly end: RegExp; readonly marker: string } | undefined {
  for (const block of RAW_HTML_BLOCKS) {
    const start = block.start.exec(line)
    if (start !== null) return { end: block.end, marker: block.marker(start) }
  }
  return undefined
}

/** A line of only spaces or tabs. */
const BLANK_LINE = /^[ \t]*$/u

/** A line of `=` or `-` after its indentation, which underlines a paragraph right above it as a level 1 or 2 heading. */
const UNDERLINE = /^( *)(?:=+|-+)[ \t]*$/u

/** A thematic break: three or more `*`, `-`, or `_`, with spaces or tabs between them. */
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/u

/** A heading of levels 1 to 6 that starts with `#`. */
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/u

/** A line indented by four spaces or a tab, which is indented code unless it continues a paragraph. */
const INDENTED_CODE = /^(?: {4}| {0,3}\t)/u

/** A list item's marker after its indentation, with the number of an ordered item. */
const LIST_MARKER = /^ {0,3}(?:[-+*]|(\d{1,9})[.)])(?=[ \t]|$)/u

/** A block quote's marker, with the space after it. */
const BLOCK_QUOTE = /^ {0,3}> ?/u

/** The first line of a list item. */
interface ListItem {
  /** The column of the item's text. */
  readonly column: number
  /** Whether the line holds only the marker. */
  readonly empty: boolean
  /** The number of an ordered item. */
  readonly number: number | undefined
}

/**
 * The list item that a line starts.
 * @param line - the line.
 * @returns the item, or undefined for a line that starts none.
 */
function listItem(line: string): ListItem | undefined {
  const marker = LIST_MARKER.exec(line)
  if (marker === null) return undefined
  const rest = line.slice(marker[0].length)
  const spaces = /^ */u.exec(rest)?.[0].length ?? 0
  const empty = BLANK_LINE.test(rest)
  // After five or more spaces the text is indented code, and its column is one space past the marker, as for an
  // empty item.
  const column = marker[0].length + (spaces >= 1 && spaces <= 4 && !empty ? spaces : 1)
  return { column, empty, number: marker[1] === undefined ? undefined : Number(marker[1]) }
}

/**
 * The column from which a line of `=` or `-` underlines the paragraph that a line starts, through the list items and
 * block quotes that the line opens.
 * @param line - the line, outside fenced code and HTML blocks.
 * @param column - the column of the line's first character.
 * @returns the column; Infinity for a paragraph in a block quote, which only a quoted line underlines; undefined for a
 * line that starts no paragraph.
 */
function paragraphColumn(line: string, column: number): number | undefined {
  if (BLANK_LINE.test(line) || INDENTED_CODE.test(line) || THEMATIC_BREAK.test(line) || ATX_HEADING.test(line)) return undefined
  if (openingFence(line) !== undefined || rawHtmlBlock(line) !== undefined) return undefined
  const quote = BLOCK_QUOTE.exec(line)
  if (quote !== null) return paragraphColumn(line.slice(quote[0].length), Number.POSITIVE_INFINITY)
  const item = listItem(line)
  return item === undefined ? column : paragraphColumn(line.slice(item.column), column + item.column)
}

/** What CommonMark reads in details beyond the fenced code that {@link fencedCode} reads. */
interface DetailsBlocks {
  /** A line of `=` or `-` right under a paragraph makes the paragraph a level 1 or 2 heading. */
  readonly underlined: boolean
  /** The end marker of an HTML block still open at the end, which would take in any text appended after it. */
  readonly html: string | undefined
  /** The opening fence of a fenced code block still open at the end, as fences open and close beside HTML blocks. */
  readonly fence: string | undefined
}

/**
 * Details as CommonMark reads their blocks where they bear on the devlog around them: fenced code, which opens and
 * closes as {@link fencedCode} reads it but not inside an HTML block; the HTML blocks of kinds 1 to 5, inside which no
 * fence opens; and paragraphs, also those that the first line of a list item or block quote starts, which a line of `=`
 * or `-` right under them makes a heading when it is indented as far as their text, or up to three spaces more. Only a
 * line indented up to three spaces opens a code or HTML block, so the blocks of a list item's deeper lines, which end
 * with the item, are not read.
 * @param text - the details, with `\n` line breaks.
 * @returns what the details hold.
 */
function commonMarkBlocks(text: string): DetailsBlocks {
  let fence: string | undefined
  let html: { readonly end: RegExp; readonly marker: string } | undefined
  // The column from which a line of `=` or `-` underlines the open paragraph; undefined while no paragraph is open.
  let paragraph: number | undefined
  let underlined = false
  for (const line of text.split('\n')) {
    if (fence !== undefined) {
      if (closesFence(fence, line)) fence = undefined
      continue
    }
    if (html !== undefined) {
      if (html.end.test(line)) html = undefined
      continue
    }
    // A line of `---` that underlines a paragraph is no thematic break.
    const indent = UNDERLINE.exec(line)?.[1]?.length
    if (paragraph !== undefined && indent !== undefined && indent >= paragraph && indent - paragraph <= 3) {
      underlined = true
      paragraph = undefined
      continue
    }
    if (BLANK_LINE.test(line)) {
      paragraph = undefined
      continue
    }
    fence = openingFence(line)
    const block = fence === undefined ? rawHtmlBlock(line) : undefined
    if (block !== undefined && !block.end.test(line)) html = block
    const item = listItem(line)
    // A block quote interrupts a paragraph, and so does a list item with text that is a bullet or numbered from 1.
    if (paragraph === undefined || block !== undefined || fence !== undefined || BLOCK_QUOTE.test(line)
      || (item !== undefined && !item.empty && (item.number ?? 1) === 1) || THEMATIC_BREAK.test(line) || ATX_HEADING.test(line)) {
      paragraph = paragraphColumn(line, 0)
    }
  }
  return { underlined, html: html?.marker, fence }
}

/**
 * The lines of Markdown text outside fenced code blocks, which open and close as CommonMark reads them.
 * @param text - the text.
 * @returns its lines outside fences, in order.
 */
export function linesOutsideFences(text: string): string[] {
  return fencedCode(text).outside
}

/**
 * Details as the entry's body: line breaks made `\n`, the whole text trimmed.
 * @param details - the details a call gives.
 * @param maxChars - the longest details.
 * @returns the details.
 * @throws {HarnessError} `DEVLOG_ARGUMENT` for empty or overlong details; details with a heading of levels 1 to 3
 * outside fenced code, or with a line of `=` or `-` right under a paragraph, which makes the paragraph a level 1 or 2
 * heading, either of which would break the devlog's own headings; and details that leave a fenced code block or an HTML
 * block of CommonMark's kinds 1 to 5, such as `<!--`, open, which would take in the entries after them.
 */
export function checkedDetails(details: string, maxChars: number): string {
  const text = details.replace(/\r\n?/gu, '\n').trim()
  if (text === '') fail('details must say what changed and why, in a few short lines.', DEVLOG_ERROR.argument)
  if (text.length > maxChars) {
    fail(`details must be at most ${String(maxChars)} characters; keep the specifics worth telling and leave out the rest.`, DEVLOG_ERROR.argument)
  }
  const { outside, open } = fencedCode(text)
  if (outside.some(line => /^ {0,3}#{1,3}(?:[ \t]|$)/u.test(line))) {
    fail('details must not hold headings (lines starting with #, ##, or ###), which the devlog uses for its dates and titles; use short lines or bullets.', DEVLOG_ERROR.argument)
  }
  const blocks = commonMarkBlocks(text)
  if (blocks.underlined) {
    fail('details must not hold headings, which the devlog uses for its dates and titles: a line of only = or - right under text makes the text one; put a blank line between them, or use short lines or bullets.', DEVLOG_ERROR.argument)
  }
  // The devlog's own reading of fenced code, which appending the next entry relies on, and CommonMark's, which an HTML
  // block changes, must both end outside a code block.
  const fence = open ?? blocks.fence
  if (fence !== undefined) {
    fail(`details must close each code block they open: end it with a line of ${fence}, or the devlog's later entries would read as code.`, DEVLOG_ERROR.argument)
  }
  if (blocks.html !== undefined) {
    fail(`details must close each HTML block they open: end it with ${blocks.html}, or the devlog's later entries would read as HTML.`, DEVLOG_ERROR.argument)
  }
  return text
}

/**
 * A `/`-separated path as a Markdown link target, which `decodeURIComponent` turns back into the path.
 * @param path - the path.
 * @returns the target, with whitespace of any kind, parentheses, angle brackets, and percent signs percent-encoded as
 * their UTF-8 bytes.
 */
function linkTarget(path: string): string {
  return path.replace(/[\s()<>%]/gu, character => [...new TextEncoder().encode(character)]
    .map(byte => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join(''))
}

/**
 * One entry as `DEVLOG.md` holds it.
 * @param title - the checked title.
 * @param details - the checked details.
 * @param links - the entry's files, by their `/`-separated paths relative to the devlog folder.
 * @returns the entry's lines, each ending in `\n`.
 */
export function entryText(title: string, details: string, links: readonly string[]): string {
  const files = links.map(path => `${VIDEO_EXTENSIONS.includes(extname(path).toLowerCase()) ? 'Video' : 'Image'}: [${path}](${linkTarget(path)})`)
  return [`### ${title}`, details, ...files].join('\n\n') + '\n'
}

/** A heading of a day, `## YYYY-MM-DD`, with or without CommonMark's closing `#`s. */
const DATE_HEADING = /^ {0,3}##[ \t]+(\d{4}-\d{2}-\d{2})(?:[ \t]+#+)?[ \t]*$/u

/** A level 1 or 2 heading. */
const HIGHER_HEADING = /^ {0,3}#{1,2}(?:[ \t]|$)/u

/**
 * How a line of the devlog outside fenced code bears on the date of the entries after it, as both the writer and the
 * Create devlog dialog read it: a `## YYYY-MM-DD` heading starts that day, and any other level 1 or 2 heading ends the
 * day before it.
 * @param line - the line.
 * @returns undefined for a line that is no level 1 or 2 heading, which leaves the date as it is; else the date that the
 * heading starts, undefined for a heading that ends the day.
 */
export function dayHeading(line: string): { readonly date: string | undefined } | undefined {
  if (!HIGHER_HEADING.test(line)) return undefined
  return { date: DATE_HEADING.exec(line)?.[1] }
}

/**
 * The date of the devlog's last day: that of its last level 1 or 2 heading outside fenced code, when
 * {@link dayHeading} reads that heading as a day's.
 * @param text - the devlog's content.
 * @returns the date, or undefined when the text ends under no day's heading.
 */
export function lastDay(text: string): string | undefined {
  let day: string | undefined
  for (const line of linesOutsideFences(text)) {
    const heading = dayHeading(line)
    if (heading !== undefined) day = heading.date
  }
  return day
}

/**
 * What adding an entry appends to the devlog.
 * @param existing - the devlog's content; undefined while it does not exist.
 * @param date - the entry's date.
 * @param entry - the entry's lines.
 * @returns the text to append, or the whole content of a new or empty devlog, with the devlog's line breaks; it starts
 * with a line of the fence of a code block that the devlog leaves open at its end, which would otherwise take in the
 * entry.
 */
export function appendedText(existing: string | undefined, date: string, entry: string): string {
  if (existing === undefined || existing.trim() === '') return `${DEVLOG_HEADER}\n## ${date}\n\n${entry}`
  const lines = existing.replace(/\r\n/gu, '\n')
  const open = fencedCode(lines).open
  const close = open === undefined ? '' : `${lines.endsWith('\n') ? '' : '\n'}${open}\n`
  const before = `${lines}${close}`
  const gap = before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const text = `${close}${gap}${lastDay(lines) === date ? '' : `## ${date}\n\n`}${entry}`
  // A devlog written with Windows line breaks keeps them.
  return existing.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text
}

/**
 * The real path of a project folder.
 * @param project - absolute path of the folder.
 * @returns its real path.
 * @throws {HarnessError} `DEVLOG_PROJECT` when it is missing or not a folder.
 */
export async function projectFolder(project: string): Promise<string> {
  let real: string
  try {
    real = await realpath(project)
  } catch (error) {
    if (missing(error)) fail(`The project folder ${project} does not exist.`, DEVLOG_ERROR.project)
    throw error
  }
  if (!(await stat(real)).isDirectory()) fail(`${project} is not a folder; pass the game project's folder.`, DEVLOG_ERROR.project)
  return real
}

/**
 * Check one media file before anything is written.
 * @param project - the project folder's real path.
 * @param requested - the path a call names: absolute, or relative to the project folder.
 * @returns the file.
 * @throws {HarnessError} `DEVLOG_MEDIA` for a missing file, a folder, or a file that is not a video or image;
 * `DEVLOG_OUTSIDE_PROJECT` for a file outside the project folder.
 */
async function mediaSource(project: string, requested: string): Promise<MediaSource> {
  const named = requested.trim()
  if (isNetworkShare(named)) fail(`${requested} is a network path; pass a file in the project folder.`, DEVLOG_ERROR.outside)
  let real: string
  try {
    real = await realpath(resolve(project, named))
  } catch (error) {
    if (missing(error)) fail(`${requested} does not exist; pass the path that the tool which saved the file returned.`, DEVLOG_ERROR.media)
    throw error
  }
  const inside = insideFolder(project, real)
  if (inside === undefined || inside === '') {
    fail(`${requested} is outside the project folder ${project}; pass a file inside it, such as a video that godot_record saved.`, DEVLOG_ERROR.outside)
  }
  if (!(await stat(real)).isFile()) fail(`${requested} is not a file.`, DEVLOG_ERROR.media)
  const extension = extname(real).toLowerCase()
  const kind: MediaKind | undefined = VIDEO_EXTENSIONS.includes(extension) ? 'video' : IMAGE_EXTENSIONS.includes(extension) ? 'image' : undefined
  if (kind === undefined) {
    fail(`${requested} is neither a video (${VIDEO_EXTENSIONS.join(', ')}) nor an image (${IMAGE_EXTENSIONS.join(', ')}).`, DEVLOG_ERROR.media)
  }
  return { real, inside, kind, extension }
}

/**
 * A folder of the devlog, made when missing.
 * @param project - the project folder's real path.
 * @param path - the folder's `/`-separated path in the project folder.
 * @returns the folder's real path.
 * @throws {HarnessError} `DEVLOG_OUTSIDE_PROJECT` when the folder, through a symbolic link, lies outside the project.
 */
export async function devlogFolder(project: string, path: string): Promise<string> {
  const folder = join(project, ...path.split('/'))
  await mkdir(folder, { recursive: true })
  const real = await realpath(folder)
  if (insideFolder(project, real) === undefined) {
    fail(`${path}/ in the project folder leads outside it; move it away so the devlog can keep its files there.`, DEVLOG_ERROR.outside)
  }
  return real
}

/**
 * Write a file of the devlog folder's own unless the folder holds one by its name, which stays as it is.
 * @param folder - the devlog folder's real path.
 * @param name - the file's name.
 * @param content - what a new file holds.
 */
export async function markFolder(folder: string, name: string, content: string): Promise<void> {
  try {
    await writeFile(join(folder, name), content, { flag: 'wx' })
  } catch (error) {
    // A file there already, such as one an earlier entry wrote or the user changed, stays as it is.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/**
 * Copy a file to a name only while no other file has it.
 * @param source - the file.
 * @param destination - the name.
 * @returns false when another file has the name.
 */
async function copyExclusively(source: string, destination: string): Promise<boolean> {
  try {
    await copyFile(source, destination, constants.COPYFILE_EXCL)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    // A copy that failed part way leaves a partial file of this entry's own.
    await rm(destination, { force: true })
    throw error
  }
}

/**
 * Move a file to a name only while no other file has it: a hard link, or an exclusive copy on a file system without
 * hard links, after which the source goes.
 * @param source - the file.
 * @param destination - the name.
 * @returns `moved`; `copied` when the source cannot be removed and stays; false when another file has the name.
 */
async function moveExclusively(source: string, destination: string): Promise<'moved' | 'copied' | false> {
  try {
    await link(source, destination)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (code === 'EEXIST') return false
    if (!NO_HARD_LINKS.has(code)) throw error
    if (!(await copyExclusively(source, destination))) return false
  }
  try {
    await rm(source)
  } catch (_sourceHeld) {
    // EBUSY, EPERM, or EACCES, such as for a file another program holds open or one in a folder the user may not
    // change: the source stays, after a hard link as a second name of the same file, so the file counts as copied, and
    // an entry that fails removes only the new name.
    return 'copied'
  }
  return 'moved'
}

/**
 * Put a filed file back: a moved file returns to where it was unless another file has that path by then, which stays,
 * and a copy goes.
 * @param filed - the file.
 */
async function unfile(filed: Filed): Promise<void> {
  if (filed.action === 'copied') {
    await rm(filed.destination, { force: true })
  } else if (filed.action === 'moved') {
    await moveExclusively(filed.destination, filed.source.real)
  }
}

/**
 * File one media file under the entry's date and title: a file in its folder already stays; a video moves, or is
 * copied when its old name cannot be removed, and an image is copied, to the first free name.
 * @param project - the project folder's real path.
 * @param source - the file.
 * @param stem - the date and the title's slug.
 * @returns the filed file.
 */
async function fileMedia(project: string, source: MediaSource, stem: string): Promise<Filed> {
  const folder = `${DEVLOG_FOLDER}/${source.kind === 'video' ? VIDEOS_FOLDER : IMAGES_FOLDER}`
  if (source.inside.startsWith(`${folder}/`)) return { source, destination: source.real, action: 'kept' }
  const directory = await devlogFolder(project, folder)
  for (let number = 1; ; number++) {
    const destination = join(directory, `${stem}${number === 1 ? '' : `-${String(number)}`}${source.extension}`)
    // Videos are recordings of the game, which no game file uses; an image may be one of the game's own assets.
    const action = source.kind === 'video'
      ? await moveExclusively(source.real, destination)
      : await copyExclusively(source.real, destination) && 'copied'
    if (action !== false) return { source, destination, action }
  }
}

/**
 * Read the devlog's content.
 * @param path - `DEVLOG.md` in the devlog folder.
 * @returns its content, or undefined while it does not exist.
 * @throws {HarnessError} `DEVLOG_FILE` when it is a folder, a symbolic link, or another kind of file.
 */
async function readDevlog(path: string): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isFile()) {
      fail(`${DEVLOG_FOLDER}/${DEVLOG_FILE} in the project folder is not a file, so the devlog cannot be written there; move it away and add the entry again.`, DEVLOG_ERROR.file)
    }
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
  return await readFile(path, 'utf8')
}

/**
 * Write the devlog: create it with the text while it does not exist, else append the text.
 * @param path - `DEVLOG.md` in the devlog folder.
 * @param existing - its content as read; undefined while it did not exist.
 * @param text - what {@link appendedText} gave for that content.
 */
async function writeDevlog(path: string, existing: string | undefined, text: string): Promise<void> {
  if (existing === undefined) await writeFile(path, text, { flag: 'wx' })
  else if (existing.trim() === '') await writeFile(path, text)
  else await appendFile(path, text)
}

/** The devlogs of every project one plugin writes, each written by one entry at a time. */
export class Devlog {
  /** The last pending entry of each project, by the project folder's real path. */
  private readonly pending = new Map<string, Promise<void>>()

  /**
   * @param limits - the limits of one entry.
   */
  constructor(private readonly limits: DevlogLimits) {}

  /**
   * Add an entry to a project's devlog under the computer's local date, making the devlog folder with its `.gdignore`
   * and `.gitattributes` when it is missing. Nothing is written once `signal` aborts; an entry whose writing fails puts
   * back the files it moved and removes the copies it made.
   * @param project - absolute path of the project folder.
   * @param request - the entry.
   * @param signal - cancellation.
   * @returns the added entry.
   * @throws {HarnessError} with a {@link DEVLOG_ERROR} code for an entry the devlog does not take; the file system's
   * error when a file cannot be written; the signal's reason once it aborts.
   */
  async add(project: string, request: DevlogEntryRequest, signal: AbortSignal): Promise<AddedEntry> {
    const title = checkedTitle(request.title)
    const details = checkedDetails(request.details, this.limits.maxDetailsChars)
    const named = [...new Set(request.media.map(path => path.trim()))].filter(path => path !== '')
    if (named.length > this.limits.maxMedia) {
      fail(`Pass at most ${String(this.limits.maxMedia)} media files: the videos and images that show the change best.`, DEVLOG_ERROR.argument)
    }
    const real = await projectFolder(project)
    const sources: MediaSource[] = []
    for (const path of named) {
      const source = await mediaSource(real, path)
      if (!sources.some(other => other.real === source.real)) sources.push(source)
    }
    return await this.serialized(real, async () => {
      signal.throwIfAborted()
      const date = localDate(new Date())
      const folder = await devlogFolder(real, DEVLOG_FOLDER)
      await markFolder(folder, '.gdignore', '')
      await markFolder(folder, '.gitattributes', DEVLOG_GITATTRIBUTES)
      const path = join(folder, DEVLOG_FILE)
      const existing = await readDevlog(path)
      const filed: Filed[] = []
      try {
        for (const source of sources) filed.push(await fileMedia(real, source, `${date}-${titleSlug(title)}`))
        const media = filed.map((file): FiledMedia => ({
          path: insideFolder(real, file.destination) ?? file.destination, from: file.source.inside, action: file.action,
        }))
        const links = filed.map(file => relative(folder, file.destination).split(sep).join('/'))
        await writeDevlog(path, existing, appendedText(existing, date, entryText(title, details, links)))
        return { project: real, date, title, media }
      } catch (error) {
        // The entry's own failure is what the caller learns; a file that cannot be put back stays in devlog/.
        await Promise.allSettled(filed.map(file => unfile(file)))
        throw error
      }
    })
  }

  /**
   * Run one project's writes one at a time, in the order they were asked for.
   * @param project - the project folder's real path.
   * @param run - the write.
   * @returns what the write returns.
   */
  private async serialized<T>(project: string, run: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(project) ?? Promise.resolve()
    const result = previous.then(run)
    const settled = result.then(() => {}, () => {})
    this.pending.set(project, settled)
    try {
      return await result
    } finally {
      if (this.pending.get(project) === settled) this.pending.delete(project)
    }
  }
}
