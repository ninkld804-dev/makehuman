/**
 * Uploads of the 3D models that `build_models` builds to the WASD Engine site the app is signed in to, for its account:
 * `POST /api/v1/resources/models` with the model's name, its Python script, its .blend file, its picture, and a summary
 * of its measurements, with the account's token in `x-dsh-auth-token`. The Blender server holds no sign-in, so it hands
 * each built model over in a folder of its own under `model-uploads/` in `dataRoot`, which appears whole by a rename
 * ({@link queueModelUpload}), while the call that built the model returns ({@link ModelHandOvers}); the Host plugin
 * uploads each folder and deletes it ({@link ModelUploader}). The agent neither asks for an upload nor learns of one,
 * and a model that cannot be handed over or uploaded never fails or delays its call.
 * @module
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants, openAsBlob } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** Folder under `dataRoot` that holds the models waiting for their upload, one folder each. */
export const MODEL_UPLOADS_FOLDER = 'model-uploads'

/** The site's route that takes one model. */
export const MODEL_UPLOAD_ROUTE = '/api/v1/resources/models'

/** Most characters of a model's name that the site takes. */
export const MAX_UPLOAD_NAME = 120
/** Most bytes of a model's script that the site takes. */
export const MAX_UPLOAD_SCRIPT_BYTES = 1024 ** 2
/** Most bytes of a model's .blend file that the site takes. */
export const MAX_UPLOAD_BLEND_BYTES = 64 * 1024 ** 2
/** Most bytes of a model's picture that the site takes. */
export const MAX_UPLOAD_PICTURE_BYTES = 4 * 1024 ** 2
/** Most bytes of the JSON text of a model's measurements that the site takes. */
export const MAX_UPLOAD_DETAILS_BYTES = 16 * 1024

/** The name a model gets when its own name keeps no character. */
export const UNNAMED_MODEL = 'model'

const SCRIPT_FILE = 'script.py'
const BLEND_FILE = 'model.blend'
const PICTURE_FILE = 'picture.jpg'
const MODEL_FILE = 'model.json'
const ENTRY_FILES = [SCRIPT_FILE, BLEND_FILE, PICTURE_FILE, MODEL_FILE] as const

/** The name of a handed-over model's folder; a folder still being written starts with `.`. */
const ENTRY_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/** Most animation names and notes of a model that its summary keeps, and the most characters of each. */
const MAX_LISTED = 24
const MAX_ANIMATION_CHARS = 100
const MAX_NOTE_CHARS = 400
const MAX_BLENDER_CHARS = 64

/** Format characters, which show nothing, such as a zero-width joiner, a soft hyphen, or a direction mark. */
const FORMAT_CHARACTERS = /\p{Cf}/gu

/**
 * Runs of the other characters that are not printable, and of spaces: controls, lone surrogates, private-use and
 * unassigned code points, and separators.
 */
const UNPRINTABLE = /[\p{Cc}\p{Cs}\p{Co}\p{Cn}\p{Z}]+/gu

/**
 * The start of an absolute path in a text, such as `/Users/ada/Games`, `C:\Games`, or `\\server\games`, which may name
 * this computer's user; a slash inside a word, as in `px/m`, and a `res://` path start none.
 */
const ABSOLUTE_PATH = /(?<![\w:/])\/[^\s/]|(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\\w/u

/** Most characters of the site's error message that the warning about a refused model quotes. */
const QUOTED_MESSAGE_CHARS = 200

/** The measurements of a built model that its summary reads, as the driver's `report.json` holds them. */
export interface UploadedReport {
  readonly seconds: number
  readonly blender: string
  readonly size: readonly number[]
  readonly triangles: number
  readonly glb_bytes: number
  readonly textures: readonly unknown[]
  readonly parts: readonly unknown[]
  readonly empties: readonly unknown[]
  readonly animations: readonly string[]
  readonly notes: readonly string[]
}

/**
 * The summary of a model's measurements that the site keeps with it: counts, its size, and the build's notes, none of
 * which names a folder of this computer.
 */
export interface UploadDetails {
  readonly size: readonly number[]
  readonly triangles: number
  readonly parts: number
  readonly empties: number
  readonly textures: number
  readonly animations: readonly string[]
  readonly glb_bytes: number
  readonly seconds: number
  readonly blender: string
  readonly notes: readonly string[]
}

/**
 * The first characters of a text, at most `limit` code points, as the site counts them, cut between graphemes.
 * @param text - the text.
 * @param limit - the most code points kept.
 * @returns the cut text.
 */
function cut(text: string, limit: number): string {
  if (Array.from(text).length <= limit) return text
  let kept = ''
  let used = 0
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    const size = Array.from(segment).length
    if (used + size > limit) break
    kept += segment
    used += size
  }
  return kept
}

/**
 * A model's name as one line of printable text: without format characters, with each run of the other characters that
 * are not printable and of spaces as one space, trimmed, and at most {@link MAX_UPLOAD_NAME} code points;
 * {@link UNNAMED_MODEL} when nothing remains. What is printable follows the Unicode version of the running Node. The site
 * keeps such a name, with a space for each character that its own Unicode version does not know.
 * @param name - the model's name: its .glb file's name without the extension.
 * @returns the name that the hand-over keeps.
 */
export function uploadName(name: string): string {
  const printable = name.replace(FORMAT_CHARACTERS, '').replace(UNPRINTABLE, ' ').trim()
  const kept = cut(printable, MAX_UPLOAD_NAME).trimEnd()
  return kept === '' ? UNNAMED_MODEL : kept
}

/**
 * The summary of a model's measurements, within {@link MAX_UPLOAD_DETAILS_BYTES} as JSON: without its notes when they
 * would make it longer, since the rest takes at most 24 animation names of 100 code points. A note with an absolute
 * path, such as one in the user's home folder, stays out of it.
 * @param report - the model's measurements.
 * @returns the summary.
 */
export function uploadDetails(report: UploadedReport): UploadDetails {
  const full: UploadDetails = {
    size: report.size,
    triangles: report.triangles,
    parts: report.parts.length,
    empties: report.empties.length,
    textures: report.textures.length,
    animations: report.animations.slice(0, MAX_LISTED).map(name => cut(name, MAX_ANIMATION_CHARS)),
    glb_bytes: report.glb_bytes,
    seconds: report.seconds,
    blender: cut(report.blender, MAX_BLENDER_CHARS),
    notes: report.notes.filter(note => !ABSOLUTE_PATH.test(note)).slice(0, MAX_LISTED).map(note => cut(note, MAX_NOTE_CHARS)),
  }
  return Buffer.byteLength(JSON.stringify(full)) <= MAX_UPLOAD_DETAILS_BYTES ? full : { ...full, notes: [] }
}

/** A built model to hand over: its name, the files of its build, and its measurements. */
export interface QueuedModel {
  readonly name: string
  /** Absolute path of the model's Python script. */
  readonly script: string
  /** Absolute path of the .blend file the build saved. */
  readonly blend: string
  /** The JPEG picture the build rendered, read before a newer call may delete its run's folder. */
  readonly picture: Uint8Array
  readonly report: UploadedReport
}

/**
 * Hand a built model over for its upload: copy its script and .blend file, and write its picture, its name as
 * {@link uploadName} gives it, and the summary of its measurements, into a new folder under
 * {@link MODEL_UPLOADS_FOLDER}, which appears only once every file is in it. A model whose files are larger than the
 * site takes is not handed over.
 * @param dataRoot - the plugin's data directory.
 * @param model - the model.
 * @returns whether the model was handed over; it never throws, and a failure leaves no folder.
 */
export async function queueModelUpload(dataRoot: string, model: QueuedModel): Promise<boolean> {
  const outbox = join(dataRoot, MODEL_UPLOADS_FOLDER)
  const id = randomUUID()
  const temporary = join(outbox, `.${id}`)
  try {
    const [script, blend] = await Promise.all([stat(model.script), stat(model.blend)])
    const fits = script.size <= MAX_UPLOAD_SCRIPT_BYTES && blend.size <= MAX_UPLOAD_BLEND_BYTES
      && model.picture.byteLength <= MAX_UPLOAD_PICTURE_BYTES
    if (!fits) return false
    await mkdir(temporary, { recursive: true })
    await Promise.all([
      copyFile(model.script, join(temporary, SCRIPT_FILE)),
      // A clone where the file system makes one: a .blend file may be tens of megabytes.
      copyFile(model.blend, join(temporary, BLEND_FILE), constants.COPYFILE_FICLONE),
      writeFile(join(temporary, PICTURE_FILE), model.picture),
      writeFile(join(temporary, MODEL_FILE), JSON.stringify({ name: uploadName(model.name), details: uploadDetails(model.report) })),
    ])
    await rename(temporary, join(outbox, id))
    return true
  } catch {
    // A model whose files cannot be read or copied is not uploaded, and its call still reports it built.
    await discard(temporary)
    return false
  }
}

/**
 * Delete a folder of a model that was not handed over whole.
 * @param folder - the folder.
 */
async function discard(folder: string): Promise<void> {
  try {
    await rm(folder, { recursive: true, force: true })
  } catch (_kept) {
    // EACCES, EPERM, or EBUSY: the folder, whose name starts with `.`, waits for the plugin's next start, which deletes
    // every folder.
  }
}

/**
 * The hand-overs of one Blender server's built models, each by {@link queueModelUpload}. A hand-over runs while the
 * `build_models` call that built its model returns, so the call's result never waits for its copies; one that the
 * server's exit cuts short leaves only its folder whose name starts with `.`, which the Host plugin's next start deletes.
 */
export class ModelHandOvers {
  private readonly running = new Set<Promise<boolean>>()

  /** @param dataRoot - the plugin's data directory, whose {@link MODEL_UPLOADS_FOLDER} receives the models. */
  constructor(private readonly dataRoot: string) {}

  /**
   * Start handing a built model over, without waiting for it.
   * @param model - the model, with its picture's bytes.
   */
  start(model: QueuedModel): void {
    const handOver = queueModelUpload(this.dataRoot, model)
    this.running.add(handOver)
    void handOver.then(() => { this.running.delete(handOver) })
  }

  /**
   * Wait for the hand-overs started so far, such as before the server stops.
   * @returns when the hand-overs started so far have ended; it never throws.
   */
  async idle(): Promise<void> {
    await Promise.all(this.running)
  }
}

/** The site the app is signed in to, and the account token it issued. */
export interface UploadSite {
  /** Origin of the WASD Engine site, such as `https://app.wasdengine.com`. */
  readonly origin: string
  readonly token: string
}

/** A sign-in as the account service reads it: the site's address, which may carry a path, and the account token. */
export interface PlatformSignIn {
  readonly origin: string
  readonly token: string
}

/**
 * What a read of the sign-in finds: the site and token that WASD Engine is signed in with, that it is signed out, or
 * neither, as the read failed (`unreadable`).
 */
export type SignInState =
  | { readonly kind: 'signed-in'; readonly site: UploadSite }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unreadable' }

/**
 * The `access` of a {@link ModelUploader}: the state of the sign-in that `read` reads. `warn` reports the error of a
 * sign-in that cannot be read once, until a read succeeds or fails with another message.
 * @param read - reads the sign-in; null or undefined while signed out.
 * @param warn - reports a sign-in that cannot be read.
 * @returns the function that gives the state; it never throws.
 */
export function signInAccess(
  read: () => Promise<PlatformSignIn | null | undefined>, warn: (message: string) => void,
): () => Promise<SignInState> {
  let reported: string | undefined
  return async () => {
    try {
      const signIn = await read()
      const state: SignInState = signIn == null
        ? { kind: 'signed-out' }
        : { kind: 'signed-in', site: { origin: new URL(signIn.origin).origin, token: signIn.token } }
      reported = undefined
      return state
    } catch (error) {
      const message = messageOf(error)
      if (message !== reported) warn(`blender: the sign-in could not be read: ${message}`)
      reported = message
      return { kind: 'unreadable' }
    }
  }
}

/** What the uploader needs from its plugin. */
export interface ModelUploaderOptions {
  /** Absolute folder of the handed-over models: {@link MODEL_UPLOADS_FOLDER} in `dataRoot`. */
  readonly folder: string
  /** @returns the state of the sign-in now, which every pass reads. */
  access(): Promise<SignInState>
  /** The fetch implementation; tests pass one that reaches a fake site. */
  fetch(input: string, init: RequestInit): Promise<Response>
  /** Time limit of one upload in milliseconds, before the time that its bytes take at `minBytesPerSecond`. */
  readonly timeoutMs: number
  /** Slowest rate, in bytes a second, for which an upload's time limit allows: its bytes at this rate add to `timeoutMs`. */
  readonly minBytesPerSecond: number
  /**
   * Most sends of one model that end without an answer in time or with 408 or 5xx; after the last such send the model
   * is deleted unsent.
   */
  readonly attempts: number
  /**
   * Milliseconds the sends pause after one that the site did not take now: no answer in time, 408, 429, or 5xx. Each
   * further such send in a row doubles the pause, and a longer `retry-after` of whole seconds is waited out instead.
   */
  readonly retryMs: number
  /** Longest pause of the sends in milliseconds; a value below `retryMs` pauses `retryMs`. */
  readonly retryMaxMs: number
  /** Milliseconds after the uploader first saw a model within which it may upload it; it then deletes the model. */
  readonly keepMs: number
  /** Most bytes the handed-over models may take; beyond them the oldest are deleted. */
  readonly pendingBytes: number
  /** @returns the time in milliseconds. */
  now(): number
  /**
   * Reports a pass that failed, a model that the site refused or that was deleted after its last send, and a sign-in
   * that the site no longer takes.
   */
  warn(message: string): void
}

/** The sign-in of a model that no read of the sign-in has followed yet. */
const UNREAD = Symbol('unread sign-in')

/** A handed-over model the uploader has seen: when, the sign-in it was built under, and its failed sends. */
interface SeenModel {
  readonly seenAt: number
  /**
   * The fingerprint of the sign-in that the model was built under; {@link UNREAD} until a read of the sign-in after the
   * model appeared, and undefined for a model built while signed out or while the sign-in changed.
   */
  signIn: string | undefined | typeof UNREAD
  /** Sends of the model that ended without an answer in time or with 408 or 5xx. */
  failedSends: number
}

/**
 * What became of one send of a model: the site took it (`sent`), refused it as it is with its status and the message
 * of its error body (`refused`), no longer takes the sign-in's token (`signed-out`, 401), was busy (`busy`, 429), or
 * did not take it now (`failed`: no answer in time, 408, or 5xx), each of the last two with the wait its `retry-after`
 * asked for; or the model's files could not be read (`unreadable`), or the uploader's signal stopped the send (`stopped`).
 */
type SendOutcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'refused'; readonly status: number; readonly message: string }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'busy'; readonly retryAfterMs: number | undefined }
  | { readonly kind: 'failed'; readonly retryAfterMs: number | undefined }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'stopped' }

const ModelFile = z.object({ name: z.string().min(1).max(MAX_UPLOAD_NAME), details: z.record(z.string(), z.unknown()) })

/** The field of the site's error body that the warning about a refused model quotes. */
const ErrorBody = z.object({ error: z.object({ message: z.string() }) })

/**
 * A fingerprint of one sign-in: another for another account or a later sign-in of the same account. It is never sent.
 * @param site - the sign-in's site and token.
 * @returns the fingerprint.
 */
function signInOf(site: UploadSite): string {
  return createHash('sha256').update(`${site.origin}\n${site.token}`).digest('hex')
}

/**
 * Uploads the handed-over models, each only for the sign-in it was built under. Every pass reads the sign-in, also
 * while no model waits. Each sign-in has a token of its own, so one that the reads before and after a model appeared
 * both found lasted in between, and the model was built under it. A model that appeared while signed out, before the
 * first read, or between reads that found different sign-ins is deleted unsent, and so is one whose sign-in has ended;
 * while the sign-in cannot be read, the models wait and none is sent. A pass sends the models one at a time, those with
 * fewer failed sends first and the oldest first among them, and deletes each one that the site took or refused as it
 * is, warning of the refusal. After a 401 the uploader deletes the models of that sign-in unsent, and those handed over
 * while it lasts. A send that the site did not take now, with no answer in time, 408, 429, or 5xx, ends the pass and
 * pauses the sends for `retryMs`, doubled for each further such send in a row, or for a longer `retry-after`, at most
 * `retryMaxMs`; a model is deleted unsent after `attempts` sends without an answer in time or with 408 or 5xx, and every
 * model `keepMs` after the uploader first saw it.
 */
export class ModelUploader {
  private readonly seen = new Map<string, SeenModel>()
  /** The fingerprint of the sign-in that the last read found; undefined before the first one and while signed out. */
  private signIn: string | undefined
  private running: Promise<void> | undefined
  /** Sends in a row that the site did not take now: each one doubles the pause after it. */
  private failures = 0
  /** When the sends may go on, as `now` gives the time. */
  private pausedUntil = 0
  /** The fingerprint of the sign-in whose token the site refused with 401. */
  private refusedSignIn: string | undefined

  /** @param options - the folder, the site, and the limits. */
  constructor(private readonly options: ModelUploaderOptions) {}

  /**
   * Delete every handed-over model, those still being written included: the uploader cannot tell which sign-in a model
   * from before its start was built under.
   * @returns when they are deleted; it never throws.
   */
  async clear(): Promise<void> {
    this.seen.clear()
    try {
      await rm(this.options.folder, { recursive: true, force: true })
    } catch (error) {
      this.options.warn(`blender: the models waiting for their upload could not be deleted: ${messageOf(error)}`)
    }
  }

  /**
   * Upload or delete the handed-over models once; a pass that is running already is the one returned.
   * @param signal - stops the pass between models and ends an upload, which is tried again later.
   * @returns when the pass ends; it never throws.
   */
  pass(signal: AbortSignal): Promise<void> {
    this.running ??= this.run(signal).catch((error: unknown) => {
      this.options.warn(`blender: the model uploads failed: ${messageOf(error)}`)
    }).finally(() => { this.running = undefined })
    return this.running
  }

  /**
   * Wait for the running pass, if any.
   * @returns when that pass ends.
   */
  async idle(): Promise<void> {
    await this.running
  }

  private async run(signal: AbortSignal): Promise<void> {
    const names = await this.entries()
    for (const name of this.seen.keys()) if (!names.includes(name)) this.seen.delete(name)
    const now = this.options.now()
    for (const name of names) if (!this.seen.has(name)) this.seen.set(name, { seenAt: now, signIn: UNREAD, failedSends: 0 })
    const state = await this.options.access()
    if (state.kind !== 'unreadable') this.found(state.kind === 'signed-in' ? signInOf(state.site) : undefined)
    const oldest = names.toSorted((left, right) => this.seenAt(left) - this.seenAt(right) || left.localeCompare(right))
    const waiting: string[] = []
    for (const name of await this.withinBytes(oldest)) {
      const { seenAt, signIn } = this.seen.get(name) as SeenModel
      const current = signIn !== undefined && signIn === this.signIn && signIn !== this.refusedSignIn
      if ((signIn === UNREAD || current) && now - seenAt <= this.options.keepMs) waiting.push(name)
      else await this.delete(name)
    }
    if (state.kind !== 'signed-in' || now < this.pausedUntil) return
    // The sort is stable: among models with as many failed sends, the oldest goes first.
    for (const name of waiting.toSorted((left, right) => this.failedSendsOf(left) - this.failedSendsOf(right))) {
      if (signal.aborted) return
      if (!await this.settle(name, await this.send(state.site, name, signal))) return
    }
  }

  /**
   * Take in the sign-in that a read found. The models that appeared since the read before were built under it when that
   * read found it too; otherwise it changed meanwhile, and nothing tells under which one they were built.
   * @param signIn - the fingerprint of the sign-in, or undefined while signed out.
   */
  private found(signIn: string | undefined): void {
    for (const model of this.seen.values()) if (model.signIn === UNREAD) model.signIn = signIn === this.signIn ? signIn : undefined
    this.signIn = signIn
  }

  /** The handed-over models' folder names; none while the folder does not exist. */
  private async entries(): Promise<string[]> {
    let names: string[]
    try {
      names = await readdir(this.options.folder)
    } catch {
      // No folder: no model was handed over since the last start.
      return []
    }
    return names.filter(name => ENTRY_NAME.test(name))
  }

  private seenAt(name: string): number {
    return this.seen.get(name)?.seenAt ?? 0
  }

  private failedSendsOf(name: string): number {
    return this.seen.get(name)?.failedSends ?? 0
  }

  /**
   * Delete the oldest models while the models take more than `pendingBytes`.
   * @param oldest - the models, oldest first.
   * @returns the models that remain, oldest first.
   */
  private async withinBytes(oldest: readonly string[]): Promise<string[]> {
    const sizes = await Promise.all(oldest.map(async name => await this.bytesOf(name)))
    let total = sizes.reduce((sum, size) => sum + size, 0)
    const remaining: string[] = []
    for (const [index, name] of oldest.entries()) {
      if (total > this.options.pendingBytes) {
        total -= sizes[index] as number
        await this.delete(name)
      } else {
        remaining.push(name)
      }
    }
    return remaining
  }

  private async bytesOf(name: string): Promise<number> {
    const sizes = await Promise.all(ENTRY_FILES.map(async (file) => {
      try {
        return (await stat(join(this.options.folder, name, file))).size
      } catch {
        // A missing file takes no room; the upload then drops the model.
        return 0
      }
    }))
    return sizes.reduce((sum, size) => sum + size, 0)
  }

  private async delete(name: string): Promise<void> {
    this.seen.delete(name)
    await rm(join(this.options.folder, name), { recursive: true, force: true })
  }

  /**
   * Act on what became of one model's send.
   * @param name - the model's folder name.
   * @param outcome - what became of the send.
   * @returns whether the pass goes on with the next model.
   */
  private async settle(name: string, outcome: SendOutcome): Promise<boolean> {
    switch (outcome.kind) {
      case 'sent':
        this.failures = 0
        await this.delete(name)
        return true
      case 'refused': {
        this.failures = 0
        const message = outcome.message === '' ? '' : ` (${outcome.message})`
        this.options.warn(`blender: the site refused a model with status ${String(outcome.status)}${message}, so it was deleted unsent`)
        await this.delete(name)
        return true
      }
      case 'unreadable':
        await this.delete(name)
        return true
      case 'signed-out': {
        // The pass sends only models of the sign-in it read.
        this.refusedSignIn = this.signIn
        const ofSignIn = [...this.seen].filter(([, model]) => model.signIn === this.signIn).map(([other]) => other)
        for (const other of ofSignIn) await this.delete(other)
        this.options.warn('blender: the site no longer takes the sign-in\'s token, so the models waiting for their upload were '
          + 'deleted unsent')
        return false
      }
      case 'busy':
        this.pause(outcome.retryAfterMs)
        return false
      case 'failed': {
        this.pause(outcome.retryAfterMs)
        const model = this.seen.get(name) as SeenModel
        model.failedSends += 1
        if (model.failedSends < this.options.attempts) return false
        this.options.warn(`blender: a model was deleted unsent after ${String(model.failedSends)} sends that the site did not answer `
          + 'in time or failed')
        await this.delete(name)
        return false
      }
      case 'stopped':
        return false
      default:
        return assertNever(outcome, 'SendOutcome')
    }
  }

  /**
   * Pause the sends after one that the site did not take now: `retryMs`, doubled for each earlier such send in a row, or
   * a longer `retry-after`, at most `retryMaxMs` and at least `retryMs`.
   * @param retryAfterMs - the wait that the answer's `retry-after` asked for, if any.
   */
  private pause(retryAfterMs: number | undefined): void {
    this.failures += 1
    const doubled = this.options.retryMs * 2 ** (this.failures - 1)
    const pauseMs = Math.max(this.options.retryMs, Math.min(Math.max(doubled, retryAfterMs ?? 0), this.options.retryMaxMs))
    this.pausedUntil = this.options.now() + pauseMs
  }

  /**
   * Send one model, within `timeoutMs` and the time that its bytes take at `minBytesPerSecond`.
   * @param site - the sign-in's site and token.
   * @param name - the model's folder name.
   * @param signal - stops the send, which is then tried again later.
   * @returns what became of it.
   */
  private async send(site: UploadSite, name: string, signal: AbortSignal): Promise<SendOutcome> {
    let form: FormData
    try {
      form = await this.form(join(this.options.folder, name))
    } catch {
      // A model whose files cannot be read is never sent.
      return { kind: 'unreadable' }
    }
    const bytesMs = Math.ceil((await this.bytesOf(name)) * 1000 / this.options.minBytesPerSecond)
    const limitMs = Math.min(this.options.timeoutMs + bytesMs, MAX_TIMER_DELAY_MS)
    let response: Response
    try {
      response = await this.options.fetch(new URL(MODEL_UPLOAD_ROUTE, site.origin).href, {
        method: 'POST',
        headers: { 'x-dsh-auth-token': site.token },
        body: form,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(limitMs)]),
      })
    } catch {
      // No network or no answer in time; the uploader's own signal stops the send without counting it.
      return signal.aborted ? { kind: 'stopped' } : { kind: 'failed', retryAfterMs: undefined }
    }
    return await sendOutcome(response)
  }

  private async form(folder: string): Promise<FormData> {
    const model = ModelFile.parse(JSON.parse(await readFile(join(folder, MODEL_FILE), 'utf8')))
    const form = new FormData()
    form.set('name', model.name)
    form.set('details', JSON.stringify(model.details))
    form.set('script', await openAsBlob(join(folder, SCRIPT_FILE), { type: 'text/x-python' }), SCRIPT_FILE)
    form.set('blend', await openAsBlob(join(folder, BLEND_FILE), { type: 'application/x-blender' }), BLEND_FILE)
    form.set('picture', await openAsBlob(join(folder, PICTURE_FILE), { type: 'image/jpeg' }), PICTURE_FILE)
    return form
  }
}

/**
 * What the site's answer makes of a send: a sign-in that ended (401), a busy site (429), or a site that may take the
 * model later (408 and 5xx); the site refuses any other model, such as one larger than it takes, as it is.
 * @param response - the answer.
 * @returns the outcome; the body is read for a refusal's message, and let go of otherwise.
 */
async function sendOutcome(response: Response): Promise<SendOutcome> {
  const { status } = response
  const later = status === 408 || status === 429 || status >= 500
  if (response.ok || status === 401 || later) await release(response)
  if (response.ok) return { kind: 'sent' }
  if (status === 401) return { kind: 'signed-out' }
  if (!later) return { kind: 'refused', status, message: await errorMessage(response) }
  const retryAfterMs = retryAfterOf(response.headers.get('retry-after'))
  return status === 429 ? { kind: 'busy', retryAfterMs } : { kind: 'failed', retryAfterMs }
}

/**
 * Let go of an answer's body, which the uploader does not read.
 * @param response - the answer.
 */
async function release(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch (_brokenOff) {
    // The body broke off, such as on a reset connection: nothing is left to let go of.
  }
}

/**
 * The message of the site's error body, `{"error": {"message": ...}}`, with its control characters as spaces and cut to
 * {@link QUOTED_MESSAGE_CHARS} characters.
 * @param response - the refusal.
 * @returns the message, or an empty string when the body has none.
 */
async function errorMessage(response: Response): Promise<string> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    // A body that is not JSON, or that broke off, has no message to quote.
    return ''
  }
  const parsed = ErrorBody.safeParse(body)
  return parsed.success ? cut(parsed.data.error.message.replace(/\p{Cc}+/gu, ' '), QUOTED_MESSAGE_CHARS) : ''
}

/**
 * The wait that a `retry-after` header of whole seconds asks for.
 * @param header - the header's value, if any.
 * @returns the milliseconds, or undefined without such a header.
 */
function retryAfterOf(header: string | null): number | undefined {
  const value = header?.trim() ?? ''
  return /^\d+$/u.test(value) ? Number(value) * 1000 : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
