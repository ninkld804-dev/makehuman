/**
 * The ElevenLabs plugin's music tool as the Session log records it: the tool's name, the id of ACE Music v1 Flash in the
 * `model` of a music result's metadata (`MusicResultMeta` of `@deepseek-ai/dsh-elevenlabs`), the line of a result's
 * text that credits ACE Music, which also follows the error of a call that ended in one after it saved its piece, whose
 * result keeps no metadata, and ACE Music's address, which every credit links to.
 */

/** The tool whose calls the music row renders and whose pieces the turn line counts. */
export const MUSIC_TOOL = 'elevenlabs_music'

/** The id of ACE Music v1 Flash in the `model` of a music result's metadata. */
export const ACE_MUSIC_MODEL = 'ace-music-v1-flash'

/** ACE Music's address, which every credit links to. */
export const ACE_MUSIC_URL = 'https://acemusic.ai'

/**
 * Whether a result's metadata, as the Session log kept it, names ACE Music v1 Flash.
 * @param meta - the metadata, read without trusting its type.
 * @returns whether ACE Music composed the piece.
 */
export function composedByAceMusic(meta: unknown): boolean {
  return typeof meta === 'object' && meta !== null && 'model' in meta && meta.model === ACE_MUSIC_MODEL
}

/** The line of a music result's text that credits ACE Music for the piece the call saved. */
export const ACE_MUSIC_CREDIT_LINE = `Credit: ACE Music, ${ACE_MUSIC_URL}`

/**
 * Whether a result's text, as the Session log kept it, credits ACE Music: a text block holds the line
 * {@link ACE_MUSIC_CREDIT_LINE}.
 * @param content - the result's content blocks, read without trusting their type.
 * @returns whether the text credits ACE Music.
 */
export function creditsAceMusic(content: unknown): boolean {
  if (!Array.isArray(content)) return false
  return content.some((block: unknown) => typeof block === 'object' && block !== null && 'type' in block && block.type === 'text'
    && 'text' in block && typeof block.text === 'string' && block.text.split('\n').includes(ACE_MUSIC_CREDIT_LINE))
}
