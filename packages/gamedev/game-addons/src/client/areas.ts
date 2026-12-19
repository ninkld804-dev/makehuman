/**
 * The parts of a game that WASD Engine improves, as the add-ons' pages show them, one page for each part: what each
 * page's frame shows and which add-ons, or tools, do the part's work. Most frames show one scene made twice from one
 * brief, without and with WASD Engine, from the same camera, and the user drags the divider between them; Gameplay
 * shows one picture, made with WASD Engine, with a note on each thing its add-ons make happen; Audio has sounds to play,
 * each made both ways, over the tavern scene they come from. Every add-on of the catalog belongs to exactly one part,
 * so the pages together list the whole catalog. The copy of each part is in the `gameAddons` dictionaries under
 * `areas.<key>`.
 *
 * More pages are on what WASD Engine itself does for a game rather than its add-ons: playing it together online,
 * whose frame shows one moment of one game on three players' screens; voice chat, whose frame is a map of a street seen
 * from above, where one player's voice reaches a player near them and a teammate across the map; and exporting and
 * sharing it, whose frame shows the game's page at WASD Engine's site beside the Share card. Each lists its ways in
 * place of add-ons. All three come before the parts in Your games (`SHOWCASE_AREAS`), and all but voice chat follow
 * them in the Desktop introduction (`INTRODUCTION_AREAS`). Their pictures are also on the WASD Engine site, in its Ship
 * it and Export sections.
 */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import audioBackdrop from './assets/areas/audio.webp'
import effectsWaveWith from './assets/areas/audio-effects-with.svg'
import effectsWaveWithout from './assets/areas/audio-effects-without.svg'
import effectsWith from './assets/areas/audio-effects-with.mp3'
import effectsWithout from './assets/areas/audio-effects-without.mp3'
import musicWaveWith from './assets/areas/audio-music-with.svg'
import musicWaveWithout from './assets/areas/audio-music-without.svg'
import musicWith from './assets/areas/audio-music-with.mp3'
import musicWithout from './assets/areas/audio-music-without.mp3'
import sceneWaveWith from './assets/areas/audio-scene-with.svg'
import sceneWaveWithout from './assets/areas/audio-scene-without.svg'
import sceneWith from './assets/areas/audio-scene-with.mp3'
import sceneWithout from './assets/areas/audio-scene-without.mp3'
import voiceWaveWith from './assets/areas/audio-voice-with.svg'
import voiceWaveWithout from './assets/areas/audio-voice-without.svg'
import voiceWith from './assets/areas/audio-voice-with.mp3'
import voiceWithout from './assets/areas/audio-voice-without.mp3'
import charactersWith from './assets/areas/characters-with.webp'
import charactersWithout from './assets/areas/characters-without.webp'
import environmentsWith from './assets/areas/environments-with.webp'
import environmentsWithout from './assets/areas/environments-without.webp'
import gameplay from './assets/areas/gameplay.webp'
import interfaceWith from './assets/areas/interface-with.webp'
import interfaceWithout from './assets/areas/interface-without.webp'
import multiplayerLeo from './assets/areas/multiplayer-leo.webp'
import multiplayerMaya from './assets/areas/multiplayer-maya.webp'
import multiplayerSam from './assets/areas/multiplayer-sam.webp'
import physicsWith from './assets/areas/physics-with.webp'
import physicsWithout from './assets/areas/physics-without.webp'
import sharingGame from './assets/areas/sharing-little-shrine.webp'
import elevenLabsLogo from './assets/areas/tool-elevenlabs.svg'
import superColliderLogo from './assets/areas/tool-supercollider.svg'
import voiceMap from './assets/areas/voice-chat-map.svg'

/** A version of a scene or a sound: made without WASD Engine, or with it. */
export type AreaSide = 'without' | 'with'

/** Both versions, in the order the frames show them. */
export const AREA_SIDES: readonly AreaSide[] = ['without', 'with']

/** Pixel size of every picture: 16:9, as the frame that shows them. */
export const AREA_PICTURE_SIZE = { width: 1600, height: 900 } as const

/** How long each version of a sound plays until its file says so: the tavern scene they come from lasts 8 seconds. */
export const AREA_SOUND_SECONDS = 8

/** Key of a part whose frame shows one scene made twice. */
export type CompareAreaKey = 'environments' | 'characters' | 'physics' | 'interface'

/** Key of a part of a game. */
export type AreaKey = CompareAreaKey | 'gameplay' | 'audio'

/** Key of a note on the Gameplay picture. */
export type AreaCalloutKey = 'quests' | 'people' | 'items' | 'conversations'

/** Key of a sound on the Audio page. */
export type AreaSoundKey = 'voice' | 'effects' | 'music' | 'scene'

/** Slug of a tool that WASD Engine comes with for a part that no add-on does. */
export type AreaToolSlug = 'elevenlabs' | 'supercollider'

/**
 * A note on the Gameplay picture: what the player sees happen, beside the thing that does it, and the catalog ids of
 * the add-ons that make it happen, which are among the part's. `x` and `y` place the note's top left corner, in
 * percent of the picture's width and height.
 */
export interface AreaCallout {
  readonly key: AreaCalloutKey
  readonly x: number
  readonly y: number
  readonly addons: readonly string[]
}

/** A sound on the Audio page: both versions' clips and their waveforms. */
export interface AreaSound {
  readonly key: AreaSoundKey
  readonly clips: Readonly<Record<AreaSide, string>>
  readonly waves: Readonly<Record<AreaSide, string>>
}

/** A tool that WASD Engine comes with, listed where other pages list their add-ons; its blurb is copy. */
export interface AreaTool {
  readonly slug: AreaToolSlug
  /** The product's name, which no language translates. */
  readonly name: string
  readonly homepage: string
  readonly logo: string
}

/**
 * What every part has: `addons` are catalog ids in the order the page lists them, the ones that show the part best
 * first; a part that no add-on does lists `tools` in their place.
 */
interface AreaWork {
  readonly addons: readonly string[]
  readonly tools: readonly AreaTool[]
}

/** A part whose frame shows one scene made twice, both pictures from the same camera, with the divider between them. */
export interface CompareArea extends AreaWork {
  readonly kind: 'compare'
  readonly key: CompareAreaKey
  readonly pictures: Readonly<Record<AreaSide, string>>
}

/** The part whose frame shows one picture, made with WASD Engine, with a note on each thing its add-ons make happen. */
export interface CalloutArea extends AreaWork {
  readonly kind: 'callouts'
  readonly key: 'gameplay'
  readonly picture: string
  readonly callouts: readonly AreaCallout[]
}

/** The part whose frame holds sounds to play, each made both ways, over the scene they come from. */
export interface ListenArea extends AreaWork {
  readonly kind: 'listen'
  readonly key: 'audio'
  readonly backdrop: string
  readonly sounds: readonly AreaSound[]
}

/** One part of a game. */
export type Area = CompareArea | CalloutArea | ListenArea

/** Key of a player in the pictures of the pages on what WASD Engine itself does. */
export type AreaPlayerKey = 'maya' | 'leo' | 'sam'

/** A player in the pictures: the name the game shows over their head, which no language translates; the color is CSS's. */
export interface AreaPlayer {
  readonly key: AreaPlayerKey
  readonly name: string
}

/** One player's screen: a first-person view of the game in which the other two players stand under their names. */
export interface AreaView {
  readonly player: AreaPlayer
  readonly picture: string
}

/** A point on a frame's picture, in the picture's pixels (`AREA_PICTURE_SIZE`). */
export interface AreaPoint {
  readonly x: number
  readonly y: number
}

/** A player on the Voice chat map, at the point where the map draws them. */
export interface AreaMapPlayer {
  readonly player: AreaPlayer
  readonly at: AreaPoint
}

/** Key of a way that a page on what WASD Engine itself does lists in place of add-ons; its name is the copy `areas.<key>`. */
export type AreaWayKey =
  | 'multiplayer.hosted' | 'multiplayer.dedicated' | 'voice.proximity' | 'voice.team' | 'sharing.apps' | 'sharing.web'
  | 'sharing.link'

/** The icon beside a way; `range` is a dot inside the dashed circle that the Voice chat map draws around a voice. */
export type AreaWayIcon = 'users' | 'server' | 'range' | 'download' | 'globe' | 'link'

/** What a way costs, where its page says: its copy is `areas.price.<price>`. */
export type AreaWayPrice = 'free' | 'monthly'

/** A way that a game goes online or reaches its players: its icon, its price if the page names one, and its copy. */
export interface AreaWay {
  readonly key: AreaWayKey
  readonly icon: AreaWayIcon
  readonly price?: AreaWayPrice
}

/**
 * The page on playing a game together online. Its frame shows one moment of one game on three players' screens, the
 * first the host's, with the code of the host's lobby, which the other two joined.
 */
export interface PlayersArea {
  readonly kind: 'players'
  readonly key: 'multiplayer'
  readonly views: readonly [AreaView, ...AreaView[]]
  /** A lobby code as WASD Engine makes them: six characters of A to Z and 2 to 9, without I and O. */
  readonly lobby: string
  readonly ways: readonly AreaWay[]
}

/**
 * The page on voice chat. Its frame is a map, without text, of a street at night seen from above, where one player
 * talks: their voice reaches the players within the circle the map draws around them, quieter toward its edge, and a
 * teammate across the map over the team link the map draws to them.
 */
export interface VoiceArea {
  readonly kind: 'voice'
  readonly key: 'voice'
  /** The 16:9 map. */
  readonly picture: string
  /** The player who talks, at the circle's center. */
  readonly talker: AreaMapPlayer
  /** The player within the circle, who hears the talker because they are near. */
  readonly near: AreaMapPlayer
  /** The teammate outside the circle, who hears the talker over the team link. */
  readonly teammate: AreaMapPlayer
  /** The circle's radius, in the picture's pixels. */
  readonly range: number
  /** Where the map draws what the ways' names label: a point on the circle's edge, and the team link's highest point. */
  readonly labels: { readonly proximity: AreaPoint; readonly team: AreaPoint }
  /** The key held to talk, which no language translates: the multiplayer add-on's default. */
  readonly talkKey: string
  readonly ways: readonly AreaWay[]
}

/**
 * The page on exporting and sharing a game. Its frame shows the game's page at WASD Engine's site in a browser, which
 * plays the game and offers its downloads, beside the Share card, whose private link reaches three friends and whose
 * other way lists the game on Explore.
 */
export interface ShareArea {
  readonly kind: 'share'
  readonly key: 'sharing'
  /** A 16:10 still of the game. */
  readonly picture: string
  /** The game's title, which no language translates. */
  readonly game: string
  /** The page's address without its scheme, a private game's as the site makes them: its title, then 12 random characters. */
  readonly link: string
  /** The platforms whose builds the page offers, by their names, which no language translates. */
  readonly downloads: readonly string[]
  readonly friends: readonly AreaPlayer[]
  readonly ways: readonly AreaWay[]
}

/** A page on what WASD Engine itself does for a game, which Your games shows before the parts and the introduction after them. */
export type ServiceArea = PlayersArea | VoiceArea | ShareArea

/** A page of the introduction or a slide of Your games: a part of a game, or a page on what WASD Engine itself does. */
export type ShowcaseArea = ServiceArea | Area

function sound(key: AreaSoundKey, without: string, withClip: string, waveWithout: string, waveWith: string): AreaSound {
  return { key, clips: { without, with: withClip }, waves: { without: waveWithout, with: waveWith } }
}

/** The parts, in the order of the pages; there is at least one. */
export const AREAS: readonly [Area, ...Area[]] = [
  {
    kind: 'compare',
    key: 'environments',
    pictures: { without: environmentsWithout, with: environmentsWith },
    addons: [
      'lite-terrain', 'wasd-water', 'wasd-weather', 'wasd-look', 'wasd-light', 'wasd-materials', 'sky3d',
      'simple-grass-textured', 'protonscatter', 'sapling-tree-gen', 'wasd-decals', 'mirror3d', 'wasd-bake-blender',
      'ant-landscape', 'road-generator', 'simple-dungeons', 'gaea', 'better-terrain', 'smartshape2d', 'ldtk-importer',
      'yati',
    ],
    tools: [],
  },
  {
    kind: 'compare',
    key: 'characters',
    pictures: { without: charactersWithout, with: charactersWith },
    addons: [
      'mpfb', 'rigify', 'universal-animation-library', 'universal-animation-library-2', 'wasd-character', 'wasd-face',
      'wasd-crowd', 'sofluffy', 'vrm', 'importality',
    ],
    tools: [],
  },
  {
    kind: 'compare',
    key: 'physics',
    pictures: { without: physicsWithout, with: physicsWith },
    addons: [
      'easy-vehicle-physics', 'active-ragdoll', 'drop-in-ragdoll', 'voronoi-shatter', 'wasd-cloth', 'wasd-cloth-blender',
      'extra-import-hints',
    ],
    tools: [],
  },
  {
    kind: 'callouts',
    key: 'gameplay',
    picture: gameplay,
    // Each note was made to happen in the scene: the guard chases the thief once he steps into the view cone, and
    // buying from the merchant takes the price from the gold.
    callouts: [
      { key: 'quests', x: 2.6, y: 22.5, addons: ['godot-state-charts'] },
      { key: 'people', x: 27, y: 46, addons: ['beehave'] },
      { key: 'items', x: 76.5, y: 60, addons: ['gloot'] },
      { key: 'conversations', x: 74.5, y: 77.5, addons: ['dialogue-manager'] },
    ],
    addons: [
      'beehave', 'godot-state-charts', 'dialogue-manager', 'gloot', 'starter-kit-3d-platformer', 'starter-kit-fps',
      'starter-kit-racing', 'gut', 'gdunit4',
    ],
    tools: [],
  },
  {
    kind: 'compare',
    key: 'interface',
    pictures: { without: interfaceWithout, with: interfaceWith },
    addons: [
      'wasd-ui', 'wasd-fx', 'phantom-camera', 'shaker', 'trail-renderer', 'wasd-post', 'controller-icons',
      'maaacks-menus-template', 'wasd-loading',
    ],
    tools: [],
  },
  {
    kind: 'listen',
    key: 'audio',
    backdrop: audioBackdrop,
    sounds: [
      sound('voice', voiceWithout, voiceWith, voiceWaveWithout, voiceWaveWith),
      sound('effects', effectsWithout, effectsWith, effectsWaveWithout, effectsWaveWith),
      sound('music', musicWithout, musicWith, musicWaveWithout, musicWaveWith),
      sound('scene', sceneWithout, sceneWith, sceneWaveWithout, sceneWaveWith),
    ],
    addons: [],
    tools: [
      { slug: 'elevenlabs', name: 'ElevenLabs', homepage: 'https://elevenlabs.io', logo: elevenLabsLogo },
      { slug: 'supercollider', name: 'SuperCollider', homepage: 'https://supercollider.github.io', logo: superColliderLogo },
    ],
  },
]

/**
 * The pictures of a page's frame, which the introduction loads ahead of showing the page.
 * @param area - the part, or a page on what WASD Engine itself does.
 * @returns the URLs of its pictures.
 */
export function areaPictures(area: ShowcaseArea): readonly string[] {
  switch (area.kind) {
    case 'compare': return [area.pictures.without, area.pictures.with]
    case 'callouts': return [area.picture]
    case 'listen': return [area.backdrop]
    case 'players': return area.views.map(view => view.picture)
    case 'voice':
    case 'share': return [area.picture]
    default: return assertNever(area, 'ShowcaseArea.kind')
  }
}

const MAYA: AreaPlayer = { key: 'maya', name: 'Maya' }
const LEO: AreaPlayer = { key: 'leo', name: 'Leo' }
const SAM: AreaPlayer = { key: 'sam', name: 'Sam' }

/** Playing together online: the host's lobby or WASD Engine's dedicated server. */
const MULTIPLAYER: PlayersArea = {
  kind: 'players',
  key: 'multiplayer',
  views: [
    { player: MAYA, picture: multiplayerMaya },
    { player: LEO, picture: multiplayerLeo },
    { player: SAM, picture: multiplayerSam },
  ],
  lobby: 'K7QM2X',
  ways: [
    { key: 'multiplayer.hosted', icon: 'users', price: 'free' },
    { key: 'multiplayer.dedicated', icon: 'server', price: 'monthly' },
  ],
}

/** Voice chat: Leo talks, and Maya hears Leo nearby, and Sam, Leo's teammate across the map, over the team link. */
const VOICE: VoiceArea = {
  kind: 'voice',
  key: 'voice',
  picture: voiceMap,
  talker: { player: LEO, at: { x: 560, y: 500 } },
  near: { player: MAYA, at: { x: 742, y: 444 } },
  teammate: { player: SAM, at: { x: 1352, y: 524 } },
  range: 250,
  labels: { proximity: { x: 435, y: 717 }, team: { x: 931, y: 196 } },
  talkKey: 'V',
  ways: [
    { key: 'voice.proximity', icon: 'range' },
    { key: 'voice.team', icon: 'users' },
  ],
}

/** Exporting and sharing: Little Shrine, a game made with WASD Engine, on its page with a private link. */
const SHARING: ShareArea = {
  kind: 'share',
  key: 'sharing',
  picture: sharingGame,
  game: 'Little Shrine',
  link: 'wasdengine.com/games/little-shrine-7hq2xm4kp9ta',
  downloads: ['Windows', 'macOS'],
  friends: [MAYA, LEO, SAM],
  ways: [
    { key: 'sharing.apps', icon: 'download' },
    { key: 'sharing.web', icon: 'globe' },
    { key: 'sharing.link', icon: 'link' },
  ],
}

/** The introduction's page on exporting and sharing, which lists the apps and the web version but not the share link. */
const SHARING_INTRODUCTION: ShareArea = { ...SHARING, ways: SHARING.ways.filter(way => way.key !== 'sharing.link') }

/** The pages of the Desktop introduction, in order: the parts of a game, then playing together online and sharing. */
export const INTRODUCTION_AREAS: readonly [ShowcaseArea, ...ShowcaseArea[]] = [...AREAS, MULTIPLAYER, SHARING_INTRODUCTION]

/** The slides of Your games, in order: playing together online, voice chat, and sharing, then the parts of a game. */
export const SHOWCASE_AREAS: readonly [ShowcaseArea, ...ShowcaseArea[]] = [MULTIPLAYER, VOICE, SHARING, ...AREAS]

/** How many add-ons the pages list: the whole catalog, as each add-on belongs to one part. */
export const AREA_ADDON_COUNT = AREAS.reduce((count, area) => count + area.addons.length, 0)

/**
 * The prompts that each part's slide in Your games offers for the user's agent, as the last segment of their copy's
 * keys, `areas.<key>.prompt1` and so on.
 */
export const AREA_PROMPTS = ['prompt1', 'prompt2', 'prompt3'] as const
