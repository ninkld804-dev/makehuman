/**
 * One part of a game as the add-ons' pages show it (areas.ts): its frame, and the add-ons or tools that do its work,
 * which the Desktop introduction's page and the Your games section put under their own headings. A frame shows one
 * scene made twice, without WASD Engine over the version made with it, cut at a divider the user drags; or one picture
 * made with WASD Engine with notes on what its add-ons make happen; or, for Audio, a tab for each sound, whose two
 * versions the user plays in turn and switches between at the same moment. Each add-on links to its homepage with its
 * summary as the tooltip, and a list longer than two rows shows those two until its button opens the rest. The pages
 * on what WASD Engine itself does, which Your games shows before the parts and the introduction after them, have frames
 * of their own, three players' screens of one game, a map where one player's voice reaches a player nearby and a
 * teammate across it, and a game's page beside the Share card, and list their ways in place of add-ons. On macOS the
 * introduction drags the window wherever nothing declines to, so every frame declines, and the divider and the
 * waveforms take the pointer.
 */
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject,
} from 'react'
import {
  IconCopyOutlineRegular, IconDownloadOutlineMedium, IconDownloadOutlineRegular, IconGlobeOutlineMedium, IconGlobeOutlineRegular,
  IconLinkOutlineMedium, IconLinkOutlineRegular, IconMicrophoneOutlineRegular, IconSpeakerOutlineRegular, IconUsersOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { GameAddonView } from '../types.ts'
import { tileLetter } from './AddonsButton.tsx'
import type { AreaCatalogState } from './area-catalog.ts'
import {
  AREA_PICTURE_SIZE, AREA_SIDES, AREA_SOUND_SECONDS,
  type Area, type AreaPoint, type AreaSide, type AreaSound, type AreaWayIcon, type CalloutArea, type CompareArea,
  type ListenArea, type PlayersArea, type ServiceArea, type ShareArea, type ShowcaseArea, type VoiceArea,
} from './areas.ts'
import type { NS } from './locales.ts'
import css from './AreaPage.module.css'

/** Copy of the add-ons' browser half. */
export type AreaTranslate = PropsLocale<typeof NS>['t']

/**
 * How a page lines up its ways: one under another on a Your games slide, or side by side on the introduction's wider
 * page while it is at least 540px wide, and one under another below that.
 */
export type AreaWaysLayout = 'column' | 'row'

/** Once a finger or pen has moved this many pixels it has a direction: sideways drags the divider, up or down scrolls. */
const TOUCH_SLOP = 6

/** A press on a compare frame, until it ends. */
interface Drag {
  readonly pointerId: number
  readonly x: number
  readonly y: number
  /** How far right of the divider the press landed on the handle, so the divider does not jump under it; 0 elsewhere. */
  readonly offset: number
  moving: boolean
}

/** Whether a point of the window lies inside a box. */
function inside(box: DOMRect, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/** The picture's pixel size, which reserves its box before it loads. */
const PICTURE_ATTRIBUTES = { ...AREA_PICTURE_SIZE, decoding: 'async', draggable: false } as const

/** Both pictures, the divider between them, and each side's name in its bottom corner. */
function CompareFrame({ area, t }: { readonly area: CompareArea; readonly t: AreaTranslate }) {
  const title = t(`areas.${area.key}.title`)
  // From 0, all of the picture made with WASD Engine, to 100, all of the one made without it.
  const [position, setPosition] = useState(50)
  const [dragging, setDragging] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const handle = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | null>(null)
  const moveTo = (clientX: number): void => {
    const element = frame.current
    if (element === null) return
    const box = element.getBoundingClientRect()
    const at = ((clientX - (drag.current?.offset ?? 0) - box.left - element.clientLeft) / element.clientWidth) * 100
    setPosition(Math.min(100, Math.max(0, at)))
  }
  const startMoving = (current: Drag, clientX: number): void => {
    current.moving = true
    setDragging(true)
    moveTo(clientX)
  }
  const release = (): void => {
    const current = drag.current
    drag.current = null
    setDragging(false)
    if (current !== null && frame.current?.hasPointerCapture(current.pointerId) === true) {
      frame.current.releasePointerCapture(current.pointerId)
    }
  }
  // A mouse press moves the divider there and drags it; a press on the handle drags it from where it is. A finger or
  // pen drags it once it moves sideways, and a tap moves it to the tap; a swipe up or down scrolls and leaves it.
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current !== null || !event.isPrimary || event.button !== 0) return
    const box = handle.current?.getBoundingClientRect()
    const onHandle = box !== undefined && inside(box, event.clientX, event.clientY)
    const current: Drag = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      offset: onHandle ? event.clientX - (box.left + box.right) / 2 : 0, moving: false,
    }
    drag.current = current
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.pointerType === 'mouse') startMoving(current, event.clientX)
  }
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (current === null || event.pointerId !== current.pointerId) return
    if (current.moving) {
      moveTo(event.clientX)
      return
    }
    const dx = Math.abs(event.clientX - current.x)
    const dy = Math.abs(event.clientY - current.y)
    if (Math.max(dx, dy) < TOUCH_SLOP) return
    if (dy > dx) release()
    else startMoving(current, event.clientX)
  }
  const end = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (current === null || event.pointerId !== current.pointerId) return
    if (event.type === 'pointerup' && !current.moving) moveTo(event.clientX)
    release()
  }
  return <div ref={frame} className={`${css.frame} ${css.compare}`} data-dragging={dragging ? '' : undefined}
    style={{ '--area-position': `${position}%` } as CSSProperties} data-window-drag-exclude
    onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
    <img {...PICTURE_ATTRIBUTES} className={css.picture} src={area.pictures.with}
      alt={t('areas.pictureWith', { description: t(`areas.${area.key}.with`) })} />
    <img {...PICTURE_ATTRIBUTES} className={`${css.picture} ${css.pictureWithout}`} src={area.pictures.without}
      alt={t('areas.pictureWithout', { description: t(`areas.${area.key}.without`) })} />
    <input className={css.range} type="range" min={0} max={100} value={Math.round(position)}
      aria-label={t('areas.divider', { title })} onChange={(event) => { setPosition(Number(event.currentTarget.value)) }} />
    <span className={css.divider} aria-hidden="true">
      <span ref={handle} className={css.handle}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m9 7-5 5 5 5" />
          <path d="m15 7 5 5-5 5" />
        </svg>
      </span>
    </span>
    <SideLabels t={t} />
  </div>
}

/** Each side's name in its frame's bottom corner, or only the side made with WASD Engine. */
function SideLabels({ t, sides = AREA_SIDES }: { readonly t: AreaTranslate; readonly sides?: readonly AreaSide[] }) {
  return <>{sides.map(side => <span key={side} className={`${css.label} ${side === 'with' ? css.labelWith : css.labelWithout}`}
    aria-hidden="true">{t(side === 'with' ? 'areas.with' : 'areas.without')}</span>)}</>
}

/** The add-ons of a catalog view by id. */
function addonsById(catalog: AreaCatalogState): ReadonlyMap<string, GameAddonView> {
  return new Map(catalog.status === 'ready' ? catalog.view.addons.map(addon => [addon.id, addon]) : [])
}

/** The one picture, made with WASD Engine, and a note beside each thing its add-ons make happen. */
function CalloutFrame({ area, catalog, t }: { readonly area: CalloutArea; readonly catalog: AreaCatalogState; readonly t: AreaTranslate }) {
  const title = t(`areas.${area.key}.title`)
  const addons = addonsById(catalog)
  return <div className={`${css.frame} ${css.single}`} data-window-drag-exclude>
    <div className={css.singlePicture}>
      <img {...PICTURE_ATTRIBUTES} className={css.picture} src={area.picture}
        alt={t('areas.pictureWith', { description: t(`areas.${area.key}.with`) })} />
      <SideLabels t={t} sides={['with']} />
    </div>
    <ul className={css.callouts} aria-label={t('areas.callouts', { title })}>
      {area.callouts.map((callout) => {
        const names = callout.addons.flatMap(id => addons.get(id)?.title ?? [])
        return <li key={callout.key} className={css.callout} style={{ left: `${callout.x}%`, top: `${callout.y}%` }}>
          <span className={css.calloutMark} aria-hidden="true" />
          <span className={css.calloutText}>
            <span className={css.calloutTitle}>{t(`areas.gameplay.${callout.key}`)}</span>
            {names.length > 0 && <span className={css.calloutAddons}>{t('areas.calloutWith', { addons: names.join(', ') })}</span>}
          </span>
        </li>
      })}
    </ul>
  </div>
}

/** How long a clip lasts: its file's duration once known, else the scene's. */
function clipLength(clip: HTMLAudioElement): number {
  return Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : AREA_SOUND_SECONDS
}

/**
 * A version's file copied into memory, where the browser can seek in it, as it cannot in a clip that plays from the
 * Host's route for the add-ons' files: the route sends a file without its length and ignores byte ranges.
 */
interface ClipCopy {
  /** Whether the clip has its copy, or keeps the route's file because the copy could not be made. */
  settled: boolean
  /** Resolves once `settled` is true. */
  readonly done: Promise<void>
}

/**
 * A sound's tab panel: what it is, then its two versions, each with a Play button that reads Pause while it plays, the
 * side's name over how it was made, its waveform, which fills with color as it plays, and the clip. When the sound
 * first plays, both versions' files are copied into memory, and each clip plays its copy, so that switching is instant
 * and a press on a waveform plays from there; a press before its version's copy has arrived plays once it arrives,
 * unless another press, a pause, or leaving the tab came first, and a version whose copy fails plays the route's file.
 * Playing a version while the other plays switches at the same moment. A sound that ends, or whose tab is left, goes
 * back to its start. A version that has played stops sending the ripple out from its Play button.
 */
function SoundPanel({ sound, shown, panelId, tabId, t }: {
  readonly sound: AreaSound
  readonly shown: boolean
  readonly panelId: string
  readonly tabId: string
  readonly t: AreaTranslate
}) {
  const panel = useRef<HTMLDivElement>(null)
  const clips = useRef<Partial<Record<AreaSide, HTMLAudioElement | null>>>({})
  // The copies, their fetches, and the object URLs to revoke, until the panel unmounts.
  const copies = useRef<Partial<Record<AreaSide, ClipCopy>>>({})
  const copying = useRef<AbortController | null>(null)
  const urls = useRef<string[]>([])
  // The version that plays or played last, and where the sound has got to while none plays.
  const active = useRef<AreaSide | null>(null)
  const moment = useRef(0)
  // Counts plays, pauses, and resets, so that a version waiting for its copy starts only if none came after its play.
  const turn = useRef(0)
  const frame = useRef(0)
  const [activeSide, setActiveSide] = useState<AreaSide | null>(null)
  const [playing, setPlaying] = useState<AreaSide | null>(null)
  const [started, setStarted] = useState(false)
  const [heard, setHeard] = useState<readonly AreaSide[]>([])
  const clipOf = (side: AreaSide): HTMLAudioElement | null => clips.current[side] ?? null
  const playingSide = (): AreaSide | null => AREA_SIDES.find(side => clipOf(side)?.paused === false) ?? null
  const paint = (): void => {
    const side = active.current
    const clip = side === null ? null : clipOf(side)
    const at = clip !== null && clip.readyState > 0 ? clip.currentTime : moment.current
    const total = clip === null ? AREA_SOUND_SECONDS : clipLength(clip)
    panel.current?.style.setProperty('--area-progress', `${Math.min(100, (at / total) * 100)}%`)
  }
  // One painting for each frame while a version plays.
  const tick = (): void => {
    frame.current = 0
    if (playingSide() === null) return
    paint()
    frame.current = requestAnimationFrame(tick)
  }
  const reset = (): void => {
    turn.current += 1
    for (const side of AREA_SIDES) {
      const clip = clipOf(side)
      if (clip !== null && !clip.paused) clip.pause()
    }
    active.current = null
    moment.current = 0
    setActiveSide(null)
    setPlaying(null)
    setStarted(false)
    panel.current?.style.setProperty('--area-progress', '0%')
  }
  // Copy a version's file into memory once, and point its clip at the copy when it arrives.
  const copy = (side: AreaSide): ClipCopy => {
    const existing = copies.current[side]
    if (existing !== undefined) return existing
    const controller = copying.current ?? new AbortController()
    copying.current = controller
    const { signal } = controller
    const made: ClipCopy = {
      settled: false,
      done: fetch(sound.clips[side], { signal }).then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const blob = await response.blob()
        if (signal.aborted) return
        const url = URL.createObjectURL(blob)
        urls.current.push(url)
        const clip = clipOf(side)
        if (clip === null) return
        clip.preload = 'auto'
        clip.src = url
      }).catch((error: unknown) => {
        if (!signal.aborted) console.warn(`Copying the ${side} version of the ${sound.key} sound failed, so it plays without seeking:`, error)
      }).finally(() => { made.settled = true }),
    }
    copies.current[side] = made
    return made
  }
  // Play a version from a moment, once its copy has settled.
  const begin = (side: AreaSide, start: number, since: number): void => {
    const clip = clipOf(side)
    if (clip === null) return
    // Before its file has loaded, a clip keeps the moment to start from until it can seek there.
    if (clip.readyState === 0 && start > 0) {
      clip.addEventListener('loadedmetadata', () => {
        if (turn.current === since && Math.abs(clip.currentTime - start) > 0.05) clip.currentTime = start
      }, { once: true })
    }
    clip.currentTime = start
    setPlaying(side)
    // A play cut short, by a pause or by the other version, leaves pressed only the button of the version that plays.
    clip.play().catch(() => { setPlaying(playingSide()) })
    if (frame.current === 0) frame.current = requestAnimationFrame(tick)
  }
  const play = (side: AreaSide, at: number): void => {
    const clip = clipOf(side)
    if (clip === null) return
    for (const other of AREA_SIDES) {
      const sibling = clipOf(other)
      if (other !== side && sibling !== null && !sibling.paused) sibling.pause()
    }
    turn.current += 1
    const since = turn.current
    active.current = side
    setActiveSide(side)
    setStarted(true)
    setHeard(sides => sides.includes(side) ? sides : [...sides, side])
    const start = Math.max(0, Math.min(at, clipLength(clip) - 0.05))
    moment.current = start
    setPlaying(side)
    const own = copy(side)
    for (const other of AREA_SIDES) copy(other)
    if (own.settled) begin(side, start, since)
    else void own.done.then(() => { if (turn.current === since) begin(side, start, since) })
    paint()
  }
  const pause = (side: AreaSide): void => {
    const clip = clipOf(side)
    if (clip === null) return
    turn.current += 1
    clip.pause()
    // A version still waiting for its copy keeps the moment it was to start from.
    if (clip.readyState > 0) moment.current = clip.currentTime
    setPlaying(null)
    paint()
  }
  const press = (side: AreaSide): void => {
    if (playing === side) {
      pause(side)
      return
    }
    // The version that plays hands over its moment.
    const other = playingSide()
    const clip = other === null ? null : clipOf(other)
    play(side, clip === null ? moment.current : clip.currentTime)
  }
  const seek = (side: AreaSide, event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const clip = clipOf(side)
    if (clip === null || box.width === 0) return
    play(side, Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * clipLength(clip))
  }
  // A clip paused from elsewhere, such as the system's media keys, leaves its button reading Play and keeps its moment.
  // The pause of a version that the other took over from arrives after the switch, when the other may still wait for its
  // copy, and changes nothing.
  const paused = (side: AreaSide): void => {
    if (side !== active.current || playingSide() !== null) return
    setPlaying(null)
    const clip = clipOf(side)
    if (clip !== null && !clip.ended) moment.current = clip.currentTime
  }
  // Leaving the tab sends the sound back to its start; unmounting stops it and lets its copies go.
  useEffect(() => { if (!shown) reset() }, [shown])
  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    turn.current += 1
    copying.current?.abort()
    copying.current = null
    copies.current = {}
    for (const url of urls.current.splice(0)) URL.revokeObjectURL(url)
    for (const side of AREA_SIDES) clips.current[side]?.pause()
  }, [])
  return <div ref={panel} id={panelId} role="tabpanel" aria-labelledby={tabId} hidden={!shown} className={css.sound}
    data-started={started ? '' : undefined}>
    <p className={css.soundWhat}>{t(`areas.audio.${sound.key}.what`)}</p>
    <div className={css.soundLanes}>
      {AREA_SIDES.map(side => <div key={side} className={`${css.lane} ${side === 'with' ? css.laneWith : ''}`}
        data-active={activeSide === side ? '' : undefined} data-heard={heard.includes(side) ? '' : undefined}>
        <button type="button" className={css.play} aria-pressed={playing === side} onClick={() => { press(side) }}
          aria-label={t(side === 'with' ? 'areas.playWith' : 'areas.playWithout', { sound: t(`areas.audio.${sound.key}`) })}>
          <svg className={css.playIcon} viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor" /></svg>
          <svg className={css.pauseIcon} viewBox="0 0 24 24" aria-hidden="true">
            <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
            <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
          </svg>
        </button>
        <div className={css.soundName}>
          <span className={css.soundSide}>{t(side === 'with' ? 'areas.with' : 'areas.without')}</span>
          <span className={css.soundHow}>{t(`areas.audio.${sound.key}.${side}`)}</span>
        </div>
        <div className={css.wave} aria-hidden="true" onPointerDown={(event) => { if (event.button === 0) seek(side, event) }}>
          <img className={css.bars} src={sound.waves[side]} alt="" decoding="async" draggable={false} />
          <img className={`${css.bars} ${css.played}`} src={sound.waves[side]} alt="" decoding="async" draggable={false} />
          <span className={css.head} />
        </div>
        <audio ref={(element) => { clips.current[side] = element }} src={sound.clips[side]} preload="none"
          onPause={() => { paused(side) }} onEnded={reset} />
      </div>)}
    </div>
  </div>
}

/** The Audio frame: the tavern the sounds come from, under a veil, behind a tab for each sound and its panel. */
function ListenFrame({ area, t }: { readonly area: ListenArea; readonly t: AreaTranslate }) {
  const id = useId()
  const [selected, setSelected] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const count = area.sounds.length
  const select = (index: number, focus: boolean): void => {
    setSelected(index)
    if (focus) tabs.current[index]?.focus()
  }
  // The tab list's keys, as the WAI-ARIA tabs pattern has them: the arrows move between tabs, Home and End to the ends.
  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = ({ ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: count - 1 } as Record<string, number>)[event.key]
    if (next === undefined) return
    event.preventDefault()
    select((next + count) % count, true)
  }
  return <div className={`${css.frame} ${css.listen}`} data-window-drag-exclude>
    {/* The picture only sets the scene, so it has no alternative text. */}
    <img {...PICTURE_ATTRIBUTES} className={css.backdrop} src={area.backdrop} alt="" />
    <div className={css.listenBody}>
      <div className={css.listenHead}>
        <p className={css.listenTitle}>{t('areas.listenTitle')}</p>
        <div role="tablist" aria-label={t('areas.listenTabs')} className={css.listenTabs} onKeyDown={keyDown}>
          {area.sounds.map((sound, index) => <button key={sound.key} ref={(element) => { tabs.current[index] = element }}
            type="button" role="tab" id={`${id}-tab-${sound.key}`} aria-selected={index === selected}
            aria-controls={`${id}-panel-${sound.key}`} tabIndex={index === selected ? 0 : -1} className={css.listenTab}
            onClick={() => { select(index, false) }}>{t(`areas.audio.${sound.key}`)}</button>)}
        </div>
      </div>
      {area.sounds.map((sound, index) => <SoundPanel key={sound.key} sound={sound} shown={index === selected}
        panelId={`${id}-panel-${sound.key}`} tabId={`${id}-tab-${sound.key}`} t={t} />)}
    </div>
  </div>
}

/**
 * The Co-op & multiplayer frame: one moment of one game on three players' screens, the host's large beside the two of
 * the players who joined the host's lobby, each with the player's name in its bottom corner in the player's color, and
 * the lobby's code over the host's screen. The pictures' alternative text says whose view each is, so screen readers
 * skip the names and the code.
 */
function PlayersFrame({ area, t }: { readonly area: PlayersArea; readonly t: AreaTranslate }) {
  return <div className={`${css.frame} ${css.players}`} data-window-drag-exclude>
    <div className={css.screens}>
      {area.views.map((view, index) => <div key={view.player.key} className={css.screen} data-player={view.player.key}>
        <img className={css.picture} src={view.picture} alt={t(`areas.multiplayer.view.${view.player.key}`)} decoding="async"
          draggable={false} />
        <span className={css.screenName} aria-hidden="true">
          <span className={css.playerDot} />
          {t('areas.multiplayer.view', { player: view.player.name })}
          {index === 0 && <span className={css.host}>{t('areas.multiplayer.host')}</span>}
        </span>
        {index === 0 && <span className={css.lobby} aria-hidden="true">
          {t('areas.multiplayer.lobby')}
          <span className={css.lobbyCode}>{area.lobby}</span>
        </span>}
      </div>)}
    </div>
  </div>
}

/** Where a point of a frame's picture lies in the frame, which shows the whole picture. */
function framePosition(point: AreaPoint): CSSProperties {
  return { left: `${point.x / AREA_PICTURE_SIZE.width * 100}%`, top: `${point.y / AREA_PICTURE_SIZE.height * 100}%` }
}

/**
 * The Voice chat frame, one picture: the map of a street at night seen from above, where the talker's voice reaches the
 * player near them within its circle and their teammate across the map over the team link. Over the map lie each
 * player's name under them, the talker's with a microphone and a level and the others' with a speaker; rings that
 * spread from the talker to the circle's edge, while motion is allowed; each way's name at what the map draws for it;
 * and the key held to talk. Screen readers read the frame's name in place of its parts.
 */
function VoiceFrame({ area, t }: { readonly area: VoiceArea; readonly t: AreaTranslate }) {
  const waves = { ...framePosition(area.talker.at), width: `${2 * area.range / AREA_PICTURE_SIZE.width * 100}%` }
  return <div className={`${css.frame} ${css.voice}`} role="img" aria-label={t('areas.voice.picture')} data-window-drag-exclude>
    <img className={css.picture} src={area.picture} alt="" decoding="async" draggable={false} />
    <div className={css.stage}>
      <span className={css.voiceWaves} style={waves}><span /><span /><span /></span>
      {[area.talker, area.near, area.teammate].map(({ player, at }) => <span key={player.key} className={css.voiceName}
        data-player={player.key} style={framePosition(at)}>
        <span className={css.playerDot} />
        {player.name}
        {player === area.talker.player
          ? <><IconMicrophoneOutlineRegular size={12} /><span className={css.voiceLevel}><span /><span /><span /></span></>
          : <IconSpeakerOutlineRegular size={12} />}
      </span>)}
      <span className={css.voiceWay} data-way="proximity" style={framePosition(area.labels.proximity)}>
        <WayIcon icon="range" />{t('areas.voice.proximity')}
      </span>
      <span className={css.voiceWay} data-way="team" style={framePosition(area.labels.team)}>
        <WayIcon icon="users" />{t('areas.voice.team')}
      </span>
      <span className={css.voiceTalk}><kbd className={css.voiceKey}>{area.talkKey}</kbd>{t('areas.voice.talk')}</span>
    </div>
  </div>
}

/**
 * The Export & sharing frame, one picture drawn on the WASD Engine site's night stage: the game's page at the site in a
 * browser window, with Play over the game and its downloads under it, and over the window's right edge the Share card,
 * whose private link reaches three friends and whose other way lists the game on Explore. Screen readers read the
 * frame's name in place of its parts.
 */
function ShareFrame({ area, t }: { readonly area: ShareArea; readonly t: AreaTranslate }) {
  return <div className={`${css.frame} ${css.share}`} role="img" aria-label={t('areas.sharing.picture', { game: area.game })}
    data-window-drag-exclude>
    <div className={css.stage}>
      <div className={css.browser}>
        <div className={css.browserBar}>
          <span className={css.browserDots}><span /><span /><span /></span>
          <span className={css.browserUrl}>{area.link}</span>
        </div>
        <div className={css.poster}>
          <img className={css.picture} src={area.picture} alt="" decoding="async" draggable={false} />
          <span className={css.posterPlay}>
            <svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>
          </span>
        </div>
        <div className={css.pageBar}>
          <span className={css.pageTitle}>{area.game}</span>
          {area.downloads.map(name => <span key={name} className={css.pageDownload}><IconDownloadOutlineRegular size={12} />{name}</span>)}
        </div>
      </div>
      <div className={css.shareCard}>
        <span className={css.shareTitle}>{t('areas.sharing.share', { game: area.game })}</span>
        <span className={css.shareOption}>
          <span className={css.shareRadio} />
          <span className={css.shareOptionText}>
            <span className={css.shareOptionName}>{t('areas.sharing.explore')}</span>
            <span className={css.shareOptionHint}>{t('areas.sharing.exploreHint')}</span>
          </span>
          <span className={css.shareOptionEnd}><IconGlobeOutlineRegular size={14} /></span>
        </span>
        <span className={css.shareOption} data-selected="">
          <span className={css.shareRadio} />
          <span className={css.shareOptionText}>
            <span className={css.shareOptionName}>{t('areas.sharing.private')}</span>
            <span className={css.shareOptionHint}>{t('areas.sharing.privateHint')}</span>
          </span>
          <span className={css.shareOptionEnd}>
            {area.friends.map(friend => <span key={friend.key} className={css.friend} data-player={friend.key}>
              {friend.name.charAt(0)}
            </span>)}
          </span>
        </span>
        <span className={css.shareLink}>
          <IconLinkOutlineRegular size={13} />
          <span className={css.shareLinkText}>{area.link}</span>
          <IconCopyOutlineRegular size={13} />
        </span>
      </div>
    </div>
  </div>
}

/**
 * Render a page's frame.
 * @param props.area - the part, or a page on what WASD Engine itself does.
 * @param props.catalog - the add-on catalog, which names the add-ons on the Gameplay notes.
 * @param props.t - copy.
 * @returns the 16:9 frame, which fills its container's width.
 */
export function AreaFrame({ area, catalog, t }: {
  readonly area: ShowcaseArea
  readonly catalog: AreaCatalogState
  readonly t: AreaTranslate
}) {
  switch (area.kind) {
    case 'compare': return <CompareFrame area={area} t={t} />
    case 'callouts': return <CalloutFrame area={area} catalog={catalog} t={t} />
    case 'listen': return <ListenFrame area={area} t={t} />
    case 'players': return <PlayersFrame area={area} t={t} />
    case 'voice': return <VoiceFrame area={area} t={t} />
    case 'share': return <ShareFrame area={area} t={t} />
    default: return assertNever(area, 'ShowcaseArea.kind')
  }
}

/** One add-on or tool: its picture on a white disc, then its name, linking to its homepage with `blurb` as its tooltip. */
function Chip({ picture, name, homepage, blurb, hidden }: {
  readonly picture: ReactNode
  readonly name: string
  readonly homepage: string
  readonly blurb: string
  readonly hidden?: boolean
}) {
  return <li hidden={hidden}>
    <a className={css.chip} href={homepage} target="_blank" rel="noreferrer noopener" title={blurb}>
      <span className={css.chipIcon} aria-hidden="true">{picture}</span>
      {name}
    </a>
  </li>
}

/**
 * Where a list of add-ons folds while it is closed: the index of the first add-on below its second row, or the number of
 * add-ons when nothing folds, as when only one add-on starts below those rows, where the button would take the room
 * that folding saves. Undefined while every add-on shows to be measured, which happens before the browser paints.
 */
function useFold(list: RefObject<HTMLUListElement | null>, content: string): number | undefined {
  // Where the rows break depends on the list's width and on the names, which the catalog fills in, so a measurement
  // holds for the width and names it was made with.
  const [width, setWidth] = useState(0)
  const [fold, setFold] = useState<{ readonly content: string; readonly width: number; readonly cut: number } | undefined>(undefined)
  const current = fold !== undefined && fold.content === content && fold.width === width ? fold.cut : undefined
  useLayoutEffect(() => {
    const element = list.current
    if (current !== undefined || element === null) return
    const items = Array.from(element.children, item => (item as HTMLElement).offsetTop)
    const rows = Array.from(new Set(items)).sort((a, b) => a - b)
    const third = rows[2]
    const past = third === undefined ? -1 : items.findIndex(top => top >= third)
    setFold({ content, width, cut: past === -1 || items.length - past < 2 ? items.length : past })
  })
  useEffect(() => {
    const element = list.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { setWidth(element.clientWidth) })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [list])
  return current
}

/**
 * The add-ons that do a part's work, or the tools that WASD Engine comes with for it: a label with their count, then
 * their chips; a list of add-ons longer than two rows shows those two until its button opens the rest. The names and
 * icons come from the catalog, so the chips wait for it.
 */
function PartWork({ area, catalog, t }: { readonly area: Area; readonly catalog: AreaCatalogState; readonly t: AreaTranslate }) {
  const listId = useId()
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const addons = addonsById(catalog)
  const shown = area.addons.flatMap(id => addons.get(id) ?? [])
  const cut = useFold(list, shown.map(addon => addon.title).join('\n'))
  if (area.tools.length > 0) {
    return <div className={css.work}>
      <p className={css.workLabel}>{t('areas.tools')}<span className={css.workCount}>{area.tools.length}</span></p>
      <ul className={css.chips}>
        {area.tools.map(tool => <Chip key={tool.slug} name={tool.name} homepage={tool.homepage} blurb={t(`areas.tool.${tool.slug}`)}
          picture={<img src={tool.logo} alt="" draggable={false} />} />)}
      </ul>
    </div>
  }
  const icons = catalog.status === 'ready' ? catalog.view.icons : {}
  const folds = cut !== undefined && cut < shown.length
  return <div className={css.work}>
    <p className={css.workLabel}>{t('areas.addons')}<span className={css.workCount}>{area.addons.length}</span></p>
    <ul ref={list} id={listId} className={css.chips} data-loading={catalog.status === 'loading' ? '' : undefined}>
      {shown.map((addon, index) => {
        const icon = icons[addon.id]
        return <Chip key={addon.id} name={addon.title} homepage={addon.homepage} blurb={addon.summary}
          hidden={folds && !open && index >= cut}
          picture={icon === undefined ? <span className={css.chipLetter}>{tileLetter(addon.title)}</span> : <img src={icon} alt="" draggable={false} />} />
      })}
    </ul>
    {folds && <button type="button" className={css.more} aria-expanded={open} aria-controls={listId} onClick={() => { setOpen(value => !value) }}>
      {open ? t('areas.showFewer') : t('areas.showAll', { count: shown.length })}
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>}
  </div>
}

/**
 * A way's icon, at the size of its disc; WASD Engine's icons have no server and no voice's range, so those are drawn
 * here at their stroke.
 */
function WayIcon({ icon }: { readonly icon: AreaWayIcon }) {
  switch (icon) {
    case 'users': return <IconUsersOutlineMedium size={16} />
    case 'download': return <IconDownloadOutlineMedium size={16} />
    case 'globe': return <IconGlobeOutlineMedium size={16} />
    case 'link': return <IconLinkOutlineMedium size={16} />
    case 'server': return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="2.4" y="2.4" width="11.2" height="4.6" rx="1.4" />
      <rect x="2.4" y="9" width="11.2" height="4.6" rx="1.4" />
      <path d="M5 4.7h.01M5 11.3h.01" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
    case 'range': return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3">
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="3.9" />
      <circle cx="8" cy="8" r="6.6" strokeDasharray="2.1 1.9" />
    </svg>
    default: return assertNever(icon, 'AreaWayIcon')
  }
}

/** A page's ways in place of add-ons, under the page's label: each its icon, its name with its price, and what it does. */
function Ways({ area, layout, t }: { readonly area: ServiceArea; readonly layout: AreaWaysLayout; readonly t: AreaTranslate }) {
  return <div className={css.work} data-layout={layout}>
    <p className={css.workLabel}>{t(`areas.${area.key}.ways`)}</p>
    <ul className={css.ways} data-layout={layout}>
      {area.ways.map(way => <li key={way.key} className={css.way}>
        <span className={css.wayIcon} aria-hidden="true"><WayIcon icon={way.icon} /></span>
        <span className={css.wayText}>
          <span className={css.wayName}>
            {t(`areas.${way.key}`)}
            {way.price !== undefined && <span className={css.wayPrice}>{t(`areas.price.${way.price}`)}</span>}
          </span>
          <span className={css.wayDetail}>{t(`areas.${way.key}.detail`)}</span>
        </span>
      </li>)}
    </ul>
  </div>
}

/**
 * Render what does a page's work: the add-ons or tools of a part of a game, or the ways of a page on what WASD Engine
 * itself does.
 * @param props.area - the part, or a page on what WASD Engine itself does.
 * @param props.catalog - the add-on catalog.
 * @param props.ways - how the page lines up ways.
 * @param props.t - copy.
 * @returns the list.
 */
export function AreaWork({ area, catalog, ways, t }: {
  readonly area: ShowcaseArea
  readonly catalog: AreaCatalogState
  readonly ways: AreaWaysLayout
  readonly t: AreaTranslate
}) {
  switch (area.kind) {
    case 'compare':
    case 'callouts':
    case 'listen': return <PartWork area={area} catalog={catalog} t={t} />
    case 'players':
    case 'voice':
    case 'share': return <Ways area={area} layout={ways} t={t} />
    default: return assertNever(area, 'ShowcaseArea.kind')
  }
}
