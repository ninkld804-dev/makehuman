/**
 * A project's launch page shows the signed-in account's game as the site has it, or, while signed out, after the
 * sign-in expired, or while the site cannot be read, as the project's last release recorded it; it moves the game
 * between Explore and a private link and records the game's new link; and the changes follow the project's releases.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { LINK_FILE, readLinks, rememberGame, siteGames, type AccountGame } from '../src/game-link.ts'
import { changeVisibility, LaunchPageChanges, readLaunchPage, type LaunchPageRequest } from '../src/launch-page.ts'
import type { SiteAccess } from '../src/site-client.ts'
import { STATE_DIR } from '../src/state.ts'
import type { WasdLaunchPageChanges } from '../src/types.ts'

const ORIGIN = 'https://site.test'
const ACCESS: SiteAccess = { origin: ORIGIN, token: 'wasd_token', account: 'account-1' }
const SESSION = brandString<SessionId>('session-1')
const signal = new AbortController().signal

/** The project's record of its latest release: version 3 of a public game. */
const RECORD: AccountGame = {
  id: 'game-1', slug: 'neon-drift-ab12', title: 'Neon Drift', url: `${ORIGIN}/games/neon-drift-ab12`, version: 3, account: 'account-1', visibility: 'public',
}

/** A game of the fake site. */
interface SiteGame {
  readonly id: string
  slug: string
  readonly title: string
  visibility: 'public' | 'private'
  readonly latest: number
  /** A status the site answers for the game instead of the game, such as 404 for a removed game. */
  readonly status?: number
}

/** How a test's site answers changes. */
interface SiteOptions {
  /** Answer each change with this status and message. */
  readonly refuseChange?: { readonly status: number; readonly message: string }
  /** Answer like a site that keeps every game public: no visibility in answers, and none taken from requests. */
  readonly everyGamePublic?: boolean
  /** Fail every request as a network failure does. */
  readonly offline?: boolean
  /** Give the picture, the WebP animation, and the Web builds addresses of other schemes, and name no `web`. */
  readonly otherSchemes?: boolean
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** An in-memory WASD Engine site: the games API as the launch page calls it. */
function site(games: readonly SiteGame[], options: SiteOptions = {}) {
  const byId = new Map(games.map(game => [game.id, game]))
  const calls: { method: string; path: string; token: string | null; body?: unknown }[] = []
  const gameJson = (game: SiteGame) => ({
    id: game.id,
    slug: game.slug,
    title: game.title,
    description: 'Race the neon city before the lights go out.',
    url: `${ORIGIN}/games/${game.slug}`,
    latest_version: game.latest,
    cover_url: options.otherSchemes === true ? 'file:///etc/cover.png' : `https://files.test/${game.id}/cover.png`,
    gif_url: `https://files.test/${game.id}/preview.gif`,
    webp_url: options.otherSchemes === true ? 'ftp://files.test/preview.webp' : `https://files.test/${game.id}/preview.webp`,
    comment_count: 4,
    ...options.everyGamePublic === true ? {} : { visibility: game.visibility },
  })
  const releaseJson = (version: number) => ({
    version,
    url: `${ORIGIN}/games/x/v/${version}`,
    ...options.otherSchemes === true ? { play_url: `file:///games/${version}/index.html` } : {
      web: version === 3,
      // The site gives every version its Web build's address; a desktop-only version's plays nothing.
      play_url: `https://games.test/${version}/index.html`,
    },
    notes: version === 3 ? '  Faster cars at night.\n' : '  ',
    total_bytes: 44_354_765,
    released_at: `2026-12-0${version}T10:00:00Z`,
    downloads: [
      { platform: 'windows', version, status: 'clean', bytes: 10 },
      // A site that offers a download as soon as it stores it names no status.
      { platform: 'macos', version, bytes: 20 },
      { platform: 'linux', version, status: 'clean', bytes: 30 },
    ],
  })
  const fetchUrl: typeof fetch = async (input, init) => {
    if (options.offline === true) throw new TypeError('fetch failed')
    const request = new Request(input, init)
    const url = new URL(request.url)
    const body: unknown = request.method === 'PATCH' ? await request.json() : undefined
    calls.push({ method: request.method, path: url.pathname, token: request.headers.get('x-dsh-auth-token'), ...body === undefined ? {} : { body } })
    const game = byId.get(decodeURIComponent(url.pathname.replace('/api/v1/games/', '')))
    if (game === undefined) return json(404, { error: { message: 'No such game.' } })
    if (game.status !== undefined) return json(game.status, { error: { message: `Refused with ${game.status}.` } })
    if (request.method === 'GET') {
      const releases = [releaseJson(game.latest), releaseJson(game.latest - 1)].filter(release => release.version > 0)
      return json(200, { game: gameJson(game), releases })
    }
    if (options.refuseChange !== undefined) return json(options.refuseChange.status, { error: { message: options.refuseChange.message } })
    const { visibility } = body as { visibility: 'public' | 'private' }
    if (options.everyGamePublic !== true) {
      if (visibility === 'private' && game.visibility === 'public') game.slug = `${game.slug}-k3v9q2x7m4p8`
      game.visibility = visibility
    }
    return json(200, { game: gameJson(game) })
  }
  return { fetchUrl, calls }
}

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function project(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'wasd-launch-page-'))
  folders.push(dir)
  await writeFile(join(dir, 'project.godot'), '[application]\n\nconfig/name="Neon Drift"\n')
  return dir
}

function request(projectDir: string, overrides: Partial<LaunchPageRequest> = {}): LaunchPageRequest {
  return { projectDir, projectTitle: 'Neon Drift', origin: ORIGIN, access: ACCESS, releasing: false, ...overrides }
}

/** A request without its project's name, or without the site's sign-in, as a signed-out app makes it. */
function without(full: LaunchPageRequest, key: 'projectTitle' | 'access'): LaunchPageRequest {
  const { projectTitle, access, ...rest } = full
  return {
    ...rest,
    ...key === 'projectTitle' || projectTitle === undefined ? {} : { projectTitle },
    ...key === 'access' || access === undefined ? {} : { access },
  }
}

/** The site's game for {@link RECORD}. */
function siteGame(overrides: Partial<SiteGame> = {}): SiteGame {
  return { id: 'game-1', slug: 'neon-drift-ab12', title: 'Neon Drift', visibility: 'public', latest: 3, ...overrides }
}

/** The game as the project's record shows it. */
const RECORDED = { title: 'Neon Drift', url: `${ORIGIN}/games/neon-drift-ab12`, visibility: 'public', version: 3 }

describe('readLaunchPage', () => {
  it('offers publishing for a project that released nothing, without asking the site', async () => {
    const dir = await project()
    const { fetchUrl, calls } = site([])
    expect(await readLaunchPage(request(dir), fetchUrl, signal)).toEqual({ state: 'unpublished', title: 'Neon Drift', releasing: false })
    expect(await readLaunchPage(without(request(dir, { releasing: true }), 'projectTitle'), fetchUrl, signal)).toEqual({
      state: 'unpublished', releasing: true,
    })
    expect(calls).toEqual([])
  })

  it('shows the account\'s game as the site has it, with the latest version\'s builds', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const { fetchUrl, calls } = site([siteGame()])
    expect(await readLaunchPage(request(dir), fetchUrl, signal)).toEqual({
      state: 'published',
      source: { kind: 'site' },
      releasing: false,
      game: {
        title: 'Neon Drift',
        url: `${ORIGIN}/games/neon-drift-ab12`,
        visibility: 'public',
        version: 3,
        description: 'Race the neon city before the lights go out.',
        imageUrl: 'https://files.test/game-1/cover.png',
        animationUrl: 'https://files.test/game-1/preview.webp',
        comments: 4,
        releases: [
          {
            version: 3, web: true, releasedAt: '2026-12-03T10:00:00Z', notes: 'Faster cars at night.', playUrl: 'https://games.test/3/index.html',
            webBytes: 44_354_765,
          },
          { version: 2, web: false, releasedAt: '2026-12-02T10:00:00Z' },
        ],
        downloads: [{ platform: 'windows', status: 'clean', bytes: 10 }, { platform: 'macos', status: 'clean', bytes: 20 }],
      },
    })
    expect(calls).toEqual([{ method: 'GET', path: '/api/v1/games/game-1', token: 'wasd_token' }])
  })

  it('keeps only web addresses of the site\'s pictures and Web builds', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const { fetchUrl } = site([siteGame()], { otherSchemes: true })
    const view = await readLaunchPage(request(dir), fetchUrl, signal)
    if (view.state !== 'published') throw new Error(`the launch page is ${view.state}`)
    expect(view.game.imageUrl).toBeUndefined()
    expect(view.game.animationUrl).toBe('https://files.test/game-1/preview.gif')
    // A site that names no `web` plays only a release with a Web build address in browsers.
    expect(view.game.releases).toEqual([
      { version: 3, web: false, releasedAt: '2026-12-03T10:00:00Z', notes: 'Faster cars at night.' },
      { version: 2, web: false, releasedAt: '2026-12-02T10:00:00Z' },
    ])
  })

  it('shows the project\'s record while signed out, without asking the site', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const { fetchUrl, calls } = site([siteGame()])
    expect(await readLaunchPage(without(request(dir, { releasing: true }), 'access'), fetchUrl, signal)).toEqual({
      state: 'published', game: RECORDED, source: { kind: 'signed-out' }, releasing: true,
    })
    expect(calls).toEqual([])
  })

  it('offers publishing while signed out when the project\'s release never went live', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, { ...RECORD, version: 0 })
    expect(await readLaunchPage(without(request(dir), 'access'), site([]).fetchUrl, signal)).toEqual({
      state: 'unpublished', title: 'Neon Drift', releasing: false,
    })
  })

  it('shows the project\'s record with the reason when the sign-in expired or the site cannot be read', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    expect(await readLaunchPage(request(dir), site([siteGame({ status: 401 })]).fetchUrl, signal)).toEqual({
      state: 'published', game: RECORDED, source: { kind: 'expired' }, releasing: false,
    })
    expect(await readLaunchPage(request(dir), site([siteGame({ status: 503 })]).fetchUrl, signal)).toEqual({
      state: 'published',
      game: RECORDED,
      source: { kind: 'unreachable', message: 'WASD Engine could not read the game (HTTP 503). Try again later.' },
      releasing: false,
    })
    expect(await readLaunchPage(request(dir), site([], { offline: true }).fetchUrl, signal)).toEqual({
      state: 'published',
      game: RECORDED,
      source: { kind: 'unreachable', message: expect.stringContaining(`Cannot reach WASD Engine at ${ORIGIN}`) as string },
      releasing: false,
    })
  })

  it('asks for the project\'s next game when the site removed one, and offers publishing when it has none', async () => {
    const dir = await project()
    // A release that did not know its account, then the account's own release, whose game the site removed.
    await rememberGame(dir, ORIGIN, { ...RECORD, id: 'game-0', slug: 'neon-drift-old', title: 'Neon Drift Classic', account: undefined, version: 1 })
    await rememberGame(dir, ORIGIN, RECORD)
    const older = site([siteGame({ id: 'game-0', slug: 'neon-drift-old', latest: 1 })])
    const view = await readLaunchPage(request(dir), older.fetchUrl, signal)
    expect(view).toMatchObject({ state: 'published', game: { url: `${ORIGIN}/games/neon-drift-old`, version: 1 } })
    expect(older.calls.map(call => call.path)).toEqual(['/api/v1/games/game-1', '/api/v1/games/game-0'])
    expect(await readLaunchPage(request(dir), site([]).fetchUrl, signal)).toEqual({
      state: 'unpublished', title: 'Neon Drift', removed: 'Neon Drift', releasing: false,
    })
  })

  it('says that WASD Engine took the game down', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    expect(await readLaunchPage(request(dir), site([siteGame({ status: 410 })]).fetchUrl, signal)).toEqual({ state: 'taken-down', title: 'Neon Drift' })
  })

  it('offers publishing for a game whose first release never went live', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, { ...RECORD, version: 0 })
    expect(await readLaunchPage(request(dir), site([siteGame({ latest: 0 })]).fetchUrl, signal)).toEqual({
      state: 'unpublished', title: 'Neon Drift', releasing: false,
    })
  })

  it('reports a link file it cannot read, which it leaves as it is', async () => {
    const dir = await project()
    await mkdir(join(dir, STATE_DIR))
    await writeFile(join(dir, STATE_DIR, LINK_FILE), '<<<<<<< HEAD\n')
    expect(await readLaunchPage(request(dir), site([]).fetchUrl, signal)).toEqual({
      state: 'unreadable', message: expect.stringContaining(`${STATE_DIR}/${LINK_FILE}`) as string,
    })
  })
})

describe('changeVisibility', () => {
  it('makes a public game private, records its new link, and shows the page as it is then', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const { fetchUrl, calls } = site([siteGame()])
    const change = await changeVisibility(request(dir), 'private', fetchUrl, signal)
    const url = `${ORIGIN}/games/neon-drift-ab12-k3v9q2x7m4p8`
    expect(change).toMatchObject({ ok: true, view: { state: 'published', source: { kind: 'site' }, game: { url, visibility: 'private' } } })
    expect(calls.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: 'GET', path: '/api/v1/games/game-1', body: undefined },
      { method: 'PATCH', path: '/api/v1/games/game-1', body: { visibility: 'private' } },
      { method: 'GET', path: '/api/v1/games/game-1', body: undefined },
    ])
    expect(siteGames(await readLinks(dir), ORIGIN)).toEqual([
      { ...RECORD, slug: 'neon-drift-ab12-k3v9q2x7m4p8', url, visibility: 'private' },
    ])
  })

  it('puts a private game on Explore, where it keeps its link', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, { ...RECORD, visibility: 'private' })
    const change = await changeVisibility(request(dir), 'public', site([siteGame({ visibility: 'private' })]).fetchUrl, signal)
    expect(change).toMatchObject({ ok: true, view: { game: { url: RECORD.url, visibility: 'public' } } })
    expect(siteGames(await readLinks(dir), ORIGIN)).toEqual([RECORD])
  })

  it('changes nothing for a game that has the visibility already', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const { fetchUrl, calls } = site([siteGame()])
    expect(await changeVisibility(request(dir), 'public', fetchUrl, signal)).toMatchObject({ ok: true, view: { state: 'published' } })
    expect(calls.map(call => call.method)).toEqual(['GET', 'GET'])
  })

  it('refuses while signed out, after the sign-in expired, and for a game no longer on the site', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const signedOut = site([siteGame()])
    expect(await changeVisibility(without(request(dir), 'access'), 'private', signedOut.fetchUrl, signal)).toEqual({ ok: false, reason: 'signed-out' })
    expect(signedOut.calls).toEqual([])
    const refusal = async (game: SiteGame, options?: SiteOptions) => await changeVisibility(request(dir), 'private', site([game], options).fetchUrl, signal)
    expect(await refusal(siteGame({ status: 401 }))).toEqual({ ok: false, reason: 'expired' })
    expect(await refusal(siteGame({ status: 410 }))).toEqual({ ok: false, reason: 'gone' })
    expect(await refusal(siteGame({ id: 'game-9' }))).toEqual({ ok: false, reason: 'gone' })
    expect(await refusal(siteGame({ latest: 0 }))).toEqual({ ok: false, reason: 'gone' })
    expect(await refusal(siteGame(), { refuseChange: { status: 401, message: 'Sign in.' } })).toEqual({ ok: false, reason: 'expired' })
    expect(await refusal(siteGame(), { refuseChange: { status: 404, message: 'No such game.' } })).toEqual({ ok: false, reason: 'gone' })
    expect(siteGames(await readLinks(dir), ORIGIN)).toEqual([RECORD])
  })

  it('passes on the site\'s refusal and keeps the project\'s link', async () => {
    const dir = await project()
    await rememberGame(dir, ORIGIN, RECORD)
    const message = 'This account changed its games too often today, so this game can\'t be made private until tomorrow.'
    expect(await changeVisibility(request(dir), 'private', site([siteGame()], { refuseChange: { status: 429, message } }).fetchUrl, signal)).toEqual({
      ok: false, reason: 'failed', message: `WASD Engine could not change who can find the game: ${message}`,
    })
    expect(await changeVisibility(request(dir), 'private', site([siteGame()], { everyGamePublic: true }).fetchUrl, signal)).toEqual({
      ok: false, reason: 'failed', message: 'This WASD Engine site lists every game on its Explore page, so the game stays public.',
    })
    expect(await changeVisibility(request(dir), 'private', site([], { offline: true }).fetchUrl, signal)).toEqual({
      ok: false, reason: 'failed', message: expect.stringContaining(`Cannot reach WASD Engine at ${ORIGIN}`) as string,
    })
    expect(siteGames(await readLinks(dir), ORIGIN)).toEqual([RECORD])
  })
})

/** Deliver the changes into `seen` until `stop` aborts; resolves once the stream ended. */
function collect(changes: LaunchPageChanges, seen: WasdLaunchPageChanges[], stop: AbortSignal): Promise<void> {
  return (async () => {
    for await (const change of changes.follow(stop)) seen.push(change)
  })()
}

/** Let the stream deliver what it has. */
async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

/** A release that runs until the test finishes it. */
function held<T>(result: T) {
  let finish = (): void => {}
  let began = (): void => {}
  const started = new Promise<void>((resolve) => { began = resolve })
  const run = () => new Promise<T>((resolve) => {
    finish = () => { resolve(result) }
    began()
  })
  return { run, started, finish: () => { finish() } }
}

describe('LaunchPageChanges', () => {
  it('counts a project as releasing until its release ends, and notes a Session\'s finished release', async () => {
    const dir = await project()
    const linkParent = await mkdtemp(join(tmpdir(), 'wasd-launch-link-'))
    folders.push(linkParent)
    const link = join(linkParent, 'project')
    await symlink(dir, link)
    const lifetime = new AbortController()
    const changes = new LaunchPageChanges(lifetime.signal)
    const seen: WasdLaunchPageChanges[] = []
    const stop = new AbortController()
    const following = collect(changes, seen, stop.signal)
    await settle()
    const export_ = held('released')
    const release = changes.release(dir, SESSION, export_.run)
    await export_.started
    await settle()
    expect(await changes.releasing(dir)).toBe(true)
    expect(await changes.releasing(link)).toBe(true)
    export_.finish()
    expect(await release).toBe('released')
    await settle()
    expect(await changes.releasing(dir)).toBe(false)
    expect(seen).toEqual([{ revision: 0 }, { revision: 1 }, { revision: 2, released: { revision: 2, sessionId: SESSION } }])
    // A failed release and a connected agent's release leave the latest finished release as it was.
    await expect(changes.release(dir, SESSION, () => Promise.reject(new Error('export failed')))).rejects.toThrow('export failed')
    await changes.release(dir, undefined, () => Promise.resolve())
    changes.changed()
    await settle()
    expect(seen.at(-1)).toEqual({ revision: 7, released: { revision: 2, sessionId: SESSION } })
    expect(await changes.releasing(dir)).toBe(false)
    stop.abort()
    await following
    lifetime.abort()
  })

  it('counts each project\'s releases apart and ends every stream when the plugin is disposed', async () => {
    const first = await project()
    const second = await project()
    const lifetime = new AbortController()
    const changes = new LaunchPageChanges(lifetime.signal)
    const holds = [held(undefined), held(undefined), held(undefined)] as const
    const releases = [
      changes.release(first, SESSION, holds[0].run),
      changes.release(first, SESSION, holds[1].run),
      changes.release(second, undefined, holds[2].run),
    ]
    await Promise.all(holds.map(hold => hold.started))
    expect([await changes.releasing(first), await changes.releasing(second)]).toEqual([true, true])
    holds[0].finish()
    await releases[0]
    expect([await changes.releasing(first), await changes.releasing(second)]).toEqual([true, true])
    holds[1].finish()
    await releases[1]
    holds[2].finish()
    await releases[2]
    expect([await changes.releasing(first), await changes.releasing(second)]).toEqual([false, false])
    const seen: WasdLaunchPageChanges[] = []
    const following = collect(changes, seen, new AbortController().signal)
    await settle()
    lifetime.abort()
    await following
    expect(seen).toEqual([{ revision: 6, released: { revision: 5, sessionId: SESSION } }])
  })
})
