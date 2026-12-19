/**
 * WASD Engine's own build of Unreal Engine as a Mac without Unreal Engine and Xcode gets it: downloaded from a loopback
 * copy of its release once the user accepted Epic's license, then a Blueprint game made from a template, changed in the
 * windowless editor, played, and packaged, and C++ refused. The suite skips unless `WASD_UNREAL_RELEASE_DIR` names the
 * folder in which `wasdengine/unreal/build.sh` made the release. The plugin takes a build of the source checkout in
 * `runtime/` instead, so that folder must be moved aside, and on a Mac with Xcode a sandbox that hides it shows what other
 * Macs see, as the package's Dev Note shows. `WASD_UNREAL_CACHE_DIR` keeps the download and Unreal's shaders for the next
 * run, which without it go to a temporary folder. No process opens a window.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { materializePayload } from '@deepseek-ai/dsh-app-mcp'
import type { GameEngineView } from '@deepseek-ai/dsh-game-engines'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EPIC_TERMS } from '../src/own-build.ts'
import { callTool, compose, text, type Composition } from './composition.ts'

const releaseRoot = process.env.WASD_UNREAL_RELEASE_DIR ?? ''
const cacheRoot = process.env.WASD_UNREAL_CACHE_DIR ?? ''

/** A first start compiles the shaders of everything that the template draws. */
const START_MS = 20 * 60_000

const LEVEL = '/Game/ThirdPerson/Lvl_ThirdPerson'

/** The location of the player's pawn, in whole centimeters. */
const PLAYER = '[round(v) for v in unreal.GameplayStatics.get_player_pawn(world, 0).get_actor_location().to_tuple()]'

const packageFolder = dirname(dirname(fileURLToPath(import.meta.url)))

/** The release's files, and its manifest with their addresses on a loopback server. */
interface Release {
  readonly server: Server
  readonly manifestUrl: string
  readonly sha256: string
}

/** Serve the manifest of a version of the plugin's source and the files that it lists. */
async function serveRelease(folder: string, source: string): Promise<Release> {
  const manifest = await readFile(join(folder, `manifest-${source}.json`), 'utf8')
  let served = ''
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname.slice(1))
    if (name === 'manifest.json') {
      response.end(served)
      return
    }
    if (!/^[\w.-]+\.tar\.xz$/u.test(name)) {
      response.writeHead(404).end()
      return
    }
    createReadStream(join(folder, name)).on('error', () => { response.writeHead(404).end() }).pipe(response)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  served = manifest.replaceAll(/"url": "[^"]*\/([^/"]+)"/gu, `"url": "http://127.0.0.1:${String(port)}/$1"`)
  return { server, manifestUrl: `http://127.0.0.1:${String(port)}/manifest.json`, sha256: createHash('sha256').update(served).digest('hex') }
}

describe.skipIf(releaseRoot === '')('WASD Engine\'s own build of Unreal Engine', { timeout: START_MS, retry: 0 }, () => {
  let root = ''
  let release: Release
  let composition: Composition
  /** Whether an earlier run left the build in the cache. */
  let cached = false

  /** Call a tool that must succeed, and return its text. */
  const call = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const result = await callTool(composition, name, args)
    expect(result.isError, text(result)).not.toBe(true)
    return text(result)
  }

  beforeAll(async () => {
    await expect(access(join(packageFolder, 'runtime')), 'move the source checkout\'s build in runtime/ aside').rejects.toThrow()
    root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-unreal-own-e2e-')))
    const source = basename(dirname(await materializePayload(pathToFileURL(join(packageFolder, 'plugin')), join(root, 'source'))))
    release = await serveRelease(releaseRoot, source)
    const cache = cacheRoot === '' ? join(root, 'cache') : cacheRoot
    await mkdir(join(cache, 'zen'), { recursive: true })
    // A cache keeps the build and the shaders; every run asks for Epic's license anew.
    await rm(join(cache, 'unreal', 'agreement.json'), { force: true })
    cached = await access(join(cache, 'unreal', 'engine')).then(() => true, () => false)
    composition = await compose({
      root,
      config: {
        engineRoot: '', dataRoot: join(cache, 'unreal'), ownBuildManifestUrl: release.manifestUrl, ownBuildManifestSha256: release.sha256,
        engineArgs: [`-ZenDataPath=${join(cache, 'zen')}`],
      },
    })
  })

  afterAll(async () => {
    await composition.cleanup()
    release.server.close()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }, 60_000)

  it('asks for Epic\'s license, then downloads and installs the build', async () => {
    const { gameEngines } = composition.ctx
    const watch = new AbortController()
    const views: GameEngineView[] = []
    const following = (async () => {
      try {
        for await (const view of gameEngines.follow(watch.signal)) views.push(...view.engines.filter(engine => engine.id === 'unreal'))
      } catch (error) {
        // The follow ends with the abort of its signal below.
        if (!watch.signal.aborted) throw error
      }
    })()
    try {
      const refused = await callTool(composition, 'unreal_project', { name: 'Early', template: 'blank', project: 'early' })
      expect(refused.isError).toBe(true)
      expect(text(refused)).toContain('the user accepts Epic\'s license for it in Settings › General')
      const ready = await gameEngines.acceptTerms('unreal', EPIC_TERMS.version, new AbortController().signal)
      expect(ready).toMatchObject({ id: 'unreal', state: 'ready', version: '5.9.0', terms: EPIC_TERMS })
    } finally {
      watch.abort()
      await following
    }
    expect(views[0]).toMatchObject({ state: 'missing', needs: 'agreement', terms: EPIC_TERMS })
    const phases = views.flatMap(view => view.state === 'installing' ? [view.progress?.phase] : [])
    if (!cached) expect(phases).toEqual(expect.arrayContaining(['downloading', 'extracting']))
  }, 2 * START_MS)

  it('makes a game with Blueprints, changes its level in the editor, plays it, and packages it', async () => {
    expect(await call('unreal_project', { name: 'Walker', template: 'third_person', project: 'walker' })).toContain(`Its game opens ${LEVEL}.`)
    const edited = await call('unreal_edit', {
      calls: [
        { tool: 'LevelToolset.LoadLevel', args: { levelPath: LEVEL } },
        { tool: 'LevelToolset.AddToSceneFromAsset', args: { assetPath: '/Engine/BasicShapes/Cone', name: 'Signpost', xform: { translation: { x: 600, y: 0, z: 200 } } } },
      ],
    })
    expect(edited).not.toContain('failed')

    expect(await call('unreal_run', {})).toContain('runs in Unreal Engine 5.9.0 in WASD Engine\'s own build, a fork of Unreal Engine maintained independently of Epic Games')
    const played = await call('unreal_play', {
      steps: [
        { label: 'shape', python: '[a.static_mesh_component.static_mesh.get_name() for a in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.StaticMeshActor) if a.static_mesh_component.static_mesh].count("Cone")' },
        { label: 'before', python: PLAYER },
        { label: 'walk', events: [{ key: 'W', hold: 0.5 }], wait: 0.8 },
        { label: 'after', python: PLAYER },
      ],
    })
    const [cones, before, after] = [...played.matchAll(/^ {3}value (.+)$/gmu)]
      .map(match => JSON.parse(match[1] as string) as number | number[])
    expect(cones).toBe(1)
    const [[fromX, fromY], [toX, toY]] = [before as [number, number], after as [number, number]]
    expect(Math.hypot(toX - fromX, toY - fromY)).toBeGreaterThan(50)
    expect(played).toContain('No new errors or warnings.')
    expect(await call('unreal_stop', { editor: true })).toBe('Stopped the game and the editor.')

    const packaged = /^Packaged the game: (.+)$/u.exec(await call('unreal_package', { configuration: 'development' }))?.[1] ?? ''
    expect(basename(packaged)).toBe('Walker.app')
    const files = (await readdir(packaged, { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile()).map(({ name }) => name)
    expect(files).toContain('Walker')
    expect(files.some(name => name.endsWith('.pak') || name.endsWith('.ucas'))).toBe(true)
    expect(files.filter(name => /wasd/iu.test(name))).toEqual([])
    expect(await readFile(join(packaged, 'Contents', 'Info.plist'), 'utf8')).toContain('<string>Walker</string>')
  }, 3 * START_MS)

  it('refuses C++, which needs compilers', async () => {
    const refused = await callTool(composition, 'unreal_project', { name: 'Coded', template: 'third_person', project: 'coded', cpp: true })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain('comes without compilers, so its games are made with Blueprints alone')
  })
})
