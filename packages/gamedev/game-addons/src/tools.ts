/**
 * The model-facing `game_addons` tool: search the curated catalog of Godot and Blender add-ons, read an add-on's
 * usage guide, install or remove one in the game project, and list what the project has. A search without words or
 * filters returns the catalog's index, a few words on every add-on by category; one with an id or words to rank by
 * describes the best matches in full; one with filters alone, or with words that only name Godot or Blender, gives
 * every match, in full when the result fits within the host's `resultChars` and as the index of the matches otherwise, so
 * no result grows with the catalog beyond its index. Whether the matches come in full does not depend on the project:
 * the notes on what the project has of each match come when they fit too, and otherwise one line says how many of them
 * the project has. One set of definitions
 * serves the Session's own agent, whose project paths are relative to its working directory, and agents connected
 * through WASD Engine's MCP server, which name projects by absolute path and call the Blender, GIMP, and SuperCollider
 * tools by other names, which their guides and notes use. A guide comes with the `references/` files it links while the
 * result fits within `resultChars`; it names each other one with the call that shows it, and a Godot add-on's guide ends
 * with the call that lists what its scripts declare. Action api makes that list from the add-on's GDScript when it is
 * asked for (`api.ts`), from the project's copy or the catalog's own. guide, api, and install take up to
 * {@link MOST_IDS} add-ons in one call: the guides and lists join while the result stays within the host's
 * `batchChars`, and the add-ons that did not fit are named for the next call; the installations run one after another
 * with one import of the project after the last, and one that fails does not stop the others unless its undo failed
 * too. An installation stops at its own time limit, a minute before the call's, so that its result still names what it
 * installed. The guides that go with the add-ons without being one's, such as the order in which a 3D game's look is
 * built, show by name and close the index. The agent decides when to install or remove an add-on: neither action asks the user. An
 * add-on that the user turned off in the Add-ons dialog is missing from searches, its guide, list, and installation are
 * refused, the list marks it, and a guide that goes with the add-ons names it as turned off.
 * @module @deepseek-ai/dsh-game-addons/src/tools
 */
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, ToolArgsError, type InferValue, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { declarationList, declaresNames, readAddonSource, referencedScript, scriptDeclarationList, scriptFiles } from './api.ts'
import { CATEGORIES, GUIDE_FILE, guideReferences, parseGuide, queryTerms, type CatalogGuide, type ParsedGuide } from './catalog.ts'
import { batchFailure, GameAddonError, type GameAddonFailure } from './errors.ts'
import { copyVersionNote, type GameAddonManager } from './manager.ts'
import { CATEGORY_TITLES, GUIDES_HEADING } from './prompt.ts'
import type { GameAddon, GameAddonBatchInstallResult, GameAddonCategory, GameAddonPresence, GameAddonStage, GameAddonView } from './types.ts'

/** Name of the tool. */
export const TOOL_NAME = 'game_addons'

/** Actions of the tool. */
export const ACTIONS = ['search', 'guide', 'api', 'install', 'remove', 'list'] as const

/** Most add-ons that one call of guide, api, or install takes with ids. */
export const MOST_IDS = 12

/**
 * Most add-ons that a search with an add-on's id or words to rank by describes in full: the best of its matches. A
 * search without words or filters gives the catalog's index instead, which says a few words of every add-on.
 */
export const SEARCH_LIMIT = 8

/** Time limit of an installation or removal: a download, unpacking, and an import of the project. */
const CHANGE_TIMEOUT_MS = 15 * 60_000

/**
 * Time that an installation leaves between the end of its own time limit, counted from the start of the call, and the
 * end of {@link CHANGE_TIMEOUT_MS}, which the executor counts from a moment before: time to stop the import of the
 * project, put back an add-on that was taking its place, and return what the call installed, which a result that the
 * executor's time limit replaces would lose.
 */
const STOP_MARGIN_MS = 60_000

/**
 * The time limit of an installation, which ends {@link STOP_MARGIN_MS} before the call's.
 * @param started - `performance.now()` at the start of the call.
 * @returns the signal that the limit aborts with a `GAME_ADDON_TIMED_OUT` error, and the disposal that clears its timer.
 */
function installTimeLimit(started: number): Disposable & { readonly signal: AbortSignal } {
  const limit = new AbortController()
  const timer = setTimeout(() => {
    limit.abort(new GameAddonError('The call ran out of time; install the add-ons that it did not install in another call.', 'GAME_ADDON_TIMED_OUT'))
  }, Math.max(0, started + CHANGE_TIMEOUT_MS - STOP_MARGIN_MS - performance.now()))
  return { signal: limit.signal, [Symbol.dispose]: () => { clearTimeout(timer) } }
}

/** What the tool needs from the plugin. */
export interface GameAddonToolHost {
  /** The add-on manager. */
  readonly manager: GameAddonManager
  /** The guides that go with the add-ons without being one's, by name; action guide shows them and the index names them. */
  readonly guides: ReadonlyMap<string, CatalogGuide>
  /**
   * Most Unicode code points of a result that stays whole: a guide brings the files it links, a search with filters
   * alone describes its matches in full, and an add-on's list of declarations shows them all, only within it. The
   * plugin's `resultChars` Config sets it.
   */
  readonly resultChars: number
  /**
   * Most Unicode code points of a result that joins the guides or lists of several add-ons, at least `resultChars`. The
   * plugin's `batchChars` Config sets it.
   */
  readonly batchChars: number
  /**
   * The game project of a call.
   * @param requested - the `project` argument, or undefined for the nearest project.
   * @param exec - the call's execution.
   * @returns the absolute folder that holds `project.godot`.
   * @throws when there is no Godot project there.
   */
  project(requested: string | undefined, exec: ToolRunContext): Promise<string>
}

/** How one surface's descriptions name projects, and how its results point to add-on guides. */
export interface GameAddonToolWording {
  /** Description of the `project` parameter. */
  readonly project: string
  /**
   * The install result's last sentences: where the installed add-ons' guides are and, when one of them is a Godot
   * add-on, that their guides and what their scripts declare are read in one message before the code that uses them.
   * @param ids - the ids of the add-ons that are now installed, in the order named; at least one.
   * @param scripted - whether one of them is a Godot add-on, whose scripts action api lists.
   * @returns the sentences.
   */
  readonly installed: (ids: readonly string[], scripted: boolean) => string
  /**
   * Where the list result says an installed add-on's guide is.
   * @param id - the add-on id.
   * @returns the words, such as the call that shows the guide.
   */
  readonly guideOf: (id: string) => string
  /**
   * A text written for the Session's agent, such as a guide or an installation note, with the names this surface's
   * agent calls the tools by.
   * @param text - the text, which names the Blender, GIMP, and SuperCollider tools as a Session lists them.
   * @returns the text with this surface's tool names.
   */
  readonly toolNames: (text: string) => string
}

/** Wording of the Session's own tool, whose agent reads an installed add-on's guide as the skill of its id. */
export const SESSION_WORDING: GameAddonToolWording = {
  project: 'Folder containing project.godot, relative to the working directory. Default: the nearest project.godot.',
  installed: (ids, scripted) => {
    const [id] = ids
    if (ids.length === 1 && id !== undefined) {
      return scripted
        ? `Its guide is now the skill ${id}. Whoever writes the code that uses it reads two things first, in one message: that skill and what its scripts declare (action api, id). Do not search an add-on's source for names.`
        : `Its guide is now the skill ${id}; load it before using the add-on.`
    }
    return scripted
      ? `Their guides are now the skills ${ids.join(', ')}. Whoever writes the code that uses them reads two things first, in one message: those skills and what their scripts declare (action api, ids). Do not search an add-on's source for names.`
      : `Their guides are now the skills ${ids.join(', ')}; load them before using the add-ons.`
  },
  guideOf: id => `the skill ${id}`,
  toolNames: text => text,
}

const STRING = { type: 'string', required: true } as const
const STRINGS = { type: 'array', required: true, items: { type: 'string' } } as const
const BOOLEAN = { type: 'boolean', required: true } as const
const HOST = { type: 'string', enum: ['godot', 'blender'], required: true } as const

const VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: STRING,
    title: STRING,
    host: { type: 'string', enum: ['godot', 'blender'], required: true },
    version: STRING,
    category: { type: 'string', enum: CATEGORIES, required: true },
    cue: STRING,
    summary: STRING,
    useWhen: STRING,
    avoidWhen: { type: 'string' },
    tags: STRINGS,
    stages: STRINGS,
    license: STRING,
    credit: { type: 'string' },
    homepage: STRING,
    bytes: { type: 'integer', description: 'Download size, the asset pack included.' },
    shipsWith: { type: 'string', enum: ['blender', 'app'], description: 'For an add-on without a download: blender ships inside Blender, app inside WASD Engine.' },
    assets: {
      type: 'object',
      description: 'The asset pack installed with the add-on.',
      additionalProperties: false,
      properties: { license: STRING, bytes: { type: 'integer', required: true }, homepage: STRING },
    },
    conflicts: STRINGS,
    allowed: { type: 'boolean', description: 'false when the user turned the add-on off, so agents cannot use it; absent otherwise.' },
    presence: { type: 'string', enum: ['installed', 'found', 'absent'] },
    presentVersion: { type: 'string', description: 'Version the project has, when it has the add-on.' },
  },
} as const

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ACTIONS, required: true },
    projectDir: { type: 'string' },
    addons: { type: 'array', items: VIEW_SCHEMA },
    total: { type: 'integer' },
    matched: {
      type: 'integer',
      description: 'How many add-ons a search with words or filters matched; addons holds the best of them, or index holds them all when a search without words to rank by matched too many to describe in one result.',
    },
    inProject: {
      type: 'integer',
      description: 'How many of the matches in addons the project has, from a search without words to rank by whose matches fit described in full but not with a note on each one\'s presence; the result says this number instead of those notes.',
    },
    index: {
      type: 'array',
      description: 'The catalog by category, from a search without words or filters, or the matches by category, from a search without words to rank by whose matches do not fit described in full.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: CATEGORIES, required: true },
          title: STRING,
          addons: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: { id: STRING, host: { type: 'string', enum: ['godot', 'blender'], required: true }, cue: STRING, presence: { type: 'string', enum: ['installed', 'found', 'absent'] } },
            },
          },
        },
      },
    },
    guides: {
      type: 'array',
      description: 'The guides that go with the add-ons, which action guide shows by name, from a search without words or filters.',
      items: { type: 'object', additionalProperties: false, properties: { name: STRING, description: STRING } },
    },
    guide: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: STRING,
        title: STRING,
        presence: { type: 'string', enum: ['installed', 'found', 'absent'] },
        reference: { type: 'string', description: 'The file of the guide\'s folder that the result shows instead of the guide.' },
        text: { type: 'string', required: true, description: 'The whole result: the guide with its notes and the linked files that fit, or the file that reference names.' },
      },
    },
    api: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: STRING,
        reference: { type: 'string', description: 'The script of the add-on whose list the result shows instead of the add-on\'s.' },
        text: { type: 'string', required: true, description: 'The whole result: what the add-on\'s scripts declare, or why there is no list.' },
      },
    },
    batch: {
      type: 'object',
      description: 'The guides or lists of a call with several ids.',
      additionalProperties: false,
      properties: {
        shown: {
          type: 'array',
          required: true,
          description: 'The add-ons whose guide or list the result holds, in the order named; the text of one that failed says why.',
          items: { type: 'object', additionalProperties: false, properties: { id: STRING, text: STRING } },
        },
        left: { ...STRINGS, description: 'The ids whose guides or lists did not fit in the result.' },
      },
    },
    install: {
      type: 'object',
      additionalProperties: false,
      properties: {
        addons: {
          type: 'array',
          required: true,
          description: 'The add-ons that are now installed, in the order named.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: STRING,
              title: STRING,
              host: HOST,
              version: STRING,
              license: STRING,
              unchanged: BOOLEAN,
              paths: STRINGS,
              notes: STRINGS,
            },
          },
        },
        failed: {
          type: 'array',
          required: true,
          description: 'The add-ons that were not installed, with why.',
          items: { type: 'object', additionalProperties: false, properties: { id: STRING, reason: STRING } },
        },
        imported: { ...BOOLEAN, description: 'Whether the project was imported once after the installations.' },
        importIssues: STRINGS,
        notes: { ...STRINGS, description: 'Facts about the call as a whole, such as a skipped import.' },
      },
    },
    remove: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: STRING,
        removed: STRINGS,
        backup: { type: 'string' },
        references: STRINGS,
        kept: { type: 'array', items: { type: 'string' }, description: 'Settings of the add-on that the project changed since its installation, which keep the project\'s values.' },
      },
    },
  },
} as const

type ToolValue = InferValue<typeof OUTPUT_SCHEMA>
type ViewValue = InferValue<typeof VIEW_SCHEMA>
type BatchValue = NonNullable<ToolValue['batch']>
type InstallValue = NonNullable<ToolValue['install']>

function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

function presenceFields(presence: GameAddonPresence | undefined): Pick<ViewValue, 'presence' | 'presentVersion'> {
  if (presence === undefined) return {}
  if (presence.state === 'absent') return { presence: 'absent' }
  return { presence: presence.state, ...presence.version === undefined ? {} : { presentVersion: presence.version } }
}

/**
 * The value of one add-on's view in a result.
 * @param view - the view.
 * @param presence - whether the value says what the project has of the add-on.
 * @returns the value.
 */
function viewValue(view: GameAddonView, presence = true): ViewValue {
  return {
    id: view.id,
    title: view.title,
    host: view.host,
    version: view.version,
    category: view.category,
    cue: view.cue,
    summary: view.summary,
    useWhen: view.useWhen,
    ...view.avoidWhen === undefined ? {} : { avoidWhen: view.avoidWhen },
    tags: [...view.tags],
    stages: [...view.stages],
    license: view.license,
    ...view.credit === undefined ? {} : { credit: view.credit },
    homepage: view.homepage,
    ...view.bytes === undefined ? {} : { bytes: view.bytes },
    ...view.shipsWith === undefined ? {} : { shipsWith: view.shipsWith },
    ...view.assets === undefined ? {} : { assets: { ...view.assets } },
    conflicts: [...view.conflicts],
    ...view.allowed ? {} : { allowed: false },
    ...presence ? presenceFields(view.presence) : {},
  }
}

function sizeText(view: ViewValue): string {
  const bytes = view.bytes
  // Nothing is downloaded for an add-on inside Blender, or for one that WASD Engine wrote and ships.
  if (bytes === undefined) return view.shipsWith === 'blender' ? 'ships inside Blender' : 'ships with WASD Engine'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function assetsText(view: ViewValue): string {
  return view.assets === undefined ? '' : ` with ${view.assets.license} assets`
}

/** The note on what the project has of an add-on; an add-on that it lacks, as outside a project, has none, as in the index. */
function presenceText(view: ViewValue): string {
  if (view.presence === 'installed') return `installed${view.presentVersion === undefined || view.presentVersion === view.version ? '' : ` (${view.presentVersion})`}`
  if (view.presence === 'found') return `in addons/ without a WASD Engine record${view.presentVersion === undefined ? '' : ` (version ${view.presentVersion})`}`
  return ''
}

/**
 * The line of a search result that says how many of its matches the project has, in place of a note on each one.
 * @param count - how many of the matches the project has.
 * @returns the line.
 */
function inProjectText(count: number): string {
  return `This project has ${String(count)} of them, which action list names.`
}

/** The search result when the user turned off every add-on. */
const NONE_ALLOWED = 'The user turned off every catalog add-on in WASD Engine\'s Add-ons dialog, so agents cannot use any. Do the work without add-ons, or ask the user to turn the ones it needs on there.'

/**
 * The text of one add-on described in full.
 * @param view - the add-on's value.
 * @param notes - whether the text notes what the project has of the add-on.
 * @returns the text.
 */
function renderView(view: ViewValue, notes = true): string {
  const state = [notes ? presenceText(view) : '', ...view.allowed === false ? ['turned off by the user'] : []].filter(part => part !== '').join(', ')
  return [
    `- ${view.id}: ${view.title} ${view.version} (${view.host === 'godot' ? 'Godot' : 'Blender'}, ${view.license}, ${sizeText(view)}${assetsText(view)})${state === '' ? '' : ` [${state}]`}`,
    `  ${view.summary}`,
    `  Use when: ${view.useWhen}`,
    ...view.avoidWhen === undefined ? [] : [`  Skip when: ${view.avoidWhen}`],
    ...view.conflicts.length === 0 ? [] : [`  Instead of: ${view.conflicts.join(', ')}`],
    ...view.credit === undefined ? [] : [`  Required credit: ${view.credit}`],
  ].join('\n')
}

/**
 * The sentence after the guides that a call with several ids shows, naming those that did not fit.
 * @param ids - the ids left out, in the order named.
 * @param alone - whether none was shown, as when the first guide is longer than the room beside this sentence: then
 *   each one is read by itself, since the same ids would give the same result again.
 * @returns the sentence.
 */
function guidesLeftOut(ids: readonly string[], alone = false): string {
  if (alone) return `The guides of ${ids.join(', ')} do not fit in one result together; read each with action guide and its id.`
  return ids.length === 1
    ? `The guide of ${ids.join('')} did not fit in this result; read it with action guide and that id.`
    : `The guides of ${ids.join(', ')} did not fit in this result; read them with action guide and those ids.`
}

/**
 * The sentence after the lists that a call with several ids shows, naming those that did not fit.
 * @param ids - the ids left out, in the order named.
 * @param alone - whether none was shown: then each one is read by itself, since the same ids would give the same result
 *   again.
 * @returns the sentence.
 */
function listsLeftOut(ids: readonly string[], alone = false): string {
  if (alone) return `The lists of ${ids.join(', ')} do not fit in one result together; read each with action api and its id.`
  return ids.length === 1
    ? `The list of ${ids.join('')} did not fit in this result; read it with action api and that id.`
    : `The lists of ${ids.join(', ')} did not fit in this result; read them with action api and those ids.`
}

/** The sentence that names the add-ons a result for several left out. */
type LeftOut = (ids: readonly string[], alone?: boolean) => string

/** The text of a result that joins the guides or lists of several add-ons. */
function batchText(batch: BatchValue, leftOut: LeftOut): string {
  return [...batch.shown.map(part => part.text), ...batch.left.length === 0 ? [] : [leftOut(batch.left, batch.shown.length === 0)]].join('\n\n')
}

/**
 * The parts of a result for several add-ons, kept in the order named while the whole result, with the sentence that
 * names the ones left out, stays within a limit.
 * @param parts - each add-on's id and text.
 * @param limit - most code points of the result.
 * @param leftOut - the sentence that names the ids left out.
 * @returns the parts shown and the ids left out.
 */
function packParts(parts: readonly { readonly id: string; readonly text: string }[], limit: number, leftOut: LeftOut): BatchValue {
  const shown: { id: string; text: string }[] = []
  for (const [index, part] of parts.entries()) {
    const rest = parts.slice(index + 1).map(item => item.id)
    // A part is kept only when the sentence that would name the ones after it fits too.
    if (codePoints(batchText({ shown: [...shown, part], left: rest }, leftOut)) > limit) break
    shown.push({ id: part.id, text: part.text })
  }
  return { shown, left: parts.slice(shown.length).map(part => part.id) }
}

/** A failure's reason as one sentence of a result. */
function reasonText(reason: string): string {
  const trimmed = reason.trim()
  return /[.!?:]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

/** The text of an installation's result. */
function installText(install: InstallValue, projectDir: string | undefined, wording: GameAddonToolWording): string {
  const where = projectDir === undefined ? '' : ` in ${projectDir}`
  const paths = (addon: InstallValue['addons'][number]): string => addon.paths.length === 0 ? '' : `: ${addon.paths.join(', ')}`
  const lines: string[] = []
  const [only] = install.addons
  if (only !== undefined && install.addons.length === 1 && install.failed.length === 0) {
    lines.push(only.unchanged
      ? `${only.title} ${only.version} was already installed${where}; nothing was downloaded.`
      : `Installed ${only.title} ${only.version} (${only.license})${where}${paths(only)}.`, ...only.notes)
  } else {
    const fresh = install.addons.filter(addon => !addon.unchanged).length
    const count = install.addons.length
    const head = fresh === 0
      ? `${count === 1 ? 'The add-on was' : `The ${String(count)} add-ons were`} already installed${where}`
      : `Installed ${String(fresh)} add-on${fresh === 1 ? '' : 's'}${where}`
    lines.push(`${head}${install.imported ? ' and imported the project once' : ''}.`)
    for (const addon of install.addons) {
      lines.push(addon.unchanged
        ? `- ${addon.title} ${addon.version} was already installed; nothing was downloaded.`
        : `- ${addon.title} ${addon.version} (${addon.license})${paths(addon)}.`, ...addon.notes.map(note => `  ${note}`))
    }
    for (const failure of install.failed) lines.push(`Not installed: ${failure.id}: ${reasonText(failure.reason)}`)
  }
  lines.push(...install.notes)
  if (install.importIssues.length > 0) lines.push(`The project's import reported:\n${install.importIssues.map(issue => `- ${issue}`).join('\n')}`)
  if (install.addons.length > 0) lines.push(wording.installed(install.addons.map(addon => addon.id), install.addons.some(addon => addon.host === 'godot')))
  return lines.join('\n')
}

/** The line under an add-on of the list result that says where its guide and its declarations are. */
function readFirst(view: ViewValue, wording: GameAddonToolWording): string[] {
  if (view.allowed === false || (view.presence !== 'installed' && view.presence !== 'found')) return []
  const declarations = view.host === 'godot' ? ` and its declarations (action api, id ${view.id})` : ''
  return [`  Read before coding: its guide (${wording.guideOf(view.id)})${declarations}.`]
}

function render(value: ToolValue, wording: GameAddonToolWording): string {
  switch (value.action) {
    case 'search': {
      if (value.total === 0) return NONE_ALLOWED
      const where = value.projectDir === undefined ? '' : ` for ${value.projectDir}`
      if (value.index !== undefined) {
        const groups = value.index.map(group => [
          `${group.title} (${group.category})`,
          ...group.addons.map((addon) => {
            const state = addon.presence === 'installed' ? ' [installed]' : addon.presence === 'found' ? ' [in addons/ without a WASD Engine record]' : ''
            return `- ${addon.id}${addon.host === 'blender' ? ' (Blender)' : ''}: ${addon.cue}${state}`
          }),
        ].join('\n'))
        if (value.matched !== undefined) {
          return `The ${value.matched} matching add-ons${where}, too many to describe in one result, under their categories, with what each is for:\n${groups.join('\n')}\n`
            + 'Search with an add-on\'s id, or add words, for when it helps, when to skip it, its size, license, and conflicts; read its guide with action guide, or install it with action install.'
        }
        const guides = (value.guides ?? []).map(guide => `- ${guide.name}: ${guide.description}`)
        return `The catalog's ${value.total ?? 0} add-ons${where}, under their categories, with what each is for:\n${groups.join('\n')}\n`
          + 'Search with an add-on\'s id, a category, or words for when it helps, when to skip it, its size, license, and conflicts; read its guide with action guide, or install it with action install.'
          + (guides.length === 0 ? '' : `\n${GUIDES_HEADING}\n${guides.join('\n')}`)
      }
      const addons = value.addons ?? []
      if (addons.length === 0) return 'No catalog add-on matches. Search with other words, or without a query for the catalog\'s index; Godot and Blender may already do this without an add-on.'
      // The header names no project folder, so that whether the descriptions fit does not depend on where the project is.
      const matched = value.matched ?? addons.length
      const head = matched > addons.length
        ? `The best ${addons.length} of ${matched} matching add-ons; narrow the search with more words or a category to see the others:`
        : `${addons.length} matching add-on${addons.length === 1 ? '' : 's'}:`
      // A count of the matches that the project has stands for the note on each one when those notes do not fit.
      const close = value.inProject === undefined ? 'Read one with action guide, or install it with action install.' : inProjectText(value.inProject)
      return `${head}\n${addons.map(view => renderView(view, value.inProject === undefined)).join('\n')}\n${close}`
    }
    case 'list': {
      const addons = value.addons ?? []
      if (addons.length === 0) return `${value.projectDir ?? 'This project'} has no catalog add-ons. Search the catalog with action search.`
      const off = addons.some(view => view.allowed === false) ? '; agents cannot use the ones the user turned off' : ''
      return `${value.projectDir ?? 'The project'} has ${addons.length} catalog add-on${addons.length === 1 ? '' : 's'}${off}:\n${addons.map(view => [renderView(view), ...readFirst(view, wording)].join('\n')).join('\n')}`
    }
    case 'guide':
      if (value.batch !== undefined) return batchText(value.batch, guidesLeftOut)
      return value.guide?.text ?? 'No guide.'
    case 'api':
      if (value.batch !== undefined) return batchText(value.batch, listsLeftOut)
      return value.api?.text ?? 'No list.'
    case 'install':
      return value.install === undefined ? 'Nothing was installed.' : installText(value.install, value.projectDir, wording)
    case 'remove': {
      const removed = value.remove
      if (removed === undefined) return 'Nothing was removed.'
      const moved = removed.backup === undefined || removed.removed.length === 0 ? '' : ` Its files moved to the backup ${removed.backup}: ${removed.removed.join(', ')}.`
      const lines = [`Removed ${removed.id} and its project.godot entries and notice.${moved}`]
      if (removed.kept !== undefined) lines.push(`The project changed these project.godot settings of the add-on since its installation, so they keep the project's values: ${removed.kept.join(', ')}.`)
      if (removed.references.length > 0) lines.push(`These files still use it and need changes:\n${removed.references.map(path => `- ${path}`).join('\n')}`)
      return lines.join('\n')
    }
  }
}

function stageOf(value: string | undefined): GameAddonStage | undefined {
  return value === 'prototype' || value === 'content' || value === 'polish' || value === 'ship' ? value : undefined
}

function categoryOf(value: string | undefined): GameAddonCategory | undefined {
  return CATEGORIES.find(category => category === value)
}

function requireId(id: string | undefined, action: string): string {
  if (id === undefined || id === '') throw new ToolArgsError([`action ${action} needs id, a catalog add-on id from action search.`])
  return id
}

/**
 * The add-ons that a call of guide, api, or install names: its id, or its ids without repeats.
 * @param args - the call's id and ids.
 * @param action - the action, for the refusals.
 * @returns the ids in the order named; at least one.
 * @throws {ToolArgsError} for neither or both, an empty id, and more than {@link MOST_IDS}.
 */
function requireIds(args: { readonly id?: string; readonly ids?: readonly string[] }, action: string): [string, ...string[]] {
  if (args.ids === undefined) {
    if (args.id === undefined || args.id === '') throw new ToolArgsError([`action ${action} needs id, a catalog add-on id from action search, or ids for several.`])
    return [args.id]
  }
  if (args.id !== undefined) throw new ToolArgsError([`action ${action} takes id or ids, not both.`])
  const [first, ...rest] = new Set(args.ids)
  if (first === undefined || first === '' || rest.includes('')) throw new ToolArgsError([`ids needs 1 to ${String(MOST_IDS)} catalog add-on ids from action search.`])
  if (rest.length >= MOST_IDS) throw new ToolArgsError([`ids takes at most ${String(MOST_IDS)} add-ons; name the others in another call.`])
  return [first, ...rest]
}

/** The length of a text in Unicode code points, as the tool-result pruner counts it. */
function codePoints(text: string): number {
  return Array.from(text).length
}

/** The first `count` code points of a text. */
function headOf(text: string, count: number): string {
  return Array.from(text).slice(0, count).join('')
}

/** The index's groups of some add-ons: each category that holds one, in the categories' order, with cues and presence. */
function indexGroups(views: readonly GameAddonView[]): NonNullable<ToolValue['index']> {
  return CATEGORIES.flatMap((category) => {
    const members = views.filter(view => view.category === category)
    if (members.length === 0) return []
    return [{
      category,
      title: CATEGORY_TITLES[category],
      addons: members.map(view => ({
        id: view.id,
        host: view.host,
        cue: view.cue,
        ...view.presence === undefined || view.presence.state === 'absent' ? {} : { presence: view.presence.state },
      })),
    }]
  })
}

/** Read one file of a guide's folder. */
async function linkedFile(folder: string, reference: string): Promise<string> {
  return (await readFile(join(folder, ...reference.split('/')), 'utf8')).trim()
}

/**
 * A guide as action guide shows it: the note and the guide's text, both whole, then each file of its folder that it
 * links, which the result's reader cannot open through the link, in the order of their first mention while the whole
 * result stays within `limit` code points, and last the tail, which the result leaves out only when the note, the
 * guide, and the lines that name its files leave no room for it; a file that does not fit is named with the call that
 * shows it. Tools have the names this surface's agent calls them by.
 * @param folder - absolute folder of the guide.
 * @param body - the guide's Markdown.
 * @param id - the id that action guide takes for the guide.
 * @param note - what the result says before the guide, such as that the project does not have the add-on; may be empty.
 * @param tail - what the result says after the guide, such as where an add-on's declarations are; may be empty.
 * @param wording - the surface's wording.
 * @param limit - most code points of the result, the host's `resultChars` or less.
 * @returns the result's text.
 */
async function guideText(
  folder: string, body: string, id: string, note: string, tail: string, wording: GameAddonToolWording, limit: number,
): Promise<string> {
  const head = wording.toolNames(`${note}${body.trim()}`)
  const files = await Promise.all(guideReferences(body).map(async reference => ({
    reference,
    text: wording.toolNames(`The file ${reference}, which this guide links:\n\n${await linkedFile(folder, reference)}`),
  })))
  const compose = (shown: number, ending: string): string => {
    const named = files.slice(shown).map(file => `The file ${file.reference}, which this guide links, did not fit in this result; read it with action guide, id ${id}, and reference ${file.reference}.`)
    return [head, ...files.slice(0, shown).map(file => file.text), ...named, ...ending === '' ? [] : [ending]].join('\n\n')
  }
  for (const ending of tail === '' ? [''] : [tail, '']) {
    for (let shown = files.length; shown >= 0; shown -= 1) {
      const text = compose(shown, ending)
      if (codePoints(text) <= limit) return text
    }
  }
  return compose(0, '')
}

/**
 * The value of an installation of add-ons, with the names this surface's agent calls the tools by.
 * @param result - the manager's outcome.
 * @param wording - the surface's wording.
 * @returns the value.
 */
function installValue(result: GameAddonBatchInstallResult, wording: GameAddonToolWording): InstallValue {
  return {
    addons: result.outcomes.flatMap(outcome => outcome.state === 'installed'
      ? [{
        id: outcome.addon.id,
        title: outcome.addon.title,
        host: outcome.addon.host,
        version: outcome.addon.version,
        license: outcome.addon.license,
        unchanged: outcome.unchanged,
        paths: [...outcome.addon.paths],
        notes: outcome.notes.map(note => wording.toolNames(note)),
      }]
      : []),
    failed: result.outcomes.flatMap(outcome => outcome.state === 'failed' ? [{ id: outcome.id, reason: wording.toolNames(outcome.error.message) }] : []),
    imported: result.imported,
    importIssues: [...result.importIssues],
    notes: result.notes.map(note => wording.toolNames(note)),
  }
}

/** The line that ends the guide of a Godot add-on whose scripts declare names. */
function declarationsTail(id: string): string {
  return `Its classes, signals, functions, and properties with their types: game_addons action api, id ${id}.`
}

/**
 * A file that a guide links, as action guide shows it for its `reference`, with the names this surface's agent calls
 * the tools by.
 * @param folder - absolute folder of the guide.
 * @param body - the guide's Markdown.
 * @param id - the id that action guide takes for the guide.
 * @param reference - the file, as the guide links it.
 * @param wording - the surface's wording.
 * @returns the result's text.
 * @throws {ToolArgsError} when the guide links no such file.
 */
async function referenceText(folder: string, body: string, id: string, reference: string, wording: GameAddonToolWording): Promise<string> {
  const linked = guideReferences(body)
  if (!linked.includes(reference)) {
    throw new ToolArgsError([`the guide ${id} links no file ${JSON.stringify(reference)}; ${linked.length === 0 ? 'it links none' : `it links ${linked.join(', ')}`}.`])
  }
  return wording.toolNames(`The file ${reference}, which the guide ${id} links:\n\n${await linkedFile(folder, reference)}`)
}

/**
 * Build the `game_addons` tool definition for one surface.
 * @param host - the manager and the project resolution of this surface.
 * @param wording - how the descriptions name projects and the results point to add-on guides.
 * @returns the definition, not registered.
 */
export function gameAddonToolDefinition(host: GameAddonToolHost, wording: GameAddonToolWording): ToolDefinition {
  const { manager } = host

  /**
   * Whether a Godot add-on's guide ends with the call that lists what its scripts declare: when they declare a name that
   * the list shows, or when no copy of them is here to read yet.
   */
  async function listsDeclarations(addon: GameAddon, projectDir: string | undefined): Promise<boolean> {
    if (addon.godot === undefined) return false
    let source
    try {
      source = await readAddonSource(addon, manager.catalog.dir, projectDir)
    } catch (error) {
      // The project's copy cannot be read here; action api says why, so the guide still points to it.
      void error
      return true
    }
    return source === undefined || declaresNames(source)
  }

  /** The guide of an add-on of the catalog. */
  async function addonGuide(id: string): Promise<ParsedGuide> {
    const path = join(manager.catalog.folder(id), GUIDE_FILE)
    return parseGuide(await readFile(path, 'utf8'), path)
  }

  /**
   * One guide as action guide shows it for one id: a guide that goes with the add-ons, which names the add-ons in it
   * that the user turned off, or an add-on's guide, which notes when the project does not have the add-on or has a
   * copy of it that may be another version (`copyVersionNote`).
   * @throws {GameAddonError} for an unknown id and an add-on that the user turned off.
   */
  async function guideValue(
    id: string, projectDir: string | undefined, presenceOf: (id: string) => Promise<GameAddonPresence | undefined>,
  ): Promise<NonNullable<ToolValue['guide']>> {
    const own = host.guides.get(id)
    if (own !== undefined) {
      // A guide that names add-ons the user turned off says so, since agents cannot use them.
      const off = manager.catalog.entries.filter(addon => !manager.allowed(addon.id) && own.body.includes(`\`${addon.id}\``)).map(addon => addon.id)
      const note = off.length === 0 ? '' : `The user turned off ${off.join(', ')} in WASD Engine's Add-ons dialog, so agents cannot use ${off.length === 1 ? 'it' : 'them'}: do ${off.length === 1 ? 'its' : 'their'} steps without ${off.length === 1 ? 'it' : 'them'}.\n\n`
      return { id, title: id, text: await guideText(own.folder, own.body, id, note, '', wording, host.resultChars) }
    }
    const addon = manager.usableEntry(id)
    const folder = manager.catalog.folder(id)
    const guide = await addonGuide(id)
    const presence = await presenceOf(id)
    const lead = presence?.state === 'absent' ? `${addon.title} is not in this project; install it before following this guide.` : copyVersionNote(addon, presence)
    const note = lead === '' ? '' : `${lead}\n\n`
    const tail = await listsDeclarations(addon, projectDir) ? declarationsTail(id) : ''
    return {
      id,
      title: addon.title,
      ...presence === undefined ? {} : { presence: presence.state },
      text: await guideText(folder, guide.body, id, note, tail, wording, host.resultChars),
    }
  }

  /**
   * A file that a guide links, as action guide shows it for its reference.
   * @throws {ToolArgsError} when the guide links no such file.
   */
  async function guideFile(id: string, reference: string): Promise<NonNullable<ToolValue['guide']>> {
    const own = host.guides.get(id)
    if (own !== undefined) return { id, title: id, reference, text: await referenceText(own.folder, own.body, id, reference, wording) }
    const addon = manager.usableEntry(id)
    const guide = await addonGuide(id)
    return { id, title: addon.title, reference, text: await referenceText(manager.catalog.folder(id), guide.body, id, reference, wording) }
  }

  /**
   * What an add-on's scripts declare, as action api shows it for one id: the project's copy, else the catalog's own,
   * with the scripts that its guide names first, or a line on why there is no list, within `resultChars`.
   * @throws {GameAddonError} for an unknown id, an add-on that the user turned off, and a project's copy that leads
   *   outside the project.
   * @throws {ToolArgsError} for a reference to a script that the add-on does not have.
   */
  async function apiText(id: string, projectDir: string | undefined, reference: string | undefined): Promise<string> {
    const limit = host.resultChars
    const addon = manager.usableEntry(id)
    if (addon.godot === undefined) return headOf(`${addon.title} (${id}) is a Blender add-on, which has no GDScript to list; its guide says how to use it.`, limit)
    const source = await readAddonSource(addon, manager.catalog.dir, projectDir)
    if (source === undefined) {
      return headOf(projectDir === undefined
        ? `${addon.title} (${id}) has its scripts only in a project that has it installed: install it with action install, then call action api with that project.`
        : `${addon.title} (${id}) is not installed in ${projectDir}, and its scripts come with its download: install it with action install first.`, limit)
    }
    if (reference === undefined) return declarationList(id, source, limit, (await addonGuide(id)).body)
    const script = referencedScript(source, reference)
    if (script === undefined) throw new ToolArgsError([`${id} has no script ${JSON.stringify(reference)}; its scripts are ${scriptFiles(source).join(', ')}.`])
    return scriptDeclarationList(id, source, script, limit)
  }

  /**
   * The guides or lists of several add-ons, each as a call with its id alone gives it, joined while the result fits in
   * `batchChars`; one that fails takes its place with its reason.
   * @throws the add-on's error, or `GAME_ADDON_BATCH_FAILED`, when every one fails.
   */
  async function batchValue(
    ids: readonly string[], make: (id: string) => Promise<string>, leftOut: LeftOut, summary: string,
  ): Promise<BatchValue> {
    const parts = await Promise.all(ids.map(async (id): Promise<{ readonly id: string; readonly text: string } | GameAddonFailure> => {
      try {
        return { id, text: await make(id) }
      } catch (error) {
        return { id, error: error instanceof Error ? error : new Error(String(error)) }
      }
    }))
    const failed = parts.flatMap(part => 'error' in part ? [part] : [])
    if (failed.length === parts.length) throw batchFailure(summary, failed)
    return packParts(parts.map(part => 'error' in part ? { id: part.id, text: `${part.id}: ${reasonText(part.error.message)}` } : part), host.batchChars, leftOut)
  }

  return defineTool({
    name: TOOL_NAME,
    description: 'Curated add-ons for the game, WASD Engine\'s own and third-party ones, each pinned to a version tested with this Godot (GDScript only, so Web releases keep working) or Blender: lighting, sky, weather, terrain, water, grass, scattering, roads, and dungeons; materials, effects, light shafts, mirrors, trails, fur, surface marks, and screen looks; humans, rigs, animations, a character controller, and crowds; cloth, ropes, ragdolls, vehicles, and destruction; AI, state charts, dialogue, and inventories; cameras and shake; menus, HUD, loading screens, and button prompts; 2D levels; starter kits; texture baking; and tests. '
      + 'action search without words gives the catalog\'s index, a few words on every add-on by category; with an add-on\'s id, a category, or words it says when each match helps, when to skip it, and whether the project has it. guide shows an add-on\'s usage guide, or a guide that a search without words lists; api lists the classes, signals, functions, and properties that an add-on\'s scripts declare, with their types; install adds add-ons to the project; remove takes one out of the project; list shows the project\'s add-ons. guide, api, and install take several ids in one call. '
      + 'Install an add-on yourself, without asking the user first, when the game needs what it does and Godot or Blender alone would take much longer; then tell the user what you added and its license.',
    parameters: {
      action: { type: 'string', enum: ACTIONS, required: true, description: 'search, guide, api, install, remove, or list.' },
      query: { type: 'string', description: 'For search: an add-on id, or what the game needs, such as "camera follow" or "dialogue"; naming Godot or Blender keeps to its add-ons. Default: the catalog\'s index.' },
      category: { type: 'string', enum: CATEGORIES, description: 'For search: only add-ons of this category, as the index names it.' },
      host: { type: 'string', enum: ['godot', 'blender'], description: 'For search: only Godot or only Blender add-ons.' },
      stage: { type: 'string', enum: ['prototype', 'content', 'polish', 'ship'], description: 'For search: only add-ons for this stage of the game.' },
      id: { type: 'string', description: 'For guide, api, install, and remove: the add-on id from search; for guide also the name of a guide that a search without words lists.' },
      ids: { type: 'array', items: { type: 'string' }, description: `For guide, api, and install: up to ${String(MOST_IDS)} add-on ids in place of id, which one call reads or installs together.` },
      reference: { type: 'string', description: 'For guide: a file that the guide links, such as references/asset-packs.md, when its result says the file did not fit there; the result is that file. For api: a script of the add-on, such as ui_icons.gd, when its list says the script did not fit or was shortened; the result is that script\'s list.' },
      replace: { type: 'boolean', description: 'For install, applying to every add-on that the call names: replace a copy of it that is already in addons/ without a WASD Engine record, or a newer version of it than the catalog\'s. Default: false.' },
      project: { type: 'string', description: wording.project },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => textBlocks(render(value, wording)),
    },
    timeoutMs: CHANGE_TIMEOUT_MS,
    isConcurrencySafe: args => (args as { action?: unknown }).action !== 'install' && (args as { action?: unknown }).action !== 'remove',
    async execute(args, exec): Promise<ToolValue> {
      const started = performance.now()
      if (args.ids !== undefined && (args.action === 'search' || args.action === 'remove' || args.action === 'list')) {
        throw new ToolArgsError([`action ${args.action} takes no ids; ${args.action === 'remove' ? 'remove one add-on per call, with id' : 'ids goes with guide, api, and install'}.`])
      }
      switch (args.action) {
        case 'search': {
          const projectDir = await host.project(args.project, exec).catch(() => undefined)
          const where = projectDir === undefined ? {} : { projectDir }
          const stage = stageOf(args.stage)
          const category = categoryOf(args.category)
          const total = manager.allowedEntries().length
          const query = (args.query ?? '').trim()
          const terms = queryTerms(query)
          // A query that is an add-on's id names that add-on, whatever words the id is made of.
          const ranked = terms.words.length > 0 || (query !== '' && manager.catalog.get(query.toLowerCase()) !== undefined)
          if (!ranked && (args.host ?? terms.host) === undefined && stage === undefined && category === undefined) {
            const index = indexGroups((await manager.views(projectDir)).filter(view => view.allowed))
            const guides = [...host.guides.values()].map(guide => ({ name: guide.name, description: guide.description }))
            return { action: 'search', ...where, total, index, ...guides.length === 0 ? {} : { guides } }
          }
          const matches = await manager.search({
            ...query === '' ? {} : { text: query },
            ...args.host === undefined ? {} : { host: args.host },
            ...stage === undefined ? {} : { stage },
            ...category === undefined ? {} : { category },
          }, projectDir)
          if (ranked) return { action: 'search', ...where, total, matched: matches.length, addons: matches.slice(0, SEARCH_LIMIT).map(view => viewValue(view)) }
          // Without words to rank by, every match counts alike: all are described in full when the result fits, else
          // all are listed as the index lists them. Whether they fit does not depend on the project: the result keeps
          // room for the line that counts the matches the project has, which stands for the notes on each match when
          // those do not fit.
          const base = { action: 'search' as const, ...where, total, matched: matches.length }
          const plain: ToolValue = { ...base, addons: matches.map(view => viewValue(view, false)) }
          const counted: ToolValue = { ...plain, inProject: matches.length }
          if (Math.max(codePoints(render(plain, wording)), codePoints(render(counted, wording))) > host.resultChars) {
            return { ...base, index: indexGroups(matches) }
          }
          const described: ToolValue = { ...base, addons: matches.map(view => viewValue(view)) }
          if (codePoints(render(described, wording)) <= host.resultChars) return described
          return { ...described, inProject: matches.filter(view => view.presence !== undefined && view.presence.state !== 'absent').length }
        }
        case 'list': {
          const projectDir = await host.project(args.project, exec)
          const views = await manager.views(projectDir)
          return { action: 'list', projectDir, addons: views.filter(view => view.presence !== undefined && view.presence.state !== 'absent').map(view => viewValue(view)) }
        }
        case 'guide': {
          const ids = requireIds(args, 'guide')
          const [first] = ids
          if (args.reference !== undefined) {
            if (ids.length > 1) throw new ToolArgsError(['reference goes with one id: the guide that links the file.'])
            return { action: 'guide', guide: await guideFile(first, args.reference) }
          }
          const projectDir = await host.project(args.project, exec).catch(() => undefined)
          const where = projectDir === undefined ? {} : { projectDir }
          // The project's add-ons are read once, and only for a catalog add-on's guide.
          let presence: Promise<Map<string, GameAddonPresence>> | undefined
          const presenceOf = async (id: string): Promise<GameAddonPresence | undefined> =>
            projectDir === undefined ? undefined : (await (presence ??= manager.presence(projectDir))).get(id)
          if (ids.length === 1) return { action: 'guide', ...where, guide: await guideValue(first, projectDir, presenceOf) }
          const batch = await batchValue(ids, async id => (await guideValue(id, projectDir, presenceOf)).text, guidesLeftOut, `None of the ${String(ids.length)} guides could be shown`)
          return { action: 'guide', ...where, batch }
        }
        case 'api': {
          const ids = requireIds(args, 'api')
          const [first] = ids
          if (args.reference !== undefined && ids.length > 1) throw new ToolArgsError(['reference goes with one id: the add-on whose script it names.'])
          // The project decides whose copy of the scripts is read, so a project that the call names must resolve.
          const projectDir = args.project === undefined
            ? await host.project(undefined, exec).catch(() => undefined)
            : await host.project(args.project, exec)
          const where = projectDir === undefined ? {} : { projectDir }
          if (ids.length === 1) {
            const text = await apiText(first, projectDir, args.reference)
            return { action: 'api', ...where, api: { id: first, ...args.reference === undefined ? {} : { reference: args.reference }, text } }
          }
          const batch = await batchValue(ids, async id => await apiText(id, projectDir, undefined), listsLeftOut, `None of the ${String(ids.length)} add-ons' declarations could be listed`)
          return { action: 'api', ...where, batch }
        }
        case 'install': {
          const ids = requireIds(args, 'install')
          const projectDir = await host.project(args.project, exec)
          using limit = installTimeLimit(started)
          const signal = AbortSignal.any([exec.signal, limit.signal])
          const result = await manager.installAll(projectDir, ids, { replace: args.replace === true }, signal)
          return { action: 'install', projectDir, install: installValue(result, wording) }
        }
        case 'remove': {
          const id = requireId(args.id, 'remove')
          const projectDir = await host.project(args.project, exec)
          const result = await manager.remove(projectDir, id, exec.signal)
          return {
            action: 'remove',
            projectDir,
            remove: {
              id: result.id,
              removed: [...result.removed],
              ...result.backup === undefined ? {} : { backup: result.backup },
              references: [...result.references],
              ...result.kept === undefined ? {} : { kept: [...result.kept] },
            },
          }
        }
      }
    },
  })
}
