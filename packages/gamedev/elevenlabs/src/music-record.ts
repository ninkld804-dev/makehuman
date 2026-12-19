/**
 * The record of the model that composed each piece of music that `elevenlabs_music` saved in a Godot project, so that
 * what shows or releases the project's music later credits ACE Music for the pieces it composed: the game's credits,
 * the Audio tab, and the video preview. The record is `.wasdengine/music.json` in the folder of the nearest
 * `project.godot` above the piece, a JSON object such as
 * `{ "format": 1, "pieces": [{ "path": "audio/music/menu.mp3", "model": "ace-music-v1-flash" }] }`, whose `path` is the
 * piece's path relative to that folder with `/` separators and whose `model` is the id that the WASD Engine API named
 * the model by, earliest first. A piece saved again at the same path replaces its entry, and past
 * {@link MAX_RECORDED_PIECES} the earliest entries go. Paths that differ only in case keep separate entries, so on macOS
 * and Windows, where they name one file, readers that match paths without case may find an earlier model beside the
 * latest one and credit ACE Music if either is ACE Music's. A piece outside every Godot project is not recorded, and a
 * record that is not this format is replaced.
 * @module @deepseek-ai/dsh-elevenlabs/src/music-record
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathWithin, statOf, writeWhole } from '@deepseek-ai/dsh-game-mcp/kit'
import { z } from 'zod'

/** Path of the record in a Godot project's folder. */
export const MUSIC_RECORD_PATH = '.wasdengine/music.json'

/** Version of the record's format. */
const MUSIC_RECORD_FORMAT = 1

/** Most pieces a record keeps; recording one more drops the earliest. */
export const MAX_RECORDED_PIECES = 1000

/** One recorded piece of music. */
export interface RecordedPiece {
  /** The piece's path relative to the project folder, `/`-separated. */
  readonly path: string
  /** Id of the model that composed it, such as `ace-music-v1-flash`. */
  readonly model: string
}

const RecordFile = z.object({ format: z.literal(MUSIC_RECORD_FORMAT), pieces: z.array(z.unknown()) })

const Piece = z.object({ path: z.string().min(1), model: z.string().min(1) })

/**
 * The folder of the nearest `project.godot` above a file; a folder that cannot be read counts as one without it.
 * @param path - absolute path of the file.
 * @returns the absolute folder, or undefined when no folder above the file holds a `project.godot`.
 */
async function godotProjectOf(path: string): Promise<string | undefined> {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if ((await statOf(join(folder, 'project.godot')))?.isFile() === true) return folder
    if (dirname(folder) === folder) return undefined
  }
}

/**
 * Read the pieces of a record.
 * @param file - absolute path of the record.
 * @returns the pieces, earliest first; none when the record is missing, is not JSON, or is not this format.
 * @throws the read's failure for a record that exists but cannot be read.
 */
async function readPieces(file: string): Promise<RecordedPiece[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (_notJson) {
    // A record that is not JSON names no piece; this change replaces it.
    return []
  }
  const record = RecordFile.safeParse(parsed)
  if (!record.success) return []
  return record.data.pieces.flatMap((entry) => {
    const piece = Piece.safeParse(entry)
    return piece.success ? [piece.data] : []
  })
}

/**
 * Put one piece in a record, in place of its earlier entry.
 * @param file - absolute path of the record.
 * @param piece - the piece.
 */
async function recordPiece(file: string, piece: RecordedPiece): Promise<void> {
  const pieces = [...(await readPieces(file)).filter(entry => entry.path !== piece.path), piece].slice(-MAX_RECORDED_PIECES)
  await writeWhole(file, Buffer.from(`${JSON.stringify({ format: MUSIC_RECORD_FORMAT, pieces }, null, 2)}\n`))
}

/**
 * Owner of the music records this process writes, shared by the Session's tools and those of agents connected through
 * WASD Engine's MCP server: each record changes one piece at a time, so pieces that two calls save in one project at
 * once both stay recorded.
 */
export class MusicRecords {
  /** Each record's latest change, by the record's path in lowercase, which the next change waits for. */
  private readonly changes = new Map<string, Promise<void>>()

  /** @param report - receives the failure of a change that could not read or write a record. */
  constructor(private readonly report: (error: unknown) => void) {}

  /**
   * Record the model that composed a piece of music just saved. It never fails: a piece outside every Godot project
   * leaves every record alone, and a record that cannot be read or written stays as it was while `report` receives the
   * failure.
   * @param path - absolute path of the piece.
   * @param model - id of the model that composed it.
   * @returns once the record holds the piece, or the change failed.
   */
  async record(path: string, model: string): Promise<void> {
    const project = await godotProjectOf(path)
    const relative = project === undefined ? undefined : pathWithin(project, path)
    if (project === undefined || relative === undefined || relative === '') return
    const file = join(project, MUSIC_RECORD_PATH)
    const key = file.toLowerCase()
    const previous = this.changes.get(key) ?? Promise.resolve()
    const next = previous.then(() => recordPiece(file, { path: relative, model }))
    // The next change runs after this one also when this one fails.
    const settled = next.catch((error: unknown) => { this.report(error) })
    this.changes.set(key, settled)
    await settled
    if (this.changes.get(key) === settled) this.changes.delete(key)
  }
}
