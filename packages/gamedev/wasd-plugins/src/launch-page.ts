/**
 * A game project's launch page: its game's share page on the WASD Engine site the app is signed in to, as the right
 * Sidebar's Launch page tab shows it ({@link readLaunchPage}), and who can find the game: everyone, on the site's
 * Explore page, or only people with its link ({@link changeVisibility}). Both find the signed-in account's game through
 * the project's link file (`game-link.ts`) and read it from the site's games API (`/api/v1/games/<id>`) through
 * `site-client.ts`; while the app is signed out, its sign-in expired, or the site cannot be read, the view is the link
 * file's record of the project's latest release. A visibility change writes the game's new link and visibility into the
 * link file, as a release does, so the Export / Share button and the next release see them. Making a public game
 * private gives it a new link, and its old link stops working. {@link LaunchPageChanges} tells windows when a launch
 * page may have changed: a release of a project began or ended, or a visibility changed.
 * @module @deepseek-ai/dsh-wasd-plugins/src/launch-page
 */
import { stateChanges } from '@deepseek-ai/dsh-game-mcp/kit'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import { accountCandidates, accountGame, DamagedLinkFile, readLinks, rememberGame, siteGames, Visibility, type AccountGame } from './game-link.ts'
import { SiteClient, type SiteAccess } from './site-client.ts'
import { realFolder } from './state.ts'
import type {
  WasdLaunchDownload, WasdLaunchGame, WasdLaunchPageChanges, WasdLaunchPageView, WasdLaunchRelease, WasdLaunchSource, WasdVisibility,
  WasdVisibilityChange,
} from './types.ts'

const LaunchDownloadJson = z.object({
  platform: z.enum(['windows', 'macos']),
  // Sites that offer a download as soon as they store it name no status: such a download is clean.
  status: z.enum(['pending', 'clean', 'flagged', 'failed']).default('clean'),
  bytes: z.number().int().nonnegative().nullish(),
})
const LaunchGameJson = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  url: z.string(),
  latest_version: z.number().int(),
  cover_url: z.string().nullish(),
  gif_url: z.string().nullish(),
  webp_url: z.string().nullish(),
  // Absent from sites that keep every game public.
  visibility: Visibility.optional(),
  comment_count: z.number().int().optional(),
})
type LaunchGameJson = z.infer<typeof LaunchGameJson>
const LaunchReleaseJson = z.object({
  version: z.number().int(),
  web: z.boolean().optional(),
  play_url: z.string().nullish(),
  notes: z.string().nullish(),
  total_bytes: z.number().int().nonnegative().nullish(),
  released_at: z.string().nullish(),
  // Read one by one, so a build of a platform this version does not know leaves the others.
  downloads: z.array(z.unknown()).default([]),
})
type LaunchReleaseJson = z.infer<typeof LaunchReleaseJson>
const GameAnswer = z.object({ game: LaunchGameJson, releases: z.array(LaunchReleaseJson).default([]) })
type GameAnswer = z.infer<typeof GameAnswer>

/** A call to the site that failed; the message says what went wrong and what to do. */
class LaunchPageError extends Error {
  override name = 'LaunchPageError'
}

/**
 * What a site's answer about one of the project's games says of the game rather than of the call: the sign-in expired
 * (401), the game is not the account's or was removed (404), or WASD Engine took it down (410).
 */
type GameRefusal = 'expired' | 'missing' | 'taken-down'

const REFUSALS: Readonly<Partial<Record<number, GameRefusal>>> = { 401: 'expired', 404: 'missing', 410: 'taken-down' }

/**
 * What a response says of the game, if anything; its body is dropped then.
 * @param response - the site's answer.
 * @returns the refusal, or undefined for an answer to read.
 */
async function refusal(response: Response): Promise<GameRefusal | undefined> {
  const found = REFUSALS[response.status]
  if (found !== undefined) await response.body?.cancel()
  return found
}

/** The site's games API as the launch page calls it. */
class LaunchApi {
  private readonly site: SiteClient

  constructor(access: SiteAccess, fetchUrl: typeof fetch, signal: AbortSignal) {
    this.site = new SiteClient(access, fetchUrl, signal, { error: message => new LaunchPageError(message), again: 'try again' })
  }

  async game(id: string): Promise<GameAnswer | GameRefusal> {
    const response = await this.site.call('GET', `/api/v1/games/${encodeURIComponent(id)}`)
    return await refusal(response) ?? await this.site.json(response, GameAnswer, 'read the game')
  }

  async setVisibility(id: string, visibility: WasdVisibility): Promise<LaunchGameJson | GameRefusal> {
    const body = { data: JSON.stringify({ visibility }), type: 'application/json' }
    const response = await this.site.call('PATCH', `/api/v1/games/${encodeURIComponent(id)}`, body)
    return await refusal(response) ?? (await this.site.json(response, z.object({ game: LaunchGameJson }), 'change who can find the game')).game
  }
}

/** What {@link readLaunchPage} and {@link changeVisibility} read. */
export interface LaunchPageRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** `application/config/name` of `project.godot`, when set. */
  readonly projectTitle?: string
  /** Origin of the site the app is signed in to, or would sign in to. */
  readonly origin: string
  /** The signed-in site; absent while the app is signed out of `origin`. */
  readonly access?: SiteAccess
  /** Whether a release of the project is under way on this computer. */
  readonly releasing: boolean
}

/**
 * The project's games on the request's site, from its link file.
 * @param request - the project.
 * @returns the games, or the damaged link file's failure.
 * @throws {Error} when the link file cannot be read.
 */
async function linkedGames(request: LaunchPageRequest): Promise<AccountGame[] | DamagedLinkFile> {
  try {
    return siteGames(await readLinks(request.projectDir), request.origin)
  } catch (error) {
    if (error instanceof DamagedLinkFile) return error
    throw error
  }
}

/** The account's game as the site answered for it, or what became of it, with the link file's record of it. */
type FoundGame =
  | { readonly answer: GameAnswer; readonly linked: AccountGame }
  | { readonly refused: Exclude<GameRefusal, 'missing'>; readonly linked: AccountGame }

/**
 * The account's game as the site has it: the first of the project's games that the site answers for.
 * @param api - the site.
 * @param games - the project's games on the site.
 * @param account - {@link SiteAccess.account}.
 * @returns the game, or the refusal of an expired sign-in or of a game taken down; undefined when the site has none of
 * the account's games.
 * @throws {LaunchPageError} when the site cannot be read.
 */
async function siteGame(api: LaunchApi, games: readonly AccountGame[], account: string | undefined): Promise<FoundGame | undefined> {
  for (const linked of accountCandidates(games, account)) {
    const answer = await api.game(linked.id)
    if (answer === 'missing') continue
    return typeof answer === 'string' ? { refused: answer, linked } : { answer, linked }
  }
  return undefined
}

/**
 * A game as the link file's record of its latest release from the project knows it.
 * @param record - the record, of a released game.
 * @returns the game, without what only the site knows.
 */
function recordedGame(record: AccountGame): WasdLaunchGame {
  return { title: record.title, url: record.url, visibility: record.visibility ?? 'public', version: record.version }
}

/**
 * An address from the site's answer that the window loads or opens, kept only when it is a web address.
 * @param value - the site's value.
 * @returns the address; undefined for none, or for an address of another scheme.
 */
function webAddress(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined || !URL.canParse(value)) return undefined
  const { protocol } = new URL(value)
  return protocol === 'https:' || protocol === 'http:' ? value : undefined
}

/**
 * A live version as the site answered for it.
 * @param release - the site's release.
 * @returns the version.
 */
function liveRelease(release: LaunchReleaseJson): WasdLaunchRelease {
  const playUrl = webAddress(release.play_url)
  // Sites that name no `web` play every release with a Web build address in browsers.
  const web = release.web ?? playUrl !== undefined
  const notes = release.notes?.trim() ?? ''
  const releasedAt = release.released_at ?? undefined
  const webBytes = web ? release.total_bytes ?? undefined : undefined
  return {
    version: release.version,
    web,
    ...releasedAt === undefined ? {} : { releasedAt },
    ...notes === '' ? {} : { notes },
    ...web && playUrl !== undefined ? { playUrl } : {},
    ...webBytes === undefined ? {} : { webBytes },
  }
}

/**
 * A released game as the site answered for it.
 * @param answer - the site's answer, of a game with a live version.
 * @returns the game.
 */
function liveGame(answer: GameAnswer): WasdLaunchGame {
  const { game } = answer
  const latest = answer.releases.find(release => release.version === game.latest_version)
  const description = game.description ?? ''
  const imageUrl = webAddress(game.cover_url)
  const animationUrl = webAddress(game.webp_url) ?? webAddress(game.gif_url)
  const downloads = latest?.downloads.flatMap((value): WasdLaunchDownload[] => {
    const parsed = LaunchDownloadJson.safeParse(value)
    if (!parsed.success) return []
    const { platform, status, bytes } = parsed.data
    return [{ platform, status, ...bytes === undefined || bytes === null ? {} : { bytes } }]
  })
  return {
    title: game.title,
    url: game.url,
    visibility: game.visibility ?? 'public',
    version: game.latest_version,
    ...description === '' ? {} : { description },
    ...imageUrl === undefined ? {} : { imageUrl },
    ...animationUrl === undefined ? {} : { animationUrl },
    ...game.comment_count === undefined ? {} : { comments: game.comment_count },
    releases: [...answer.releases].sort((a, b) => b.version - a.version).map(liveRelease),
    ...downloads === undefined ? {} : { downloads },
  }
}

/**
 * Read a project's launch page: the account's game as the site has it, or, while the app is signed out, its sign-in
 * expired, or the site cannot be read, as the link file recorded the project's latest release.
 * @param request - the project and the site.
 * @param fetchUrl - HTTP client.
 * @param signal - cancellation.
 * @returns the view: `unpublished` for a project without a live version on the site, with the title of the game it
 * released before when the site no longer has that game; `taken-down` for a game WASD Engine took down; `unreadable`
 * for a damaged link file.
 * @throws {Error} when the link file cannot be read, and the signal's reason once it aborts.
 */
export async function readLaunchPage(request: LaunchPageRequest, fetchUrl: typeof fetch, signal: AbortSignal): Promise<WasdLaunchPageView> {
  const { access, releasing } = request
  const games = await linkedGames(request)
  if (games instanceof DamagedLinkFile) return { state: 'unreadable', message: games.message }
  const recorded = accountGame(games, access?.account)
  const released = recorded !== undefined && recorded.version > 0 ? recorded : undefined
  const unpublished = (removed?: string): WasdLaunchPageView => ({
    state: 'unpublished',
    ...request.projectTitle === undefined ? {} : { title: request.projectTitle },
    ...removed === undefined ? {} : { removed },
    releasing,
  })
  const fromRecord = (source: WasdLaunchSource): WasdLaunchPageView => {
    return released === undefined ? unpublished() : { state: 'published', game: recordedGame(released), source, releasing }
  }
  if (access === undefined) return fromRecord({ kind: 'signed-out' })
  let found: FoundGame | undefined
  try {
    found = await siteGame(new LaunchApi(access, fetchUrl, signal), games, access.account)
  } catch (error) {
    if (!(error instanceof LaunchPageError)) throw error
    return fromRecord({ kind: 'unreachable', message: error.message })
  }
  // The site has none of the project's games: the one it released was removed, so its next release makes a new game.
  if (found === undefined) return unpublished(released?.title)
  if ('refused' in found) {
    return found.refused === 'expired' ? fromRecord({ kind: 'expired' }) : { state: 'taken-down', title: found.linked.title }
  }
  // A game the site made for a release whose upload failed has no live version.
  if (found.answer.game.latest_version === 0) return unpublished()
  return { state: 'published', game: liveGame(found.answer), source: { kind: 'site' }, releasing }
}

/**
 * Change who can find a project's game on the site: everyone, on its Explore page (`public`), or only people with its
 * link (`private`). Making a public game private gives it a new link, and its old link stops working. The link file
 * then holds the game's new link and visibility, as a release would write them. A game that has the visibility already
 * changes nothing. The caller runs it in the project's turn, since it rewrites the link file, and refuses it while a
 * release of the project is under way.
 * @param request - the project and the site.
 * @param visibility - who can find the game.
 * @param fetchUrl - HTTP client.
 * @param signal - cancellation.
 * @returns the launch page as it is then, or why the game's visibility did not change.
 * @throws {Error} when the link file cannot be read or written, and the signal's reason once it aborts.
 */
export async function changeVisibility(
  request: LaunchPageRequest, visibility: WasdVisibility, fetchUrl: typeof fetch, signal: AbortSignal,
): Promise<WasdVisibilityChange> {
  const { access } = request
  if (access === undefined) return { ok: false, reason: 'signed-out' }
  const games = await linkedGames(request)
  if (games instanceof DamagedLinkFile) return { ok: false, reason: 'failed', message: games.message }
  const api = new LaunchApi(access, fetchUrl, signal)
  try {
    const found = await siteGame(api, games, access.account)
    if (found === undefined) return { ok: false, reason: 'gone' }
    if ('refused' in found) return { ok: false, reason: found.refused === 'expired' ? 'expired' : 'gone' }
    const { answer: { game }, linked } = found
    if (game.latest_version === 0) return { ok: false, reason: 'gone' }
    if ((game.visibility ?? 'public') !== visibility) {
      const changed = await api.setVisibility(game.id, visibility)
      if (changed === 'expired') return { ok: false, reason: 'expired' }
      if (typeof changed === 'string') return { ok: false, reason: 'gone' }
      if ((changed.visibility ?? 'public') !== visibility) {
        return { ok: false, reason: 'failed', message: 'This WASD Engine site lists every game on its Explore page, so the game stays public.' }
      }
      await rememberGame(request.projectDir, request.origin, {
        ...linked,
        ...access.account === undefined ? {} : { account: access.account },
        id: changed.id,
        slug: changed.slug,
        title: changed.title,
        url: changed.url,
        version: changed.latest_version,
        visibility,
      })
    }
  } catch (error) {
    if (!(error instanceof LaunchPageError)) throw error
    return { ok: false, reason: 'failed', message: error.message }
  }
  return { ok: true, view: await readLaunchPage(request, fetchUrl, signal) }
}

/**
 * The launch pages' changes on this computer, which windows follow to read their Launch page tabs again: a release of a
 * project that began or ended, and a visibility change. It also knows which projects a release is under way for, by
 * their real paths, and the latest release that a Session's own agent finished, for the window to show that Session the
 * game's launch page.
 */
export class LaunchPageChanges {
  private revision = 0
  private released: WasdLaunchPageChanges['released']
  /** Per project's real path, the releases under way. */
  private readonly releases = new Map<string, number>()
  private readonly followers = new Set<() => void>()

  /** @param lifetime - ends every stream when the plugin is disposed. */
  constructor(private readonly lifetime: AbortSignal) {}

  /**
   * Run a release of a project: the project counts as releasing from the call until the release ended, and each of
   * both moments is a change.
   * @param projectDir - absolute project folder.
   * @param sessionId - the Session whose own agent releases; absent for a connected agent's release.
   * @param release - the release, which may wait for the project's turn first.
   * @returns the release's result.
   * @throws the release's failure.
   */
  async release<T>(projectDir: string, sessionId: SessionId | undefined, release: () => Promise<T>): Promise<T> {
    const key = await realFolder(projectDir)
    this.releases.set(key, (this.releases.get(key) ?? 0) + 1)
    this.changed()
    let finished = false
    try {
      const result = await release()
      finished = true
      return result
    } finally {
      const left = (this.releases.get(key) ?? 1) - 1
      if (left === 0) this.releases.delete(key)
      else this.releases.set(key, left)
      this.revision += 1
      if (finished && sessionId !== undefined) this.released = { revision: this.revision, sessionId }
      this.notify()
    }
  }

  /**
   * Whether a release of a project is under way.
   * @param projectDir - absolute project folder.
   * @returns true from a release's call until it ended.
   */
  async releasing(projectDir: string): Promise<boolean> {
    return this.releases.has(await realFolder(projectDir))
  }

  /** Count a change of a launch page that no release made, such as a visibility change. */
  changed(): void {
    this.revision += 1
    this.notify()
  }

  /**
   * Follow the changes.
   * @param signal - ends the stream.
   * @returns the changes so far, then again after each change, until `signal` aborts or the plugin is disposed.
   */
  async * follow(signal: AbortSignal): AsyncIterable<WasdLaunchPageChanges> {
    for await (const _change of stateChanges(this.followers, AbortSignal.any([signal, this.lifetime]))) {
      yield { revision: this.revision, ...this.released === undefined ? {} : { released: this.released } }
    }
  }

  private notify(): void {
    for (const follower of [...this.followers]) follower()
  }
}
