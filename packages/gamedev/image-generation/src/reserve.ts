/**
 * A call's hold on each file it writes, taken before any image is paid for: an empty file at a new path, so two calls
 * never both pay for one path and no call overwrites a file it may not replace. The finished file takes the empty
 * file's place; a call gives up each path it did not write.
 * @module @deepseek-ai/dsh-image-generation/src/reserve
 */
import { mkdir, open, rm, rmdir, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { replaceableFile } from '@deepseek-ai/dsh-game-mcp/kit'
import { IMAGE_ERROR, ImageGenerationError } from './errors.ts'

/** The tool whose calls hold paths with empty files, as refusals name it. */
const MAKER = 'image_generate'

/** Most numbers tried for a new numbered file in one folder. */
const MAX_NUMBERED = 10_000

/** A call's hold on one file it writes. */
export interface Reservation {
  /** Absolute path of the file. */
  readonly path: string
  /** Whether the call replaces an earlier file. */
  readonly replaced: boolean
  /** Give the path up after the call did not write it: remove what the reservation made, unless another writer changed it. */
  release(): Promise<void>
}

/**
 * Create a new empty file, failing when anything has its path.
 * @param path - the file.
 * @param createdFolder - the first folder that making the file's folder created, if any, which the release removes
 *   with the folders under it on the way to the file while they are empty.
 * @returns the reservation.
 * @throws the `open` error, with code `EEXIST` when the path is taken.
 */
async function newEmptyFile(path: string, createdFolder: string | undefined): Promise<Reservation> {
  const handle = await open(path, 'wx')
  let made
  try {
    made = await handle.stat()
  } finally {
    await handle.close()
  }
  return {
    path,
    replaced: false,
    async release() {
      const now = await stat(path).catch(() => undefined)
      if (now?.ino === made.ino && now.dev === made.dev && now.size === 0) await rm(path, { force: true })
      if (createdFolder === undefined) return
      // The folders the reservation made, deepest first, while each is empty; a folder in use stays.
      for (let folder = dirname(path); !relative(createdFolder, folder).startsWith('..'); folder = dirname(folder)) {
        const removed = await rmdir(folder).then(() => true, () => false)
        if (!removed || folder === createdFolder) return
      }
    },
  }
}

/**
 * Take the path of an image before it is paid for. Without `replace`, the call creates the file, empty, only when no
 * file has the path; the finished image then takes its place. With `replace`, the path must not be a folder.
 * @param path - the file's absolute path.
 * @param file - the path as the call named it, for refusals.
 * @param replace - whether an existing file is overwritten.
 * @returns the reservation.
 * @throws Error when the path is a folder, or a file and `replace` is false.
 */
export async function reservePath(path: string, file: string, replace: boolean): Promise<Reservation> {
  if (replace) return { path, replaced: await replaceableFile(path, file, true, MAKER), release: () => Promise.resolve() }
  await replaceableFile(path, file, false, MAKER)
  const createdFolder = await mkdir(dirname(path), { recursive: true })
  try {
    return await newEmptyFile(path, createdFolder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    // Another call or program created it since the check.
    await replaceableFile(path, file, false, MAKER)
    throw error
  }
}

/**
 * Take a new numbered file in a folder: `<name>-<n>.jpg` with the first `n` from 1 that no file has.
 * @param folder - absolute path of the folder, made when missing.
 * @param name - the file's name before its number.
 * @returns the reservation of the new, empty file.
 * @throws ImageGenerationError with code `IMAGE_REFUSED` when every number is taken; the file system's error when the
 * folder or the file cannot be made.
 */
export async function reserveNumbered(folder: string, name: string): Promise<Reservation> {
  const createdFolder = await mkdir(folder, { recursive: true })
  for (let number = 1; number <= MAX_NUMBERED; number++) {
    try {
      return await newEmptyFile(join(folder, `${name}-${String(number)}.jpg`), createdFolder)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new ImageGenerationError(`${folder} already holds ${String(MAX_NUMBERED)} pictures named ${name}; pass sheet.`, IMAGE_ERROR.refused)
}

/**
 * Give up reservations in the reverse of the order they were taken, so a folder that a later one made inside an
 * earlier one's goes first. Every release runs: one that fails leaves its empty file, and the call's own outcome, such
 * as the images it made and paid for, stands.
 * @param reservations - the reservations, in the order they were taken.
 * @returns when every release has run.
 */
export async function releaseAll(reservations: readonly Reservation[]): Promise<void> {
  for (const reservation of [...reservations].reverse()) {
    try {
      await reservation.release()
    } catch (_releaseFailed) {
      // The empty file stays: a later call that names the path is told it exists as an empty file, and may replace it.
    }
  }
}
