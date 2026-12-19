/**
 * The plugin's data folder, `dataRoot`: `raw/<time>/` holds, for each call whose images the tool fitted or cropped to a
 * size, the images as generated, so an agent can edit one by hand without a new generation; `sheets/` holds the
 * pictures of sets that lie in no game project. Both keep what they hold for `keepDays` days: the sweep at the plugin's
 * start removes what is older.
 * @module @deepseek-ai/dsh-image-generation/src/data
 */
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { statOf } from '@deepseek-ai/dsh-game-mcp/kit'
import { IMAGE_ERROR, ImageGenerationError } from './errors.ts'

/** Milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000

/** Most folders tried for one call's images as generated within one second. */
const MAX_SAME_SECOND = 1000

/** Two digits of a date or time field. */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

/** The plugin's data folder. */
export class ImageDataFolder {
  /**
   * @param root - absolute path of the data folder.
   * @param keepDays - days the folder keeps the images as generated and the pictures.
   */
  constructor(readonly root: string, readonly keepDays: number) {}

  /** The folder of the pictures of sets that lie in no game project. */
  get sheets(): string {
    return join(this.root, 'sheets')
  }

  /** The folder of the images as generated. */
  get raw(): string {
    return join(this.root, 'raw')
  }

  /**
   * Make a new folder for one call's images as generated, named by the local time, such as `raw/20261206-093112`, or
   * `raw/20261206-093112-2` for a second call in the same second.
   * @param now - the call's time.
   * @returns the folder's absolute path.
   * @throws ImageGenerationError with code `IMAGE_DATA_FOLDER` when every name of the second is taken; the file system's
   * error when the folder cannot be made.
   */
  async rawFolder(now: Date): Promise<string> {
    await mkdir(this.raw, { recursive: true })
    const stamp = `${String(now.getFullYear())}${twoDigits(now.getMonth() + 1)}${twoDigits(now.getDate())}`
      + `-${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}${twoDigits(now.getSeconds())}`
    for (let count = 1; count <= MAX_SAME_SECOND; count++) {
      const folder = join(this.raw, count === 1 ? stamp : `${stamp}-${String(count)}`)
      try {
        await mkdir(folder)
        return folder
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    throw new ImageGenerationError(`${this.raw} already holds ${String(MAX_SAME_SECOND)} folders of ${stamp}.`, IMAGE_ERROR.dataFolder)
  }

  /**
   * Remove the folders of images as generated and the pictures last changed more than `keepDays` days ago.
   * @param now - the time to count from, in milliseconds since 1970.
   * @returns when they are removed; a folder that does not exist is skipped.
   */
  async sweep(now: number): Promise<void> {
    const cutoff = now - this.keepDays * DAY_MS
    for (const folder of [this.raw, this.sheets]) {
      for (const name of await namesIn(folder)) {
        const path = join(folder, name)
        const found = await statOf(path)
        if (found !== undefined && found.mtimeMs < cutoff) await rm(path, { recursive: true, force: true })
      }
    }
  }
}

/**
 * The names of a folder's entries.
 * @param folder - absolute folder.
 * @returns the names, or none when the folder does not exist.
 */
async function namesIn(folder: string): Promise<string[]> {
  return readdir(folder).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  })
}
