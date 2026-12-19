/**
 * Copies files and folders that packages ship (worker scripts, Godot harness
 * scripts, Blender's model library) to real paths that external applications
 * can open. A packaged Desktop app keeps package files inside `app.asar`, which
 * only Electron's `fs` can read; Blender, GIMP, and Godot need ordinary files.
 *
 * @module
 */

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Hex digits of the content hash that name a payload directory. */
const DIGEST_PREFIX = 16

/** One shipped file of a folder payload. */
interface FolderFile {
  /** Path relative to the folder, with `/` separators. */
  readonly path: string
  readonly bytes: Buffer
}

/**
 * Copy a packaged file or folder to `<dataRoot>/payload/<sha256 prefix>/<basename>` and return the real path of the
 * copy. The directory is named by the first 16 hex digits of a SHA-256: of the file's bytes, or of each file of the
 * folder and its subfolders, by path relative to the folder and bytes, so each content version gets its own copy.
 *
 * A file copy with identical bytes is reused; otherwise the bytes are written to a temporary file and renamed into
 * place, so readers never see a partial file. A folder copy is reused while every shipped file in it has identical
 * bytes, whatever other files it gained, such as bytecode caches that a Python writes beside the modules it imports;
 * otherwise the folder is written under a temporary name and renamed into place, and a copy with other bytes is moved
 * aside first and then deleted. Files are created with mode 0o644 (before the umask).
 * @param source - `file:` URL of the shipped file or folder, possibly inside `app.asar`.
 * @param dataRoot - absolute directory the plugin owns.
 * @returns the real path of the copy.
 * @throws TypeError when `source` is not a `file:` URL; filesystem errors when the
 *   source cannot be read or the copy cannot be written.
 */
export async function materializePayload(source: URL, dataRoot: string): Promise<string> {
  // Read through a path string, which Electron's app.asar support resolves.
  const path = fileURLToPath(source)
  const name = basename(path)
  if ((await stat(path)).isDirectory()) return await materializeFolder(path, name, dataRoot)
  const bytes = await readFile(path)
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, DIGEST_PREFIX)
  const directory = join(dataRoot, 'payload', digest)
  const target = join(directory, name)
  if (!await holds(target, bytes)) {
    await mkdir(directory, { recursive: true })
    const temporary = join(directory, `.${name}.${randomBytes(8).toString('hex')}.tmp`)
    try {
      await writeFile(temporary, bytes, { mode: 0o644, flag: 'wx' })
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }
  return await realpath(target)
}

/** Copy the folder at `path`; see {@link materializePayload}. */
async function materializeFolder(path: string, name: string, dataRoot: string): Promise<string> {
  const files = await folderFiles(path, '')
  const hash = createHash('sha256')
  for (const file of files) hash.update(`${file.path}\0${String(file.bytes.length)}\0`).update(file.bytes)
  const directory = join(dataRoot, 'payload', hash.digest('hex').slice(0, DIGEST_PREFIX))
  const target = join(directory, name)
  if (await holdsFolder(target, files)) return await realpath(target)
  await mkdir(directory, { recursive: true })
  const temporary = join(directory, `.${name}.${randomBytes(8).toString('hex')}.tmp`)
  try {
    await mkdir(temporary)
    for (const file of files) {
      const copy = join(temporary, ...file.path.split('/'))
      await mkdir(dirname(copy), { recursive: true })
      await writeFile(copy, file.bytes, { mode: 0o644, flag: 'wx' })
    }
    await replaceFolder(temporary, target, files)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  return await realpath(target)
}

/**
 * Rename the written folder `temporary` to `target`. When a folder is already there, another server process may have
 * put the same copy there first, which is kept; a copy with other bytes is moved aside, replaced, and deleted.
 * @throws the error of the first rename when nothing is at `target`, and the error of a replacement that fails.
 */
async function replaceFolder(temporary: string, target: string, files: readonly FolderFile[]): Promise<void> {
  try {
    await rename(temporary, target)
    return
  } catch (error) {
    if (await holdsFolder(target, files)) return
    const aside = join(dirname(target), `.${basename(target)}.${randomBytes(8).toString('hex')}.old`)
    try {
      await rename(target, aside)
    } catch {
      // Nothing to move aside, such as when the folder for the copy cannot be written: the first error says why.
      throw error
    }
    try {
      await rename(temporary, target)
    } finally {
      await rm(aside, { recursive: true, force: true })
    }
  }
}

/**
 * Every file in a folder and its subfolders, in path order.
 * @param root - the folder.
 * @param inner - the subfolder to read, relative to `root` with `/` separators; empty for `root` itself.
 * @returns the files with their paths relative to `root`.
 */
async function folderFiles(root: string, inner: string): Promise<FolderFile[]> {
  const files: FolderFile[] = []
  for (const entry of (await readdir(join(root, ...inner.split('/')))).sort()) {
    const path = inner === '' ? entry : `${inner}/${entry}`
    const full = join(root, ...path.split('/'))
    if ((await stat(full)).isDirectory()) files.push(...await folderFiles(root, path))
    else files.push({ path, bytes: await readFile(full) })
  }
  return files
}

/** Whether `target` is a folder that holds every file of `files` with identical bytes. */
async function holdsFolder(target: string, files: readonly FolderFile[]): Promise<boolean> {
  try {
    if (!(await stat(target)).isDirectory()) return false
  } catch {
    // ENOENT, EACCES: no usable copy is there, and the rename puts one there or reports why it cannot.
    return false
  }
  for (const file of files) {
    if (!await holds(join(target, ...file.path.split('/')), file.bytes)) return false
  }
  return true
}

/** Whether `path` is a readable file holding exactly `bytes`. */
async function holds(path: string, bytes: Buffer): Promise<boolean> {
  let existing: Buffer
  try {
    existing = await readFile(path)
  } catch {
    // ENOENT, EISDIR, EACCES: the path holds no usable copy, and the rename replaces it or reports why it cannot.
    return false
  }
  return existing.equals(bytes)
}
