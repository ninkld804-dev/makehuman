/** First-play installation for folders created by the game project dialog or create_game_project. */
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-controller'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import type {} from '@deepseek-ai/dsh-godot'
import type { GameAddonManager } from './manager.ts'
import { projectEntry, projectFolder, readProjectText } from './paths.ts'
import { ProjectFile } from './project-file.ts'
import { readRecord, STATE_DIR } from './record.ts'

const ID = 'wasd-look'
const PENDING = 'visuals.pending'

/**
 * Mark only new folders. The agent writes project.godot later. Consume the marker once so removing or editing
 * the installed files never triggers a repair on play. No project is inferred to be new from missing lighting.
 * A run or an export that starts while another one installs the add-on and imports the project waits for it, and takes
 * over when that one is cancelled before the add-on is in place.
 * @param ctx - the add-on plugin's lifetime.
 * @param manager - the catalog and installation policy used by the project's other add-ons.
 * @param waitMs - the longest such wait in milliseconds, after which the waiting run or export fails.
 */
export function registerVisualDefaults(ctx: Context, manager: GameAddonManager, waitMs: number): void {
  if (manager.catalog.get(ID) === undefined) return
  ctx.on('workspace/game-project-created', async (path) => {
    if (!manager.allowed(ID)) return
    const folder = await projectFolder(path, STATE_DIR)
    await writeFile(join(folder, PENDING), ID, { flag: 'wx' })
  })
  ctx.on('godot/prepare-project', async (path, signal) => {
    const name = `${STATE_DIR}/${PENDING}`
    const pending = await projectEntry(path, name)
    if (pending === undefined) return
    await withFileLock(pending, async () => {
      if (await readProjectText(path, name) !== ID) return
      const text = await readProjectText(path, 'project.godot')
      if (text === undefined) return
      const project = new ProjectFile(text)
      if (manager.allowed(ID) && project.get('wasd', 'visuals/enabled') !== 'false'
        && project.get('autoload', 'WasdVisuals') === undefined
        && await projectEntry(path, 'addons/wasd_look') === undefined
        && !(await readRecord(path)).some(item => item.id === ID)) {
        await manager.install(path, ID, {}, signal)
      }
      await unlink(pending)
    }, { signal, waitMs })
  })
}
