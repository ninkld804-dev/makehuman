/**
 * A Host composition with the real Agent, tool, prompt, and subprocess services, the Godot plugin that runs the games,
 * the choice of engines, and the Unreal plugin.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type Model } from '@deepseek-ai/dsh-agent'
import { createInboxStub, createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { AttachmentId, type ImageAttachmentRef, type SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import GameEngines from '@deepseek-ai/dsh-game-engines'
import GodotController, { type Config as GodotConfig } from '@deepseek-ai/dsh-godot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime, { type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as Unreal from '../src/index.ts'
import { onComputer, type SeenComputer } from './fake-unreal.ts'

/** What a composition needs. */
export interface CompositionOptions {
  /** A folder of the spec's own, which holds the working directory and the plugins' data. */
  readonly root: string
  /** The plugin's configuration besides the data folder. */
  readonly config: Partial<Unreal.Config>
  /** The Godot plugin's configuration besides the data folder. */
  readonly godot?: Partial<GodotConfig>
  /** The engines that the user chose. Default: Unreal alone. */
  readonly engines?: 'godot' | 'unreal' | 'both' | null
  /** Whether the Session's model sees images. Default: true. */
  readonly vision?: boolean
  /** Whether the app stores images. Default: true. */
  readonly attachments?: boolean
  /** The subprocess service. Default: the computer's own. */
  readonly runtime?: typeof LocalSubprocessRuntime
  /** The computer that the Unreal plugin sees. Default: the real one. */
  readonly computer?: SeenComputer
}

/** A running composition owned by one spec. */
export interface Composition {
  readonly ctx: Context
  /** The Session's working directory. */
  readonly work: string
  /** The images that the tools attached, oldest first. */
  readonly images: readonly SaveImageAttachment[]
  readonly agent: Agent
  /** Dispose the Unreal plugin's fiber. */
  unload(): Promise<void>
  /** Dispose everything. */
  cleanup(): Promise<void>
}

/**
 * Register an Agent whose model is `vision` or `blind`.
 * @param ctx - the composition's context.
 * @param vision - whether the model sees images.
 * @param id - the Agent's Session.
 * @returns the live Agent.
 */
export async function liveAgent(ctx: Context, vision: boolean, id = SessionId('unreal-session')): Promise<Agent> {
  const scope = ctx.plugin(() => {})
  const model: Model = { current: () => ({ provider: 'test', model: vision ? 'vision' : 'blind' }), select: () => {} }
  const agent: Agent = {
    id, options: {}, session: await createUnpublishedSession(ctx, { id }), model, inbox: createInboxStub(), status: 'idle', ctx: scope.ctx,
    send: () => {}, followup: () => {}, steer: () => {}, inject: () => {}, cancel() {},
    runMaintenance: job => job(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  await ctx.agents.register(agent)
  return agent
}

/**
 * Compose the services and the plugins.
 * @param options - the folder, the configuration, and the optional services.
 * @returns the composition; call cleanup in teardown.
 */
export async function compose(options: CompositionOptions): Promise<Composition> {
  const { root, vision = true, engines = 'unreal' } = options
  const work = join(root, 'work')
  await mkdir(work, { recursive: true })
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx, work)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(options.runtime ?? LocalSubprocessRuntime)
  await ctx.plugin(TypertRegistry)
  const images: SaveImageAttachment[] = []
  if (options.attachments !== false) {
    ctx.provide('attachments', {
      async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
        images.push(input)
        return {
          attachmentId: AttachmentId(`image-${images.length}`), mediaType: input.mediaType, bytes: input.data.byteLength, width: 640, height: 360,
          ...input.name === undefined ? {} : { name: input.name },
        }
      },
    } as never)
  }
  ctx.provide('llm', {
    resolveModelInfo: async (_provider: string, model: string) => ({ id: model, inputModalities: model === 'vision' ? ['text', 'image'] : ['text'] }),
  } as never)
  await ctx.plugin(GameEngines, { engines })
  await ctx.plugin(GodotController, GodotController.Config({
    dataRoot: join(root, 'godot'), minAvailableMemoryBytes: 0, runMemoryBytes: 0, runCores: 0, scriptMemoryBytes: 0, scriptCores: 0, ...options.godot,
  }))
  // The plugin looks at the computer as it starts; the services that run its programs stay on the real one.
  const leave = options.computer === undefined ? undefined : onComputer(options.computer)
  const fiber = ctx.plugin(Unreal, Unreal.Config({ dataRoot: join(root, 'unreal'), ...options.config }))
  await fiber
  leave?.()
  return {
    ctx, work, images, agent: await liveAgent(ctx, vision),
    unload: () => fiber.dispose(),
    cleanup: () => ctx.fiber.dispose(),
  }
}

let calls = 0

/**
 * Call a tool as the composition's Agent.
 * @param composition - composition.
 * @param name - tool name.
 * @param args - arguments.
 * @param signal - cancellation.
 * @returns the settled result.
 */
export function callTool(
  composition: Composition, name: string, args: Record<string, unknown> = {}, signal: AbortSignal = new AbortController().signal,
): Promise<ToolExecutionResult> {
  calls += 1
  return executeToolFixture(composition.ctx, { signal, callId: ToolCallId(`unreal-${calls}`), name, arguments: args, agent: composition.agent })
}

/**
 * Join a result's text blocks.
 * @param result - tool result.
 * @returns the text.
 */
export function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}
