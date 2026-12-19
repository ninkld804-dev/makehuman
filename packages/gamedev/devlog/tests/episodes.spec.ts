/**
 * The devlog as the Create devlog dialog reads it, and the devlog videos it starts: entries and their linked files read
 * from `DEVLOG.md` as `devlog_add` writes it and as people edit it, which files exist, which entries a rendered devlog
 * video covers, and the folder, `episode.json`, and `.gitignore` of a new devlog video, with the requests it refuses.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { appendedText, Devlog, DEVLOG_HEADER, entryText } from '../src/devlog.ts'
import { EPISODE_FILE, EPISODES_GITIGNORE, parseEntries, projectView, startEpisode } from '../src/episodes.ts'

/** What a spec does before each listing of a folder and each stat of a path, such as removing it; nothing by default. */
const before = vi.hoisted(() => ({
  list: (_path: string): Promise<void> => Promise.resolve(),
  stat: (_path: string): Promise<void> => Promise.resolve(),
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    readdir: async (...args: Parameters<typeof actual.readdir>) => {
      await before.list(String(args[0]))
      return await actual.readdir(...args)
    },
    stat: async (...args: Parameters<typeof actual.stat>) => {
      await before.stat(String(args[0]))
      return await actual.stat(...args)
    },
  }
})

let base = ''
let project = ''
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'dsh-devlog-episodes-')))
  project = join(base, 'game')
  await mkdir(project)
})
afterEach(async () => {
  before.list = () => Promise.resolve()
  before.stat = () => Promise.resolve()
  await rm(base, { recursive: true, force: true })
})

async function file(path: string, content = 'x'): Promise<void> {
  await mkdir(dirname(join(project, path)), { recursive: true })
  await writeFile(join(project, path), content)
}

/** A devlog as `devlog_add` writes it: two days, three entries, one without media. */
const WRITTEN = `${DEVLOG_HEADER}\n## 2026-11-28\n\n`
  + entryText('Double jump', '- Second jump at 70% height\n- Coyote time: 0.12 s', ['videos/2026-11-28-double-jump.mp4', 'images/2026-11-28-double-jump.png'])
  + `\n## 2026-11-30\n\n${entryText('Boss: the Warden', 'Three phases, telegraphed slams.', ['videos/2026-11-30-boss-the-warden.mp4'])}`
  + `\n${entryText('Faster loading', 'Levels load in under a second.', [])}`

/** A devlog whose two entries of one day share their title, each with a clip of its own. */
const TWINS = `${DEVLOG_HEADER}\n## 2026-12-05\n\n${entryText('Polish', 'Snappier menus.', ['videos/2026-12-05-polish.mp4'])}`
  + `\n${entryText('Polish', 'Fewer pops in the music.', ['videos/2026-12-05-polish-2.mp4'])}`

describe('parseEntries', () => {
  it('reads each entry under its date with its summary and its videos and images', () => {
    expect(parseEntries(WRITTEN)).toEqual([
      {
        date: '2026-11-28', title: 'Double jump', occurrence: 1, summary: 'Second jump at 70% height', media: [
          { path: 'devlog/videos/2026-11-28-double-jump.mp4', kind: 'video' },
          { path: 'devlog/images/2026-11-28-double-jump.png', kind: 'image' },
        ],
      },
      {
        date: '2026-11-30', title: 'Boss: the Warden', occurrence: 1, summary: 'Three phases, telegraphed slams.',
        media: [{ path: 'devlog/videos/2026-11-30-boss-the-warden.mp4', kind: 'video' }],
      },
      { date: '2026-11-30', title: 'Faster loading', occurrence: 1, summary: 'Levels load in under a second.', media: [] },
    ])
  })

  it('reads entries as people edit them and skips what is not an entry or one of its files', () => {
    const text = [
      '# Devlog', '', '### Before any date', '', '## 2026-12-01', '', '### Water   ', '',
      'See [the clip](videos/water%20test.mp4) and [again](videos/water%20test.mp4).',
      '```md', '### Not a title', '[code](videos/fenced.mp4)', '```',
      '[out](videos/../../secret.mp4) [doc](videos/notes.txt) [web](https://example.com/a.mp4) [bad](videos/%E0%A4%A.mp4)',
      '1. First numbered line that is long enough to be cut because it keeps going and going well past the length that a summary keeps in the dialog of the button',
      '', '## Notes', '', '### Not under a date', '',
      '## 2026-12-02', '### Lights', '[a](images/a.webp)',
    ].join('\r\n')
    const entries = parseEntries(text)
    expect(entries.map(entry => [entry.date, entry.title])).toEqual([['2026-12-01', 'Water'], ['2026-12-02', 'Lights']])
    expect(entries[0]?.media).toEqual([{ path: 'devlog/videos/water test.mp4', kind: 'video' }])
    // Lines that link the devlog's files are no summary, whatever else they hold; a list mark goes.
    expect(entries[0]?.summary).toMatch(/^First numbered line that is long enough/u)
    expect(entries[1]).toEqual({ date: '2026-12-02', title: 'Lights', occurrence: 1, summary: '', media: [{ path: 'devlog/images/a.webp', kind: 'image' }] })
    const long = parseEntries('## 2026-12-01\n### Long\n1. ' + 'word '.repeat(60))[0]?.summary ?? ''
    expect(long.length).toBe(160)
    expect(long.endsWith('…')).toBe(true)
  })

  it('counts the entries that share a date and a title in the file\'s order, and reads on past a line that starts with inline code', () => {
    const text = `${TWINS}\n${entryText('Lights', '```light_energy``` is now 2.', [])}\n## 2026-12-06\n\n${entryText('Polish', 'Softer shadows.', [])}`
    expect(parseEntries(text).map(entry => [entry.date, entry.title, entry.occurrence, entry.media.map(file => file.path)])).toEqual([
      ['2026-12-05', 'Polish', 1, ['devlog/videos/2026-12-05-polish.mp4']],
      ['2026-12-05', 'Polish', 2, ['devlog/videos/2026-12-05-polish-2.mp4']],
      ['2026-12-05', 'Lights', 1, []],
      ['2026-12-06', 'Polish', 1, []],
    ])
  })

  it('lists an entry that devlog_add appends to a devlog people edited under the date it was added', () => {
    const block = entryText('New entry', 'Added today.', [])
    for (const edited of [
      '## 2026-12-08\n\n### Old entry\n\nA.\n\n# Roadmap\n\n- Grapple\n',
      '## 2026-12-08 ##\n\n### Old entry\n\nA.\n',
      '## 2026-12-08\n\n### Old entry\n\nA.\n\n## Ideas\n',
    ]) {
      const text = `${edited}${appendedText(edited, '2026-12-08', block)}`
      expect(parseEntries(text).map(entry => [entry.date, entry.title])).toEqual([['2026-12-08', 'Old entry'], ['2026-12-08', 'New entry']])
    }
  })

  it('reads back the links of files whose names hold whitespace of any kind, parentheses, angle brackets, or percent signs', () => {
    const names = ['images/Screenshot 2026-11-30 at 10.15.32 AM.png', 'videos/50%off.mp4', 'videos/a%20b (2).mp4', 'images/no break <final>.png']
    const [entry] = parseEntries(`## 2026-11-30\n\n${entryText('Odd names', 'Kept where they were.', names)}`)
    expect(entry?.media.map(file => file.path)).toEqual(names.map(name => `devlog/${name}`))
  })
})

describe('projectView', () => {
  it('lists the entries with which of their files exist, and nothing for a project without a devlog', async () => {
    expect(await projectView(project)).toEqual({ projectDir: project, entries: [], episodes: [] })
    await file('devlog/DEVLOG.md', WRITTEN)
    await file('devlog/videos/2026-11-28-double-jump.mp4')
    const view = await projectView(project)
    expect(view.entries.map(entry => entry.media.map(media => media.exists))).toEqual([[true, false], [false], []])
    expect(view.entries.every(entry => entry.episode === undefined)).toBe(true)
  })

  it('refuses a linked file whose real path leaves the devlog folder', async () => {
    await file('devlog/DEVLOG.md', WRITTEN)
    await file('outside.mp4')
    await mkdir(join(project, 'devlog', 'videos'), { recursive: true })
    await symlink(join(project, 'outside.mp4'), join(project, 'devlog', 'videos', '2026-11-28-double-jump.mp4'))
    expect((await projectView(project)).entries[0]?.media[0]?.exists).toBe(false)
  })

  it('finds the files of a devlog folder that a symbolic link in the project leads to, and starts a video of them', async () => {
    await file('journal/devlog/DEVLOG.md', WRITTEN)
    await file('journal/devlog/videos/2026-11-28-double-jump.mp4')
    await symlink(join(project, 'journal', 'devlog'), join(project, 'devlog'), 'junction')
    const view = await projectView(project)
    expect(view.entries[0]?.media.map(media => [media.path, media.exists])).toEqual([
      ['devlog/videos/2026-11-28-double-jump.mp4', true], ['devlog/images/2026-11-28-double-jump.png', false],
    ])
    const entries = [{ date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/2026-11-28-double-jump.mp4'] }]
    expect((await startEpisode(project, { entries, format: 'landscape', notes: '' }, new Date(2026, 11, 1, 18, 30))).entries).toEqual(entries)
  })

  it('finds the files an entry keeps where they were, whatever their names hold', async () => {
    const names = ['devlog/images/Screenshot 2026-11-30 at 10.15.32 AM.png', 'devlog/videos/50%off (final).mp4']
    for (const name of names) await file(name)
    await new Devlog({ maxMedia: 4, maxDetailsChars: 400 }).add(project, { title: 'Odd names', details: 'Kept where they were.', media: names }, new AbortController().signal)
    expect((await projectView(project)).entries[0]?.media).toEqual([
      { path: names[0], kind: 'image', exists: true },
      { path: names[1], kind: 'video', exists: true },
    ])
  })

  it('marks the entries a rendered devlog video covers and lists the videos', async () => {
    await file('devlog/DEVLOG.md', WRITTEN)
    const covered = { number: 1, created: '2026-11-29T10:00:00.000Z', format: 'landscape', notes: '', entries: [{ date: '2026-11-28', title: 'Double jump', media: [] }] }
    await file(`devlog/episodes/2026-11-29/${EPISODE_FILE}`, JSON.stringify(covered))
    await file('devlog/episodes/2026-11-29/game-devlog-1.mp4')
    await file('devlog/episodes/2026-11-29/.hidden.mp4')
    await file('devlog/episodes/2026-11-29/old-cut.mp4')
    await utimes(join(project, 'devlog/episodes/2026-11-29/old-cut.mp4'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    const started = { ...covered, number: 2, created: '2026-12-01T09:00:00.000Z', entries: [{ date: '2026-11-30', title: 'Faster loading', media: [] }] }
    await file(`devlog/episodes/2026-12-01/${EPISODE_FILE}`, JSON.stringify(started))
    await file(`devlog/episodes/broken/${EPISODE_FILE}`, '{"number": 0}')
    await file(`devlog/episodes/garbled/${EPISODE_FILE}`, 'not json')
    await file('devlog/episodes/notes.txt')
    const view = await projectView(project)
    expect(view.entries.map(entry => entry.episode)).toEqual(['devlog/episodes/2026-11-29', undefined, undefined])
    expect(view.episodes).toEqual([
      { folder: 'devlog/episodes/2026-11-29', number: 1, created: '2026-11-29T10:00:00.000Z', video: 'devlog/episodes/2026-11-29/game-devlog-1.mp4' },
      { folder: 'devlog/episodes/2026-12-01', number: 2, created: '2026-12-01T09:00:00.000Z' },
    ])
  })

  it('leaves out a rendered video and a devlog video\'s folder that another program removes while it reads them', async () => {
    await file('devlog/DEVLOG.md', WRITTEN)
    const covered = { number: 1, created: '2026-11-29T10:00:00.000Z', format: 'landscape', notes: '', entries: [{ date: '2026-11-28', title: 'Double jump', media: [] }] }
    await file(`devlog/episodes/2026-11-29/${EPISODE_FILE}`, JSON.stringify(covered))
    await file('devlog/episodes/2026-11-29/game-devlog-1.mp4')
    await file('devlog/episodes/2026-11-29/game-devlog-1-final.mp4')
    await utimes(join(project, 'devlog/episodes/2026-11-29/game-devlog-1.mp4'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    const started = { ...covered, number: 2, created: '2026-12-01T09:00:00.000Z', entries: [{ date: '2026-11-30', title: 'Faster loading', media: [] }] }
    await file(`devlog/episodes/2026-12-01/${EPISODE_FILE}`, JSON.stringify(started))
    await file('devlog/episodes/2026-12-01/game-devlog-2.mp4')
    // The newer video goes right before it is dated, and the second devlog video's folder right after its episode.json was read.
    const video = join(project, 'devlog/episodes/2026-11-29/game-devlog-1-final.mp4')
    before.stat = async (path) => { if (path === video) await rm(video) }
    const folder = join(project, 'devlog/episodes/2026-12-01')
    before.list = async (path) => { if (path === folder) await rm(folder, { recursive: true }) }
    const view = await projectView(project)
    expect(view.episodes).toEqual([
      { folder: 'devlog/episodes/2026-11-29', number: 1, created: '2026-11-29T10:00:00.000Z', video: 'devlog/episodes/2026-11-29/game-devlog-1.mp4' },
    ])
    expect(view.entries.map(entry => entry.episode)).toEqual(['devlog/episodes/2026-11-29', undefined, undefined])
  })

  it('marks only the one of two entries with a date and a title that a rendered devlog video covers', async () => {
    await file('devlog/DEVLOG.md', TWINS)
    const covered = { date: '2026-12-05', title: 'Polish', occurrence: 2, media: ['devlog/videos/2026-12-05-polish-2.mp4'] }
    await file(`devlog/episodes/2026-12-05/${EPISODE_FILE}`, JSON.stringify({ number: 1, created: '2026-12-05T20:00:00.000Z', format: 'landscape', notes: '', entries: [covered] }))
    await file('devlog/episodes/2026-12-05/game-devlog-1.mp4')
    await file(`devlog/episodes/broken/${EPISODE_FILE}`, JSON.stringify({ number: 2, created: '2026-12-06T20:00:00.000Z', format: 'landscape', notes: '', entries: [{ ...covered, occurrence: 0 }] }))
    await file('devlog/episodes/broken/game-devlog-2.mp4')
    const view = await projectView(project)
    expect(view.entries.map(entry => [entry.title, entry.occurrence, entry.episode])).toEqual([['Polish', 1, undefined], ['Polish', 2, 'devlog/episodes/2026-12-05']])
    expect(view.episodes.map(episode => episode.folder)).toEqual(['devlog/episodes/2026-12-05'])
  })
})

describe('startEpisode', () => {
  const NOW = new Date(2026, 11, 1, 18, 30)

  beforeEach(async () => {
    await file('devlog/DEVLOG.md', WRITTEN)
    await file('devlog/videos/2026-11-28-double-jump.mp4')
    await file('devlog/images/2026-11-28-double-jump.png')
  })

  it('makes the folder with what the video covers, in the devlog\'s order, and keeps rendered videos out of git', async () => {
    const started = await startEpisode(project, {
      entries: [
        { date: '2026-11-30', title: 'Faster loading', media: [] },
        { date: '2026-11-28', title: 'Double jump', media: ['devlog/images/2026-11-28-double-jump.png', 'devlog/videos/2026-11-28-double-jump.mp4'] },
      ],
      format: 'vertical',
      notes: 'Keep it upbeat.',
    }, NOW)
    const entries = [
      { date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/2026-11-28-double-jump.mp4', 'devlog/images/2026-11-28-double-jump.png'] },
      { date: '2026-11-30', title: 'Faster loading', media: [] },
    ]
    expect(started).toEqual({ folder: 'devlog/episodes/2026-12-01', number: 1, entries })
    expect(JSON.parse(await readFile(join(project, 'devlog/episodes/2026-12-01', EPISODE_FILE), 'utf8'))).toEqual({
      number: 1, created: NOW.toISOString(), format: 'vertical', notes: 'Keep it upbeat.', entries,
    })
    expect(await readFile(join(project, 'devlog/episodes/.gitignore'), 'utf8')).toBe(EPISODES_GITIGNORE)
    expect(EPISODES_GITIGNORE.split('\n').filter(line => line !== '' && !line.startsWith('#'))).toEqual(['/*/*.mp4'])
    expect(await readFile(join(project, 'devlog/.gdignore'), 'utf8')).toBe('')
  })

  it('numbers a second video of the day after the videos rendered before it', async () => {
    const request = { entries: [{ date: '2026-11-30', title: 'Faster loading', media: [] }], format: 'landscape' as const, notes: '' }
    const first = await startEpisode(project, request, NOW)
    await file(`${first.folder}/game-devlog-1.mp4`)
    const second = await startEpisode(project, request, NOW)
    const third = await startEpisode(project, request, NOW)
    expect([first, second, third].map(started => [started.folder, started.number])).toEqual([
      ['devlog/episodes/2026-12-01', 1], ['devlog/episodes/2026-12-01-2', 2], ['devlog/episodes/2026-12-01-3', 2],
    ])
    expect((await readdir(join(project, 'devlog/episodes'))).sort()).toEqual(['.gitignore', '2026-12-01', '2026-12-01-2', '2026-12-01-3'])
  })

  it('covers either of two entries with a date and a title, each with its own clips', async () => {
    await file('devlog/DEVLOG.md', TWINS)
    await file('devlog/videos/2026-12-05-polish.mp4')
    await file('devlog/videos/2026-12-05-polish-2.mp4')
    const first = { date: '2026-12-05', title: 'Polish', media: ['devlog/videos/2026-12-05-polish.mp4'] }
    const second = { date: '2026-12-05', title: 'Polish', occurrence: 2, media: ['devlog/videos/2026-12-05-polish-2.mp4'] }
    const one = await startEpisode(project, { entries: [second], format: 'landscape', notes: '' }, NOW)
    expect(one.entries).toEqual([second])
    expect(JSON.parse(await readFile(join(project, one.folder, EPISODE_FILE), 'utf8'))).toEqual(expect.objectContaining({ entries: [second] }))
    expect((await startEpisode(project, { entries: [second, first], format: 'landscape', notes: '' }, NOW)).entries).toEqual([first, second])
    await expect(startEpisode(project, { entries: [{ ...second, media: first.media }], format: 'landscape', notes: '' }, NOW))
      .rejects.toMatchObject({ code: 'devlog/unknown-media' })
    await expect(startEpisode(project, { entries: [{ ...second, occurrence: 3, media: [] }], format: 'landscape', notes: '' }, NOW))
      .rejects.toMatchObject({ code: 'devlog/unknown-entry', message: 'The devlog has fewer than 3 entries "Polish" under 2026-12-05.' })
  })

  it('starts a video of the game as it is when the devlog has no entries', async () => {
    await rm(join(project, 'devlog'), { recursive: true })
    expect(await startEpisode(project, { entries: [], format: 'landscape', notes: '' }, NOW)).toEqual({ folder: 'devlog/episodes/2026-12-01', number: 1, entries: [] })
  })

  it('refuses requests the devlog does not hold', async () => {
    const refused = async (request: Parameters<typeof startEpisode>[1]): Promise<RemoteError> => {
      const error = await startEpisode(project, request, NOW).then(() => undefined, (reason: unknown) => reason)
      if (!(error instanceof RemoteError)) throw new Error(`expected a RemoteError, got ${String(error)}`)
      return error
    }
    expect((await refused({ entries: [], format: 'landscape', notes: '' })).code).toBe('devlog/request')
    expect((await refused({ entries: [{ date: '2026-11-30', title: 'Faster loading', media: [] }], format: 'landscape', notes: 'x'.repeat(2001) })).code).toBe('devlog/request')
    const unknown = await refused({ entries: [{ date: '2026-11-29', title: 'Double jump', media: [] }], format: 'landscape', notes: '' })
    expect([unknown.code, unknown.message]).toEqual(['devlog/unknown-entry', 'The devlog has no entry "Double jump" under 2026-11-29.'])
    const gone = await refused({ entries: [{ date: '2026-11-30', title: 'Boss: the Warden', media: ['devlog/videos/2026-11-30-boss-the-warden.mp4'] }], format: 'landscape', notes: '' })
    expect(gone.code).toBe('devlog/unknown-media')
    const foreign = await refused({ entries: [{ date: '2026-11-28', title: 'Double jump', media: ['devlog/videos/other.mp4'] }], format: 'landscape', notes: '' })
    expect(foreign.code).toBe('devlog/unknown-media')
    expect(await readdir(join(project, 'devlog'))).not.toContain('episodes')
  })
})
