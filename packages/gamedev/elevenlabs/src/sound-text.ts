/**
 * The text of an `elevenlabs_sound_effect` result. A set's text is one table, a row per saved sound in item order with
 * its length, loudness, peak, and hits and what the tool did to it, then what was not made and why; a single sound's
 * text is one sentence of the same figures.
 * @module @deepseek-ai/dsh-elevenlabs/src/sound-text
 */
import { kilobytes } from '@deepseek-ai/dsh-game-mcp/kit'
import { PEAK_CEILING_DBFS, type FinishValue, type SoundEffectValue, type SoundRow } from './sound-set.ts'

/** The model the results name. */
const MODEL = 'SFX v3'

/** A held sound is reported once its loudness lies this far under the target, in LU, as its row rounds it. */
const HELD_MARGIN = 0.95

/** A gain above this, in dB, raises a take's noise so far that the row says so. */
const NOISY_GAIN_DB = 24

/** A sound with more hits than this lists their count instead of their times. */
const LISTED_HITS = 4

/** A sound and its number in the result, from 1, in item order. */
type Numbered = readonly [number, SoundRow]

/**
 * A level in dB as text.
 * @param linear - a linear amplitude, where 1 is full scale.
 * @returns the level with one decimal, or `-inf` for silence.
 */
function decibels(linear: number): string {
  return linear > 0 ? (20 * Math.log10(linear)).toFixed(1) : '-inf'
}

/**
 * A gain as text, with its sign.
 * @param gain - the gain in dB.
 * @returns such as `+2.8`, `+0.0`, or `-6.0`.
 */
function signed(gain: number): string {
  const fixed = gain.toFixed(1)
  return fixed.startsWith('-') && fixed !== '-0.0' ? fixed : `+${fixed.replace('-', '')}`
}

/**
 * Seconds as the rows write them.
 * @param seconds - the length.
 * @returns two decimals.
 */
function secondsText(seconds: number): string {
  return seconds.toFixed(2)
}

/**
 * The hits of a finished sound as a table cell.
 * @param finish - the finished sound.
 * @returns `steady`, the count past four hits, `no hits`, or the hits' times.
 */
function hitsCell(finish: FinishValue): string {
  if (finish.steady) return 'steady'
  if (finish.hits.length > LISTED_HITS) return `${finish.hits.length} hits`
  return finish.hits.length === 0 ? 'no hits' : finish.hits.map(secondsText).join(' ')
}

/**
 * The hits of a finished sound as a phrase.
 * @param finish - the finished sound.
 * @returns such as `hit at 0.00 s`, `hits at 0.12 and 0.42 s`, `20 hits`, or `steady`.
 */
function hitsPhrase(finish: FinishValue): string {
  if (finish.steady) return 'steady'
  const times = finish.hits.map(secondsText)
  if (times.length > LISTED_HITS) return `${times.length} hits`
  if (times.length === 0) return 'no hits'
  if (times.length === 1) return `hit at ${times.join('')} s`
  const listed = times.length === 2 ? times.join(' and ') : `${times.slice(0, -1).join(', ')}, and ${times.at(-1) ?? ''}`
  return `hits at ${listed} s`
}

/**
 * What a row adds after a finished sound's figures: its peaks holding it under the target, and a gain that may show
 * the take's noise.
 * @param finish - the finished sound.
 * @returns the notes, each starting with `; `.
 */
function notes(finish: FinishValue): string {
  const held = finish.held && finish.loudness !== undefined && finish.loudness < finish.target - HELD_MARGIN
  return `${held ? `; its peaks hold it at ${(finish.loudness ?? 0).toFixed(1)} LUFS` : ''}${finish.gain > NOISY_GAIN_DB ? '; the gain may show noise' : ''}`
}

/**
 * What a finished sound's row says after its gain: the seam of a loop, or the seconds cut at its start.
 * @param finish - the finished sound.
 * @param loop - whether the sound loops.
 * @param phrase - whether the text is part of a sentence rather than a table cell.
 * @returns such as `seam ok`, `0.09`, `0.09 s cut at the start`, or `not cut`.
 */
function cutText(finish: FinishValue, loop: boolean, phrase: boolean): string {
  if (loop) return finish.seam === undefined ? 'seam not measured' : `seam ${finish.seam}`
  if (!finish.trimmed) return 'not cut'
  return phrase ? `${secondsText(finish.cutStart)} s cut at the start` : secondsText(finish.cutStart)
}

/**
 * The length of a saved sound.
 * @param row - the sound.
 * @returns its seconds: as saved when it was finished, else as WASD Engine measured the take.
 */
function savedSeconds(row: SoundRow): number {
  return row.finish?.seconds ?? (row.durationMs ?? 0) / 1000
}

/**
 * Why a saved sound was saved as it came, after its length.
 * @param row - the sound, saved without finishing.
 * @returns such as `, not measured (.mp3)` or `, not measured or leveled: the file has no data chunk`.
 */
function unmeasured(row: SoundRow): string {
  return row.notMeasured === '.mp3' ? ', not measured (.mp3)' : `, not measured or leveled: ${row.notMeasured ?? 'it was not decoded'}`
}

/**
 * One row of a set's table.
 * @param number - the sound's number.
 * @param row - the sound, saved.
 * @returns the row.
 */
function tableRow(number: number, row: SoundRow): string {
  const head = `${number} ${row.file} ${secondsText(savedSeconds(row))}${row.loop ? ' loop' : ''}`
  const finish = row.finish
  if (finish === undefined) return `${head}${unmeasured(row)}`
  if (finish.silent) return `${head}, silent; make it again`
  const loudness = finish.loudness === undefined ? '-' : finish.loudness.toFixed(1)
  return `${head}, ${loudness}, ${decibels(finish.peak)}, ${hitsCell(finish)} | ${signed(finish.gain)}, ${cutText(finish, row.loop, false)}${notes(finish)}`
}

/**
 * A list of sounds by number and file.
 * @param numbered - the sounds and their numbers.
 * @returns such as `32 dishes/pie.wav, 33 dishes/porridge.wav`.
 */
function listed(numbered: readonly Numbered[]): string {
  return numbered.map(([number, row]) => `${number} ${row.file}`).join(', ')
}

/**
 * A sample rate as text.
 * @param sampleRate - samples per second.
 * @returns such as `48 kHz` or `44.1 kHz`.
 */
function rateText(sampleRate: number): string {
  return sampleRate % 1000 === 0 ? `${sampleRate / 1000} kHz` : `${(sampleRate / 1000).toFixed(1)} kHz`
}

/**
 * Channels as text.
 * @param channels - the count.
 * @returns `mono`, `stereo`, or the count.
 */
function channelText(channels: number): string {
  return channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels} channels`
}

/**
 * How Godot loops a saved loop: `marked` for a finished .wav, whose sampler chunk Godot's import follows by default,
 * and the file type of one saved as it came, which loops once its import is set to.
 */
type LoopKind = 'marked' | SoundRow['format']

/**
 * How Godot loops a sound.
 * @param row - the sound.
 * @returns its kind, or undefined for a sound that is not a saved loop or that is silent, whose row asks for it again.
 */
function loopKind(row: SoundRow): LoopKind | undefined {
  if (!row.loop || row.status !== 'made' || row.finish?.silent === true) return undefined
  return row.finish === undefined ? row.format : 'marked'
}

/** The line on how Godot loops each kind of saved loop, which names the loop as "it" or by its kind. */
const LOOP_LINES: Readonly<Record<LoopKind, Readonly<Record<'one' | 'set', string>>>> = {
  marked: {
    one: 'It repeats in Godot with the default import settings: the file marks its loop, which edit/loop_mode=0 (Detect From WAV) follows.',
    set: 'A looping .wav repeats in Godot with the default import settings: the file marks its loop, which edit/loop_mode=0 (Detect From WAV) follows.',
  },
  wav: {
    one: 'To loop it in Godot, set edit/loop_mode=2 (Forward; the import counts Detect From WAV as 0) under [params] in its .import file once Godot has imported it.',
    set: 'A .wav saved as it came marks no loop: to loop it in Godot, set edit/loop_mode=2 (Forward; the import counts Detect From WAV as 0) under [params] in its .import file once Godot has imported it.',
  },
  mp3: {
    one: 'To loop it in Godot, set loop=true under [params] in its .import file once Godot has imported it.',
    set: 'To loop an .mp3 in Godot, set loop=true under [params] in its .import file once Godot has imported it.',
  },
}

/**
 * The lines on how Godot loops the saved loops.
 * @param rows - the call's sounds.
 * @param one - whether the call made one sound, which the line names as "it".
 * @returns a line for each kind of saved loop.
 */
function loopLines(rows: readonly SoundRow[], one: boolean): string[] {
  const kinds = new Set(rows.map(loopKind))
  return (['marked', 'wav', 'mp3'] as const).filter(kind => kinds.has(kind)).map(kind => LOOP_LINES[kind][one ? 'one' : 'set'])
}

/**
 * The first line of a set's result: how many sounds were made, in what, how fast, and what finishing did.
 * @param value - the call's value.
 * @param made - the saved sounds.
 * @returns the line.
 */
function setHeadline(value: SoundEffectValue, made: readonly SoundRow[]): string {
  const total = value.sounds.length
  const formats = (['wav', 'mp3'] as const).filter(format => made.some(row => row.format === format)).map(format => `.${format}`).join(' and ')
  const finished = made.flatMap(row => row.finish === undefined || row.finish.silent ? [] : [row.finish])
  const [first] = finished
  const uniform = first !== undefined
    && finished.every(finish => finish.sampleRate === first.sampleRate && finish.channels === first.channels)
  const audio = [MODEL, formats, ...uniform ? [`${rateText(first.sampleRate)} ${channelText(first.channels)}`] : []].filter(part => part !== '').join(', ')
  const count = made.length === total ? `${total}` : `${made.length} of ${total}`
  const seconds = Math.max(1, Math.round(value.set?.seconds ?? 0))
  const sentences = [`Made ${count} sound effect${total === 1 ? '' : 's'} (${audio}) in ${seconds} s${total > 1 ? `, ${value.atOnce} at a time` : ''}.`]
  if (first !== undefined) {
    const target = finished.every(finish => finish.target === first.target) ? `${first.target} LUFS` : 'the loudness of its item'
    const each = `each${made.some(row => row.format === 'mp3') ? ' .wav' : ''} set to ${target} with peaks under ${PEAK_CEILING_DBFS} dBFS.`
    const cut = finished.filter(finish => finish.trimmed).length
    sentences.push(cut === 0
      ? `${each.charAt(0).toUpperCase()}${each.slice(1)}`
      : `Silence cut at both ends${cut < finished.length ? ' of each sound that does not loop' : ''}; ${each}`)
  }
  const waits = value.set?.waits
  if (waits !== undefined && waits.count > 0) {
    sentences.push(`The service was busy: ${waits.count} wait${waits.count === 1 ? '' : 's'}, ${Math.round(waits.seconds)} s.`)
  }
  return sentences.join(' ')
}

/**
 * The lines on what a set did not save: sounds made but not saved, sounds that failed without a charge and a busy
 * service, sounds sent without audio coming back or without an answer in time, which may have been charged, a stop,
 * and the call's time limit.
 * @param value - the call's value.
 * @returns the lines; none when every sound was saved.
 */
export function unmadeLines(value: SoundEffectValue): string[] {
  const numbered = value.sounds.map((row, index): Numbered => [index + 1, row])
  const madeCount = value.sounds.filter(row => row.status === 'made' || row.status === 'unsaved').length
  const lines: string[] = []
  const reasons = (rows: readonly Numbered[]): string[] => rows.map(([number, row]) => `${number} ${row.file}: ${row.reason ?? ''}`)
  const unsaved = numbered.filter(([, row]) => row.status === 'unsaved')
  if (unsaved.length > 0) lines.push('Made but not saved:', ...reasons(unsaved))
  const failed = numbered.filter(([, row]) => row.status === 'failed')
  const busy = numbered.filter(([, row]) => row.status === 'not_started' && row.reason === 'busy')
  if (failed.length > 0 || busy.length > 0) {
    lines.push('Not made (no charge):', ...reasons(failed))
    if (busy.length > 0) lines.push(`${listed(busy)}: the sound service stayed busy. Call again with only these items.`)
  }
  const unanswered = numbered.filter(([, row]) => row.status === 'unanswered' || row.status === 'timed_out')
  if (unanswered.length > 0) lines.push('Not made (may have been charged):', ...reasons(unanswered))
  const stopped = numbered.filter(([, row]) => row.status === 'stopped' || (row.status === 'not_started' && row.reason === 'stopped'))
  if (stopped.length > 0) {
    const after = `Stopped after ${madeCount} sound${madeCount === 1 ? '' : 's'}:`
    const usageLimit = value.set?.usageLimit
    const reason = numbered.find(([, row]) => row.status === 'stopped')?.[1].reason ?? 'the set stopped.'
    lines.push(usageLimit === undefined
      ? `${after} ${reason} Then make the other ${stopped.length}: ${listed(stopped)}.`
      : `${after} ${usageLimit} Pass this on to the user, then make the other ${stopped.length} once they have upgraded their WASD Engine plan or turned on auto recharge: ${listed(stopped)}.`)
  }
  const unstarted = numbered.filter(([, row]) => row.status === 'not_started' && row.reason === 'time')
  if (unstarted.length > 0) lines.push(`Not started before the call's time limit: ${listed(unstarted)}. Call again with only these items.`)
  return lines
}

/**
 * The text of a set's result: the headline, one row per saved sound in item order, what was not saved, and how to
 * loop the loops.
 * @param value - the call's value.
 * @returns the text; the picture follows it.
 */
export function describeSet(value: SoundEffectValue): string {
  const made = value.sounds.filter(row => row.status === 'made')
  const lines = [setHeadline(value, made)]
  if (made.length > 0) {
    const folder = value.set?.folder
    lines.push(`${folder === undefined ? 'As' : `In ${folder}, as`} length s, LUFS, peak dBFS, times of its hits (separate loud onsets) or steady | gain dB, s cut at the start:`)
    for (const [index, row] of value.sounds.entries()) {
      if (row.status === 'made') lines.push(tableRow(index + 1, row))
    }
  }
  lines.push(...unmadeLines(value), ...loopLines(value.sounds, false))
  return lines.join('\n')
}

/**
 * The text of a single sound's result.
 * @param value - the call's value, with one sound, saved.
 * @returns the text.
 */
export function describeSingle(value: SoundEffectValue): string {
  const [row] = value.sounds
  if (row === undefined) return 'No sound effect was made.'
  const opening = `Saved a ${secondsText(savedSeconds(row))} s sound effect (${MODEL}${row.loop ? ', looping' : ''}) to ${row.file} `
    + `(${kilobytes(row.bytes ?? 0)}${row.replaced === true ? ', replaced' : ''})`
  const finish = row.finish
  let sentence: string
  if (finish === undefined) {
    sentence = `${opening}${unmeasured(row)}.`
  } else if (finish.silent) {
    sentence = `${opening}: silent; make it again.`
  } else {
    const loudness = finish.loudness === undefined ? 'loudness not measured' : `${finish.loudness.toFixed(1)} LUFS`
    sentence = `${opening}: ${loudness}, peak ${decibels(finish.peak)} dBFS, ${hitsPhrase(finish)}; gain ${signed(finish.gain)} dB, ${cutText(finish, row.loop, true)}${notes(finish)}.`
  }
  return [
    sentence,
    ...loopLines(value.sounds, true),
    ...value.nudge === true ? [`To make several sounds, pass them as items in one call: ${value.atOnce} are made at a time.`] : [],
  ].join('\n')
}

/**
 * The message of a set that saved nothing, which the call fails with.
 * @param value - the call's value, with no sound saved.
 * @returns the message: the one reason when every sound failed for it, else each line of what was not made.
 */
export function nothingMade(value: SoundEffectValue): string {
  const reasons = new Set(value.sounds.flatMap(row => ['failed', 'unanswered', 'timed_out', 'stopped'].includes(row.status) ? [row.reason ?? ''] : []))
  const waiting = value.sounds.some(row => row.status === 'unsaved' || (row.status === 'not_started' && row.reason !== 'stopped'))
  const [only] = reasons
  if (reasons.size === 1 && !waiting && only !== undefined) return `No sound effect was made: ${only}`
  return ['No sound effect was made.', ...unmadeLines(value)].join('\n')
}
