/**
 * WASDEngine fork drift guard for the fork-owned patch files under the `wasdengine/` directories of dsh-base,
 * dsh-sdk-minimal, and dsh-web-app: every shipped profile template must compose the WASDEngine service rows
 * without warnings, every row the files patch must still exist upstream with the same package and config keys,
 * the WASDEngine origins must resolve from trusted environment layers only, the account menu's Feedback item must
 * open the WASDEngine issue tracker, whose new-issue page must offer only the fork's issue forms, first use must
 * show no DeepSeek Harness preview notice and create no default Workspace, so the Create game project dialog asks
 * for one, the game tool rows, the row of their Game tools tabs, the row of the Assets tab, and the rows of the Audio
 * tab and its audio tools must mount from web-app dependencies, each tool package must resolve the title, description,
 * and logo the tabs show, and the `gamedev` preset must be the default
 * and, beside `cordis`, the only shipped preset, named by the built-in copy, with its persona, its bundled skill root,
 * whose skills the `skill` tool returns within the tool-result pruner threshold, its todo continuation, and its new game
 * guidance, which the result of the game MCP server's `create_game_project` repeats without the request not to ask
 * questions.
 * `wasdengine/FORK.md` (repository root) runs this spec after every upstream merge.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as yaml from 'js-yaml'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { evaluate, isJsExpr, type EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import {
  bundlePatchPaths, composeEntries, initProfile, loadOverlayPatches, loadProfileDirectory, readPluginMeta, readProfileManifest,
} from '@deepseek-ai/dsh-app-boot'
import { codePointLength, DEFAULTS as PRUNER_DEFAULTS } from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import { createLaunchEnvironmentSnapshot, type LaunchEnvironmentLayerInput } from '@deepseek-ai/dsh-launch-environment'
import { HIDDEN_BUNDLES, PROFILE_TEMPLATES, PROTECTED_PLUGINS } from '@deepseek-ai/dsh-official-bundles'
import SkillRegistry, { renderSkillContent } from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import { MUSIC_RECORD_PATH } from '@deepseek-ai/dsh-elevenlabs/src/music-record.ts'
import { loadCatalog, loadGuides } from '@deepseek-ai/dsh-game-addons/src/catalog.ts'
import GameMcpServer from '@deepseek-ai/dsh-game-mcp'
import * as NewGameGuidance from '@deepseek-ai/dsh-new-game-guidance'
import * as TodoContinuation from '@deepseek-ai/dsh-todo-continuation'

const webAppDir = fileURLToPath(new URL('..', import.meta.url))
const repoRoot = resolve(webAppDir, '../../..')
const bundleRoot = join(repoRoot, 'packages/bundle')

/** The fork's patch files, by bundle package, in the order they close that bundle's `dsh.bundle.patch` list. */
const FORK_PATCHES: Readonly<Record<string, readonly string[]>> = {
  '@deepseek-ai/dsh-base': ['./wasdengine/gateway.cordis.patch.yml'],
  '@deepseek-ai/dsh-sdk-minimal': ['./wasdengine/gateway.cordis.patch.yml'],
  '@deepseek-ai/dsh-web-app': [
    './wasdengine/telemetry.cordis.patch.yml', './wasdengine/gamedev.cordis.patch.yml', './wasdengine/first-run.cordis.patch.yml',
    './wasdengine/game-tools.cordis.patch.yml',
  ],
}

/** The game tool rows the fork inserts into every Web and Desktop profile, by row id, with the package each mounts. */
const GAME_TOOLS: Readonly<Record<string, string>> = {
  ambientcg: '@deepseek-ai/dsh-ambientcg',
  blender: '@deepseek-ai/dsh-blender',
  elevenlabs: '@deepseek-ai/dsh-elevenlabs',
  'game-addons': '@deepseek-ai/dsh-game-addons',
  gimp: '@deepseek-ai/dsh-gimp',
  'game-engines': '@deepseek-ai/dsh-game-engines',
  godot: '@deepseek-ai/dsh-godot',
  unreal: '@deepseek-ai/dsh-unreal',
  'image-generation': '@deepseek-ai/dsh-image-generation',
  polyhaven: '@deepseek-ai/dsh-polyhaven',
  sculta: '@deepseek-ai/dsh-sculta',
  supercollider: '@deepseek-ai/dsh-supercollider',
}

/**
 * The memory and logical processors that each worker of an application counts against the computer, as expressions, by
 * row id: what one worker holds, in place of app-mcp's 8 GiB and 4 logical processors for every application.
 */
const WORKER_SIZES: Readonly<Record<string, { readonly memory: string; readonly bytes: number; readonly cores: number }>> = {
  blender: { memory: '3 * 1024 ** 3', bytes: 3_221_225_472, cores: 2 },
  gimp: { memory: '1024 ** 3', bytes: 1_073_741_824, cores: 1 },
  supercollider: { memory: '1024 ** 3', bytes: 1_073_741_824, cores: 1 },
}

/** The row that keeps which game engines the user builds games with, which starts without a choice. */
const GAME_ENGINES = 'game-engines'

/** The rows of the game engines and of their choice, which the user turns on and off in Settings instead of on the Game tools tab. */
const ENGINE_ROWS: readonly string[] = [GAME_ENGINES, 'godot', 'unreal']

/** The game tool rows without config: ambientCG and Poly Haven, which keep no files under the harness home and run with their defaults. */
const ASSET_LIBRARIES: readonly string[] = ['ambientcg', 'polyhaven']

/** The game tool row whose only config is the WASDEngine API origin: ElevenLabs, whose audio the API makes and charges. */
const ELEVENLABS = 'elevenlabs'

/** The other row whose only config is the WASDEngine API origin: image generation, whose images the API makes and charges. */
const IMAGE_GENERATION = 'image-generation'

/** The game tool row that reads the shipped add-on catalog and keeps the Blender add-on store, which the `blender` row names too. */
const GAME_ADDONS = 'game-addons'

/** The row the fork inserts after the game tools: the browser half of their Game tools tabs. */
const GAME_TOOLS_UI = { id: 'ui-game-tools', name: '@deepseek-ai/dsh-client-ui-game-tools' } as const

/** The row the fork inserts after the Game tools tabs: the right Sidebar's Assets tab, which shows the project's 2D and 3D art. */
const GAME_ASSETS_UI = { id: 'ui-game-assets', name: '@deepseek-ai/dsh-client-ui-game-assets' } as const
/** The agent's asset tools, whose pictures the Assets tab draws. */
const GAME_ASSETS = { id: 'game-assets', name: '@deepseek-ai/dsh-game-assets' } as const

/** The row the fork inserts after the asset tools: the right Sidebar's Audio tab, which plays the project's sounds. */
const GAME_AUDIO_UI = { id: 'ui-game-audio', name: '@deepseek-ai/dsh-client-ui-game-audio' } as const

/** The row the fork inserts after the Audio tab: the agent's audio tools, whose measurements the Audio tab makes. */
const GAME_AUDIO = { id: 'game-audio', name: '@deepseek-ai/dsh-game-audio' } as const

/** The row the fork inserts after the audio tools: the agent's reference tools, which find and save reference art for the art it makes. */
const ART_REFERENCES = { id: 'art-references', name: '@deepseek-ai/dsh-art-references' } as const
const GRAPHICS_REVIEW = { id: 'graphics-review', name: '@deepseek-ai/dsh-graphics-review' } as const

/** The row the fork inserts after the graphics review: the game's devlog, a dated entry for each substantive change. */
const DEVLOG = { id: 'devlog', name: '@deepseek-ai/dsh-devlog' } as const

/** The row the fork inserts after the devlog: versions of each game project, their restore and undo, and their backups to the account. */
const PROJECT_HISTORY = { id: 'project-history', name: '@deepseek-ai/dsh-project-history' } as const

/** The row the fork inserts after the reference tools: the MCP server through which other agents on the computer use the game tools. */
const GAME_MCP = { id: 'game-mcp', name: '@deepseek-ai/dsh-game-mcp' } as const

/** The row the fork inserts after the MCP server: the browser half of the MCP server, the setup for another agent. */
const GAME_MCP_UI = { id: 'ui-game-mcp', name: '@deepseek-ai/dsh-client-ui-game-mcp' } as const

/** The row the fork inserts last: WASD Engine Plugins, WASD Engine's own always-on features. */
const WASD_PLUGINS = { id: 'wasd-plugins', name: '@deepseek-ai/dsh-wasd-plugins' } as const

/** The row the fork's telemetry overlay inserts first: agents' feedback and their MCP tool usage, reported to WASDEngine. */
const AGENT_FEEDBACK = { id: 'agent-feedback', name: '@deepseek-ai/dsh-agent-feedback' } as const

/** Bundled skills shipped under `wasdengine/skills`. */
const SKILLS = ['devlog-video', 'game-design-doc', 'game-look', 'game-ui', 'godot-project', 'godot-web', 'multiplayer'] as const

/**
 * The bundled skill root inside the Windows app, which its installer puts under the user's `AppData\Local\Programs`,
 * for a user name of 20 characters, the longest a local Windows account takes: the longest default root of an
 * installed app, 26 characters longer than the macOS app's in `/Applications`. A `skill` tool result names the skill's
 * directory, so the length of this path counts toward the result that reaches the model.
 */
const INSTALLED_SKILL_ROOT = 'C:\\Users\\abcdefghijklmnopqrst\\AppData\\Local\\Programs\\WASD Engine\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-web-app\\wasdengine\\skills'

/** Production Platform origin when no trusted environment layer sets WASDENGINE_ORIGIN. */
const PLATFORM_ORIGIN = 'https://app.wasdengine.com'

/** Production API origin when no trusted environment layer sets WASDENGINE_ORIGIN. */
const API_ORIGIN = 'https://api.wasdengine.com'

/** The website's origin, whose Explore page the agents' instructions link when no trusted layer sets WASDENGINE_ORIGIN. */
const SITE_ORIGIN = 'https://wasdengine.com'

/** Rows that export to the DeepSeek OpenTelemetry collector; every one a profile mounts stays switched off. */
const COLLECTOR_ROWS = ['session-telemetry-otel', 'desktop-product-telemetry', 'product-analytics'] as const

/** Page the account menu's Feedback item opens, in place of the upstream default, DeepSeek's Feishu form. */
const FEEDBACK_URL = 'https://github.com/WASDEngine/WASD-Engine/issues/new'

/** Directory whose files GitHub's new-issue page reads. */
const ISSUE_TEMPLATE_DIR = join(repoRoot, '.github/ISSUE_TEMPLATE')

/** The fork's two issue forms and the template chooser configuration; upstream's templates are pruned. */
const ISSUE_TEMPLATES = ['bug-report.yml', 'config.yml', 'feature-request.yml'] as const

/** Each row the fork patches: the package upstream mounts there and the sources that declare its config keys. */
const TARGETS: Readonly<Record<string, { name: string; schema: readonly string[] }>> = {
  'deepseek-account': {
    name: '@deepseek-ai/dsh-deepseek-account',
    schema: ['packages/account/deepseek-account/src/index.ts'],
  },
  'llm-deepseek-account': {
    name: '@deepseek-ai/dsh-llm-deepseek-account',
    schema: ['packages/llm/llm-deepseek-account/src/config.ts', 'packages/llm/llm-deepseek/src/config.ts'],
  },
  'llm-deepseek': {
    name: '@deepseek-ai/dsh-llm-deepseek-api-key',
    schema: ['packages/llm/llm-deepseek-api-key/src/config.ts', 'packages/llm/llm-deepseek/src/config.ts'],
  },
  'session-log-deepseek': {
    name: '@deepseek-ai/dsh-session-log-deepseek',
    schema: ['packages/session/session-log-deepseek/src/index.ts'],
  },
  'session-telemetry-otel': { name: '@deepseek-ai/dsh-session-telemetry-otel', schema: [] },
  'desktop-product-telemetry': { name: '@deepseek-ai/dsh-host-product-telemetry-otel', schema: [] },
  'product-analytics': { name: '@deepseek-ai/dsh-client-product-analytics', schema: [] },
  'ui-settings-account': {
    name: '@deepseek-ai/dsh-client-ui-settings-account',
    schema: ['packages/client/ui-settings-account/src/index.ts'],
  },
  'agent-preset-registry': {
    name: '@deepseek-ai/dsh-agent-preset-registry',
    schema: ['packages/preset/agent-preset-registry/src/preset.ts'],
  },
  'workspace-controller': {
    name: '@deepseek-ai/dsh-api-workspace-controller',
    schema: ['packages/api/workspace-controller/src/index.ts'],
  },
  'ui-settings-models': {
    name: '@deepseek-ai/dsh-client-ui-settings-models',
    schema: ['packages/client/ui-settings-models/src/index.ts', 'packages/client/ui-settings-models/src/types.ts'],
  },
  web: { name: '@deepseek-ai/dsh-web', schema: ['packages/web/web/src/index.ts'] },
}

/**
 * Rows the fork configures only in the web-app bundle: the preset registry's default names the `gamedev` preset, which
 * only that bundle declares, so a profile without it keeps upstream's row.
 */
const WEB_APP_TARGETS: ReadonlySet<string> = new Set(['agent-preset-registry'])

/** Upstream config keys the fork deliberately replaces instead of restating. */
const REPLACED_KEYS: Readonly<Record<string, readonly string[]>> = {
  'agent-preset-registry': ['default'],
  // dsh-sdk-minimal names DEEPSEEK_API_KEY.
  'llm-deepseek': ['apiKeyEnv'],
  // Upstream fetches pages anonymously from the user's computer (http).
  web: ['fetchProvider'],
}

/** Rows of the `gamedev` preset that carry fork config, with the sources declaring the keys it sets. */
const PRESET_OWN_ROWS: Readonly<Record<string, readonly string[]>> = {
  persona: ['packages/preset/persona/src/index.ts'],
  'skill-filesystem': ['packages/skill/skill-filesystem/src/index.ts'],
}

interface BundleManifest {
  name: string
  files: string[]
  dependencies?: Record<string, string>
  dsh: { bundle: { patch: string | string[] } }
}

function manifest(dir: string): BundleManifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as BundleManifest
}

function patchList(dir: string): string[] {
  const { patch } = manifest(dir).dsh.bundle
  return typeof patch === 'string' ? [patch] : patch
}

/** Workspace directory of each bundle package under `packages/bundle`, by package name. */
const bundleDirs = new Map(readdirSync(bundleRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(bundleRoot, entry.name, 'package.json')))
  .map(entry => [manifest(join(bundleRoot, entry.name)).name, join(bundleRoot, entry.name)] as const))

function bundleDir(name: string): string {
  const dir = bundleDirs.get(name)
  if (dir === undefined) throw new Error(`profile bundle ${name} is not a package under packages/bundle`)
  return dir
}

/** One bundle's parsed patches, optionally without the fork's files. */
function bundleLayer(dir: string, omit: readonly string[] = []): PatchOptions[] {
  return bundlePatchPaths(dir, { patch: patchList(dir).filter(file => !omit.includes(file)) })
    .flatMap(file => loadOverlayPatches('wasdengine-overlay', file))
}

/** The parsed patches of the fork's own files in one bundle. */
function forkLayer(name: string): PatchOptions[] {
  return (FORK_PATCHES[name] ?? []).flatMap(file => loadOverlayPatches('wasdengine-overlay', join(bundleDir(name), file)))
}

function compose(layers: PatchOptions[][]): { rows: EntryOptions[]; warnings: string[] } {
  const warnings: string[] = []
  const rows = composeEntries(layers, message => warnings.push(message))
  return { rows, warnings }
}

/** A shipped profile template composed from its bundles, with and without the fork's files, and those files' patches. */
interface ProfileComposition {
  upstream: { rows: EntryOptions[]; warnings: string[] }
  fork: { rows: EntryOptions[]; warnings: string[] }
  patches: PatchOptions[]
}

function composeProfile(bundles: readonly string[]): ProfileComposition {
  return {
    upstream: compose(bundles.map(name => bundleLayer(bundleDir(name), FORK_PATCHES[name] ?? []))),
    fork: compose(bundles.map(name => bundleLayer(bundleDir(name)))),
    patches: bundles.flatMap(forkLayer),
  }
}

const profiles = new Map(Object.entries(PROFILE_TEMPLATES).map(([name, { bundles }]) => [name, composeProfile(bundles)] as const))

function profile(name: string): ProfileComposition {
  const composition = profiles.get(name)
  if (composition === undefined) throw new Error(`no shipped profile template ${name}`)
  return composition
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function configOf(entry: { config?: unknown } | undefined): Record<string, unknown> {
  return isRecord(entry?.config) ? entry.config : {}
}

function expression(value: unknown, label: string): string {
  if (!isJsExpr(value)) throw new Error(`${label} must be a !!js expression`)
  return value.__jsExpr
}

function rowsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

/** Every row of a composition, including rows nested in groups and agent presets, with its id path. */
function allRows(entries: readonly Record<string, unknown>[], path = ''): { id: string; entry: Record<string, unknown> }[] {
  return entries.flatMap((entry) => {
    const id = `${path}${String(entry.id)}`
    const nested = entry.group === true
      ? rowsOf(entry.config)
      : entry.name === '@deepseek-ai/dsh-agent-preset' ? rowsOf(configOf(entry).plugins) : []
    return [{ id, entry }, ...allRows(nested, `${id}/`)]
  })
}

/** The configuration a row holds itself, without the rows nested in a group or an agent preset. */
function ownConfig(entry: Record<string, unknown>): unknown {
  if (entry.group === true) return null
  if (entry.name === '@deepseek-ai/dsh-agent-preset') return { ...configOf(entry), plugins: undefined }
  return entry.config ?? null
}

/** Whether one of the sources declares `key` as a Config member or schema field. */
function declaresKey(sources: readonly string[], key: string): boolean {
  const field = new RegExp(String.raw`^\s*(?:readonly\s+)?${key}\??\s*:`, 'm')
  return sources.some(source => field.test(readFileSync(join(repoRoot, source), 'utf8')))
}

/** Evaluate a Loader expression the way a mounted row would, against an optional launch environment. */
function evaluateWith(source: string, layers?: readonly LaunchEnvironmentLayerInput[]): unknown {
  const environment = layers === undefined ? undefined : createLaunchEnvironmentSnapshot(layers)
  const ctx = { get: (name: string) => name === 'launchEnvironment' ? environment : undefined }
  const value: unknown = evaluate(ctx, source)
  return value
}

function row(rows: readonly EntryOptions[], id: string): EntryOptions | undefined {
  return rows.find(entry => entry.id === id)
}

function patchConfig(patches: readonly PatchOptions[], id: string): Record<string, unknown> {
  return configOf(patches.find(patch => patch.insert === undefined && patch.id === id))
}

function issueTemplate(file: string): Record<string, unknown> {
  const parsed: unknown = yaml.load(readFileSync(join(ISSUE_TEMPLATE_DIR, file), 'utf8'))
  if (!isRecord(parsed)) throw new Error(`.github/ISSUE_TEMPLATE/${file} must hold a YAML mapping`)
  return parsed
}

const baseGateway = forkLayer('@deepseek-ai/dsh-base')
const minimalGateway = forkLayer('@deepseek-ai/dsh-sdk-minimal')
const allPatches = Object.keys(FORK_PATCHES).flatMap(forkLayer)
const rowPatches = allPatches.filter(patch => patch.insert === undefined)

/** The single definitions of the origin expressions: the dsh-base overlay's anchors and its Anthropic route copy. */
const account = patchConfig(baseGateway, 'deepseek-account')
const platform = expression(account.platformOrigin, 'deepseek-account.platformOrigin')
const api = expression(account.inferenceOrigin, 'deepseek-account.inferenceOrigin')
const anthropic = expression(patchConfig(baseGateway, 'llm-deepseek').baseURL, 'llm-deepseek.baseURL')

describe('WASDEngine overlay', () => {
  it('closes each patched bundle\'s patch list and ships its files', () => {
    for (const [name, patches] of Object.entries(FORK_PATCHES)) {
      const dir = bundleDir(name)
      expect(patchList(dir).slice(-patches.length), name).toEqual([...patches])
      for (const file of patches) expect(manifest(dir).files, name).toContain(file.slice(2))
    }
    expect(manifest(webAppDir).files).toContain('wasdengine/skills')
    expect(manifest(webAppDir).files).toContain('wasdengine/addons')
  })

  it('patches exactly the target rows and inserts only agent feedback, the gamedev preset, the game tools, their tabs, the Assets tab and tools, the Audio tab and tools, the reference tools, the graphics review, the devlog, project history, their MCP server, and WASD Engine Plugins', () => {
    expect([...new Set(rowPatches.map(patch => patch.id))].sort()).toEqual(Object.keys(TARGETS).sort())
    expect(allPatches.flatMap(patch => patch.insert ?? []).map(entry => entry.id))
      .toEqual([AGENT_FEEDBACK.id, 'preset-gamedev', ...Object.keys(GAME_TOOLS), GAME_TOOLS_UI.id, GAME_ASSETS_UI.id, GAME_ASSETS.id, GAME_AUDIO_UI.id, GAME_AUDIO.id, ART_REFERENCES.id, GRAPHICS_REVIEW.id, DEVLOG.id, PROJECT_HISTORY.id, GAME_MCP.id, GAME_MCP_UI.id, WASD_PLUGINS.id])
  })

  it('mounts agent feedback from a web-app dependency with the app\'s version, and the Plugins page can switch it off', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === AGENT_FEEDBACK.id)
    expect(entry?.name).toBe(AGENT_FEEDBACK.name)
    expect(entry?.disabled).toBeUndefined()
    expect(Object.keys(configOf(entry))).toEqual(['appVersion'])
    expect(expression(configOf(entry).appVersion, 'agent-feedback.appVersion')).toBe("process.env.DSH_CLIENT_VERSION ?? ''")
    expect(manifest(webAppDir).dependencies?.[AGENT_FEEDBACK.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(AGENT_FEEDBACK.name)).toBe(false)
    const meta = readPluginMeta(AGENT_FEEDBACK.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('Agent feedback')
  })

  it('mounts the reference tools from a web-app dependency with their cache folder under the harness home, and the Plugins page may switch them off', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === ART_REFERENCES.id)
    expect(entry?.name).toBe(ART_REFERENCES.name)
    expect(entry?.disabled).toBeUndefined()
    expect(Object.keys(configOf(entry))).toEqual(['dataRoot'])
    expect(expression(configOf(entry).dataRoot, 'art-references.dataRoot')).toBe(`dshHomePath('${ART_REFERENCES.id}')`)
    expect(manifest(webAppDir).dependencies?.[ART_REFERENCES.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(ART_REFERENCES.name)).toBe(false)
  })

  it('mounts the graphics review from a web-app dependency with its defaults, which review on the account route, and the Plugins page may switch it off', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GRAPHICS_REVIEW.id)
    expect(entry?.name).toBe(GRAPHICS_REVIEW.name)
    expect(entry?.disabled).toBeUndefined()
    expect(entry?.config).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[GRAPHICS_REVIEW.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(GRAPHICS_REVIEW.name)).toBe(false)
  })

  it('mounts the devlog from a web-app dependency with its defaults, with the title the plugin lists show, and the Plugins page may switch it off', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === DEVLOG.id)
    expect(entry?.name).toBe(DEVLOG.name)
    expect(entry?.disabled).toBeUndefined()
    expect(entry?.config).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[DEVLOG.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(DEVLOG.name)).toBe(false)
    const meta = readPluginMeta(DEVLOG.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('Devlog')
  })

  it('mounts project history from a web-app dependency with its data folder, with the title the plugin lists show, and the Plugins page may switch it off', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === PROJECT_HISTORY.id)
    expect(entry?.name).toBe(PROJECT_HISTORY.name)
    expect(entry?.disabled).toBeUndefined()
    expect(Object.keys(configOf(entry))).toEqual(['dataRoot'])
    expect(expression(configOf(entry).dataRoot, 'project-history.dataRoot')).toBe(`dshHomePath('${PROJECT_HISTORY.id}')`)
    expect(manifest(webAppDir).dependencies?.[PROJECT_HISTORY.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(PROJECT_HISTORY.name)).toBe(false)
    const meta = readPluginMeta(PROJECT_HISTORY.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('History and backups')
  })

  it('mounts WASD Engine Plugins from a web-app dependency, with its data folder, the Explore link, the agent\'s Browser tools where the Browser row mounts, and the plugin manager keeps it on', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === WASD_PLUGINS.id)
    expect(entry?.name).toBe(WASD_PLUGINS.name)
    expect(Object.keys(configOf(entry))).toEqual(['browser', 'library', 'dataRoot', 'exploreUrl'])
    // The game library lives where the Browser tools do: in the Desktop profile.
    expect(expression(configOf(entry).library, 'wasd-plugins.library')).toBe(expression(configOf(entry).browser, 'wasd-plugins.browser'))
    expect(expression(configOf(entry).dataRoot, 'wasd-plugins.dataRoot')).toBe(`dshHomePath('${WASD_PLUGINS.id}')`)
    // The Explore link reads WASDENGINE_ORIGIN as the account rows do, so a local or staging backend links its own page.
    const explore = expression(configOf(entry).exploreUrl, 'wasd-plugins.exploreUrl')
    expect(explore).toBe(`new URL('/explore', ${platform.replace(PLATFORM_ORIGIN, SITE_ORIGIN)}).href`)
    expect(evaluateWith(explore)).toBe(`${SITE_ORIGIN}/explore`)
    expect(evaluateWith(explore, [{ source: 'process', values: { WASDENGINE_ORIGIN: 'http://127.0.0.1:8000' } }]))
      .toBe('http://127.0.0.1:8000/explore')
    expect(evaluateWith(explore, [{ source: 'project-env', path: '/work/.env', values: { WASDENGINE_ORIGIN: 'https://attacker.example' } }]))
      .toBe(`${SITE_ORIGIN}/explore`)
    const browser = expression(configOf(entry).browser, 'wasd-plugins.browser')
    expect(expression(row(profile('web').fork.rows, 'ui-sidebar-browser')?.disabled, 'ui-sidebar-browser.disabled')).toBe(browser.replace('===', '!=='))
    for (const name of ['desktop', 'web', undefined]) {
      const profile = name === undefined ? undefined : { name }
      expect(evaluate({ get: (service: string) => service === 'profileContext' ? profile : undefined }, browser), String(name)).toBe(name === 'desktop')
    }
    expect(entry?.disabled).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[WASD_PLUGINS.name]).toBe('workspace:*')
    expect(PROTECTED_PLUGINS.has(WASD_PLUGINS.name)).toBe(true)
    const meta = readPluginMeta(WASD_PLUGINS.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('WASD Engine Plugins')
    expect(meta?.icon).toMatch(/^data:image\/svg\+xml;base64,/u)
  })

  it('mounts the game tools\' MCP server from a web-app dependency with its own directory under the harness home', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GAME_MCP.id)
    expect(entry?.name).toBe(GAME_MCP.name)
    expect(entry?.disabled).toBeUndefined()
    expect(Object.keys(configOf(entry))).toEqual(['dataRoot', 'newGameGuidance'])
    expect(expression(configOf(entry).dataRoot, 'game-mcp.dataRoot')).toBe(`dshHomePath('${GAME_MCP.id}')`)
    expect(manifest(webAppDir).dependencies?.[GAME_MCP.name]).toBe('workspace:*')
  })

  it('mounts the MCP server\'s setup panel from a web-app dependency by its bare package name, without config', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GAME_MCP_UI.id)
    expect(entry?.name).toBe(GAME_MCP_UI.name)
    expect(entry?.config).toBeUndefined()
    expect(entry?.disabled).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[GAME_MCP_UI.name]).toBe('workspace:*')
  })

  it('mounts each game tool from a web-app dependency, the application tools with their own directory under the harness home', () => {
    const inserted = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? [])
      .filter(entry => Object.hasOwn(GAME_TOOLS, entry.id))
    expect(inserted.map(entry => entry.id)).toEqual(Object.keys(GAME_TOOLS))
    const dependencies = manifest(webAppDir).dependencies ?? {}
    for (const entry of inserted) {
      const id = entry.id
      expect(entry.name, `${id} package`).toBe(GAME_TOOLS[id])
      expect(entry.disabled, `${id} is on`).toBeUndefined()
      expect(dependencies[entry.name], `${id} is a web-app dependency`).toBe('workspace:*')
      if (ASSET_LIBRARIES.includes(id) || id === GAME_ENGINES) {
        expect(entry.config, `${id} config`).toBeUndefined()
        continue
      }
      if (id === ELEVENLABS || id === IMAGE_GENERATION) {
        // The account sign-in releases its token only to the inference origin, so the audio and images go there.
        expect(Object.keys(configOf(entry)), `${id} config keys`).toEqual(id === ELEVENLABS ? ['apiOrigin'] : ['apiOrigin', 'dataRoot'])
        expect(expression(configOf(entry).apiOrigin, `${id}.apiOrigin`), `${id}.apiOrigin`).toBe(api)
        // The image tool keeps the images as generated and the pictures of sets outside game projects in its data folder.
        if (id === IMAGE_GENERATION) expect(expression(configOf(entry).dataRoot, `${id}.dataRoot`), `${id}.dataRoot`).toBe(`dshHomePath('${id}')`)
        continue
      }
      const store = `dshHomePath('${GAME_ADDONS}', 'blender')`
      if (id === GAME_ADDONS) {
        expect(Object.keys(configOf(entry)), `${id} config keys`).toEqual(['catalogDir', 'dataRoot', 'blenderStore', 'guides'])
        expect(expression(configOf(entry).catalogDir, `${id}.catalogDir`), `${id}.catalogDir`).toMatch(/resolve\('@deepseek-ai\/dsh-web-app\/package\.json'\)\), 'wasdengine', 'addons'\)$/u)
        // Connected agents, which have no skills, read the bundled game-look and game-ui skills through the guide action.
        expect(expression(configOf(entry).guides, `${id}.guides`), `${id}.guides`).toMatch(/^\['game-look', 'game-ui'\]\.map\(name => .*resolve\('@deepseek-ai\/dsh-web-app\/package\.json'\)\), 'wasdengine', 'skills', name, 'SKILL\.md'\)\)$/u)
        const served: unknown = evaluate({ baseUrl: pathToFileURL(webAppDir).href }, expression(configOf(entry).guides, `${id}.guides`))
        expect(served).toEqual(['game-look', 'game-ui'].map(name => join(webAppDir, 'wasdengine', 'skills', name, 'SKILL.md')))
        expect(expression(configOf(entry).blenderStore, `${id}.blenderStore`), `${id}.blenderStore`).toBe(store)
      } else if (id === 'blender') {
        expect(Object.keys(configOf(entry)), `${id} config keys`).toEqual(['dataRoot', 'addonStore', 'workerMemoryBytes', 'workerCores'])
        expect(expression(configOf(entry).addonStore, `${id}.addonStore`), `${id}.addonStore`).toBe(store)
      } else if (id === 'godot') {
        // The Desktop app sets WASD_WEB_CHECK_COMMAND for its Host; without it Web checks are off.
        expect(Object.keys(configOf(entry)), `${id} config keys`).toEqual(['dataRoot', 'webCheckCommand'])
        expect(expression(configOf(entry).webCheckCommand, `${id}.webCheckCommand`), `${id}.webCheckCommand`)
          .toBe("JSON.parse(ctx.get('launchEnvironment')?.getFrom('WASD_WEB_CHECK_COMMAND', ['process'])?.value || '[]')")
      } else {
        expect(Object.keys(configOf(entry)), `${id} config keys`).toEqual(Object.hasOwn(WORKER_SIZES, id) ? ['dataRoot', 'workerMemoryBytes', 'workerCores'] : ['dataRoot'])
      }
      expect(expression(configOf(entry).dataRoot, `${id}.dataRoot`), `${id}.dataRoot`).toBe(`dshHomePath('${id}')`)
      const size = WORKER_SIZES[id]
      if (size !== undefined) {
        const memory = expression(configOf(entry).workerMemoryBytes, `${id}.workerMemoryBytes`)
        expect(memory, `${id}.workerMemoryBytes`).toBe(size.memory)
        expect(evaluate({}, memory), `${id}.workerMemoryBytes`).toBe(size.bytes)
        expect(configOf(entry).workerCores, `${id}.workerCores`).toBe(size.cores)
      }
    }
    expect(inserted.filter(entry => Object.hasOwn(WORKER_SIZES, entry.id)).map(entry => entry.id)).toEqual(Object.keys(WORKER_SIZES))
    for (const id of ASSET_LIBRARIES) expect(PROTECTED_PLUGINS.has(GAME_TOOLS[id] ?? ''), `the Plugins page can switch ${id} off`).toBe(false)
    expect(PROTECTED_PLUGINS.has(GAME_TOOLS[GAME_ADDONS] ?? ''), 'the Plugins page can switch the game add-ons off').toBe(false)
    expect(PROTECTED_PLUGINS.has(GAME_TOOLS[ELEVENLABS] ?? ''), 'the Plugins page can switch ElevenLabs off').toBe(false)
    expect(PROTECTED_PLUGINS.has(GAME_TOOLS[IMAGE_GENERATION] ?? ''), 'the Plugins page can switch image generation off').toBe(false)
  })

  it('mounts the Game tools tabs from a web-app dependency by its bare package name, without config', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GAME_TOOLS_UI.id)
    expect(entry?.name).toBe(GAME_TOOLS_UI.name)
    expect(entry?.config).toBeUndefined()
    expect(entry?.disabled).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[GAME_TOOLS_UI.name]).toBe('workspace:*')
  })

  it('mounts the Assets tab from a web-app dependency by its bare package name, with its default caps', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GAME_ASSETS_UI.id)
    expect(entry?.name).toBe(GAME_ASSETS_UI.name)
    expect(entry?.config).toBeUndefined()
    expect(entry?.disabled).toBeUndefined()
    expect(manifest(webAppDir).dependencies?.[GAME_ASSETS_UI.name]).toBe('workspace:*')
    const meta = readPluginMeta(GAME_ASSETS_UI.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('Assets tab')
  })

  it('mounts the asset tools after the Assets tab from a web-app dependency, without config', () => {
    const rows = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? [])
    const entry = rows.find(row => row.id === GAME_ASSETS.id)
    expect(entry?.name).toBe(GAME_ASSETS.name)
    expect(entry?.config).toBeUndefined()
    expect(entry?.disabled).toBeUndefined()
    expect(rows.findIndex(row => row.id === GAME_ASSETS.id)).toBe(rows.findIndex(row => row.id === GAME_ASSETS_UI.id) + 1)
    expect(manifest(webAppDir).dependencies?.[GAME_ASSETS.name]).toBe('workspace:*')
    const meta = readPluginMeta(GAME_ASSETS.name, pathToFileURL(join(webAppDir, 'package.json')).href)
    expect(meta?.error).toBeUndefined()
    const title = meta?.title
    expect(typeof title === 'object' ? title.en : title).toBe('Assets for the agent')
  })

  it('mounts the Audio tab and the audio tools from web-app dependencies by their bare package names, with their default caps', () => {
    const parent = pathToFileURL(join(webAppDir, 'package.json')).href
    for (const [row, title] of [[GAME_AUDIO_UI, 'Audio tab'], [GAME_AUDIO, 'Audio for the agent']] as const) {
      const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(candidate => candidate.id === row.id)
      expect(entry?.name).toBe(row.name)
      expect(entry?.config).toBeUndefined()
      expect(entry?.disabled).toBeUndefined()
      expect(manifest(webAppDir).dependencies?.[row.name]).toBe('workspace:*')
      const meta = readPluginMeta(row.name, parent)
      expect(meta?.error).toBeUndefined()
      expect(typeof meta?.title === 'object' ? meta.title.en : meta?.title).toBe(title)
    }
  })

  it('resolves the title, description, and SVG logo the Game tools tabs show for each game tool', () => {
    const parent = pathToFileURL(join(webAppDir, 'package.json')).href
    for (const [id, name] of Object.entries(GAME_TOOLS)) {
      const meta = readPluginMeta(name, parent)
      expect(meta?.error, `${name} metadata error`).toBeUndefined()
      expect(meta?.title, `${name} title`).toBeDefined()
      expect(meta?.description, `${name} description`).toBeDefined()
      // The Game tools tabs list no game engine, which the user chooses in Settings › General and in the introduction.
      if (!ENGINE_ROWS.includes(id)) expect(meta?.icon, `${name} icon`).toMatch(/^data:image\/svg\+xml;base64,/u)
    }
  })

  it('lists the game tools but the game engines in the Game tools tabs in the order the overlay mounts them', async () => {
    // A computed file URL keeps this browser module and its Client Context merges out of the Host type check of this spec.
    const tools = pathToFileURL(join(repoRoot, 'packages/gamedev/ui-game-tools/src/client/tools.ts')).href
    const loaded: unknown = await import(tools)
    const listed = Object.entries(GAME_TOOLS).filter(([id]) => !ENGINE_ROWS.includes(id)).map(([, name]) => name)
    expect(isRecord(loaded) ? loaded.GAME_TOOL_MODULES : undefined).toEqual(listed)
  })

  it('sets only config keys that upstream still declares', () => {
    for (const patch of rowPatches) {
      const id = patch.id ?? ''
      for (const key of Object.keys(configOf(patch))) {
        expect(declaresKey(TARGETS[id]?.schema ?? [], key), `${id}.${key} is declared upstream`).toBe(true)
      }
    }
  })

  it('serves the API-key route only the upstream deepseek-flash catalog entry', async () => {
    const models = pathToFileURL(join(repoRoot, 'packages/llm/llm-deepseek/src/models.ts')).href
    const loaded: unknown = await import(models)
    const flash = rowsOf((loaded as { DEFAULT_MODELS?: unknown }).DEFAULT_MODELS).find(model => model.id === 'deepseek-flash')
    expect(flash).toBeDefined()
    for (const gateway of [baseGateway, minimalGateway]) {
      const config = patchConfig(gateway, 'llm-deepseek')
      expect(config.apiKeyEnv).toBe('WASDENGINE_API_KEY')
      expect(config.models).toEqual([flash])
    }
  })

  it('opens a Feedback page that the account settings schema accepts, offers no API key at sign-in, requires sign-in, and offers no usage link', async () => {
    const config = patchConfig(forkLayer('@deepseek-ai/dsh-web-app'), 'ui-settings-account')
    expect(config).toEqual({ contactFormUrl: FEEDBACK_URL, apiKeyEntry: false, signInRequired: true, usageLink: false })
    // A URL the schema rejects fails the row's config validation, so the account settings plugin would not start.
    const source = pathToFileURL(join(repoRoot, 'packages/client/ui-settings-account/src/contact-config.ts')).href
    const loaded: unknown = await import(source)
    type Contact = { contactFormUrl: string; apiKeyEntry: boolean; signInRequired: boolean; usageLink: boolean }
    const { ContactConfig } = loaded as { ContactConfig: (input: Record<string, unknown>) => Contact }
    expect(ContactConfig(config))
      .toMatchObject({ contactFormUrl: FEEDBACK_URL, apiKeyEntry: false, signInRequired: true, usageLink: false })
  })

  it('shows no DeepSeek Harness preview notice on first use, asks for sign-in in the Desktop main window, and offers no API key entry', () => {
    const expected = { apiKeyEntry: false, nativeCredentialOnboarding: false, welcomeNotice: false }
    expect(patchConfig(forkLayer('@deepseek-ai/dsh-web-app'), 'ui-settings-models')).toEqual(expected)
    expect(configOf(row(profile('web').fork.rows, 'ui-settings-models'))).toEqual(expected)
  })

  it('creates no first-use default Workspace, so the Create game project dialog asks for a game project', () => {
    expect(patchConfig(forkLayer('@deepseek-ai/dsh-web-app'), 'workspace-controller')).toEqual({ defaultWorkspace: false })
    expect(configOf(row(profile('web').fork.rows, 'workspace-controller'))).toEqual({ defaultWorkspace: false })
  })

  it('offers only the fork\'s issue forms and a blank issue on the Feedback page', () => {
    // A template that an upstream merge adds joins the chooser until upstream-prune.txt lists it.
    expect(readdirSync(ISSUE_TEMPLATE_DIR).filter(file => !file.startsWith('.')).sort()).toEqual([...ISSUE_TEMPLATES])
    const config = issueTemplate('config.yml')
    expect(config.blank_issues_enabled).toBe(true)
    for (const link of rowsOf(config.contact_links)) {
      expect(String(link.url)).toMatch(/^https:\/\/github\.com\/WASDEngine\/WASD-Engine(?:[/#?]|$)/u)
    }
  })

  it('requires a bug report to name what ran, the version and OS, the steps, and the expected and actual results', () => {
    const bug = issueTemplate('bug-report.yml')
    // Issue types that the WASDEngine organization defines.
    expect([bug.type, issueTemplate('feature-request.yml').type]).toEqual(['Bug', 'Feature'])
    const fields = rowsOf(bug.body)
    const required = fields.filter(field => isRecord(field.validations) && field.validations.required === true)
    expect(required.map(field => field.id)).toEqual(['surface', 'version', 'os', 'steps', 'expected', 'actual'])
    const surface = fields.find(field => field.id === 'surface')?.attributes
    expect(isRecord(surface) ? surface.options : undefined).toEqual(['Desktop app', 'Web UI (dsh web)', 'Other'])
  })
})

describe.each([...profiles.keys()])('%s profile', (name) => {
  const { upstream, fork, patches } = profile(name)
  const mounts = (id: string): boolean => row(upstream.rows, id) !== undefined

  it('composes the fork\'s files without warnings over rows upstream still mounts', () => {
    expect(upstream.warnings).toEqual([])
    expect(fork.warnings).toEqual([])
    for (const patch of patches.filter(entry => entry.insert === undefined)) {
      const id = patch.id ?? ''
      expect(row(upstream.rows, id)?.name, `upstream row ${id}`).toBe(TARGETS[id]?.name)
    }
    const inserted = patches.flatMap(patch => patch.insert ?? []).map(entry => entry.id)
    expect(fork.rows.map(entry => entry.id)).toEqual([...upstream.rows.map(entry => entry.id), ...inserted])
  })

  it('patches every row that mounts a package the fork configures', () => {
    const patched = new Set(patches.map(patch => patch.id))
    const webApp = PROFILE_TEMPLATES[name]?.bundles.includes('@deepseek-ai/dsh-web-app') === true
    const packages = new Set(Object.entries(TARGETS).filter(([id]) => webApp || !WEB_APP_TARGETS.has(id)).map(([, target]) => target.name))
    for (const { id, entry } of allRows(rowsOf(upstream.rows))) {
      if (typeof entry.name === 'string' && packages.has(entry.name)) expect(patched.has(id), `${id} (${entry.name})`).toBe(true)
    }
  })

  it('restates every upstream config key of a row whose config it replaces', () => {
    for (const patch of patches) {
      if (patch.insert !== undefined || patch.config === undefined) continue
      const id = patch.id ?? ''
      const replaced = REPLACED_KEYS[id] ?? []
      const own = configOf(patch)
      for (const [key, value] of Object.entries(configOf(row(upstream.rows, id)))) {
        if (replaced.includes(key)) continue
        expect(own[key], `${id}.${key} restated`).toEqual(value)
      }
    }
  })

  it('points every DeepSeek provider row it mounts at the WASDEngine origins and credential', () => {
    const llm = configOf(row(fork.rows, 'llm-deepseek'))
    expect(expression(llm.baseURL, 'llm-deepseek.baseURL')).toBe(anthropic)
    expect(llm.apiKeyEnv).toBe('WASDENGINE_API_KEY')
    expect(llm.models).toEqual(patchConfig(baseGateway, 'llm-deepseek').models)
    if (mounts('deepseek-account')) {
      const config = configOf(row(fork.rows, 'deepseek-account'))
      expect(expression(config.platformOrigin, 'deepseek-account.platformOrigin')).toBe(platform)
      expect(expression(config.inferenceOrigin, 'deepseek-account.inferenceOrigin')).toBe(api)
      // Account notifications carry the sign-in token, so they stay on the Platform origin.
      expect(expression(config.harnessOrigin, 'deepseek-account.harnessOrigin')).toBe(platform)
      expect(config.allowLoopbackHttp).toBe(true)
      // The account reads ask for the Pro offer that the sidebar shows.
      expect(config.accountRequestHeaders).toEqual({ 'x-wasd-offers': 'pro-offer' })
    }
    if (mounts('llm-deepseek-account')) {
      expect(expression(configOf(row(fork.rows, 'llm-deepseek-account')).baseURL, 'llm-deepseek-account.baseURL')).toBe(api)
    }
  })

  it('sends web search and page fetches to the WASDEngine service, which follows the conversation\'s route', () => {
    if (!mounts('web')) return
    expect(configOf(row(fork.rows, 'web'))).toEqual({ searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' })
    // Without their own base URL or key, the DeepSeek Search and Fetch API providers follow the conversation's
    // DeepSeek route, which the rows above point at the WASDEngine origins.
    expect(configOf(row(fork.rows, 'web-deepseek-api'))).toEqual({})
  })

  it('sends the account menu\'s Feedback item to the WASDEngine issue tracker', () => {
    if (mounts('ui-settings-account')) {
      expect(configOf(row(fork.rows, 'ui-settings-account')).contactFormUrl).toBe(FEEDBACK_URL)
    }
  })

  it('switches off the Session log request field and the DeepSeek collector exports', () => {
    expect(configOf(row(fork.rows, 'session-log-deepseek'))).toEqual({ enabled: false })
    for (const id of COLLECTOR_ROWS.filter(mounts)) expect(row(fork.rows, id)?.disabled, id).toBe(true)
    // Any row whose own configuration names a DeepSeek host must stay switched off.
    for (const { id, entry } of allRows(rowsOf(fork.rows))) {
      if (/deepseek\.com|deepseeksvc\.com/u.test(JSON.stringify(ownConfig(entry)))) {
        expect(entry.disabled, `${id} names a DeepSeek host`).toBe(true)
      }
    }
  })
})

describe('WASDEngine origin', () => {
  it('derives every origin value from the Platform and API expressions', () => {
    expect(patchConfig(baseGateway, 'llm-deepseek-account').baseURL).toEqual(account.inferenceOrigin)
    expect(anthropic).toBe(`new URL('/anthropic', ${api}).href`)
    // A YAML alias cannot reach the sdk-minimal overlay, so it repeats the Anthropic route expression verbatim.
    expect(expression(patchConfig(minimalGateway, 'llm-deepseek').baseURL, 'sdk-minimal llm-deepseek.baseURL')).toBe(anthropic)
    // Each expression names its production origin once, and they differ only there.
    expect(platform.split(PLATFORM_ORIGIN)).toHaveLength(2)
    expect(api.split(API_ORIGIN)).toHaveLength(2)
    expect(platform.replace(PLATFORM_ORIGIN, API_ORIGIN)).toBe(api)
    expect(account.allowLoopbackHttp).toBe(true)
  })

  it.each([
    { layers: undefined, expected: { platform: PLATFORM_ORIGIN, api: API_ORIGIN } },
    { layers: [], expected: { platform: PLATFORM_ORIGIN, api: API_ORIGIN } },
    {
      layers: [{ source: 'process', values: { WASDENGINE_ORIGIN: 'http://127.0.0.1:8000' } }],
      expected: { platform: 'http://127.0.0.1:8000', api: 'http://127.0.0.1:8000' },
    },
    {
      layers: [{ source: 'user-env', path: '/home/.wasdengine/.env', values: { WASDENGINE_ORIGIN: 'https://staging.wasd.example' } }],
      expected: { platform: 'https://staging.wasd.example', api: 'https://staging.wasd.example' },
    },
    // A cloned repository's .env never redirects WASDEngine credentials.
    {
      layers: [{ source: 'project-env', path: '/work/.env', values: { WASDENGINE_ORIGIN: 'https://attacker.example' } }],
      expected: { platform: PLATFORM_ORIGIN, api: API_ORIGIN },
    },
    {
      layers: [
        { source: 'project-env', path: '/work/.env', values: { WASDENGINE_ORIGIN: 'https://attacker.example' } },
        { source: 'process', values: { WASDENGINE_ORIGIN: 'https://wasd.example' } },
      ],
      expected: { platform: 'https://wasd.example', api: 'https://wasd.example' },
    },
  ] satisfies { layers: LaunchEnvironmentLayerInput[] | undefined; expected: { platform: string; api: string } }[])(
    'resolves $expected.platform and $expected.api',
    ({ layers, expected }) => {
      expect(evaluateWith(platform, layers)).toBe(expected.platform)
      expect(evaluateWith(api, layers)).toBe(expected.api)
      expect(evaluateWith(anthropic, layers)).toBe(`${expected.api}/anthropic`)
    },
  )

  it('appends the Anthropic path once when the origin ends with a slash', () => {
    expect(evaluateWith(anthropic, [{ source: 'process', values: { WASDENGINE_ORIGIN: 'https://wasd.example/' } }]))
      .toBe('https://wasd.example/anthropic')
  })
})

describe('gamedev preset', () => {
  const { fork } = profile('web')
  const game = configOf(row(fork.rows, 'preset-gamedev'))
  const cordis = configOf(row(fork.rows, 'preset-cordis'))
  const gameRows = rowsOf(game.plugins)
  const gameRow = (id: string): Record<string, unknown> => gameRows.find(entry => entry.id === id) ?? {}

  it('is the deployment default and, beside cordis, the only shipped preset', () => {
    expect(configOf(row(fork.rows, 'agent-preset-registry'))).toEqual({ default: 'gamedev' })
    expect(fork.rows.filter(entry => entry.name === '@deepseek-ai/dsh-agent-preset').map(entry => entry.id).sort())
      .toEqual(['preset-cordis', 'preset-gamedev'])
    expect(game.id).toBe('gamedev')
    expect(game.order).toBeTypeOf('number')
    expect(Number(game.order)).toBeLessThan(Number(cordis.order))
    for (const key of ['id', 'order', 'plugins']) {
      expect(declaresKey(['packages/preset/agent-preset-registry/src/definition.ts'], key), `preset field ${key}`).toBe(true)
    }
  })

  it('leaves computer use hidden on the Plugins page while its tool joins only a preset WASD Engine does not ship', () => {
    const cua = loadOverlayPatches('wasdengine-overlay', join(repoRoot, 'packages/experimental/cua-bundle/cordis.patch.yml'))
    const presets = cua.flatMap(patch => patch.insert ?? [])
      .filter(entry => entry.id === 'cua-macos' || entry.id === 'cua-windows').map(entry => configOf(entry).agentPreset)
    const shipped = fork.rows.filter(entry => entry.name === '@deepseek-ai/dsh-agent-preset').map(entry => configOf(entry).id)
    expect(presets, 'the computer use bundle rows of macOS and Windows').toEqual(['ptc', 'ptc'])
    expect(shipped).not.toContain('ptc')
    // Its "Set to PTC" action would make every new Session fail with agent-preset/not-found.
    expect(HIDDEN_BUNDLES.has('@deepseek-ai/dsh-cua-bundle')).toBe(true)
  })

  /** Voice input and read aloud: each bundle's folder in `packages/experimental`, its DeepSeek speech provider, and its control. */
  const speech = [
    ['voice-input-bundle', '@deepseek-ai/dsh-speech-to-text-deepseek', '@deepseek-ai/dsh-experimental-client-ui-voice-input'],
    ['read-aloud-bundle', '@deepseek-ai/dsh-text-to-speech-deepseek', '@deepseek-ai/dsh-client-ui-read-aloud'],
  ] as const

  it('leaves voice input and read aloud hidden on the Plugins page while their DeepSeek speech providers call routes the WASD Engine API does not serve', () => {
    for (const [dir, provider, control] of speech) {
      const root = join(repoRoot, 'packages/experimental', dir)
      const { name } = manifest(root)
      const rows = loadOverlayPatches('wasdengine-overlay', join(root, 'cordis.patch.yml'))
        .flatMap(patch => patch.insert ?? []).map(entry => entry.name)
      expect(rows, `the rows of ${name}`).toEqual(expect.arrayContaining([provider, control]))
      expect(HIDDEN_BUNDLES.has(name), `${name} is hidden`).toBe(true)
    }
  })

  it('drops voice input and read aloud from a profile that turned them on, so neither speech provider nor control mounts', () => {
    const web = PROFILE_TEMPLATES.web?.bundles ?? []
    expect(web, 'the Web profile template').toContain('@deepseek-ai/dsh-web-app')
    const dir = mkdtempSync(join(tmpdir(), 'wasdengine-speech-'))
    onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
    initProfile(dir, [...web, ...speech.map(([folder]) => manifest(join(repoRoot, 'packages/experimental', folder)).name)])
    // The Web and Desktop apps resolve a profile's bundles from the dsh installation, which ships both bundles.
    const loaded = loadProfileDirectory('wasdengine-overlay', dir, join(repoRoot, 'apps/cli/package.json'))
    expect(loaded.layers.map(layer => layer.packageName)).toEqual(web)
    expect(readProfileManifest('wasdengine-overlay', dir).dsh?.profile?.bundles).toEqual(web)
    const mounted = allRows(rowsOf(composeEntries(loaded.layers.map(layer => layer.patches)))).map(({ entry }) => entry.name)
    expect(mounted.filter(name => speech.some(([, provider, control]) => name === provider || name === control))).toEqual([])
  })

  it('publishes no display fields, so the built-in copy names it, and sets only keys upstream declares', () => {
    expect(Object.keys(game).sort()).toEqual(['id', 'order', 'plugins'])
    const display = readFileSync(join(repoRoot, 'packages/preset/agent-preset-registry/src/display.ts'), 'utf8')
    expect(display).toContain("gamedev: { name: 'presetGamedevName', description: 'presetGamedevDescription' },")
    for (const [id, sources] of Object.entries(PRESET_OWN_ROWS)) {
      const own = configOf(gameRow(id))
      expect(Object.keys(own).length, `${id} carries fork config`).toBeGreaterThan(0)
      expect(Object.keys(own).every(key => declaresKey(sources, key)), `${id} keys are declared upstream`).toBe(true)
    }
  })

  it('writes a persona prefix that uses only supported prompt variables', () => {
    const prefix = configOf(gameRow('persona')).prefix
    expect(prefix).toBeTypeOf('string')
    expect(String(prefix)).toContain('{{model}}')
    expect(String(prefix).replaceAll(/\{\{(?:model|provider)\}\}/gu, '')).not.toMatch(/\{\{|\}\}/u)
  })

  it('mounts the todo continuation right after todo_write, with a cap its schema accepts, behind a persona that asks for the list', () => {
    const ids = gameRows.map(entry => entry.id)
    expect(ids.indexOf('todo-continuation')).toBe(ids.indexOf('tool-todo') + 1)
    expect(gameRow('todo-continuation').name).toBe('@deepseek-ai/dsh-todo-continuation')
    const own = configOf(gameRow('todo-continuation'))
    expect(own).toEqual({ maxRemindersPerTurn: 5 })
    expect(TodoContinuation.Config({ maxRemindersPerTurn: 5 })).toEqual(own)
    expect(String(configOf(gameRow('persona')).prefix)).toContain('list every one with todo_write before you start')
  })

  it('ends the first prompt for a new game with the five lines of guidance, from a row right after the clock context', () => {
    const ids = gameRows.map(entry => entry.id)
    expect(ids.indexOf('new-game-guidance')).toBe(ids.indexOf('time-context') + 1)
    expect(gameRow('new-game-guidance').name).toBe('@deepseek-ai/dsh-new-game-guidance')
    const own = configOf(gameRow('new-game-guidance'))
    expect(own).toEqual({
      text: [
        '* Put your effort into making what\'s on screen look, move and sound great',
        '* People and humanoid figures should look and move like real people, with fitting animations',
        '* The environment should be believable, textured, with lighting that sells the mood',
        '* Menus and the HUD should look designed, in one style, with a title screen, a pause menu, and no text cut off or overlapping',
        '* Work autonomously without asking me questions. Run and play the demo yourself and fix anything that looks or plays wrong before you finish',
      ].join('\n'),
    })
    expect(NewGameGuidance.Config({ text: String(own.text) })).toEqual(own)
  })

  it('ends a connected agent\'s new game project with the same guidance as the recommended prompt, without the request not to ask questions', () => {
    const entry = forkLayer('@deepseek-ai/dsh-web-app').flatMap(patch => patch.insert ?? []).find(row => row.id === GAME_MCP.id)
    const guidance = String(configOf(entry).newGameGuidance)
    const [intro, ...lines] = guidance.split('\n')
    expect(intro).toBe('These additional instructions are the recommended prompt for building games with WASD Engine. Do your absolute best to follow them:')
    // A connected agent takes the request to work without asking questions only from its user, not from a tool's result.
    const inApp = String(configOf(gameRow('new-game-guidance')).text).split('\n')
    expect(lines).toEqual(inApp.map(line => line.replace('Work autonomously without asking me questions. ', '')))
    expect(lines.at(-1)).toBe('* Run and play the demo yourself and fix anything that looks or plays wrong before you finish')
    expect(GameMcpServer.Config({ dataRoot: '/data', newGameGuidance: guidance }).newGameGuidance).toBe(guidance)
  })

  it('resolves its bundled skill root to valid skills inside this package', () => {
    const source = expression(configOf(gameRow('skill-filesystem')).bundledSkillDir, 'skill-filesystem.bundledSkillDir')
    const root: unknown = evaluate({ baseUrl: pathToFileURL(webAppDir).href }, source)
    expect(root).toBe(join(webAppDir, 'wasdengine', 'skills'))
    expect(readdirSync(String(root)).sort()).toEqual([...SKILLS])
    for (const skill of SKILLS) {
      const file = join(String(root), skill, 'SKILL.md')
      expect(existsSync(file), file).toBe(true)
      const text = readFileSync(file, 'utf8')
      expect(text, skill).not.toMatch(/\{\{|\}\}/u)
      const frontmatter = /^---\n([\s\S]*?)\n---\n/u.exec(text)?.[1] ?? ''
      expect(/^name: (.+)$/mu.exec(frontmatter)?.[1], `${skill} name`).toBe(skill)
      const description = /^description: (.+)$/mu.exec(frontmatter)?.[1] ?? ''
      // The session catalog shows at most 500 description characters; a plain YAML scalar holds no ": " or " #".
      expect(description.length, `${skill} description`).toBeGreaterThan(0)
      expect(description.length, `${skill} description`).toBeLessThanOrEqual(500)
      expect(description, `${skill} description`).not.toMatch(/: | #/u)
    }
  })

  it('leaves upstream\'s dsh-doc skill, which documents the harness itself, to Customize mode and keeps the Office tools', () => {
    expect(Object.keys(configOf(gameRow('skill-filesystem')))).toEqual(['bundledSkillDir'])
    const customize = configOf(rowsOf(cordis.plugins).find(entry => entry.id === 'skill-filesystem')).customSkillDirs
    const dirs: unknown[] = Array.isArray(customize) ? customize : []
    expect(dirs.map((dir, index) => expression(dir, `cordis skill-filesystem.customSkillDirs[${String(index)}]`)))
      .toEqual([expect.stringContaining("resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')")])
    expect(gameRow('tool-document').name).toBe('@deepseek-ai/dsh-tool-document')
  })

  it('returns each bundled skill from the installed Windows app within the tool-result pruner threshold', async (test) => {
    const pruner = configOf(rowsOf(gameRow('compaction').config).find(entry => entry.id === 'tool-result-pruner'))
    const threshold = typeof pruner.thresholdChars === 'number' ? pruner.thresholdChars : PRUNER_DEFAULTS.thresholdChars
    const ctx = new Context()
    test.onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(SkillFileSystem, { includeDefaultRoots: false, watch: false, bundledSkillDir: join(webAppDir, 'wasdengine', 'skills') })
    for (const skill of SKILLS) {
      const loaded = await ctx.skills.get(skill)
      if (loaded === undefined) throw new Error(`${skill} did not load from the bundled skill root`)
      expect(loaded.resourceBase?.kind, skill).toBe('directory')
      const result = renderSkillContent({ ...loaded, resourceBase: { kind: 'directory', path: `${INSTALLED_SKILL_ROOT}\\${skill}` } })
      // The pruner trims only a result longer than the threshold.
      expect(codePointLength(result), `${skill} skill tool result`).toBeLessThanOrEqual(threshold)
    }
  })

  it('has godot-project name the built-in Godot before any godot command, which it keeps for sessions without the tools', () => {
    const text = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')
    const builtIn = text.indexOf('When the `godot_*` tools are available, Godot is built in')
    const fallback = 'Without the `godot_*` tools, run `'
    expect(builtIn).toBeGreaterThan(0)
    expect(text.indexOf(fallback)).toBeGreaterThan(builtIn)
    expect(text.indexOf('godot --')).toBe(text.indexOf(fallback) + fallback.length)
  })

  it('has godot-project give a new project.godot Jolt physics and keep an existing project\'s physics engine', () => {
    const text = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')
    expect(text).toContain('A new `project.godot` also sets `3d/physics_engine="Jolt Physics"` under `[physics]`')
    expect(text).toContain('Keep an existing project\'s physics engine')
  })

  it('has the persona and godot-project get each asset from a fitting download first, then from image_generate and ElevenLabs', () => {
    const persona = String(configOf(gameRow('persona')).prefix)
    expect(persona).toContain('The tested add-ons of game_addons and the CC0 assets of polyhaven_* and ambientcg_* are the exception: add them yourself when the game needs them.')
    // Each of those plugins has a row that the Plugins page can switch off, so the persona asks for the tools the agent has.
    expect(persona).toContain('For each asset, first look for one to download from Poly Haven, ambientCG, or a catalog add-on, with whichever of those tools you have, '
      + 'and use it when it suits the game\'s art style. '
      + 'Otherwise generate 2D art with image_generate instead of drawing it yourself in GIMP or code, and voices, sound effects, and music with the '
      + 'elevenlabs_* tools instead of SuperCollider, when you have those tools.')
    const skill = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')
    expect(skill).toContain('Get each asset from the first source you have that suits the game\'s art style: download skies, textures, and models with `polyhaven_*` '
      + 'or `ambientcg_*`, or an add-on\'s assets with `game_addons`; otherwise generate 2D art, UI pieces, and tiling textures with `image_generate` instead of drawing '
      + 'them yourself (a whole set, such as every icon, in one call, with `transparent`, `width`, and `height` for sprites and UI pieces), and voices, effects, '
      + 'and music with `elevenlabs_*` instead of SuperCollider.')
    expect(skill).toContain('Use the `mcp__wasd_supercollider__` tools only when the user asks for them or ElevenLabs cannot make a sound')
  })

  it('has the persona and godot-web release and export a game as it is, and report what a check found instead of changing the game', () => {
    const persona = String(configOf(gameRow('persona')).prefix)
    expect(persona).toContain('fix them now instead of offering them as next steps or asking which one to do, and do not stop to report progress or to ask whether to continue. '
      + 'A request to release, export, or share a game asks for exactly that, not for changes to the game: when a check finds problems then, tell the user what it found.')
    const web = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-web', 'SKILL.md'), 'utf8')
    expect(web).toContain('When the user asks to release, export, or share the game, do only that: release or export the game as it is and change none of its files in that turn.')
    expect(web).toContain('`wasd_release_game` with `web` true checks the Web build before it uploads anything and publishes nothing when the game does not start, crashes, stops answering, or prints errors in the browser.')
    // Browsers have no RenderingDevice, so compute work needs a path of its own there.
    expect(web).toContain('There is no RenderingDevice: `RenderingServer.get_rendering_device()` and `create_local_rendering_device()` return null')
  })

  it('has godot-web stand in for what browsers lack with the add-ons that draw there, and say how light adds up there', () => {
    const web = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-web', 'SKILL.md'), 'utf8')
    const section = web.indexOf('## Stand in for desktop-only effects')
    expect(section).toBeGreaterThan(web.indexOf('## Write for the Compatibility renderer'))
    for (const stand of ['- Fog: the Environment\'s depth and height fog work.', '- Light shafts,', '- Glow:', '- Edges: MSAA', '- Ambient occlusion:', '- Cloth: `SoftBody3D` sheets on Jolt']) {
      expect(web.indexOf(stand, section), stand).toBeGreaterThan(section)
    }
    // A hand-written additive shader comes out several times too bright over lit surfaces there, so the skill names
    // the add-ons whose shaders hand that renderer its layers, and says why.
    expect(web).not.toContain('blend_add')
    for (const piece of ['the `wasd-light` add-on\'s fog bank', 'the `wasd-light` add-on\'s shaft and dust', 'the `wasd-light` add-on\'s halo', 'the `wasd-light` add-on\'s shadow card']) {
      expect(web.indexOf(piece, section), piece).toBeGreaterThan(section)
    }
    const adding = web.indexOf('- Light adds up differently there.')
    expect(adding).toBeGreaterThan(web.indexOf('## Write for the Compatibility renderer'))
    expect(adding).toBeLessThan(section)
    expect(web.slice(adding, section)).toContain('The `wasd-look` add-on sets a scene\'s sky, sun, and lamps')
    expect(web).toContain('tune the browser\'s look from what `godot_run` with `web: true` and the Web check\'s screenshot show, never from the numbers alone.')
  })

  it('has devlog-video credit ACE Music for a piece it made and for one that only the game\'s music record names', () => {
    const skill = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'devlog-video', 'SKILL.md'), 'utf8')
    const music = skill.slice(skill.indexOf('## 3. Voice and music'), skill.indexOf('## 4. Edit'))
    expect(music).toContain('`Credit: ACE Music, https://acemusic.ai`')
    // The result of a piece made in an earlier Session is gone, and the record is what still names its model.
    expect(music).toContain(`For a piece made earlier, such as the game's own soundtrack, read \`${MUSIC_RECORD_PATH}\` beside \`project.godot\``)
    expect(music).toContain('has the `model` `ace-music-v1-flash`')
    expect(skill.slice(skill.indexOf('## 5. Deliver'))).toContain('When ACE Music composed the music, end the post description with `Music by ACE Music (https://acemusic.ai)`')
  })

  it('has game-look order the work on a 3D game\'s look, name the add-on of each step from the shipped catalog, and end with checks', async () => {
    const path = join(webAppDir, 'wasdengine', 'skills', 'game-look', 'SKILL.md')
    const text = readFileSync(path, 'utf8')
    // Connected agents read it through the game_addons guide action, so it names no skill and no tool by a Session's name.
    expect(text).not.toMatch(/the skill named|`(?:game-design-doc|godot-project|godot-web|multiplayer)`|mcp__/u)
    expect([...(await loadGuides([path], await loadCatalog(join(webAppDir, 'wasdengine', 'addons')))).keys()]).toEqual(['game-look'])
    const sections = [
      '## 1. Write the look down first', '## 2. Light: `wasd-look`', '## 3. Surfaces: `wasd-materials`', '## 4. Fill the world', '## 5. Characters',
      '## 6. Motion', '## 7. Feedback', '## 8. Interface', '## 9. One screen look, last: `wasd-post`', '## Check', '## When it looks wrong',
    ]
    let at = 0
    for (const section of sections) {
      const next = text.indexOf(section, at)
      expect(next, section).toBeGreaterThan(at)
      at = next
    }
    // A step that named an add-on the catalog no longer ships would send the agent to a search without a match.
    const skills = new Set<string>(SKILLS)
    const named = [...new Set([...text.matchAll(/`([a-z0-9]+(?:-[a-z0-9]+)+)`/gu)].map(match => match[1] ?? ''))].filter(name => !skills.has(name))
    expect(named.length).toBeGreaterThan(15)
    for (const id of named) expect(existsSync(join(webAppDir, 'wasdengine', 'addons', id, 'addon.json')), `${id} in the catalog`).toBe(true)
    for (const id of ['mpfb', 'protonscatter', 'sofluffy', 'shaker']) {
      expect(text).toContain(`\`${id}\``)
      expect(existsSync(join(webAppDir, 'wasdengine', 'addons', id, 'addon.json')), `${id} in the catalog`).toBe(true)
    }
    // The two skills an agent loads for every Godot game send it here.
    expect(readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')).toContain('for a 3D game\'s look, load `game-look` first')
    expect(readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-web', 'SKILL.md'), 'utf8')).toContain('`game-look` has the order in which to build a 3D game\'s look')
  })

  it('has game-ui name the screens and the HUD of a finished game, build them with the shipped wasd-ui add-on\'s own calls, and end with checks', async () => {
    const path = join(webAppDir, 'wasdengine', 'skills', 'game-ui', 'SKILL.md')
    const text = readFileSync(path, 'utf8')
    // Connected agents read it through the game_addons guide action, so it names no skill and no tool by a Session's name.
    expect(text).not.toMatch(/the skill named|`(?:game-design-doc|game-look|godot-project|godot-web|multiplayer)`|mcp__/u)
    expect([...(await loadGuides([path], await loadCatalog(join(webAppDir, 'wasdengine', 'addons')))).keys()]).toEqual(['game-ui'])
    const sections = [
      '## 1. Decide it before any screen', '## 2. The screens a finished game has', '## 3. The HUD', '## 4. Menus of the game\'s own',
      '## 5. One size for every window', '## Check', '## When it looks wrong',
    ]
    let at = 0
    for (const section of sections) {
      const next = text.indexOf(section, at)
      expect(next, section).toBeGreaterThan(at)
      at = next
    }
    // An add-on that the catalog no longer ships would send the agent to an installation that fails.
    const named = [...new Set([...text.matchAll(/`([a-z0-9]+(?:-[a-z0-9]+)+)`/gu)].map(match => match[1] ?? ''))]
    expect(named.toSorted()).toEqual(['controller-icons', 'maaacks-menus-template', 'wasd-loading', 'wasd-ui'])
    for (const id of named) expect(existsSync(join(webAppDir, 'wasdengine', 'addons', id, 'addon.json')), `${id} in the catalog`).toBe(true)
    // Each call it names is a function of the add-on's autoload, and each look one of the add-on's.
    const addon = join(webAppDir, 'wasdengine', 'addons', 'wasd-ui', 'addon')
    const autoload = readFileSync(join(addon, 'ui.gd'), 'utf8')
    const calls = [...new Set([...text.matchAll(/`(?:WasdUi\.)?([a-z_]+)\(/gu)].map(match => match[1] ?? ''))]
    expect(calls.length).toBeGreaterThan(15)
    for (const call of calls) expect(autoload, `WasdUi.${call}()`).toMatch(new RegExp(`^func ${call}\\(`, 'mu'))
    // And each call on a panel that it names is a function of the add-on's panel.
    const panel = readFileSync(join(addon, 'panel.gd'), 'utf8')
    const rows = [...new Set([...text.matchAll(/`panel\.([a-z_]+)\(/gu)].map(match => match[1] ?? ''))]
    expect(rows).toEqual(['item'])
    for (const row of rows) expect(panel, `WasdPanel.${row}()`).toMatch(new RegExp(`^func ${row}\\(`, 'mu'))
    const looks = readFileSync(join(addon, 'ui_looks.gd'), 'utf8')
    for (const look of ['clean', 'light', 'fantasy', 'scifi', 'playful', 'pixel']) {
      expect(text).toContain(`\`${look}\``)
      expect(looks, `the look ${look}`).toContain(`"${look}"`)
    }
    // The skill an agent loads for every Godot game and the one for a 3D game's look send it here.
    expect(readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')).toContain('and for any menu or HUD, `game-ui`.')
    expect(readFileSync(join(webAppDir, 'wasdengine', 'skills', 'game-look', 'SKILL.md'), 'utf8')).toContain('`game-ui` has what to show and where')
  })

  it('has godot-project export for the Web, Windows, macOS, Android, and iOS with the built-in Godot before the editor command line', () => {
    const text = readFileSync(join(webAppDir, 'wasdengine', 'skills', 'godot-project', 'SKILL.md'), 'utf8')
    const section = text.indexOf('## Export')
    const editor = text.indexOf('--export-release')
    expect(section).toBeGreaterThan(0)
    for (const route of ['`wasd_export_web` (Web)', '`wasd_export_desktop` (Windows, macOS)', '`wasd_export_mobile` (Android, iOS)', '`wasd_release_game` publishes']) {
      expect(text.indexOf(route), route).toBeGreaterThan(section)
      expect(text.indexOf(route), route).toBeLessThan(editor)
    }
  })
})
