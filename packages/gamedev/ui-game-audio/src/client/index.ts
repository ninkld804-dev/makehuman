/**
 * Audio tab, browser half: the right Sidebar's `audio` page type with its guide entry, its body, and its chip title.
 * The body lists the sound effects, dialogue, and music of the Session's game project, searchable, filtered by kind,
 * and grouped by folder with each sound's length, and plays the selected sound with its waveform, a repeat that loops
 * it sample-accurately, and the details the agent also reads. One player serves the window, so one sound plays at a
 * time. The plugin also answers the agent's audio tools: it decodes and measures a sound for a `game-audio/measure`
 * request of a Session it may read, and opens a sound in the Session's Audio tab for `game-audio/reveal`. It also renders
 * the transcript row of the ElevenLabs plugin's `elevenlabs_music` calls, which links to ACE Music beside the summary of
 * music that ACE Music composed, and, while the conversation service is present, the line "Music by ACE Music" below the
 * answer of each Turn in which ACE Music composed music, from a hidden Chat node per piece. The tab reads the music
 * record (`.wasdengine/music.json`) of each Godot project its walk lists to tell which model composed each piece.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type-only: the ctx.remote merge with the `workspaceFiles` namespace and the forwarded events, the `file` resource
// protocol, the sessions service, the right Sidebar's registry, the `tool.call.toolview` and
// `conversation.chat.turnTail` slot declarations, and the conversation service.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { childPath, revealTab, sessionStates } from '@deepseek-ai/dsh-client-ui-game-assets/client/project-tab'
import { probeAudio } from '@deepseek-ai/dsh-game-audio/audio'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { ACE_MUSIC_PIECE, ACE_MUSIC_TAIL_ID, aceMusicDefinition } from './ace-music-definition.ts'
import { AceMusicTail, type AceMusicTailInjected } from './AceMusicCredit.tsx'
import { answerMeasure } from './agent.ts'
import { AudioTab, AudioTabTitle, type AudioTabInjected } from './AudioTab.tsx'
import { AudioGlyph } from './icon.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { MUSIC_RECORD_PATH, recordedMusic } from './music-record.ts'
import { MUSIC_TOOL } from './music-tool.ts'
import { MusicRow } from './MusicRow.tsx'
import { AudioPlayback } from './playback.ts'
import { readablePath, readSound, windowReader, type ReadBytes, type SoundFile } from './read.ts'
import type { ScanLimits, SoundEntry } from './scan.ts'
import { AudioSource } from './source.ts'

export type { AceMusicPiece } from './ace-music-definition.ts'
export type { AceMusicLinkProps, AceMusicCreditTextProps, AceMusicTailInjected, AceMusicTailProps } from './AceMusicCredit.tsx'
export type { AudioTabInjected, AudioTabProps } from './AudioTab.tsx'
export type { GameAudioLocaleKey } from './locales.ts'
export type { MusicRowModel, MusicRowProps, MusicRowState } from './MusicRow.tsx'
export type { PlaybackState } from './playback.ts'
export type { RecordedMusic } from './music-record.ts'
export type { ReadBytes, SoundFile } from './read.ts'
export type { ListRow, SoundItem } from './rows.ts'
export type { ListFolder } from '@deepseek-ai/dsh-client-ui-game-assets/client/project-tab'
export type { ScanLimits, SoundEntry, SoundScan } from './scan.ts'
export type { KindFilter, ProbeEntry, ReadMusicRecord, ScanState, ViewState } from './source.ts'

/** Registry id of the Audio tab type, also its slot key. */
export const TAB_ID = '@deepseek-ai/dsh-client-ui-game-audio'

/** Kind of the Audio tab. */
export const TAB_KIND = 'audio'

export { REVEAL_WAIT_MS } from '@deepseek-ai/dsh-client-ui-game-assets/client/project-tab'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** The sound to select, by its workspace path; a tab opened without parameters selects none. */
    audio: { readonly path: string }
  }
}

/** Caps of the project walk, of one read sound, and of what the window decodes and measures. */
export interface Config {
  /** Folders one walk lists, the project folder included, before it stops and says the list is incomplete. */
  maxFolders?: number
  /** Sounds one walk collects before it stops and says the list is incomplete. */
  maxSounds?: number
  /** Largest file the tab reads, in bytes; a larger sound shows a notice instead. */
  maxPreviewBytes?: number
  /** Longest sound the tab decodes, in seconds; a longer sound shows a notice instead. */
  maxDecodedSeconds?: number
  /**
   * Most memory the tab decodes one sound into, in bytes, at four for each sample of each channel; a sound whose samples
   * would take more shows a notice instead.
   */
  maxDecodedBytes?: number
  /** Longest stretch from a sound's start that the tab's details measure, in seconds. */
  maxMeasuredSeconds?: number
}

/** Validated caps. */
export const Config: z<Config, Required<Config>> = z.object({
  maxFolders: z.natural().min(1).default(2000),
  maxSounds: z.natural().min(1).default(5000),
  maxPreviewBytes: z.natural().min(1).default(256 * 1024 * 1024),
  maxDecodedSeconds: z.natural().min(1).default(1200),
  maxDecodedBytes: z.natural().min(1).default(512 * 1024 * 1024),
  maxMeasuredSeconds: z.natural().min(1).default(300),
})

/** Browser services the tab needs. */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sessions', 'remote', 'remote.workspaceFiles']

/**
 * Run tasks one after another; this window decodes one sound for agents at a time.
 * @returns the scheduler.
 */
function serial(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task)
    tail = run.catch(() => {
      // The caller receives the failure; the chain only orders the tasks.
    })
    return run
  }
}

/**
 * Register the Audio tab type, its body and chip title, its copy, the answers to the agent's audio tools, the
 * `elevenlabs_music` row, and, while the conversation service is present, the hidden Chat node of each piece of ACE
 * Music's and the Turn's line that credits ACE Music.
 * @param ctx - the browser plugin context.
 * @param config - the caps.
 */
export function apply(ctx: Context, config: Required<Config> = Config({})): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-game-audio: dictionaries')
  const t = ctx.locale.bind(NS)
  const limits: ScanLimits = { maxFolders: config.maxFolders, maxSounds: config.maxSounds }
  const player = new AudioPlayback()
  ctx.effect(() => () => { player.close() }, 'ui-game-audio: player')
  const bytesOf = (sessionId: SessionId): ReadBytes => (path, options, signal) =>
    ctx.remote.workspaceFiles.readBytes(sessionId, readablePath(path), options, signal)
  const readOf = (sessionId: SessionId) => (path: string, maxBytes: number, signal: AbortSignal): Promise<RemoteResult<SoundFile>> =>
    readSound(bytesOf(sessionId), path, maxBytes, signal).catch((error: unknown) => {
      // A Remote call rejects only for an assembly fault; the player shows it as a failed read.
      ctx.logger.warn('ui-game-audio: reading a sound failed', error)
      return { ok: false, error: new RemoteError('gateway/internal', error instanceof Error ? error.message : String(error), {}) } as const
    })
  const probeOf = (sessionId: SessionId) => async (sound: SoundEntry, signal: AbortSignal) => {
    let size = sound.bytes
    if (size === undefined) {
      const first = await bytesOf(sessionId)(sound.path, { range: { offset: 0, length: 1 } }, signal)
      if (!first.ok || first.value.bytes === undefined) return undefined
      size = first.value.bytes
    }
    return await probeAudio(windowReader(bytesOf(sessionId), sound.path, signal), size)
  }
  // A project without a readable record names no piece, so its music keeps the credit that unrecorded music gets. The
  // read takes the Host's largest window; a record longer than that is not JSON there and names no piece.
  const recordOf = (sessionId: SessionId) => async (folder: string, signal: AbortSignal) => {
    const read = await bytesOf(sessionId)(childPath(folder, MUSIC_RECORD_PATH), { range: { offset: 0 } }, signal)
    return read.ok ? recordedMusic(folder, new TextDecoder().decode(read.value.data)) : new Map<string, boolean>()
  }
  const sourceOf = sessionStates(ctx, 'ui-game-audio', sessionId => new AudioSource(
    (path, signal) => ctx.remote.workspaceFiles.list(sessionId, path, signal),
    probeOf(sessionId),
    recordOf(sessionId),
    limits,
    () => Date.now(),
    (error) => { ctx.logger.warn('ui-game-audio: the project walk failed', error) },
  ))
  const tabFace = (scopeKey: string): AudioTabInjected => {
    const sessionId = brandString<SessionId>(scopeKey)
    const source = sourceOf(sessionId)
    const read = readOf(sessionId)
    return {
      hooks: { scan: source.scanState, view: source.view, probes: source.probes, music: source.music, playback: player.state },
      rescan: () => { source.rescan() },
      refresh: () => { source.refresh() },
      select: (path) => { source.select(path) },
      setQuery: (query) => { source.setQuery(query) },
      setFilter: (filter) => { source.setFilter(filter) },
      toggleFolder: (folder) => { source.toggleFolder(folder) },
      takeNavigation: (tabId, revision) => source.takeNavigation(tabId, revision),
      read: (path, signal) => read(path, config.maxPreviewBytes, signal),
      fileAddress: path => fileAddressFor(sessionId, undefined, path),
      playback: {
        load: (key, buffer) => { player.load(key, buffer) },
        play: (key) => { player.play(key) },
        pause: (key) => { player.pause(key) },
        seek: (key, seconds) => { player.seek(key, seconds) },
        position: key => player.position(key),
        setLoop: (loop) => { player.setLoop(loop) },
        setVolume: (volume) => { player.setVolume(volume) },
        release: (key) => { player.release(key) },
      },
      keyPrefix: sessionId,
      maxMeasuredSeconds: config.maxMeasuredSeconds,
      maxDecodedSeconds: config.maxDecodedSeconds,
      maxDecodedBytes: config.maxDecodedBytes,
    }
  }

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    priority: 'builtin',
    title: () => t('tab.title'),
    guide: [{ id: 'listen', order: 3, title: () => t('guide.title'), description: () => t('guide.description'), icon: AudioGlyph }],
  }), 'ui-game-audio: Audio tab type')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS, inject: tabFace,
  }, AudioTab))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS,
  }, AudioTabTitle))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: MUSIC_TOOL, locale: NS }, MusicRow))
  // The Turn's line reads the Turn's pieces from the Chat's index of node data by Turn, which the Chat target keeps while
  // the Session's conversation is on screen.
  ctx.inject(['uiConversation'], (scope) => {
    scope.effect(() => scope.uiConversation.events.register(aceMusicDefinition), 'ui-game-audio: ACE Music pieces')
    scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
      name: 'conversation.chat.turnTail', id: ACE_MUSIC_TAIL_ID, locale: NS,
      inject: (sessionId: SessionId): AceMusicTailInjected => {
        const chat = scope.uiConversation.binding(sessionId).target('chat')
        return {
          keyedHooks: {
            pieces: (turn) => {
              const snapshot = chat.getSnapshot()
              if (snapshot === undefined) throw new Error('ui-game-audio: the Chat target is unavailable')
              return snapshot.nodes.turnDataSource(Number(turn), ACE_MUSIC_PIECE)
            },
          },
        }
      },
    }, AceMusicTail))
  })

  // The agent's audio tools: this window decodes and measures for the Sessions it may read, one sound at a time, each no
  // longer than the tab decodes. The Host sends one request at a time, but a browser decode runs on after its request
  // ends, so the next one waits for it. A request whose call ended while it waited is dropped when its turn comes, and
  // one that is decoding stops at its next step, so a cancelled call does not keep the next one waiting.
  const queue = serial()
  ctx.effect(() => ctx.remote.$on('game-audio/measure', function (request, next) {
    const sessionId = ctx.sessions.scopeOf(this)
    if (sessionId === undefined) return next()
    const { agent: _agent, signal = new AbortController().signal, ...fields } = request
    const read = readOf(sessionId)
    return queue(() => answerMeasure(fields, read, signal, { maxSeconds: config.maxDecodedSeconds, maxBytes: config.maxDecodedBytes }))
  }), 'ui-game-audio: measure sounds for agents')
  // Only the latest reveal goes on: one that waits for its Session to come on screen stops when another arrives.
  let revealing: (() => void) | undefined
  ctx.effect(() => () => { revealing?.() }, 'ui-game-audio: stop the waiting reveal')
  ctx.effect(() => ctx.remote.$on('game-audio/reveal', (reveal) => {
    revealing?.()
    revealing = revealTab(ctx, reveal.sessionId, TAB_KIND, { path: reveal.path }, 'ui-game-audio: the Audio tab could not be opened for an agent')
  }), 'ui-game-audio: reveal sounds')
}
