/** The Sculta command line: output planning, argument lists, observation parsing, exit codes, and the process runner. */
import { describe, expect, it } from 'vitest'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import {
  checkExit, convertArguments, evalArguments, inspectArguments, lintArguments, parseObservation, planOutputs, renderArguments, runProcess,
  specArguments, type EvalOptions,
} from '../src/cli.ts'
import { ScultaError } from '../src/errors.ts'
import { containing, errorWith } from './helpers.ts'

const OPTIONS: EvalOptions = { strict: true, scene: false, critique: false, fsRoot: '/work' }

describe('planOutputs', () => {
  it('sorts paths by the option that writes them, whatever the extension\'s case', () => {
    expect(planOutputs(['/w/a.glb', '/w/b.STEP', '/w/c.png', '/w/d.svg', '/w/e.vox', '/w/f.usdz'])).toEqual({
      meshes: ['/w/a.glb', '/w/b.STEP', '/w/e.vox', '/w/f.usdz'], render: '/w/c.png', draw: '/w/d.svg',
    })
    expect(planOutputs([])).toEqual({ meshes: [] })
  })

  it('refuses what Sculta cannot write, naming Blender for the formats that need it', () => {
    expect(() => planOutputs(['/w/a.fbx'])).toThrow(/cannot write \.fbx without Blender/u)
    expect(() => planOutputs(['/w/a.blend'])).toThrow(ToolArgsError)
    expect(() => planOutputs(['/w/a.txt'])).toThrow(/no supported extension/u)
    expect(() => planOutputs(['/w/noextension'])).toThrow(ToolArgsError)
  })

  it('refuses a second preview, a second blueprint, and a repeated path', () => {
    expect(() => planOutputs(['/w/a.png', '/w/b.png'])).toThrow(/Only one \.png/u)
    expect(() => planOutputs(['/w/a.svg', '/w/b.svg'])).toThrow(/Only one \.svg/u)
    expect(() => planOutputs(['/w/a.glb', '/w/a.glb'])).toThrow(/appears twice/u)
  })
})

describe('argument lists', () => {
  it('builds eval with strict evaluation, file access confined to the project, and each output on its option', () => {
    expect(evalArguments(OPTIONS, planOutputs(['/w/a.glb', '/w/a.step', '/w/p.png', '/w/b.svg']), { view: 'iso', size: 256 })).toEqual([
      'eval', '--strict', '--fs-root', '/work', '--out', '/w/a.glb', '--out', '/w/a.step', '--render', '/w/p.png', '--view', 'iso', '--size', '256', '--draw', '/w/b.svg', '-',
    ])
  })

  it('forbids file access when no root is given, and passes every evaluation option', () => {
    expect(evalArguments({ strict: false, scene: true, critique: true, unit: 'mm', pivot: 'base', smooth: 0 }, { meshes: [] }, {})).toEqual([
      'eval', '--no-strict', '--unit', 'mm', '--no-fs', '--scene', '--critique', '--pivot', 'base', '--smooth', '0', '-',
    ])
  })

  it('builds render, lint, inspect, spec, and convert', () => {
    expect(renderArguments(OPTIONS, '/s/p.png', { view: 'quad' })).toEqual(['render', '--strict', '--fs-root', '/work', '--view', 'quad', '--out', '/s/p.png', '-'])
    expect(lintArguments({ ...OPTIONS, critique: true }, 'print')).toEqual(['lint', '--strict', '--fs-root', '/work', '--profile', 'print', '-'])
    expect(inspectArguments('/w/a.glb', 'mm')).toEqual(['inspect', '--unit', 'mm', '/w/a.glb'])
    expect(inspectArguments('/w/a.glb', undefined)).toEqual(['inspect', '/w/a.glb'])
    expect(specArguments(undefined)).toEqual(['spec'])
    expect(specArguments('deform')).toEqual(['spec', 'deform'])
    expect(convertArguments('/w/in.fbx', ['/w/a.glb', '/w/p.png'], {
      merge: true, fromUnit: 'in', toUnit: 'mm', extrude: 5, section: 0.5, voxelResolution: 64,
    }, { view: 'front', size: 128 })).toEqual([
      'convert', '--from-unit', 'in', '--to-unit', 'mm', '--merge', '--extrude', '5', '--section', '0.5', '--voxel-res', '64', '--view', 'front', '--size', '128',
      '--out', '/w/a.glb', '--out', '/w/p.png', '--', '/w/in.fbx',
    ])
    expect(convertArguments('/w/in.glb', ['/w/a.stl'], { merge: false }, {})).toEqual(['convert', '--out', '/w/a.stl', '--', '/w/in.glb'])
  })
})

describe('parseObservation', () => {
  it('reads the first line of Sculta\'s report', () => {
    expect(parseObservation('OK [0.19ms] parts=2\n- a: V=8\n')).toEqual({ ok: true, parts: 2, elapsedMs: 0.19, text: 'OK [0.19ms] parts=2\n- a: V=8' })
  })

  it('keeps the text of a report that is not an observation', () => {
    expect(parseObservation('ERR: line 1: nope')).toEqual({ ok: false, parts: undefined, elapsedMs: undefined, text: 'ERR: line 1: nope' })
  })
})

describe('checkExit', () => {
  it('passes exit code 0 and names every other code', () => {
    expect(() => { checkExit({ code: 0, stdout: '', stderr: '' }) }).not.toThrow()
    expect(() => { checkExit({ code: 1, stdout: '', stderr: 'ERR: line 2: bad' }) })
      .toThrow(errorWith({ code: 'SCULTA_SCRIPT_FAILED', message: containing('ERR: line 2: bad') }))
    expect(() => { checkExit({ code: 2, stdout: '', stderr: 'ERR: unknown' }) }).toThrow(errorWith({ code: 'SCULTA_USAGE' }))
    expect(() => { checkExit({ code: 3, stdout: 'WT!=ok', stderr: '' }) })
      .toThrow(errorWith({ code: 'SCULTA_STRICT_FAILED', message: containing('WT!=ok') }))
  })

  it('cuts a very long report', () => {
    expect(() => { checkExit({ code: 1, stdout: '', stderr: 'x'.repeat(10_000) }) }).toThrow(/x…$/u)
  })
})

describe('runProcess', () => {
  const limits = { cwd: process.cwd(), timeoutMs: 10_000, maxOutputBytes: 1024 * 1024 }

  it('writes standard input and returns the exit code and both texts', async () => {
    const script = 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write("in:"+s);process.stderr.write("warn");process.exit(3)})'
    expect(await runProcess(process.execPath, ['-e', script], { ...limits, stdin: 'hello', signal: new AbortController().signal })).toEqual({ code: 3, stdout: 'in:hello', stderr: 'warn' })
  })

  it('fails as SCULTA_START_FAILED for a missing executable', async () => {
    await expect(runProcess('/nonexistent/sculta', [], { ...limits, signal: new AbortController().signal })).rejects.toMatchObject({ code: 'SCULTA_START_FAILED' })
  })

  it('ends a process that runs too long and one that prints too much', async () => {
    await expect(runProcess(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { ...limits, timeoutMs: 100, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'SCULTA_TIMED_OUT' })
    await expect(runProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(5000));setTimeout(()=>{},60000)'], { ...limits, maxOutputBytes: 1024, signal: new AbortController().signal }))
      .rejects.toBeInstanceOf(ScultaError)
  })

  it('ends a process when the call is cancelled, with the reason, and never starts after cancellation', async () => {
    const controller = new AbortController()
    const running = runProcess(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { ...limits, signal: controller.signal })
    setTimeout(() => { controller.abort(new Error('cancelled')) }, 50)
    await expect(running).rejects.toThrow('cancelled')
    await expect(runProcess(process.execPath, ['-e', ''], { ...limits, signal: controller.signal })).rejects.toThrow('cancelled')
  })
})
