/**
 * `GET /api/wasd-plugins.video`: a video file with its media type, whole or the byte range a `Range` header asks for,
 * streamed in windows that the reader pulls one at a time; the refusals of a request that names no absolute video path,
 * a file the filesystem does not read or that is no regular file, and a range the file cannot give; and a response that
 * ends early when the video gets shorter while it streams. The filesystem stand-in keeps the files in memory.
 */
import { describe, expect, it } from 'vitest'
import type { FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import { requestedSpan, serveVideo, VIDEO_ROUTE, type VideoFileSystem } from '../src/video.ts'

/** A file of the stand-in: its bytes, or a folder; `refuse` makes every read of it fail with that filesystem code. */
interface Entry {
  readonly bytes?: Uint8Array
  readonly refuse?: string
}

/**
 * The stand-in filesystem, which records each read.
 * @param entries - files and folders by absolute path; a path without bytes or a refusal is a folder.
 */
function memory(entries: Record<string, Entry>) {
  const reads: Array<{ readonly offset: number; readonly length: number }> = []
  const fs: VideoFileSystem = {
    resolve(path) {
      const refused = entries[path]?.refuse
      if (refused !== undefined) return Promise.reject(Object.assign(new Error(refused), { code: refused }))
      return Promise.resolve({ targetKey: path as FsTargetKey, displayPath: path })
    },
    stat(target) {
      const entry = entries[target.targetKey]
      if (entry === undefined) return Promise.resolve(undefined)
      const bytes = entry.bytes
      return Promise.resolve(bytes === undefined
        ? { version: 'folder' as FsVersion, type: 'directory' }
        : { version: 'v1' as FsVersion, type: 'file', size: bytes.byteLength })
    },
    readByteRange(target, range) {
      reads.push({ offset: range.offset, length: range.length })
      const bytes = entries[target.targetKey]?.bytes ?? new Uint8Array()
      return Promise.resolve(bytes.slice(range.offset, range.offset + range.length))
    },
  }
  return { fs, reads }
}

const CLIP = '/games/neon/clips/jump.mp4'
const TEXT = new TextEncoder()

async function get(fs: VideoFileSystem, path: string | null, headers: Record<string, string> = {}, method = 'GET'): Promise<Response> {
  const params = new URLSearchParams({ ...path === null ? {} : { path }, v: 'v1' })
  return await serveVideo(new Request(`http://host${VIDEO_ROUTE}?${params.toString()}`, { method, headers }), fs)
}

describe('video route', () => {
  it('serves a video whole with its media type, or the range a request asks for, and only headers to HEAD', async () => {
    const { fs } = memory({ [CLIP]: { bytes: TEXT.encode('0123456789') } })
    const whole = await get(fs, CLIP)
    expect([whole.status, whole.headers.get('Content-Type'), whole.headers.get('Accept-Ranges'), whole.headers.get('Content-Length')])
      .toEqual([200, 'video/mp4', 'bytes', '10'])
    expect([whole.headers.get('Cache-Control'), whole.headers.get('X-Content-Type-Options'), await whole.text()])
      .toEqual(['private, no-store', 'nosniff', '0123456789'])
    const part = await get(fs, CLIP, { Range: 'bytes=2-5' })
    expect([part.status, part.headers.get('Content-Range'), part.headers.get('Content-Length'), await part.text()]).toEqual([206, 'bytes 2-5/10', '4', '2345'])
    const tail = await get(fs, CLIP, { Range: 'bytes=-3' })
    expect([tail.headers.get('Content-Range'), await tail.text()]).toEqual(['bytes 7-9/10', '789'])
    const rest = await get(fs, CLIP, { Range: 'bytes=7-' })
    expect([rest.headers.get('Content-Range'), await rest.text()]).toEqual(['bytes 7-9/10', '789'])
    // A range past the end is cut at the file's last byte.
    const clipped = await get(fs, CLIP, { Range: 'bytes=5-99' })
    expect([clipped.headers.get('Content-Range'), await clipped.text()]).toEqual(['bytes 5-9/10', '56789'])
    const head = await get(fs, CLIP, {}, 'HEAD')
    expect([head.status, head.headers.get('Content-Length'), await head.text()]).toEqual([200, '10', ''])
    const headPart = await get(fs, CLIP, { Range: 'bytes=0-0' }, 'HEAD')
    expect([headPart.status, headPart.headers.get('Content-Range'), headPart.headers.get('Content-Length'), await headPart.text()])
      .toEqual([206, 'bytes 0-0/10', '1', ''])
  })

  it('names the media type of each video extension in any case', async () => {
    const paths = ['/v/a.MP4', '/v/b.m4v', '/v/c.mov', '/v/d.WebM']
    const { fs } = memory(Object.fromEntries(paths.map(path => [path, { bytes: TEXT.encode('x') }])))
    const types = await Promise.all(paths.map(async path => (await get(fs, path)).headers.get('Content-Type')))
    expect(types).toEqual(['video/mp4', 'video/mp4', 'video/quicktime', 'video/webm'])
  })

  it('streams a long video in windows that the reader pulls, and stops reading when the reader cancels', async () => {
    const long = new Uint8Array(2.5 * 1024 * 1024).map((_, index) => index % 251)
    const whole = memory({ [CLIP]: { bytes: long } })
    // Buffer.compare checks the 2.5 MiB in milliseconds, where a deep equality takes seconds.
    expect(Buffer.compare(new Uint8Array(await (await get(whole.fs, CLIP)).arrayBuffer()), long)).toBe(0)
    expect(whole.reads).toEqual([
      { offset: 0, length: 1024 * 1024 },
      { offset: 1024 * 1024, length: 1024 * 1024 },
      { offset: 2 * 1024 * 1024, length: 0.5 * 1024 * 1024 },
    ])
    const cancelled = memory({ [CLIP]: { bytes: long } })
    const body = (await get(cancelled.fs, CLIP)).body
    if (body === null) throw new Error('the response has no body')
    const reader = body.getReader()
    expect((await reader.read()).value?.byteLength).toBe(1024 * 1024)
    await reader.cancel()
    expect(cancelled.reads.length).toBeLessThan(3)
  })

  it('ends the response early when the video gets shorter while it streams', async () => {
    const bytes = TEXT.encode('0123456789')
    const { fs } = memory({ [CLIP]: { bytes } })
    const shrinking: VideoFileSystem = { ...fs, readByteRange: () => Promise.resolve(new Uint8Array()) }
    const response = await get(shrinking, CLIP)
    expect(response.status).toBe(200)
    await expect(response.text()).rejects.toThrow()
  })

  it('serves an empty video as no bytes, and refuses any range of it', async () => {
    const { fs, reads } = memory({ [CLIP]: { bytes: new Uint8Array() } })
    const empty = await get(fs, CLIP)
    expect([empty.status, empty.headers.get('Content-Length'), await empty.text()]).toEqual([200, '0', ''])
    const range = await get(fs, CLIP, { Range: 'bytes=0-' })
    expect([range.status, range.headers.get('Content-Range')]).toEqual([416, 'bytes */0'])
    expect(reads).toEqual([])
  })

  it('refuses a request without an absolute video path, a file it cannot serve, and a range the file cannot give', async () => {
    const { fs, reads } = memory({
      [CLIP]: { bytes: TEXT.encode('0123456789') },
      '/games/neon/clips.mp4': {},
      '/games/neon/locked.mp4': { refuse: 'FS_PERMISSION_DENIED' },
      '/games/neon/gone.mp4': { refuse: 'FS_NOT_FOUND' },
    })
    const status = async (path: string | null, headers: Record<string, string> = {}) => (await get(fs, path, headers)).status
    expect(await status(null)).toBe(400)
    expect(await status('clips/jump.mp4')).toBe(400)
    expect(await status('/games/neon/\0.mp4')).toBe(400)
    expect(await status('/games/neon/notes.txt')).toBe(400)
    expect(await status('/games/neon/missing.mp4')).toBe(404)
    expect(await status('/games/neon/gone.mp4')).toBe(404)
    expect(await status('/games/neon/clips.mp4')).toBe(403)
    const locked = await get(fs, '/games/neon/locked.mp4')
    expect([locked.status, await locked.text()]).toEqual([403, '/games/neon/locked.mp4 could not be read (FS_PERMISSION_DENIED).'])
    const past = await get(fs, CLIP, { Range: 'bytes=10-12' })
    expect([past.status, past.headers.get('Content-Range')]).toEqual([416, 'bytes */10'])
    expect(await status(CLIP, { Range: 'pages=1-2' })).toBe(416)
    expect(await status(CLIP, { Range: 'bytes=0-1,4-5' })).toBe(416)
    expect(reads).toEqual([])
  })

  it('passes on an error that is no filesystem refusal', async () => {
    const { fs } = memory({ [CLIP]: { bytes: TEXT.encode('0') } })
    const broken: VideoFileSystem = { ...fs, stat: () => Promise.reject(new Error('the disk is gone')) }
    await expect(get(broken, CLIP)).rejects.toThrow('the disk is gone')
    const odd: VideoFileSystem = { ...fs, stat: () => Promise.reject(Object.assign(new Error('odd'), { code: 'EODD' })) }
    await expect(get(odd, CLIP)).rejects.toThrow('odd')
  })
})

describe('requestedSpan', () => {
  it('reads one byte range of a file, and nothing it cannot give', () => {
    expect(requestedSpan(' bytes=0-0 ', 10)).toEqual({ first: 0, last: 0 })
    expect(requestedSpan('bytes=-20', 10)).toEqual({ first: 0, last: 9 })
    expect(requestedSpan('bytes=4-2', 10)).toBeUndefined()
    expect(requestedSpan('bytes=-0', 10)).toBeUndefined()
    expect(requestedSpan('bytes=-', 10)).toBeUndefined()
    expect(requestedSpan('bytes=-5', 0)).toBeUndefined()
  })
})
