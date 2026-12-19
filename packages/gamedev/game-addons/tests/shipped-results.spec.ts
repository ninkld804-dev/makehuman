/**
 * What `game_addons` returns over the add-on catalog that WASD Engine ships, for the Session's agent and for connected
 * agents: the profiles' `resultChars` is the gamedev preset's tool-result pruner threshold; each guide, with the files
 * it links that fit, outside a project and with the note of a project that lacks the add-on, and each linked file by
 * itself stay within it, and a Godot add-on's guide ends with the call that lists its declarations when that line fits;
 * each declaration list, and each script it leaves out or shortens, stays within it;
 * the guides or lists of several add-ons stay within `batchChars`; a search of each category describes all of the
 * category's add-ons, inside a project as outside one, also in a project that has every add-on with the longest notes on
 * what it has, as the system prompt section and the tool's description promise; and a query that names Godot or Blender
 * keeps to that application's add-ons.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { CATEGORIES, GUIDE_FILE, guideReferences, loadCatalog, loadGuides, parseGuide, type GameAddonCatalog } from '../src/catalog.ts'
import GameAddons from '../src/index.ts'
import { GameAddonManager } from '../src/manager.ts'
import { MCP_WORDING } from '../src/mcp.ts'
import { gameAddonToolDefinition, SESSION_WORDING, type GameAddonToolWording } from '../src/tools.ts'
import { scratch, writeProject } from './fixtures.ts'
import { BUNDLED_SKILLS_DIR, CATALOG_DIR } from './shipped-catalog.ts'

/** The gamedev preset's profile overlay beside the catalog, whose compaction group mounts the tool-result pruner. */
const GAMEDEV_OVERLAY = join(CATALOG_DIR, '..', 'gamedev.cordis.patch.yml')

/** The overlay that inserts the `game-addons` row into the Web and Desktop profiles. */
const GAME_TOOLS_OVERLAY = join(CATALOG_DIR, '..', 'game-tools.cordis.patch.yml')

/** The guides that go with the add-ons in the Web and Desktop profiles, as the `game-addons` row's `guides` names them. */
const ROW_GUIDES = ['game-look', 'game-ui'].map(name => join(BUNDLED_SKILLS_DIR, name, GUIDE_FILE))

const catalog = await loadCatalog(CATALOG_DIR)
const guides = await loadGuides(ROW_GUIDES, catalog)

/** The two surfaces with their wording. */
const SURFACES: ReadonlyArray<readonly [string, GameAddonToolWording]> = [['Session', SESSION_WORDING], ['MCP', MCP_WORDING]]

/** Every config of a parsed overlay row with the given id, at any depth. */
function rowConfigs(node: unknown, id: string): unknown[] {
  if (Array.isArray(node)) return node.flatMap(item => rowConfigs(item, id))
  if (typeof node !== 'object' || node === null) return []
  const fields: ReadonlyArray<readonly [string, unknown]> = Object.entries(node)
  const own = fields.some(([key, value]) => key === 'id' && value === id) ? [fields.find(([key]) => key === 'config')?.[1]] : []
  return [...own, ...fields.flatMap(([, value]) => rowConfigs(value, id))]
}

/**
 * One numeric field of the config of an overlay's row.
 * @param overlay - absolute path of the overlay.
 * @param id - the row's id, which the overlay has once.
 * @param field - the config field.
 * @returns the field's value, or undefined when the row leaves it out.
 */
async function rowNumber(overlay: string, id: string, field: string): Promise<number | undefined> {
  const configs = rowConfigs(parseYaml(await readFile(overlay, 'utf8'), { logLevel: 'error' }), id)
  expect(configs, `${id} rows in ${overlay}`).toHaveLength(1)
  const [config] = configs
  const fields: ReadonlyArray<readonly [string, unknown]> = typeof config === 'object' && config !== null ? Object.entries(config) : []
  const value = fields.find(([key]) => key === field)?.[1]
  if (value !== undefined) expect(value, `${id}.${field}`).toBeTypeOf('number')
  return typeof value === 'number' ? value : undefined
}

/** The plugin's Config with only its required fields, which gives each other field's default. */
const DEFAULTS = GameAddons.Config({ catalogDir: '/unused/catalog', dataRoot: '/unused/data', blenderStore: '/unused/store' })

/** The `resultChars` that the Web and Desktop profiles give the `game-addons` row: its own, or the Config's default. */
const RESULT_CHARS = await rowNumber(GAME_TOOLS_OVERLAY, 'game-addons', 'resultChars') ?? DEFAULTS.resultChars

/** The `batchChars` that the Web and Desktop profiles give the `game-addons` row: its own, or the Config's default. */
const BATCH_CHARS = await rowNumber(GAME_TOOLS_OVERLAY, 'game-addons', 'batchChars') ?? DEFAULTS.batchChars

/** Run one call of the tool over the shipped catalog and return its result text. */
type Call = (args: Record<string, unknown>) => Promise<string>

/**
 * The tool of one surface over the shipped catalog, with every add-on on, as the profiles configure it; nothing
 * downloads or installs.
 * @param shipped - the shipped catalog.
 * @param wording - the surface's wording.
 * @param project - the folder of the project that every call names; without it, no call has a project, which no search
 *   or guide needs.
 * @returns a function that runs one call.
 */
function tool(shipped: GameAddonCatalog, wording: GameAddonToolWording, project?: string): Call {
  const manager = new GameAddonManager({
    catalog: shipped,
    downloads: { cacheDir: '/unused/archives', fetch: () => Promise.reject(new Error('The shipped-results spec downloads nothing.')) },
    blenderStore: '/unused/store',
    assetsDir: '/unused/assets',
    importProject: () => Promise.resolve(undefined),
    now: () => new Date('2026-11-23T12:00:00Z'),
    changed: () => {},
    allowed: () => true,
  })
  const definition = gameAddonToolDefinition({
    manager,
    guides,
    resultChars: RESULT_CHARS,
    batchChars: BATCH_CHARS,
    project: () => project === undefined ? Promise.reject(new Error('No project.')) : Promise.resolve(project),
  }, wording)
  const exec = { signal: new AbortController().signal } as ToolRunContext
  return async (args) => {
    const value = await definition.execute(args, exec) as JsonValue
    return definition.output.render(args, value).map(block => block.type === 'text' ? block.text : '').join('')
  }
}

/** The length of a text in Unicode code points, as the pruner counts it. */
function codePoints(text: string): number {
  return Array.from(text).length
}

/** The start of the line that ends a declaration list whose scripts it shows without some of their lines. */
const SHORTENED = 'Shortened to fit by leaving out comments, dictionary keys, or exported properties'

/** The line that ends the guide of a Godot add-on, with the call that lists what its scripts declare. */
function apiLine(id: string): string {
  return `Its classes, signals, functions, and properties with their types: game_addons action api, id ${id}.`
}

/**
 * The result that joins the results of several add-ons, each of which fits in one result by itself, as a call with ids
 * gives it: the results in the order named while they and the sentence that names the rest fit in `batchChars`.
 * @param singles - each add-on's id and its result for a call with its id alone.
 * @param leftOut - the sentence that names the ids left out.
 * @returns the joined result.
 */
function joined(singles: ReadonlyArray<readonly [string, string]>, leftOut: (ids: readonly string[]) => string): string {
  for (let shown = singles.length; shown >= 1; shown -= 1) {
    const rest = singles.slice(shown).map(([id]) => id)
    const text = [...singles.slice(0, shown).map(([, single]) => single), ...rest.length === 0 ? [] : [leftOut(rest)]].join('\n\n')
    if (codePoints(text) <= BATCH_CHARS) return text
  }
  throw new Error('Not even the first result fits in batchChars beside the sentence that names the others.')
}

/**
 * Check that each file a guide links comes with the guide or is named with the call that shows it, and that this call's
 * result stays within the result limit.
 * @param call - the tool of one surface.
 * @param id - the guide's id.
 * @param references - the files that the guide links.
 * @param guide - the guide's result.
 */
async function checkReferences(call: Call, id: string, references: readonly string[], guide: string): Promise<void> {
  for (const reference of references) {
    const left = `The file ${reference}, which this guide links, did not fit in this result; read it with action guide, id ${id}, and reference ${reference}.`
    expect(guide.includes(`The file ${reference}, which this guide links:\n\n`) || guide.includes(left), `${id} names ${reference}`).toBe(true)
    const file = await call({ action: 'guide', id, reference })
    expect(file, `${id} ${reference}`).toMatch(new RegExp(`^The file ${reference.replaceAll('.', '\\.')}, which the guide ${id} links:\n\n`, 'u'))
    expect(codePoints(file), `${id} ${reference} result`).toBeLessThanOrEqual(RESULT_CHARS)
  }
}

describe('game_addons over the shipped catalog', () => {
  it('keeps results within the threshold of the gamedev preset\'s tool-result pruner', async () => {
    const threshold = await rowNumber(GAMEDEV_OVERLAY, 'tool-result-pruner', 'thresholdChars')
    expect(threshold, 'the pruner row sets thresholdChars').toBeTypeOf('number')
    expect(RESULT_CHARS).toBe(threshold)
  })

  it.each(SURFACES)('returns every guide for the %s agent within the result limit, also in a project that lacks the add-on, and each file it leaves out by its reference', async (_surface, wording) => {
    const folder = await scratch('shipped-guides')
    try {
      const call = tool(catalog, wording)
      const inside = tool(catalog, wording, await writeProject(join(folder.root, 'game')))
      const named = [...catalog.entries.map(entry => entry.id), ...guides.keys()]
      for (const id of named) {
        const own = guides.get(id)
        const path = own === undefined ? join(catalog.folder(id), GUIDE_FILE) : join(own.folder, GUIDE_FILE)
        const references = guideReferences(parseGuide(await readFile(path, 'utf8'), path).body)
        const guide = await call({ action: 'guide', id })
        // In a project without the add-on, a note before the guide says so.
        const entry = catalog.get(id)
        const noted = await inside({ action: 'guide', id })
        if (entry !== undefined) expect(noted, `${id} in a project`).toMatch(new RegExp(`^${entry.title.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')} is not in this project; install it before following this guide\\.\n\n`, 'u'))
        for (const [where, result] of [['outside a project', guide], ['in a project', noted]] as const) {
          expect(codePoints(result), `${id} guide result ${where}`).toBeLessThanOrEqual(RESULT_CHARS)
          if (entry?.host === 'godot' && !result.endsWith(`\n\n${apiLine(id)}`)) {
            // The line on the add-on's declarations goes only when the guide leaves it no room.
            expect(codePoints(result) + 2 + codePoints(apiLine(id)), `${id} leaves out the line on its declarations ${where}`).toBeGreaterThan(RESULT_CHARS)
          }
        }
        await checkReferences(call, id, references, guide)
      }
    } finally {
      await folder.cleanup()
    }
  })

  it.each(SURFACES)('lists what each add-on whose source the catalog ships declares for the %s agent within the result limit, and each script it leaves out or shortens by itself', async (_surface, wording) => {
    const call = tool(catalog, wording)
    const own = catalog.entries.filter(entry => entry.godot?.overlay !== undefined && entry.archive === undefined)
    expect(own.length).toBeGreaterThan(10)
    for (const entry of own) {
      const list = await call({ action: 'api', id: entry.id })
      const [heading, ...lines] = list.split('\n')
      expect(heading, entry.id).toBe(`What ${entry.id} declares (names that start with _ are left out):`)
      expect(codePoints(list), `${entry.id} declaration list`).toBeLessThanOrEqual(RESULT_CHARS)
      const left = /^… and \d+ more scripts? \(([^)]*)\): game_addons action api, id /mu.exec(list)?.[1]
      // The scripts shown, each from its header line, and those that the list says it shortened.
      const shown = lines.filter(line => !line.startsWith(' ') && !line.startsWith('… and ') && !line.startsWith('Shortened to fit')).map(line => line.split(': ')[0] ?? line)
      const named = new RegExp(`^${SHORTENED}: (.*); one script's whole list: game_addons action api, id `, 'mu').exec(list)?.[1]
      const shortened = named === 'every script above' ? shown : named?.split(', ').filter(name => name !== '…') ?? []
      expect(shortened.every(file => shown.includes(file)), `${entry.id} names the scripts it shortened`).toBe(true)
      for (const file of [...left?.split(', ').filter(name => name !== '…') ?? [], ...shortened]) {
        const script = await call({ action: 'api', id: entry.id, reference: file })
        expect(script.split('\n')[0], `${entry.id} ${file}`).toBe(`What ${file} of ${entry.id} declares (names that start with _ are left out):`)
        expect(codePoints(script), `${entry.id} ${file} list`).toBeLessThanOrEqual(RESULT_CHARS)
      }
    }
  })

  it.each(SURFACES)('joins the guides and the declaration lists of 12 add-ons for the %s agent within batchChars, naming those that did not fit', async (_surface, wording) => {
    const call = tool(catalog, wording)
    const own = catalog.entries.filter(entry => entry.godot?.overlay !== undefined && entry.archive === undefined)
    const ids = own.slice(0, 12).map(entry => entry.id)
    expect(ids).toHaveLength(12)
    const guides = await Promise.all(ids.map(async id => [id, await call({ action: 'guide', id })] as const))
    const guidesLeft = (left: readonly string[]): string => left.length === 1
      ? `The guide of ${left.join('')} did not fit in this result; read it with action guide and that id.`
      : `The guides of ${left.join(', ')} did not fit in this result; read them with action guide and those ids.`
    const joinedGuides = await call({ action: 'guide', ids })
    expect(joinedGuides).toBe(joined(guides, guidesLeft))
    expect(joinedGuides).toContain('did not fit in this result')
    const lists = await Promise.all(ids.map(async id => [id, await call({ action: 'api', id })] as const))
    const listsLeft = (left: readonly string[]): string => left.length === 1
      ? `The list of ${left.join('')} did not fit in this result; read it with action api and that id.`
      : `The lists of ${left.join(', ')} did not fit in this result; read them with action api and those ids.`
    expect(await call({ action: 'api', ids })).toBe(joined(lists, listsLeft))
  })

  it('describes all of each category\'s add-ons in full, inside a project that has none of them as outside one', async (test) => {
    const folder = await scratch('shipped-results')
    test.onTestFinished(() => folder.cleanup())
    const outside = tool(catalog, SESSION_WORDING)
    const inside = tool(catalog, SESSION_WORDING, await writeProject(join(folder.root, 'Games', 'Knight Training Yard')))
    for (const category of CATEGORIES) {
      const members = catalog.entries.filter(entry => entry.category === category)
      if (members.length === 0) continue
      const result = await outside({ action: 'search', category })
      expect(result.split('\n')[0], `${category}: shorten its entries' descriptions, or the search lists them by cue alone`).toBe(`${String(members.length)} matching add-on${members.length === 1 ? '' : 's'}:`)
      for (const entry of members) expect(result, `${category} ${entry.id}`).toContain(`\n- ${entry.id}: ${entry.title} ${entry.version} (`)
      // The project adds a note only on what it has, and its folder does not lengthen the descriptions' result.
      expect(await inside({ action: 'search', category }), `${category} in a project`).toBe(result)
    }
  })

  it('describes all of each category\'s add-ons in full within the result limit in projects that have every add-on', async (test) => {
    const folder = await scratch('shipped-results')
    test.onTestFinished(() => folder.cleanup())
    // A version as long as the catalog's versions run, which each note on what a project has repeats.
    const version = '2026.12.31+abcdef0.wasd.12'
    const recorded = await writeProject(join(folder.root, 'recorded'))
    await mkdir(join(recorded, '.wasdengine'))
    const addons = catalog.entries.map(entry => ({
      id: entry.id, title: entry.title, host: entry.host, version, license: entry.license,
      paths: entry.godot === undefined ? [] : [`addons/${entry.godot.addonDir}`], installedAt: '2026-11-23T12:00:00.000Z',
    }))
    await writeFile(join(recorded, '.wasdengine', 'addons.json'), JSON.stringify({ format: 1, addons }))
    // Copies without a record, whose notes are the longest.
    const copied = await writeProject(join(folder.root, 'copied'))
    for (const entry of catalog.entries) {
      if (entry.godot === undefined) continue
      await mkdir(join(copied, 'addons', entry.godot.addonDir), { recursive: true })
      if (entry.godot.plugin !== undefined) await writeFile(join(copied, 'addons', entry.godot.addonDir, entry.godot.plugin), `[plugin]\nversion="${version}"\n`)
    }
    for (const project of [recorded, copied]) {
      const call = tool(catalog, SESSION_WORDING, project)
      for (const category of CATEGORIES) {
        const members = catalog.entries.filter(entry => entry.category === category)
        if (members.length === 0) continue
        const result = await call({ action: 'search', category })
        expect(result.split('\n')[0], `${category} in ${project}`).toBe(`${String(members.length)} matching add-on${members.length === 1 ? '' : 's'}:`)
        for (const entry of members) expect(result, `${category} ${entry.id} in ${project}`).toContain(`\n- ${entry.id}: ${entry.title} ${entry.version} (`)
        expect(codePoints(result), `${category} in ${project}`).toBeLessThanOrEqual(RESULT_CHARS)
      }
    }
  })

  it('keeps to Blender\'s or Godot\'s add-ons for a query that names one, and gives the index for common words alone', async () => {
    const call = tool(catalog, MCP_WORDING)
    const blender = catalog.entries.filter(entry => entry.host === 'blender')
    for (const query of ['blender', 'blender add-ons', 'Blender addons']) {
      const result = await call({ action: 'search', query })
      expect(result.split('\n')[0], query).toBe(`${String(blender.length)} matching add-ons:`)
      for (const entry of blender) expect(result, `${query} ${entry.id}`).toContain(`\n- ${entry.id}: ${entry.title} ${entry.version} (Blender,`)
    }
    const godot = catalog.entries.filter(entry => entry.host === 'godot')
    const plugins = await call({ action: 'search', query: 'godot plugin' })
    expect(plugins.split('\n')[0]).toBe(`The ${String(godot.length)} matching add-ons, too many to describe in one result, under their categories, with what each is for:`)
    for (const entry of godot) expect(plugins, entry.id).toContain(`\n- ${entry.id}: ${entry.cue}`)
    expect(plugins).not.toContain('(Blender)')
    expect(codePoints(plugins)).toBeLessThanOrEqual(RESULT_CHARS)
    expect((await call({ action: 'search', query: 'game' })).split('\n')[0]).toBe(`The catalog's ${String(catalog.entries.length)} add-ons, under their categories, with what each is for:`)
  })
})
