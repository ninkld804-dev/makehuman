/**
 * Audio for the agent: the `audio_search` and `audio_review` tools list a game project's sound effects, dialogue, and
 * music and measure them as WASD Engine's Audio tab plays them, for every Session and, through WASD Engine's MCP
 * server, for other agents on the computer. `audio_review` with `path` asks the WASD Engine windows that may read the
 * calling Session to decode and measure the sound through the forwarded `game-audio/measure` request, which the Audio
 * tab's browser half answers with the measurements and a picture of the waveform and spectrogram; `show` emits
 * `game-audio/reveal`, which opens the sound in that Session's Audio tab. With `paths` it measures many sounds in one
 * table: `.wav` files on the Host, other formats through the same request. The `./audio` export holds the browser-safe
 * formats, header probe, decoders, measurements, and pictures that the Audio tab, the SuperCollider tools, and the
 * ElevenLabs tools share.
 *
 * Function plugin: named exports `name`, `inject`, `Config`, and `apply`.
 * @module @deepseek-ai/dsh-game-audio
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import { deadline, MAX_TIMER_DELAY_MS, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-attachment'
import { modelSeesImages } from '@deepseek-ai/dsh-game-mcp/kit'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { AudioProbe } from './audio/probe.ts'
import { AUDIO_ERROR } from './audio/errors.ts'
import { probeFile } from './files.ts'
import { audioMcpProvider } from './mcp.ts'
import { parseMeasureResult } from './result.ts'
import { audioToolDefinitions, NO_WINDOW_MESSAGE, type AudioToolHost, type AudioToolSurface } from './tools.ts'
import type { AudioMeasureResult } from './types.ts'

export type * from './types.ts'

/** Cordis plugin name. */
export const name = 'game-audio'

/** Services the plugin needs. */
export const inject = ['tools', 'workingDirectory']

/** Deployment configuration of the audio tools. */
export interface Config {
  /**
   * Time a window has to read, decode, and measure one sound for `audio_review`; the wait behind other calls' sounds,
   * which the windows measure one at a time, does not count.
   */
  measureTimeoutMs: number
  /** Longest stretch of each sound that one `audio_review` call measures, in seconds. */
  maxReviewSeconds: number
  /**
   * Largest file that a window, or the Host for a table's `.wav` file, reads to measure it, in bytes; the Host also
   * decodes at most this many bytes of one file's samples.
   */
  maxPreviewBytes: number
  /** Most sounds one `audio_review` call with `paths` measures in its table, and most paths it names. */
  maxReviewSounds: number
  /** Folders one project walk lists, the project folder included. */
  maxFolders: number
  /** Sounds one project walk collects. */
  maxSounds: number
}

/** Validates the configuration when the plugin loads. */
export const Config: z<Partial<Config>, Config> = z.object({
  measureTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(60_000),
  maxReviewSeconds: z.natural().min(1).default(300),
  maxPreviewBytes: z.natural().min(1).default(256 * 1024 * 1024),
  maxReviewSounds: z.natural().min(1).default(64),
  maxFolders: z.natural().min(1).default(2000),
  maxSounds: z.natural().min(1).default(5000),
})

/**
 * The message of a call whose window did not answer in time.
 * @param timeoutMs - the time limit.
 * @returns the message for the agent.
 */
function windowTimeoutMessage(timeoutMs: number): string {
  return `No WASD Engine window measured the sound within ${String(Math.round(timeoutMs / 1000))} s. Ask the user to keep WASD Engine's window open, then call audio_review again.`
}

/**
 * An Error for a rejection reason, keeping the message and code of an error object that crossed the Remote.
 * @param reason - what the work or the signal rejected with.
 * @returns the error.
 */
function asError(reason: unknown): Error {
  if (reason instanceof Error) return reason
  const message: unknown = typeof reason === 'object' && reason !== null ? Reflect.get(reason, 'message') : undefined
  const code: unknown = typeof reason === 'object' && reason !== null ? Reflect.get(reason, 'code') : undefined
  return Object.assign(new Error(typeof message === 'string' ? message : String(reason)), typeof code === 'string' ? { code } : {})
}

/**
 * Wait for a promise unless a signal aborts first.
 * @param promise - the work, which keeps running when the wait ends early.
 * @param signal - ends the wait.
 * @returns the promise's value.
 * @throws the signal's reason when it aborts first, or the promise's failure.
 */
function settleBefore<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(asError(signal.reason))
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => { reject(asError(signal.reason)) }
    signal.addEventListener('abort', abort, { once: true })
    promise.then((value) => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    }, (error: unknown) => {
      signal.removeEventListener('abort', abort)
      reject(asError(error))
    })
  })
}

/**
 * Run work one call at a time, in the order the calls came.
 * @returns runs one call's work once the work of every call before it settled, or rejects with the call's signal's
 * reason, without running the work, when the signal aborts while it waits.
 */
function oneAtATime(): <T>(signal: AbortSignal, work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve()
  return async <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
    const ahead = last
    const settled = Promise.withResolvers<undefined>()
    last = ahead.then(() => settled.promise)
    try {
      // `ahead` never rejects, so the wait fails only when the call ends; the next call then waits for `ahead` alone.
      await settleBefore(ahead, signal).catch(() => { signal.throwIfAborted() })
      return await work()
    } finally {
      settled.resolve(undefined)
    }
  }
}

/** The method of the optional subagent service (`@deepseek-ai/dsh-subagent`'s `subagents`) that a reveal calls. */
interface SubagentTrees {
  rootOf(agent: Agent): Agent
}

/** The method of the Host's optional typert gateway (`@deepseek-ai/dsh-api-gateway`'s `typertGateway`) a review calls. */
interface WindowConnections {
  hasLiveClient(): boolean
}

/**
 * Whether the optional typert gateway is present with the method a review calls.
 * @param service - the service, or undefined.
 * @returns true when it has `hasLiveClient`.
 */
function isWindowConnections(service: unknown): service is WindowConnections {
  return typeof service === 'object' && service !== null && typeof Reflect.get(service, 'hasLiveClient') === 'function'
}

/**
 * Whether the optional subagent service is present with the method a reveal calls.
 * @param service - the service, or undefined.
 * @returns true when it has `rootOf`.
 */
function isSubagentTrees(service: unknown): service is SubagentTrees {
  return typeof service === 'object' && service !== null && typeof Reflect.get(service, 'rootOf') === 'function'
}

/**
 * The picture surface of the Session's own tools: the picture becomes an attachment that the Session's model receives,
 * and a model that does not accept images gets the figures alone.
 * @param ctx - plugin context with the optional attachment and model services.
 * @returns the surface.
 */
function sessionPictures(ctx: Context): AudioToolSurface {
  return {
    seesImages: exec => modelSeesImages(ctx, exec),
    async keep(_exec, png, imageName) {
      const attachments = ctx.get('attachments')
      if (attachments === undefined) return []
      return [...await attachments.saveImages([{ data: png, mediaType: 'image/png', name: imageName }])]
    },
  }
}

/**
 * Register the audio tools for this plugin's lifetime, and offer them to WASD Engine's MCP server while it runs.
 * @param ctx - plugin context with the tool registry and the working directory service.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const noWindow = (): Promise<AudioMeasureResult> => Promise.reject(new HarnessError(NO_WINDOW_MESSAGE, AUDIO_ERROR.window))
  // The gateway keeps a request that no window answers for a window that connects later, so a review asked while no
  // window is connected would wait out its time limit. Without the gateway the waterfall's fallback answers at once.
  const windowConnected = (): boolean => {
    const gateway: unknown = ctx.get('typertGateway')
    return !isWindowConnections(gateway) || gateway.hasLiveClient()
  }
  // Every window answers every review of a Session it may read, each one at a time, so the windows get one review at a
  // time and each review's time limit covers its own measuring, not its wait behind the others.
  const reviews = oneAtATime()
  // Probes by path, kept while the file's size and modification time stay the same; the plugin's scope owns them.
  const probes = new Map<string, { readonly key: string; readonly probe: AudioProbe | undefined }>()
  const host: AudioToolHost = {
    scanLimits: { maxFolders: config.maxFolders, maxSounds: config.maxSounds },
    maxReviewSeconds: config.maxReviewSeconds,
    maxPreviewBytes: config.maxPreviewBytes,
    maxReviewSounds: config.maxReviewSounds,
    async project(exec) {
      if (exec.agent === undefined) throw new HarnessError('The audio tools need a Session: they read its project folder.', AUDIO_ERROR.window)
      return await ctx.workingDirectory.ensure(exec.agent, exec.signal)
    },
    async probe(absolute, file) {
      const key = `${String(file.bytes)}:${String(file.modified)}`
      const known = probes.get(absolute)
      if (known?.key === key) return known.probe
      const probe = await probeFile(absolute, file.bytes)
      // The oldest entry leaves once the cache holds a walk's worth of sounds.
      if (!probes.has(absolute) && probes.size >= config.maxSounds) probes.delete(probes.keys().next().value ?? '')
      probes.set(absolute, { key, probe })
      return probe
    },
    windowConnected,
    async measure(agent, request, signal) {
      if (!windowConnected()) throw new HarnessError(NO_WINDOW_MESSAGE, AUDIO_ERROR.window)
      return await reviews(signal, async () => {
        // The window may have closed while the review waited.
        if (!windowConnected()) throw new HarnessError(NO_WINDOW_MESSAGE, AUDIO_ERROR.window)
        // A window that went away may never answer; this bound ends the wait, so the agent hears that no window
        // measured the sound.
        using bounded = deadline(signal, config.measureTimeoutMs, AUDIO_ERROR.window)
        let answer: unknown
        try {
          const asked = ctx.waterfall(scopeTarget(agent, agent), 'game-audio/measure', { ...request, agent, signal: bounded.signal }, noWindow)
          answer = await settleBefore(asked, bounded.signal)
        } catch (error) {
          signal.throwIfAborted()
          if (timeoutOf(bounded.signal) !== undefined) {
            throw new HarnessError(windowTimeoutMessage(config.measureTimeoutMs), AUDIO_ERROR.window)
          }
          if (error instanceof HarnessError) throw error
          // A window's failure keeps its message and code for the agent.
          const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
          throw new HarnessError(error instanceof Error ? error.message : String(error), typeof code === 'string' ? code : AUDIO_ERROR.measure, { cause: error })
        }
        return parseMeasureResult(answer)
      })
    },
    revealTarget(agent) {
      // The subagent service is optional, so this package relies only on the method it calls.
      const subagents: unknown = ctx.get('subagents')
      if (!isSubagentTrees(subagents)) return agent
      try {
        return subagents.rootOf(agent)
      } catch (error) {
        // An independently resumed child has no live tree root; its own Session shows the sound.
        if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'UNAUTHORIZED') return agent
        throw error
      }
    },
    reveal(reveal) {
      ctx.emit('game-audio/reveal', reveal)
    },
  }
  ctx.effect(() => () => { probes.clear() }, 'game-audio: header probes')
  for (const definition of audioToolDefinitions(host, sessionPictures(ctx))) ctx.tools.register(definition)
  // Agents connected through WASD Engine's MCP server get the same tools.
  ctx.inject(['gameMcp'], (inner) => {
    inner.effect(() => inner.gameMcp.provide(audioMcpProvider(host)), 'game-audio: game MCP tools')
  })
}
