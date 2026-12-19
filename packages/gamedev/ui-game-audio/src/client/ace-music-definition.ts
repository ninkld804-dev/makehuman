/**
 * The Chat's hidden node of each piece of music that ACE Music composed for an `elevenlabs_music` call: the call starts
 * it, and the result makes it a piece once its metadata names ACE Music v1 Flash or its text credits ACE Music, as the
 * text of a call that ended in an error after it saved its piece does. A `run_code` program's call of the tool settles
 * in one event, which does both. The turn line, registered under {@link ACE_MUSIC_TAIL_ID}, reads a Turn's pieces from
 * the Chat's index of node data by Turn.
 */
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/client'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationMatchHandler, ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { composedByAceMusic, creditsAceMusic, MUSIC_TOOL } from './music-tool.ts'

/** Chat node kind of a piece. */
export const ACE_MUSIC_PIECE = 'ace-music-piece'

/** Id of the `conversation.chat.turnTail` entry that credits ACE Music below a Turn's answer. */
export const ACE_MUSIC_TAIL_ID = '@deepseek-ai/dsh-client-ui-game-audio/ace-music'

/** A piece of music that ACE Music composed, by the call that made it. */
export interface AceMusicPiece {
  /** The `elevenlabs_music` call, or the call of a `run_code` program. */
  readonly callId: string
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** A piece of music that ACE Music composed; hidden, read by its Turn's line that credits ACE Music. */
    'ace-music-piece': AceMusicPiece
  }
}

/**
 * A call of the music tool, a successful result whose metadata names ACE Music or any result whose text credits it,
 * and a program's call that settled so.
 */
const matchPiece: ConversationMatchHandler = (event) => {
  switch (event.type) {
    case 'tool/call':
      return event.data.name === MUSIC_TOOL ? { id: event.data.callId, role: 'start' } : null
    case 'tool/result':
      return (event.data.message.isError !== true && composedByAceMusic(event.data.meta)) || creditsAceMusic(event.data.message.content)
        ? { id: event.data.message.toolCallId, role: 'update' }
        : null
    case 'tool/ptc-dispatch':
      return event.data.name === MUSIC_TOOL
        && ((!event.data.isError && composedByAceMusic(event.data.meta)) || creditsAceMusic(event.data.content))
        ? { id: event.data.subCallId, role: 'start' }
        : null
    default:
      // The table below routes no other event type here.
      return null
  }
}

/**
 * One hidden node per piece, placed in the Turn of its call. The state stays null until a result names ACE Music; a
 * result without its call in the loaded window starts nothing, and the call's arrival with older history replays it.
 */
export const aceMusicDefinition: ConversationNodeDefinitionInput<AceMusicPiece | null> = {
  kind: ACE_MUSIC_PIECE,
  target: 'chat',
  match: { 'tool/call': matchPiece, 'tool/result': matchPiece, 'tool/ptc-dispatch': matchPiece },
  start: (context, match) => match.event.type === 'tool/ptc-dispatch' ? { callId: context.id } : null,
  update: context => context.state ?? { callId: context.id },
  buildViewNode: (context) => {
    const { start, state } = context
    if (start === undefined || state === undefined || state === null) return null
    return {
      key: context.key, kind: ACE_MUSIC_PIECE, id: context.id, target: 'chat',
      anchorSeq: start.event.seq, location: start.location,
      visibility: 'hidden', data: state,
    } satisfies ChatNode<typeof ACE_MUSIC_PIECE>
  },
}
