/**
 * The music record of a Godot project: `elevenlabs_music` records the model of each piece it saves in the project, as
 * the Session's agent calls it through the real tool runtime against a fake WASD Engine API, also when the call is
 * stopped once the piece is saved, whose result then keeps the piece's text and ACE Music's credit after the error.
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_RECORDED_PIECES, MUSIC_RECORD_PATH, MusicRecords } from '../src/music-record.ts'
import { callTool, compose, text, type Composition } from './composition.ts'
import { MP3 } from './fixtures.ts'

const ACE = 'ace-music-v1-flash'
const ELEVEN = 'music_v2_5'

/** The text of a saved piece after the path, which every result of these calls shares. */
const LOOP = 'To repeat it in Godot, set loop=true under [params] in its .import file once Godot has imported it.'

let composition: Composition | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  await composition?.cleanup()
  composition = undefined
})

/** A composition whose working directory holds a Godot project in `game/`. */
async function withProject(): Promise<Composition & { readonly project: string }> {
  composition = await compose()
  const project = join(composition.work, 'game')
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'project.godot'), 'config_version=5\n')
  return { ...composition, project }
}

async function recorded(project: string): Promise<unknown> {
  return JSON.parse(await readFile(join(project, MUSIC_RECORD_PATH), 'utf8'))
}

describe('the music record of elevenlabs_music', () => {
  it('records the model of each piece saved in a Godot project by its path in the project, a piece saved again in place of its entry', async () => {
    const current = await withProject()
    current.api.model = ACE
    expect((await callTool(current, 'elevenlabs_music', { prompt: 'calm lofi', path: 'game/audio/music/menu.mp3' })).isError).toBe(false)
    current.api.model = ELEVEN
    expect((await callTool(current, 'elevenlabs_music', { prompt: 'a sea shanty', path: 'game/audio/music/shanty.mp3' })).isError).toBe(false)
    expect(await recorded(current.project)).toEqual({
      format: 1, pieces: [{ path: 'audio/music/menu.mp3', model: ACE }, { path: 'audio/music/shanty.mp3', model: ELEVEN }],
    })
    // The record is JSON for people too.
    expect(await readFile(join(current.project, MUSIC_RECORD_PATH), 'utf8')).toMatch(/^\{\n {2}"format": 1,\n[^]*\n\}\n$/u)
    await callTool(current, 'elevenlabs_music', { prompt: 'calm lofi again', path: 'game/audio/music/menu.mp3', replace: true })
    expect(await recorded(current.project)).toEqual({
      format: 1, pieces: [{ path: 'audio/music/shanty.mp3', model: ELEVEN }, { path: 'audio/music/menu.mp3', model: ELEVEN }],
    })
  })

  it('records both pieces that two calls save in one project at once, and nothing for a piece outside every project', async () => {
    const current = await withProject()
    current.api.model = ACE
    const results = await Promise.all(['one', 'two'].map(name => callTool(current, 'elevenlabs_music', { prompt: name, path: `game/${name}.mp3` })))
    expect(results.map(result => result.isError)).toEqual([false, false])
    const record = await recorded(current.project) as { pieces: Array<{ path: string }> }
    expect(record.pieces.map(piece => piece.path).sort()).toEqual(['one.mp3', 'two.mp3'])
    expect((await callTool(current, 'elevenlabs_music', { prompt: 'loose', path: 'loose.mp3' })).isError).toBe(false)
    expect(await readdir(current.work)).not.toContain('.wasdengine')
  })

  it('keeps the saved piece\'s text and ACE Music\'s credit after the error of a call stopped once the piece is saved', async () => {
    const current = await withProject()
    current.api.model = ACE
    const stop = new AbortController()
    // oxlint-disable-next-line typescript/unbound-method -- Invoked with the intercepted records as receiver.
    const record = MusicRecords.prototype.record
    vi.spyOn(MusicRecords.prototype, 'record').mockImplementation(async function (this: MusicRecords, path: string, model: string) {
      stop.abort()
      await record.call(this, path, model)
    })
    const result = await callTool(current, 'elevenlabs_music', { prompt: 'calm lofi', path: 'game/audio/music/menu.mp3', instrumental: true }, stop.signal)
    expect(result.isError).toBe(true)
    expect(result.error?.info).toMatchObject({ code: 'ABORTED' })
    expect(text(result)).toBe([
      'Error: tool call aborted',
      `Saved 30.0 s of music (ACE Music v1 Flash, instrumental) to game/audio/music/menu.mp3 (1 KB). ${LOOP}`,
      'Credit: ACE Music, https://acemusic.ai',
    ].join('\n'))
    expect(await readFile(join(current.project, 'audio', 'music', 'menu.mp3'))).toEqual(MP3)
    expect(await recorded(current.project)).toEqual({ format: 1, pieces: [{ path: 'audio/music/menu.mp3', model: ACE }] })
    // A stopped call that saved nothing, and a call that ends well, keep their own text.
    const before = new AbortController()
    before.abort()
    expect(text(await callTool(current, 'elevenlabs_music', { prompt: 'calm lofi', path: 'game/other.mp3' }, before.signal))).not.toContain('Saved')
    vi.restoreAllMocks()
    const ended = await callTool(current, 'elevenlabs_music', { prompt: 'calm lofi', path: 'game/third.mp3' })
    expect(text(ended)).toBe(`Saved 30.0 s of music (ACE Music v1 Flash) to game/third.mp3 (1 KB). ${LOOP}\nCredit: ACE Music, https://acemusic.ai`)
  })
})

describe('MusicRecords', () => {
  it('keeps the valid entries of a record, replaces one that is not its format, and drops the earliest past its cap', async () => {
    composition = await compose()
    const project = join(composition.work, 'p')
    await mkdir(join(project, '.wasdengine'), { recursive: true })
    await writeFile(join(project, 'project.godot'), '')
    const file = join(project, MUSIC_RECORD_PATH)
    const records = new MusicRecords(() => { throw new Error('no failure expected') })
    await writeFile(file, JSON.stringify({ format: 1, pieces: [{ path: 'a.mp3', model: ELEVEN }, 5, { path: '', model: ACE }, { path: 'b.mp3' }] }))
    await records.record(join(project, 'c.mp3'), ACE)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ format: 1, pieces: [{ path: 'a.mp3', model: ELEVEN }, { path: 'c.mp3', model: ACE }] })
    for (const replaced of ['not json', JSON.stringify({ format: 2, pieces: [{ path: 'a.mp3', model: ELEVEN }] })]) {
      await writeFile(file, replaced)
      await records.record(join(project, 'music', 'd.mp3'), ACE)
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ format: 1, pieces: [{ path: 'music/d.mp3', model: ACE }] })
    }
    const full = Array.from({ length: MAX_RECORDED_PIECES }, (_, index) => ({ path: `${String(index)}.mp3`, model: ELEVEN }))
    await writeFile(file, JSON.stringify({ format: 1, pieces: full }))
    await records.record(join(project, 'last.mp3'), ACE)
    const pieces = (JSON.parse(await readFile(file, 'utf8')) as { pieces: Array<{ path: string }> }).pieces
    expect([pieces.length, pieces[0]?.path, pieces.at(-1)?.path]).toEqual([MAX_RECORDED_PIECES, '1.mp3', 'last.mp3'])
  })

  it('reports a record it cannot write instead of failing, and records the next piece', async () => {
    composition = await compose()
    const project = join(composition.work, 'p')
    await mkdir(join(project, MUSIC_RECORD_PATH), { recursive: true })
    await writeFile(join(project, 'project.godot'), '')
    const failures: unknown[] = []
    const records = new MusicRecords(error => failures.push(error))
    await expect(records.record(join(project, 'a.mp3'), ACE)).resolves.toBeUndefined()
    expect(failures).toHaveLength(1)
    await rm(join(project, MUSIC_RECORD_PATH), { recursive: true })
    await records.record(join(project, 'b.mp3'), ACE)
    expect(await recorded(project)).toEqual({ format: 1, pieces: [{ path: 'b.mp3', model: ACE }] })
    expect(failures).toHaveLength(1)
  })
})
