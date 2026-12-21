/**
 * The Sculta tools against a stand-in executable, a POSIX shell script that writes the files its arguments name and
 * prints what Sculta prints, so each tool's argument lists, file handling, previews, and failures run without Sculta.
 */
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PreviewImage } from '@deepseek-ai/dsh-game-mcp/kit'
import { ScultaRuntime } from '../src/runtime.ts'
import { scultaToolDefinitions, type ScultaToolHost } from '../src/tools.ts'
import { containing } from './helpers.ts'

const FAKE = `#!/bin/sh
printf '%s\\n' "$@" > "$SCULTA_FAKE_ARGS"
input=$(cat)
printf '%s' "$input" > "$SCULTA_FAKE_STDIN"
write_outputs() {
prev=""
for arg in "$@"; do
  case "$prev" in --out|--render|--draw|-o) if [ "$SCULTA_FAKE_SKIP" != "$arg" ]; then printf 'DATA' > "$arg"; fi ;; esac
  prev="$arg"
done
}
case "$input" in *PARTIAL*) write_outputs "$@"; echo 'ERR: late failure' >&2; exit 1 ;; esac
case "$input" in *NONMANIFOLD*) echo 'WT!=ok NM=4'; exit 3 ;; esac
case "$input" in *SYNTAX*) echo 'ERR: line 1: unknown identifier' >&2; exit 1 ;; esac
case "$1" in
  spec) echo 'Sculta-Pipe (Z-up)'; exit 0 ;;
  inspect) echo 'OK [0.2ms]'; echo '- out: V=24'; exit 0 ;;
esac
write_outputs "$@"
echo 'OK [1.5ms] parts=1'
echo '- part: V=24 F=26 WT=ok'
`

const PREVIEW_REF: ImageAttachmentRef = { attachmentId: brandString<AttachmentId>('att-1'), mediaType: 'image/png', name: 'sculta-preview.png', bytes: 4, width: 1, height: 1 }

let root: string
let work: string
let previews: PreviewImage[]
let tools: Map<string, ToolDefinition>

const exec = (): ToolRunContext => ({ signal: new AbortController().signal }) as ToolRunContext

async function call(name: string, args: Record<string, unknown>, env: Record<string, string> = {}): Promise<Record<string, unknown>> {
  Object.assign(process.env, { SCULTA_FAKE_ARGS: join(root, 'args.txt'), SCULTA_FAKE_STDIN: join(root, 'stdin.txt'), SCULTA_FAKE_SKIP: '', ...env })
  const definition = tools.get(name)
  if (definition === undefined) throw new Error(`no tool ${name}`)
  return await definition.execute(args, exec()) as Record<string, unknown>
}

async function argv(): Promise<string[]> {
  return (await readFile(join(root, 'args.txt'), 'utf8')).trimEnd().split('\n')
}

describe.skipIf(process.platform === 'win32')('Sculta tools', () => {
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sculta-tools-'))
    work = join(root, 'project')
    await writeFile(join(root, 'fake-sculta'), FAKE)
    await chmod(join(root, 'fake-sculta'), 0o755)
    previews = []
    const host: ScultaToolHost = {
      runtime: new ScultaRuntime({ dataRoot: root, binaryPath: join(root, 'fake-sculta'), runtimeVersion: 'test', manifestUrl: 'https://example.test/manifest.json', downloadTimeoutMs: 1 }),
      commandTimeoutMs: 10_000, downloadTimeoutMs: 1000, maxOutputBytes: 1 << 20, scratchRoot: join(root, 'scratch'),
      workingDirectory: () => Promise.resolve(work),
    }
    await mkdir(work, { recursive: true })
    tools = new Map(scultaToolDefinitions(host, {
      preview: async (_exec, load) => { previews.push(await load(new AbortController().signal)); return PREVIEW_REF },
    }).map(definition => [definition.name, definition]))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('offers the five tools, whose descriptions steer modeling to Sculta and Cycles, FBX, and video to Blender', () => {
    expect([...tools.keys()]).toEqual(['sculta_eval', 'sculta_render', 'sculta_export', 'sculta_inspect', 'sculta_spec'])
    expect(tools.get('sculta_eval')?.description).toMatch(/Prefer this for 3D modeling/u)
    expect(tools.get('sculta_eval')?.description).toMatch(/Cycles rendering or baking, FBX or \.blend files, rigging and animation, or video/u)
    expect(tools.get('sculta_export')?.description).toMatch(/cannot write \.fbx or \.blend/u)
  })

  it('evaluates the script from standard input, writes each output into the project, and shows the PNG', async () => {
    const result = await call('sculta_eval', { script: 'part = box(1,1,1)', outputs: ['out/part.glb', 'out/part.step', 'out/part.png'], scene: true, unit: 'mm', view: 'iso' })
    expect(await argv()).toEqual([
      'eval', '--strict', '--unit', 'mm', '--fs-root', work, '--scene', '--out', join(work, 'out/part.glb'), '--out', join(work, 'out/part.step'),
      '--render', join(work, 'out/part.png'), '--view', 'iso', '-',
    ])
    expect(await readFile(join(root, 'stdin.txt'), 'utf8')).toBe('part = box(1,1,1)')
    expect(result).toMatchObject({
      parts: 1, elapsedMs: 1.5, preview: PREVIEW_REF,
      files: [{ path: join(work, 'out/part.glb'), bytes: 4 }, { path: join(work, 'out/part.step'), bytes: 4 }, { path: join(work, 'out/part.png'), bytes: 4 }],
    })
    expect(previews.map(image => [image.mediaType, image.data.toString()])).toEqual([['image/png', 'DATA']])
  })

  it('evaluates without outputs and writes nothing', async () => {
    expect(await call('sculta_eval', { script: 'a = box(1,1,1)', critique: true, strict: false })).toMatchObject({ files: [], report: containing('OK [1.5ms]') })
    expect(await argv()).toEqual(['eval', '--no-strict', '--fs-root', work, '--critique', '-'])
    expect(await readdir(work)).toEqual([])
  })

  it('turns Sculta\'s exit codes into errors that carry its text', async () => {
    await expect(call('sculta_eval', { script: 'NONMANIFOLD' })).rejects.toMatchObject({ code: 'SCULTA_STRICT_FAILED', message: containing('NM=4') })
    await expect(call('sculta_eval', { script: 'SYNTAX' })).rejects.toMatchObject({ code: 'SCULTA_SCRIPT_FAILED', message: containing('unknown identifier') })
  })

  it('refuses bad arguments before it starts Sculta', async () => {
    await expect(call('sculta_eval', { script: '  ' })).rejects.toThrow(/script is empty/u)
    await expect(call('sculta_eval', { script: 'x'.repeat(200_001) })).rejects.toThrow(/200000/u)
    await expect(call('sculta_eval', { script: 'a', outputs: ['a.fbx'] })).rejects.toThrow(/without Blender/u)
    await expect(call('sculta_eval', { script: 'a', smooth: 400 })).rejects.toThrow(/smooth/u)
    await expect(call('sculta_eval', { script: 'a', size: 9999 })).rejects.toThrow(/size/u)
    await expect(readFile(join(root, 'args.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refuses a path outside the working directory, relative or absolute, before it starts Sculta', async () => {
    const outside = join(root, 'elsewhere')
    await expect(call('sculta_eval', { script: 'a', outputs: ['../escape.glb'] })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_eval', { script: 'a', outputs: [join(outside, 'a.glb')] })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_render', { script: 'a', path: '../a.png' })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_export', { input: '/etc/passwd', outputs: ['a.glb'] })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_export', { input: '../in.glb', outputs: ['a.glb'] })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_inspect', { input: '/etc/passwd' })).rejects.toThrow(/outside the working directory/u)
    await expect(call('sculta_inspect', { input: '../a.glb' })).rejects.toThrow(/outside the working directory/u)
    await expect(readFile(join(root, 'args.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readdir(root)).not.toContain('elsewhere')
    // An absolute path inside the working directory is fine.
    expect(await call('sculta_eval', { script: 'a', outputs: [join(work, 'in/a.glb')] })).toMatchObject({ files: [{ bytes: 4 }] })
  })

  it('makes no folder for an export whose arguments are invalid', async () => {
    await expect(call('sculta_export', { script: 'a', outputs: ['new/a.txt'] })).rejects.toThrow(/no supported extension/u)
    await expect(call('sculta_export', { script: '', outputs: ['new/a.glb'] })).rejects.toThrow(/script is empty/u)
    await expect(call('sculta_export', { input: 'a.glb', outputs: ['new/a.glb'], voxelResolution: 1000 })).rejects.toThrow(/voxelResolution/u)
    expect(await readdir(work)).toEqual([])
  })

  it('removes the outputs that a failed run left, and keeps those that existed before', async () => {
    await writeFile(join(work, 'old.glb'), 'OLD')
    await expect(call('sculta_eval', { script: 'PARTIAL', outputs: ['old.glb', 'fresh/new.glb', 'fresh/new.png'] })).rejects.toMatchObject({ code: 'SCULTA_SCRIPT_FAILED' })
    expect(await readFile(join(work, 'old.glb'), 'utf8')).toBe('DATA')
    await expect(stat(join(work, 'fresh/new.glb'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(work, 'fresh/new.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('marks a render that keeps its PNG as unsafe to run beside another call', () => {
    const render = tools.get('sculta_render')
    expect(render?.isConcurrencySafe?.({ script: 'a' })).toBe(true)
    expect(render?.isConcurrencySafe?.({ script: 'a', path: 'a.png' })).toBe(false)
    expect(tools.get('sculta_eval')?.isConcurrencySafe?.({ script: 'a' }) ?? false).toBe(false)
  })

  it('fails when Sculta reports success but leaves an output unwritten', async () => {
    await expect(call('sculta_eval', { script: 'a', outputs: ['gone.glb'] }, { SCULTA_FAKE_SKIP: join(work, 'gone.glb') })).rejects.toMatchObject({ code: 'SCULTA_DISK_FAILED' })
  })

  it('renders a preview through a scratch file that it removes, or keeps it at path', async () => {
    const shown = await call('sculta_render', { script: 'a = box(1,1,1)', view: 'front', size: 128 })
    const args = await argv()
    expect(args.slice(0, 2)).toEqual(['render', '--strict'])
    expect(args).toEqual(expect.arrayContaining(['--view', 'front', '--size', '128']))
    expect(shown).toMatchObject({ files: [], preview: PREVIEW_REF })
    expect(await readdir(join(root, 'scratch'))).toEqual([])
    const kept = await call('sculta_render', { script: 'a = box(1,1,1)', path: 'shots/a.png' })
    expect(kept).toMatchObject({ files: [{ path: join(work, 'shots/a.png'), bytes: 4 }] })
    expect((await stat(join(work, 'shots/a.png'))).size).toBe(4)
    await expect(call('sculta_render', { script: 'a', path: 'a.glb' })).rejects.toThrow(/must end in \.png/u)
  })

  it('removes the scratch preview after a failed render', async () => {
    await expect(call('sculta_render', { script: 'SYNTAX' })).rejects.toMatchObject({ code: 'SCULTA_SCRIPT_FAILED' })
    expect(await readdir(join(root, 'scratch'))).toEqual([])
  })

  it('exports a script to several formats in one evaluation, or converts a file', async () => {
    await call('sculta_export', { script: 'a = box(1,1,1)', outputs: ['a.glb', 'a.usdz', 'a.vox'], scene: true })
    expect(await argv()).toEqual(['eval', '--strict', '--fs-root', work, '--scene', '--out', join(work, 'a.glb'), '--out', join(work, 'a.usdz'), '--out', join(work, 'a.vox'), '-'])
    const converted = await call('sculta_export', { input: 'models/in.obj', outputs: ['b.stl', 'b.svg'], fromUnit: 'in', unit: 'mm', merge: true, voxelResolution: 16 })
    expect(await argv()).toEqual([
      'convert', '--from-unit', 'in', '--to-unit', 'mm', '--merge', '--voxel-res', '16', '--out', join(work, 'b.stl'), '--out', join(work, 'b.svg'), '--', join(work, 'models/in.obj'),
    ])
    expect(converted).toMatchObject({ files: [{ path: join(work, 'b.stl') }, { path: join(work, 'b.svg') }] })
  })

  it('refuses an export without exactly one source or without outputs', async () => {
    await expect(call('sculta_export', { outputs: ['a.glb'] })).rejects.toThrow(/exactly one of script and input/u)
    await expect(call('sculta_export', { script: 'a', input: 'b.glb', outputs: ['a.glb'] })).rejects.toThrow(/exactly one/u)
    await expect(call('sculta_export', { script: 'a', outputs: [] })).rejects.toThrow(/outputs is empty/u)
    await expect(call('sculta_export', { input: 'a.glb', outputs: ['b.glb'], voxelResolution: 1000 })).rejects.toThrow(/voxelResolution/u)
  })

  it('inspects a file with inspect and a script with lint', async () => {
    expect(await call('sculta_inspect', { input: 'a.glb', unit: 'cm' })).toEqual({ report: 'OK [0.2ms]\n- out: V=24', linted: false })
    expect(await argv()).toEqual(['inspect', '--unit', 'cm', join(work, 'a.glb')])
    expect(await call('sculta_inspect', { script: 'a = box(1,1,1)', profile: 'print' })).toMatchObject({ linted: true })
    expect((await argv())[0]).toBe('lint')
    expect(await argv()).toEqual(expect.arrayContaining(['--profile', 'print']))
    await expect(call('sculta_inspect', {})).rejects.toThrow(/exactly one/u)
  })

  it('prints the language reference, or a topic', async () => {
    expect(await call('sculta_spec', {})).toEqual({ spec: 'Sculta-Pipe (Z-up)' })
    expect(await argv()).toEqual(['spec'])
    await call('sculta_spec', { topic: 'deform' })
    expect(await argv()).toEqual(['spec', 'deform'])
  })
})
