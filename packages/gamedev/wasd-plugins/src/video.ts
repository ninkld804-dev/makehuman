/**
 * `GET /api/wasd-plugins.video`: a video file for its preview in the right Sidebar. The request names the file by its
 * absolute path (`path`) and its version (`v`), which the route does not read and which gives each version of the file
 * its own address; the route resolves the path through the Host's composed filesystem, whose access policy every read
 * follows, and serves only a regular file whose extension is an MP4, M4V, MOV, or WebM video's, with that video's media
 * type, so that a `<video>` element plays it. A `Range` request of one byte range gets that range, which lets the video
 * seek, and the bytes stream in windows, so a video of any size plays. The connection service authenticates every
 * request, and the route is the owner's alone: a Live Share viewer reaches no fetch route.
 * @module @deepseek-ai/dsh-wasd-plugins/src/video
 */
import { extname, isAbsolute } from 'node:path'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'

/** Path of the route on the connection's fetch registry. */
export const VIDEO_ROUTE = '/api/wasd-plugins.video'

/** The media type of each video extension the route serves. */
export const VIDEO_MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
}

/** Bytes of each read of a response's stream. */
const WINDOW_BYTES = 1024 * 1024

/** The filesystem operations the route uses. */
export type VideoFileSystem = Pick<FileSystem, 'resolve' | 'stat' | 'readByteRange'>

/** The first and last byte of the part of a file a response carries. */
export interface ByteSpan {
  readonly first: number
  readonly last: number
}

const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }

function refuse(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(message, { status, headers: { ...HEADERS, ...extra, 'Content-Type': 'text/plain; charset=utf-8' } })
}

/**
 * The code of a filesystem refusal, recognized by its code alone: the error class belongs to whichever `dsh-fs`
 * instance the provider loaded.
 */
function fsErrorCode(error: unknown): string | undefined {
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
  return typeof code === 'string' && code.startsWith('FS_') ? code : undefined
}

/**
 * The bytes a `Range` header asks of a file.
 * @param header - the header's value.
 * @param size - the file's size in bytes.
 * @returns the range, its end clipped to the file's last byte, or undefined for a header the route cannot answer: a
 * unit other than bytes, more than one range, or a range that starts past the file's end.
 */
export function requestedSpan(header: string, size: number): ByteSpan | undefined {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
  if (match === null) return undefined
  const [, from = '', to = ''] = match
  if (from === '') {
    // `bytes=-N` asks for the last N bytes.
    const count = Number(to)
    return to === '' || count === 0 || size === 0 ? undefined : { first: Math.max(0, size - count), last: size - 1 }
  }
  const first = Number(from)
  const last = to === '' ? size - 1 : Math.min(Number(to), size - 1)
  return first < size && first <= last ? { first, last } : undefined
}

/**
 * Read a span of a file window by window.
 * @param fs - the Host's composed filesystem.
 * @param target - the resolved file.
 * @param span - the bytes to read.
 * @param signal - the request's signal, which stops the reads.
 * @yields the span's bytes in windows of at most {@link WINDOW_BYTES}.
 */
async function* spanWindows(fs: VideoFileSystem, target: FsTarget, span: ByteSpan, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  for (let offset = span.first; offset <= span.last;) {
    const bytes = await fs.readByteRange(target, { offset, length: Math.min(WINDOW_BYTES, span.last - offset + 1) }, signal)
    // A file that got shorter ends the response early, which the element reports as a network error.
    if (bytes.byteLength === 0) throw new Error('the video got shorter while it was read')
    offset += bytes.byteLength
    yield bytes
  }
}

/**
 * A response body that reads its next window only when the reader pulls it, and stops reading when the reader cancels.
 * @param windows - the windows to send.
 * @returns the stream.
 */
function windowStream(windows: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await windows.next()
      if (next.done === true) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await windows.return(undefined)
    },
  })
}

/**
 * Answer one request of the route.
 * @param request - `GET` or `HEAD` with `path`, and an optional `Range` header.
 * @param fs - the Host's composed filesystem.
 * @returns the video or the asked range of it with its media type, or a refusal: 400 for a request without an absolute
 * path or for a file that is no MP4, M4V, MOV, or WebM video, 403 for a file the filesystem does not read or that is no
 * regular file, 404 for no file, and 416 for a range the file cannot give.
 */
export async function serveVideo(request: Request, fs: VideoFileSystem): Promise<Response> {
  const path = new URL(request.url).searchParams.get('path')
  if (path === null || !isAbsolute(path) || path.includes('\0')) return refuse(400, 'path must be the absolute path of a video file.')
  const type = VIDEO_MEDIA_TYPES[extname(path).toLowerCase()]
  if (type === undefined) return refuse(400, `${path} is no MP4, M4V, MOV, or WebM video.`)
  try {
    const target = await fs.resolve(path, { signal: request.signal })
    const info = await fs.stat(target, request.signal)
    if (info === undefined) return refuse(404, `No file at ${path}.`)
    if (info.type !== 'file') return refuse(403, `${path} is not a file.`)
    const size = info.size ?? 0
    const header = request.headers.get('Range')
    const whole = size === 0 ? undefined : { first: 0, last: size - 1 }
    const span = header === null ? whole : requestedSpan(header, size)
    if (header !== null && span === undefined) {
      return refuse(416, `The video has ${String(size)} bytes.`, { 'Content-Range': `bytes */${String(size)}` })
    }
    const headers: Record<string, string> = {
      ...HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes',
      'Content-Length': String(span === undefined ? 0 : span.last - span.first + 1),
    }
    if (header !== null && span !== undefined) headers['Content-Range'] = `bytes ${String(span.first)}-${String(span.last)}/${String(size)}`
    const status = header === null ? 200 : 206
    if (request.method === 'HEAD' || span === undefined) return new Response(null, { status, headers })
    return new Response(windowStream(spanWindows(fs, target, span, request.signal)), { status, headers })
  } catch (error) {
    const code = fsErrorCode(error)
    if (code === undefined) throw error
    if (code === 'FS_NOT_FOUND') return refuse(404, `No file at ${path}.`)
    return refuse(403, `${path} could not be read (${code}).`)
  }
}
