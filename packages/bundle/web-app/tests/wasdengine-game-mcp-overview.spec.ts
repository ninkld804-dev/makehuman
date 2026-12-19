/**
 * WASDEngine fork drift spec for the overview that is the instructions of WASD Engine's MCP server: every plugin that
 * a shipped profile template mounts and whose source registers a game MCP provider gets its real provider here, from
 * its factory or its own `apply`, and with all of them the overview fits in the 4,096 characters that Claude Code passes
 * to its model, its first paragraph in the 512 that Codex reads on their own, what an agent must do comes before the
 * plugin list, and the line that says the instructions end there comes last. A mounted provider plugin that this spec
 * does not build fails it. With both game engines offered, the instructions and the result of `create_game_project` say
 * how a game starts with each, and the `project.godot` settings among it name the Godot release of the shipped runtime.
 * `wasdengine/FORK.md` (repository root) lists this spec.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { feedbackMcpProvider } from '@deepseek-ai/dsh-agent-feedback/src/mcp.ts'
import { bundlePatchPaths, composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { ambientCgMcpProvider } from '@deepseek-ai/dsh-ambientcg/src/mcp.ts'
import { referenceMcpProvider } from '@deepseek-ai/dsh-art-references/src/mcp.ts'
import * as Blender from '@deepseek-ai/dsh-blender'
import { Devlog } from '@deepseek-ai/dsh-devlog/src/devlog.ts'
import { devlogMcpProvider } from '@deepseek-ai/dsh-devlog/src/mcp.ts'
import * as ElevenLabs from '@deepseek-ai/dsh-elevenlabs'
import { elevenLabsMcpProvider } from '@deepseek-ai/dsh-elevenlabs/src/mcp.ts'
import { loadCatalog, loadGuides } from '@deepseek-ai/dsh-game-addons/src/catalog.ts'
import { gameAddonMcpProvider } from '@deepseek-ai/dsh-game-addons/src/mcp.ts'
import { assetMcpProvider } from '@deepseek-ai/dsh-game-assets/src/mcp.ts'
import { audioMcpProvider } from '@deepseek-ai/dsh-game-audio/src/mcp.ts'
import type { GameMcpProvider } from '@deepseek-ai/dsh-game-mcp'
import { engineProviders, GameToolCatalog, OVERVIEW_LIMIT } from '@deepseek-ai/dsh-game-mcp/src/catalog.ts'
import * as Gimp from '@deepseek-ai/dsh-gimp'
import GodotController from '@deepseek-ai/dsh-godot'
import { godotMcpProvider } from '@deepseek-ai/dsh-godot/src/mcp.ts'
import * as GraphicsReview from '@deepseek-ai/dsh-graphics-review'
import { graphicsReviewMcpProvider } from '@deepseek-ai/dsh-graphics-review/src/mcp.ts'
import { imageMcpProvider } from '@deepseek-ai/dsh-image-generation/src/mcp.ts'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { polyHavenMcpProvider } from '@deepseek-ai/dsh-polyhaven/src/mcp.ts'
import * as SuperCollider from '@deepseek-ai/dsh-supercollider'
import * as Unreal from '@deepseek-ai/dsh-unreal'
import { unrealMcpProvider } from '@deepseek-ai/dsh-unreal/src/mcp.ts'
import { MCP_SURFACE, MULTIPLAYER_MCP_INSTRUCTIONS, multiplayerMcpTools, multiplayerToolDefinitions } from '@deepseek-ai/dsh-wasd-plugins/src/multiplayer-tools.ts'
import WasdPlugins from '@deepseek-ai/dsh-wasd-plugins'
import { wasdMcpProvider } from '@deepseek-ai/dsh-wasd-plugins/src/tools.ts'
import { expect, it, onTestFinished } from 'vitest'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)), '../../..')

/** Absolute folder that the plugins' configurations require; nothing is written there. */
const DATA = join(fileURLToPath(new URL('.', import.meta.url)), 'never-written')

/** The add-on catalog that the `game-addons` row of the game tools overlay reads. */
const ADDONS = fileURLToPath(new URL('../wasdengine/addons', import.meta.url))

/** The guides that the `game-addons` row of the game tools overlay serves with the catalog. */
const ROW_GUIDES = ['game-look', 'game-ui'].map(name => fileURLToPath(new URL(`../wasdengine/skills/${name}/SKILL.md`, import.meta.url)))

/** The fields of a workspace package manifest that this spec reads. */
interface Manifest {
  readonly name: string
  readonly dsh?: { readonly bundle?: { readonly patch: string | readonly string[] } }
}

function manifestOf(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest
}

/** Folder of every workspace package under `packages/<group>/<package>`, by package name. */
const packageDirs = new Map(readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })
  .filter(group => group.isDirectory())
  .flatMap(group => readdirSync(join(repoRoot, 'packages', group.name)).map(name => join(repoRoot, 'packages', group.name, name)))
  .filter(dir => existsSync(join(dir, 'package.json')))
  .map(dir => [manifestOf(dir).name, dir] as const))

/** The rows of a profile template, composed from its bundles' patch files in their order, as a Host composes them. */
function profileRows(bundles: readonly string[]): unknown[] {
  const layers = bundles.map((bundle) => {
    const dir = packageDirs.get(bundle)
    if (dir === undefined) throw new Error(`the profile bundle ${bundle} is no workspace package`)
    const patch = manifestOf(dir).dsh?.bundle?.patch ?? []
    return bundlePatchPaths(dir, { patch: typeof patch === 'string' ? [patch] : [...patch] })
      .flatMap(file => loadOverlayPatches('wasdengine-game-mcp-overview', file))
  })
  return composeEntries(layers, () => {})
}

/** The packages that rows mount, with the rows of groups and of agent presets' plugins, but not the disabled ones. */
function mountedPackages(rows: readonly unknown[]): string[] {
  return rows.flatMap((row) => {
    if (typeof row !== 'object' || row === null) return []
    const { name, disabled, config } = row as { readonly name?: unknown; readonly disabled?: unknown; readonly config?: unknown }
    if (disabled === true) return []
    const plugins = typeof config === 'object' && config !== null ? (config as { readonly plugins?: unknown }).plugins : undefined
    const nested = Array.isArray(config) ? config : Array.isArray(plugins) ? plugins : []
    return [...typeof name === 'string' ? [name] : [], ...mountedPackages(nested)]
  })
}

/**
 * Whether a package's source registers a game MCP provider: a `gameMcp.provide()` call, as the native tool plugins make,
 * or the `gameMcp` identity that an app plugin passes to `@deepseek-ai/dsh-app-mcp`. Comments that name either do not count.
 */
function registersProvider(dir: string): boolean {
  const src = join(dir, 'src')
  if (!existsSync(src)) return false
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.tsx?$/u.test(file) && !file.endsWith('.d.ts'))
    .some((file) => {
      const code = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:\\])\/\/.*$/gmu, '$1')
      return /\.gameMcp\.provide\(|\bgameMcp: \{/u.test(code)
    })
}

/** The provider that an app plugin registers from its own `apply`, with the MCP manager and the tool registry faked. */
async function appProvider(mount: (ctx: Context) => PromiseLike<unknown>): Promise<GameMcpProvider> {
  const provided: GameMcpProvider[] = []
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('mcpManager', { register: () => () => {}, list: () => [] })
  ctx.provide('tools', { definitions: () => [] })
  ctx.provide('gameMcp', { provide: (provider: GameMcpProvider) => { provided.push(provider); return () => {} } })
  await mount(ctx)
  const [provider, ...more] = provided
  if (provider === undefined || more.length > 0) throw new Error(`the plugin registered ${String(provided.length)} game MCP providers`)
  return provider
}

/** The Godot release that WASD Engine's Godot runtime runs, which the Godot provider's description names. */
function godotRelease(): string | undefined {
  const config = GodotController.Config({ dataRoot: join(DATA, 'godot') })
  return config.libgodotPath === '' ? /^(\d+\.\d+)(?=[.+-]|$)/u.exec(config.runtimeVersion)?.[1] : undefined
}

/** The real provider of each package whose plugin offers game MCP tools, by package name, in the order the app registers them. */
async function shippedProviders(): Promise<ReadonlyMap<string, GameMcpProvider>> {
  // The hosts serve tool calls, which this spec makes none of; the providers' descriptions are what the overview lists.
  const host = {} as never
  // The graphics review's host also sizes its tool's description, so it is the one the shipped configuration makes.
  const review = GraphicsReview.Config({})
  // ElevenLabs' speech and music tools take their time limits from its host when they are defined.
  const elevenLabs = ElevenLabs.Config({})
  const catalog = await loadCatalog(ADDONS)
  return new Map<string, GameMcpProvider>([
    ['@deepseek-ai/dsh-agent-feedback', feedbackMcpProvider(host)],
    ['@deepseek-ai/dsh-art-references', referenceMcpProvider(host)],
    ['@deepseek-ai/dsh-graphics-review', graphicsReviewMcpProvider({
      limits: {
        maxBytes: review.maxImageBytes, maxEdge: review.maxImageEdge, maxPixels: review.maxImagePixels, minPixels: review.minImagePixels,
      },
      timeoutMs: review.timeoutMs,
      memoryMs: review.reviewMemoryMs,
      now: Date.now,
      review: () => Promise.reject(new Error('no review in this spec')),
    })],
    ['@deepseek-ai/dsh-devlog', devlogMcpProvider(new Devlog({ maxMedia: 4, maxDetailsChars: 2000 }))],
    ['@deepseek-ai/dsh-elevenlabs', elevenLabsMcpProvider({
      generationTimeoutMs: elevenLabs.generationTimeoutMs, musicTimeoutMs: elevenLabs.musicTimeoutMs,
    } as never)],
    ['@deepseek-ai/dsh-image-generation', imageMcpProvider(host)],
    ['@deepseek-ai/dsh-polyhaven', polyHavenMcpProvider(host)],
    ['@deepseek-ai/dsh-ambientcg', ambientCgMcpProvider(host)],
    ['@deepseek-ai/dsh-game-audio', audioMcpProvider(host)],
    ['@deepseek-ai/dsh-godot', godotMcpProvider(host, () => Promise.reject(new Error('no runtime in this spec')), godotRelease())],
    ['@deepseek-ai/dsh-unreal', unrealMcpProvider(host, () => Promise.reject(new Error('no Unreal Engine in this spec')),
      Unreal.Config({ dataRoot: join(DATA, 'unreal') }).engineVersion)],
    ['@deepseek-ai/dsh-game-assets', assetMcpProvider(host)],
    // The Web and Desktop profiles offer the multiplayer tools, which choose the provider's longer description.
    ['@deepseek-ai/dsh-wasd-plugins', wasdMcpProvider([], { claim: () => Promise.resolve() },
      WasdPlugins.Config({ dataRoot: join(DATA, 'wasd-plugins') }).exploreUrl,
      multiplayerMcpTools(multiplayerToolDefinitions(host, MCP_SURFACE)), MULTIPLAYER_MCP_INSTRUCTIONS)],
    ['@deepseek-ai/dsh-blender', await appProvider(ctx => ctx.plugin(Blender, Blender.Config({ dataRoot: join(DATA, 'blender') })))],
    ['@deepseek-ai/dsh-gimp', await appProvider(ctx => ctx.plugin(Gimp, Gimp.Config({ dataRoot: join(DATA, 'gimp') })))],
    ['@deepseek-ai/dsh-supercollider', await appProvider(ctx => ctx.plugin(SuperCollider, SuperCollider.Config({ dataRoot: join(DATA, 'supercollider') })))],
    ['@deepseek-ai/dsh-game-addons', gameAddonMcpProvider({
      manager: { catalog }, guides: await loadGuides(ROW_GUIDES, catalog), project: () => Promise.reject(new Error('no project in this spec')),
    } as never)],
  ])
}

it('builds the provider of every plugin that a shipped profile mounts and whose source registers one', async () => {
  const mounted = new Set(Object.values(PROFILE_TEMPLATES).flatMap(({ bundles }) => mountedPackages(profileRows(bundles))))
  const offering = [...mounted].filter((name) => {
    const dir = packageDirs.get(name)
    return dir !== undefined && registersProvider(dir)
  })
  // The scan finds the providers of the game tool rows, so a plugin that offers tools and that this spec misses fails it.
  expect(offering).toContain('@deepseek-ai/dsh-godot')
  expect(offering).toContain('@deepseek-ai/dsh-blender')
  expect(offering.toSorted(), 'every mounted plugin that registers a game MCP provider, which shippedProviders() must build')
    .toEqual([...(await shippedProviders()).keys()].toSorted())
})

it('fits the overview of the shipped providers in what Claude Code passes to its model, what to do before the plugin list and the end marked', async () => {
  const providers = [...(await shippedProviders()).values()]
  const catalog = new GameToolCatalog(() => providers, () => {})
  const overview = catalog.overview()
  const paragraphs = overview.split('\n\n')
  expect(paragraphs).toHaveLength(5)
  expect(paragraphs[0]?.length).toBeLessThanOrEqual(512)
  // What an agent reads and sends, and how it makes a new game with helper agents, come before the plugin list.
  expect(paragraphs[1]).toMatch(/^Each message you send re-reads/u)
  expect(paragraphs[2]).toMatch(/^A new game takes three steps/u)
  const lines = providers.map(provider => `- ${provider.id}: ${provider.description}`)
  expect(paragraphs[3]?.split('\n')).toEqual(['What each plugin adds, by the id that starts its tools\' names:', ...lines])
  // The last line tells an agent that it has the instructions whole, so it does not go looking for the rest.
  expect(paragraphs[4]).toBe('These are the whole instructions.')
  // The overview sets no limit on an application's sessions, which would make an agent start its helpers in turns.
  expect(overview).not.toMatch(/sessions? at once/u)
  expect(providers.filter(provider => 'workers' in provider).map(provider => provider.id)).toEqual([])
  expect(overview.length, `the overview has ${String(overview.length)} characters`).toBeLessThanOrEqual(OVERVIEW_LIMIT)
  // The instructions are the overview alone: a guide after it would be cut, and an agent that sees a cut reads every guide.
  expect(catalog.instructions()).toBe(overview)
})

it('says how a new game starts with each game engine, Godot first with the release of the pinned runtime', async () => {
  const release = godotRelease()
  expect(release).toMatch(/^\d+\.\d+$/u)
  const providers = [...(await shippedProviders()).values()]
  const engines = engineProviders(providers)
  expect(engines.map(({ id }) => id)).toEqual(['godot', 'unreal'])
  expect(engines[0]?.engine.newProject).toContain(`config/features starting with "${String(release)}"`)
  expect(new GameToolCatalog(() => providers, () => {}).overview()).toContain(
    'create the project with create_game_project unless you have its folder, write project.godot, install the add-ons that fit (game_addons action search), '
    + 'or for Unreal Engine call unreal_project, and write a plan file: ',
  )
  // Each engine names its own tools, which the providers offer.
  for (const provider of engines) {
    const names = provider.tools().map(tool => tool.name)
    expect(names, provider.id).toContain(provider.engine.runTool)
    expect(names, provider.id).toContain(provider.engine.playTool)
  }
})
