/** The tools that make a project and run, test, and stop its game, against a stand-in engine. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { text } from './composition.ts'
import { going, writeFiles } from './scratch.ts'
import { studio, type Studio } from './studio.ts'

/** Make a project in the working directory. */
async function withProject(...options: Parameters<typeof studio>): Promise<Studio> {
  const made = await studio(...options)
  expect((await made.call('unreal_project', { name: 'Race', template: 'third_person' })).isError).toBe(false)
  return made
}

/** What a call that must fail says. */
async function failure(made: Studio, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = await made.call(name, args)
  expect(result.isError).toBe(true)
  return text(result)
}

describe('unreal_project', () => {
  it('makes a project in the working directory or in a folder of it', async () => {
    const made = await studio()
    expect(text(await made.call('unreal_project', { name: 'Race', template: 'third_person', variant: 'Combat' }))).toBe(
      `Created ${made.work}/Race.uproject. Its game opens /Game/Variant_Combat/Lvl_Combat. Its other maps: /Game/ThirdPerson/Lvl_ThirdPerson. Run it with unreal_run.`)
    await writeFiles(join(made.engine.root, 'Templates'), { 'TP_BlankBP/Config/DefaultEngine.ini': '' })
    expect(text(await made.call('unreal_project', { name: 'Coded', template: 'blank', project: 'more/coded' }))).toBe(
      `Created ${made.work}/more/coded/Coded.uproject. Run it with unreal_run.`)
    expect(text(await made.call('unreal_project', { name: 'Coded', template: 'third_person', cpp: true, project: 'cpp' }))).toContain('Created ')
    expect(await readFile(join(made.work, 'cpp', 'Source', 'Coded.Target.cs'), 'utf8')).toBe('class CodedTarget')
  })

  it('says what the engine lacks', async () => {
    const made = await studio({ xcode: '' })
    expect(await failure(made, 'unreal_project', { name: 'Race', template: 'blank' })).toBe(
      'Error: Unreal Engine needs Xcode, which the user installs from the App Store and opens once.')
  })
})

describe('unreal_run', () => {
  it('starts the game as asked, and shows it', async () => {
    const made = await withProject({ game: { scene: '/Game/Maps/Two', logs: [{ level: 'warning', message: 'careful' }, { level: 'stdout', message: 'hello' }] } })
    const result = await made.call('unreal_run', {
      map: '/Game/Maps/Two', width: 640, height: 360, muted: false, args: ['-ExecCmds=stat fps'], wait: 2, shot: true,
    })
    expect(text(result)).toBe('Race runs in Unreal Engine 5.9.0, map /Game/Maps/Two, at 640x360.\n\nThe game logged:\n- warning: careful')
    expect(result.content[1]).toMatchObject({ type: 'image', attachment: { attachmentId: 'image-1', mediaType: 'image/jpeg', name: 'unreal-game.jpg' } })
    expect(await made.requests('wait')).toMatchObject([{ frames: 1 }, { seconds: 2 }])
    expect(await made.requests('screenshot')).toMatchObject([{ maxWidth: 640, format: 'jpeg' }])
    const { args } = (await made.records()).findLast(({ program }) => program === 'UnrealEditor-Cmd')!
    expect(args).toEqual(expect.arrayContaining([join(made.work, 'Race.uproject'), '/Game/Maps/Two', '-game', '-ResX=640', '-ResY=360', '-ExecCmds=stat fps']))
  })

  it('takes the project\'s own map, the default size, and no picture unless asked', async () => {
    const made = await withProject({ game: { scene: '' } })
    const result = await made.call('unreal_run')
    expect(text(result)).toBe('Race runs in Unreal Engine 5.9.0, at 1280x720, muted.')
    expect(result.content).toHaveLength(1)
    expect(await made.requests('screenshot')).toEqual([])
    const blind = await withProject({}, { vision: false })
    expect((await blind.call('unreal_run', { shot: true })).content).toHaveLength(1)
  })

  it('refuses arguments that cannot work', async () => {
    const made = await withProject()
    expect(await failure(made, 'unreal_run', { width: 640 })).toBe('Error: Give width and height together.')
    expect(await failure(made, 'unreal_run', { wait: 121 })).toBe('Error: wait must be from 0 to 120 seconds.')
    expect(await failure(made, 'unreal_run', { map: 'Maps/Two' })).toContain('/Game/')
    expect(await failure(made, 'unreal_run', { project: 'nowhere' })).toContain('nowhere')
    expect(await made.programs()).not.toContain('UnrealEditor-Cmd')
  })

  it('says why the game did not start or ended', async () => {
    const made = await withProject({ game: { exitBeforeHello: 1, stdout: 'LogInit: Error: no such plugin\n' } })
    expect(await failure(made, 'unreal_run')).toContain('no such plugin')
    await made.configure({ game: { exitOn: 'wait', logs: [{ level: 'error', message: 'Accessed None' }] } })
    const ended = await failure(made, 'unreal_run')
    expect(ended).toContain('the game fell over')
    expect(ended).toContain('The game logged:\n- error: Accessed None')
  })

  it('reports a game that refuses a request, and one that the user stops meanwhile', async () => {
    const made = await withProject({ game: { refuses: { wait: 'no frames' } } })
    expect(await failure(made, 'unreal_run')).toBe('Error: no frames')
    await made.configure({ game: { silentOn: 'wait' } })
    const starting = failure(made, 'unreal_run')
    await vi.waitFor(async () => { expect(await made.requests('wait')).toHaveLength(2) })
    await made.ctx.godot.stop(made.agent.id, going)
    expect(await starting).toBe('Error: The game ended.')
  })

  it('compiles the project\'s C++ code first, and quotes the compiler', async () => {
    const made = await studio({ build: { exitCode: 6, stdout: '/a/Racer.cpp:12:3: error: no member named Fly\n' } })
    await made.call('unreal_project', { name: 'Race', template: 'third_person', cpp: true })
    expect(await failure(made, 'unreal_run')).toBe('Error: Compiling the C++ code of Race failed:\n/a/Racer.cpp:12:3: error: no member named Fly')
    await made.configure({})
    expect(text(await made.call('unreal_run'))).toContain('Race runs in Unreal Engine 5.9.0')
    expect((await made.programs()).slice(-2)).toEqual(['UnrealBuildTool.dll', 'UnrealEditor-Cmd'])
  })
})

describe('unreal_play', () => {
  it('runs steps in order and shows all shots as one sheet', async () => {
    const made = await withProject({ game: {
      code: { speed: { value: { x: 1 }, output: ['hi'] }, 'stat unit': { output: ['Frame: 8 ms'] } },
      logsOn: { eval: [{ level: 'stdout', message: 'said' }, { level: 'error', message: 'Accessed None' }] },
    } })
    const result = await made.call('unreal_play', { steps: [
      { label: 'drive', events: [{ key: 'W', hold: 1 }, { wait: 1 }], shot: true },
      { python: 'speed', wait: 0.5, shot: true },
      { console: 'stat unit' },
    ] })
    expect(text(result)).toBe([
      'Started the game.',
      '1. drive: done, shot 1',
      '2. Step: done, shot 2', '   value {"x":1}', '   | hi', '   | said',
      '3. Step: done', '   | Frame: 8 ms', '   | said',
      '',
      'The game logged:', '- error (2 times): Accessed None',
    ].join('\n'))
    expect(made.images).toHaveLength(1)
    expect(made.images[0]).toMatchObject({ mediaType: 'image/jpeg', name: 'unreal-shots.jpg' })
    // The stand-in's two pictures of 64x36 lie above each other.
    const { width, height } = await sharp(made.images[0]!.data).metadata()
    expect([width, height]).toEqual([64, 72])
    expect(await made.requests('input')).toMatchObject([{ events: [{ kind: 'key', key: 'W', pressed: true, hold: 1 }, { wait: 1 }] }])
    expect(await made.requests('wait')).toMatchObject([{ frames: 1 }, { frames: 2 }, { seconds: 0.5 }, { frames: 2 }])
  })

  it('goes on with the running game, and starts it again when it should', async () => {
    const made = await withProject()
    const step = { steps: [{ console: 'stat unit' }] }
    const run = { map: '/Game/Maps/Two', width: 640, height: 360, muted: false, args: ['-x'] }
    await made.call('unreal_run', run)
    expect(text(await made.call('unreal_play', step))).toBe('1. Step: done\n\nNo new errors or warnings.')
    expect(text(await made.call('unreal_play', { ...step, restart: true }))).toContain('Restarted the game.\n')
    const files = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`Config/More${index}.ini`, '']))
    await writeFiles(made.work, files)
    expect(text(await made.call('unreal_play', { ...step, restart: false }))).toContain(
      'The game still runs without the changes to Config/More0.ini, Config/More1.ini, Config/More2.ini, Config/More3.ini, Config/More4.ini, and 2 more.\n')
    expect(text(await made.call('unreal_play', step))).toContain('Restarted the game: Config/More0.ini, ')
    expect(text(await made.call('unreal_play', step))).not.toContain('tarted the game')
    await writeFiles(made.work, { 'Config/One.ini': '' })
    expect(text(await made.call('unreal_play', step))).toContain('Restarted the game: Config/One.ini changed since it started.\n')
    await made.call('unreal_stop')
    expect(text(await made.call('unreal_play', step))).toContain('Started the game again, since it had ended.')
    // Each start keeps what the first one asked for.
    const starts = (await made.records()).filter(({ program }) => program === 'UnrealEditor-Cmd')
    expect(starts).toHaveLength(5)
    for (const { args } of starts) expect(args).toEqual(expect.arrayContaining(['/Game/Maps/Two', '-ResX=640', '-ResY=360', '-x']))
    await writeFiles(made.work, { 'other/Other.uproject': '{}' })
    expect(text(await made.call('unreal_play', { ...step, project: 'other' }))).toContain('Started the game.\n')
  })

  it('ends at a failed step, says what it did, and shortens what is too long', async () => {
    const made = await withProject({ game: { code: {
      long: { value: 'v'.repeat(2000), output: Array.from({ length: 12 }, (_, index) => `${index} ${'p'.repeat(400)}`) },
      bad: { error: 'Traceback:\n  boom' },
    } } })
    const result = text(await made.call('unreal_play', { steps: [{ python: 'long' }, { python: 'bad', wait: 5, shot: true }, { wait: 1 }, { wait: 1 }] }))
    expect(result).toContain(`   value "${'v'.repeat(1499)}… (502 more characters)\n   | 0 ${'p'.repeat(298)}… (102 more characters)`)
    expect(result).toContain('   | … 2 more lines\n2. Step: failed\n   Traceback:\n     boom\n2 steps did not run.')
    expect(text(await made.call('unreal_play', { steps: [{ python: 'bad' }, { wait: 1 }] }))).toContain('\n1 step did not run.')
    expect(await made.requests('screenshot')).toEqual([])
  })

  it('reports what an earlier game logged apart from the new game\'s errors', async () => {
    const made = await withProject({ game: { logsOn: { quit: [{ level: 'error', message: 'too late' }] } } })
    await made.call('unreal_run')
    expect(text(await made.call('unreal_play', { steps: [{ wait: 1 }], restart: true }))).toBe(
      'Restarted the game.\n1. Step: done\n\nAn earlier game, which has ended, logged:\n- error: too late')
  })

  it('reports a game that ends during a step, and steps that take too long', async () => {
    const made = await withProject({ game: { exitOn: 'input' } })
    expect(text(await made.call('unreal_play', { steps: [{ events: [{ key: 'W' }] }] }))).toMatch(/1\. Step: failed\n {3}.*the game fell over/su)
    await made.configure({ game: { silentOn: 'input' } })
    const late = text(await made.call('unreal_play', { steps: [{ events: [{ key: 'W' }] }], timeout_seconds: 5 }))
    expect(late).toContain('1. Step: failed\n   The time for the steps is over.')
  }, 20_000)

  it('takes no pictures for a model that sees none, and none without a store for them', async () => {
    for (const options of [{ vision: false }, { attachments: false }]) {
      const made = await withProject({}, options)
      const result = await made.call('unreal_play', { steps: [{ shot: true }] })
      expect(text(result)).toContain('1. Step: done\n')
      expect(result.content).toHaveLength(1)
      expect(await made.requests('screenshot')).toEqual([])
    }
  })

  it('refuses steps that cannot run before it starts anything', async () => {
    const made = await withProject()
    const refused = async (args: Record<string, unknown>): Promise<string> => await failure(made, 'unreal_play', args)
    expect(await refused({ steps: [] })).toBe('Error: steps needs 1 to 32 steps.')
    expect(await refused({ steps: Array.from({ length: 33 }, () => ({})) })).toBe('Error: steps needs 1 to 32 steps.')
    expect(await refused({ steps: Array.from({ length: 17 }, () => ({ shot: true })) })).toBe('Error: A call takes at most 16 shots.')
    expect(await refused({ steps: [{}, { python: '1', console: 'x' }] })).toBe('Error: Step 2 has 2 actions; give each step one of events, python, or console.')
    expect(await refused({ steps: [{ wait: 121 }] })).toBe('Error: Step 1: wait must be from 0 to 120 seconds.')
    expect(await refused({ steps: [{}], timeout_seconds: 1 })).toBe('Error: timeout_seconds must be from 5 to 600.')
    expect(await made.programs()).not.toContain('UnrealEditor-Cmd')
  })
})

describe('unreal_logs', () => {
  it('reads on where the last read ended, by severity', async () => {
    const made = await withProject({ game: { logs: [
      { level: 'stdout', message: 'p'.repeat(1001) }, { level: 'warning', message: 'careful' }, { level: 'error', message: 'Accessed None' }, { level: 'script_error', message: 'Blueprint' },
    ] } })
    expect(await failure(made, 'unreal_logs')).toBe('Error: This Session has run no Unreal game yet. Start one with unreal_run.')
    await made.call('unreal_run')
    expect(text(await made.call('unreal_logs', { since: 0 }))).toBe([
      `printed: ${'p'.repeat(1000)}… (1 more characters)`, 'warning: careful', 'error: Accessed None', 'script_error: Blueprint', '', 'The game is running. Read on with since 4.',
    ].join('\n'))
    expect(text(await made.call('unreal_logs', { since: 0, level: 'warning' }))).toContain('warning: careful\nerror: Accessed None\nscript_error: Blueprint\n')
    expect(text(await made.call('unreal_logs', { since: 0, level: 'error', limit: 1 }))).toContain('error: Accessed None\n\n')
    await made.call('unreal_logs', { since: 0 })
    expect(text(await made.call('unreal_logs'))).toBe('No new entries.\n\nThe game is running. Read on with since 4.')
    expect(await failure(made, 'unreal_logs', { limit: 0 })).toBe('Error: limit must be from 1 to 500.')
    await made.call('unreal_stop')
    expect(text(await made.call('unreal_logs'))).toContain('The game has ended.')
  })
})

describe('unreal_stop', () => {
  it('stops the game, and the editor when asked', async () => {
    const made = await withProject()
    expect(text(await made.call('unreal_stop', { editor: true }))).toBe('Nothing was running.')
    await made.call('unreal_run')
    await made.call('unreal_python', { code: '1' })
    expect(text(await made.call('unreal_stop'))).toBe('Stopped the game.')
    expect(text(await made.call('unreal_stop', { editor: true }))).toBe('Stopped the editor.')
    await made.call('unreal_run')
    await made.call('unreal_python', { code: '1' })
    expect(text(await made.call('unreal_stop', { editor: true }))).toBe('Stopped the game and the editor.')
  })
})

describe('a call without a Session', () => {
  it('is refused', async () => {
    const made = await studio()
    const tool = made.ctx.tools.get('unreal_stop')!
    await expect(tool.execute({}, { signal: new AbortController().signal } as never)).rejects.toThrow('The Unreal tools need a Session.')
  })
})
