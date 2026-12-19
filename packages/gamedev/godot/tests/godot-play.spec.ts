/** godot_play tests the Session's game in one call through the real tool pipeline and the fake Godot. */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type * as AtomicWrite from '@deepseek-ai/dsh-atomic-write'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { callTool, compose, text, type Composition, type CompositionOptions } from './composition.ts'
import { configureFake, fakeLog, fakeRequests, until } from './helpers.ts'

const posix = process.platform === 'win32' ? describe.skip : describe

// A test may hold the atomic writes of saved shots, which do not observe the call's time limit, until the limit passed.
const writes = vi.hoisted(() => ({ hold: undefined as ((path: string) => Promise<void>) | undefined }))
vi.mock('@deepseek-ai/dsh-atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof AtomicWrite>()
  const writeFileAtomic: typeof actual.writeFileAtomic = async (path, content, options) => {
    await writes.hold?.(path)
    await actual.writeFileAtomic(path, content, options)
  }
  return { ...actual, writeFileAtomic }
})

let composition: Composition | undefined
afterEach(async () => {
  writes.hold = undefined
  vi.restoreAllMocks()
  await composition?.cleanup()
  composition = undefined
})

async function setup(options: CompositionOptions = {}): Promise<Composition> {
  composition = await compose(options)
  return composition
}

async function started(options: CompositionOptions = {}): Promise<Composition> {
  const value = await setup(options)
  const result = await callTool(value, 'godot_run')
  expect(result.isError, text(result)).toBe(false)
  return value
}

function value(result: Awaited<ReturnType<typeof callTool>>): Record<string, JsonValue> {
  if (result.isError) throw new Error(`unexpected tool failure: ${text(result)}`)
  return result.value as Record<string, JsonValue>
}

/** The command lines of the games the fake started, in order. */
async function games(c: Composition): Promise<string[][]> {
  return (await fakeLog(c.project)).flatMap((entry) => {
    const argv = entry.argv as string[] | undefined
    return argv !== undefined && argv.some(arg => arg.startsWith('--wasd-port=')) ? [argv] : []
  })
}

/** The requests that the steps of a call send, in order. */
async function stepRequests(c: Composition): Promise<Array<Record<string, unknown>>> {
  const kinds = new Set(['eval', 'wait', 'input', 'locate', 'screenshot'])
  return (await fakeRequests(c.project)).filter(request => kinds.has(request.type as string))
}

const PRINTED = [{ level: 'stdout', message: 'score 3', time_ms: 1 }]

posix('godot_play', () => {
  it('starts the game when none runs, and runs code, events, a click, and one shot that is the screenshot itself', async () => {
    const c = await setup({
      game: {
        game: {
          code: { 'return Score.value': { value: 3, valueType: 'int', logs: PRINTED } },
          locate: { Play: { found: true, path: '/root/Main/Menu/Play', class: 'Button', text: 'Play', x: 320.4, y: 200, disabled: false, buttons: ['Play'] } },
        },
      },
    })
    const space = [{ kind: 'key', key: 'Space', pressed: true }, { kind: 'key', key: 'Space', pressed: false }]
    const result = await callTool(c, 'godot_play', {
      steps: [{ code: 'return Score.value' }, { events: space, wait: 0.05 }, { click: 'Play', shot: 'menu closed' }],
    })
    expect(text(result).split('\n').slice(0, 5)).toEqual([
      'Started the game. Fake game, scene res://main.tscn, window 640x360.',
      '1. code: int: 3.',
      '   Printed: score 3',
      '2. events: sent 2 events. Waited 0.05 s.',
      '3. click "Play": Button /root/Main/Menu/Play at (320, 200). Shot 1 "menu closed".',
    ])
    const screenshot = 'Screenshot at frame \\d+: 320x180 px of a 640x360 px game window\\. Mouse coordinates for godot_input are pixels of this image\\.'
    expect(text(result)).toMatch(new RegExp(`\n\n${screenshot}[^\n]*\n\nNo new errors or warnings\\.$`, 'u'))
    expect(value(result)).toMatchObject({
      start: 'started', reason: 'no_game', stepCount: 3, timeoutSeconds: 120, clean: true, screenshot: { width: 320, height: 180, windowWidth: 640 },
      steps: [
        { action: 'code', value: 3, valueType: 'int', printed: ['score 3'] },
        { action: 'events', events: 2, waited: { seconds: 0.05, realTime: false, timedOut: false } },
        { action: 'click', target: 'Play', control: { path: '/root/Main/Menu/Play', class: 'Button', x: 320.4, y: 200 }, shot: { number: 1, label: 'menu closed' } },
      ],
    })
    expect(result.content.at(-1)).toMatchObject({ type: 'image' })
    const press = (pressed: boolean) => ({ kind: 'mouse_button', button: 'left', pressed, x: 320.4, y: 200 })
    const requests = (await stepRequests(c)).map(({ type, code, events, target, frames, seconds }) =>
      ({ type, code, events, target, frames, seconds }))
    expect(requests).toEqual([
      { type: 'eval', code: 'return Score.value' },
      // Each action gets a frame for the game to take it, and a shot another one.
      { type: 'wait', frames: 1 },
      { type: 'input', events: space },
      { type: 'wait', frames: 1 },
      { type: 'wait', seconds: 0.05 },
      { type: 'locate', target: 'Play' },
      { type: 'input', events: [{ kind: 'mouse_motion', x: 320.4, y: 200 }, press(true), press(false)] },
      { type: 'wait', frames: 1 },
      { type: 'wait', frames: 1 },
      { type: 'screenshot' },
    ].map(request => ({ code: undefined, events: undefined, target: undefined, frames: undefined, seconds: undefined, ...request })))
    // The one shot is the screenshot that godot_input coordinates refer to.
    await callTool(c, 'godot_input', { events: [{ kind: 'mouse_button', button: 'left', pressed: true, x: 160, y: 90 }] })
    expect((await fakeRequests(c.project)).filter(request => request.type === 'input').at(-1)).toMatchObject({ events: [{ x: 320, y: 180 }] })
  })

  it('shows several shots as one sheet of numbered tiles, saves the shots that name a file, and leaves no older file of a stopped play', async () => {
    const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer()
    const c = await started({ game: { game: { png: png.toString('latin1'), code: { fail: { error: 'the code stopped at an error:\nboom' } } } } })
    const saved = join(c.project, '.wasdengine', 'screenshots', 'later.png')
    const result = await callTool(c, 'godot_play', {
      steps: [{ shot: 'start' }, { wait: 0.05, shot: 'later', save: 'later' }, { shot: 'corner', region: { x: 0, y: 0, width: 100, height: 50 } }],
    })
    expect(text(result)).toBe([
      'The game kept running: no project file changed since it started.',
      '1. Shot 1 "start".',
      `2. Waited 0.05 s. Shot 2 "later", saved to ${saved}.`,
      '3. Shot 3 "corner".',
      '',
      'The image shows shots 1 to 3 as numbered tiles, 1 per row, top to bottom; each tile is 640x360 px of the 640x360 px window.',
      'A tile of a shot with region shows only that region.',
      '',
      'No new errors or warnings.',
    ].join('\n'))
    expect(value(result)).toMatchObject({
      sheet: { shots: 3, columns: 1, rows: 3, tileWidth: 640, tileHeight: 360, windowWidth: 640, windowHeight: 360, regions: true },
      steps: [{ action: 'none', shot: { number: 1 } }, { shot: { number: 2, path: saved } }, { shot: { number: 3 } }],
    })
    expect(value(result)).not.toHaveProperty('screenshot')
    expect(await readFile(saved)).toEqual(png)
    const sheet = c.saved.at(-1)
    expect(sheet).toMatchObject({ mediaType: 'image/jpeg', name: expect.stringMatching(/^godot-play-\d+\.jpg$/u) as string })
    expect(await sharp(Buffer.from(sheet?.data as Uint8Array)).metadata()).toMatchObject({ format: 'jpeg', width: 640, height: 1080 })
    expect(result.content.at(-1)).toMatchObject({ type: 'image', attachment: { mediaType: 'image/jpeg' } })
    const shots = (await stepRequests(c)).filter(request => request.type === 'screenshot')
    expect(shots.map(request => request.maxWidth)).toEqual([640, 640, 640])
    expect(shots[2]).toMatchObject({ region: { x: 0, y: 0, width: 100, height: 50 } })

    // A play that stops before its shot leaves no file under the shot's name.
    const stopped = await callTool(c, 'godot_play', { steps: [{ code: 'fail' }, { shot: 'later', save: 'later' }] })
    expect(text(stopped)).toBe([
      'The game kept running: no project file changed since it started.',
      '1. code stopped at an error:',
      'boom',
      'The steps stopped at step 1; step 2 did not run.',
      '',
      'No new errors or warnings.',
    ].join('\n'))
    expect(value(stopped)).toMatchObject({ stop: { step: 1, why: 'failed' }, steps: [{ action: 'code', failure: { at: 'action' } }] })
    expect(existsSync(saved)).toBe(false)
  })

  it('saves the one shot of a call at the window\'s own pixels when the model receives it smaller', async () => {
    const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 40, g: 40, b: 200 } } }).png().toBuffer()
    const c = await started({ game: { game: { width: 1920, height: 1080, png: png.toString('latin1') } } })
    const wide = { x: 0, y: 0, width: 1600, height: 200 }
    const small = { x: 8, y: 8, width: 48, height: 20 }
    for (const step of [{ shot: 'whole', save: 'whole' }, { shot: 'wide', save: 'wide', region: wide }, { shot: 'small', save: 'small', region: small }]) {
      const result = await callTool(c, 'godot_play', { steps: [step] })
      expect(text(result).split('\n')[1]).toBe(`1. Shot 1 "${step.shot}", saved to ${join(c.project, '.wasdengine', 'screenshots', `${step.save}.png`)}.`)
      expect(await readFile(join(c.project, '.wasdengine', 'screenshots', `${step.save}.png`))).toEqual(png)
    }
    // The model receives at most 1430x804 px of a 1920x1080 window: a shot narrower than the window's own pixels, or than
    // its region, is captured again for the file.
    const shots = (await stepRequests(c)).filter(request => request.type === 'screenshot').map(({ maxWidth, region }) => ({ maxWidth, region }))
    expect(shots).toEqual([
      { maxWidth: 1430, region: undefined },
      { maxWidth: 1920, region: undefined },
      { maxWidth: 1430, region: wide },
      { maxWidth: 1920, region: wide },
      { maxWidth: 1430, region: small },
    ])
  })

  it('restarts the game when a project file changed since it started, with the launch options of the last godot_run', async () => {
    const c = await setup()
    expect((await callTool(c, 'godot_run', { width: 320, height: 200, args: ['--level=2'] })).isError).toBe(false)
    const step = { steps: [{ code: 'return 1' }] }
    const kept = await callTool(c, 'godot_play', step)
    expect(text(kept)).toBe('The game kept running: no project file changed since it started.\n1. code: returned nothing.\n\nNo new errors or warnings.')
    expect(value(kept)).toMatchObject({ start: 'kept', reason: 'unchanged' })
    // A Markdown file, such as a plan, is no change to the game.
    await writeFile(join(c.project, 'PLAN.md'), '# Plan\n')
    expect(value(await callTool(c, 'godot_play', step))).toMatchObject({ start: 'kept', reason: 'unchanged' })
    expect(await games(c)).toHaveLength(1)

    await writeFile(join(c.project, 'player.gd'), 'extends Node\n')
    const restarted = await callTool(c, 'godot_play', step)
    expect(text(restarted).split('\n')[0]).toBe('Restarted the game: player.gd changed since it started. Fake game, scene res://main.tscn, window 640x360.')
    expect(value(restarted)).toMatchObject({ start: 'restarted', reason: 'changed', changed: ['player.gd'] })
    expect(await games(c)).toHaveLength(2)
    expect((await games(c)).at(-1)).toEqual(expect.arrayContaining(['--resolution', '320x200', '--level=2']))

    for (const name of ['a.gd', 'b.gd', 'c.gd', 'd.gd', 'e.gd', 'f.gd', 'g.gd']) await writeFile(join(c.project, name), 'extends Node\n')
    const asked = await callTool(c, 'godot_play', { ...step, restart: false })
    expect(text(asked).split('\n')[0]).toBe('The game kept running, as restart false asked, without the changes to a.gd, b.gd, c.gd, d.gd, e.gd, and 2 more files since it started.')
    expect(value(asked)).toMatchObject({ start: 'kept', reason: 'kept', changed: ['a.gd', 'b.gd', 'c.gd', 'd.gd', 'e.gd'], moreChanged: 2 })
    expect(text(await callTool(c, 'godot_play', { ...step, restart: true })).split('\n')[0]).toBe('Restarted the game, as restart true asked. Fake game, scene res://main.tscn, window 640x360.')
    await callTool(c, 'godot_stop')
    const again = await callTool(c, 'godot_play', step)
    expect(text(again).split('\n')[0]).toBe('Restarted the game: it was not running (exited). Fake game, scene res://main.tscn, window 640x360.')
    expect(value(again)).toMatchObject({ start: 'restarted', reason: 'not_running', phase: 'exited' })
    expect(await games(c)).toHaveLength(4)
  }, 30_000)

  it('restarts a game that crashed just before the call, while another process still holds its connection', async () => {
    const c = await setup({ game: { game: { exitOn: { type: 'input', code: 3, holdSocket: true } } }, config: { stopGraceMs: 3000 } })
    const owner = SessionId('owner')
    const signal = new AbortController().signal
    const spawn = vi.spyOn(c.ctx.subprocess, 'spawn')
    const { runId } = await c.godot.run(owner, {}, signal)
    await until(() => c.godot.control(owner, { action: 'resume' }, signal).then(() => true, () => false))
    c.godot.input(owner, runId, [{ kind: 'key', key: 'Space', pressed: true }], signal)
    await (spawn.mock.results.at(-1)?.value as SubprocessHandle).done
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] })
    expect(text(result).split('\n')[0]).toBe('Restarted the game: it was not running (crashed). Fake game, scene res://main.tscn, window 640x360.')
    expect(value(result)).toMatchObject({ start: 'restarted', reason: 'not_running', phase: 'crashed', steps: [{ action: 'code' }] })
  })

  it('runs no step when a script fails to load at the restart, and lists the error once', async () => {
    const c = await started()
    await configureFake(c.project, { game: { logs: [{ level: 'script_error', message: 'Parse Error: Expected ":".', file: 'res://player.gd', line: 1, time_ms: 1 }] } })
    await writeFile(join(c.project, 'player.gd'), 'func broken()\n')
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }, { shot: 'title' }] })
    expect(text(result)).toBe([
      'Restarted the game: player.gd changed since it started. Fake game, scene res://main.tscn, window 640x360.',
      'Errors and warnings logged while importing and starting:',
      '[script_error] res://player.gd:1: Parse Error: Expected ":".',
      '    1: func broken()',
      'A script failed to load, so the 2 steps did not run.',
    ].join('\n'))
    expect(value(result)).toMatchObject({ loadFailed: true, steps: [] })
    expect(value(result)).not.toHaveProperty('clean')
    expect((await stepRequests(c)).filter(request => request.type === 'eval')).toEqual([])
  })

  it('reports the errors and warnings of the steps by step, and leaves out those of code that failed, which its step names', async () => {
    const warning = { level: 'warning', message: 'slow frame', file: 'res://player.gd', line: 2, time_ms: 1 }
    const failed = { level: 'script_error', message: 'Invalid access', file: 'res://wasd_eval_4.gd', line: 1, time_ms: 1 }
    // Code of an earlier call that still runs in the game.
    const running = { level: 'script_error', message: 'Still running', file: 'res://wasd_eval_1.gd', line: 3, time_ms: 1 }
    const c = await setup({
      game: {
        game: {
          code: {
            warn: { logs: [warning] },
            again: { logs: [warning, { level: 'stdout', message: 'a\nb', time_ms: 1 }] },
            fail: { logs: [failed, running], error: 'the code stopped at an error:\nline 1: Invalid access', script: 'res://wasd_eval_4.gd' },
            late: {
              logs: [{ level: 'script_error', message: 'Out of bounds', file: 'res://wasd_eval_5.gd', line: 2, time_ms: 1 }],
              error: 'the code did not finish within its time limit, so the game stopped it',
            },
          },
        },
      },
    })
    await writeFile(join(c.project, 'player.gd'), 'extends Node\nfunc _process(_delta):\n\tpass\n')
    expect((await callTool(c, 'godot_run')).isError).toBe(false)
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'warn' }, { code: 'again' }, { code: 'fail' }, { shot: 'never' }] })
    expect(text(result)).toBe([
      'The game kept running: no project file changed since it started.',
      '1. code: returned nothing.',
      '2. code: returned nothing.',
      '   Printed: a',
      '   Printed: b',
      '3. code stopped at an error:',
      'line 1: Invalid access',
      'The steps stopped at step 3; step 4 did not run.',
      '',
      'New errors and warnings since your last Godot call:',
      'steps 1 to 2 [warning, 2 times] res://player.gd:2: slow frame',
      '    2: func _process(_delta):',
      'step 3 [script_error] res://wasd_eval_1.gd:3: Still running',
    ].join('\n'))
    expect(value(result)).toMatchObject({ newErrors: [{ step: 1, lastStep: 2, count: 2, lineText: 'func _process(_delta):' }, { step: 3 }] })
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    // A failure that lists no errors leaves the code's errors to the closing report.
    expect(text(await callTool(c, 'godot_play', { steps: [{ code: 'late' }] }))).toBe([
      'The game kept running: no project file changed since it started.',
      '1. code did not finish within its time limit, so the game stopped it',
      '',
      'New errors and warnings since your last Godot call:',
      'step 1 [script_error] res://wasd_eval_5.gd:2: Out of bounds',
    ].join('\n'))
  })

  it('says when the game ended during a step and what it last printed', async () => {
    const c = await started({ game: { game: { code: { crash: { exit: { code: 3, closeFirst: true, stderr: 'fatal\n' } } } } } })
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'crash' }, { shot: 'after' }, { shot: 'later' }] })
    expect(value(result)).toMatchObject({ stop: { step: 1, why: 'ended', phase: 'crashed' } })
    expect(text(result)).toContain('\nThe game ended during step 1 (crashed); steps 2 to 3 did not run.\nThe game crashed (exit code 3).')
    expect(text(result)).not.toContain('No new errors or warnings.')
    // The next call starts the game again.
    expect(value(await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] }))).toMatchObject({ start: 'restarted', reason: 'not_running', phase: 'crashed' })
  })

  it('names the visible buttons when a click finds no control, and refuses a disabled one', async () => {
    const locked = { found: true, path: '/root/Main/Locked', class: 'Button', text: 'Locked', x: 10, y: 10, disabled: true, buttons: ['Play', 'Locked'] }
    const c = await started({
      game: {
        game: {
          buttons: ['Play', 'Quit'],
          locate: {
            Locked: locked,
            '/root/Main/Hidden': { found: false, reason: 'hidden', buttons: [] },
            '/root/Main/View/Inside': { found: false, reason: 'elsewhere', buttons: ['Play'] },
          },
        },
      },
    })
    const lines = async (target: string): Promise<string> => text(await callTool(c, 'godot_play', { steps: [{ click: target }, { code: 'return 1' }] })).split('\n').slice(1, 3).join('\n')
    expect(await lines('Start')).toBe('1. click "Start": No visible control has this text. Visible buttons: "Play", "Quit".\nThe steps stopped at step 1; step 2 did not run.')
    expect(await lines('Locked')).toBe('1. click "Locked": The Button at /root/Main/Locked is disabled.\nThe steps stopped at step 1; step 2 did not run.')
    expect(await lines('/root/Main/Hidden')).toBe('1. click "/root/Main/Hidden": This control is hidden. No buttons are visible.\nThe steps stopped at step 1; step 2 did not run.')
    expect(await lines('/root/Main/View/Inside')).toBe('1. click "/root/Main/View/Inside": This control is not drawn in the game window itself; click one in a '
      + 'SubViewport with events, and use code for one in a window of its own. Visible buttons: "Play".\nThe steps stopped at step 1; step 2 did not run.')
    expect((await stepRequests(c)).filter(request => request.type === 'input')).toEqual([])
  })

  it('waits real time while the game is paused, and stops the steps at the call\'s time limit', async () => {
    // The game reports its status as the harness does, at least every second, while the slow code awaits.
    const c = await started({ game: { game: { statusIntervalMs: 200, code: { slow: { delayMs: 6000 } } } } })
    await callTool(c, 'godot_control', { action: 'pause' })
    const paused = await callTool(c, 'godot_play', { steps: [{ wait: 0.05 }] })
    expect(text(paused).split('\n')[1]).toBe('1. Waited 0.05 s of real time; the game is paused.')
    expect((await stepRequests(c)).at(-1)).toMatchObject({ type: 'input', events: [{ wait: 0.05 }] })
    await callTool(c, 'godot_control', { action: 'resume' })
    const limited = await callTool(c, 'godot_play', { steps: [{ code: 'slow' }, { code: 'return 1' }], timeout_seconds: 5 })
    expect(text(limited).split('\n').slice(1, 3)).toEqual([
      '1. code: The time limit of 5 s for the steps passed, so the game stops the code where it awaits; code that never awaits holds the game '
        + 'in one frame, and the next godot_play restarts the game if it is still stuck there.',
      'The steps stopped at step 1; step 2 did not run.',
    ])
    expect(value(limited)).toMatchObject({ timeoutSeconds: 5, stop: { step: 1, why: 'failed' } })
    // The step's code may be stopped: the game stops it once the Host cancels it at the time limit.
    const slow = (await stepRequests(c)).find(request => request.type === 'eval' && request.code === 'slow')
    expect(slow).toMatchObject({ stoppable: true })
    await until(async () => (await fakeRequests(c.project)).some(request => request.type === 'cancel' && request.request === slow?.id))
  }, 30_000)

  it('says when code holds the game in one frame past the time limit, and the next call restarts the game while it is still held', async () => {
    // The game's main loop stays in the frame of the code from its arrival on, as code that never awaits keeps it.
    const c = await started({ game: { game: { busy: { on: 'eval' } } } })
    const held = await callTool(c, 'godot_play', { steps: [{ code: 'while true:\n\tpass' }, { shot: 'after' }], timeout_seconds: 5 })
    expect(text(held).split('\n').slice(1, 3)).toEqual([
      expect.stringMatching(new RegExp('^1\\. code: The time limit of 5 s for the steps passed while the game was stuck in frame \\d+, so the game could '
        + 'not stop the code\\. Code that never awaits holds the game in one frame, and the game answers nothing until that frame ends; the next '
        + 'godot_play restarts the game if it is still stuck there\\.$', 'u')),
      'The steps stopped at step 1; step 2 did not run.',
    ])
    expect(value(held)).toMatchObject({ stop: { step: 1, why: 'failed' } })
    // The restarted game runs code at once.
    await configureFake(c.project, { game: {} })
    const restarted = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }], restart: false })
    expect(text(restarted).split('\n').slice(0, 2)).toEqual([
      'Restarted the game: it was still stuck in the frame in which the time limit of an earlier call passed. Fake game, scene res://main.tscn, window 640x360.',
      '1. code: returned nothing.',
    ])
    expect(value(restarted)).toMatchObject({ start: 'restarted', reason: 'stuck' })
    expect(await games(c)).toHaveLength(2)
    expect(value(await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] }))).toMatchObject({ start: 'kept', reason: 'unchanged' })
  }, 30_000)

  it('restarts a game whose code began a stuck frame too late in the call for the game to report it before the time limit', async () => {
    // The harness reports a frame only once it lasted a second; the code arrives about half a second before the limit.
    const c = await started({ game: { game: { statusIntervalMs: 200, busy: { on: 'eval', reportAfterMs: 1000 } } } })
    const held = await callTool(c, 'godot_play', { steps: [{ events: [{ wait: 4.5 }] }, { code: 'while true:\n\tpass' }], timeout_seconds: 5 })
    expect(text(held).split('\n')[2]).toBe('2. code: The time limit of 5 s for the steps passed, so the game stops the code where it awaits; code that '
      + 'never awaits holds the game in one frame, and the next godot_play restarts the game if it is still stuck there.')
    // The game reports the frame from about half a second after the limit on.
    await new Promise(resolve => setTimeout(resolve, 1000))
    await configureFake(c.project, { game: {} })
    const restarted = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }], restart: false })
    expect(value(restarted)).toMatchObject({ start: 'restarted', reason: 'stuck' })
    expect(await games(c)).toHaveLength(2)
  }, 30_000)

  it('names the stuck frame when the time limit passes during a wait, and keeps a game whose frame ended before the next call', async () => {
    // A frame of 6 s from the arrival of the step's first wait, during which the call's time limit of 5 s passes.
    const c = await started({ game: { game: { busy: { on: 'wait', ms: 6000 } } } })
    const held = await callTool(c, 'godot_play', { steps: [{ wait: 0.1 }], timeout_seconds: 5 })
    expect(text(held).split('\n')[1]).toMatch(new RegExp('^1\\. The time limit of 5 s for the steps passed while the game was stuck in frame \\d+, where it '
      + 'answers nothing until the frame ends; the next godot_play restarts the game if it is still stuck there\\.$', 'u'))
    await new Promise(resolve => setTimeout(resolve, 2500))
    const kept = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] })
    expect(value(kept)).toMatchObject({ start: 'kept', reason: 'unchanged', steps: [{ action: 'code', valueType: 'Nil' }] })
    expect(await games(c)).toHaveLength(1)
  }, 30_000)

  it('says which part of a step failed, and how its input and its wait ended', async () => {
    const c = await started()
    /** Restart the game with fake behavior, then run steps; returns the lines after the first. */
    const play = async (game: Record<string, unknown>, steps: unknown[]): Promise<string[]> => {
      await configureFake(c.project, { game })
      return text(await callTool(c, 'godot_play', { steps, restart: true })).split('\n').slice(1)
    }
    const keys = [{ kind: 'key', key: 'Space', pressed: true }, { kind: 'key', key: 'Space', pressed: false }]
    expect(await play({ replies: { input: 'timedOut' } }, [{ events: keys }, { shot: 'after' }])).toEqual([
      '1. events: The input reached its real-time limit after 1 of its 2 events; the keys and buttons it held were released.',
      'The steps stopped at step 1; step 2 did not run.',
      '',
      'No new errors or warnings.',
    ])
    // A wait that ends at its real-time limit is not a failure.
    expect(await play({ replies: { wait: 'timedOut' } }, [{ wait: 0.1 }, { code: 'return 1' }])).toEqual([
      '1. The wait ended at its real-time limit after 0.05 s of game time.',
      '2. code: returned nothing.',
      '',
      'No new errors or warnings.',
    ])
    expect(await play({ replies: { wait: 'error' } }, [{ code: 'return 1' }, { shot: 'after' }])).toEqual([
      '1. code: returned nothing. Fake wait failure.',
      'The steps stopped at step 1; step 2 did not run.',
      '',
      'No new errors or warnings.',
    ])
    expect(await play({ replies: { screenshot: 'error' } }, [{ shot: 'first' }, { shot: 'second' }])).toEqual([
      '1. Shot 1 "first" failed: Fake screenshot failure.',
      'The steps stopped at step 1; step 2 did not run.',
      '',
      'No new errors or warnings.',
    ])
    expect(await play({ replies: { locate: 'error' } }, [{ click: 'Play' }])).toEqual(['1. click "Play": Fake locate failure.', '', 'No new errors or warnings.'])
    // The game refuses the input of events, and that of a click on the control it found.
    expect(await play({ replies: { input: 'error' } }, [{ events: keys }, { shot: 'after' }])).toEqual([
      '1. events: Fake input failure.',
      'The steps stopped at step 1; step 2 did not run.',
      '',
      'No new errors or warnings.',
    ])
    const found = { found: true, path: '/root/Main/Play', class: 'Button', text: 'Play', x: 10, y: 10, disabled: false, buttons: ['Play'] }
    expect(await play({ replies: { input: 'error' }, locate: { Play: found } }, [{ click: 'Play' }]))
      .toEqual(['1. click "Play": Fake input failure.', '', 'No new errors or warnings.'])
  }, 30_000)

  it('shows the shots taken before the steps stopped, and says which shots it could not draw', async () => {
    const talk = Array.from({ length: 12 }, (_, index) => ({ level: 'stdout', message: `l${index}`, time_ms: 1 }))
    const c = await started({ game: { game: { code: { talk: { logs: talk, value: 1, valueType: 'int' }, fail: { error: 'the code stopped at an error:\nboom' } } } } })
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'talk', shot: 'first' }, { code: 'fail' }, { shot: 'second' }] })
    const lines = text(result).split('\n')
    expect(lines.slice(1, 18)).toEqual([
      '1. code: int: 1. Shot 1 "first".',
      ...talk.slice(0, 10).map(line => `   Printed: ${line.message}`),
      '   … and 2 more printed lines; read them with godot_logs.',
      '2. code stopped at an error:',
      'boom',
      'The steps stopped at step 2; step 3 did not run.',
      '',
      'The image shows shot 1 at 640x360 px of the 640x360 px window.',
    ])
    // The fake's screenshot is not a PNG file, so its tile stays empty.
    expect(lines[18]).toMatch(/^Shot 1 could not be drawn: \S/u)
    expect(value(result)).toMatchObject({
      sheet: { shots: 1, columns: 1, rows: 1, notDrawn: [{ shot: 1 }] },
      steps: [{ morePrinted: 2 }, {}],
    })
    expect(result.content.at(-1)).toMatchObject({ type: 'image', attachment: { mediaType: 'image/jpeg' } })
  })

  it('fails when the game ends as it starts, and waits for a game that is starting', async () => {
    const c = await started()
    await configureFake(c.project, { game: { selfExitAfterMs: 100 } })
    const ended = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }], restart: true })
    expect(ended.isError).toBe(true)
    expect(text(ended).split('\n').slice(0, 2)).toEqual([
      'Error: Restarted the game, as restart true asked. Fake game, scene res://main.tscn, window 640x360.',
      'The game did not keep running (exited).',
    ])
    // A game that the user started is still starting when the call comes.
    await configureFake(c.project, { game: { connectDelayMs: 500 } })
    const before = (await games(c)).length
    void c.godot.run(c.owner.agent.id, {}, new AbortController().signal)
    await until(async () => (await games(c)).length > before)
    const waited = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] })
    expect(text(waited).split('\n').slice(0, 2)).toEqual(['The game kept running: no project file changed since it started.', '1. code: returned nothing.'])
    expect(await games(c)).toHaveLength(before + 1)
  }, 30_000)

  it('keeps to text and saved files for a model that receives no images', async () => {
    const c = await started({ model: 'blind' })
    const result = await callTool(c, 'godot_play', { steps: [{ shot: 'seen' }, { shot: 'kept', save: 'kept' }] })
    expect(text(result)).toContain('\n\nYou receive no images in this Session, so this result leaves the shots out; a shot with save is in its file.\n\n')
    expect(value(result)).toMatchObject({ imagesLeftOut: true })
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    expect((await readFile(join(c.project, '.wasdengine', 'screenshots', 'kept.png'))).toString('latin1')).toBe('PNG-BYTES')
    // Only the shot that a file keeps is taken, at the window's size.
    expect((await stepRequests(c)).filter(request => request.type === 'screenshot').map(request => request.maxWidth)).toEqual([640])
  })

  it.each([
    [{ steps: [] }, 'steps must hold 1 to 32 steps.'],
    [{ steps: Array.from({ length: 33 }, () => ({ wait: 0 })) }, 'steps must hold 1 to 32 steps.'],
    [{ steps: [{ code: 'x', click: 'y' }] }, 'step 1 gives more than one of code, events, and click; a step does one of them.'],
    [{ steps: [{ code: ' ' }] }, 'step 1: code must not be empty.'],
    [{ steps: [{ click: '' }] }, 'step 1: click must name a control\'s text or node path.'],
    [{ steps: [{ events: [{ kind: 'mouse_motion' }] }] }, 'step 1: events[0] is invalid: a mouse_motion event needs x and y, or dx or dy'],
    [{ steps: [{ wait: -1 }] }, 'step 1: wait must be 0 or more seconds.'],
    [{ steps: [{ shot: ' ' }] }, 'step 1: shot must be a label, not empty.'],
    [{ steps: [{ shot: 'a', save: 'no/slash' }] }, 'step 1: save must be 1 to 64 letters, digits, - and _.'],
    [{ steps: [{ save: 'a' }, { save: 'a' }] }, 'step 2: save "a" names the file of an earlier step; give each shot its own name.'],
    [
      { steps: [{ save: 'Menu' }, { shot: 'b' }, { save: 'menu' }] },
      'step 3: save "menu" names the file of an earlier step, "Menu", on a file system that ignores case; give each shot its own name.',
    ],
    [{ steps: [{ region: { x: 0, y: 0, width: 1, height: 1 } }] }, 'step 1: region needs shot or save in the same step.'],
    [{ steps: [{ shot: 'a', region: { x: -1, y: 0, width: 1, height: 1 } }] }, 'step 1: region needs x and y of 0 or more and a width and height of at least 1.'],
    [{ steps: Array.from({ length: 17 }, () => ({ shot: 'a' })) }, 'A call takes at most 16 shots; step 17 would take shot 17.'],
    [{ steps: [{ wait: 0 }], timeout_seconds: 1 }, 'timeout_seconds must be from 5 to 600.'],
    [{ steps: [{ wait: 0 }], timeout_seconds: 4 }, 'timeout_seconds must be from 5 to 600.'],
    [{ steps: [{ wait: 0 }], timeout_seconds: 601 }, 'timeout_seconds must be from 5 to 600.'],
  ])('refuses %j before it touches the game', async (args, message) => {
    const c = await setup()
    const result = await callTool(c, 'godot_play', args)
    expect(result.isError).toBe(true)
    expect(text(result)).toBe(`Error: invalid arguments: ${message}`)
    expect(result.isError ? result.error.info : undefined).toEqual({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    expect(await games(c)).toEqual([])
  })

  it.each([
    ['32 steps', { steps: Array.from({ length: 32 }, () => ({ wait: 0 })) }, { stepCount: 32 }],
    ['16 shots', { steps: Array.from({ length: 16 }, (_, index) => ({ shot: `s${index}` })) }, { sheet: { shots: 16 } }],
    ['a time limit of 5 s', { steps: [{ wait: 0 }], timeout_seconds: 5 }, { timeoutSeconds: 5 }],
    ['a time limit of 600 s', { steps: [{ wait: 0 }], timeout_seconds: 600 }, { timeoutSeconds: 600 }],
  ])('accepts %s', async (_name, args, expected) => {
    const c = await started()
    const result = await callTool(c, 'godot_play', args)
    expect(value(result)).toMatchObject(expected)
    expect(value(result)).not.toHaveProperty('stop')
  }, 30_000)

  it('leaves no older file under a shot\'s name when the call is cancelled while the game restarts', async () => {
    const c = await started()
    const older = join(c.project, '.wasdengine', 'screenshots', 'title.png')
    await mkdir(dirname(older), { recursive: true })
    await writeFile(older, 'an image of an earlier play')
    await configureFake(c.project, { game: { connectDelayMs: 3000 } })
    const cancel = new AbortController()
    const call = callTool(c, 'godot_play', { steps: [{ shot: 'title', save: 'title' }], restart: true }, cancel.signal)
    await until(async () => (await games(c)).length === 2)
    cancel.abort(new Error('cancelled'))
    const result = await call
    expect(result.isError).toBe(true)
    expect(existsSync(older)).toBe(false)
  })

  it('lists an error that the import step and the game both logged once, as the game logged it', async () => {
    const c = await started({ config: { importBeforeRun: true } })
    await configureFake(c.project, {
      import: { stderr: 'SCRIPT ERROR: Parse Error: Expected ":".\n   at: GDScript::reload (res://player.gd:1)\n' },
      game: { logs: [{ level: 'script_error', message: 'Parse Error: Expected ":".', file: 'res://player.gd', line: 1, function: 'GDScript::reload', time_ms: 1 }] },
    })
    await writeFile(join(c.project, 'player.gd'), 'func broken()\n')
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] })
    expect(text(result)).toBe([
      'Restarted the game: player.gd changed since it started. Fake game, scene res://main.tscn, window 640x360.',
      'Errors and warnings logged while importing and starting:',
      '[script_error, 2 times] res://player.gd:1 (GDScript::reload): Parse Error: Expected ":".',
      '    1: func broken()',
      'A script failed to load, so the step did not run.',
    ].join('\n'))
    expect(value(result)).toMatchObject({ loadFailed: true, issues: [{ source: 'game', count: 2 }] })
  })

  it('runs the steps when only the import step logged a script\'s parse error, such as an editor plugin\'s, and lists it at the start', async () => {
    const c = await started({ config: { importBeforeRun: true } })
    await configureFake(c.project, { import: { stderr: 'SCRIPT ERROR: Parse Error: Expected ":".\n   at: GDScript::reload (res://addons/tool/plugin.gd:1)\n' } })
    await writeFile(join(c.project, 'player.gd'), 'extends Node\n')
    const result = await callTool(c, 'godot_play', { steps: [{ code: 'return 1' }] })
    expect(text(result).split('\n').slice(0, 4)).toEqual([
      'Restarted the game: player.gd changed since it started. Fake game, scene res://main.tscn, window 640x360.',
      'Errors and warnings logged while importing and starting:',
      '[script_error, import] res://addons/tool/plugin.gd:1 (GDScript::reload): Parse Error: Expected ":".',
      '1. code: returned nothing.',
    ])
    expect(value(result)).not.toHaveProperty('loadFailed')
    expect(value(result)).toMatchObject({ issues: [{ source: 'import' }], steps: [{ action: 'code', valueType: 'Nil' }] })
  })

  it('quotes 10 printed lines of a step and 30 of a call, cuts a step\'s printed text at 1,000 characters, and a shot label at 80', async () => {
    const lines = Array.from({ length: 10 }, (_, index) => ({ level: 'stdout', message: `t${index}`, time_ms: 1 }))
    const c = await started({ game: { game: { code: { talk: { logs: lines }, long: { logs: [{ level: 'stdout', message: 'y'.repeat(1500), time_ms: 1 }] } } } } })
    const talked = text(await callTool(c, 'godot_play', { steps: Array.from({ length: 4 }, () => ({ code: 'talk' })) })).split('\n')
    const quoted = lines.map(line => `   Printed: ${line.message}`)
    expect(talked.slice(1, 36)).toEqual([
      '1. code: returned nothing.', ...quoted,
      '2. code: returned nothing.', ...quoted,
      '3. code: returned nothing.', ...quoted,
      '4. code: returned nothing.',
      '   … and 10 more printed lines; read them with godot_logs.',
    ])
    const long = text(await callTool(c, 'godot_play', { steps: [{ code: 'long' }] })).split('\n')
    expect(long.slice(1, 3)).toEqual(['1. code: returned nothing.', `   Printed: ${'y'.repeat(1000)}…`])
    const labelled = text(await callTool(c, 'godot_play', { steps: [{ shot: 'L'.repeat(81) }] })).split('\n')
    expect(labelled[1]).toBe(`1. Shot 1 "${'L'.repeat(80)}…".`)
  }, 30_000)

  it('cuts the steps, not the image lines or the closing report, when the text would pass 8,000 characters', async () => {
    const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 40, g: 200, b: 40 } } }).png().toBuffer()
    const warning = { level: 'warning', message: 'slow frame', time_ms: 1 }
    const c = await started({ game: { game: { png: png.toString('latin1'), code: { long: { logs: [warning], value: 'x'.repeat(600), valueType: 'String' } } } } })
    const steps = [...Array.from({ length: 30 }, () => ({ code: 'long' })), { shot: 'a' }, { shot: 'b' }]
    const body = text(await callTool(c, 'godot_play', { steps }))
    expect(body.length).toBeLessThanOrEqual(8000)
    expect(body.length).toBeGreaterThan(7900)
    expect(body.endsWith([
      '\n… (output shortened)',
      '',
      'The image shows shots 1 and 2 as numbered tiles, 1 per row, top to bottom; each tile is 640x360 px of the 640x360 px window.',
      '',
      'New errors and warnings since your last Godot call:',
      'steps 1 to 30 [warning, 30 times] slow frame',
    ].join('\n'))).toBe(true)
  }, 30_000)

  it('says so when the image of the shots could not be stored', async () => {
    const c = await started()
    const attachments = c.ctx.get('attachments')
    if (attachments === undefined) throw new Error('the composition has no attachment store')
    vi.spyOn(attachments, 'saveImages').mockRejectedValueOnce(new Error('the disk is full'))
    const result = await callTool(c, 'godot_play', { steps: [{ shot: 'a' }, { shot: 'b' }] })
    expect(value(result)).toMatchObject({ sheetError: 'the disk is full' })
    expect(value(result)).not.toHaveProperty('sheet')
    expect(text(result).split('\n').slice(1)).toEqual([
      '1. Shot 1 "a".',
      '2. Shot 2 "b".',
      '',
      'This result holds no image of the shots: the disk is full',
      '',
      'No new errors or warnings.',
    ])
    expect(result.content.some(block => block.type === 'image')).toBe(false)
  })

  it('stops before a step that would start after the call\'s time limit passed', async () => {
    const c = await started()
    // The saved file of step 1 is written after the time limit passed, so step 1 ends without a failure.
    writes.hold = async (path) => {
      if (path.endsWith('first.png')) await new Promise(resolve => setTimeout(resolve, 5500))
    }
    const result = await callTool(c, 'godot_play', { steps: [{ shot: 'first', save: 'first' }, { shot: 'second' }], timeout_seconds: 5 })
    expect(value(result)).toMatchObject({ stop: { step: 2, why: 'time' }, steps: [{ shot: { number: 1 } }] })
    expect(text(result).split('\n').slice(1, 3)).toEqual([
      `1. Shot 1 "first", saved to ${join(c.project, '.wasdengine', 'screenshots', 'first.png')}.`,
      'The time limit of 5 s for the steps passed before step 2; step 2 did not run.',
    ])
  }, 30_000)

  it('ends with the cancellation of a call cancelled during a step, and clears the time limit', async () => {
    const c = await started({ game: { game: { code: { slow: { delayMs: 5000 } } } } })
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    const cancel = new AbortController()
    const call = callTool(c, 'godot_play', { steps: [{ code: 'slow' }, { shot: 'after' }], timeout_seconds: 77 }, cancel.signal)
    await until(async () => (await stepRequests(c)).some(request => request.type === 'eval'))
    cancel.abort(new Error('cancelled'))
    const result = await call
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('cancelled')
    const limit = timers.mock.calls.findIndex(([, ms]) => ms === 77_000)
    expect(limit).toBeGreaterThanOrEqual(0)
    expect(cleared).toHaveBeenCalledWith(timers.mock.results[limit]?.value)
    expect((await stepRequests(c)).filter(request => request.type === 'screenshot')).toEqual([])
  })
})
