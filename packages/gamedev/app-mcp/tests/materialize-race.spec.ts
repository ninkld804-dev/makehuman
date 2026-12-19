/**
 * Folder payload copies whose rename into place fails: because another server process put the same copy there first,
 * which stays, or for a reason that the error reports, with nothing left behind.
 */
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { materializePayload } from '../src/materialize.ts'
import { temporaryDirectory } from './harness.ts'

const flags = vi.hoisted(() => ({
  /** Runs instead of the first rename of a temporary folder copy; the real rename follows unless it throws. */
  beforeFolderRename: undefined as ((from: string, to: string) => Promise<void>) | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: async (from: string, to: string): Promise<void> => {
      const hook = flags.beforeFolderRename
      if (hook !== undefined && basename(from).endsWith('.tmp')) {
        flags.beforeFolderRename = undefined
        await hook(from, to)
      }
      await actual.rename(from, to)
    },
  }
})

afterEach(() => { flags.beforeFolderRename = undefined })

async function shippedFolder(root: string): Promise<{ readonly url: URL; readonly path: string }> {
  const path = join(root, 'shipped', 'wasd_model')
  await mkdir(join(path, 'textures'), { recursive: true })
  await writeFile(join(path, '__init__.py'), 'from .shapes import box\n')
  await writeFile(join(path, 'textures', 'sets.json'), '{}\n')
  return { url: pathToFileURL(path), path }
}

describe('materializePayload of a folder whose rename into place fails', () => {
  it('keeps the copy that another server process put in place first', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-race-')
    const shipped = await shippedFolder(root)
    flags.beforeFolderRename = async (_from, to) => { await cp(shipped.path, to, { recursive: true }) }
    const copy = await materializePayload(shipped.url, join(root, 'data'))
    expect(await readFile(join(copy, '__init__.py'), 'utf8')).toBe('from .shapes import box\n')
    expect(await readFile(join(copy, 'textures', 'sets.json'), 'utf8')).toBe('{}\n')
    expect(await readdir(dirname(copy))).toEqual(['wasd_model'])
  })

  it('rejects with the rename\'s error when nothing is in the way, and leaves no temporary folder', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-race-')
    const shipped = await shippedFolder(root)
    flags.beforeFolderRename = async (from, to) => {
      throw Object.assign(new Error(`EACCES: permission denied, rename '${from}' -> '${to}'`), { code: 'EACCES', syscall: 'rename' })
    }
    await expect(materializePayload(shipped.url, join(root, 'data'))).rejects.toMatchObject({ code: 'EACCES' })
    const [directory = ''] = await readdir(join(root, 'data', 'payload'))
    expect(await readdir(join(root, 'data', 'payload', directory))).toEqual([])
  })
})
