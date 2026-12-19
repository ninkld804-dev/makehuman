/** The native extensions come from a local folder or the pinned archive, checked against its digest, into a game. */
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installNativeExtensions, NATIVE_DIR, NativeExtensionsError, nativeExtensionsFolder } from '../src/native-extensions.ts'
import { nativeLibraries, writeNativeExtensions as extensions } from './native-extensions-fixture.ts'

/** The renames a spec refuses: an error for a move the system refuses, undefined to let the move happen. */
const refuse = vi.hoisted(() => ({ rename: (_from: string, _to: string): Error | undefined => undefined }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      const error = refuse.rename(from, to)
      if (error !== undefined) throw error
      await actual.rename(from, to)
    },
  }
})

const scratch: string[] = []
afterEach(async () => {
  refuse.rename = () => undefined
  await Promise.all(scratch.splice(0).map(folder => rm(folder, { recursive: true, force: true })))
})

/** The error the system gives a rename it refuses. */
function refused(code: string, from: string, to: string): Error {
  return Object.assign(new Error(`${code}: rename '${from}' -> '${to}'`), { code })
}

async function folder(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'dsh-wasd-native-spec-'))
  scratch.push(created)
  return created
}

/** The text of the README.md in a folder's `addons/wasd_native/`, which tells one copy from another. */
async function marker(root: string): Promise<string> {
  return await readFile(join(root, NATIVE_DIR, 'README.md'), 'utf8')
}

const ARCHIVE = Buffer.from('the archive bytes')
const DIGEST = createHash('sha256').update(ARCHIVE).digest('hex')
const never = new AbortController().signal

describe('nativeExtensionsFolder', () => {
  it('takes a local folder that holds the extensions and their libraries, and refuses one that does not', async () => {
    const local = await folder()
    await extensions(local)
    const source = { path: local, archiveUrl: 'https://unused.test/a.zip', sha256: DIGEST }
    expect(await nativeExtensionsFolder(source, await folder(), () => Promise.reject(new Error('no fetch')), () => Promise.reject(new Error('no unpack')), never)).toBe(local)
    const empty = await folder()
    await expect(nativeExtensionsFolder({ ...source, path: empty }, await folder(), fetch, () => Promise.resolve(), never))
      .rejects.toThrow(new NativeExtensionsError(`${empty} lacks ${NATIVE_DIR}/twovoip.gdextension`))
    expect(await nativeExtensionsFolder({ path: '', archiveUrl: '', sha256: '' }, await folder(), fetch, () => Promise.resolve(), never)).toBeUndefined()
    // A library that an extension file names is missing, as one that a repository leaves out or an antivirus took.
    const dll = nativeLibraries('webrtc')[1]
    await rm(join(local, NATIVE_DIR, dll))
    await expect(nativeExtensionsFolder(source, await folder(), fetch, () => Promise.resolve(), never))
      .rejects.toThrow(new NativeExtensionsError(`${local} lacks ${NATIVE_DIR}/${dll}, which ${NATIVE_DIR}/webrtc.gdextension names`))
    // A macOS framework is a folder.
    await writeFile(join(local, NATIVE_DIR, dll), 'pe')
    const framework = nativeLibraries('twovoip')[0]
    await rm(join(local, NATIVE_DIR, framework), { recursive: true })
    await writeFile(join(local, NATIVE_DIR, framework), 'not a folder')
    await expect(nativeExtensionsFolder(source, await folder(), fetch, () => Promise.resolve(), never))
      .rejects.toThrow(`lacks ${NATIVE_DIR}/${framework}, which ${NATIVE_DIR}/twovoip.gdextension names`)
    // An extension file that names no library loads on no platform.
    await writeFile(join(local, NATIVE_DIR, 'twovoip.gdextension'), '[configuration]\n\nentry_symbol = "twovoip_init"\n\n[libraries]\n\n; none yet\n')
    await expect(nativeExtensionsFolder(source, await folder(), fetch, () => Promise.resolve(), never))
      .rejects.toThrow(`lacks the libraries of ${NATIVE_DIR}/twovoip.gdextension, which names none`)
  })

  it('downloads the pinned archive once, checks its digest, and unpacks it into the cache', async () => {
    const cache = await folder()
    const fetched: string[] = []
    const fetchUrl: typeof fetch = (input) => {
      fetched.push(input instanceof Request ? input.url : input instanceof URL ? input.href : input)
      return Promise.resolve(new Response(ARCHIVE))
    }
    const unpacked: string[] = []
    const unpack = async (archive: string, into: string): Promise<void> => {
      expect(await readFile(archive)).toEqual(ARCHIVE)
      unpacked.push(into)
      await extensions(into)
    }
    const source = { path: '', archiveUrl: 'https://releases.test/wasd-native-1.0.0.zip', sha256: DIGEST }
    const found = await nativeExtensionsFolder(source, cache, fetchUrl, unpack, never)
    expect(found).toBe(join(cache, DIGEST))
    expect(await nativeExtensionsFolder(source, cache, fetchUrl, unpack, never)).toBe(found)
    expect(fetched).toEqual(['https://releases.test/wasd-native-1.0.0.zip'])
    // Nothing but the unpacked archive stays in the cache.
    expect(await readdir(cache)).toEqual([DIGEST])
  })

  it('refuses another digest, a failed download, and an archive without the extensions, leaving no cache', async () => {
    const cache = await folder()
    const answer = (status: number): typeof fetch => () => Promise.resolve(new Response(status === 200 ? ARCHIVE : 'missing', { status }))
    const source = { path: '', archiveUrl: 'https://releases.test/a.zip', sha256: DIGEST }
    await expect(nativeExtensionsFolder({ ...source, sha256: 'f'.repeat(64) }, cache, answer(200), extensions, never))
      .rejects.toThrow(`the native extensions archive has SHA-256 ${DIGEST}, not the pinned ${'f'.repeat(64)}`)
    await expect(nativeExtensionsFolder(source, cache, answer(404), extensions, never)).rejects.toThrow('did not download (HTTP 404)')
    await expect(nativeExtensionsFolder(source, cache, answer(200), () => Promise.resolve(), never))
      .rejects.toThrow(`the native extensions archive lacks ${NATIVE_DIR}/twovoip.gdextension`)
    expect(await readdir(cache)).toEqual([])
  })

  it('downloads again into a cache folder that lacks an extension file or a library, and keeps one that another setup finished', async () => {
    const cache = await folder()
    const source = { path: '', archiveUrl: 'https://releases.test/a.zip', sha256: DIGEST }
    const download: typeof fetch = () => Promise.resolve(new Response(ARCHIVE))
    // A run that stopped while the cache folder was written, or files deleted from it, left one extension file.
    await mkdir(join(cache, DIGEST, NATIVE_DIR), { recursive: true })
    await writeFile(join(cache, DIGEST, NATIVE_DIR, 'twovoip.gdextension'), 'partial')
    expect(await nativeExtensionsFolder(source, cache, download, async (_archive, into) => { await extensions(into, 'v1') }, never))
      .toBe(join(cache, DIGEST))
    expect(await marker(join(cache, DIGEST))).toBe('v1')
    expect(await readFile(join(cache, DIGEST, NATIVE_DIR, 'webrtc.gdextension'), 'utf8')).toContain('[libraries]')
    expect(await readdir(cache)).toEqual([DIGEST])

    // A cache folder with both extension files but without a library they name, as one an antivirus took, too.
    await rm(join(cache, DIGEST, NATIVE_DIR, nativeLibraries('twovoip')[1]))
    expect(await nativeExtensionsFolder(source, cache, download, async (_archive, into) => { await extensions(into, 'v2') }, never))
      .toBe(join(cache, DIGEST))
    expect(await marker(join(cache, DIGEST))).toBe('v2')
    expect(await readdir(cache)).toEqual([DIGEST])

    // Another setup's folder, whole, appears while this one unpacks; it stays as it is.
    await rm(join(cache, DIGEST), { recursive: true })
    const unpack = async (_archive: string, into: string): Promise<void> => {
      await extensions(into, 'mine')
      await extensions(join(cache, DIGEST), 'theirs')
    }
    expect(await nativeExtensionsFolder(source, cache, download, unpack, never)).toBe(join(cache, DIGEST))
    expect(await marker(join(cache, DIGEST))).toBe('theirs')
    expect(await readdir(cache)).toEqual([DIGEST])
  })
})

describe('installNativeExtensions', () => {
  it('replaces the project\'s copy, lists the extensions where Godot keeps its list, and leaves a link alone', async () => {
    const source = await folder()
    await extensions(source, 'v2')
    const project = await folder()
    await extensions(project, 'v1')
    await writeFile(join(project, NATIVE_DIR, 'old.dll'), 'old')
    await installNativeExtensions(project, source)
    expect(await marker(project)).toBe('v2')
    expect(await readdir(join(project, NATIVE_DIR))).not.toContain('old.dll')
    // Without a .godot folder there is no list to keep.
    await expect(lstat(join(project, '.godot'))).rejects.toThrow()
    await mkdir(join(project, '.godot'))
    await writeFile(join(project, '.godot', 'extension_list.cfg'), 'res://addons/other/other.gdextension\nres://addons/wasd_native/webrtc.gdextension\n')
    await installNativeExtensions(project, source)
    expect(await readFile(join(project, '.godot', 'extension_list.cfg'), 'utf8')).toBe(
      'res://addons/other/other.gdextension\nres://addons/wasd_native/webrtc.gdextension\nres://addons/wasd_native/twovoip.gdextension\n',
    )
    expect((await readdir(join(project, 'addons'))).filter(name => name.startsWith('.'))).toEqual([])

    const linked = await folder()
    await mkdir(join(linked, 'addons'))
    await symlink(source, join(linked, NATIVE_DIR))
    await expect(installNativeExtensions(linked, source)).rejects.toThrow('is a link')
  })

  it('keeps the project\'s copy when the new one cannot take its place, and moves a copy the system holds for a moment', async () => {
    const source = await folder()
    await extensions(source, 'v2')
    const project = await folder()
    await extensions(project, 'v1')
    const target = join(project, NATIVE_DIR)
    const hidden = async (): Promise<string[]> => (await readdir(join(project, 'addons'))).filter(name => name.startsWith('.'))
    // The new copy never takes the place of the project's copy, which moved aside first.
    refuse.rename = (from, to) => to === target && !from.endsWith('-old') ? refused('EXDEV', from, to) : undefined
    await expect(installNativeExtensions(project, source)).rejects.toThrow('EXDEV')
    expect(await marker(project)).toBe('v1')
    expect(await hidden()).toEqual([])
    // A rename the system refuses for a moment runs again.
    let holds = 1
    refuse.rename = (from, to) => to === target && holds-- > 0 ? refused('EBUSY', from, to) : undefined
    await installNativeExtensions(project, source)
    expect(await marker(project)).toBe('v2')
    expect(await hidden()).toEqual([])
  })

  it('writes nothing through an addons folder that is a link leading outside the project or to no folder', async () => {
    const source = await folder()
    await extensions(source)
    const shared = await folder()
    const project = await folder()
    await symlink(shared, join(project, 'addons'))
    // The link's target is read before the install starts, so the install's rejection is handled as soon as it happens.
    const target = await realpath(shared)
    await expect(installNativeExtensions(project, source))
      .rejects.toThrow(`the project's addons folder is a link that leads outside it, to ${target}`)
    expect(await readdir(shared)).toEqual([])

    const gone = join(await folder(), 'gone')
    const dangling = await folder()
    await symlink(gone, join(dangling, 'addons'))
    await expect(installNativeExtensions(dangling, source)).rejects.toThrow('where no folder exists')
    await expect(lstat(gone)).rejects.toThrow()
  })
})
