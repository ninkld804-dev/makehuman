/**
 * The Sculta tools against a real Sculta executable. Runs only when `SCULTA_BIN` names one, as in
 * `SCULTA_BIN=/path/to/sculta pnpm exec vitest run packages/gamedev/sculta/tests/real-binary.spec.ts`; CI builds the
 * executable in `.github/workflows/wasd-sculta-runtime.yml` and so does not need this.
 */
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ScultaRuntime } from '../src/runtime.ts'
import { scultaToolDefinitions } from '../src/tools.ts'
import { containing, anyNumber } from './helpers.ts'

const binary = process.env.SCULTA_BIN ?? ''

describe.skipIf(binary === '')('Sculta tools with the real executable', () => {
  let root: string
  let tools: Map<string, ToolDefinition>

  const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const definition = tools.get(name)
    if (definition === undefined) throw new Error(`no tool ${name}`)
    return await definition.execute(args, { signal: new AbortController().signal } as ToolRunContext) as Record<string, unknown>
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'sculta-real-'))
    await mkdir(join(root, 'project'))
    const runtime = new ScultaRuntime({ dataRoot: root, binaryPath: binary, runtimeVersion: 'test', manifestUrl: 'https://example.test/manifest.json', manifestSha256: '', downloadTimeoutMs: 1 })
    tools = new Map(scultaToolDefinitions({
      runtime, commandTimeoutMs: 30_000, downloadTimeoutMs: 1000, maxOutputBytes: 1 << 20, scratchRoot: join(root, 'scratch'),
      resolve: requested => Promise.resolve(requested === undefined ? join(root, 'project') : isAbsolute(requested) ? requested : resolve(root, 'project', requested)),
    }, {
      preview: async (_exec, load) => {
        await load(new AbortController().signal)
        return undefined
      },
    }).map(definition => [definition.name, definition]))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('models, exports, renders, converts, and inspects', async () => {
    const result = await call('sculta_eval', { script: 'part = box(2, 1, 0.5) | bevel("all", 0.05)', outputs: ['part.glb', 'part.step', 'part.png', 'part.svg'] })
    expect(result).toMatchObject({ parts: 1, report: containing('WT=ok') })
    for (const file of ['part.glb', 'part.step', 'part.png', 'part.svg']) expect((await stat(join(root, 'project', file))).size).toBeGreaterThan(100)
    expect((await readFile(join(root, 'project', 'part.png'))).subarray(1, 4).toString()).toBe('PNG')
    await call('sculta_export', { input: 'part.glb', outputs: ['part.usdz', 'part.vox', 'part.stl', 'part.3mf', 'part.ply'] })
    for (const file of ['part.usdz', 'part.vox', 'part.stl', 'part.3mf', 'part.ply']) expect((await stat(join(root, 'project', file))).size).toBeGreaterThan(100)
    expect(await call('sculta_render', { script: 'a = box(1, 1, 1)', view: 'iso', size: 128, path: 'iso.png' })).toMatchObject({ files: [{ bytes: anyNumber() }] })
    expect(await call('sculta_inspect', { script: 'a = box(1, 1, 1)\nb = box(1, 1, 1)' })).toMatchObject({ linted: true })
    expect(await call('sculta_spec', { topic: 'deform' })).toMatchObject({ spec: containing('') })
    expect(await call('sculta_inspect', { input: 'part.glb' })).toMatchObject({ linted: false, report: containing('V=24') })
    await expect(call('sculta_eval', { script: 'part = box(1, 1,' })).rejects.toMatchObject({ code: 'SCULTA_SCRIPT_FAILED' })
  })
})
