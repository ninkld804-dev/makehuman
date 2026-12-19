/**
 * The `elevenlabs_sound_effect` tool: every sound effect of a set in one call, or one sound. The call's sounds are
 * checked and their files held before the first request; the sounds are made through the kit's set runner with the
 * plugin's limiter, so that every call of the plugin on this computer shares one number at once, and each sound is
 * finished and saved as it arrives. The result is one table of the set and, for a caller that sees images, one picture
 * of the waveforms.
 * @module @deepseek-ai/dsh-elevenlabs/src/sound-effect
 */
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { drawWaveformSheet, type WaveformColumns, type WaveformSound } from '@deepseek-ai/dsh-game-audio/audio'
import { encodePng } from '@deepseek-ai/dsh-game-audio/png'
import { drawLabel, runSet, textBlocks, writeWhole, type SetOutcome } from '@deepseek-ai/dsh-game-mcp/kit'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { AudioRequestError, classifyFailure, generateWithin } from './api.ts'
import { checkedFiles, ELEVENLABS_ERROR, ElevenLabsError } from './errors.ts'
import {
  finishSound, holdFiles, LOUDNESS_RANGE, MAX_SOUND_PROMPT_CHARACTERS, PEAK_CEILING_DBFS, planSounds, soundBody, SOUND_EFFECT_SCHEMA,
  type FinishedSound, type PlannedSound, type SoundEffectValue, type SoundRow,
} from './sound-set.ts'
import { describeSet, describeSingle, nothingMade } from './sound-text.ts'
import type { ElevenLabsToolHost, ElevenLabsToolSurface } from './tools.ts'
import type { ElevenLabsAudio } from './types.ts'

/**
 * Milliseconds that a call keeps after the time limit of its last sound, in a sound effect, speech, or music call: what
 * finishing and saving need once a sound arrives, so that the call's own time limit cuts off nothing that was paid for.
 */
export const FINISH_MARGIN_MS = 30_000

/** A single sound within this many milliseconds of the last one adds a line on making sounds as a set. */
const NUDGE_MS = 60_000

/** The name of a set's picture. */
const PICTURE_NAME = 'sound-effects.png'

/** What one sound of a set came to once it arrived. */
interface MadeSound {
  readonly row: SoundRow
  /** The panel of the saved sound, and its hits, for the set's picture. */
  readonly columns?: WaveformColumns
  readonly hits?: readonly number[]
}

/**
 * The row of a sound that was not saved: `timed_out` past its own time limit and `unanswered` when no audio came back
 * from a request that may have reached the API, both of which the API may have charged.
 * @param sound - the planned sound.
 * @param outcome - what the set made of it.
 * @param error - what its last attempt threw, if any.
 * @returns the row.
 */
function unmadeRow(sound: PlannedSound, outcome: Exclude<SetOutcome<MadeSound>, { readonly status: 'made' }>, error: unknown): SoundRow {
  const kind = outcome.status === 'failed' && error instanceof AudioRequestError ? error.kind : undefined
  const status = kind === 'timeout' ? 'timed_out' : kind === 'unanswered' ? 'unanswered' : outcome.status
  return { file: sound.file, path: sound.path, format: sound.format, loop: sound.loop, status, reason: outcome.reason }
}

/**
 * The content of a result: its text, then the picture the attachment store kept.
 * @param value - the call's value.
 * @returns the blocks.
 */
function renderSoundEffect(value: SoundEffectValue): ContentBlock[] {
  return [
    ...textBlocks(value.set === undefined ? describeSingle(value) : describeSet(value)),
    // The value holds the references that the attachment store returned, so their ids are stored attachment ids.
    ...value.images.map(image => ({ type: 'image' as const, attachment: { ...image, attachmentId: brandString<AttachmentId>(image.attachmentId) } })),
  ]
}

/**
 * Why a call that saved its one sound or no sound failed: what its last attempt threw, or for a sound that did not
 * start, that ElevenLabs stayed busy, with code `ELEVENLABS_BUSY`, or that the call was cancelled.
 * @param outcome - the sound's outcome.
 * @param error - what its last attempt threw, if any.
 * @param signal - the call's cancellation.
 * @returns the error to throw.
 */
function singleFailure(outcome: Exclude<SetOutcome<MadeSound>, { readonly status: 'made' }>, error: unknown, signal: AbortSignal): Error {
  signal.throwIfAborted()
  if (outcome.status === 'not_started') {
    if (outcome.reason === 'cancelled') return new Error('The call was cancelled before the sound was made.')
    return new ElevenLabsError('ElevenLabs stayed busy, so no sound was made. Try again in a minute.', ELEVENLABS_ERROR.busy)
  }
  return error instanceof Error ? error : new Error(outcome.reason)
}

/**
 * The code of a set that saved no sound: the one code that every sound's failure has. A failed or stopped sound has the
 * code of what its last attempt threw, a sound that did not start because ElevenLabs stayed busy has `ELEVENLABS_BUSY`,
 * and one that did not start because the set stopped adds none.
 * @param outcomes - the set's outcomes, none of them made.
 * @param errors - what each sound's last attempt threw, by its index.
 * @returns the code; undefined when the sounds' codes differ, or a sound's failure has none, as for a sound that did not
 * start before the call's time limit.
 */
function nothingMadeCode(outcomes: readonly SetOutcome<MadeSound>[], errors: ReadonlyMap<number, unknown>): string | undefined {
  const codes = new Set<string | undefined>()
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status !== 'not_started') {
      const error = errors.get(index)
      codes.add(outcome.status !== 'made' && error instanceof HarnessError ? error.code : undefined)
    } else if (outcome.reason === 'busy') {
      codes.add(ELEVENLABS_ERROR.busy)
    } else if (outcome.reason !== 'stopped') {
      codes.add(undefined)
    }
  }
  const [only] = codes
  return codes.size === 1 ? only : undefined
}

/**
 * Build `elevenlabs_sound_effect`.
 * @param host - plugin operations the tool calls, with the limiter its calls share.
 * @param surface - how the tool reaches its callers.
 * @param making - the files that calls are making now, shared with the plugin's other tools.
 * @returns the definition, not registered.
 */
export function soundEffectDefinition(host: ElevenLabsToolHost, surface: ElevenLabsToolSurface, making: Set<string>): ToolDefinition {
  let lastSingle: number | undefined
  return defineTool({
    name: 'elevenlabs_sound_effect',
    description: 'Make sound effects with ElevenLabs SFX v3 and save them as .wav files, best for effects, or .mp3. Make every sound of a set in one call: put each sound in items and the words they share in style. '
      + `The tool makes ${host.maxConcurrent} at a time, cuts the silence at both ends of each .wav, sets every .wav to one loudness, and returns one table of length, loudness, peak, and hits with one picture of the waveforms, so never send one call per sound and do not call audio_review for each file. `
      + 'For a single sound, pass prompt and path. Describe the sound itself, such as "sword strikes a wooden shield", "8-bit coin pickup", "footsteps on gravel", or "rain on a tin roof". '
      + 'Set duration_seconds for a fixed length, and loop for ambience and hums that repeat without a seam. Make a sound again only when the table or picture shows the wrong sound: the same call with those items, better prompts, and replace: true.',
    parameters: {
      items: {
        type: 'array',
        description: `The sounds of a set, at most ${host.maxItems}: each with path and prompt, what this one sound is. An item may also set duration_seconds, loop, prompt_influence, and loudness for itself.`,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            path: { type: 'string', required: true, description: surface.soundItemPathDescription },
            prompt: { type: 'string', required: true, description: 'What this sound is.' },
            duration_seconds: { type: 'number' },
            loop: { type: 'boolean' },
            prompt_influence: { type: 'number' },
            loudness: { type: 'number' },
          },
        },
      },
      folder: { type: 'string', description: surface.soundFolderDescription },
      style: { type: 'string', description: 'Text put before every prompt, such as \'close, dry, no reverb, one isolated sound\'. Write it once here, not in each item.' },
      prompt: { type: 'string', description: `For a single sound: what the sound is. With style, at most ${MAX_SOUND_PROMPT_CHARACTERS} characters.` },
      path: { type: 'string', description: surface.soundPathDescription },
      duration_seconds: { type: 'number', description: 'Length from 0.5 to 30 seconds. Default: ElevenLabs chooses.' },
      loop: { type: 'boolean', description: 'Make a sound that loops without a seam; its ends are not cut. Default: false.' },
      prompt_influence: { type: 'number', description: 'From 0 (freer) to 1 (closer to the prompt). Default: 0.3.' },
      loudness: {
        type: 'number',
        description: `Loudness each .wav is set to by gain alone, in LUFS from ${LOUDNESS_RANGE[0]} to ${LOUDNESS_RANGE[1]}, with its peaks kept under ${PEAK_CEILING_DBFS} dBFS. Default: ${host.defaultLoudness}.`,
      },
      trim: { type: 'boolean', description: 'Cut the silence before and after the sound in each .wav that does not loop. Default: true.' },
      replace: { type: 'boolean', description: 'Overwrite the file when it exists. Default: false.' },
    },
    output: {
      schema: SOUND_EFFECT_SCHEMA,
      render: (_args, value) => renderSoundEffect(value),
    },
    timeoutMs: host.batchTimeoutMs,
    async execute(args, exec): Promise<SoundEffectValue> {
      const started = performance.now()
      const plan = await planSounds(args, {
        maxItems: host.maxItems,
        defaultLoudness: host.defaultLoudness,
        resolve: requested => checkedFiles(exec.signal, () => host.file(requested, exec)),
      })
      const held = await holdFiles(plan, making, args.replace === true)
      try {
        // Asked before anything is paid, so that a failure here costs nothing.
        const sees = plan.form === 'set' && await surface.seesImages(exec)
        const trim = args.trim ?? true
        const errors = new Map<number, unknown>()
        const run = await runSet(plan.sounds, async (sound, index, signal) => {
          try {
            return await makeSound(host, sound, held.replaced[index] === true, trim, signal)
          } catch (error) {
            errors.set(index, error)
            throw error
          }
        }, {
          limiter: host.limiter,
          classify: classifyFailure,
          busyRetries: host.busyRetries,
          busyWaitMs: host.busyWaitMs,
          deadline: started + host.batchTimeoutMs - host.generationTimeoutMs - FINISH_MARGIN_MS,
          signal: exec.signal,
        })
        exec.signal.throwIfAborted()
        const made = run.outcomes.map(outcome => outcome.status === 'made' ? outcome.value : undefined)
        const sounds = run.outcomes.map((outcome, index): SoundRow => {
          const sound = plan.sounds[index]
          if (outcome.status === 'made') return outcome.value.row
          // runSet returns one outcome per planned sound.
          if (sound === undefined) throw new Error(`a set of ${plan.sounds.length} sounds has no sound ${index}`)
          return unmadeRow(sound, outcome, errors.get(index))
        })
        if (plan.form === 'single') {
          const [outcome] = run.outcomes
          if (outcome === undefined) throw new Error('No sound effect was made.')
          if (outcome.status !== 'made') throw singleFailure(outcome, errors.get(0), exec.signal)
          const row = outcome.value.row
          if (row.status === 'unsaved') throw new Error(`The sound was made, but ${row.file} ${row.reason ?? 'could not be saved.'}`)
          const now = performance.now()
          const nudge = lastSingle !== undefined && now - lastSingle < NUDGE_MS
          lastSingle = now
          // The nudge names how many sounds a set makes at once.
          return { sounds, atOnce: host.maxConcurrent, ...nudge ? { nudge } : {}, images: [] }
        }
        const stop = run.outcomes.findIndex(outcome => outcome.status === 'stopped')
        const limit = errors.get(stop)
        const usageLimit = limit instanceof AudioRequestError && limit.status === 402 ? limit.apiMessage ?? 'Usage limit reached.' : undefined
        const value: SoundEffectValue = {
          sounds,
          set: {
            ...plan.folder === undefined ? {} : { folder: plan.folder },
            seconds: (performance.now() - started) / 1000,
            waits: { count: run.waits.count, seconds: run.waits.seconds },
            ...usageLimit === undefined ? {} : { usageLimit },
          },
          atOnce: Math.min(host.maxConcurrent, plan.sounds.length),
          images: [],
        }
        if (made.every(sound => sound === undefined)) {
          const code = nothingMadeCode(run.outcomes, errors)
          throw code === undefined ? new Error(nothingMade(value)) : new ElevenLabsError(nothingMade(value), code)
        }
        return { ...value, images: sees ? await setPicture(surface, exec, made) : [] }
      } finally {
        held.release()
      }
    },
  })
}

/**
 * Make one sound, finish it, and save it. Once the API has answered with the sound it is paid for, so a failure after
 * that never throws: a sound whose download broke off, and a file that cannot be saved, become `unsaved` rows.
 * @param host - plugin operations.
 * @param sound - the sound.
 * @param replaced - whether its file existed.
 * @param trim - whether to cut the silence at its ends.
 * @param signal - the set's cancellation.
 * @returns the saved sound, or the row of a sound that was made but not saved.
 * @throws {AudioRequestError} for a request that did not return the sound, with kind `timeout` when the sound's own
 * time limit ended it, which the API may still have made and charged.
 */
async function makeSound(
  host: ElevenLabsToolHost, sound: PlannedSound, replaced: boolean, trim: boolean, signal: AbortSignal,
): Promise<MadeSound> {
  const named = { file: sound.file, path: sound.path, format: sound.format, loop: sound.loop } as const
  let audio: ElevenLabsAudio
  try {
    audio = await generateWithin(host.api, 'sound-effects', soundBody(sound), signal, host.generationTimeoutMs)
  } catch (error) {
    // The API charged a sound it answered with, also when the sound's time limit stopped the download.
    if (error instanceof AudioRequestError && error.kind === 'lost') return { row: { ...named, status: 'unsaved', reason: 'could not be saved: its download broke off.' } }
    throw error
  }
  const base = { ...named, durationMs: audio.durationMs } as const
  let finished: FinishedSound
  try {
    finished = finishSound(sound, audio.data, trim)
  } catch (error) {
    // A decoded take that the finishing cannot handle is saved as it came.
    finished = { data: audio.data, notMeasured: error instanceof Error ? error.message : String(error) }
  }
  try {
    await writeWhole(sound.path, finished.data)
  } catch (error) {
    return { row: { ...base, status: 'unsaved', reason: `could not be saved: ${error instanceof Error ? error.message : String(error)}` } }
  }
  const row: SoundRow = {
    ...base,
    status: 'made',
    bytes: finished.data.byteLength,
    replaced,
    ...finished.finish === undefined ? {} : { finish: finished.finish },
    ...finished.notMeasured === undefined ? {} : { notMeasured: finished.notMeasured },
  }
  const steady = finished.finish?.steady === true
  return { row, ...finished.columns === undefined ? {} : { columns: finished.columns }, hits: steady ? [] : finished.finish?.hits ?? [] }
}

/**
 * The picture of a set, for a caller that sees images: a numbered panel per item with the waveform of each saved .wav
 * and a tick at each hit. The set's sounds are paid for and saved by then, so a picture that cannot be drawn or kept
 * is left out, and the result keeps its table.
 * @param surface - how the tool reaches its callers.
 * @param exec - the call.
 * @param made - each item's saved sound, or undefined.
 * @returns the stored images the result carries; none without a saved .wav or when the picture could not be kept.
 */
async function setPicture(
  surface: ElevenLabsToolSurface, exec: ToolRunContext, made: ReadonlyArray<MadeSound | undefined>,
): Promise<ImageAttachmentRef[]> {
  if (!made.some(sound => sound?.columns !== undefined)) return []
  const panels = made.map((sound): WaveformSound => sound?.columns === undefined ? {} : { columns: sound.columns, hits: sound.hits ?? [] })
  try {
    return await surface.keep(exec, encodePng(drawWaveformSheet(panels, drawLabel)), PICTURE_NAME)
  } catch {
    // The table names every sound and its file, which the caller can measure again with audio_review.
    return []
  }
}
