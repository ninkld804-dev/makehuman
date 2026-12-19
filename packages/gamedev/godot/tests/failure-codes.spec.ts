/** The Godot plugin's failures carry the codes that usage reports count, through the real tool pipeline and by class. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { afterEach, describe, expect, it } from 'vitest'
import { GodotAndroidToolchainError } from '../src/android.ts'
import { GodotCheckError } from '../src/check.ts'
import { GodotUnavailableError } from '../src/controller-parts.ts'
import { argumentError, GODOT_ERROR, restated } from '../src/errors.ts'
import { GodotTemplateError } from '../src/export-template.ts'
import { GodotExportError } from '../src/export.ts'
import { GodotInputError } from '../src/input.ts'
import { GodotProjectError } from '../src/project.ts'
import { GodotCodeError, GodotRequestError, GodotRunStateError } from '../src/run.ts'
import { LowMemoryError, TooManyRunsError } from '../src/runs.ts'
import { GodotRuntimeError } from '../src/runtime.ts'
import { GodotScriptError } from '../src/script.ts'
import { GodotVideoError } from '../src/video.ts'
import { GodotWebCheckError } from '../src/web-check.ts'
import { callTool, compose, text, type Composition, type CompositionOptions } from './composition.ts'

const posix = process.platform === 'win32' ? describe.skip : describe

let composition: Composition | undefined
afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

async function setup(options: CompositionOptions = {}): Promise<Composition> {
  composition = await compose(options)
  return composition
}

/** The name and code of a failed call's error, as a usage report reads them. */
async function failureOf(
  c: Composition, name: string, args: Record<string, unknown> = {},
): Promise<{ readonly name?: string; readonly code?: string }> {
  const result = await callTool(c, name, args)
  expect(result.isError, text(result)).toBe(true)
  return result.error?.info ?? {}
}

posix('the codes of failed Godot tool calls', () => {
  it('names a refused argument GODOT_ARGUMENT and a call without a running game GODOT_NOT_RUNNING', async () => {
    const c = await setup()
    expect(await failureOf(c, 'godot_eval', { expression: 'x', code: 'y' })).toEqual({ name: 'GodotError', code: 'GODOT_ARGUMENT' })
    expect(await failureOf(c, 'godot_run', { wait: 0 })).toEqual({ name: 'GodotError', code: 'GODOT_ARGUMENT' })
    expect(await failureOf(c, 'godot_input', { events: [{ kind: 'key' }] })).toMatchObject({ code: 'GODOT_ARGUMENT' })
    expect(await failureOf(c, 'godot_screenshot')).toEqual({ name: 'GodotRunStateError', code: 'GODOT_NOT_RUNNING' })
    expect(await failureOf(c, 'godot_logs')).toEqual({ name: 'GodotRunStateError', code: 'GODOT_NOT_RUNNING' })
  })

  it('names a game that did not keep running GODOT_GAME_ENDED', async () => {
    const c = await setup({ game: { game: { stderr: 'ERROR: cannot start\n', exitBeforeConnect: 2 } } })
    expect(await failureOf(c, 'godot_run')).toEqual({ name: 'GodotError', code: 'GODOT_GAME_ENDED' })
  })

  it('names code that stopped at an error SCRIPT_ERROR and a refused request GODOT_REQUEST_REFUSED, also with the report of new errors', async () => {
    const c = await setup({
      game: {
        game: {
          replies: { pause: 'error' },
          code: {
            'fail()': { error: 'the code stopped at an error:\n1: Invalid call', script: 'res://wasd_eval_2.gd' },
            'loud()': {
              logs: [{ level: 'error', message: 'elsewhere', file: 'res://player.gd', line: 1, time_ms: 1 }],
              error: 'the code stopped at an error:\n1: Invalid call',
              script: 'res://wasd_eval_3.gd',
            },
          },
        },
      },
    })
    expect((await callTool(c, 'godot_run')).isError).toBe(false)
    expect(await failureOf(c, 'godot_eval', { code: 'fail()' })).toEqual({ name: 'GodotCodeError', code: 'SCRIPT_ERROR' })
    expect(await failureOf(c, 'godot_control', { action: 'pause' })).toEqual({ name: 'GodotRequestError', code: 'GODOT_REQUEST_REFUSED' })
    // The closing report extends the message of a failure and keeps its code.
    const loud = await callTool(c, 'godot_eval', { code: 'loud()' })
    expect(text(loud)).toContain('New errors and warnings since your last Godot call:\n[error] res://player.gd:1: elsewhere')
    expect(loud.error?.info).toEqual({ name: 'HarnessError', code: 'SCRIPT_ERROR' })
  })
})

describe('the codes of the Godot error classes', () => {
  it('gives each class its code and keeps its name', () => {
    const shortage = { availableBytes: 512 * 1024 ** 2, requiredBytes: 1024 ** 3 }
    const cases: Array<[HarnessError, string, string]> = [
      [new TooManyRunsError(1), 'TooManyRunsError', 'GODOT_TOO_MANY_RUNS'],
      [new LowMemoryError('the game', shortage), 'LowMemoryError', 'LOW_MEMORY'],
      [new GodotRunStateError('The game is stopping.'), 'GodotRunStateError', 'GODOT_NOT_RUNNING'],
      [new GodotRequestError('The game did not answer tree within 1 s.', GODOT_ERROR.requestTimeout), 'GodotRequestError', 'GODOT_REQUEST_TIMEOUT'],
      [new GodotCodeError('the code stopped at an error', { file: 'res://wasd_eval_1.gd', throughSeq: 0 }), 'GodotCodeError', 'SCRIPT_ERROR'],
      [new GodotRuntimeError('RUNTIME_DOWNLOAD', 'Cannot reach the runtime.'), 'GodotRuntimeError', 'RUNTIME_DOWNLOAD'],
      [new GodotProjectError('No project.godot in /work.', '/work'), 'GodotProjectError', 'GODOT_PROJECT'],
      [new GodotInputError('events must be a list.'), 'GodotInputError', 'GODOT_ARGUMENT'],
      [new GodotUnavailableError('No Godot runtime.'), 'GodotUnavailableError', 'GODOT_UNAVAILABLE'],
      [new GodotScriptError('/work/a.gd is not a file.'), 'GodotScriptError', 'GODOT_SCRIPT_NOT_RUN'],
      [new GodotCheckError('The check stopped.'), 'GodotCheckError', 'GODOT_CHECK_FAILED'],
      [new GodotVideoError('The recording ended.'), 'GodotVideoError', 'GODOT_RECORDING_FAILED'],
      [new GodotExportError('No build.'), 'GodotExportError', 'GODOT_EXPORT_FAILED'],
      [new GodotTemplateError('Cannot reach the templates.'), 'GodotTemplateError', 'GODOT_EXPORT_TEMPLATE'],
      [new GodotAndroidToolchainError('No Android SDK.'), 'GodotAndroidToolchainError', 'GODOT_ANDROID_TOOLCHAIN'],
      [new GodotWebCheckError('No browser.'), 'GodotWebCheckError', 'GODOT_WEB_CHECK_FAILED'],
    ]
    for (const [error, name, code] of cases) {
      expect(error).toBeInstanceOf(HarnessError)
      expect({ name: error.name, code: error.code }).toEqual({ name, code })
    }
    const cause = new Error('EACCES')
    expect(new GodotCheckError('The check could not start.', { cause }).cause).toBe(cause)
  })
})

describe('restated', () => {
  const signal = new AbortController().signal

  it('keeps the code of a HarnessError, and gives a failure without one none', () => {
    const coded = argumentError('wait must be positive.')
    const longer = restated(coded, 'wait must be positive.\n\nNew errors.', signal)
    expect(longer).toBeInstanceOf(HarnessError)
    expect(longer).toMatchObject({ message: 'wait must be positive.\n\nNew errors.', code: 'GODOT_ARGUMENT', cause: coded })
    const plain = restated(new Error('boom'), 'boom\n\nNew errors.', signal)
    expect(plain).not.toBeInstanceOf(HarnessError)
    expect(plain).toMatchObject({ message: 'boom\n\nNew errors.' })
  })

  it('passes the call\'s cancellation through as it is', () => {
    const controller = new AbortController()
    const reason = { kind: 'cancelled' }
    controller.abort(reason)
    expect(restated(reason, 'more', controller.signal)).toBe(reason)
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    expect(restated(abort, 'more', signal)).toBe(abort)
  })
})
