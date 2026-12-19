import { readFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { UnrealEditor, UnrealEditors, type EditorsOptions } from '../src/editor.ts'
import { editorArgv, UNREAL_ENV, unrealEnv } from '../src/launch.ts'
import { readProject } from '../src/project.ts'
import { fakeCommands, installFakeUnreal, type FakeUnreal, type FakeUnrealConfig } from './fake-unreal.ts'
import { going, scratch, until, writeFiles } from './scratch.ts'

interface Studio extends FakeUnreal {
  readonly editors: UnrealEditors
  /** Create a project and return its file. */
  readonly project: (name: string) => Promise<string>
  /** How often each project was prepared. */
  readonly prepared: string[]
}

async function studio(config: FakeUnrealConfig, options: Partial<EditorsOptions> = {}): Promise<Studio> {
  const folder = await scratch()
  const unreal = await installFakeUnreal(folder, config)
  const prepared: string[] = []
  const editors = new UnrealEditors({
    commands: await fakeCommands(folder),
    startTimeoutMs: 20_000,
    callTimeoutMs: 20_000,
    idleMs: 60_000,
    maxEditors: 2,
    prepare: (project) => {
      prepared.push(project.name)
      const start = { ready: { engine: unreal.engine, plugin: '/data/WasdEngine.uplugin' }, project, engineArgs: [] }
      return Promise.resolve({ argv: (port: number, token: string) => editorArgv(start, port, token), env: unrealEnv(unreal.engine, 'run') })
    },
    ...options,
  })
  onTestFinished(() => editors.dispose())
  return {
    ...unreal,
    editors,
    prepared,
    project: async (name) => {
      await writeFiles(join(folder, name), { [`${name}.uproject`]: '{}', 'Config/DefaultEngine.ini': '' })
      const old = new Date('2026-12-01T00:00:00Z')
      for (const file of [`${name}.uproject`, 'Config/DefaultEngine.ini']) await utimes(join(folder, name, file), old, old)
      return join(folder, name, `${name}.uproject`)
    },
  }
}

const run = (code: string) => (editor: UnrealEditor): Promise<unknown> => editor.python(code, going)

describe('a project\'s editor', () => {
  it('starts once, lists its tools once, and answers calls one after another', async () => {
    const tools = [{ name: 'A.B.C', description: 'Does.', inputSchema: { type: 'object' } }]
    const { editors, project, programs, records, prepared } = await studio({ editor: {
      toolsets: [{ name: 'A.B', tools }, { name: 'Empty' }],
      tools: { 'A.B.C': { value: 7, delayMs: 50 } },
      code: { 'print(1)': { value: [1], output: ['1'] }, boom: { error: 'Traceback' } },
      logs: [{ level: 'warning', message: 'careful' }],
    } })
    const file = await project('Race')
    const [list, again, value, reply, failed] = await Promise.all([
      editors.use(file, going, editor => editor.listTools(going)),
      editors.use(file, going, editor => editor.listTools(going)),
      editors.use(file, going, editor => editor.callTool('A.B.C', { x: 1 }, going)),
      editors.use(file, going, editor => editor.python('print(1)', going)),
      editors.use(file, going, editor => editor.python('boom', going)),
    ])
    expect(list).toEqual([{ name: 'A.B', description: '', tools }, { name: 'Empty', description: '', tools: [] }])
    expect(again).toBe(list)
    expect(value).toBe('{"returnValue":7}')
    expect(reply).toEqual({ value: [1], output: ['1'] })
    expect(failed).toEqual({ value: null, output: [], error: 'Traceback' })
    expect(await programs()).toEqual(['UnrealEditor-Cmd'])
    expect(prepared).toEqual(['Race'])
    const requests = (await records()).flatMap(({ request }) => request === undefined ? [] : [request])
    expect(requests.map(({ type }) => type)).toEqual(['tools', 'tool', 'eval', 'eval'])
    expect(requests[1]).toEqual({ type: 'tool', id: 2, tool: 'A.B.C', input: '{"x":1}' })
    await editors.use(file, going, (editor) => {
      expect(editor.takeLog()).toEqual([{ level: 'warning', message: 'careful' }])
      expect(editor.takeLog()).toEqual([])
      return Promise.resolve()
    })
  })

  it('reports a tool\'s own failure and goes on', async () => {
    const { editors, project, programs } = await studio({ editor: { tools: { known: { error: 'no such level' } } } })
    const file = await project('Race')
    await expect(editors.use(file, going, editor => editor.callTool('known', {}, going))).rejects.toMatchObject({ code: 'UNREAL_EDITOR', message: 'no such level' })
    await expect(editors.use(file, going, editor => editor.callTool('unknown', {}, going))).rejects.toThrow('The Unreal editor refused the call.')
    expect(await programs()).toEqual(['UnrealEditor-Cmd'])
  })

  it('says why it could not start, and starts again on the next call', async () => {
    const { editors, project, configure, programs } = await studio({ editor: { exitBeforeHello: 3, stdout: 'LogInit: Error: no such plugin\n' } })
    const file = await project('Race')
    await expect(editors.use(file, going, run('1'))).rejects.toMatchObject({
      code: 'UNREAL_EDITOR', message: 'The Unreal editor of Race ended with exit code 3. Its log ends with:\nno such plugin',
    })
    await configure({})
    expect(await editors.use(file, going, run('1'))).toMatchObject({ value: null })
    expect(await programs()).toHaveLength(2)
  })

  it('reports a start that takes too long, and one whose program is missing', async () => {
    const slow = await studio({ editor: { neverReady: true } }, { startTimeoutMs: 400 })
    await expect(slow.editors.use(await slow.project('Race'), going, run('1'))).rejects.toThrow('The Unreal editor of Race did not get ready within 0 seconds.')
    const missing = await studio({}, { prepare: () => Promise.resolve({ argv: () => ['/nowhere/UnrealEditor-Cmd'], env: UNREAL_ENV }) })
    await expect(missing.editors.use(await missing.project('Race'), going, run('1'))).rejects.toThrow('The Unreal editor could not start: ')
  })

  it('reports an editor that closes its connection or stops answering', async () => {
    const closing = await studio({ editor: { closeOn: 'eval' } })
    await expect(closing.editors.use(await closing.project('Race'), going, run('1'))).rejects.toThrow('The Unreal editor closed its connection.')
    const silent = await studio({ editor: { silentOn: 'eval', stdout: 'LogPython: Display: thinking\n' } }, { callTimeoutMs: 400 })
    const file = await silent.project('Race')
    await expect(silent.editors.use(file, going, run('1'))).rejects.toThrow('did not answer within 0 seconds, so WASD Engine ended it. The next call starts it again. Its log ends with:\nLogPython: Display: thinking')
    await silent.configure({})
    expect(await silent.editors.use(file, going, run('1'))).toMatchObject({ value: null })
  })

  it('fails a call to an editor that ended', async () => {
    const { editors, project } = await studio({})
    const file = await project('Race')
    const editor = await editors.use(file, going, editor => Promise.resolve(editor))
    expect(editor.over).toBe(false)
    await editor.stop()
    expect(editor.over).toBe(true)
    await expect(editor.python('1', going)).rejects.toThrow('The Unreal editor was stopped.')
  })

  it('starts no process when it is stopped before there is one', async () => {
    const { folder, project, programs } = await studio({})
    const editor = new UnrealEditor(await readProject(await project('Race')), await fakeCommands(folder), { startTimeoutMs: 1000, callTimeoutMs: 1000, idleMs: 1000, maxEditors: 1 })
    const starting = editor.start({ argv: () => { throw new Error('asked for a command') }, env: {} })
    await editor.stop()
    await expect(starting).rejects.toThrow('The Unreal editor was stopped.')
    expect(await programs()).toEqual([])
  })

  it('ends one that ignores the request to quit', async () => {
    const { editors, project } = await studio({ editor: { ignoresQuit: true } })
    const file = await project('Race')
    await editors.use(file, going, run('1'))
    expect(await editors.stop(file)).toBe(true)
    expect(await editors.stop(file)).toBe(false)
    expect(await editors.stop('/no/Other.uproject')).toBe(false)
  })

  it('leaves no half-started editor behind a cancelled call, and skips a call cancelled while it waits', async () => {
    const { editors, project, programs, configure } = await studio({ editor: { neverReady: true } })
    const file = await project('Race')
    const controller = new AbortController()
    const starting = editors.use(file, controller.signal, run('1'))
    const waiting = editors.use(file, controller.signal, run('2'))
    await until(async () => (await programs()).length === 1)
    controller.abort(new Error('never mind'))
    await expect(starting).rejects.toThrow('never mind')
    await expect(waiting).rejects.toThrow('never mind')
    await configure({})
    expect(await editors.use(file, going, run('1'))).toMatchObject({ value: null })
    expect(await programs()).toHaveLength(2)
  })
})

describe('the editors', () => {
  it('start again when a project\'s settings changed', async () => {
    const { editors, project, prepared, folder } = await studio({})
    const file = await project('Race')
    await editors.use(file, going, run('1'))
    await editors.use(file, going, run('1'))
    expect(prepared).toEqual(['Race'])
    const later = new Date(Date.now() + 60_000)
    await utimes(join(folder, 'Race', 'Config', 'DefaultEngine.ini'), later, later)
    await editors.use(file, going, run('1'))
    expect(prepared).toEqual(['Race', 'Race'])
  })

  it('end one before a build only when its project changed, after the calls that wait for it', async () => {
    const { editors, project, folder } = await studio({})
    const file = await project('Race')
    const race = await readProject(file)
    // No editor was ever asked for.
    await editors.endOutdated(race, going)
    const editor = await editors.use(file, going, editor => Promise.resolve(editor))
    await editors.endOutdated(race, going)
    expect(editor.over).toBe(false)
    const release = Promise.withResolvers<undefined>()
    const call = editors.use(file, going, () => release.promise)
    const given = new AbortController()
    const abandoned = editors.endOutdated(race, given.signal)
    const waiting = editors.endOutdated(race, going)
    given.abort(new Error('enough'))
    await expect(abandoned).rejects.toThrow('enough')
    const later = new Date(Date.now() + 60_000)
    await utimes(join(folder, 'Race', 'Config', 'DefaultEngine.ini'), later, later)
    expect(editor.over).toBe(false)
    release.resolve(undefined)
    await call
    await waiting
    expect(editor.over).toBe(true)
    // An ended editor has nothing to end.
    await editors.endOutdated(race, going)
    expect(await editors.use(file, going, run('1'))).toMatchObject({ value: null })
  })

  it('end an unused one after a while', async () => {
    const { editors, project } = await studio({}, { idleMs: 100 })
    const file = await project('Race')
    const editor = await editors.use(file, going, editor => Promise.resolve(editor))
    await until(() => editor.over)
  })

  it('make room by ending the one unused for longest, and refuse more than fit', async () => {
    const { editors, project, configure } = await studio({})
    const files = await Promise.all(['A', 'B', 'C'].map(project))
    const keep = (editor: UnrealEditor): Promise<UnrealEditor> => Promise.resolve(editor)
    const a = await editors.use(files[0] as string, going, keep)
    const b = await editors.use(files[1] as string, going, keep)
    const c = await editors.use(files[2] as string, going, keep)
    expect([a.over, b.over, c.over]).toEqual([true, false, false])
    await configure({})
    const release = Promise.withResolvers<undefined>()
    const busy = [files[1] as string, files[2] as string].map(file => editors.use(file, going, () => release.promise))
    await expect(editors.use(files[0] as string, going, keep)).rejects.toThrow('2 Unreal editors are at work for other projects')
    release.resolve(undefined)
    await Promise.all(busy)
  })

  it('end with the plugin, and start no other', async () => {
    const { editors, project, programs } = await studio({})
    const file = await project('Race')
    const editor = await editors.use(file, going, editor => Promise.resolve(editor))
    // A call that was cancelled while it waited started no editor.
    await expect(editors.use(await project('Other'), AbortSignal.abort(new Error('cancelled')), run('1'))).rejects.toThrow('cancelled')
    await editors.dispose()
    expect(editor.over).toBe(true)
    await expect(editors.use(file, going, run('1'))).rejects.toThrow('WASD Engine is closing')
    expect(await programs()).toHaveLength(1)
  })

  it('never write compiled Python files into the engine', async () => {
    const { editors, project, folder } = await studio({}, {
      prepare: () => Promise.resolve({ argv: () => ['/bin/sh', '-c', 'printf %s "$PYTHONDONTWRITEBYTECODE" > out.txt'], env: UNREAL_ENV }),
    })
    await expect(editors.use(await project('Race'), going, run('1'))).rejects.toThrow('ended with exit code 0')
    expect(await readFile(join(folder, 'Race', 'out.txt'), 'utf8')).toBe('1')
  })
})
