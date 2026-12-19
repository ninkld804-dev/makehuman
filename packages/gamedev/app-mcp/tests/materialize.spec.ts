/** Payload copies of files and folders: content-addressed, idempotent, atomic, and readable as ordinary files. */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { materializePayload } from '../src/materialize.ts'
import { temporaryDirectory } from './harness.ts'

async function shipped(directory: string, name: string, content: string): Promise<URL> {
  const path = join(directory, name)
  await writeFile(path, content)
  return pathToFileURL(path)
}

function digest(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 16)
}

/** A shipped folder: each file by its path relative to the folder, with `/` separators. */
type Tree = Readonly<Record<string, string>>

const LIBRARY: Tree = {
  '__init__.py': 'from .shapes import box\n',
  'shapes.py': 'def box(name, size):\n    pass\n',
  'textures/sets.json': '{"rock_01": {}}\n',
  'textures/rock_01/color.jpg': '\u00ff\u00d8 rock pixels',
}

async function shippedFolder(root: string, tree: Tree): Promise<URL> {
  const folder = join(root, 'shipped', 'wasd_model')
  await rm(folder, { recursive: true, force: true })
  for (const [path, content] of Object.entries(tree)) {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), content)
  }
  return pathToFileURL(`${folder}/`)
}

/** The digest of a folder: each file, in path order, by its relative path, its length, and its bytes. */
function folderDigest(tree: Tree): string {
  const hash = createHash('sha256')
  for (const path of Object.keys(tree).sort()) {
    const bytes = Buffer.from(tree[path] as string)
    hash.update(`${path}\0${String(bytes.length)}\0`).update(bytes)
  }
  return hash.digest('hex').slice(0, 16)
}

/** Every file under `folder` with its content, by path relative to `folder`. */
async function readTree(folder: string): Promise<Record<string, string>> {
  const tree: Record<string, string> = {}
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    tree[path.slice(folder.length + 1).split('\\').join('/')] = await readFile(path, 'utf8')
  }
  return tree
}

describe('materializePayload', () => {
  it('copies the file under its content hash and returns the real path', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shipped(root, 'wasd_worker.py', 'print("hello")\n')
    const copy = await materializePayload(source, join(root, 'data'))
    expect(copy).toBe(join(await realpath(root), 'data', 'payload', digest('print("hello")\n'), 'wasd_worker.py'))
    expect(await readFile(copy, 'utf8')).toBe('print("hello")\n')
    const reference = join(root, 'reference')
    await writeFile(reference, '', { mode: 0o644 })
    expect((await stat(copy)).mode & 0o777).toBe((await stat(reference)).mode & 0o777)
  })

  it('reuses an identical copy without rewriting it', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shipped(root, 'harness.gd', 'extends SceneTree\n')
    const first = await materializePayload(source, root)
    const before = await stat(first)
    const second = await materializePayload(source, root)
    expect(second).toBe(first)
    expect((await stat(second)).ino).toBe(before.ino)
    expect(await readdir(join(root, 'payload', digest('extends SceneTree\n')))).toEqual(['harness.gd'])
  })

  it('gives each content version its own directory', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const shippedDir = join(root, 'shipped')
    await mkdir(shippedDir)
    const one = await materializePayload(await shipped(shippedDir, 'worker.py', 'v1'), root)
    const two = await materializePayload(await shipped(shippedDir, 'worker.py', 'v2'), root)
    expect(one).not.toBe(two)
    expect(await readFile(one, 'utf8')).toBe('v1')
    expect(await readFile(two, 'utf8')).toBe('v2')
  })

  it('replaces a copy whose bytes changed', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shipped(root, 'worker.py', 'original')
    const copy = await materializePayload(source, root)
    await writeFile(copy, 'tampered')
    expect(await materializePayload(source, root)).toBe(copy)
    expect(await readFile(copy, 'utf8')).toBe('original')
  })

  it('resolves symlinks in the data root', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    await mkdir(join(root, 'real'))
    await symlink(join(root, 'real'), join(root, 'link'))
    const copy = await materializePayload(await shipped(root, 'worker.py', 'linked'), join(root, 'link'))
    expect(copy).toBe(join(await realpath(root), 'real', 'payload', digest('linked'), 'worker.py'))
  })

  it('removes its temporary file when the copy cannot be put in place', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shipped(root, 'worker.py', 'blocked')
    const directory = join(root, 'payload', digest('blocked'))
    // A non-empty directory where the copy belongs makes the rename fail.
    await mkdir(join(directory, 'worker.py', 'occupied'), { recursive: true })
    await expect(materializePayload(source, root)).rejects.toMatchObject({ syscall: 'rename' })
    expect(await readdir(directory)).toEqual(['worker.py'])
  })

  it('rejects a source that is not a file URL', async () => {
    await expect(materializePayload(new URL('https://example.com/worker.py'), '/tmp')).rejects.toThrow(TypeError)
  })

  it('reports a missing source', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    await expect(materializePayload(pathToFileURL(join(root, 'absent.py')), root)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('materializePayload of a folder', () => {
  it('copies every file of the folder and its subfolders under the hash of their paths and bytes', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const copy = await materializePayload(await shippedFolder(root, LIBRARY), join(root, 'data'))
    expect(copy).toBe(join(await realpath(root), 'data', 'payload', folderDigest(LIBRARY), 'wasd_model'))
    expect(await readTree(copy)).toEqual(LIBRARY)
    const reference = join(root, 'reference')
    await writeFile(reference, '', { mode: 0o644 })
    expect((await stat(join(copy, 'textures', 'rock_01', 'color.jpg'))).mode & 0o777).toBe((await stat(reference)).mode & 0o777)
    expect(await readdir(join(root, 'data', 'payload', folderDigest(LIBRARY)))).toEqual(['wasd_model'])
  })

  it('reuses a copy that holds every shipped file, also after files were added to it, without rewriting it', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shippedFolder(root, LIBRARY)
    const copy = await materializePayload(source, root)
    const before = await stat(join(copy, 'shapes.py'))
    await mkdir(join(copy, '__pycache__'))
    await writeFile(join(copy, '__pycache__', 'shapes.cpython-313.pyc'), 'bytecode')
    expect(await materializePayload(source, root)).toBe(copy)
    expect((await stat(join(copy, 'shapes.py'))).ino).toBe(before.ino)
    expect(await readFile(join(copy, '__pycache__', 'shapes.cpython-313.pyc'), 'utf8')).toBe('bytecode')
  })

  it('gives each version of the folder its own directory: a changed file, and a file under another path', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const one = await materializePayload(await shippedFolder(root, LIBRARY), root)
    const changed = { ...LIBRARY, 'shapes.py': 'def box(name, size, at=(0, 0, 0)):\n    pass\n' }
    const two = await materializePayload(await shippedFolder(root, changed), root)
    const { 'textures/sets.json': sets, ...rest } = LIBRARY
    const moved = { ...rest, 'textures/index.json': sets as string }
    const three = await materializePayload(await shippedFolder(root, moved), root)
    expect(new Set([one, two, three]).size).toBe(3)
    expect(await readTree(one)).toEqual(LIBRARY)
    expect(await readTree(two)).toEqual(changed)
    expect(await readTree(three)).toEqual(moved)
  })

  it('replaces a copy whose files changed or went missing, and leaves nothing else beside it', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const source = await shippedFolder(root, LIBRARY)
    const copy = await materializePayload(source, root)
    await writeFile(join(copy, 'shapes.py'), 'tampered')
    await rm(join(copy, 'textures', 'sets.json'))
    expect(await materializePayload(source, root)).toBe(copy)
    expect(await readTree(copy)).toEqual(LIBRARY)
    expect(await readdir(dirname(copy))).toEqual(['wasd_model'])
  })

  it('replaces a file that sits where the copy belongs', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    const directory = join(root, 'payload', folderDigest(LIBRARY))
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'wasd_model'), 'not a folder')
    const copy = await materializePayload(await shippedFolder(root, LIBRARY), root)
    expect(await readTree(copy)).toEqual(LIBRARY)
    expect(await readdir(directory)).toEqual(['wasd_model'])
  })

  it('copies an empty folder', async () => {
    const root = await temporaryDirectory('dsh-app-mcp-payload-')
    await mkdir(join(root, 'shipped', 'empty'), { recursive: true })
    const copy = await materializePayload(pathToFileURL(join(root, 'shipped', 'empty')), root)
    expect(copy).toBe(join(await realpath(root), 'payload', folderDigest({}), 'empty'))
    expect(await readdir(copy)).toEqual([])
  })
})
