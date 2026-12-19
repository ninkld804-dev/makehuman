/**
 * REAL-composition proof: a test-only `cordis.yml` boots the model, Session, tool, prompt, executor, Agent, agent loop,
 * filesystem, working directory, and Typert registry rows and the shipped `devlog` row through the vendored Loader. A
 * scripted Session model, whose system prompt holds the `devlog` section, calls `devlog_add` with a recording in the game
 * project: the recording moves into `devlog/videos/` under the day's date and the entry's title, `devlog/DEVLOG.md` holds
 * the entry with its link, and the result reaches the Session model. The `devlog` Remote's service then lists the entry
 * with its clip for the Create devlog dialog, and starts a devlog video of it in `devlog/episodes/`.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as AgentRegistry from '@deepseek-ai/dsh-agent'
import * as AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import * as LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import * as Llm from '@deepseek-ai/dsh-llm'
import { createUserMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import * as SessionStore from '@deepseek-ai/dsh-session-store'
import * as PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionProjection from '@deepseek-ai/dsh-session-projection'
import * as SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as Tools from '@deepseek-ai/dsh-tools'
import * as TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { DEVLOG_HEADER } from '../src/devlog.ts'
import * as Devlog from '../src/index.ts'
import { sessionPrompt } from '../src/prompt.ts'

/** The fork's overlay that inserts the shipped `devlog` row. */
const GAME_TOOLS_OVERLAY = fileURLToPath(new URL('../../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml', import.meta.url))

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  vi.useRealTimers()
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** The shipped `devlog` row, as the game tools overlay inserts it. */
function shippedRow(): unknown {
  const row = loadOverlayPatches('devlog', GAME_TOOLS_OVERLAY)
    .flatMap(patch => patch.insert ?? [])
    .find(entry => entry.id === 'devlog')
  // No configuration: every profile keeps the devlog with the plugin's defaults.
  expect(row).toEqual({ id: 'devlog', name: '@deepseek-ai/dsh-devlog' })
  return row
}

/**
 * Boot the test composition through the Loader.
 * @param work - the game project, the Agents' working directory.
 * @returns the booted context.
 */
async function boot(work: string): Promise<Context> {
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', Llm],
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionData],
    ['@deepseek-ai/dsh-session-projection', SessionProjection],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', Tools],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop],
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-working-directory', WorkingDirectory],
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-devlog', Devlog],
  ])
  const configPath = join(root!, 'cordis.yml')
  // JSON is YAML, so each configuration and the shipped row keep their exact values.
  const row = (name: string, config?: unknown): string[] => [`- name: '${name}'`, ...config === undefined ? [] : [`  config: ${JSON.stringify(config)}`]]
  await writeFile(configPath, [
    ...row('@deepseek-ai/dsh-llm'),
    ...row('@deepseek-ai/dsh-session-store'),
    ...row('@deepseek-ai/dsh-session-data-persisted'),
    ...row('@deepseek-ai/dsh-session-projection'),
    ...row('@deepseek-ai/dsh-system-prompt'),
    ...row('@deepseek-ai/dsh-tools'),
    ...row('@deepseek-ai/dsh-tool-registry-native'),
    ...row('@deepseek-ai/dsh-agent'),
    ...row('@deepseek-ai/dsh-agent-loop', { agents: [] }),
    ...row('@deepseek-ai/dsh-fs-local', { cwd: work }),
    ...row('@deepseek-ai/dsh-working-directory', { defaultDirectory: work }),
    ...row('@deepseek-ai/dsh-typert-registry'),
    `- ${JSON.stringify(shippedRow())}`,
    '',
  ].join('\n'))
  const ctx = new Context()
  context = ctx
  ctx.baseUrl = `${pathToFileURL(root!).href}/`
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  // Entry trees call only the module loader's `import`; this one answers from the test's own imports.
  Reflect.set(ctx.loader, 'internal', {
    version: 'v2',
    import: (specifier: string): Promise<unknown> => modules.has(specifier)
      ? Promise.resolve(modules.get(specifier))
      : Promise.reject(new Error(`unexpected Loader import: ${specifier}`)),
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const unloaded = [...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)
  expect(unloaded.map(entry => entry.options.name)).toEqual([])
  return ctx
}

/**
 * The text of a request's message of one role.
 * @param request - the request.
 * @param role - the role.
 * @returns the text blocks of its first message of that role.
 */
function textOf(request: GenerateOptions | undefined, role: 'system' | 'tool'): string {
  const message = request?.messages.find(entry => entry.role === role)
  const content = message?.content ?? []
  return typeof content === 'string' ? content : content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

describe('devlog_add in a Loader-booted composition', () => {
  it('shows the Session\'s model the devlog section and files its recording with the entry in the project\'s devlog', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-devlog-loader-'))
    const work = join(root, 'game')
    await mkdir(join(work, 'recordings'), { recursive: true })
    await writeFile(join(work, 'recordings', 'Game 2026-11-30 14-05-00.mp4'), 'video')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 30, 14, 6, 0))
    const ctx = await boot(work)

    const model = new MockAdapter([
      toolCallResponse('devlog-1', 'devlog_add', {
        title: 'Double jump',
        details: 'The player can jump again in mid-air.\n- Second jump: 70% of the first',
        media: ['recordings/Game 2026-11-30 14-05-00.mp4'],
      }),
      textResponse('Added it to the devlog.'),
    ])
    ctx.llm.registerAdapter(['mock'], model)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('devlog'), meta: { cwd: work }, agentOptions: { provider: 'mock', model: 'mock' } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Add a double jump.' }], source: { kind: 'user' } }))
    await Promise.resolve()
    await agent.whenIdle()

    expect(model.requests).toHaveLength(2)
    const [first, followUp] = model.requests
    expect(textOf(first, 'system')).toContain(sessionPrompt(false))
    expect(first?.tools?.map(tool => tool.name)).toContain('devlog_add')
    expect(textOf(followUp, 'tool')).toBe(`Added "Double jump" to devlog/DEVLOG.md in ${await realpath(work)} under 2026-11-30.\n`
      + '- devlog/videos/2026-11-30-double-jump.mp4, moved from recordings/Game 2026-11-30 14-05-00.mp4')
    expect(await readFile(join(work, 'devlog', 'DEVLOG.md'), 'utf8')).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Double jump\n\n`
      + 'The player can jump again in mid-air.\n- Second jump: 70% of the first\n\n'
      + 'Video: [videos/2026-11-30-double-jump.mp4](videos/2026-11-30-double-jump.mp4)\n')
    expect(await readFile(join(work, 'devlog', 'videos', '2026-11-30-double-jump.mp4'), 'utf8')).toBe('video')
    await expect(stat(join(work, 'recordings', 'Game 2026-11-30 14-05-00.mp4'))).rejects.toThrow()

    const signal = new AbortController().signal
    const clip = 'devlog/videos/2026-11-30-double-jump.mp4'
    const view = await ctx.devlog.project(work, signal)
    expect(view.entries).toEqual([{
      date: '2026-11-30', title: 'Double jump', occurrence: 1, summary: 'The player can jump again in mid-air.', media: [{ path: clip, kind: 'video', exists: true }],
    }])
    const started = await ctx.devlog.startEpisode(work, { entries: [{ date: '2026-11-30', title: 'Double jump', media: [clip] }], format: 'landscape', notes: '' }, signal)
    expect(started).toEqual({ folder: 'devlog/episodes/2026-11-30', number: 1, entries: [{ date: '2026-11-30', title: 'Double jump', media: [clip] }] })
    expect(JSON.parse(await readFile(join(work, started.folder, 'episode.json'), 'utf8'))).toMatchObject({ number: 1, format: 'landscape' })
  })
})
