/**
 * A Host composition with the real tool, prompt, projection, executor, Agent, and Typert registry services, a working directory fixture
 * whose folder is the game project, a fake game MCP server, and the devlog plugin loaded with its validated
 * configuration.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type Model } from '@deepseek-ai/dsh-agent'
import { createInboxStub, createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { GameMcpProvider } from '@deepseek-ai/dsh-game-mcp'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime, { defineTool, type ToolDefinition, type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import DevlogService, { type Config } from '../src/index.ts'

/** A running composition owned by one spec. */
export interface Composition {
  readonly ctx: Context
  /** The providers the fake game MCP server offers. */
  readonly providers: readonly GameMcpProvider[]
  /** The Agent's working directory, the game project. */
  readonly work: string
  /** The calling Agent. */
  readonly agent: Agent
  /** Dispose the devlog plugin's fiber. */
  unload(): Promise<void>
  cleanup(): Promise<void>
}

/**
 * A tool that stands in for another plugin's, by its name.
 * @param name - the tool's name.
 * @returns the definition, not registered.
 */
export function fixtureTool(name: string): ToolDefinition {
  return defineTool({
    name, description: 'fixture', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: () => Promise.resolve('done'),
  })
}

async function fakeAgent(ctx: Context, id: string): Promise<Agent> {
  const scope = ctx.plugin(() => {})
  const sessionId = SessionId(id)
  const route = { provider: 'other', model: 'other' }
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
 * Compose the services, the fakes, and the plugin.
 * @param config - plugin configuration.
 * @returns the composition; call cleanup in teardown.
 */
export async function compose(config: Partial<Config> = {}): Promise<Composition> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-devlog-work-'))
  const ctx = new Context()
  provideWorkingDirectoryFixture(ctx, work)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(TypertRegistry)
  const providers: GameMcpProvider[] = []
  ctx.provide('gameMcp', {
    provide(provider: GameMcpProvider) {
      providers.push(provider)
      return () => { providers.splice(providers.indexOf(provider), 1) }
    },
  } as never)
  const fiber = ctx.plugin(DevlogService, DevlogService.Config(config))
  try {
    await fiber
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(work, { recursive: true, force: true })
    throw error
  }
  const agent = await fakeAgent(ctx, 'owner')
  return {
    ctx, providers, work, agent,
    unload: () => fiber.dispose(),
    async cleanup() {
      await ctx.fiber.dispose()
      await rm(work, { recursive: true, force: true })
    },
  }
}

let calls = 0

/**
 * Call `devlog_add`, as the composition's Agent unless `withAgent` is false.
 * @param composition - composition.
 * @param args - arguments.
 * @param withAgent - whether the call comes from the composition's Agent.
 * @returns the settled result.
 */
export function addEntry(composition: Composition, args: Record<string, unknown>, withAgent = true): Promise<ToolExecutionResult> {
  calls += 1
  return executeToolFixture(composition.ctx, {
    signal: new AbortController().signal, callId: ToolCallId(`devlog-${calls}`), name: 'devlog_add', arguments: args,
    ...withAgent ? { agent: composition.agent } : {},
  })
}

/**
 * The text of a result.
 * @param result - the result.
 * @returns its text blocks, joined.
 */
export function text(result: ToolExecutionResult): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}
