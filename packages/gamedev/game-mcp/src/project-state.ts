/**
 * Whether a game project's folder holds a game yet, for the window's projects view, which offers Start developing for a
 * project whose folder is still as the Create game project dialog or `create_game_project` made it.
 * @module @deepseek-ai/dsh-game-mcp/src/project-state
 */
import { opendir } from 'node:fs/promises'
import type { GameProjectState } from './types.ts'

/** Files that Windows leaves in folders that a user opened, which hold nothing of a game. */
const SYSTEM_FILES: ReadonlySet<string> = new Set(['Thumbs.db', 'desktop.ini'])

/**
 * Read whether a game project's folder holds a game yet. Hidden entries, whose names start with a period, such as Git's
 * folder and the data of WASD Engine and other tools, and the files of {@link SYSTEM_FILES} do not count; the folder's
 * listing stops at the first entry that does.
 * @param projectDir - absolute project folder.
 * @param signal - cancellation, which rejects with its reason.
 * @returns `empty` while the folder holds no entry that counts, `started` once it holds one, and `unreadable` when the
 *   folder cannot be listed, such as after it moved.
 */
export async function readProjectState(projectDir: string, signal: AbortSignal): Promise<GameProjectState> {
  signal.throwIfAborted()
  let folder: Awaited<ReturnType<typeof opendir>>
  try {
    folder = await opendir(projectDir)
  } catch {
    // A folder that is gone, is not a folder, or may not be read holds no game the window could offer to start.
    return 'unreadable'
  }
  // Leaving the loop, by a return or by the abort, closes the listing.
  for await (const entry of folder) {
    signal.throwIfAborted()
    if (!entry.name.startsWith('.') && !SYSTEM_FILES.has(entry.name)) return 'started'
  }
  return 'empty'
}
