/**
 * Renames and deletions that the system refuses for a moment, as Windows does while an antivirus scan, the search
 * indexer, or a program that is still closing holds a file: each runs again after short waits, and a folder that
 * replaces another puts the other back when its own move fails.
 * @module @deepseek-ai/dsh-wasd-plugins/src/held-files
 */
import { rename } from 'node:fs/promises'

/**
 * Waits in milliseconds between the attempts of a rename or deletion that the system refuses for a moment: on Windows,
 * an antivirus scan, the search indexer, or a game that is still closing holds files for a second or two.
 */
export const FILE_RETRY_MS: readonly number[] = [50, 100, 200, 400, 800, 1600]

/** Error codes of a file operation that the system refuses while it holds the file. */
export const HELD_FILE_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES'])

/**
 * The error code of a failed file operation.
 * @param error - the failure.
 * @returns its code, or '' for another failure.
 */
export function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? ''
}

/**
 * Run a rename or deletion, and again after each wait of `delays` while the system holds the file.
 * @param operation - the file operation.
 * @param delays - waits in milliseconds between the attempts.
 * @returns the operation's result.
 * @throws the operation's error: at once for a failure other than a held file, otherwise after the last wait.
 */
export async function retryWhileHeld<T>(operation: () => Promise<T>, delays: readonly number[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const delay = delays[attempt]
      if (delay === undefined || !HELD_FILE_CODES.has(errorCode(error))) throw error
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

/**
 * Move the folder `staged` to `target`. A folder at `target` moves to `aside` first and comes back when the move fails,
 * so `target` keeps what it held; the caller deletes the folder at `aside` once the move succeeded.
 * @param staged - the folder that goes to `target`.
 * @param target - where it goes.
 * @param aside - a free path, in the folder of `target`, for the folder at `target` until the caller deletes it.
 * @param delays - waits in milliseconds between the attempts of each rename.
 * @returns whether a folder moved to `aside`.
 * @throws the failed rename's error, once the folder at `target` is back, or still at `aside` when the system holds it.
 */
export async function swapFolder(staged: string, target: string, aside: string, delays: readonly number[]): Promise<boolean> {
  const moved = await retryWhileHeld(() => rename(target, aside), delays).then(() => true, (error: unknown) => {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  })
  try {
    await retryWhileHeld(() => rename(staged, target), delays)
  } catch (error) {
    if (moved) await restoreFolder(aside, target, delays)
    throw error
  }
  return moved
}

/**
 * Move a folder that {@link swapFolder} moved aside back to `target`, where nothing may stand; a folder the system
 * still holds stays at `aside`.
 * @param aside - the folder that moved aside.
 * @param target - where it was.
 * @param delays - waits in milliseconds between the attempts of the rename.
 */
export async function restoreFolder(aside: string, target: string, delays: readonly number[]): Promise<void> {
  try {
    await retryWhileHeld(() => rename(aside, target), delays)
  } catch (_stillHeld) {
    // Held by the system still: the folder stays at `aside`, whose owner deletes or reports it.
  }
}
