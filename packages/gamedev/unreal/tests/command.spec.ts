import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildFailure, runCommand, untilAborted, type CommandHost } from '../src/command.ts'
import { going } from './scratch.ts'

const ctx = new Context()
let host: CommandHost

beforeAll(async () => {
  await ctx.plugin(LocalSubprocessRuntime)
  host = { subprocess: ctx.subprocess, graceMs: 1000, outputBytes: 1024 }
})
afterAll(() => ctx.fiber.dispose())

const node = (script: string): readonly string[] => [process.execPath, '-e', script]

describe('runCommand', () => {
  it('returns how the command ended, the end of what it printed, and passes its environment', async () => {
    const script = 'process.stdout.write("x".repeat(2000) + process.env.UNREAL_TEST + String(process.env.ELECTRON_RUN_AS_NODE)); process.stderr.write("oops"); process.exitCode = 3'
    const result = await runCommand(host, { argv: node(script), cwd: '/', env: { UNREAL_TEST: 'yes' }, timeoutMs: 30_000, signal: going })
    expect(result).toMatchObject({ exitCode: 3, timedOut: false, stderr: 'oops' })
    expect(result.stdout).toMatch(/^x+yesundefined$/u)
    expect(result.stdout).toHaveLength(1024)
  })

  it('ends a command at its deadline', async () => {
    const result = await runCommand(host, { argv: node('setInterval(() => {}, 1000)'), cwd: '/', timeoutMs: 200, signal: going })
    expect(result).toMatchObject({ exitCode: null, timedOut: true })
  })

  it('ends a command that the caller cancels', async () => {
    const controller = new AbortController()
    const running = runCommand(host, { argv: node('setInterval(() => {}, 1000)'), cwd: '/', timeoutMs: 30_000, signal: controller.signal })
    controller.abort(new Error('never mind'))
    await expect(running).rejects.toThrow('never mind')
  })

  it('starts no command that the caller cancelled before, and fails with the caller\'s reason', async () => {
    const stopped = AbortSignal.abort(new Error('the plugin stopped'))
    const started = runCommand(host, { argv: node('process.exit(0)'), cwd: '/', timeoutMs: 30_000, signal: stopped })
    await expect(started).rejects.toThrow(/^the plugin stopped$/u)
  })
})

describe('untilAborted', () => {
  it('waits for the operation, and only as long as the caller does', async () => {
    expect(await untilAborted(Promise.resolve(7), going)).toBe(7)
    await expect(untilAborted(Promise.reject(new Error('failed')), going)).rejects.toThrow('failed')
    const controller = new AbortController()
    const { promise, resolve } = Promise.withResolvers<string>()
    const waiting = untilAborted(promise, controller.signal)
    controller.abort(new Error('enough'))
    await expect(waiting).rejects.toThrow('enough')
    await expect(untilAborted(promise, controller.signal)).rejects.toThrow('enough')
    resolve('done')
    expect(await promise).toBe('done')
  })
})

describe('buildFailure', () => {
  const result = (stdout: string, stderr = ''): Parameters<typeof buildFailure>[0] => ({ exitCode: 1, signal: null, timedOut: false, stdout, stderr })

  it('quotes the first errors of any of Unreal\'s tools, each once', () => {
    const errors = ['/a/B.cpp(12): error: x', '/a/B.cpp:12:3: error: y', 'ERROR: z', 'x.cs(1,2): error CS0103: w', 'a: error: 5', 'b: error: 6', 'c: error: 7']
    expect(buildFailure(result(['start', ...errors.slice(0, 4), errors[0]].join('\n'), errors.slice(4).join('\r\n')))).toBe(errors.slice(0, 6).join('\n'))
  })

  it('names what the linker does not find, with the code that uses it', () => {
    const output = [
      '[1/1] Link [Apple] libUnrealEditor-Race.dylib', 'Undefined symbols for architecture arm64:',
      '  "_LogRace", referenced from:', '      ARacer::Tick(float) in Racer.cpp.o', '      ...',
      '  "ARacer::Stop()", referenced from:', '      ARacer::Tick(float) in Racer.cpp.o',
      'ld: symbol(s) not found for architecture arm64', 'clang++: error: linker command failed with exit code 1 (use -v to see invocation)',
    ].join('\n')
    expect(buildFailure(result(output))).toBe([
      'undefined symbol "_LogRace", referenced from: ARacer::Tick(float) in Racer.cpp.o',
      'undefined symbol "ARacer::Stop()", referenced from: ARacer::Tick(float) in Racer.cpp.o',
      'ld: symbol(s) not found for architecture arm64',
      'clang++: error: linker command failed with exit code 1 (use -v to see invocation)',
    ].join('\n'))
    expect(buildFailure(result(`a: error: ${'x'.repeat(600)}`))).toBe(`a: error: ${'x'.repeat(490)}… (110 more characters)`)
  })

  it('quotes the errors of Microsoft\'s compiler and linker', () => {
    const errors = ['C:\\Race\\Source\\Racer.cpp(12): error C2065: \'Speed\': undeclared identifier', 'LINK : fatal error LNK1104: cannot open file \'C:\\Race\\Binaries\\Win64\\UnrealEditor-Race.dll\'']
    expect(buildFailure(result(['[1/4] Compile [x64] Racer.cpp', ...errors, 'Total execution time: 3.2 seconds'].join('\r\n')))).toBe(errors.join('\n'))
  })

  it('quotes the end of an output that names no error', () => {
    expect(buildFailure(result('1\n2\n3\n4\n5\n6\n\n7\nterrors: none\n'))).toBe('3\n4\n5\n6\n7\nterrors: none')
  })
})
