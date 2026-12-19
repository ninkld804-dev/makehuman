/**
 * The devlog's folder: `devlog/DEVLOG.md` starts with its heading and gets each entry under a heading of the computer's
 * local date, shared by the entries of one day and never rewriting what the file holds; the entries' videos move and
 * their images are copied into `devlog/videos/` and `devlog/images/` under the date and title, linked from the entry by
 * their paths in the folder, and a video whose old name cannot be removed counts as copied; Godot skips the folder and
 * git merges `DEVLOG.md` by union; what the devlog does not take
 * is refused before anything is written, and an entry whose writing fails puts its files back, but never over a file
 * that took a video's old path; parallel entries are written one at a time.
 */
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  appendedText, checkedDetails, checkedTitle, Devlog, DEVLOG_ERROR, DEVLOG_GITATTRIBUTES, DEVLOG_HEADER, entryText, lastDay, localDate,
  titleSlug, type DevlogEntryRequest,
} from '../src/devlog.ts'

/** What a spec does before each append to DEVLOG.md and before each removal of a path, such as failing it; nothing by default. */
const before = vi.hoisted(() => ({
  append: (): Promise<void> => Promise.resolve(),
  remove: (_path: string): Promise<void> => Promise.resolve(),
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    appendFile: async (...args: Parameters<typeof actual.appendFile>) => {
      await before.append()
      await actual.appendFile(...args)
    },
    rm: async (...args: Parameters<typeof actual.rm>) => {
      await before.remove(String(args[0]))
      await actual.rm(...args)
    },
  }
})

let root: string
let project: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-devlog-'))
  project = join(root, 'game')
  await mkdir(project)
  vi.useFakeTimers({ toFake: ['Date'] })
  // Local time, so the entry's date is 2026-11-30 in every time zone.
  vi.setSystemTime(new Date(2026, 10, 30, 14, 5, 0))
})

afterEach(async () => {
  before.append = () => Promise.resolve()
  before.remove = () => Promise.resolve()
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

const LIMITS = { maxMedia: 4, maxDetailsChars: 400 }
const signal = new AbortController().signal

/**
 * An entry request.
 * @param title - its title.
 * @param media - its media paths.
 * @param details - its details.
 * @returns the request.
 */
function entry(title: string, media: readonly string[] = [], details = 'The player can jump again in mid-air.'): DevlogEntryRequest {
  return { title, details, media }
}

/**
 * Write a file and the folders it needs.
 * @param path - path relative to the project folder.
 * @param data - its content.
 * @returns its absolute path.
 */
async function file(path: string, data = 'bytes'): Promise<string> {
  const absolute = join(project, path)
  await mkdir(dirname(absolute), { recursive: true })
  await writeFile(absolute, data)
  return absolute
}

async function exists(path: string): Promise<boolean> {
  return await stat(join(project, path)).then(() => true, () => false)
}

async function devlogText(): Promise<string> {
  return await readFile(join(project, 'devlog', 'DEVLOG.md'), 'utf8')
}

/**
 * The code of a call's failure.
 * @param call - the call.
 * @returns its HarnessError's code and message.
 */
async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = await call.then(() => undefined, (reason: unknown) => reason)
  if (!(error instanceof HarnessError)) throw new Error(`expected a HarnessError, got ${String(error)}`)
  return { code: error.code, message: error.message }
}

describe('Devlog.add', () => {
  it('starts devlog/DEVLOG.md with its heading and the day\'s, puts the day\'s later entries under it, and a new day under a new heading', async () => {
    const devlog = new Devlog(LIMITS)
    const first = await devlog.add(project, entry('Double jump', [], 'The player can jump again in mid-air.\n- Second jump: 70% of the first'), signal)
    expect(first).toEqual({ project: await realpath(project), date: '2026-11-30', title: 'Double jump', media: [] })
    expect(await devlogText()).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump\n\nThe player can jump again in mid-air.\n- Second jump: 70% of the first\n`)
    // Godot skips the folder, and git merges the entries that two branches add.
    expect(await readFile(join(project, 'devlog/.gdignore'), 'utf8')).toBe('')
    expect(await readFile(join(project, 'devlog/.gitattributes'), 'utf8')).toBe(DEVLOG_GITATTRIBUTES)
    expect(DEVLOG_GITATTRIBUTES).toMatch(/^DEVLOG\.md merge=union$/mu)

    await devlog.add(project, entry('Coyote time', [], 'Jumps pressed 0.12 s after leaving a ledge still count.'), signal)
    vi.setSystemTime(new Date(2026, 11, 1, 9, 30, 0))
    const next = await devlog.add(project, entry('Wall slide'), signal)
    expect(next.date).toBe('2026-12-01')
    expect(await devlogText()).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump\n\nThe player can jump again in mid-air.\n- Second jump: 70% of the first\n`
      + '\n### Coyote time\n\nJumps pressed 0.12 s after leaving a ledge still count.\n'
      + '\n## 2026-12-01\n\n### Wall slide\n\nThe player can jump again in mid-air.\n')
  })

  it('moves a video and copies an image into devlog/ under the date and title, and links them by their paths in the folder', async () => {
    await file('recordings/Game 2026-11-30 14-05-00.mp4', 'video')
    const image = await file('.wasdengine/screenshots/Game 2026-11-30 14-04-10.png', 'image')
    const added = await new Devlog(LIMITS).add(project, entry('Double jump!', ['recordings/Game 2026-11-30 14-05-00.mp4', image]), signal)
    expect(added.media).toEqual([
      { path: 'devlog/videos/2026-11-30-double-jump.mp4', from: 'recordings/Game 2026-11-30 14-05-00.mp4', action: 'moved' },
      { path: 'devlog/images/2026-11-30-double-jump.png', from: '.wasdengine/screenshots/Game 2026-11-30 14-04-10.png', action: 'copied' },
    ])
    expect(await readFile(join(project, 'devlog/videos/2026-11-30-double-jump.mp4'), 'utf8')).toBe('video')
    expect(await readFile(join(project, 'devlog/images/2026-11-30-double-jump.png'), 'utf8')).toBe('image')
    // The recording moved; the image may be one of the game's own, so it stays.
    expect(await exists('recordings/Game 2026-11-30 14-05-00.mp4')).toBe(false)
    expect(await readFile(image, 'utf8')).toBe('image')
    expect(await devlogText()).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump!\n\nThe player can jump again in mid-air.\n\n`
      + 'Video: [videos/2026-11-30-double-jump.mp4](videos/2026-11-30-double-jump.mp4)\n\n'
      + 'Image: [images/2026-11-30-double-jump.png](images/2026-11-30-double-jump.png)\n')
  })

  it('numbers a name another file has, keeps a file already in its folder, and files a file named twice once', async () => {
    await file('devlog/videos/2026-11-30-boss-fight.mp4', 'earlier')
    await file('devlog/videos/arena.mp4', 'recorded there')
    await file('a.mp4', 'a')
    await file('b.MP4', 'b')
    const added = await new Devlog(LIMITS).add(project, entry('Boss fight', ['a.mp4', './a.mp4', 'b.MP4', 'devlog/videos/arena.mp4']), signal)
    expect(added.media).toEqual([
      { path: 'devlog/videos/2026-11-30-boss-fight-2.mp4', from: 'a.mp4', action: 'moved' },
      { path: 'devlog/videos/2026-11-30-boss-fight-3.mp4', from: 'b.MP4', action: 'moved' },
      { path: 'devlog/videos/arena.mp4', from: 'devlog/videos/arena.mp4', action: 'kept' },
    ])
    expect(await readFile(join(project, 'devlog/videos/2026-11-30-boss-fight.mp4'), 'utf8')).toBe('earlier')
    expect(await readFile(join(project, 'devlog/videos/2026-11-30-boss-fight-3.mp4'), 'utf8')).toBe('b')
    expect(await devlogText()).toContain('Video: [videos/arena.mp4](videos/arena.mp4)\n')
  })

  it('refuses media it cannot keep before writing anything', async () => {
    const devlog = new Devlog({ ...LIMITS, maxMedia: 2 })
    const outside = join(root, 'elsewhere.mp4')
    await writeFile(outside, 'outside')
    await file('notes.txt')
    await mkdir(join(project, 'clips.mp4'))
    await file('recordings/clip.mp4')
    // Windows creates symbolic links only with Developer Mode or elevation.
    const links = process.platform !== 'win32'
    if (links) await symlink(outside, join(project, 'linked.mp4'))
    const cases: Array<[readonly string[], string, string]> = [
      [[outside], DEVLOG_ERROR.outside, `${outside} is outside the project folder`],
      ...links ? [[['linked.mp4'], DEVLOG_ERROR.outside, 'linked.mp4 is outside the project folder']] satisfies Array<[readonly string[], string, string]> : [],
      [['\\\\host\\share\\clip.mp4'], DEVLOG_ERROR.outside, '\\\\host\\share\\clip.mp4 is a network path; pass a file in the project folder.'],
      [['missing.mp4'], DEVLOG_ERROR.media, 'missing.mp4 does not exist; pass the path that the tool which saved the file returned.'],
      [['clips.mp4'], DEVLOG_ERROR.media, 'clips.mp4 is not a file.'],
      [['notes.txt'], DEVLOG_ERROR.media, 'notes.txt is neither a video (.mp4, .webm, .mov) nor an image (.png, .jpg, .jpeg, .webp, .gif).'],
      [['recordings/clip.mp4', 'notes.txt', 'missing.mp4'], DEVLOG_ERROR.argument, 'Pass at most 2 media files: the videos and images that show the change best.'],
    ]
    for (const [media, code, message] of cases) {
      const result = await failure(devlog.add(project, entry('Double jump', media), signal))
      expect(result.code).toBe(code)
      expect(result.message).toContain(message)
    }
    // A good file named with a bad one stays where it is.
    const mixed = await failure(devlog.add(project, entry('Double jump', ['recordings/clip.mp4', 'notes.txt']), signal))
    expect(mixed.code).toBe(DEVLOG_ERROR.media)
    expect(await exists('recordings/clip.mp4')).toBe(true)
    expect(await exists('devlog')).toBe(false)
  })

  it('refuses details that leave a code block open before writing anything, and adds entries after a code block that a person left open', async () => {
    const devlog = new Devlog(LIMITS)
    await file('recordings/clip.mp4')
    expect(await failure(devlog.add(project, entry('Jump', ['recordings/clip.mp4'], 'The jump:\n```gdscript\nvelocity.y = JUMP'), signal))).toEqual({
      code: DEVLOG_ERROR.argument,
      message: 'details must close each code block they open: end it with a line of ```, or the devlog\'s later entries would read as code.',
    })
    expect(await exists('devlog')).toBe(false)
    expect(await exists('recordings/clip.mp4')).toBe(true)
    const edited = `${DEVLOG_HEADER}\n## 2026-11-30\n\n### Start\n\nThe speed:\n\n\`\`\`gdscript\nvar speed := 4\n`
    await file('devlog/DEVLOG.md', edited)
    await devlog.add(project, entry('Double jump'), signal)
    await devlog.add(project, entry('Wall slide'), signal)
    expect(await devlogText()).toBe(`${edited}\`\`\`\n\n### Double jump\n\nThe player can jump again in mid-air.\n\n### Wall slide\n\nThe player can jump again in mid-air.\n`)
  })

  it('refuses a missing project folder, a file in its place, a devlog folder that leads outside, and a DEVLOG.md that is not a file', async () => {
    const devlog = new Devlog(LIMITS)
    expect(await failure(devlog.add(join(root, 'none'), entry('Double jump'), signal)))
      .toEqual({ code: DEVLOG_ERROR.project, message: `The project folder ${join(root, 'none')} does not exist.` })
    await writeFile(join(root, 'file'), '')
    expect(await failure(devlog.add(join(root, 'file'), entry('Double jump'), signal)))
      .toEqual({ code: DEVLOG_ERROR.project, message: `${join(root, 'file')} is not a folder; pass the game project's folder.` })
    await mkdir(join(project, 'devlog', 'DEVLOG.md'), { recursive: true })
    const video = await file('recordings/clip.mp4')
    expect(await failure(devlog.add(project, entry('Double jump', ['recordings/clip.mp4']), signal))).toEqual({
      code: DEVLOG_ERROR.file,
      message: 'devlog/DEVLOG.md in the project folder is not a file, so the devlog cannot be written there; move it away and add the entry again.',
    })
    expect(await readFile(video, 'utf8')).toBe('bytes')
    // Windows creates symbolic links only with Developer Mode or elevation.
    if (process.platform !== 'win32') {
      const other = join(root, 'other')
      await mkdir(other)
      await rm(join(project, 'devlog'), { recursive: true })
      await symlink(other, join(project, 'devlog'))
      expect(await failure(devlog.add(project, entry('Double jump'), signal))).toEqual({
        code: DEVLOG_ERROR.outside, message: 'devlog/ in the project folder leads outside it; move it away so the devlog can keep its files there.',
      })
      expect(await readdir(other)).toEqual([])
    }
  })

  // A read-only file stops a write only for a user other than root, and Windows keeps no POSIX modes.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('puts the files it filed back when the devlog cannot be written', async () => {
    await file('devlog/DEVLOG.md', `${DEVLOG_HEADER}\n## 2026-11-29\n\n### Start\n\nA cube that moves.\n`)
    await chmod(join(project, 'devlog', 'DEVLOG.md'), 0o444)
    const video = await file('recordings/clip.mp4', 'video')
    const image = await file('shot.png', 'image')
    await expect(new Devlog(LIMITS).add(project, entry('Double jump', ['recordings/clip.mp4', 'shot.png']), signal)).rejects.toThrow()
    expect(await readFile(video, 'utf8')).toBe('video')
    expect(await readFile(image, 'utf8')).toBe('image')
    expect(await readdir(join(project, 'devlog/videos'))).toEqual([])
    expect(await readdir(join(project, 'devlog/images'))).toEqual([])
  })

  it('leaves a moved video in devlog/ when another file took its old path before the devlog failed to be written', async () => {
    const written = `${DEVLOG_HEADER}\n## 2026-11-29\n\n### Start\n\nA cube that moves.\n`
    await file('devlog/DEVLOG.md', written)
    const video = await file('recordings/clip.mp4', 'video')
    const failed = Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' })
    before.append = async () => {
      // A new recording takes the video's old path, then the write fails.
      await writeFile(video, 'new recording')
      throw failed
    }
    await expect(new Devlog(LIMITS).add(project, entry('Double jump', ['recordings/clip.mp4']), signal)).rejects.toBe(failed)
    expect(await readFile(video, 'utf8')).toBe('new recording')
    expect(await readFile(join(project, 'devlog/videos/2026-11-30-double-jump.mp4'), 'utf8')).toBe('video')
    expect(await devlogText()).toBe(written)
  })

  it('counts a video whose old name cannot be removed as copied, and takes back only its new name when the devlog fails to be written', async () => {
    await file('devlog/DEVLOG.md', `${DEVLOG_HEADER}\n## 2026-11-29\n\n### Start\n\nA cube that moves.\n`)
    const video = await file('recordings/clip.mp4', 'video')
    // Another program holds the recording open, so its old name cannot be removed.
    const held = await realpath(video)
    const busy = Object.assign(new Error('EBUSY: resource busy or locked, unlink'), { code: 'EBUSY' })
    before.remove = path => path === held ? Promise.reject(busy) : Promise.resolve()
    const devlog = new Devlog(LIMITS)
    const added = await devlog.add(project, entry('Double jump', ['recordings/clip.mp4']), signal)
    expect(added.media).toEqual([{ path: 'devlog/videos/2026-11-30-double-jump.mp4', from: 'recordings/clip.mp4', action: 'copied' }])
    expect(await readFile(video, 'utf8')).toBe('video')
    expect(await readFile(join(project, 'devlog/videos/2026-11-30-double-jump.mp4'), 'utf8')).toBe('video')

    const failed = Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' })
    before.append = () => Promise.reject(failed)
    await expect(devlog.add(project, entry('Wall slide', ['recordings/clip.mp4']), signal)).rejects.toBe(failed)
    expect(await readFile(video, 'utf8')).toBe('video')
    expect(await exists('devlog/videos/2026-11-30-wall-slide.mp4')).toBe(false)
  })

  it('writes nothing once the signal aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stopped'))
    await file('recordings/clip.mp4')
    await expect(new Devlog(LIMITS).add(project, entry('Double jump', ['recordings/clip.mp4']), controller.signal)).rejects.toThrow('stopped')
    expect(await exists('devlog')).toBe(false)
    expect(await exists('recordings/clip.mp4')).toBe(true)
  })

  it('writes the entries of parallel calls one after another, each whole, under one day heading', async () => {
    const devlog = new Devlog(LIMITS)
    const titles = ['One', 'Two', 'Three', 'Four', 'Five']
    await Promise.all(titles.map(title => devlog.add(project, entry(title), signal)))
    const text = await devlogText()
    expect(text.match(/^## 2026-11-30$/gmu)).toHaveLength(1)
    expect(text.match(/^### /gmu)).toHaveLength(5)
    for (const title of titles) expect(text).toContain(`### ${title}\n\nThe player can jump again in mid-air.\n`)
    expect(text.startsWith(DEVLOG_HEADER)).toBe(true)
  })
})

describe('the devlog\'s text', () => {
  it('starts a new devlog with its heading and one line on what it holds', () => {
    expect(DEVLOG_HEADER).toBe('# Devlog\n\nThe substantive changes to this game, under the date each was made, oldest first, for making devlogs. '
      + 'Each entry\'s videos are in videos/ and its images in images/ beside this file, named after the entry\'s date and title.\n')
  })

  it('appends after what the user wrote: a gap, a new day heading after another section, and Windows line breaks kept', () => {
    const block = entryText('Double jump', 'Higher.', [])
    expect(appendedText(undefined, '2026-11-30', block)).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump\n\nHigher.\n`)
    expect(appendedText('  \n', '2026-11-30', block)).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump\n\nHigher.\n`)
    expect(appendedText('My notes', '2026-11-30', block)).toBe('\n\n## 2026-11-30\n\n### Double jump\n\nHigher.\n')
    expect(appendedText('## 2026-11-30\n\n### Start\n\nA cube.\n', '2026-11-30', block)).toBe('\n### Double jump\n\nHigher.\n')
    expect(appendedText('## 2026-11-30\n\n### Start\n\nA cube.\n\n', '2026-11-30', block)).toBe('### Double jump\n\nHigher.\n')
    expect(appendedText('## 2026-11-30\n\n### Start\n\nA cube.\n\n## Ideas\n\n- Grapple\n', '2026-11-30', block))
      .toBe('\n## 2026-11-30\n\n### Double jump\n\nHigher.\n')
    expect(appendedText('## 2026-11-30\r\n\r\n### Start\r\n', '2026-11-30', block)).toBe('\r\n### Double jump\r\n\r\nHigher.\r\n')
  })

  it('reads the last day from the last level-1 or level-2 heading outside fenced code, when that heading is a day\'s', () => {
    expect(lastDay('# Devlog\n\n## 2026-11-29\n\n### A\n\n```md\n## 2026-12-25\n```\n')).toBe('2026-11-29')
    expect(lastDay('## 2026-11-29 ##\n~~~\n## Not this\n~~~\n')).toBe('2026-11-29')
    expect(lastDay('# Devlog\n\n### Only an entry\n')).toBeUndefined()
    // Any other heading of those levels ends the day, as the Create devlog dialog reads it.
    expect(lastDay('## 2026-12-08\n\n### Old entry\n\n# Roadmap\n\n- Grapple\n')).toBeUndefined()
    expect(lastDay('## 2026-12-08 and later\n')).toBeUndefined()
  })

  it('links a file by its path, with whitespace of any kind, parentheses, angle brackets, and percent signs percent-encoded as UTF-8', () => {
    expect(entryText('Odd names', 'Kept.', ['images/Shot 10.15.32 AM.png', 'videos/50%off (1).mp4', 'images/no break <2>.png'])).toBe(
      '### Odd names\n\nKept.\n\n'
      + 'Image: [images/Shot 10.15.32 AM.png](images/Shot%2010.15.32%E2%80%AFAM.png)\n\n'
      + 'Video: [videos/50%off (1).mp4](videos/50%25off%20%281%29.mp4)\n\n'
      + 'Image: [images/no break <2>.png](images/no%C2%A0break%20%3C2%3E.png)\n')
  })

  it('takes one heading line as the title and refuses an empty or overlong one', () => {
    expect(checkedTitle('  ## Double\njump\t ')).toBe('Double jump')
    expect(() => checkedTitle(' # ')).toThrow('title must name the change in a few words, such as "Double jump and coyote time".')
    expect(checkedTitle('x'.repeat(100))).toHaveLength(100)
    expect(() => checkedTitle('x'.repeat(101))).toThrow('title must be at most 100 characters; name the change in a few words and put the rest in details.')
  })

  it('refuses empty or overlong details and headings outside fenced code', () => {
    expect(checkedDetails('\r\n Higher jumps.\r\n- 4.2 m\r\n', 100)).toBe('Higher jumps.\n- 4.2 m')
    expect(() => checkedDetails(' \n ', 100)).toThrow('details must say what changed and why, in a few short lines.')
    expect(() => checkedDetails('x'.repeat(101), 100)).toThrow('details must be at most 100 characters; keep the specifics worth telling and leave out the rest.')
    for (const heading of ['# Jump', 'Higher.\n## 2026-12-01', '   ### Notes']) {
      expect(() => checkedDetails(heading, 100)).toThrow('details must not hold headings (lines starting with #, ##, or ###), which the devlog uses for its dates and titles; use short lines or bullets.')
    }
    // GDScript comments in a code block, a fourth-level heading, and a hashtag are no heading of the devlog's.
    const code = 'The jump buffer:\n```gdscript\n# Remember the press for 0.1 s.\nvar buffer := 0.1\n```\n#### Tuning\n#jam'
    expect(checkedDetails(code, 200)).toBe(code)
  })

  it('refuses details that leave a code block open, opening and closing code blocks as CommonMark does', () => {
    const unclosed = (fence: string): string => `details must close each code block they open: end it with a line of ${fence}, or the devlog's later entries would read as code.`
    expect(() => checkedDetails('The jump:\n```gdscript\nvelocity.y = JUMP', 200)).toThrow(unclosed('```'))
    // A shorter fence, a fence of the other character, and a fence with text after it close nothing.
    expect(() => checkedDetails('~~~~\nvar a := 1\n~~~\n```', 200)).toThrow(unclosed('~~~~'))
    expect(() => checkedDetails('```\nvar a := 1\n```gdscript\nvar b := 2', 200)).toThrow(unclosed('```'))
    // A longer fence closes the block, and so does a fence followed by spaces.
    const closed = '````\nvar a := 1\n`````\n~~~\n# A comment\n~~~  \nDone.'
    expect(checkedDetails(closed, 200)).toBe(closed)
    // A line that starts with inline code opens no block, so a heading after it still counts.
    expect(checkedDetails('```coyote_time``` is now 0.1 s.', 200)).toBe('```coyote_time``` is now 0.1 s.')
    expect(() => checkedDetails('```coyote_time``` is now 0.1 s.\n# Tuning', 200)).toThrow('details must not hold headings')
    expect(lastDay('## 2026-11-29\n\n```coyote_time``` is now 0.1 s.\n\n## 2026-11-30\n')).toBe('2026-11-30')
  })

  it('refuses details that leave open an HTML block that runs until its end marker, as CommonMark reads them', () => {
    const unclosed = (end: string): string => `details must close each HTML block they open: end it with ${end}, or the devlog's later entries would read as HTML.`
    const open: readonly (readonly [string, string])[] = [
      // Such a block also interrupts a paragraph, and its name is read in any case.
      ['Higher jumps.\n<!-- tune the gravity next', '-->'],
      ['<pre>\nvelocity.y = JUMP', '</pre>'],
      ['  <Script type="module">\nlet jump = 4', '</script>'],
      ['<style>', '</style>'],
      ['<textarea\nnotes', '</textarea>'],
      ['<?php echo $jump;', '?>'],
      ['<!DOCTYPE html', '>'],
      ['<![CDATA[\nx < y', ']]>'],
    ]
    for (const [details, end] of open) expect(() => checkedDetails(details, 200), details).toThrow(unclosed(end))
    // Blocks that end, on their first line or a later one, by any of the four end tags, and HTML that ends at a blank line,
    // inside a paragraph, a list item, or code, take in nothing after the details.
    const closed = [
      '<!-- tuning -->\nHigher jumps.', '<!--\nThe old jump.\n-->\nDone.', '<pre>\nvar a := 1\n</STYLE>', '<!DOCTYPE html>', '<?xml?>',
      '<div>\nThe jump', 'Gravity <!-- was 9.8', '- <!-- the old jump', 'Code:\n\n    <!-- code', '```\n<!--\n```',
    ]
    for (const details of closed) expect(checkedDetails(details, 200)).toBe(details)
    // A fence inside an HTML block opens no code block, so the fence after the block opens one, which stays open.
    expect(() => checkedDetails('<!--\n```\n-->\n```', 200)).toThrow('details must close each code block they open: end it with a line of ```')
  })

  it('refuses a line of = or - right under a paragraph, which makes it a level 1 or 2 heading, as CommonMark reads it', () => {
    const heading = 'details must not hold headings, which the devlog uses for its dates and titles: a line of only = or - right under text makes the text one; put a blank line between them, or use short lines or bullets.'
    const underlined = [
      'Higher jumps\n---', 'Summary\n=======', 'Higher jumps\n   -  ', 'Double jump.\nCoyote time 0.1 s.\n==', 'Higher.\n    Gravity 9.8.\n---',
      '- Double jump\n  ---', 'Fixed the jump.\n\n> Tested.\n\nWorks\n---',
    ]
    for (const details of underlined) expect(() => checkedDetails(details, 200), details).toThrow(heading)
    // A rule after a blank line, a list, a quote, code, or a heading, a lazy line in a list item, too deep a line, and a
    // line in an HTML block underline nothing.
    const plain = [
      'Higher jumps\n\n---\nTuning next.', '- Double jump\n---', '- Double jump\n===', '> Tested\n---', '> Tested\nin the menu\n---',
      '```\nvar a := 1\n```\n---', 'Code:\n\n    var a := 1\n---', '#### Tuning\n---', 'Higher.\n    ---', 'Higher.\n***', 'Higher.\n- - -',
      '<!--\nThe old jump\n---\n-->',
    ]
    for (const details of plain) expect(checkedDetails(details, 200)).toBe(details)
  })

  it('ends a code block that the devlog leaves open before the entry it appends', () => {
    const block = entryText('Double jump', 'Higher.', [])
    expect(appendedText('## 2026-11-30\n\n### Start\n\n```gdscript\nvar speed := 4\n', '2026-11-30', block)).toBe('```\n\n### Double jump\n\nHigher.\n')
    expect(appendedText('## 2026-11-30\r\n\r\n### Start\r\n\r\n~~~~\r\n## Not a day', '2026-12-01', block))
      .toBe('\r\n~~~~\r\n\r\n## 2026-12-01\r\n\r\n### Double jump\r\n\r\nHigher.\r\n')
  })

  it('names media after the title in any script, and a title without letters or digits as a change', () => {
    expect(titleSlug('Double Jump & Coyote-Time!')).toBe('double-jump-coyote-time')
    expect(titleSlug('二段跳跃')).toBe('二段跳跃')
    expect(titleSlug('ゲームの開始')).toBe('ゲームの開始')
    expect(titleSlug('Café lighting')).toBe('café-lighting')
    expect(titleSlug('!!!')).toBe('change')
    expect(titleSlug(`${'a'.repeat(47)} b`)).toBe('a'.repeat(47))
  })

  it('dates entries by the computer\'s local date', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(localDate(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31')
  })
})
