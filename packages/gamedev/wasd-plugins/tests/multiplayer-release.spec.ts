/**
 * Releases point a multiplayer project's configuration at its game, bring an older, unchanged WASD Multiplayer add-on
 * up to date unless its folder leads outside the project, give a project the native extensions its desktop builds need,
 * tell the site which add-on the builds carry, and store a dedicated game's server build.
 */
import { appendFile, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { GodotDesktopExport, GodotServerExport, GodotWebExport } from '@deepseek-ai/dsh-godot'
import { ReleaseFolders } from '../src/folders.ts'
import { parseMultiplayerConfig, pluginVersion } from '../src/multiplayer-project.ts'
import { ReleaseError, releaseGame, type ReleaseDependencies } from '../src/release.ts'
import { ADDON_SOURCE, GAME, multiplayerProject, multiplayerSite, olderAddon, ORIGIN, PLUGIN_1_2_0, removeProjects, TOKEN } from './multiplayer-site.ts'
import { nativeLibraries, writeNativeExtensions } from './native-extensions-fixture.ts'

const scratch: string[] = []
afterEach(async () => {
  await removeProjects()
  await Promise.all(scratch.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

const signal = new AbortController().signal

/**
 * The site's games API for releases, on top of the multiplayer site.
 * @param options - `refuse` answers every release upload with a refusal.
 */
function releaseSite(options: { readonly refuse?: boolean } = {}) {
  const multiplayer = multiplayerSite()
  let versions = GAME.version
  // The multiplayer mode and the add-on version each release upload named.
  const modes: (string | null)[] = []
  const addons: (string | null)[] = []
  const voices: (string | null)[] = []
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const game = () => ({ id: GAME.id, slug: GAME.slug, title: GAME.title, url: GAME.url, latest_version: versions })
  const download = (platform: string, version: number) => ({ platform, version, url: `${GAME.url}/download/${platform}?v=${String(version)}`, bytes: 13 })
  const fetchSite: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname === `/api/v1/games/${GAME.id}` && (init?.method ?? 'GET') === 'GET') return json(200, { game: game() })
    if (url.pathname === '/api/v1/games' && init?.method === 'POST') return json(201, { game: { ...game(), latest_version: 0 } })
    if (url.pathname === `/api/v1/games/${GAME.id}/releases`) {
      if (options.refuse === true) return json(413, { type: 'error', error: { type: 'invalid_request_error', message: 'A release may be at most 2048 MB.' } })
      modes.push(url.searchParams.get('multiplayer'))
      addons.push(url.searchParams.get('multiplayer_addon'))
      voices.push(url.searchParams.get('voice'))
      versions++
      const release = { version: versions, url: `${GAME.url}?v=${String(versions)}` }
      // A version without a Web build is its first desktop build, which the upload names.
      const platform = url.searchParams.get('platform')
      return json(201, platform === null
        ? { game: game(), release: { ...release, play_url: `${ORIGIN}/game-files/${GAME.id}/${String(versions)}/index.html`, total_bytes: 12 } }
        : { game: game(), release: { ...release, play_url: null, total_bytes: 0 }, download: download(platform, versions) })
    }
    const added = /^\/api\/v1\/games\/[^/]+\/releases\/(\d+)\/downloads\/([a-z]+)$/u.exec(url.pathname)
    if (added !== null && init?.method === 'PUT') return json(200, { game: game(), download: download(added[2] as string, Number(added[1])) })
    return await multiplayer.fetch(input, init)
  }
  return { ...multiplayer, fetch: fetchSite, modes, addons, voices }
}

async function dependencies(fetchSite: typeof fetch, options: { readonly server?: 'fail' | 'none'; readonly desktop?: 'fail' } = {}) {
  // The configuration and the add-on's plugin.cfg each export saw.
  const configs: Record<'web' | 'desktop' | 'server' | 'plugin', string | undefined> = { web: undefined, desktop: undefined, server: undefined, plugin: undefined }
  // Release folders and temporary files of their own, as on a computer of their own.
  const own = await mkdtemp(join(tmpdir(), 'dsh-wasd-multiplayer-release-'))
  scratch.push(own)
  const deps: ReleaseDependencies = {
    access: () => Promise.resolve({ origin: ORIGIN, token: TOKEN }),
    async exportWeb(projectDir, outputDir): Promise<GodotWebExport> {
      configs.web = await readFile(join(projectDir, 'wasd_multiplayer.cfg'), 'utf8').catch(() => undefined)
      configs.plugin = await readFile(join(projectDir, 'addons', 'wasd_multiplayer', 'plugin.cfg'), 'utf8').catch(() => undefined)
      await mkdir(outputDir, { recursive: true })
      for (const name of ['index.html', 'index.js', 'index.wasm', 'index.pck']) await writeFile(join(outputDir, name), name)
      return {
        projectDir, outputDir, entry: 'index.html', totalBytes: 12, fileName: 'Arena', warnings: [],
        files: ['index.html', 'index.js', 'index.pck', 'index.wasm'].map(path => ({ path, bytes: 3 })),
      }
    },
    ...options.server === 'none' ? {} : {
      async exportServer(projectDir: string, outputDir: string): Promise<GodotServerExport> {
        configs.server = await readFile(join(projectDir, 'wasd_multiplayer.cfg'), 'utf8')
        if (options.server === 'fail') throw new Error('The Godot dedicated server export ended (exit code 1) without writing server.x86_64.')
        await rm(outputDir, { recursive: true, force: true })
        await mkdir(outputDir, { recursive: true })
        await writeFile(join(outputDir, 'server.x86_64'), 'ELF')
        await writeFile(join(outputDir, 'libsteer.so'), 'so')
        return { projectDir, outputDir, binary: 'server.x86_64', bytes: 3, files: [{ path: 'libsteer.so', bytes: 2 }, { path: 'server.x86_64', bytes: 3 }], warnings: [] }
      },
    },
    async exportDesktop(projectDir, platform, outputDir): Promise<GodotDesktopExport> {
      configs.desktop = await readFile(join(projectDir, 'wasd_multiplayer.cfg'), 'utf8').catch(() => undefined)
      configs.plugin = await readFile(join(projectDir, 'addons', 'wasd_multiplayer', 'plugin.cfg'), 'utf8').catch(() => undefined)
      if (options.desktop === 'fail') throw new Error(`The Godot ${platform} export ended (exit code 1) without writing Arena.zip.`)
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, 'Arena.zip'), `${platform} build`)
      return { projectDir, platform, outputDir, entry: 'Arena.zip', bytes: `${platform} build`.length, warnings: [] }
    },
    fetch: fetchSite,
    folders: new ReleaseFolders(join(own, 'release-folders')),
    tempDir: own,
  }
  return { deps, configs }
}

describe('releases of multiplayer games', () => {
  it('export the server build of a dedicated game after the desktop builds and store it with the new version', async () => {
    const dir = await multiplayerProject({ config: '[wasd]\nmode="dedicated"\nmax_players=20\ngame_id=""\n' })
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    const released = await releaseGame({ projectDir: dir }, deps, signal)
    expect(released).toMatchObject({ version: 3, serverBuild: { version: 3, bytes: expect.any(Number) as number } })
    expect(site.builds).toEqual([{ game: GAME.id, version: '3', files: ['libsteer.so', 'server.x86_64'] }])
    // The project was linked, so the desktop builds already name its game and its site.
    for (const text of [configs.desktop, configs.server]) {
      expect(parseMultiplayerConfig(text ?? '')).toEqual({ mode: 'dedicated', maxPlayers: 20, apiOrigin: ORIGIN, appOrigin: ORIGIN, gameId: GAME.id, version: 0 })
    }
  })

  it('keep the configuration\'s other keys, sections, and comments when they point it at the game', async () => {
    const config = '; Our tuning.\n[wasd]\n\nmode="dedicated"\nsite_origins=["https://play.studio.test"]\ncount_traffic=false\nserver_fps=30\nserver_idle_fps=5\n\n[studio]\nbuild="nightly"\n'
    const dir = await multiplayerProject({ config })
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    await releaseGame({ projectDir: dir }, deps, signal)
    const written = await readFile(join(dir, 'wasd_multiplayer.cfg'), 'utf8')
    expect(written).toBe(`; Our tuning.\n[wasd]\n\nmode="dedicated"\nsite_origins=["https://play.studio.test"]\ncount_traffic=false\nserver_fps=30\nserver_idle_fps=5\nmax_players=8\napi_origin="${ORIGIN}"\napp_origin="${ORIGIN}"\ngame_id="${GAME.id}"\nversion=0\n\n[studio]\nbuild="nightly"\n`)
    for (const text of [configs.desktop, configs.server]) expect(text).toBe(written)
  })

  it('make a dedicated game\'s first release create the game before the builds export, so every build names it', async () => {
    const dir = await multiplayerProject({ linked: false, config: '[wasd]\nmode="dedicated"\n' })
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    await releaseGame({ projectDir: dir, web: true }, deps, signal)
    for (const text of [configs.web, configs.desktop, configs.server]) expect(text).toContain(`game_id="${GAME.id}"`)
    expect(await readFile(join(dir, 'wasd_multiplayer.cfg'), 'utf8')).toContain(`game_id="${GAME.id}"`)
  })

  it('point a player-hosted game\'s first release at the release\'s site before the export, and at the new game after the upload', async () => {
    const dir = await multiplayerProject({ linked: false, config: '[wasd]\nmode="player_hosted"\napi_origin="https://setup.example"\n' })
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    await releaseGame({ projectDir: dir }, deps, signal)
    expect(parseMultiplayerConfig(configs.desktop ?? '')).toMatchObject({ apiOrigin: ORIGIN, appOrigin: ORIGIN, gameId: '' })
    expect(configs.desktop).not.toContain('setup.example')
    expect(await readFile(join(dir, 'wasd_multiplayer.cfg'), 'utf8')).toContain(`game_id="${GAME.id}"`)
  })

  it('bring an older, unchanged WASD Multiplayer add-on up to date before the export, and say so', async () => {
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const addon = await olderAddon(dir)
    await writeFile(join(addon, 'examples', 'lobby_menu.gd'), 'extends Control\n')
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    const released = await releaseGame({ projectDir: dir }, { ...deps, addonSource: ADDON_SOURCE }, signal)
    const shipped = await readFile(join(ADDON_SOURCE, 'plugin.cfg'), 'utf8')
    const version = pluginVersion(shipped) ?? ''
    expect(configs.plugin).toBe(shipped)
    expect(released.warnings).toContain(`This project's WASD Multiplayer add-on was 1.2.0; the release updated it to ${version} before the export. The add-on files the game changed or added stayed as they were: examples/lobby_menu.gd.`)
    // The site learns the add-on that the builds carry.
    expect(site.addons).toEqual([version])
    // A release of a project without the add-on's folder, from a computer of its own, leaves the project as it is.
    const plain = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const own = await dependencies(site.fetch)
    expect((await releaseGame({ projectDir: plain }, { ...own.deps, addonSource: ADDON_SOURCE }, signal)).warnings).toEqual([])
    expect(own.configs.plugin).toBeUndefined()
    expect(site.modes).toEqual(['player_hosted', 'player_hosted'])
    expect(site.addons).toEqual([version, null])
  })

  it('keep the voice chat of a game made with an add-on before 1.5.0 as that add-on ran it, and say how to change it', async () => {
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\nvoice="lobby"\n' })
    await olderAddon(dir)
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    const released = await releaseGame({ projectDir: dir }, { ...deps, addonSource: ADDON_SOURCE }, signal)
    const version = pluginVersion(await readFile(join(ADDON_SOURCE, 'plugin.cfg'), 'utf8')) ?? ''
    expect(released.warnings).toContain(`This project's WASD Multiplayer add-on was 1.2.0; the release updated it to ${version} before the export. Since WASD Multiplayer 1.5.0, voice chat turns on by itself as a player hosts or joins, with an open microphone. This game was made with an earlier add-on, so the release kept its voice chat as it was by writing voice_auto_start=false and voice_push_to_talk="voice_talk" into res://wasd_multiplayer.cfg. To use the new defaults, make the game's voice controls fit them, such as its push-to-talk hint, then remove those keys.`)
    // The builds carry the keys, and a later release has nothing to keep.
    expect(parseMultiplayerConfig(configs.desktop ?? '')).toMatchObject({ voice: 'lobby', voiceAutoStart: false, voicePushToTalk: 'voice_talk' })
    const again = await dependencies(site.fetch)
    expect((await releaseGame({ projectDir: dir }, { ...again.deps, addonSource: ADDON_SOURCE }, signal)).warnings).toEqual([])
    // A game without voice chat gets no voice keys.
    const quiet = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    await olderAddon(quiet)
    const plain = await dependencies(site.fetch)
    await releaseGame({ projectDir: quiet }, { ...plain.deps, addonSource: ADDON_SOURCE }, signal)
    expect(plain.configs.desktop).not.toContain('voice')
  })

  it('build with an older add-on whose own code the game changed, and say what to ask the user', async () => {
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const addon = await olderAddon(dir)
    await writeFile(join(addon, 'wasd_multiplayer.gd'), 'extends Node\n')
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    const released = await releaseGame({ projectDir: dir }, { ...deps, addonSource: ADDON_SOURCE }, signal)
    const version = pluginVersion(await readFile(join(ADDON_SOURCE, 'plugin.cfg'), 'utf8')) ?? ''
    expect(configs.plugin).toBe(PLUGIN_1_2_0)
    expect(released.warnings).toContain(`This project's WASD Multiplayer add-on is 1.2.0, older than WASD Engine's ${version}, and the game changed the add-on's own code (wasd_multiplayer.gd), so the release built the game with it as it is. Ask the user whether to call wasd_multiplayer_setup, which replaces the add-on's own files with ${version}'s, first keeping the ones the game changed in a backup folder that its result names, and keeps the files the game added and the example files it changed; then apply the game's changes again from that backup where ${version} still needs them.`)
    // The builds carry 1.2.0, and the site learns it.
    expect(site.addons).toEqual(['1.2.0'])
  })

  it('build with an older add-on whose folder leads outside the project as it is, say what to ask the user, and say nothing once that copy is current', async () => {
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const shared = await mkdtemp(join(tmpdir(), 'dsh-wasd-addon-shared-'))
    scratch.push(shared)
    const addon = await olderAddon(shared)
    await mkdir(join(dir, 'addons'))
    await symlink(addon, join(dir, 'addons', 'wasd_multiplayer'))
    const site = releaseSite()
    const { deps, configs } = await dependencies(site.fetch)
    const released = await releaseGame({ projectDir: dir }, { ...deps, addonSource: ADDON_SOURCE }, signal)
    const version = pluginVersion(await readFile(join(ADDON_SOURCE, 'plugin.cfg'), 'utf8')) ?? ''
    expect(released.warnings).toContain(`This project's addons/wasd_multiplayer leads outside the project, to ${await realpath(addon)}, so the release built the game with the WASD Multiplayer add-on 1.2.0 there as it is: updating it to WASD Engine's ${version} would change it for every project that links there. Ask the user whether to make addons/wasd_multiplayer a folder of the project with its own copy of those files, so that releases can update the add-on.`)
    // The builds carry the shared copy, 1.2.0, and the site learns it.
    expect(configs.plugin).toBe(PLUGIN_1_2_0)
    expect(await readFile(join(addon, 'plugin.cfg'), 'utf8')).toBe(PLUGIN_1_2_0)
    // Once whoever owns the shared copy brings it up to date, releases have nothing to say of it.
    await cp(ADDON_SOURCE, addon, { recursive: true })
    const again = await releaseGame({ projectDir: dir }, { ...(await dependencies(site.fetch)).deps, addonSource: ADDON_SOURCE }, signal)
    expect(again.warnings.filter(warning => warning.includes('WASD Multiplayer'))).toEqual([])
    expect(site.addons).toEqual(['1.2.0', version])
  })

  it('name only a major.minor.patch add-on version to the site, and none for a game that plays offline', async () => {
    const site = releaseSite()
    const release = async (version: string | undefined, config?: string) => {
      const dir = await multiplayerProject(config === undefined ? {} : { config })
      const addon = await olderAddon(dir)
      const plugin = join(addon, 'plugin.cfg')
      if (version === undefined) await rm(plugin)
      else await writeFile(plugin, PLUGIN_1_2_0.replace('1.2.0', version))
      await releaseGame({ projectDir: dir }, (await dependencies(site.fetch)).deps, signal)
    }
    const hosted = '[wasd]\nmode="player_hosted"\n'
    for (const version of ['1.2.0-dev', '1.2', '123456789.12345.1', undefined, '10.20.30']) await release(version, hosted)
    // A game without a mode plays offline and names neither.
    await release('1.2.0')
    expect(site.modes).toEqual(['player_hosted', 'player_hosted', 'player_hosted', 'player_hosted', 'player_hosted', null])
    expect(site.addons).toEqual([null, null, null, null, '10.20.30', null])
  })

  it('name the voice chat mode of a game that has one, and none for a game without voice or offline', async () => {
    const site = releaseSite()
    for (const config of ['[wasd]\nmode="player_hosted"\nvoice="proximity"\n', '[wasd]\nmode="dedicated"\nvoice=""\n', '[wasd]\nmode="player_hosted"\n']) {
      await releaseGame({ projectDir: await multiplayerProject({ config }) }, (await dependencies(site.fetch)).deps, signal)
    }
    await releaseGame({ projectDir: await multiplayerProject() }, (await dependencies(site.fetch)).deps, signal)
    expect(site.voices).toEqual(['proximity', null, null, null])
  })

  it('take the mode and the voice chat that Project Settings set, under the file\'s keys, and write no voice key into the file', async () => {
    const site = releaseSite()
    const dir = await multiplayerProject({ config: '[wasd]\nmax_players=6\n' })
    await appendFile(join(dir, 'project.godot'), '\n[wasd_multiplayer]\n\nconfig/mode="player_hosted"\nconfig/max_players=4\nconfig/voice="party"\n')
    const { deps, configs } = await dependencies(site.fetch)
    await releaseGame({ projectDir: dir }, deps, signal)
    expect(site.modes).toEqual(['player_hosted'])
    expect(site.voices).toEqual(['party'])
    expect(parseMultiplayerConfig(configs.desktop ?? '')).toEqual({ mode: 'player_hosted', maxPlayers: 6, apiOrigin: ORIGIN, appOrigin: ORIGIN, gameId: GAME.id, version: 0 })
  })

  it('say in the failure of a later step that the release updated the add-on, which the next release no longer says', async () => {
    const version = pluginVersion(await readFile(join(ADDON_SOURCE, 'plugin.cfg'), 'utf8')) ?? ''
    const note = `This project's WASD Multiplayer add-on was 1.2.0; the release updated it to ${version} before the export.`
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    await olderAddon(dir)
    const failedExport = { ...(await dependencies(releaseSite().fetch, { desktop: 'fail' })).deps, addonSource: ADDON_SOURCE }
    const exportFailure = await releaseGame({ projectDir: dir }, failedExport, signal).catch((error: unknown) => error)
    expect(exportFailure).toBeInstanceOf(ReleaseError)
    expect((exportFailure as Error).message).toBe(`The Godot windows export ended (exit code 1) without writing Arena.zip.\n${note}`)
    expect(((exportFailure as Error).cause as Error).message).toBe('The Godot windows export ended (exit code 1) without writing Arena.zip.')
    // The add-on is up to date now, so a refused upload after it has nothing to say of it.
    const refusing = releaseSite({ refuse: true })
    await expect(releaseGame({ projectDir: dir }, { ...(await dependencies(refusing.fetch)).deps, addonSource: ADDON_SOURCE }, signal))
      .rejects.toThrow(/^WASD Engine could not store the release: A release may be at most 2048 MB\.$/u)

    const other = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    await olderAddon(other)
    await expect(releaseGame({ projectDir: other }, { ...(await dependencies(refusing.fetch)).deps, addonSource: ADDON_SOURCE }, signal))
      .rejects.toThrow(`WASD Engine could not store the release: A release may be at most 2048 MB.\n${note}`)
  })

  it('release nothing when a dedicated game\'s server build fails, and store none for a player-hosted game', async () => {
    const dedicated = await multiplayerProject({ config: '[wasd]\nmode="dedicated"\n' })
    const site = releaseSite()
    await expect(releaseGame({ projectDir: dedicated }, (await dependencies(site.fetch, { server: 'fail' })).deps, signal)).rejects.toThrow(
      'Nothing was released: the game\'s dedicated server build failed, and no player could join a version without one: The Godot dedicated server export ended (exit code 1) without writing server.x86_64.')
    await expect(releaseGame({ projectDir: dedicated }, (await dependencies(site.fetch, { server: 'none' })).deps, signal)).rejects.toThrow(
      'Nothing was released: the game\'s dedicated server build failed, and no player could join a version without one: this WASD Engine cannot export dedicated server builds.')
    expect(site.modes).toEqual([])
    const hosted = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const { deps, configs } = await dependencies(site.fetch)
    expect((await releaseGame({ projectDir: hosted }, deps, signal)).serverBuild).toBeUndefined()
    expect(configs.server).toBeUndefined()
    expect(site.builds).toEqual([])
    // Each upload names its mode, so the site plays an online version only while it is the latest.
    expect(site.modes).toEqual(['player_hosted'])
  })

  it('give a player-hosted game without voice chat the native extensions its desktop builds lack, and release no desktop-only version without them', async () => {
    const extensions = await mkdtemp(join(tmpdir(), 'dsh-wasd-native-release-'))
    scratch.push(extensions)
    await writeNativeExtensions(extensions)
    const dir = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\n' })
    const site = releaseSite()
    const { deps } = await dependencies(site.fetch)
    // Whether each desktop export found webrtc-native, which the lobbies of its desktop build connect through.
    const exported: boolean[] = []
    const watched: ReleaseDependencies = {
      ...deps,
      nativeExtensions: () => Promise.resolve(extensions),
      async exportDesktop(projectDir, platform, outputDir, exportSignal) {
        exported.push(await readFile(join(projectDir, 'addons', 'wasd_native', 'webrtc.gdextension'), 'utf8').then(() => true, () => false))
        return await deps.exportDesktop(projectDir, platform, outputDir, exportSignal)
      },
    }
    const released = await releaseGame({ projectDir: dir }, watched, signal)
    expect(exported).toEqual([true, true])
    expect(released.warnings).toEqual([
      'The project lacked the native extensions that desktop builds of this game need for online play, so they were added to addons/wasd_native before the export.',
    ])
    // A project that holds them keeps its copy, and the result says nothing of them.
    const kept = await releaseGame({ projectDir: dir }, { ...watched, nativeExtensions: () => Promise.reject(new Error('not asked')) }, signal)
    expect(kept.warnings).toEqual([])
    expect(exported).toEqual([true, true, true, true])
    // A copy without a library that its extension files name, as a Windows DLL that a repository left out, is replaced.
    const dll = join(dir, 'addons', 'wasd_native', nativeLibraries('webrtc')[1])
    await rm(dll)
    const repaired = await releaseGame({ projectDir: dir }, watched, signal)
    expect(repaired.warnings).toEqual(released.warnings)
    expect(await readFile(dll, 'utf8')).toBe('pe')

    // Without them, a version without its Web build would have no online play, so nothing is released.
    const bare = await multiplayerProject({ config: '[wasd]\nmode="player_hosted"\nvoice="lobby"\n' })
    const failing: ReleaseDependencies = {
      ...(await dependencies(site.fetch)).deps,
      nativeExtensions: () => Promise.reject(new Error('the native extensions archive did not download (HTTP 404)')),
    }
    await expect(releaseGame({ projectDir: bare }, failing, signal)).rejects.toThrow(new ReleaseError(
      'Nothing was released: desktop builds of this player-hosted game need the native extensions in addons/wasd_native for online play, and they could not be added, since the native extensions archive did not download (HTTP 404), so no player could play this version online. Release again later, or, if the user agrees, with web set to true, so that players play online in the Web build.',
    ))
    expect(site.modes).toEqual(['player_hosted', 'player_hosted', 'player_hosted'])
    // With its Web build, players play the version online there.
    const web = await releaseGame({ projectDir: bare, web: true }, failing, signal)
    expect(web.warnings).toEqual([
      'Desktop builds of this game get no online play or voice chat for now, since the native extensions archive did not download (HTTP 404); Web builds have them.',
    ])
    expect(site.modes).toEqual(['player_hosted', 'player_hosted', 'player_hosted', 'player_hosted'])
  })
})
