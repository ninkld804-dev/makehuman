/**
 * A Host composition with the real Agent, tool, prompt, and executor services, a fake account sign-in, fake
 * attachment and model services, a fake WASD Engine API, and the image generation plugin loaded with its validated
 * configuration and a data folder of its own.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type Model } from '@deepseek-ai/dsh-agent'
import { createInboxStub, createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime, { type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import * as ImageGeneration from '../src/index.ts'
import { startFakeImageApi, type FakeImageApi } from './fixtures.ts'

/** The token the fake sign-in releases to the API origin. */
export const TOKEN = 'wasd-token-for-tests'

/** Input modalities of the fake model routes. */
const ROUTES: Readonly<Record<string, readonly string[]>> = { vision: ['text', 'image'], blind: ['text'] }

/** The fake account sign-in: whether it is signed in, and what the plugin asked of it. */
export interface FakeAccount {
  signedIn: boolean
  /** URLs the plugin asked a token for. */
  readonly resolved: string[]
  /** Tokens the plugin reported as refused. */
  readonly rejected: string[]
}

/** One image the fake attachment store saved. */
export interface SavedAttachment {
  readonly data: Uint8Array
  readonly mediaType: string
  readonly name?: string
}

/** A running composition owned by one spec. */
export interface Composition {
  readonly ctx: Context
  readonly api: FakeImageApi
  readonly account: FakeAccount
  /** The Agent's working directory. */
  readonly work: string
  /** The plugin's data folder. */
  readonly data: string
  /** Images the attachment store saved. */
  readonly saved: SavedAttachment[]
  /** The calling Agent, whose model accepts images. */
  readonly agent: Agent
  /** An Agent whose model accepts text only. */
  readonly blind: Agent
  /** Dispose the image generation plugin's fiber. */
  unload(): Promise<void>
  cleanup(): Promise<void>
}

async function fakeAgent(ctx: Context, id: string, model: string): Promise<Agent> {
  const scope = ctx.plugin(() => {})
  const sessionId = SessionId(id)
  const route = { provider: 'test', model }
  const selection: Model = { current: () => route, select: () => {} }
  const agent: Agent = {
    id: sessionId, options: {}, session: await createUnpublishedSession(ctx, { id: sessionId }), model: selection, inbox: createInboxStub(), status: 'idle', ctx: scope.ctx,
    send: () => {}, followup: () => {}, steer: () => {}, inject: () => {}, cancel() {},
    runMaintenance: job => job(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  await ctx.agents.register(agent)
  return agent
}

/**
 * Compose the services, a fake API, a signed-in account whose token goes only to the fake's origin, and the plugin.
 * @param config - plugin configuration beside the fake's origin and the data folder.
 * @returns the composition; call cleanup in teardown.
 */
export async function compose(config: Partial<ImageGeneration.Config> = {}): Promise<Composition> {
  const api = await startFakeImageApi()
  const work = await mkdtemp(join(tmpdir(), 'dsh-image-generation-work-'))
  const data = await mkdtemp(join(tmpdir(), 'dsh-image-generation-data-'))
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx, work)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  const account: FakeAccount = { signedIn: true, resolved: [], rejected: [] }
  ctx.provide('deepseekAccount', {
    async getState() {
      return { status: account.signedIn ? 'credential-stored' : 'signed-out', links: { usageUrl: `${api.origin}/usage`, topUpUrl: `${api.origin}/top_up` }, attempt: null }
    },
    async resolveRequestCredential(url: string) {
      account.resolved.push(url)
      if (!account.signedIn || new URL(url).origin !== api.origin) return undefined
      return {
        headers: { 'x-dsh-auth-token': TOKEN },
        revoked: new AbortController().signal,
        async reject() { account.rejected.push(TOKEN) },
      }
    },
  } as never)
  const saved: SavedAttachment[] = []
  ctx.provide('attachments', {
    async saveImages(inputs: readonly SavedAttachment[]) {
      saved.push(...inputs)
      return inputs.map((input, index) => ({
        attachmentId: `a${String(saved.length - inputs.length + index + 1)}`, mediaType: input.mediaType, bytes: input.data.byteLength, width: 1, height: 1,
        ...input.name === undefined ? {} : { name: input.name },
      }))
    },
  } as never)
  ctx.provide('llm', {
    async resolveModelInfo(_provider: string, model: string) {
      return { id: model, inputModalities: ROUTES[model] }
    },
  } as never)
  const fiber = ctx.plugin(ImageGeneration, ImageGeneration.Config({ apiOrigin: api.origin, dataRoot: data, ...config }))
  await fiber
  const agent = await fakeAgent(ctx, 'owner', 'vision')
  const blind = await fakeAgent(ctx, 'blind', 'blind')
  return {
    ctx, api, account, work, data, saved, agent, blind,
    unload: () => fiber.dispose(),
    async cleanup() {
      await ctx.fiber.dispose()
      await api.close()
      await rm(work, { recursive: true, force: true })
      await rm(data, { recursive: true, force: true })
    },
  }
}

let calls = 0

/**
 * Call a tool as an Agent of the composition.
 * @param composition - composition.
 * @param name - tool name.
 * @param args - arguments.
 * @param agent - calling Agent; the composition's image-capable Agent by default.
 * @param signal - the caller's cancellation; none by default.
 * @returns the settled result.
 */
export function callTool(
  composition: Composition, name: string, args: Record<string, unknown> = {}, agent = composition.agent,
  signal = new AbortController().signal,
): Promise<ToolExecutionResult> {
  calls += 1
  return executeToolFixture(composition.ctx, { signal, callId: ToolCallId(`image-${String(calls)}`), name, arguments: args, agent })
}

/**
 * Join a result's text blocks.
 * @param result - tool result.
 * @returns the text.
 */
export function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}
