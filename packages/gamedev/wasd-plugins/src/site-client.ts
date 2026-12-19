/**
 * The WASD Engine site as the plugins call it: requests to its API that never follow a redirect and carry the
 * signed-in account's token in `x-dsh-auth-token` when there is one, and its JSON answers and error bodies, which every
 * caller reads alike. Each caller names how its failures read ({@link SiteFailures}), so they keep its error class and
 * words. A failure to reach the site names the reasons that `fetch` wraps. A file body ({@link SiteFile}) is read from
 * one open handle as the request sends it, and an upload that breaks off before the whole file was read is sent again.
 * @module @deepseek-ai/dsh-wasd-plugins/src/site-client
 */
import type { FileHandle } from 'node:fs/promises'
import { open } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'
import { fetchFailureText } from '@deepseek-ai/dsh-game-mcp/kit'
import { z } from 'zod'

/** The signed-in site: its origin and the account's token. */
export interface SiteAccess {
  /** Origin of the WASD Engine site, such as `https://app.wasdengine.com`. */
  readonly origin: string
  /** The signed-in account's token; empty for a public route. */
  readonly token: string
  /** `accountKey` of the signed-in account (`game-link.ts`), when the app knows the account's ID. */
  readonly account?: string
}

/** How a caller's failures read. */
export interface SiteFailures {
  /**
   * Builds the caller's error.
   * @param message - what went wrong and what to do.
   * @param code - the site's error code, when it sent one.
   * @param options - the cause.
   * @returns the error.
   */
  readonly error: (message: string, code?: string, options?: ErrorOptions) => Error
  /** What the user does once signed in again, such as `try again`. */
  readonly again: string
  /** The site's error codes that read as messages of their own, with those messages. */
  readonly codes?: Readonly<Record<string, string>>
}

/** A request body and its media type. */
export interface SiteBody {
  /** The body. */
  readonly data: BodyInit
  /** Its `content-type`. */
  readonly type: string
}

/** A file sent as the request body. */
export interface SiteFile {
  /** Absolute path of the file. */
  readonly file: string
  /** Its `content-type`. */
  readonly type: string
}

/**
 * Milliseconds before each new attempt of a file upload that broke off before the whole file was read: two attempts
 * after the first.
 */
export const UPLOAD_RETRY_MS: readonly number[] = [2_000, 8_000]

/** Bytes read from an uploaded file at a time. */
const UPLOAD_CHUNK_BYTES = 1024 * 1024

const ErrorJson = z.object({ error: z.object({ message: z.string(), type: z.string().optional(), code: z.string().optional() }) })

/** One caller's view of the site's API. */
export class SiteClient {
  /**
   * @param access - the signed-in site.
   * @param fetchUrl - HTTP client.
   * @param signal - cancellation of every call.
   * @param failures - how the caller's failures read.
   * @param uploadRetryMs - milliseconds before each new attempt of a file upload that broke off.
   */
  constructor(
    private readonly access: SiteAccess,
    private readonly fetchUrl: typeof fetch,
    private readonly signal: AbortSignal,
    private readonly failures: SiteFailures,
    private readonly uploadRetryMs: readonly number[] = UPLOAD_RETRY_MS,
  ) {}

  /**
   * Send one request to the site's API. A file body is read from one open handle as the request sends it, so a program
   * that touches the file meanwhile, such as a backup or a virus scanner, does not break the upload, and its length is
   * declared. An upload that breaks off before the whole file was read is sent again after each of the client's retry
   * delays: the site stores nothing of a body it did not get whole. One that breaks off after the whole file was read may
   * have been stored, so it fails at once, and says so. The answer to a file upload is read whole before the file closes.
   * @param method - HTTP method.
   * @param path - path on the site, with any query.
   * @param body - the request body, if any.
   * @returns the response, whatever its status.
   * @throws {Error} the caller's, when the site cannot be reached; the abort reason when the signal aborts; the file
   * system's error when the file cannot be opened.
   */
  async call(method: string, path: string, body?: SiteBody | SiteFile): Promise<Response> {
    if (body !== undefined && 'file' in body) return await this.upload(method, path, body)
    try {
      return await this.send(method, path, body)
    } catch (error) {
      if (this.signal.aborted) throw error
      throw this.unreachable(error, '')
    }
  }

  private async upload(method: string, path: string, body: SiteFile): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const handle = await open(body.file, 'r')
      let failure: { readonly error: unknown; readonly whole: boolean }
      try {
        const { size } = await handle.stat()
        const progress = { read: 0 }
        try {
          const response = await this.send(method, path, { data: fileStream(handle, size, progress), type: body.type }, size)
          const { status, statusText, headers } = response
          return new Response(await response.arrayBuffer(), { status, statusText, headers })
        } catch (error) {
          if (this.signal.aborted) throw error
          failure = { error, whole: progress.read >= size }
        }
      } finally {
        await handle.close()
      }
      if (failure.whole) {
        throw this.unreachable(failure.error, ' The whole file was sent before the connection broke, so WASD Engine may have stored it.')
      }
      const delay = this.uploadRetryMs[attempt - 1]
      if (delay === undefined) {
        const times = attempt === 1 ? '' : `, ${String(attempt)} times`
        throw this.unreachable(failure.error, ` The upload broke off before the whole file was sent${times}.`)
      }
      await setTimeout(delay, undefined, { signal: this.signal })
    }
  }

  private async send(method: string, path: string, body: SiteBody | undefined, length?: number): Promise<Response> {
    const init: RequestInit & { duplex?: 'half' } = {
      method,
      redirect: 'error',
      signal: this.signal,
      headers: {
        ...this.access.token === '' ? {} : { 'x-dsh-auth-token': this.access.token },
        ...body === undefined ? {} : { 'content-type': body.type },
        ...length === undefined ? {} : { 'content-length': String(length) },
      },
      ...body === undefined ? {} : { body: body.data },
      // Node's fetch sends a stream body only in half duplex.
      ...body?.data instanceof ReadableStream ? { duplex: 'half' } : {},
    }
    return await this.fetchUrl(new URL(path, this.access.origin), init)
  }

  private unreachable(error: unknown, note: string): Error {
    const why = fetchFailureText(error)
    return this.failures.error(`Cannot reach WASD Engine at ${this.access.origin}: ${note === '' ? why : `${why}.${note}`}`, undefined, { cause: error })
  }

  /**
   * The caller's error for a response that failed: an expired sign-in, one of the site's codes that reads as a message
   * of its own, the site's message, or its status when it sent none or failed itself.
   * @param response - the failed response, whose body this reads.
   * @param doing - what the request did, such as `list the game's servers`.
   * @returns the error.
   */
  async failure(response: Response, doing: string): Promise<Error> {
    let message: string | undefined
    let code: string | undefined
    let body: unknown
    try {
      body = await response.json()
    } catch (_notJson) {
      // SyntaxError: a body that is not JSON fails the schema below, and the status alone explains the failure.
    }
    const parsed = ErrorJson.safeParse(body)
    if (parsed.success) {
      message = parsed.data.error.message
      code = parsed.data.error.code ?? parsed.data.error.type
    }
    const { error, again, codes } = this.failures
    if (response.status === 401) return error(`The WASD Engine sign-in has expired. Ask the user to sign in to WASD Engine again, then ${again}.`, code)
    const coded = code === undefined ? undefined : codes?.[code]
    if (coded !== undefined) return error(coded, code)
    if (response.status >= 500 || message === undefined) return error(`WASD Engine could not ${doing} (HTTP ${response.status}). Try again later.`, code)
    return error(`WASD Engine could not ${doing}: ${message}`, code)
  }

  /**
   * A successful response's JSON body.
   * @param response - the response.
   * @param schema - what the body must be.
   * @param doing - what the request did.
   * @returns the body.
   * @throws {Error} the caller's {@link failure} for a failed response, or one saying the site answered unexpectedly.
   */
  async json<T>(response: Response, schema: z.ZodType<T>, doing: string): Promise<T> {
    if (!response.ok) throw await this.failure(response, doing)
    const parsed = schema.safeParse(await response.json())
    if (!parsed.success) throw this.failures.error(`WASD Engine answered in an unexpected way while trying to ${doing}.`)
    return parsed.data
  }
}

/**
 * A stream of a file's first `size` bytes, read from its open handle at each byte's position, that counts the bytes it
 * read in `progress`. A file that shrank since its size was read ends the stream short of the declared length, which
 * fails the request.
 * @param handle - the open file.
 * @param size - bytes to send.
 * @param progress - the bytes read so far.
 * @param progress.read - the count.
 * @returns the stream.
 */
function fileStream(handle: FileHandle, size: number, progress: { read: number }): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const left = size - progress.read
      const chunk = new Uint8Array(Math.min(UPLOAD_CHUNK_BYTES, left))
      const { bytesRead } = left === 0 ? { bytesRead: 0 } : await handle.read(chunk, 0, chunk.byteLength, progress.read)
      if (bytesRead === 0) {
        controller.close()
        return
      }
      progress.read += bytesRead
      controller.enqueue(chunk.subarray(0, bytesRead))
    },
  })
}
