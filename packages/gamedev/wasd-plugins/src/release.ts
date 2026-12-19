/**
 * Releases: a Godot project's Windows and macOS builds, uploaded to the WASD Engine site the app is signed in to as the
 * downloads of the next numbered version (1, 2, 3, ...) of the project's game, whose share page offers them through the
 * WASD Engine app, lists earlier versions, and holds comments. The site offers each download once its malware scan
 * passes it, and its answer names where the build stands in that scan. Both builds go to
 * `.wasdengine/desktop/<platform>/` and are exported before anything reaches the site, so a failed build publishes
 * nothing. A release that asks for the Web build also exports it into `.wasdengine/web/`, which Godot does not import
 * because the folder is hidden, checks it in a browser, and uploads it as the version, which the share page then also
 * plays in browsers, with the desktop builds as its downloads; without it, the Windows build goes up as the version and
 * the macOS build as its second download. A game is public, on the site's Explore page, or private, reachable only
 * through its link; a release may change that, and the site applies the change as the version goes live. Calls go to
 * the site's games API (`/api/v1/games`) through `site-client.ts`. A project remembers each account's game per site in
 * its game link file (`game-link.ts`), so later releases add versions to the same game; when the site no longer has
 * that game, the release creates a new one, and a release from a folder that shares its game with another folder on
 * this computer asks first (`folders.ts`).
 *
 * A release also uploads the game's preview, the still and the animated GIF that Explore and the share link show: the
 * files the release names, else the project's recorded preview (`.wasdengine/preview/`). The account's entry in the
 * link file keeps the SHA-256 of the files the project last uploaded for its game, so a later release uploads a
 * preview again only when it changed or the site lost it. A game without a GIF on the site, released from a project
 * with none to upload, gets one recorded from its game first, when the release can run it. Last, the release uploads
 * what the game was made with (`credits.ts`), which the game's page and Explore credit with their logos.
 *
 * A project set up for multiplayer (`res://wasd_multiplayer.cfg`) gets its game's id and the site's origins written
 * into that file before the export once the project is linked, and after its first release, so builds know their game
 * and their site where no URL names them. Before the export, a project's WASD Multiplayer add-on older than this WASD
 * Engine's becomes this one, unless the game changed the add-on's own code or the add-on's folder leads outside the
 * project, and the result says which happened ({@link addonNote}), as does the failure of a later step after an
 * update. A player-hosted game, or one with voice chat, whose project lacks the native extensions that its desktop
 * builds need for online play and voice chat gets them before the export ({@link addLackedExtensions}); a
 * player-hosted game that cannot get them releases nothing without its Web build, the only build of it that players
 * could play online.
 * The upload names the project's mode and the version of the add-on its builds carry. In `dedicated` mode, the
 * release then exports the Linux dedicated server build into `.wasdengine/server/`, zips `server.x86_64` with any
 * GDExtension libraries the export wrote next to it, and stores it on the site with the new version's number, which
 * updates the game's servers; a server build that fails leaves the version released and becomes a warning.
 * @module @deepseek-ai/dsh-wasd-plugins/src/release
 */
import { randomUUID } from 'node:crypto'
import { readFile, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { GodotDesktopExport, GodotDesktopPlatform, GodotServerExport, GodotWebCheck, GodotWebExport } from '@deepseek-ai/dsh-godot'
import { z } from 'zod'
import { creditNames, type GameCredits } from './credits.ts'
import { folderOf, type ReleaseFolders } from './folders.ts'
import {
  accountCandidates, accountGame, copyQuestion, DamagedLinkFile, LINK_FILE, linksTo, projectName, readLinks, rememberGame, siteGames,
  Visibility, type AccountGame, type LinkFile,
} from './game-link.ts'
import { MultiplayerApi } from './multiplayer-api.ts'
import {
  keptVoiceNote, multiplayerAddonVersion, readMultiplayerConfig, updateMultiplayerAddon, writeMultiplayerConfig, type AddonUpdate,
  type MultiplayerConfig, type VoiceMode,
} from './multiplayer-project.ts'
import { addLackedExtensions, lackedExtensionsNote, NATIVE_DIR, type NativeExtensionsFinder } from './native-extensions.ts'
import { fileDigest, savedPreview, type PreviewFiles } from './preview.ts'
import { STATE_DIR } from './state.ts'
import type { WasdDownload, WasdMultiplayerMode, WasdRelease, WasdServerBuild, WasdVisibility } from './types.ts'
import { SiteClient, type SiteAccess } from './site-client.ts'
import { formatWebCheck } from './web-check-text.ts'
import { writeZip } from './zip.ts'

export { STATE_DIR }

/** The Web build's folder inside {@link STATE_DIR}. */
export const WEB_BUILD_DIR = 'web'

/** The Web check's screenshot inside {@link STATE_DIR}, beside the Web build's folder, so the build's files stay as exported. */
export const WEB_CHECK_SCREENSHOT = 'web-check.jpg'

/** The desktop builds' folder inside {@link STATE_DIR}, which holds one folder per platform. */
export const DESKTOP_BUILD_DIR = 'desktop'

/** The dedicated server build's folder inside {@link STATE_DIR}. */
export const SERVER_BUILD_DIR = 'server'

/** The desktop platforms a release or an export builds for, in the order they build. */
export const DESKTOP_PLATFORMS: readonly GodotDesktopPlatform[] = ['windows', 'macos']

/** The desktop platforms' names as results write them. */
export const PLATFORM_NAMES: Readonly<Record<GodotDesktopPlatform, string>> = { windows: 'Windows', macos: 'macOS' }

/** Longest release notes the site keeps; they travel in the upload's query string. */
export const MAX_NOTES = 1000

/** Longest game title the site keeps. */
export const MAX_TITLE = 80

/** Longest game description the site keeps. */
export const MAX_DESCRIPTION = 2000

/** The format characters the site keeps in a description: the zero-width joiner and non-joiner, and flags' tag characters. */
const KEPT_FORMAT = /[\u200c\u200d\u{E0020}-\u{E007F}]/u

/**
 * The control, format, surrogate, and private-use characters, which the site drops from a description but for
 * {@link KEPT_FORMAT}, line breaks, and tabs. Unassigned code points stay, on the site too: its Unicode version may be
 * older or newer than this WASD Engine's, and a newer one assigns some of them, such as new emoji.
 */
const DROPPED = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u

/**
 * Whether a code point is a noncharacter, which the site drops from a description: U+FDD0 to U+FDEF, and the last two
 * code points of every plane.
 * @param char - one code point.
 * @returns true for a noncharacter.
 */
function isNoncharacter(char: string): boolean {
  const code = char.codePointAt(0) as number
  return (code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe
}

/**
 * A description as the site stores it: NFC, line breaks as LF, tabs as spaces, no other control, format, surrogate, or
 * private-use character but those {@link KEPT_FORMAT} names, no noncharacter, no spaces at line ends, at most one blank
 * line in a row, trimmed. A release compares the site's copy with this, so it sends a description only when it changed.
 * @param text - the description as given.
 * @returns the description as the site keeps it.
 */
export function siteDescription(text: string): string {
  const kept = Array.from(text.normalize('NFC').replace(/\r\n?/gu, '\n'))
    .filter(char => char === '\n' || char === '\t' || ((!DROPPED.test(char) || KEPT_FORMAT.test(char)) && !isNoncharacter(char)))
    .map(char => char === '\t' ? ' ' : char)
    .join('')
  return kept.split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/gu, '\n\n').trim()
}

/** What a release's result says of a game the site describes with nothing. */
export const NO_DESCRIPTION_NOTE = 'The game has no description, so its page, Explore, and search engines say little about it. Pass description with the next release: two to four sentences on what kind of game it is, its goal, and how to play it.'

/** Image types the site takes as a game's picture, by file extension. */
const IMAGE_TYPES: Readonly<Record<string, string>> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

/** A release that could not finish; the message says what the user or the agent can do. */
export class ReleaseError extends Error {
  override name = 'ReleaseError'
}

/**
 * A release that its Web check stopped before anything reached the site, because players could not play the build in a
 * browser ({@link GodotWebCheck.problems}). Its message holds the check's report, the export's notes, and what to do.
 */
export class WebCheckRefusal extends ReleaseError {
  override name = 'WebCheckRefusal'

  /**
   * @param check - the check, with at least one problem.
   * @param notes - the Web export's notes and warnings.
   */
  constructor(readonly check: GodotWebCheck, notes: readonly string[]) {
    super([
      'Nothing was released: the Web check found problems that stop a release, so players could not play this build in a browser.',
      formatWebCheck(check),
      ...notes.length === 0 ? [] : ['Export notes:', ...notes.map(note => `- ${note}`)],
      'Tell the user what the check found. Change the game only when they ask you to; when they ask to publish this build as it is, call wasd_release_game again with check set to false.',
    ].join('\n'))
  }
}

const GameJson = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  // Absent from sites that keep no description of a game.
  description: z.string().optional(),
  url: z.string(),
  latest_version: z.number().int(),
  cover_url: z.string().nullish(),
  gif_url: z.string().nullish(),
  // Absent from sites that play no animation of their own; a site drops a game's animation when its GIF changes.
  webp_url: z.string().nullish(),
  // Absent from sites that keep every game public.
  visibility: Visibility.optional(),
})
type GameJson = z.infer<typeof GameJson>
const StoredDownload = z.object({
  platform: z.enum(['windows', 'macos']),
  version: z.number().int(),
  url: z.string(),
  bytes: z.number().int(),
  // Sites that offer a download as soon as they store it name no status: such a download is clean.
  status: z.enum(['pending', 'clean', 'flagged', 'failed']).default('clean'),
})
const ReleaseJson = z.object({
  game: GameJson,
  // A version without a Web build has no page that starts it.
  release: z.object({ version: z.number().int(), url: z.string(), play_url: z.string().nullish(), total_bytes: z.number().int() }),
})
/** The answer to a version that a desktop build creates, with that build as its first download. */
const DesktopReleaseJson = ReleaseJson.extend({ download: StoredDownload })
const DownloadJson = z.object({ game: GameJson, download: StoredDownload })

/**
 * What creates a version on the site: its Web build, zipped, or, for a version without one, its first desktop build,
 * which the site stores as the version's download of that platform.
 */
type ReleaseBody =
  | { readonly kind: 'web'; readonly archive: string }
  | { readonly kind: 'desktop'; readonly build: GodotDesktopExport }

/** The site's answer to a new version, with the download its desktop build became, for a version without a Web build. */
type ReleaseAnswer = z.infer<typeof ReleaseJson> & { readonly download?: z.infer<typeof StoredDownload> }

/** The site's games API as one release calls it. */
class SiteApi {
  private readonly site: SiteClient

  constructor(access: SiteAccess, fetchUrl: typeof fetch, signal: AbortSignal) {
    this.site = new SiteClient(access, fetchUrl, signal, { error: message => new ReleaseError(message), again: 'release again' })
  }

  async game(id: string): Promise<GameJson | undefined> {
    const response = await this.site.call('GET', `/api/v1/games/${encodeURIComponent(id)}`)
    if (response.status === 404) {
      await response.body?.cancel()
      return undefined
    }
    return (await this.site.json(response, z.object({ game: GameJson }), 'read the game')).game
  }

  async create(title: string, visibility: WasdVisibility, description: string | undefined): Promise<GameJson> {
    const body = { title, visibility, ...description === undefined ? {} : { description } }
    const response = await this.site.call('POST', '/api/v1/games', { data: JSON.stringify(body), type: 'application/json' })
    return (await this.site.json(response, z.object({ game: GameJson }), 'create the game')).game
  }

  async update(id: string, changes: GameChanges): Promise<GameJson> {
    const response = await this.site.call('PATCH', `/api/v1/games/${encodeURIComponent(id)}`, { data: JSON.stringify(changes), type: 'application/json' })
    return (await this.site.json(response, z.object({ game: GameJson }), 'update the game')).game
  }

  async release(
    id: string, body: ReleaseBody, notes: string, visibility: WasdVisibility | undefined, multiplayer: WasdMultiplayerMode | undefined,
    addon: string | undefined, voice: VoiceMode | undefined,
  ): Promise<ReleaseAnswer | undefined> {
    const params = new URLSearchParams({
      // A desktop build in place of a Web build names its platform, so the site stores it as the version's download.
      ...body.kind === 'desktop' ? { platform: body.build.platform } : {},
      ...notes === '' ? {} : { notes },
      ...visibility === undefined ? {} : { visibility },
      // An online version plays on the site only while it is the latest, which the site learns here, and its builds
      // sign players in as the WASD Multiplayer add-on they carry does. A version with voice chat gets the microphone
      // on its game page.
      ...multiplayer === undefined
        ? {}
        : { multiplayer, ...addon === undefined ? {} : { multiplayer_addon: addon }, ...voice === undefined ? {} : { voice } },
    })
    const query = params.size === 0 ? '' : `?${params.toString()}`
    const file = body.kind === 'web' ? body.archive : join(body.build.outputDir, body.build.entry)
    const response = await this.site.call('POST', `/api/v1/games/${encodeURIComponent(id)}/releases${query}`, { file, type: 'application/zip' })
    if (response.status === 404) {
      await response.body?.cancel()
      return undefined
    }
    return body.kind === 'web'
      ? await this.site.json(response, ReleaseJson, 'store the release')
      : await this.site.json(response, DesktopReleaseJson, 'store the release')
  }

  async cover(id: string, image: string): Promise<GameJson> {
    const type = IMAGE_TYPES[extname(image).toLowerCase()] as string
    const response = await this.site.call('PUT', `/api/v1/games/${encodeURIComponent(id)}/cover`, { file: image, type })
    return (await this.site.json(response, z.object({ game: GameJson }), 'store the preview image')).game
  }

  async gif(id: string, gif: string): Promise<GameJson> {
    const response = await this.site.call('PUT', `/api/v1/games/${encodeURIComponent(id)}/gif`, { file: gif, type: 'image/gif' })
    return (await this.site.json(response, z.object({ game: GameJson }), 'store the preview GIF')).game
  }

  async webp(id: string, webp: string): Promise<GameJson> {
    const response = await this.site.call('PUT', `/api/v1/games/${encodeURIComponent(id)}/webp`, { file: webp, type: 'image/webp' })
    return (await this.site.json(response, z.object({ game: GameJson }), 'store the preview animation')).game
  }

  async credits(id: string, credits: GameCredits): Promise<void> {
    const response = await this.site.call('PUT', `/api/v1/games/${encodeURIComponent(id)}/credits`, { data: JSON.stringify(credits), type: 'application/json' })
    await this.site.json(response, z.object({ game: GameJson }), 'store what the game was made with')
  }

  async download(id: string, version: number, platform: GodotDesktopPlatform, file: string): Promise<z.infer<typeof DownloadJson>> {
    const path = `/api/v1/games/${encodeURIComponent(id)}/releases/${version}/downloads/${platform}`
    const response = await this.site.call('PUT', path, { file, type: 'application/zip' })
    return await this.site.json(response, DownloadJson, `store the ${PLATFORM_NAMES[platform]} download`)
  }
}

/**
 * The project's link file as a release reads it. A damaged one ({@link DamagedLinkFile}) holds the only record of the
 * project's games and their visibility, so it stops the release, unless the release makes a new game of a visibility
 * it names, which needs neither, and {@link rememberGame} then moves the damaged file aside.
 * @param request - the release.
 * @returns the link file; an empty one for a new game in place of a damaged file.
 * @throws {ReleaseError} for a damaged link file, before anything changed.
 */
async function releaseLinks(request: ReleaseRequest): Promise<LinkFile> {
  try {
    return await readLinks(request.projectDir)
  } catch (error) {
    if (!(error instanceof DamagedLinkFile)) throw error
    if (request.newGame === true && request.visibility !== undefined) return { format: 1, games: {} }
    throw new ReleaseError(`Nothing was released. ${error.message} Ask the user to repair it, or whether to release this project as a new game instead: then call wasd_release_game again with new_game true and the visibility the user chose, and the damaged file stays beside the new link as ${LINK_FILE}.damaged-<time>.`, { cause: error })
  }
}

/**
 * The game the signed-in account released a project to, as the site has it. The site answers only for the account's
 * own games, so the first linked game it answers for is the account's.
 */
async function ownedGame(api: SiteApi, games: readonly AccountGame[], account: string | undefined): Promise<GameJson | undefined> {
  for (const linked of accountCandidates(games, account)) {
    const game = await api.game(linked.id)
    if (game !== undefined) return game
  }
  return undefined
}

/** The title and description a release gives an existing game, each only when it differs from the site's. */
interface GameChanges {
  readonly title?: string
  readonly description?: string
}

/** What a release reads and changes. */
export interface ReleaseRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** Release notes for the game page; at most {@link MAX_NOTES} characters. */
  readonly notes?: string
  /** Title for a new game, or a new title for the existing one; at most {@link MAX_TITLE} characters. */
  readonly title?: string
  /**
   * What the game is, for its page, Explore, and search engines; at most {@link MAX_DESCRIPTION} characters. Undefined
   * keeps the game's description.
   */
  readonly description?: string
  /** Absolute path of a PNG, JPEG, or WebP picture of the game. Default: the still of the project's recorded preview. */
  readonly previewImage?: string
  /** Absolute path of an animated GIF of the game. Default: the GIF of the project's recorded preview. */
  readonly previewGif?: string
  /**
   * `true` releases the build as version 1 of a new game, which the project releases to from then on; `false` adds it
   * to the account's game the project released to before, also when another folder on this computer releases that
   * game, as a copy does. Undefined adds it to that game, but refuses such a folder with {@link copyQuestion}, so the
   * user decides. While the project's link file is damaged, only `true` with a {@link visibility} releases.
   */
  readonly newGame?: boolean
  /**
   * Who can find the game from this version on: `public` lists it on the site's Explore page, `private` keeps it off
   * Explore, reachable through its link. Undefined keeps the game's visibility; a new game is then public.
   */
  readonly visibility?: WasdVisibility
  /**
   * `true` also exports the Web build, checks it, and uploads it as the version, so the share page plays the version in
   * browsers too. Default: `false`: the version is its Windows and macOS downloads, which every release builds.
   */
  readonly web?: boolean
  /**
   * `false` releases the Web build without its Web check. Default: the check runs while the desktop builds export, and a
   * check that finds problems that stop a release ({@link WebCheckRefusal}) stops it before anything reaches the site.
   * A release without a Web build checks nothing.
   */
  readonly check?: boolean
}

/** What a release needs from its Host. */
export interface ReleaseDependencies {
  /** @returns the signed-in site, or undefined while the app is signed out. */
  readonly access: () => Promise<SiteAccess | undefined>
  /**
   * Export the project for the Web, for a release that asks for the Web build.
   * @param projectDir - absolute project folder.
   * @param outputDir - absolute folder the export fills.
   * @param signal - cancellation.
   * @returns the exported files.
   */
  readonly exportWeb: (projectDir: string, outputDir: string, signal: AbortSignal) => Promise<GodotWebExport>
  /**
   * Export the project for one desktop platform.
   * @param projectDir - absolute project folder.
   * @param platform - the platform.
   * @param outputDir - absolute folder the export fills with the build's ZIP file.
   * @param signal - cancellation.
   * @returns the exported ZIP file.
   */
  readonly exportDesktop: (
    projectDir: string, platform: GodotDesktopPlatform, outputDir: string, signal: AbortSignal,
  ) => Promise<GodotDesktopExport>
  /**
   * Export the project as a Linux dedicated server, for projects in the `dedicated` multiplayer mode; absent, such
   * releases store no server build and say so in a warning.
   * @param projectDir - absolute project folder.
   * @param outputDir - absolute folder the export fills.
   * @param signal - cancellation.
   * @returns the server executable.
   */
  readonly exportServer?: (projectDir: string, outputDir: string, signal: AbortSignal) => Promise<GodotServerExport>
  /**
   * Check a Web build in a browser; absent where Web checks are off.
   * @param outputDir - absolute folder of the Web build.
   * @param signal - cancellation.
   * @returns what the check saw.
   */
  readonly checkWeb?: (outputDir: string, signal: AbortSignal) => Promise<GodotWebCheck>
  /** HTTP client of the site calls. */
  readonly fetch: typeof fetch
  /** Which folders on this computer released each game. */
  readonly folders: ReleaseFolders
  /** Absolute folder for the temporary upload archive. */
  readonly tempDir: string
  /**
   * Record a preview of the project's game, without input, and save it in the project's preview folder; absent where
   * the release cannot run the game.
   * @param projectDir - absolute project folder.
   * @param signal - cancellation.
   * @returns the saved files.
   */
  readonly recordPreview?: (projectDir: string, signal: AbortSignal) => Promise<Required<PreviewFiles>>
  /**
   * Collect what the game was made with, which the release uploads after the build; absent, the release credits
   * nothing.
   * @param projectDir - absolute project folder.
   * @returns the models, tools, and add-ons.
   */
  readonly credits?: (projectDir: string) => Promise<GameCredits>
  /**
   * Absolute folder of the WASD Multiplayer add-on that this WASD Engine ships, which a release puts in place of a
   * project's older, unchanged copy ({@link updateMultiplayerAddon}); absent, releases leave the copy as it is.
   */
  readonly addonSource?: string
  /**
   * Finds this WASD Engine's native extensions, which a release adds to a multiplayer project that lacks the ones its
   * desktop builds need ({@link addLackedExtensions}); absent, releases leave the project's extensions as they are.
   */
  readonly nativeExtensions?: NativeExtensionsFinder
}

/**
 * What a release's result says of the project's WASD Multiplayer add-on, once the release updated it, or found it older
 * and changed by the game or behind a folder leading outside the project, and what the release's failure says after an
 * update.
 * @param update - what the release did.
 * @returns the note.
 */
export function addonNote(update: AddonUpdate): string {
  switch (update.outcome) {
    case 'updated': {
      const was = update.from === undefined ? 'named no version' : `was ${update.from}`
      const kept = update.kept.length === 0 ? '' : ` The add-on files the game changed or added stayed as they were: ${update.kept.join(', ')}.`
      const voice = update.keptVoice === undefined ? '' : ` ${keptVoiceNote(update.keptVoice, 'the release')}`
      return `This project's WASD Multiplayer add-on ${was}; the release updated it to ${update.to} before the export.${kept}${voice}`
    }
    case 'changed': {
      const is = update.from === undefined ? 'names no version' : `is ${update.from}`
      return `This project's WASD Multiplayer add-on ${is}, older than WASD Engine's ${update.to}, and the game changed the add-on's own code (${update.changed.join(', ')}), so the release built the game with it as it is. Ask the user whether to call wasd_multiplayer_setup, which replaces the add-on's own files with ${update.to}'s, first keeping the ones the game changed in a backup folder that its result names, and keeps the files the game added and the example files it changed; then apply the game's changes again from that backup where ${update.to} still needs them.`
    }
    case 'linked': {
      const copy = update.from === undefined ? 'the WASD Multiplayer add-on there, which names no version,' : `the WASD Multiplayer add-on ${update.from} there`
      return `This project's ${update.folder} leads outside the project, to ${update.target}, so the release built the game with ${copy} as it is: updating it to WASD Engine's ${update.to} would change it for every project that links there. Ask the user whether to make ${update.folder} a folder of the project with its own copy of those files, so that releases can update the add-on.`
    }
    default:
      return assertNever(update)
  }
}

/**
 * Mark a case of a closed union that no switch case matched.
 * @param value - the value, which its type rules out.
 * @returns never: it throws.
 */
function assertNever(value: never): never {
  throw new Error(`unexpected value ${JSON.stringify(value)}`)
}

/** The add-on versions the site takes with an online release: `major.minor.patch`. */
const SITE_ADDON_VERSION = /^\d+\.\d+\.\d+$/u

/** The longest add-on version the site takes with an online release. */
const MAX_ADDON_VERSION = 16

/**
 * The version of a multiplayer project's WASD Multiplayer add-on that its release names to the site, which keeps
 * sending players of a version whose add-on cannot sign them in on every hostname of the site to one that can.
 * @param projectDir - absolute project folder.
 * @returns the version the add-on's `plugin.cfg` names, or undefined when the project has no add-on or it names no
 *   `major.minor.patch` of at most {@link MAX_ADDON_VERSION} characters.
 */
async function siteAddonVersion(projectDir: string): Promise<string | undefined> {
  const version = await multiplayerAddonVersion(projectDir)
  return version !== undefined && version.length <= MAX_ADDON_VERSION && SITE_ADDON_VERSION.test(version) ? version : undefined
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    // A missing or unreadable path is no file to upload.
    return false
  }
}

/** The preview digests a project last uploaded for a game. */
type PreviewDigests = Pick<AccountGame, 'image' | 'gif' | 'webp'>

/** What a release uploads of its preview. */
interface PreviewUpload extends PreviewDigests {
  /** The game afterwards. */
  readonly game: GameJson
}

/**
 * Upload the preview files that the game lacks or that changed since the project last uploaded them. A failed upload
 * becomes a warning, because the version is released already. The animation goes up after the GIF, because the site
 * drops a game's animation when its GIF changes, and not at all when the GIF failed, which would leave the two
 * showing different recordings.
 * @param api - the site.
 * @param game - the released game.
 * @param files - the preview files.
 * @param uploaded - the digests the project last uploaded for this game.
 * @param warnings - collects failures.
 * @param signal - cancellation.
 * @returns the game afterwards and the digests of its preview.
 */
async function uploadPreview(
  api: SiteApi, game: GameJson, files: PreviewFiles, uploaded: PreviewDigests, warnings: string[], signal: AbortSignal,
): Promise<PreviewUpload> {
  let current = game
  const digests = { image: uploaded.image, gif: uploaded.gif, webp: uploaded.webp }
  const parts = [
    { kind: 'image', file: files.image, stored: () => current.cover_url, put: (path: string) => api.cover(current.id, path), what: 'preview image' },
    { kind: 'gif', file: files.gif, stored: () => current.gif_url, put: (path: string) => api.gif(current.id, path), what: 'preview GIF' },
    { kind: 'webp', file: files.webp, stored: () => current.webp_url, put: (path: string) => api.webp(current.id, path), what: 'preview animation' },
  ] as const
  let gifFailed = false
  for (const part of parts) {
    if (part.file === undefined || (part.kind === 'webp' && gifFailed)) continue
    try {
      const digest = await fileDigest(part.file, signal)
      if (digest === digests[part.kind] && (part.stored() ?? null) !== null) continue
      current = await part.put(part.file)
      digests[part.kind] = digest
    } catch (error) {
      signal.throwIfAborted()
      gifFailed ||= part.kind === 'gif'
      warnings.push(`The version is released, but its ${part.what} was not stored: ${(error as Error).message}`)
    }
  }
  return { game: current, ...digests }
}

/**
 * Upload what a released game was made with, which replaces what the game's page credited before.
 * @param api - the site.
 * @param id - the game.
 * @param collected - the credits, once collected.
 * @param warnings - collects failures.
 * @param signal - cancellation.
 * @returns the credits the site stored, or undefined when collecting or storing them failed.
 */
async function uploadCredits(
  api: SiteApi, id: string, collected: Promise<GameCredits>, warnings: string[], signal: AbortSignal,
): Promise<GameCredits | undefined> {
  try {
    const credits = await collected
    await api.credits(id, credits)
    return credits
  } catch (error) {
    signal.throwIfAborted()
    warnings.push(`The version is released, but what the game was made with was not stored: ${(error as Error).message}`)
    return undefined
  }
}

/**
 * Upload desktop builds as downloads of a released version. A failed upload becomes a warning, because the version is
 * released already.
 * @param api - the site.
 * @param game - the released game.
 * @param version - the released version.
 * @param builds - the builds, in platform order.
 * @param warnings - collects failures.
 * @param signal - cancellation.
 * @returns the stored downloads with their scan status.
 */
async function uploadDownloads(
  api: SiteApi, game: GameJson, version: number, builds: readonly GodotDesktopExport[], warnings: string[], signal: AbortSignal,
): Promise<WasdDownload[]> {
  const stored: WasdDownload[] = []
  for (const build of builds) {
    try {
      const { download } = await api.download(game.id, version, build.platform, join(build.outputDir, build.entry))
      stored.push({ platform: download.platform, url: download.url, bytes: download.bytes, status: download.status })
    } catch (error) {
      signal.throwIfAborted()
      warnings.push(`The version is released, but its ${PLATFORM_NAMES[build.platform]} download was not stored: ${(error as Error).message}`)
    }
  }
  return stored
}

/**
 * The refusal of a private release on a site that keeps every game public, before anything is uploaded.
 * @param game - the game the release would go to, as the site answered.
 * @param visibility - the requested visibility.
 * @throws {ReleaseError} when the release asks for a private game and the site's answer names no visibility.
 */
function requireVisibility(game: GameJson, visibility: WasdVisibility | undefined): void {
  if (visibility === 'private' && game.visibility === undefined) {
    throw new ReleaseError('This WASD Engine site does not keep games private yet, so a private release would be public. Release it with visibility "public", or try again once the site supports private links.')
  }
}

/**
 * Point a multiplayer project's configuration at a game and the site, when it names another. The file gets the keys
 * that a release writes, and keeps its voice keys as they are, so voice chat set in Project Settings stays there.
 * @param projectDir - absolute project folder.
 * @param config - the project's configuration.
 * @param gameId - the game's id.
 * @param origin - the site's origin.
 * @returns the configuration in effect.
 */
async function pointConfig(projectDir: string, config: MultiplayerConfig, gameId: string, origin: string): Promise<MultiplayerConfig> {
  if (config.gameId === gameId && config.apiOrigin === origin && config.appOrigin === origin) return config
  const { mode, maxPlayers, version } = config
  await writeMultiplayerConfig(projectDir, { mode, maxPlayers, apiOrigin: origin, appOrigin: origin, gameId, version })
  return { ...config, gameId, apiOrigin: origin, appOrigin: origin }
}

/** A dedicated server build zipped for upload, and the game its configuration named when it was exported. */
interface ServerArchive {
  readonly path: string
  readonly bytes: number
  readonly gameId: string
}

/**
 * Export and zip the dedicated server build of the project as its configuration stands.
 * @param request - the release's project.
 * @param dependencies - the server export and temporary files.
 * @param gameId - the game the configuration names.
 * @param signal - cancellation.
 * @returns the zipped build, which the caller removes.
 * @throws {ReleaseError} when this WASD Engine cannot export server builds.
 */
async function exportServerArchive(
  request: ReleaseRequest, dependencies: ReleaseDependencies, gameId: string, signal: AbortSignal,
): Promise<ServerArchive> {
  const exportServer = dependencies.exportServer
  if (exportServer === undefined) throw new ReleaseError('this WASD Engine cannot export dedicated server builds.')
  const exported = await exportServer(request.projectDir, join(request.projectDir, STATE_DIR, SERVER_BUILD_DIR), signal)
  const path = join(dependencies.tempDir, `wasd-server-${randomUUID()}.zip`)
  try {
    return { path, bytes: await writeZip(exported.outputDir, exported.files.map(file => file.path), path, signal), gameId }
  } catch (error) {
    await rm(path, { force: true })
    throw error
  }
}

/**
 * Export a project for Windows and macOS, and for the Web when the request asks for it, check the Web build in a
 * browser, unless the request turns the check off, and release the builds as the next version of the signed-in
 * account's game, or as the first version of a new game, with what the game was made with: the Web build, when there
 * is one, becomes the version and both desktop builds its downloads; otherwise the Windows build becomes the version,
 * as its first download, and the macOS build its second. The check runs while the desktop builds export and ends before
 * anything reaches the site; a check that could not run stops nothing. A dedicated game's server build exports with
 * the desktop builds, and its first release creates the game before the exports, so that every build names it.
 * @param request - project, notes, title, preview files, whether to start a new game, visibility, whether to release
 *   the Web build, and whether to check it.
 * @param dependencies - sign-in, exports, the Web check, HTTP, release folders, temporary files, the preview recording,
 *   and the credits.
 * @param signal - cancellation; a version the site already stored stays released.
 * @returns the release, its share links, its downloads, its credits, and its Web check.
 * @throws {ReleaseError} while signed out, for unusable arguments, for a damaged link file unless the release makes a
 * new game of a visibility it names (before the export), for a folder that shares its game with another one
 * and has not said which game it releases ({@link copyQuestion}, before the export), for a private release to a site
 * without private games (before the upload), for a dedicated game whose server build cannot be exported (before the
 * upload), for a player-hosted game without the Web build whose project lacks the native extensions and cannot get them
 * (before the export), and when the site refuses or fails. Any failure but a cancellation after the release updated the
 * project's add-on is a ReleaseError whose message ends with the update's note ({@link addonNote}), with the failure as
 * its cause.
 * @throws {WebCheckRefusal} when the Web check of a release with the Web build found problems that stop a release,
 * before anything reaches the site.
 */
export async function releaseGame(request: ReleaseRequest, dependencies: ReleaseDependencies, signal: AbortSignal): Promise<WasdRelease> {
  const notes = (request.notes ?? '').trim()
  if (notes.length > MAX_NOTES) throw new ReleaseError(`notes must be at most ${MAX_NOTES} characters.`)
  const title = request.title?.trim()
  if (title !== undefined && (title === '' || title.length > MAX_TITLE)) throw new ReleaseError(`title must be 1 to ${MAX_TITLE} characters.`)
  const description = request.description === undefined ? undefined : siteDescription(request.description)
  if (description !== undefined && (description === '' || Array.from(description).length > MAX_DESCRIPTION)) {
    throw new ReleaseError(`description must be 1 to ${MAX_DESCRIPTION} characters.`)
  }
  if (request.previewImage !== undefined && IMAGE_TYPES[extname(request.previewImage).toLowerCase()] === undefined) {
    throw new ReleaseError('preview_image must be a PNG, JPEG, or WebP file.')
  }
  if (request.previewGif !== undefined && extname(request.previewGif).toLowerCase() !== '.gif') {
    throw new ReleaseError('preview_gif must be a GIF file.')
  }
  for (const [name, path] of [['preview_image', request.previewImage], ['preview_gif', request.previewGif]] as const) {
    if (path !== undefined && !await isFile(path)) throw new ReleaseError(`${name} ${path} is not a file.`)
  }
  const access = await dependencies.access()
  if (access === undefined) throw new ReleaseError('WASD Engine is signed out, and releasing a game needs a signed-in account. Ask the user to sign in to WASD Engine, then release again.')
  const api = new SiteApi(access, dependencies.fetch, signal)
  const here = await folderOf(request.projectDir)
  const siteLinks = siteGames(await releaseLinks(request), access.origin)
  let game = request.newGame === true ? undefined : await ownedGame(api, siteLinks, access.account)
  if (game !== undefined) {
    requireVisibility(game, request.visibility)
    const id = game.id
    const other = request.newGame === false
      ? undefined
      : await dependencies.folders.sharedWith(access.origin, id, here, dir => linksTo(dir, access.origin, id))
    if (other !== undefined) throw new ReleaseError(copyQuestion(other, game))
    await dependencies.folders.add(access.origin, id, here)
  }
  let multiplayer = await readMultiplayerConfig(request.projectDir)
  // The builds carry their game's id where no URL names it; a first release learns the id only from the site, but its
  // builds already talk to the site they are released to, whatever site the setup named.
  if (multiplayer !== undefined) {
    multiplayer = await pointConfig(request.projectDir, multiplayer, game?.id ?? multiplayer.gameId, access.origin)
  }
  // The builds get the fixes of this WASD Engine's add-on, unless the game changed the add-on's own code.
  const addonSource = dependencies.addonSource
  const addon = addonSource === undefined ? undefined : await updateMultiplayerAddon(request.projectDir, addonSource)
  const addonNotes = addon === undefined ? [] : [addonNote(addon)]
  const remember = (linked: GameJson, version: number, digests: PreviewDigests = {}): Promise<void> => {
    return rememberGame(request.projectDir, access.origin, {
      ...access.account === undefined ? {} : { account: access.account },
      id: linked.id, slug: linked.slug, title: linked.title, url: linked.url, version,
      ...digests.image === undefined ? {} : { image: digests.image },
      ...digests.gif === undefined ? {} : { gif: digests.gif },
      ...digests.webp === undefined ? {} : { webp: digests.webp },
      ...linked.visibility === undefined ? {} : { visibility: linked.visibility },
    })
  }
  // A game made in place of the one the project released to, which was removed, or as a new game of the project,
  // keeps that game's visibility unless the request names one, so a private game never comes back public.
  const inherited = game?.visibility ?? accountGame(siteLinks, access.account)?.visibility ?? 'public'
  const create = async (): Promise<GameJson> => {
    const name = title ?? projectName(await readFile(join(request.projectDir, 'project.godot'), 'utf8')) ?? basename(request.projectDir)
    const created = await api.create(name.slice(0, MAX_TITLE), request.visibility ?? inherited, description)
    // Linked before the upload: when the upload fails, or the call ends while the site still stores the build, the
    // next release adds its version to this game instead of creating another.
    await remember(created, created.latest_version)
    await dependencies.folders.add(access.origin, created.id, here)
    requireVisibility(created, request.visibility)
    return created
  }
  const stopCheck = new AbortController()
  const archive = join(dependencies.tempDir, `wasd-release-${randomUUID()}.zip`)
  let serverArchive: ServerArchive | undefined
  try {
    // Desktop builds of a player-hosted game, or of one with voice chat, need the native extensions.
    const lacked = dependencies.nativeExtensions === undefined
      ? undefined
      : await addLackedExtensions(request.projectDir, multiplayer, dependencies.nativeExtensions, signal)
    const added = lacked?.added
    if (added?.outcome === 'unavailable' && multiplayer?.mode === 'player_hosted' && request.web !== true) {
      throw new ReleaseError(`Nothing was released: desktop builds of this player-hosted game need the native extensions in ${NATIVE_DIR} for online play, and they could not be added, since ${added.reason}, so no player could play this version online. Release again later, or, if the user agrees, with web set to true, so that players play online in the Web build.`)
    }
    const extensionNotes = lacked === undefined ? [] : [lackedExtensionsNote(lacked)]
    // A dedicated game's server build names its game, so its first release makes the game before the builds export.
    if (multiplayer?.mode === 'dedicated' && game === undefined) {
      game = await create()
      multiplayer = await pointConfig(request.projectDir, multiplayer, game.id, access.origin)
    }
    // The add-on as the builds carry it.
    const addonVersion = multiplayer === undefined ? undefined : await siteAddonVersion(request.projectDir)
    const exported = request.web === true
      ? await dependencies.exportWeb(request.projectDir, join(request.projectDir, STATE_DIR, WEB_BUILD_DIR), signal)
      : undefined
    // The Web check watches the build while the desktop builds export, and ends before anything reaches the site; a
    // release that fails before then stops it.
    const checking = exported === undefined || request.check === false || dependencies.checkWeb === undefined
      ? undefined
      : webCheckOutcome(dependencies.checkWeb(exported.outputDir, AbortSignal.any([signal, stopCheck.signal])))
    // Both desktop builds come before anything reaches the site, so a build that fails publishes nothing.
    const builds: GodotDesktopExport[] = []
    for (const platform of DESKTOP_PLATFORMS) {
      const outputDir = join(request.projectDir, STATE_DIR, DESKTOP_BUILD_DIR, platform)
      builds.push(await dependencies.exportDesktop(request.projectDir, platform, outputDir, signal))
    }
    // So does a dedicated game's server build: online play needs the latest version, which no player could join
    // without its server build.
    if (multiplayer?.mode === 'dedicated' && game !== undefined) {
      try {
        serverArchive = await exportServerArchive(request, dependencies, game.id, signal)
      } catch (error) {
        if (signal.aborted) throw error
        throw new ReleaseError(`Nothing was released: the game's dedicated server build failed, and no player could join a version without one: ${(error as Error).message}`, { cause: error })
      }
    }
    if (exported !== undefined) await writeZip(exported.outputDir, exported.files.map(file => file.path), archive, signal)
    // A check that could not run stops nothing; one that found the game broken in browsers stops the release here.
    const checked = checking === undefined ? undefined : await checking
    if (exported !== undefined && checked !== undefined && 'webCheck' in checked && checked.webCheck.problems.length > 0) {
      throw new WebCheckRefusal(checked.webCheck, [...exported.warnings, ...addonNotes, ...extensionNotes])
    }
    if (game !== undefined) {
      const changes: GameChanges = {
        ...title === undefined || game.title === title ? {} : { title },
        ...description === undefined || game.description === description ? {} : { description },
      }
      if (Object.keys(changes).length > 0) game = await api.update(game.id, changes)
    }
    game ??= await create()
    // The platforms export the same project, so they often warn alike.
    const warnings = [...exported?.warnings ?? [], ...new Set(builds.flatMap(build => build.warnings)), ...addonNotes, ...extensionNotes]
    const saved = await savedPreview(request.projectDir)
    // The saved animation plays the saved GIF's recording; with a GIF of the caller's, the site plays that GIF instead.
    let files: PreviewFiles = {
      ...saved.image === undefined ? {} : { image: saved.image },
      ...saved.gif === undefined ? {} : { gif: saved.gif },
      ...saved.webp === undefined || request.previewGif !== undefined ? {} : { webp: saved.webp },
      ...request.previewImage === undefined ? {} : { image: request.previewImage },
      ...request.previewGif === undefined ? {} : { gif: request.previewGif },
    }
    if (files.gif === undefined && (game.gif_url ?? null) === null && dependencies.recordPreview !== undefined) {
      try {
        const recorded = await dependencies.recordPreview(request.projectDir, signal)
        files = { gif: recorded.gif, webp: recorded.webp, image: request.previewImage ?? recorded.image }
        warnings.push('The project had no preview, so the release recorded the game\'s first seconds without input. For a preview that shows gameplay, record one with wasd_record_preview before the next release.')
      } catch (error) {
        signal.throwIfAborted()
        warnings.push(`The game has no preview GIF: recording one failed: ${(error as Error).message}`)
      }
    }
    const voice = multiplayer?.voice === undefined || multiplayer.voice === '' ? undefined : multiplayer.voice
    // Without a Web build, the first desktop build creates the version; the other builds follow as its downloads.
    const body: ReleaseBody = exported === undefined
      ? { kind: 'desktop', build: builds[0] as GodotDesktopExport }
      : { kind: 'web', archive }
    let released = await api.release(game.id, body, notes, request.visibility, multiplayer?.mode, addonVersion, voice)
    if (released === undefined) {
      // The game was removed between the lookup and the upload: release to a new one.
      game = await create()
      released = await api.release(game.id, body, notes, request.visibility, multiplayer?.mode, addonVersion, voice)
      if (released === undefined) throw new ReleaseError('WASD Engine could not store the release: the new game disappeared. Try again.')
    }
    // Digests describe what this project uploaded to the game they name; a different game has none of its files.
    const prior = siteLinks.find(entry => entry.id === released.game.id)
    const uploaded: PreviewDigests = prior === undefined ? {} : { image: prior.image, gif: prior.gif, webp: prior.webp }
    await remember(released.game, released.release.version, uploaded)
    if (released.game.description === '') warnings.push(NO_DESCRIPTION_NOTE)
    if (multiplayer !== undefined) multiplayer = await pointConfig(request.projectDir, multiplayer, released.game.id, access.origin)
    let serverBuild: WasdServerBuild | undefined
    if (multiplayer?.mode === 'dedicated') {
      try {
        // A game made in place of one removed during the release has another id than the build names.
        if (serverArchive?.gameId !== released.game.id) {
          if (serverArchive !== undefined) await rm(serverArchive.path, { force: true })
          serverArchive = await exportServerArchive(request, dependencies, released.game.id, signal)
        }
        const builds = new MultiplayerApi(access, dependencies.fetch, signal)
        const build = await builds.uploadBuild(released.game.id, released.release.version, serverArchive.path)
        serverBuild = { version: build.version, bytes: serverArchive.bytes }
      } catch (error) {
        if (signal.aborted) throw error
        warnings.push(`The version is released, but its dedicated server build was not stored, so the game's servers keep their earlier build: ${(error as Error).message}`)
      }
    }
    const lead = released.download
    const others = body.kind === 'desktop' ? builds.filter(build => build !== body.build) : builds
    const downloads = [
      ...lead === undefined ? [] : [{ platform: lead.platform, url: lead.url, bytes: lead.bytes, status: lead.status }],
      ...await uploadDownloads(api, released.game, released.release.version, others, warnings, signal),
    ]
    const preview = await uploadPreview(api, released.game, files, uploaded, warnings, signal)
    if (preview.image !== uploaded.image || preview.gif !== uploaded.gif || preview.webp !== uploaded.webp) {
      await remember(released.game, released.release.version, preview)
    }
    const credited = dependencies.credits === undefined
      ? undefined
      : await uploadCredits(api, released.game.id, dependencies.credits(request.projectDir), warnings, signal)
    const playUrl = released.release.play_url ?? undefined
    return {
      title: released.game.title,
      version: released.release.version,
      url: released.release.url,
      gameUrl: released.game.url,
      web: body.kind === 'web',
      ...playUrl === undefined ? {} : { playUrl },
      totalBytes: released.release.total_bytes,
      visibility: released.game.visibility ?? 'public',
      downloads,
      ...credited === undefined ? {} : { credits: creditNames(credited) },
      ...serverBuild === undefined ? {} : { serverBuild },
      warnings,
      ...checked,
    }
  } catch (error) {
    // The next release finds the add-on up to date and says nothing of the update, so this failure says it; a Web check
    // refusal says it already.
    if (addon?.outcome !== 'updated' || signal.aborted || error instanceof WebCheckRefusal) throw error
    throw new ReleaseError(`${(error as Error).message}\n${addonNote(addon)}`, { cause: error })
  } finally {
    stopCheck.abort()
    await rm(archive, { force: true })
    if (serverArchive !== undefined) await rm(serverArchive.path, { force: true })
  }
}

/** A Web check's report, or why it could not run. */
type WebCheckOutcome = { readonly webCheck: GodotWebCheck } | { readonly webCheckError: string }

/**
 * Settle a Web check into its report or its failure, so a check that fails never fails the release.
 * @param check - the running check.
 * @returns the outcome.
 */
async function webCheckOutcome(check: Promise<GodotWebCheck>): Promise<WebCheckOutcome> {
  try {
    return { webCheck: await check }
  } catch (error) {
    return { webCheckError: (error as Error).message }
  }
}
