/**
 * REAL-composition proof: a test-only `cordis.yml` boots the model, Session, tool, prompt, executor, Agent, agent loop,
 * filesystem, working directory, and local attachment rows, a fake account sign-in, and the `image-generation` row with
 * a loopback WASD Engine API and a data folder through the vendored Loader. A scripted Session model that sees images
 * calls `image_generate` with a set of two transparent icons in a Godot project: the API receives one request per image
 * with the account's token and a transparent background, the icons land in the project fitted, the picture of the set lands in the
 * project's `.wasdengine/sheets` beside the files that keep it out of the game and of git, and the Session model
 * receives the result's text and the picture. Signed out, the tool result asks for a sign-in before any request.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as AgentRegistry from '@deepseek-ai/dsh-agent'
import * as AgentLoop from '@deepseek-ai/dsh-agent-loop'
import * as LocalAttachments from '@deepseek-ai/dsh-attachment-local'
import * as LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { SHEETS_GITIGNORE } from '@deepseek-ai/dsh-game-mcp/kit'
import * as Llm from '@deepseek-ai/dsh-llm'
import { createUserMessage, type GenerateOptions, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import * as SessionStore from '@deepseek-ai/dsh-session-store'
import * as PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionProjection from '@deepseek-ai/dsh-session-projection'
import * as SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as Tools from '@deepseek-ai/dsh-tools'
import * as WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as ImageGeneration from '../src/index.ts'
import { drawnImage, fakeImage, startFakeImageApi, type FakeImageApi } from './fixtures.ts'

/** The account token the fake sign-in releases to the loopback API. */
const TOKEN = 'wasd-account-token'

/** The fake account sign-in. */
interface FakeAccount {
  signedIn: boolean
}

/** One booted composition. */
interface Booted {
  readonly ctx: Context
  readonly api: FakeImageApi
  readonly account: FakeAccount
  /** The Godot project, the Agents' working directory. */
  readonly work: string
}

/** A scripted model that takes images, so a tool result's picture reaches it. */
class SeeingAdapter extends MockAdapter {
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { ...await super.resolveModel(provider, model), inputModalities: ['text', 'image'] }
  }
}

let root: string | undefined
let context: Context | undefined
let loopback: FakeImageApi | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  await loopback?.close()
  loopback = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/**
 * Boot the test composition through the Loader.
 * @returns the booted context, the loopback API, the fake sign-in, and the game project.
 */
async function boot(): Promise<Booted> {
  root = await mkdtemp(join(tmpdir(), 'dsh-image-generation-loader-'))
  const work = join(root, 'game')
  const home = join(root, 'home')
  const data = join(root, 'data')
  await mkdir(work)
  await writeFile(join(work, 'project.godot'), '')
  const api = await startFakeImageApi()
  loopback = api
  const account: FakeAccount = { signedIn: true }
  const accountPlugin = {
    name: 'test-deepseek-account',
    apply(ctx: Context) {
      ctx.provide('deepseekAccount', {
        resolveRequestCredential: (url: string) => Promise.resolve(account.signedIn && url.startsWith(api.origin)
          ? { headers: { 'x-dsh-auth-token': TOKEN }, revoked: new AbortController().signal, reject: () => Promise.resolve() }
          : undefined),
        getState: () => Promise.resolve({ status: account.signedIn ? 'credential-stored' : 'signed-out' }),
      } as never)
    },
  }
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
    ['@deepseek-ai/dsh-attachment-local', LocalAttachments],
    ['@test/deepseek-account', accountPlugin],
    ['@deepseek-ai/dsh-image-generation', ImageGeneration],
  ])
  const configPath = join(root, 'cordis.yml')
  // JSON is YAML, so each configuration keeps its exact values.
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
    ...row('@deepseek-ai/dsh-attachment-local', { dshHome: home }),
    ...row('@test/deepseek-account'),
    ...row('@deepseek-ai/dsh-image-generation', { apiOrigin: api.origin, dataRoot: data }),
    '',
  ].join('\n'))
  const ctx = new Context()
  context = ctx
  ctx.baseUrl = `${pathToFileURL(root).href}/`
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
  return { ctx, api, account, work }
}

/** The tool message a model request carries. */
function toolMessage(request: GenerateOptions | undefined): { readonly text: string; readonly types: readonly string[] } {
  const content = request?.messages.find(entry => entry.role === 'tool')?.content ?? []
  return {
    text: content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'),
    types: content.map(block => block.type),
  }
}

/**
 * Run one turn of a Session whose scripted model calls `image_generate` once, then answers.
 * @param booted - the composition.
 * @param id - the Session's id, which also names its model route.
 * @param args - the call's arguments.
 * @returns the Session model's requests.
 */
async function generateTurn(booted: Booted, id: string, args: Record<string, unknown>): Promise<GenerateOptions[]> {
  const model = new SeeingAdapter([toolCallResponse(`${id}-images`, 'image_generate', args), textResponse('Done.')])
  booted.ctx.llm.registerAdapter([`mock-${id}`], model)
  const { agent } = await booted.ctx.agents.create({
    sessionId: SessionId(id), meta: { cwd: booted.work }, agentOptions: { provider: `mock-${id}`, model: 'mock' },
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Make the coin and gem icons.' }], source: { kind: 'user' } }))
  await Promise.resolve()
  await agent.whenIdle()
  expect(model.requests).toHaveLength(2)
  return model.requests
}

const ICONS = {
  folder: 'assets/icons', style: 'Flat vector game icon, thick outline.', transparent: true, width: 64, height: 64,
  items: [{ path: 'coin.png', prompt: 'a gold coin' }, { path: 'gem.png', prompt: 'a red gem' }],
}

describe('image_generate in a Loader-booted composition', () => {
  it('makes a set with the account\'s token, saves it into the game project, and shows the Session model the picture', async () => {
    const booted = await boot()
    booted.api.image = await fakeImage(await drawnImage(512, 512, '<circle cx="256" cy="256" r="150" fill="#c81e28"/>'))
    const [first, followUp] = await generateTurn(booted, 'icons', ICONS)
    expect(first?.tools?.some(tool => tool.name === 'image_generate')).toBe(true)

    const { api, work } = booted
    expect(api.requests.map(request => [request.path, request.token, String(request.body.prompt).split('\n')[0]])).toEqual([
      ['/v1/images/generate', TOKEN, 'Flat vector game icon, thick outline.'],
      ['/v1/images/generate', TOKEN, 'Flat vector game icon, thick outline.'],
    ])
    for (const name of ['coin.png', 'gem.png']) {
      const meta = await sharp(join(work, 'assets', 'icons', name)).metadata()
      expect([meta.format, meta.width, meta.height, meta.hasAlpha], name).toEqual(['png', 64, 64, true])
    }
    const sheets = join(work, '.wasdengine', 'sheets')
    expect((await readdir(sheets)).sort()).toEqual(['.gdignore', '.gitignore', 'icons-1.jpg'])
    expect(await readFile(join(sheets, '.gitignore'), 'utf8')).toBe(SHEETS_GITIGNORE)

    // Two cells of 256 px, four times the icons' 64 px, one above the other.
    const result = toolMessage(followUp)
    expect(result.types).toEqual(['text', 'image'])
    expect(result.text.replace(/ in \d+ s, /u, ' in <time>, ')).toBe([
      'Made 2 images (Nano Banana 3, 1K, 1:1) in <time>, 2 at a time. Each has a transparent background, with its art fitted to 64×64.',
      'In assets/icons: 1 coin.png, 2 gem.png',
      `Picture: ${join(sheets, 'icons-1.jpg')} (272×536), numbered as above.`,
    ].join('\n'))
  })

  it('asks for a sign-in while signed out, before any request', async () => {
    const booted = await boot()
    booted.account.signedIn = false
    const [, followUp] = await generateTurn(booted, 'signed-out', ICONS)
    expect(toolMessage(followUp).text).toBe('Error: No image was made: WASD Engine is signed out, and images are made through the signed-in '
      + 'account. Ask the user to sign in to WASD Engine, then try again.')
    expect(booted.api.requests).toEqual([])
    expect(await readdir(booted.work)).toEqual(['project.godot'])
  })
})
