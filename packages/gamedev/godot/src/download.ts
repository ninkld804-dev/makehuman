/**
 * What the downloads of the Godot runtime and of the export templates share: a request that runs once more after the
 * network or the server failed it and fails when nothing arrives for too long, and the rename and removal of files that
 * Windows refuses for a moment because another program, such as a virus scanner, reads them.
 * @module @deepseek-ai/dsh-godot/src/download
 */
import { rename, rm } from 'node:fs/promises'
import { fetchFailureText } from '@deepseek-ai/dsh-game-mcp/kit'
import { delay } from './abort.ts'

/** Longest wait for a download's answer, or for its next bytes, before it fails as stalled. */
export const DOWNLOAD_STALL_MS = 120_000

/** Times a download runs before its failure counts. */
const ATTEMPTS = 2

/** Milliseconds before a failed download runs again. */
const RETRY_MS = 1000

/** Effects of the downloads, which tests replace. */
export interface DownloadHost {
  /**
   * Request one URL.
   * @param url - absolute URL.
   * @param init - request headers and cancellation.
   * @returns the response.
   */
  fetch(url: string, init: { readonly headers: Readonly<Record<string, string>>; readonly signal: AbortSignal }): Promise<Response>
  /**
   * Rename a file or folder, trying once.
   * @param from - its absolute path.
   * @param to - its new absolute path.
   */
  rename(from: string, to: string): Promise<void>
  /**
   * Wait before something that failed runs again.
   * @param milliseconds - the wait.
   * @param signal - cancellation.
   */
  wait(milliseconds: number, signal: AbortSignal): Promise<void>
}

/** The effects in this process. */
export const nodeDownloadHost: DownloadHost = { fetch: (url, init) => fetch(url, init), rename, wait: delay }

/** What to download, and the error of a failure. */
export interface DownloadRequest {
  /** What it downloads, as messages name it, such as `the Godot runtime`. */
  readonly what: string
  /** Absolute URL. */
  readonly url: string
  /** Request headers beside those of the HTTP client. */
  readonly headers?: Readonly<Record<string, string>>
  /**
   * Make the error of a download that the network or the server failed.
   * @param message - what failed.
   * @param options - the failure that caused it.
   * @returns the error.
   */
  failed(message: string, options?: ErrorOptions): Error
}

/** The answer to one attempt of a download. */
export interface Transfer {
  /** The answer, whose status is a success; its bytes come from `chunks`. */
  readonly response: Response
  /** The bytes as they arrive. */
  readonly chunks: AsyncIterable<Uint8Array>
  /** Aborts when the caller cancels, and when the download stalls. */
  readonly signal: AbortSignal
}

/** The bytes of an answer, reporting each arrival; a failed read rejects with what `broken` makes of it. */
async function* arriving(
  body: AsyncIterable<Uint8Array>, arrived: () => void, broken: (error: unknown) => Error,
): AsyncGenerator<Uint8Array> {
  try {
    for await (const chunk of body) {
      arrived()
      yield chunk
    }
  } catch (error) {
    throw broken(error)
  }
}

/**
 * Download from a URL, and once more when the network or the server failed the first attempt: the connection failed or
 * broke off, the server answered that it is busy or broken, or nothing arrived for {@link DOWNLOAD_STALL_MS}. A slow
 * download that keeps receiving may take as long as it needs.
 * @param host - HTTP client and waits.
 * @param request - what to download.
 * @param signal - cancellation, whose reason the call then rejects with.
 * @param receive - consumes one attempt; each attempt starts from the first byte.
 * @returns what `receive` returned.
 * @throws the request's error for a failure of the network or the server, and what `receive` throws.
 */
export async function download<T>(
  host: DownloadHost, request: DownloadRequest, signal: AbortSignal, receive: (transfer: Transfer) => Promise<T>,
): Promise<T> {
  const { what, url } = request
  for (let attempt = 1; ; attempt++) {
    // The failures of this attempt that another one may not meet.
    const passing = new Set<unknown>()
    const interrupted = (message: string, cause?: unknown): Error => {
      const error = request.failed(message, { cause })
      passing.add(error)
      return error
    }
    const stall = new AbortController()
    const stalled = (): void => {
      stall.abort(interrupted(`Downloading ${what} from ${url} stalled: nothing arrived for ${DOWNLOAD_STALL_MS / 1000} s.`))
    }
    let timer = setTimeout(stalled, DOWNLOAD_STALL_MS)
    const arrived = (): void => {
      clearTimeout(timer)
      timer = setTimeout(stalled, DOWNLOAD_STALL_MS)
    }
    const ended = AbortSignal.any([signal, stall.signal])
    try {
      const response = await host.fetch(url, { headers: { ...request.headers }, signal: ended }).catch((error: unknown) => {
        throw interrupted(`Cannot reach ${what} at ${url}: ${fetchFailureText(error)}`, error)
      })
      arrived()
      if (!response.ok || response.body === null) {
        await response.body?.cancel()
        const message = `Downloading ${what} from ${url} failed with HTTP ${response.status}.`
        throw response.status >= 500 || response.status === 408 || response.status === 429 ? interrupted(message) : request.failed(message)
      }
      const chunks = arriving(response.body, arrived, error => interrupted(`Downloading ${what} from ${url} broke off: ${fetchFailureText(error)}`, error))
      return await receive({ response, chunks, signal: ended })
    } catch (error) {
      // What a signal ended reports only that it was aborted; the signal's reason says why.
      const failure: unknown = ended.aborted ? ended.reason : error
      if (attempt === ATTEMPTS || !passing.has(failure)) throw failure
    } finally {
      clearTimeout(timer)
    }
    await host.wait(RETRY_MS, signal)
  }
}

/** The error codes with which Windows refuses to rename a file or folder while another program holds a file of it. */
const HELD_FILE_CODES: ReadonlySet<string | undefined> = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Milliseconds between the attempts of a refused rename: 10 s in all, shorter at first, since most holders let go within a second. */
const HELD_FILE_WAITS_MS = [100, 200, 400, 800, 1500, 2000, 2500, 2500] as const

/** Longest wait for another process that moves the same download into place, whose rename may take 10 s. */
export const MOVE_LOCK_WAIT_MS = 30_000

/**
 * Rename a downloaded file or folder, and again for about 10 s while the system refuses it because another program holds
 * a file of it, as a virus scanner on Windows holds files that were just written.
 * @param host - renames and waits.
 * @param from - its absolute path.
 * @param to - its new absolute path, where nothing is.
 * @param signal - cancellation of the waits.
 * @throws the rename's error: at once for any other failure, else that of the last attempt.
 */
export async function renameHeld(host: DownloadHost, from: string, to: string, signal: AbortSignal): Promise<void> {
  for (const milliseconds of HELD_FILE_WAITS_MS) {
    try {
      await host.rename(from, to)
      return
    } catch (error) {
      if (!HELD_FILE_CODES.has((error as NodeJS.ErrnoException).code)) throw error
    }
    await host.wait(milliseconds, signal)
  }
  await host.rename(from, to)
}

/**
 * Delete a file or folder that nothing needs any more, as far as the system lets it.
 * @param path - absolute path; a missing one is fine.
 * @returns once it is gone, or stays because another program holds a file of it.
 */
export async function removeUnneeded(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    // EBUSY or EPERM from a held file, as under a virus scan: what stays wastes space and breaks nothing.
    void error
  }
}
