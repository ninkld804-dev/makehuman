/**
 * The editor's own tools, of which Unreal has thousands: finding the ones for a job, and describing them in a few lines
 * where their JSON schemas take pages.
 * @module @deepseek-ai/dsh-unreal/src/toolsets
 */
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { EditorTool, EditorToolset } from './editor.ts'
import { argumentError } from './errors.ts'

/** A JSON object of a schema. */
type JsonObject = Readonly<Record<string, JsonValue>>

/** Most characters of a description in a search result. */
const SUMMARY_CHARS = 160

/** Most close names that an unknown tool's message lists. */
const SUGGESTIONS = 5

/** How many objects deep a tool's description spells out a type; a search result names the types alone. */
const TYPE_DEPTH = 2

/** Shorter words of a query, such as "in", say nothing about a tool that matches only a part of the query. */
const MIN_WORD_CHARS = 3

/** Most values of a choice that a search result lists. */
const LISTED_VALUES = 8

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** A description on one line. */
function oneLine(description: string): string {
  return description.replace(/\s+/gu, ' ').trim()
}

/** The first sentence of a description. */
function summary(description: string): string {
  const line = oneLine(description)
  const sentence = /^.*?[.!?](?=\s|$)/u.exec(line)?.[0] ?? line
  return sentence.length <= SUMMARY_CHARS ? sentence : `${sentence.slice(0, SUMMARY_CHARS - 1)}…`
}

/**
 * A schema's type in TypeScript's notation; a reference to an object of the engine names its class.
 * @param schema - the schema.
 * @param depth - how many objects deep to spell it out; 0 names the types and shortens long lists of choices.
 */
function typeOf(schema: JsonValue | undefined, depth: number): string {
  if (!isObject(schema)) return 'any'
  const { type, properties, items, oneOf } = schema
  const values = schema['enum']
  if (Array.isArray(values)) {
    const listed = depth === 0 ? values.slice(0, LISTED_VALUES) : values
    return [...listed.map(value => JSON.stringify(value)), ...listed.length < values.length ? ['…'] : []].join(' | ')
  }
  if (Array.isArray(oneOf)) return oneOf.map(option => typeOf(option, depth)).join(' | ')
  if (type === 'array') {
    const item = typeOf(items, depth)
    return item.includes(' | ') ? `(${item})[]` : `${item}[]`
  }
  if (type !== 'object') return Array.isArray(type) ? type.map(text).join(' | ') : text(type) || 'any'
  if (!isObject(properties)) return 'object'
  const names = Object.keys(properties)
  const title = text(schema['title'])
  // An object of the engine, such as an actor or an asset, is named by its path.
  if (names.length === 1 && names[0] === 'refPath') return `{refPath: string}${title === '' ? '' : ` (${title.slice(title.lastIndexOf('/') + 1)})`}`
  if (depth === 0) return title === '' ? 'object' : title
  return `{${names.map(name => `${name}${isRequired(schema, name) ? '' : '?'}: ${typeOf(properties[name], depth - 1)}`).join(', ')}}`
}

function isRequired(schema: JsonObject, name: string): boolean {
  return Array.isArray(schema['required']) && schema['required'].includes(name)
}

/** The parameters of a tool, as their names, their types to a depth, and notes. */
function parametersOf(tool: EditorTool, depth: number): { readonly name: string; readonly type: string; readonly note: string }[] {
  const { properties } = tool.inputSchema
  if (!isObject(properties)) return []
  return Object.entries(properties).map(([name, schema]) => {
    const fields = isObject(schema) ? schema : {}
    const fallback = fields['default']
    const note = [oneLine(text(fields['description'])), ...fallback === undefined || fallback === null ? [] : [`Default: ${JSON.stringify(fallback)}.`]]
    return { name: `${name}${isRequired(tool.inputSchema, name) ? '' : '?'}`, type: typeOf(schema, depth), note: note.filter(part => part !== '').join(' ') }
  })
}

/** What a tool returns, or an empty string when its result only says that it ended. */
function resultOf(tool: EditorTool): string {
  const properties = tool.outputSchema?.['properties']
  const value = isObject(properties) ? properties['returnValue'] : undefined
  if (!isObject(value) || value['type'] === 'null') return ''
  const note = oneLine(text(value['description']))
  return `${typeOf(value, TYPE_DEPTH)}${note === '' ? '' : `: ${note}`}`
}

/** The tools of an editor, by name. */
export class ToolCatalog {
  private readonly tools: readonly EditorTool[]
  private readonly index: TextSearchIndex<EditorTool>

  /** @param toolsets - the editor's tools. */
  constructor(private readonly toolsets: readonly EditorToolset[]) {
    this.tools = toolsets.flatMap(toolset => toolset.tools)
    this.index = new TextSearchIndex(this.tools, tool => ({ fuzzy: [shortName(tool.name)], substring: [tool.name, tool.description] }))
  }

  /**
   * The size of the catalog.
   * @returns how many tools the editor has.
   */
  get size(): number {
    return this.tools.length
  }

  /**
   * List the groups of tools.
   * @returns one line for each plugin of Unreal's, with its groups and how many tools each has.
   */
  overview(): string {
    const plugins = new Map<string, string[]>()
    for (const { name, tools } of this.toolsets) {
      const dot = name.lastIndexOf('.')
      const plugin = name.slice(0, dot)
      plugins.set(plugin, [...plugins.get(plugin) ?? [], `${name.slice(dot + 1)} (${tools.length})`])
    }
    return [...plugins].map(([plugin, groups]) => `${plugin}: ${groups.join(', ')}`).join('\n')
  }

  /**
   * Find tools for a job.
   * @param query - words that a tool's name or description holds, or the name of a group.
   * @param limit - most tools to list.
   * @returns one entry for each tool with its parameters, and how many more match.
   */
  search(query: string, limit: number): string {
    const group = this.toolsets.find(({ name }) => name === query || shortName(name) === query)
    const found = group?.tools ?? this.index.search(query)
    const close = group === undefined ? this.closeTo(query, found).slice(0, Math.max(0, limit - found.length)) : []
    if (found.length + close.length === 0) {
      return `No tool matches ${JSON.stringify(query)}. Try fewer or other words, or unreal_tools without arguments for the groups.`
    }
    const lead = found.length === 0 ? 'No tool matches every word; these match most of them:' : 'These match most of the words:'
    return [
      ...found.slice(0, limit).map(listing),
      ...found.length > limit ? [`${found.length - limit} more match; add words to narrow the search.`] : [],
      ...close.length === 0 ? [] : [lead, ...close.map(listing)],
    ].join('\n')
  }

  /** The tools that match more than half of a query's words, the ones that match most of them first. */
  private closeTo(query: string, found: readonly EditorTool[]): EditorTool[] {
    const words = query.split(/\s+/u).filter(word => word.length >= MIN_WORD_CHARS)
    const scores = new Map<EditorTool, number>()
    for (const word of words) {
      for (const tool of this.index.search(word)) {
        // A word in the tool's own name decides between tools that match as many; all such words together count less than one more match.
        const named = shortName(tool.name).toLowerCase().includes(word.toLowerCase()) ? 1 / (words.length + 1) : 0
        scores.set(tool, (scores.get(tool) ?? 0) + 1 + named)
      }
    }
    return [...scores]
      .filter(([tool, score]) => Math.floor(score) * 2 > words.length && !found.includes(tool))
      .sort(([, left], [, right]) => right - left)
      .map(([tool]) => tool)
  }

  /**
   * Describe tools in full.
   * @param names - the tools, by full name or by group and name, such as `LevelToolset.LoadLevel`.
   * @returns their descriptions, parameters, and results.
   * @throws {UnrealError} `UNREAL_ARGUMENT` for a name that no tool or more than one has.
   */
  describe(names: readonly string[]): string {
    return names.map((name) => {
      const tool = this.find(name)
      const result = resultOf(tool)
      return [
        tool.name,
        ...tool.description === '' ? [] : [tool.description.trim()],
        ...parametersOf(tool, TYPE_DEPTH).map(({ name, type, note }) => `- ${name}: ${type}${note === '' ? '' : `. ${note}`}`),
        ...result === '' ? [] : [`Returns ${result}`],
      ].join('\n')
    }).join('\n\n')
  }

  /**
   * Find the tool that a call names.
   * @param name - its full name, or its group and name, such as `LevelToolset.LoadLevel`.
   * @returns the tool.
   * @throws {UnrealError} `UNREAL_ARGUMENT` whose message names the tools that come close.
   */
  find(name: string): EditorTool {
    const named = this.tools.filter(tool => tool.name === name || (name.includes('.') && tool.name.endsWith(`.${name}`)))
    const [only] = named
    if (only !== undefined && named.length === 1) return only
    const close = (named.length > 0 ? named : this.index.search(shortName(name))).slice(0, SUGGESTIONS).map(tool => tool.name)
    const problem = named.length > 0 ? `${named.length} tools are named ${name}` : `The editor has no tool ${JSON.stringify(name)}`
    throw argumentError(`${problem}. ${close.length === 0 ? 'Search with unreal_tools.' : `Did you mean ${close.join(', ')}?`}`)
  }
}

/** A tool in a search's result: its parameters and the first sentence about it. */
function listing(tool: EditorTool): string {
  const parameters = parametersOf(tool, 0).map(({ name, type }) => `${name}: ${type}`).join(', ')
  return `${tool.name}(${parameters})\n  ${summary(tool.description)}`
}

function shortName(name: string): string {
  return name.slice(name.lastIndexOf('.') + 1)
}
