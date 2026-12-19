/**
 * `GET /api/devlog.media`: a video or image of a project's devlog, for the previews of the Create devlog dialog. The
 * request names the project folder (`root`) and the file (`path`, relative to the folder, inside its `devlog/` folder);
 * the route resolves both through the Host's composed filesystem, following every link, and serves only a file whose
 * real path lies inside the devlog folder and whose extension is a video's or an image's, with that media type, so
 * that `<video>` and `<img>` elements play and show it. A `Range` request of one byte range gets that range, which lets
 * a video seek. The connection service authenticates every request, and the route is the owner's alone: a Live Share
 * viewer reaches no fetch route.
 * @module @deepseek-ai/dsh-devlog/src/media
 */
import { extname, isAbsolute, join } from 'node:path'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { DEVLOG_FOLDER } from './devlog.ts'

/** Path of the route on the connection's fetch registry. */
export const DEVLOG_MEDIA_ROUTE = '/api/devlog.media'

/** The media type of each extension the route serves. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
}

/** Bytes of each read of a response's stream. */
const WINDOW_BYTES = 1024 * 1024

/** The filesystem operations the route uses. */
export type DevlogMediaFileSystem = Pick<FileSystem, 'resolve' | 'contains' | 'stat' | 'readByteRange'>

const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }

function refuse(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ message }), { status, headers: { ...HEADERS, ...extra, 'Content-Type': 'application/json' } })
}

/**
 * The byte range a `Range` header asks for.
 * @param header - the header, or null without one.
 * @param size - the file's size.
 * @returns the first and last byte, the whole file without a header, or undefined for a range the file cannot give.
 */
export function byteRange(header: string | null, size: number): { readonly start: number; readonly end: number } | undefined {
  if (header === null) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
  if (match === null || (match[1] === '' && match[2] === '')) return undefined
  const [first, last] = [match[1] as string, match[2] as string]
  // `bytes=-N` asks for the last N bytes.
  const start = first === '' ? Math.max(0, size - Number(last)) : Number(first)
  const end = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1)
  return start <= end && start < size ? { start, end } : undefined
}

/**
 * Stream bytes `start` to `end` of a file.
 * @returns the stream.
 */
function streamRange(
  fs: DevlogMediaFileSystem, target: FsTarget, start: number, end: number, signal: AbortSignal,
): ReadableStream<Uint8Array> {
  let offset = start
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset > end) {
        controller.close()
        return
      }
      const bytes = await fs.readByteRange(target, { offset, length: Math.min(WINDOW_BYTES, end - offset + 1) }, signal)
      if (bytes.byteLength === 0) {
        controller.error(new Error('the file got shorter while it was read'))
        return
      }
      offset += bytes.byteLength
      controller.enqueue(bytes)
    },
  })
}

/**
 * Answer one request of the route.
 * @param request - `GET` or `HEAD` with `root` and `path`, and an optional `Range` header.
 * @param fs - the Host's composed filesystem.
 * @returns the file or the asked range with its media type, or a refusal: 400 for a bad request or a file that is no
 * video or image, 403 for a file outside the devlog folder or no regular file, 404 for no file, 416 for a range the file
 * cannot give.
 */
export async function serveDevlogMedia(request: Request, fs: DevlogMediaFileSystem): Promise<Response> {
  const params = new URL(request.url).searchParams
  const root = params.get('root')
  const path = params.get('path')
  if (root === null || !isAbsolute(root) || path === null || path === '' || root.includes('\0') || path.includes('\0')) {
    return refuse(400, 'root must be an absolute folder and path a file of its devlog.')
  }
  const type = MEDIA_TYPES[extname(path).toLowerCase()]
  if (type === undefined) return refuse(400, `${path} is no video or image of the devlog.`)
  try {
    const folder = await fs.resolve(join(root, DEVLOG_FOLDER), { signal: request.signal })
    const target = await fs.resolve(path, { cwd: root, signal: request.signal })
    if (!fs.contains(folder, target)) return refuse(403, `${path} is outside the devlog folder of ${root}.`)
    const info = await fs.stat(target, request.signal)
    if (info === undefined) return refuse(404, `No file at ${path}.`)
    if (info.type !== 'file') return refuse(403, `${path} is not a file.`)
    const size = info.size ?? 0
    const range = size === 0 ? undefined : byteRange(request.headers.get('Range'), size)
    if (range === undefined && size > 0) return refuse(416, `The file has ${String(size)} bytes.`, { 'Content-Range': `bytes */${String(size)}` })
    const partial = request.headers.has('Range') && range !== undefined
    const length = range === undefined ? 0 : range.end - range.start + 1
    const headers = {
      ...HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(length),
      ...partial ? { 'Content-Range': `bytes ${String(range.start)}-${String(range.end)}/${String(size)}` } : {},
    }
    const status = partial ? 206 : 200
    if (request.method === 'HEAD' || range === undefined) return new Response(null, { status, headers })
    return new Response(streamRange(fs, target, range.start, range.end, request.signal), { status, headers })
  } catch (error) {
    const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined
    if (code === 'FS_NOT_FOUND') return refuse(404, `No file at ${path}.`)
    if (typeof code === 'string' && code.startsWith('FS_')) return refuse(403, `${path} cannot be read.`)
    throw error
  }
}
