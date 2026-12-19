/**
 * The right Sidebar's preview of MP4, M4V, MOV, and WebM files: a document preview implementation whose body plays the
 * file in a `<video>` element from the Host's `GET /api/wasd-plugins.video` route, which streams it by byte ranges, so
 * that a video of any size plays and seeks. The implementation ranks with the product's own: a renderer an installed
 * extension registers for these extensions comes first. Below a video of a Godot project whose music record
 * (`.wasdengine/music.json`, which the ElevenLabs plugin writes with each piece of music) credits a piece to ACE Music,
 * the body credits ACE Music, as ACE Music's license asks of every screen that plays music it composed.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-files/client'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { NS } from './locales.ts'
import { VideoPreview, type VideoPreviewInjected } from './VideoPreview.tsx'

/** Implementation name of the video preview, also its key in the document body slot. */
export const VIDEO_PREVIEW_ID = '@deepseek-ai/dsh-wasd-plugins/video'

/** File extensions the video preview plays: the videos the Host's route serves. */
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm'] as const

/** The Host's video route, relative to the page's base URI. */
const VIDEO_ROUTE = 'api/wasd-plugins.video'

/**
 * The address a video plays from on the Host's video route.
 * @param baseUri - the page's base URI, which carries the deployment prefix or the Desktop scheme.
 * @param path - the video's absolute path in the Host's filesystem.
 * @param version - the file's version, which gives each version of the file its own address.
 * @returns the address, or undefined where the route serves nothing: a page that is not served over HTTP or the
 * Desktop scheme.
 */
export function videoUrl(baseUri: string, path: string, version: string): string | undefined {
  if (!/^https?:/u.test(baseUri) && !baseUri.startsWith('dsh-app://app/')) return undefined
  return new URL(`${VIDEO_ROUTE}?${new URLSearchParams({ path, v: version }).toString()}`, baseUri).href
}

/** Path of a Godot project's music record in the project's folder. */
const MUSIC_RECORD = '.wasdengine/music.json'

/** Folders the preview looks in for a music record: the video's own and the seven above it. */
const RECORD_FOLDERS = 8

/** Id of ACE Music v1 Flash in a music record. */
const ACE_MUSIC_MODEL = 'ace-music-v1-flash'

/**
 * Whether a music record credits any piece to ACE Music.
 * @param text - the record's text.
 * @returns whether an entry of a record of format 1 names ACE Music v1 Flash; false for any other text.
 */
export function recordCreditsAceMusic(text: string): boolean {
  let record: unknown
  try {
    record = JSON.parse(text)
  } catch (_notJson) {
    // A record that is not JSON credits nothing.
    return false
  }
  if (typeof record !== 'object' || record === null || !('format' in record) || record.format !== 1) return false
  if (!('pieces' in record) || !Array.isArray(record.pieces)) return false
  const pieces: readonly unknown[] = record.pieces
  return pieces.some(piece => typeof piece === 'object' && piece !== null && 'model' in piece && piece.model === ACE_MUSIC_MODEL)
}

/**
 * Whether the music record nearest above a video, which the Godot project holding the video keeps, credits any piece to
 * ACE Music, so the video may play music that ACE Music composed.
 * @param readRecord - reads the text of a record by its path relative to the video's folder; undefined when none is
 * there or it cannot be read.
 * @returns whether it does; false without a record in the video's folder or the seven above it.
 */
export async function nearAceMusic(readRecord: (relative: string) => Promise<string | undefined>): Promise<boolean> {
  for (let depth = 0; depth < RECORD_FOLDERS; depth += 1) {
    const text = await readRecord(`${'../'.repeat(depth)}${MUSIC_RECORD}`)
    if (text !== undefined) return recordCreditsAceMusic(text)
  }
  return false
}

/**
 * The video preview's registration in the document preview registry.
 * @param title - the implementation's localized name.
 * @returns the definition.
 */
export function videoPreviewDefinition(title: () => string): DocumentPreviewDefinition {
  return {
    id: VIDEO_PREVIEW_ID,
    extensions: VIDEO_EXTENSIONS,
    binaryExtensions: VIDEO_EXTENSIONS,
    priority: 'builtin',
    title,
    loading: 'renderer',
    wrap: false,
  }
}

/**
 * Register the video preview's definition and its body in the document body slot, each with a reversible effect.
 * @param ctx - a scope with the document preview registry, the slots, the Session's workspace files, and WASD Engine
 * Plugins' dictionaries.
 * @param title - the implementation's localized name.
 */
export function registerVideoPreview(ctx: Context, title: () => string): void {
  ctx.effect(() => ctx.documentPreviews.register(videoPreviewDefinition(title)), 'wasd-plugins: video preview')
  ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
    name: 'sidebar.right.tab.document', key: VIDEO_PREVIEW_ID, locale: NS,
    inject: (sessionId: SessionId): VideoPreviewInjected => ({
      videoUrl: (path, version) => videoUrl(document.baseURI, path, version),
      // The read takes the Host's largest window; a record longer than that is not JSON there and credits nothing.
      aceMusic: (path, signal) => nearAceMusic(async (relative) => {
        const read = await ctx.remote.workspaceFiles.readBytes(sessionId, relative, { baseFile: path, range: { offset: 0 } }, signal)
        return read.ok ? new TextDecoder().decode(read.value.data) : undefined
      }),
    }),
  }, VideoPreview)), 'wasd-plugins: video preview body')
}
