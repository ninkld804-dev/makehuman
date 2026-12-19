/**
 * What the package ships for `build_models`: the files that `package.json` publishes, which the Desktop app packs into
 * its archive on macOS and Windows alike, hold the driver and every file of the `wasd_model` library, each texture set
 * that `textures/sets.json` lists included; and the copy that the server makes outside the archive holds them all.
 */
import { globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { materializePayload } from '@deepseek-ai/dsh-app-mcp'
import { materializeModelLibrary, MODEL_LIBRARY } from '../src/models.ts'

const PACKAGE = fileURLToPath(new URL('..', import.meta.url))
const LIBRARY = fileURLToPath(MODEL_LIBRARY)

/** Every file in `folder` and its subfolders, relative to `root` with `/` separators, without Python's bytecode caches. */
function filesIn(folder: string, root: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.parentPath.split(sep).includes('__pycache__'))
    .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/** The package's files that npm publishes from `package.json`'s `files`, as `scripts/publint-all.ts` reads them. */
function published(): Set<string> {
  const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { readonly files: readonly string[] }
  const paths = new Set<string>()
  for (const pattern of manifest.files) {
    for (const match of globSync(pattern, { cwd: PACKAGE })) {
      const path = join(PACKAGE, match)
      if (statSync(path).isDirectory()) for (const file of filesIn(path, PACKAGE)) paths.add(file)
      else paths.add(relative(PACKAGE, path).split(sep).join('/'))
    }
  }
  return paths
}

/** Each texture set's folder and the maps it holds, from `textures/sets.json`. */
function textureSets(): [string, readonly string[]][] {
  const sets = JSON.parse(readFileSync(join(LIBRARY, 'textures', 'sets.json'), 'utf8')) as Record<string, { readonly maps: readonly string[] }>
  return Object.entries(sets).map(([name, set]) => [name, set.maps])
}

/** The library's files relative to the library folder, which every check below compares. */
const LIBRARY_FILES = filesIn(LIBRARY, LIBRARY)

let root = ''
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dsh-blender-package-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('the files of build_models', () => {
  it('holds a library of Python modules and the texture sets that sets.json lists, each with its maps', () => {
    expect(LIBRARY_FILES).toContain('__init__.py')
    expect(LIBRARY_FILES).toContain('textures/sets.json')
    const sets = textureSets()
    expect(sets.length).toBeGreaterThan(0)
    for (const [name, maps] of sets) {
      expect(maps).toContain('color')
      for (const map of maps) expect(LIBRARY_FILES).toContain(`textures/${name}/${map}.jpg`)
    }
    // Every folder of textures is a set that sets.json lists.
    const folders = new Set(LIBRARY_FILES.filter(file => file.startsWith('textures/') && file.split('/').length === 3).map(file => file.split('/')[1]))
    expect([...folders].sort()).toEqual(sets.map(([name]) => name).sort())
  })

  it('publishes the driver and every file of the library', () => {
    const files = published()
    expect(files.has('py/wasd_build_model.py')).toBe(true)
    expect(files.has('py/wasd_blender_worker.py')).toBe(true)
    for (const file of LIBRARY_FILES) expect(files.has(`py/wasd_model/${file}`), `py/wasd_model/${file} is published`).toBe(true)
  })

  it('copies the library out of the published package to a real folder, every set included', async () => {
    // The packed package, as the Desktop app's archive holds it.
    const packed = join(root, 'dsh-blender')
    for (const file of published()) {
      if (!file.startsWith('py/')) continue
      await mkdir(dirname(join(packed, file)), { recursive: true })
      await cp(join(PACKAGE, file), join(packed, file))
    }
    const copy = await materializePayload(pathToFileURL(join(packed, 'py', 'wasd_model')), join(root, 'data'))
    expect(filesIn(copy, copy)).toEqual(LIBRARY_FILES)
    for (const [name] of textureSets()) {
      // Buffer.equals compares the bytes at once; a deep equality of images this large takes seconds.
      const copied = await readFile(join(copy, 'textures', name, 'color.jpg'))
      expect(copied.equals(await readFile(join(LIBRARY, 'textures', name, 'color.jpg'))), `textures/${name}/color.jpg is copied whole`).toBe(true)
    }
  })

  it('names the folder that holds the copy, which Python puts on sys.path', async () => {
    const folder = await materializeModelLibrary(join(root, 'data'))
    expect(dirname(folder)).toBe(join(await realpath(root), 'data', 'payload'))
    expect(filesIn(join(folder, 'wasd_model'), join(folder, 'wasd_model'))).toEqual(LIBRARY_FILES)
    // A second server process reuses the copy.
    expect(await materializeModelLibrary(join(root, 'data'))).toBe(folder)
  })
})
