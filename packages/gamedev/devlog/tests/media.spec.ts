/**
 * `GET /api/devlog.media`: a devlog file with its media type, whole or the byte range a `Range` header asks for, and the
 * refusals of a request that names no devlog video or image, a file outside the devlog folder by real path, or a range
 * the file cannot give. The filesystem stand-in resolves real paths on the local disk, as the composed filesystem's
 * local backend does.
 */
import { mkdir, mkdtemp, open, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import { byteRange, DEVLOG_MEDIA_ROUTE, serveDevlogMedia, type DevlogMediaFileSystem } from '../src/media.ts'

/** Real paths as targets; an absent file keeps its path, and a refused one throws the composed filesystem's code. */
const disk: DevlogMediaFileSystem = {
  async resolve(path, options) {
    const absolute = resolve(options?.cwd ?? '/', path)
    const real = await realpath(absolute).catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return absolute
      throw Object.assign(new Error(code), { code: 'FS_PERMISSION_DENIED' })
    })
    return { targetKey: real as FsTargetKey, displayPath: real }
  },
  contains(parent, child) {
    const inside = relative(parent.targetKey, child.targetKey)
    return !inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside)
  },
  async stat(target) {
    const info = await stat(target.targetKey).catch(() => undefined)
    if (info === undefined) return undefined
    return { version: String(info.mtimeMs) as FsVersion, type: info.isFile() ? 'file' : 'directory', size: info.size }
  },
  async readByteRange(target, range) {
    const handle = await open(target.targetKey)
    try {
      const bytes = new Uint8Array(range.length)
      const { bytesRead } = await handle.read(bytes, 0, range.length, range.offset)
      return bytes.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  },
}

let base = ''
let project = ''
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'dsh-devlog-media-')))
  project = join(base, 'game')
  await mkdir(join(project, 'devlog', 'videos'), { recursive: true })
  await writeFile(join(project, 'devlog', 'videos', 'jump.mp4'), '0123456789')
  await writeFile(join(project, 'secret.png'), 'secret')
})
afterEach(async () => { await rm(base, { recursive: true, force: true }) })

async function get(path: string | null, headers: Record<string, string> = {}, method = 'GET'): Promise<Response> {
  const params = new URLSearchParams({ root: project, ...path === null ? {} : { path } })
  return await serveDevlogMedia(new Request(`http://host${DEVLOG_MEDIA_ROUTE}?${params.toString()}`, { method, headers }), disk)
}

describe('devlog media route', () => {
  it('serves a clip whole with its media type, or the range a request asks for', async () => {
    const whole = await get('devlog/videos/jump.mp4')
    expect([whole.status, whole.headers.get('Content-Type'), whole.headers.get('Accept-Ranges'), await whole.text()]).toEqual([200, 'video/mp4', 'bytes', '0123456789'])
    const part = await get('devlog/videos/jump.mp4', { Range: 'bytes=2-5' })
    expect([part.status, part.headers.get('Content-Range'), part.headers.get('Content-Length'), await part.text()]).toEqual([206, 'bytes 2-5/10', '4', '2345'])
    const tail = await get('devlog/videos/jump.mp4', { Range: 'bytes=-3' })
    expect(await tail.text()).toBe('789')
    const rest = await get('devlog/videos/jump.mp4', { Range: 'bytes=7-' })
    expect([rest.headers.get('Content-Range'), await rest.text()]).toEqual(['bytes 7-9/10', '789'])
    const head = await get('devlog/videos/jump.mp4', {}, 'HEAD')
    expect([head.status, head.headers.get('Content-Length'), await head.text()]).toEqual([200, '10', ''])
  })

  it('refuses ranges the file cannot give', async () => {
    const outside = await get('devlog/videos/jump.mp4', { Range: 'bytes=10-12' })
    expect([outside.status, outside.headers.get('Content-Range')]).toEqual([416, 'bytes */10'])
    expect((await get('devlog/videos/jump.mp4', { Range: 'pages=1-2' })).status).toBe(416)
    expect(byteRange('bytes=4-2', 10)).toBeUndefined()
    expect(byteRange('bytes=-', 10)).toBeUndefined()
    expect(byteRange('bytes=5-100', 10)).toEqual({ start: 5, end: 9 })
    expect(byteRange(null, 10)).toEqual({ start: 0, end: 9 })
  })

  it('serves an empty file as empty', async () => {
    await writeFile(join(project, 'devlog', 'videos', 'empty.webm'), '')
    const empty = await get('devlog/videos/empty.webm')
    expect([empty.status, empty.headers.get('Content-Type'), await empty.text()]).toEqual([200, 'video/webm', ''])
  })

  it('serves only videos and images inside the devlog folder by real path', async () => {
    expect((await get(null)).status).toBe(400)
    expect((await get('devlog/DEVLOG.md')).status).toBe(400)
    expect((await get('secret.png')).status).toBe(403)
    expect((await get('devlog/../secret.png')).status).toBe(403)
    await symlink(join(project, 'secret.png'), join(project, 'devlog', 'videos', 'link.png'))
    expect((await get('devlog/videos/link.png')).status).toBe(403)
    expect((await get('devlog/videos/gone.mp4')).status).toBe(404)
    await mkdir(join(project, 'devlog', 'videos', 'folder.mp4'))
    expect((await get('devlog/videos/folder.mp4')).status).toBe(403)
    const relativeRoot = await serveDevlogMedia(new Request(`http://host${DEVLOG_MEDIA_ROUTE}?root=game&path=devlog/videos/jump.mp4`), disk)
    expect(relativeRoot.status).toBe(400)
  })

  it('answers a filesystem refusal by its code', async () => {
    const refusing: DevlogMediaFileSystem = {
      ...disk,
      resolve: () => Promise.reject(Object.assign(new Error('denied'), { code: 'FS_PERMISSION_DENIED' })),
    }
    const missing: DevlogMediaFileSystem = { ...disk, stat: () => Promise.reject(Object.assign(new Error('gone'), { code: 'FS_NOT_FOUND' })) }
    const request = (): Request => new Request(`http://host${DEVLOG_MEDIA_ROUTE}?${new URLSearchParams({ root: project, path: 'devlog/videos/jump.mp4' }).toString()}`)
    expect((await serveDevlogMedia(request(), refusing)).status).toBe(403)
    expect((await serveDevlogMedia(request(), missing)).status).toBe(404)
    const broken: DevlogMediaFileSystem = { ...disk, stat: () => Promise.reject(new Error('disk on fire')) }
    await expect(serveDevlogMedia(request(), broken)).rejects.toThrow('disk on fire')
  })

  it('fails the stream of a file that got shorter while it was read', async () => {
    const shrinking: DevlogMediaFileSystem = { ...disk, readByteRange: () => Promise.resolve(new Uint8Array()) }
    const response = await serveDevlogMedia(
      new Request(`http://host${DEVLOG_MEDIA_ROUTE}?${new URLSearchParams({ root: project, path: 'devlog/videos/jump.mp4' }).toString()}`), shrinking)
    await expect(response.text()).rejects.toThrow('the file got shorter while it was read')
  })
})
