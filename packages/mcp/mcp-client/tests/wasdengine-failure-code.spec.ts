import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH } from '@deepseek-ai/dsh-tools'
import { syncTools, type ToolBridgeOptions } from '@deepseek-ai/dsh-mcp-client/src/tools.ts'
import { McpStatusCell } from '@deepseek-ai/dsh-mcp-client/src/status.ts'
import { FAILURE_CODE_META_KEY } from '@deepseek-ai/dsh-mcp-client/src/failure-code.ts'

const options: ToolBridgeOptions = {
  signal: new AbortController().signal,
  serverName: 'app',
  toolCallTimeoutMs: 60_000,
  registrar: new McpStatusCell(() => {}),
}

/** A client of one server whose `echo` tool answers every call with `result`. */
function clientAnswering(result: Record<string, unknown>): object {
  return {
    listTools: vi.fn(async () => ({ tools: [{ name: 'echo', inputSchema: { type: 'object' } }], nextCursor: undefined })),
    callTool: vi.fn(async () => ({ ...result })),
    getServerCapabilities: (): object => ({ tools: {} }),
    setNotificationHandler: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  }
}

/**
 * The error info and message of the call of a tool whose server answers with `result`.
 * @param redact - the redaction of a binding that sends secrets, as servers that the MCP manager registers have.
 */
async function failureOf(result: Record<string, unknown>, redact?: (text: string) => string): Promise<{ info: unknown; message: string }> {
  const ctx = new Context()
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await syncTools(clientAnswering(result) as never, ctx, redact === undefined ? options : { ...options, redact }, new Map())
  const outcome = await executeToolFixture(ctx, {
    signal: new AbortController().signal, callId: brandString<ToolCallId>('c1'), name: 'mcp__app__echo', arguments: {},
  })
  if (!outcome.isError) throw new Error('expected an error result')
  return { info: outcome.error.info, message: outcome.error.message }
}

describe('failure codes of MCP tool results', () => {
  it('fails a call with the code its error result names in _meta', async () => {
    const failure = await failureOf({
      isError: true,
      content: [{ type: 'text', text: 'The worker stopped.' }],
      _meta: { [FAILURE_CODE_META_KEY]: 'WORKER_TIMEOUT' },
    })
    expect(failure).toEqual({ info: { name: 'McpToolFailure', code: 'WORKER_TIMEOUT' }, message: 'The worker stopped.' })
  })

  it('keeps the code through a redacting binding, unless it holds a secret', async () => {
    const redact = (text: string): string => text.replaceAll('SECRET_TOKEN', '[redacted]')
    const result = (code: string): Record<string, unknown> => ({
      isError: true, content: [{ type: 'text', text: 'failed with SECRET_TOKEN' }], _meta: { [FAILURE_CODE_META_KEY]: code },
    })
    expect(await failureOf(result('WORKER_TIMEOUT'), redact))
      .toEqual({ info: { name: 'McpToolFailure', code: 'WORKER_TIMEOUT' }, message: 'failed with [redacted]' })
    expect(await failureOf(result('SECRET_TOKEN'), redact))
      .toEqual({ info: { name: 'McpToolError', code: 'MCP_TOOL_ERROR' }, message: 'failed with [redacted]' })
  })

  it.each([
    ['no _meta', undefined],
    ['no code', {}],
    ['a code that is not a string', { [FAILURE_CODE_META_KEY]: 42 }],
    ['a code in lower case', { [FAILURE_CODE_META_KEY]: 'worker_timeout' }],
    ['a code of 65 characters', { [FAILURE_CODE_META_KEY]: `A${'B'.repeat(64)}` }],
    ['the code of a cancelled call', { [FAILURE_CODE_META_KEY]: TOOL_ABORTED }],
    ['the code of a call cancelled before it ran', { [FAILURE_CODE_META_KEY]: TOOL_ABORTED_BEFORE_DISPATCH }],
  ])('keeps MCP_TOOL_ERROR for an error result with %s', async (_case, meta) => {
    const failure = await failureOf({ isError: true, content: [{ type: 'text', text: 'failed' }], ...meta === undefined ? {} : { _meta: meta } })
    expect(failure).toEqual({ info: { name: 'McpToolError', code: 'MCP_TOOL_ERROR' }, message: 'failed' })
  })
})
