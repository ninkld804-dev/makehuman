/**
 * ElevenLabs for the agent: the `elevenlabs_voices`, `elevenlabs_speech`, `elevenlabs_sound_effect`, and
 * `elevenlabs_music` tools find voices for characters and save speech, sound effects, and music into the game project,
 * and `elevenlabs_clone_voice` and `elevenlabs_delete_voice` keep up to three voices cloned from the user's
 * recordings, for every Session and, through WASD Engine's MCP server, for other agents on the computer. One
 * `elevenlabs_sound_effect` call makes a whole set of sounds, `maxConcurrent` at a time across every call of the
 * plugin, and trims and levels each .wav. A clone in a Session waits for the user to confirm consent in WASD Engine's
 * approval prompt. The audio comes from the WASD Engine API at `apiOrigin`, which makes it with ElevenLabs and charges
 * it to the signed-in account's plan, so the tools need a signed-in account and no ElevenLabs key. Each piece of music
 * saved in a Godot project goes in that project's music record with the model that composed it. Activation makes no
 * request.
 *
 * Function plugin: named exports `name`, `inject`, `Config`, and `apply`.
 * @module @deepseek-ai/dsh-elevenlabs
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import type {} from '@deepseek-ai/dsh-attachment'
import { accountAccess, createLimiter, gatewayOrigin, modelSeesImages, sessionFiles } from '@deepseek-ai/dsh-game-mcp/kit'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import { AudioApi, waitingFetch } from './api.ts'
import { consentPrompt } from './consent.ts'
import { elevenLabsMcpProvider } from './mcp.ts'
import { MusicRecords } from './music-record.ts'
import { FINISH_MARGIN_MS } from './sound-effect.ts'
import { LOUDNESS_RANGE } from './sound-set.ts'
import { elevenLabsToolDefinitions, type CloneConsent, type ElevenLabsToolHost, type ElevenLabsToolSurface } from './tools.ts'

export type * from './types.ts'
export { AudioRequestError } from './api.ts'
export { CONSENT_STATEMENT, CONSENT_STATEMENT_VERSION } from './consent.ts'

/** Cordis plugin name. */
export const name = 'elevenlabs'

/** Services the plugin needs. */
export const inject = ['tools', 'workingDirectory']

/**
 * How much longer than the longest time limit of a tool its request waits for the API's answer and for each part of
 * the audio, so that the time limit, and not undici's own limits of 300 s, ends a generation that the API may still
 * charge.
 */
const ANSWER_MARGIN_MS = 60_000

/** Deployment configuration of the ElevenLabs tools. */
export interface Config {
  /** Origin of the WASD Engine API, the inference origin that the account sign-in releases its token to. */
  apiOrigin: string
  /** Time limit of one `elevenlabs_voices` call. */
  searchTimeoutMs: number
  /**
   * Time limit of the audio of one `elevenlabs_speech` call, which has 30 s more to save it, of one
   * `elevenlabs_clone_voice` call, and of each sound of an `elevenlabs_sound_effect` call.
   */
  generationTimeoutMs: number
  /** Time limit of the music of one `elevenlabs_music` call, which has 30 s more to save it. */
  musicTimeoutMs: number
  /**
   * Time limit of one `elevenlabs_sound_effect` call. No sound starts later than this less `generationTimeoutMs` and
   * 30 s, so it must be longer than both together.
   */
  batchTimeoutMs: number
  /** Most sounds one `elevenlabs_sound_effect` call makes. */
  maxItems: number
  /**
   * Most sounds made at once, shared by every call of the plugin on this computer, so that two agents that make sounds
   * at the same time never send the WASD Engine API more than its limit for one account.
   */
  maxConcurrent: number
  /** Most times one sound is tried again after busy answers. */
  busyRetries: number
  /** Most milliseconds one `elevenlabs_sound_effect` call waits on busy answers. */
  busyWaitMs: number
  /** Loudness in LUFS that each .wav sound effect is set to when the call names none. */
  defaultLoudness: number
}

/** Validates the configuration when the plugin loads. */
export const Config: z<Partial<Config>, Config> = z.object({
  apiOrigin: z.string().pattern(/^https?:\/\/\S+$/u).default('https://api.wasdengine.com'),
  searchTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
  generationTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS - FINISH_MARGIN_MS).default(210_000),
  musicTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS - FINISH_MARGIN_MS).default(660_000),
  batchTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(600_000),
  maxItems: z.natural().min(1).default(64),
  maxConcurrent: z.natural().min(1).default(2),
  busyRetries: z.natural().default(5),
  busyWaitMs: z.natural().max(MAX_TIMER_DELAY_MS).default(120_000),
  defaultLoudness: z.number().min(LOUDNESS_RANGE[0]).max(LOUDNESS_RANGE[1]).default(-20),
})

/**
 * The Session's own surface: paths relative to its working directory, consent confirmed by the user in WASD Engine's
 * approval prompt, which the Session's audit log records, and a set's picture kept as an attachment that the Session's
 * model receives.
 * @param ctx - plugin context with the optional approval, attachment, and model services.
 * @returns the surface.
 */
function sessionSurface(ctx: Context): ElevenLabsToolSurface {
  return {
    pathDescription: 'File to write, relative to the working directory, such as audio/voices/guard_halt.mp3.',
    soundPathDescription: 'For a single sound: file to write, relative to the working directory, such as audio/sfx/door_open.wav. Ends in .wav or .mp3.',
    soundFolderDescription: 'Folder that the items\' paths are relative to: absolute, or relative to the working directory.',
    soundItemPathDescription: 'File to write, relative to folder, or to the working directory without it. Ends in .wav or .mp3.',
    samplesDescription: 'Recordings to clone, each relative to the working directory, such as recordings/rhea-1.wav.',
    consentChannel: 'app',
    consentInstruction: 'WASD Engine asks the user to confirm that before anything is sent',
    async confirmClone(exec, name, files): Promise<CloneConsent> {
      const approval = ctx.get('approval')
      if (approval === undefined || exec.agent === undefined) return 'unavailable'
      const prompt = consentPrompt(name, files)
      const outcome = await approval.request({
        agent: exec.agent, toolName: 'elevenlabs_clone_voice', callId: exec.callId, reason: prompt.en, displayReason: prompt, signal: exec.signal,
      })
      switch (outcome) {
        case 'allowed-once': return 'confirmed'
        case 'rejected': return 'declined'
        case 'cancelled': return 'cancelled'
        case 'unavailable': return 'unavailable'
        default: throw new Error(`unexpected approval outcome ${JSON.stringify(outcome satisfies never)}`)
      }
    },
    seesImages: exec => modelSeesImages(ctx, exec),
    async keep(_exec, png, name) {
      const attachments = ctx.get('attachments')
      if (attachments === undefined) return []
      return [...await attachments.saveImages([{ data: png, mediaType: 'image/png', name }])]
    },
  }
}

/**
 * Register the ElevenLabs tools for this plugin's lifetime, and offer them to WASD Engine's MCP server while it runs.
 * @param ctx - plugin context with the tool registry and the working directory service.
 * @param config - validated configuration.
 * @throws Error when `apiOrigin` is not an HTTP or HTTPS origin, or when `batchTimeoutMs` leaves no time to start a
 * sound.
 */
export function apply(ctx: Context, config: Config): void {
  const apiOrigin = gatewayOrigin(config.apiOrigin, 'ElevenLabs')
  if (config.batchTimeoutMs <= config.generationTimeoutMs + FINISH_MARGIN_MS) {
    throw new Error(`ElevenLabs plugin: batchTimeoutMs must be longer than generationTimeoutMs and ${FINISH_MARGIN_MS} ms together, got ${config.batchTimeoutMs} and ${config.generationTimeoutMs}.`)
  }
  const longest = Math.max(config.searchTimeoutMs, config.generationTimeoutMs, config.musicTimeoutMs)
  const api = new AudioApi({
    apiOrigin,
    fetch: waitingFetch(Math.min(MAX_TIMER_DELAY_MS, longest + ANSWER_MARGIN_MS)),
    access: accountAccess(ctx),
  })
  const host: ElevenLabsToolHost = {
    api,
    making: new Set<string>(),
    searchTimeoutMs: config.searchTimeoutMs,
    generationTimeoutMs: config.generationTimeoutMs,
    musicTimeoutMs: config.musicTimeoutMs,
    batchTimeoutMs: config.batchTimeoutMs,
    maxItems: config.maxItems,
    maxConcurrent: config.maxConcurrent,
    // One limiter for both surfaces, so the Session's calls and connected agents' calls share its places.
    limiter: createLimiter(config.maxConcurrent),
    busyRetries: config.busyRetries,
    busyWaitMs: config.busyWaitMs,
    defaultLoudness: config.defaultLoudness,
    file: sessionFiles(ctx),
    music: new MusicRecords((error) => {
      ctx.logger.warn(`elevenlabs: could not update a project's music record: ${error instanceof Error ? error.message : String(error)}`)
    }),
  }
  for (const definition of elevenLabsToolDefinitions(host, sessionSurface(ctx))) ctx.tools.register(definition)
  // Agents connected through WASD Engine's MCP server get the same tools.
  ctx.inject(['gameMcp'], (inner) => {
    inner.effect(() => inner.gameMcp.provide(elevenLabsMcpProvider(host)), 'elevenlabs: game MCP tools')
  })
}
