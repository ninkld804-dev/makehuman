/**
 * The devlog as the Create devlog dialog reads it, and the devlog videos it starts. {@link parseEntries} reads the
 * entries of `devlog/DEVLOG.md` with the videos and images each links, from the file as `devlog_add` writes it and as
 * people edit it: an entry is a `###` heading under a `## YYYY-MM-DD` heading, outside fenced code, named by its date,
 * its title, and, among the entries that share both, its place in the file's order. Each devlog video
 * gets a folder of its own in `devlog/episodes/`, named after the date it was started, whose `episode.json` holds the
 * entries and clips it covers, its shape, and the user's notes; the Session that makes the video keeps its narration,
 * music, new footage, and the rendered video there. `devlog/episodes/.gitignore` leaves the rendered videos, the `.mp4`
 * files directly in each video's folder, out of git, since one can outgrow what a Git host takes, while the files that
 * make them stay in. An entry counts as covered once a video was rendered in the folder of a devlog video that covers it.
 * @module @deepseek-ai/dsh-devlog/src/episodes
 */
import type { Dirent } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import {
  dayHeading, DEVLOG_FILE, DEVLOG_FOLDER, DEVLOG_GITATTRIBUTES, devlogFolder, IMAGE_EXTENSIONS, linesOutsideFences, localDate, markFolder,
  missing, projectFolder, VIDEO_EXTENSIONS,
} from './devlog.ts'
import { insideFolder } from './paths.ts'
import type {
  DevlogEntryView, DevlogEpisodeEntry, DevlogEpisodeRequest, DevlogEpisodeStart, DevlogEpisodeView, DevlogMediaView, DevlogProjectView,
  DevlogVideoFormat,
} from './types.ts'

/** The folder of the devlog videos, in the devlog folder. */
export const EPISODES_FOLDER = 'episodes'

/** The file in each devlog video's folder that says what the video covers. */
export const EPISODE_FILE = 'episode.json'

/** What `devlog/episodes/.gitignore` holds: the rendered videos stay out of git. */
export const EPISODES_GITIGNORE = '# Rendered devlog videos stay out of git; the narration, music, footage, and notes that make them stay in.\n/*/*.mp4\n'

/** Longest notes of a devlog video, in characters. */
export const MAX_NOTES = 2000

/** Longest summary of an entry, in characters. */
const MAX_SUMMARY = 160

const TITLE_HEADING = /^ {0,3}###[ \t]+(.+?)[ \t]*$/u
const MEDIA_LINK = /\]\(((?:videos|images)\/[^)\s]+)\)/gu
/** A line that links one of the devlog's files. */
const LINKS_MEDIA = /\]\((?:videos|images)\//u

/** An entry as {@link parseEntries} reads it. */
export interface ParsedEntry {
  readonly date: string
  readonly title: string
  /** Which of the file's entries with this date and title it is, from 1 in the file's order. */
  readonly occurrence: number
  readonly summary: string
  /** The entry's linked videos and images, in the project folder. */
  readonly media: readonly Omit<DevlogMediaView, 'exists'>[]
}

/**
 * A linked file as a path in the project folder.
 * @param target - the link's target, relative to the devlog folder.
 * @returns the path, or undefined for a target that leaves its folder, cannot be decoded, or is no video or image.
 */
function linkedMedia(target: string): Omit<DevlogMediaView, 'exists'> | undefined {
  let path: string
  try {
    path = decodeURIComponent(target)
  } catch {
    // A malformed escape names no file the devlog wrote.
    return undefined
  }
  const segments = path.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..' || segment.includes('\\'))) return undefined
  const extension = extname(path).toLowerCase()
  const kind = VIDEO_EXTENSIONS.includes(extension) ? 'video' : IMAGE_EXTENSIONS.includes(extension) ? 'image' : undefined
  return kind === undefined ? undefined : { path: `${DEVLOG_FOLDER}/${path}`, kind }
}

/**
 * The summary of an entry: its first line of details that links no file, without a list mark.
 * @param lines - the entry's lines after its heading.
 * @returns the summary, at most {@link MAX_SUMMARY} characters; empty when there is none.
 */
function summaryOf(lines: readonly string[]): string {
  const line = lines.find(item => item.trim() !== '' && !LINKS_MEDIA.test(item))
  const text = (line ?? '').replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '').replace(/\s+/gu, ' ').trim()
  return text.length <= MAX_SUMMARY ? text : `${text.slice(0, MAX_SUMMARY - 1).trimEnd()}…`
}

/**
 * The entries of a devlog's text.
 * @param text - what `DEVLOG.md` holds.
 * @returns the entries in the order the file holds them.
 */
export function parseEntries(text: string): ParsedEntry[] {
  const found: { date: string; title: string; lines: string[] }[] = []
  let date: string | undefined
  let entry: { date: string; title: string; lines: string[] } | undefined
  for (const line of linesOutsideFences(text)) {
    const heading = dayHeading(line)
    if (heading !== undefined) {
      date = heading.date
      entry = undefined
      continue
    }
    const title = TITLE_HEADING.exec(line)?.[1]
    if (title !== undefined && date !== undefined) {
      entry = { date, title, lines: [] }
      found.push(entry)
      continue
    }
    entry?.lines.push(line)
  }
  // The entries before each one with its date and title, by date and title.
  const earlier = new Map<string, number>()
  return found.map(({ date: day, title, lines }) => {
    const occurrence = (earlier.get(`${day}\n${title}`) ?? 0) + 1
    earlier.set(`${day}\n${title}`, occurrence)
    const media = new Map<string, Omit<DevlogMediaView, 'exists'>>()
    for (const line of lines) {
      for (const match of line.matchAll(MEDIA_LINK)) {
        const file = linkedMedia(match[1] as string)
        if (file !== undefined && !media.has(file.path)) media.set(file.path, file)
      }
    }
    return { date: day, title, occurrence, summary: summaryOf(lines), media: [...media.values()] }
  })
}

/**
 * The real path of a project's devlog folder.
 * @param project - the project folder's real path.
 * @returns the real path, or undefined while the folder is missing.
 */
async function realDevlogFolder(project: string): Promise<string | undefined> {
  try {
    return await realpath(join(project, DEVLOG_FOLDER))
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

/**
 * Whether a path in the project folder is a file inside its devlog folder, by real path.
 * @param project - the project folder's real path.
 * @param devlog - the devlog folder's real path.
 * @param path - the path, with `/` separators.
 * @returns whether it is.
 */
async function devlogFile(project: string, devlog: string, path: string): Promise<boolean> {
  try {
    const real = await realpath(join(project, ...path.split('/')))
    return insideFolder(devlog, real) !== undefined && (await stat(real)).isFile()
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
}

/**
 * The text of a file, or undefined while it is missing or is no regular file.
 * @param path - the file.
 * @returns its text.
 */
async function textOf(path: string): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isFile()) return undefined
    return await readFile(path, 'utf8')
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

/** A devlog video's `episode.json`, as {@link startEpisode} writes it. */
interface EpisodeFile {
  readonly number: number
  readonly created: string
  readonly format: DevlogVideoFormat
  readonly notes: string
  readonly entries: readonly DevlogEpisodeEntry[]
}

/**
 * An `episode.json` file's content, or undefined for one that is not what {@link startEpisode} writes.
 * @param text - the file's text.
 * @returns the content.
 */
function episodeFile(text: string): EpisodeFile | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // A file that people broke counts as no devlog video.
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { number, created, format, notes, entries } = value as Record<string, unknown>
  const entry = (item: unknown): item is DevlogEpisodeEntry => {
    if (typeof item !== 'object' || item === null) return false
    const { date, title, occurrence, media } = item as Record<string, unknown>
    if (occurrence !== undefined && (typeof occurrence !== 'number' || !Number.isInteger(occurrence) || occurrence < 1)) return false
    return typeof date === 'string' && typeof title === 'string' && Array.isArray(media) && media.every(path => typeof path === 'string')
  }
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || typeof created !== 'string') return undefined
  if ((format !== 'landscape' && format !== 'vertical') || typeof notes !== 'string' || !Array.isArray(entries) || !entries.every(entry)) return undefined
  return { number, created, format, notes, entries }
}

/**
 * The devlog videos started in a project, each with its covered entries; a video's folder or a rendered video that goes
 * away while they are read is left out.
 * @param project - the project folder's real path.
 * @returns the videos, oldest first.
 */
async function readEpisodes(project: string): Promise<(DevlogEpisodeView & { readonly entries: readonly DevlogEpisodeEntry[] })[]> {
  const folder = join(project, DEVLOG_FOLDER, EPISODES_FOLDER)
  let names: string[]
  try {
    names = (await readdir(folder, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name)
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
  const episodes = await Promise.all(names.map(async (name) => {
    const file = await textOf(join(folder, name, EPISODE_FILE))
    const content = file === undefined ? undefined : episodeFile(file)
    if (content === undefined) return []
    let items: Dirent[]
    try {
      items = await readdir(join(folder, name), { withFileTypes: true })
    } catch (error) {
      // ENOENT: the folder went away after its episode.json was read, and with it the devlog video.
      if (missing(error)) return []
      throw error
    }
    const videos = items.filter(item => item.isFile() && !item.name.startsWith('.') && extname(item.name).toLowerCase() === '.mp4')
    const dated = await Promise.all(videos.map(async (item) => {
      try {
        return [{ name: item.name, time: (await stat(join(folder, name, item.name))).mtimeMs }]
      } catch (error) {
        // ENOENT: the video went away after the folder was listed.
        if (missing(error)) return []
        throw error
      }
    }))
    const latest = dated.flat().sort((left, right) => right.time - left.time)[0]
    const path = `${DEVLOG_FOLDER}/${EPISODES_FOLDER}/${name}`
    return [{
      folder: path, number: content.number, created: content.created, entries: content.entries,
      ...latest === undefined ? {} : { video: `${path}/${latest.name}` },
    }]
  }))
  return episodes.flat().sort((left, right) => left.created.localeCompare(right.created) || left.folder.localeCompare(right.folder))
}

/** The key of an entry by its date, title, and occurrence, which is the first when absent. */
function entryKey(entry: Pick<DevlogEpisodeEntry, 'date' | 'title' | 'occurrence'>): string {
  return `${entry.date}\n${entry.title}\n${String(entry.occurrence ?? 1)}`
}

/**
 * A project's devlog for the Create devlog dialog.
 * @param project - absolute path of the project folder.
 * @returns the entries, which of their files exist, the devlog videos, and the entries they cover.
 * @throws {HarnessError} `DEVLOG_PROJECT` when the folder is missing or is no folder.
 */
export async function projectView(project: string): Promise<DevlogProjectView> {
  const real = await projectFolder(project)
  const text = await textOf(join(real, DEVLOG_FOLDER, DEVLOG_FILE))
  const devlog = await realDevlogFolder(real)
  const episodes = await readEpisodes(real)
  const covered = new Map<string, string>()
  for (const episode of episodes) {
    if (episode.video === undefined) continue
    for (const entry of episode.entries) covered.set(entryKey(entry), episode.folder)
  }
  const entries = await Promise.all((text === undefined ? [] : parseEntries(text)).map(async (entry): Promise<DevlogEntryView> => {
    const episode = covered.get(entryKey(entry))
    return {
      ...entry,
      media: await Promise.all(entry.media.map(async file => ({
        ...file,
        exists: devlog !== undefined && await devlogFile(real, devlog, file.path),
      }))),
      ...episode === undefined ? {} : { episode },
    }
  }))
  return {
    projectDir: real,
    entries,
    episodes: episodes.map(episode => ({
      folder: episode.folder,
      number: episode.number,
      created: episode.created,
      ...episode.video === undefined ? {} : { video: episode.video },
    })),
  }
}

/**
 * Start a devlog video: check what it covers against the devlog, and make its folder with its `episode.json`.
 * @param project - absolute path of the project folder.
 * @param request - the entries and clips, the shape, and the notes.
 * @param now - the time, which names the folder by its local date.
 * @returns the folder, the video's number in the series, and the covered entries in the devlog's order.
 * @throws {RemoteError} `devlog/request` for no entry while the devlog has entries, or for overlong notes;
 * `devlog/unknown-entry` for an entry the devlog lacks; `devlog/unknown-media` for a file the entry does not link or
 * that is gone. {@link projectView}'s errors.
 */
export async function startEpisode(project: string, request: DevlogEpisodeRequest, now: Date): Promise<DevlogEpisodeStart> {
  if (request.notes.length > MAX_NOTES) {
    throw new RemoteError('devlog/request', `The notes must be at most ${String(MAX_NOTES)} characters.`, { reason: 'notes' })
  }
  const view = await projectView(project)
  if (request.entries.length === 0 && view.entries.length > 0) {
    throw new RemoteError('devlog/request', 'Choose at least one change for the devlog video.', { reason: 'entries' })
  }
  const asked = new Map(request.entries.map(entry => [entryKey(entry), entry]))
  for (const entry of request.entries) {
    const found = view.entries.find(item => entryKey(item) === entryKey(entry))
    if (found === undefined) {
      const occurrence = entry.occurrence ?? 1
      const message = occurrence === 1
        ? `The devlog has no entry "${entry.title}" under ${entry.date}.`
        : `The devlog has fewer than ${String(occurrence)} entries "${entry.title}" under ${entry.date}.`
      throw new RemoteError('devlog/unknown-entry', message, { date: entry.date, title: entry.title })
    }
    for (const path of entry.media) {
      if (!found.media.some(file => file.path === path && file.exists)) {
        throw new RemoteError('devlog/unknown-media', `"${entry.title}" links no file at ${path}, or the file is gone.`, { path })
      }
    }
  }
  const entries = view.entries.flatMap((entry): DevlogEpisodeEntry[] => {
    const chosen = asked.get(entryKey(entry))
    if (chosen === undefined) return []
    return [{
      date: entry.date,
      title: entry.title,
      ...entry.occurrence === 1 ? {} : { occurrence: entry.occurrence },
      media: entry.media.map(file => file.path).filter(path => chosen.media.includes(path)),
    }]
  })
  const devlog = await devlogFolder(view.projectDir, DEVLOG_FOLDER)
  await markFolder(devlog, '.gdignore', '')
  await markFolder(devlog, '.gitattributes', DEVLOG_GITATTRIBUTES)
  const folder = await devlogFolder(view.projectDir, `${DEVLOG_FOLDER}/${EPISODES_FOLDER}`)
  await markFolder(folder, '.gitignore', EPISODES_GITIGNORE)
  const date = localDate(now)
  let name = date
  for (let count = 2; ; count++) {
    try {
      await mkdir(join(folder, name))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      name = `${date}-${String(count)}`
    }
  }
  const number = view.episodes.filter(episode => episode.video !== undefined).length + 1
  const content: EpisodeFile = { number, created: now.toISOString(), format: request.format, notes: request.notes, entries }
  await writeFile(join(folder, name, EPISODE_FILE), `${JSON.stringify(content, null, 2)}\n`, { flag: 'wx' })
  return { folder: `${DEVLOG_FOLDER}/${EPISODES_FOLDER}/${name}`, number, entries }
}
