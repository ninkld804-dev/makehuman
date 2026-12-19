/**
 * The music record of a Godot project, as the ElevenLabs plugin (`@deepseek-ai/dsh-elevenlabs`) writes it when its
 * music tool saves a piece: `.wasdengine/music.json` in the project's folder, a JSON object whose `format` is 1 and whose
 * `pieces` name each piece's `path` in the project, `/`-separated, and the id of the `model` that composed it, earliest
 * first. Paths that differ only in case may have separate entries, as they do when a piece was saved again under
 * another case on macOS or Windows, where they name one file; the Audio tab compares paths without case and credits ACE
 * Music when any matching entry is ACE Music's.
 */
import { childPath } from '@deepseek-ai/dsh-client-ui-game-assets/client/project-tab'
import { ACE_MUSIC_MODEL } from './music-tool.ts'

/** Path of the record in a Godot project's folder. */
export const MUSIC_RECORD_PATH = '.wasdengine/music.json'

/** Whether ACE Music composed each recorded piece, by the piece's workspace path in lowercase. */
export type RecordedMusic = ReadonlyMap<string, boolean>

/**
 * Read a record.
 * @param folder - workspace path of the project folder; empty for the workspace folder.
 * @param text - the record's text.
 * @returns whether ACE Music composed each piece, by its workspace path in lowercase; nothing for a record that is not
 * JSON of format 1, and nothing of an entry without a path and a model.
 */
export function recordedMusic(folder: string, text: string): Map<string, boolean> {
  const music = new Map<string, boolean>()
  let record: unknown
  try {
    record = JSON.parse(text)
  } catch (_notJson) {
    // A record that is not JSON names no piece.
    return music
  }
  if (typeof record !== 'object' || record === null || !('format' in record) || record.format !== 1) return music
  const pieces: readonly unknown[] = 'pieces' in record && Array.isArray(record.pieces) ? record.pieces : []
  for (const piece of pieces) {
    if (typeof piece !== 'object' || piece === null || !('path' in piece) || !('model' in piece)) continue
    const { path, model } = piece
    if (typeof path !== 'string' || path === '' || typeof model !== 'string') continue
    const key = childPath(folder, path).toLowerCase()
    music.set(key, music.get(key) === true || model === ACE_MUSIC_MODEL)
  }
  return music
}

/**
 * Join the records of several projects; a path that any of them credits to ACE Music stays ACE Music's.
 * @param records - the records.
 * @returns one record.
 */
export function joinedMusic(records: readonly RecordedMusic[]): RecordedMusic {
  const music = new Map<string, boolean>()
  for (const record of records) {
    for (const [path, ace] of record) music.set(path, music.get(path) === true || ace)
  }
  return music
}
