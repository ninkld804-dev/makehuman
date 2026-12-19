/**
 * A game project's identity on disk: `.wasdengine/project.json` holds the project's id and the fingerprint of the
 * account it belongs to. The file is one of the project's files, so it travels with the project's versions, the
 * user's own Git repository, and copies of the folder, and every computer reads the same id. Which folders count as
 * game projects is decided here too, and so is the mark of a read-only copy of a game, `.wasdengine/copy.json`, which no
 * history is kept of.
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, sep } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { writeAtomic } from './store.ts'
import type { ProjectId } from './types.ts'

/** The folder of a project that holds WASD Engine's files. */
export const STATE_DIR = '.wasdengine'

/** The identity file, relative to the project folder. */
export const PROJECT_FILE = `${STATE_DIR}/project.json`

/** The mark of a read-only copy of a game, relative to its folder. */
export const COPY_FILE = `${STATE_DIR}/copy.json`

/**
 * The folder, relative to the project folder, that receives the files no version holds which stand where a restore, an
 * undo, or another computer's version writes; a folder named for the time of each restore holds them.
 */
export const KEPT_DIR = `${STATE_DIR}/kept`

const ProjectFileSchema = z.object({
  format: z.literal(1),
  id: z.uuid(),
  account: z.string().regex(/^[0-9a-f]{24}$/u).optional(),
})

/** What `.wasdengine/project.json` holds. */
export interface ProjectFile {
  /** The project's id. */
  readonly id: ProjectId
  /** The fingerprint of the account the project belongs to, once one backed it up. */
  readonly account?: string
}

/** An identity file that is not valid JSON of the expected fields, as a merge with conflicts leaves it. */
export class DamagedProjectFile extends Error {
  override name = 'DamagedProjectFile'

  /**
   * @param file - the file.
   * @param options - the cause.
   */
  constructor(readonly file: string, options?: ErrorOptions) {
    super(`${file} is damaged; fix or delete it so the project's history can continue.`, options)
  }
}

/**
 * The fingerprint of an account in the identity file, which a project may share through version control, so the file
 * holds no account ID; the same fingerprint as WASD Engine Plugins' `.wasdengine/game.json`.
 * @param userId - the account's ID on the site.
 * @returns the first 24 hexadecimal digits of the ID's SHA-256 digest.
 */
export function accountFingerprint(userId: string): string {
  return createHash('sha256').update(userId).digest('hex').slice(0, 24)
}

/**
 * Read a project's identity file.
 * @param directory - the project folder.
 * @returns its contents, or undefined when the folder has none.
 * @throws {@link DamagedProjectFile} when the file is not valid.
 */
export async function readProjectFile(directory: string): Promise<ProjectFile | undefined> {
  const file = join(directory, ...PROJECT_FILE.split('/'))
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new DamagedProjectFile(file, { cause: error })
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new DamagedProjectFile(file, { cause: error })
  }
  const parsed = ProjectFileSchema.safeParse(value)
  if (!parsed.success) throw new DamagedProjectFile(file, { cause: parsed.error })
  return { id: brandString<ProjectId>(parsed.data.id), ...(parsed.data.account === undefined ? {} : { account: parsed.data.account }) }
}

/**
 * Write a project's identity file.
 * @param directory - the project folder.
 * @param project - what it holds.
 */
export async function writeProjectFile(directory: string, project: ProjectFile): Promise<void> {
  await mkdir(join(directory, STATE_DIR), { recursive: true })
  const value = { format: 1, id: project.id, ...(project.account === undefined ? {} : { account: project.account }) }
  await writeAtomic(join(directory, ...PROJECT_FILE.split('/')), `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * A new project id.
 * @returns a random UUID.
 */
export function newProjectId(): ProjectId {
  return brandString<ProjectId>(randomUUID())
}

/** Files and folders a new game project may hold before its first file, as the Create game project dialog leaves it. */
const NEW_PROJECT_ENTRIES: ReadonlySet<string> = new Set(['.git', '.gitignore', '.gitattributes', STATE_DIR, '.DS_Store'])

/**
 * Whether WASD Engine keeps the history of a folder: a Godot project (`project.godot`), a folder with an identity file,
 * or a new, empty project folder. The home folder, a drive's root, the home folder's direct folders such as Documents,
 * and folders inside a project's `.agents/worktrees` never count.
 * @param directory - an absolute folder.
 * @returns whether it is a game project.
 */
export async function isGameProject(directory: string): Promise<boolean> {
  let real: string
  try {
    real = await realpath(directory)
    if (!(await stat(real)).isDirectory()) return false
  } catch {
    // The folder is gone or unreadable: nothing to keep.
    return false
  }
  const home = await realpath(homedir()).catch(() => homedir())
  if (real === parse(real).root || real === home || dirname(real) === home) return false
  if (real.split(sep).join('/').includes('/.agents/worktrees/')) return false
  if (await exists(join(real, 'project.godot')) || await exists(join(real, ...PROJECT_FILE.split('/')))) return true
  return await isNewProjectFolder(real)
}

/**
 * Whether a folder holds no game file yet: only what the Create game project dialog leaves in a new project folder, a
 * Git repository, its ignore and attribute files, and WASD Engine's folder.
 * @param directory - an absolute folder.
 * @returns whether it holds nothing else; false when it cannot be read.
 */
export async function isNewProjectFolder(directory: string): Promise<boolean> {
  try {
    return (await readdir(directory)).every(entry => NEW_PROJECT_ENTRIES.has(entry))
  } catch {
    // An unreadable folder holds nothing WASD Engine may keep.
    return false
  }
}

/**
 * Whether a folder is a read-only copy of a game, which WASD Engine keeps no history of and never backs up.
 * @param directory - an absolute folder.
 * @returns whether it holds the mark of a copy.
 */
export async function isReadOnlyCopy(directory: string): Promise<boolean> {
  return await exists(join(directory, ...COPY_FILE.split('/')))
}

/** Files of a read-only copy that Godot and the game tools rewrite when they open, import, or export the game. */
const COPY_WRITABLE_FILES: ReadonlySet<string> = new Set(['project.godot', 'export_presets.cfg'])

/**
 * Make a folder a read-only copy of a game: replace WASD Engine's files in it, the project's identity and its link to a
 * released game among them, with the mark of a copy, and take away write permission from every file but Godot's import
 * settings (`*.import`), which Godot rewrites when it imports the game's assets, and the game's `project.godot` and
 * `export_presets.cfg`, which Godot and the export tools rewrite. Folders stay writable, so Godot and the game tools can
 * add their caches and builds, also in WASD Engine's folder. Links are left as they are.
 * @param directory - the folder, which holds a version's files.
 */
export async function markReadOnlyCopy(directory: string): Promise<void> {
  const state = join(directory, STATE_DIR)
  await rm(state, { recursive: true, force: true })
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.import')) continue
    if (entry.parentPath === directory && COPY_WRITABLE_FILES.has(entry.name)) continue
    const file = join(entry.parentPath, entry.name)
    await chmod(file, (await lstat(file)).mode & 0o555)
  }
  await mkdir(state)
  await writeFile(join(directory, ...COPY_FILE.split('/')), `${JSON.stringify({ format: 1 })}\n`, { mode: 0o444 })
}

/**
 * The name of a project as History and the account show it: its folder's name.
 * @param directory - the project folder.
 * @returns the name.
 */
export function projectName(directory: string): string {
  return basename(directory)
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    // Missing or unreadable: not there for this check.
    return false
  }
}
