/**
 * The tools that change a project: `unreal_tools`, `unreal_edit`, and `unreal_python` over the project's windowless
 * editor, and `unreal_package`.
 * @module @deepseek-ai/dsh-unreal/src/editor-tools
 */
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import { ATTACHED_IMAGE_SCHEMA } from '@deepseek-ai/dsh-game-mcp/kit'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import type { UnrealEditor } from './editor.ts'
import { argumentError, UNREAL_ERROR, UnrealError } from './errors.ts'
import { runGamePython, runningGame } from './game.ts'
import { agentOf, counted, notRun, PROJECT, textBlock, type UnrealHost } from './game-tools.ts'
import { attachImage, imageBlocks, type AttachedImage, type KeepPicture, type PictureSurface } from './pictures.ts'
import { clip, formatGameIssues, formatIssues, GAME_ISSUES_SCHEMA, ISSUES_SCHEMA, issuesOf, takeIssues } from './report.ts'
import { ToolCatalog } from './toolsets.ts'

/** Most tool calls of one edit. */
const MAX_CALLS = 40

/** Tools that a search lists. */
const SEARCH_RESULTS = { fallback: 12, max: 60 } as const

/** Most characters of one tool's result, and of a script's value. */
const RESULT_CHARS = 4000

/** Most pictures that one tool's result attaches. */
const MAX_PICTURES = 4

/** Most printed lines of a script, and most characters of each. */
const MAX_PRINTED = 60
const LINE_CHARS = 500

/** Deadline of a script in the running game, in milliseconds. */
const GAME_SCRIPT_MS = 60_000

/** Saves what the editor changed, in a function of its own, so that no name of it stays in the agent's scripts. */
const SAVE_SCRIPT = `
def _wasd_save():
    files = unreal.EditorLoadingAndSavingUtils
    def changed():
        return sorted({package.get_name() for package in [*files.get_dirty_map_packages(), *files.get_dirty_content_packages()]})
    before = changed()
    # A level that was never saved has no place in the project yet, and asking for one needs a window.
    if any(not name.startswith('/Temp/') for name in before):
        files.save_dirty_packages(True, True)
    left = changed()
    return {'saved': [name for name in before if name not in left], 'unsaved': left}
_wasd_save()`

const Saved = z.object({ saved: z.array(z.string()), unsaved: z.array(z.string()) })

/** What the editor's tools return for a picture. */
const ImageResult = z.object({ mimeType: z.string().startsWith('image/'), data: z.string().min(1) })

const SAVED_SCHEMA = {
  saved: { type: 'array', required: true, items: { type: 'string' }, description: 'Assets that the call saved.' },
  unsaved: { type: 'array', required: true, items: { type: 'string' }, description: 'Changed assets that are not on disk, so the game does not have them.' },
} as const

/** Save the editor's changes when the call asks for it, and say what is on disk. */
async function save(editor: UnrealEditor, wanted: boolean, signal: AbortSignal): Promise<{ saved: string[]; unsaved: string[] }> {
  if (!wanted) return { saved: [], unsaved: [] }
  const { value, error } = await editor.python(SAVE_SCRIPT, signal)
  if (error !== undefined) throw new UnrealError(`The editor could not save the changes:\n${error}`, UNREAL_ERROR.editor)
  return Saved.parse(value)
}

/** Say what a call saved. */
function describeSaved({ saved, unsaved }: { readonly saved: readonly string[]; readonly unsaved: readonly string[] }): string {
  return [
    ...saved.length === 0 ? [] : [`Saved ${saved.join(', ')}.`],
    ...unsaved.length === 0 ? [] : [`Not saved: ${unsaved.join(', ')}. A level that was never saved needs a path first, such as with EditorToolset.LevelToolset.CreateLevel.`],
  ].join('\n')
}

/** What became of Python code. */
function describeOutcome({ value, error }: { readonly value?: string; readonly error?: string }): string {
  if (error !== undefined) return `The code failed:\n${error}`
  return value === undefined ? 'The code ran.' : `Value: ${value}`
}

/** Take the pictures out of a tool's result, whose bytes would fill it. */
function takePictures(value: JsonValue, pictures: z.infer<typeof ImageResult>[]): JsonValue {
  const picture = ImageResult.safeParse(value)
  if (picture.success) return `picture ${pictures.push(picture.data)}`
  if (Array.isArray(value)) return value.map(item => takePictures(item, pictures))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, takePictures(item, pictures)]))
}

/** The result of one editor tool as text, and its pictures. */
interface ReadResult {
  readonly text?: string
  readonly images: AttachedImage[]
}

/** Read the result of one editor tool, and attach its pictures. */
async function readResult(tool: string, json: string, keep: KeepPicture | undefined): Promise<ReadResult> {
  let value: JsonValue
  try {
    value = JSON.parse(json) as JsonValue
  } catch (_plainText) {
    // Some of the editor's tools answer with plain text instead of JSON.
    return { text: clip(json, RESULT_CHARS), images: [] }
  }
  const pictures: z.infer<typeof ImageResult>[] = []
  const result = takePictures(isObject(value) && 'returnValue' in value ? value.returnValue : value, pictures)
  const images: AttachedImage[] = []
  if (keep !== undefined) {
    for (const { data } of pictures.slice(0, MAX_PICTURES)) images.push(await attachImage(Buffer.from(data, 'base64'), `${tool}.png`, keep))
  }
  if (result === null) return { images }
  const unseen = pictures.length - images.length
  const text = clip(JSON.stringify(result), RESULT_CHARS)
  return { text: unseen === 0 ? text : `${text} ${counted(unseen, 'picture is', 'pictures are')} not shown.`, images }
}

function isObject(value: JsonValue): value is { readonly [name: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The tools that change a project.
 * @param host - plugin operations.
 * @param surface - how the callers receive pictures.
 * @returns the definitions, in catalog order.
 */
export function editorTools(host: UnrealHost, surface: PictureSurface): ToolDefinition[] {
  const catalogs = new WeakMap<UnrealEditor, ToolCatalog>()
  const catalogOf = async (editor: UnrealEditor, signal: AbortSignal): Promise<ToolCatalog> => {
    const catalog = catalogs.get(editor) ?? new ToolCatalog(await editor.listTools(signal))
    catalogs.set(editor, catalog)
    return catalog
  }
  return [
    defineTool({
      name: 'unreal_tools',
      description: 'Find the Unreal editor\'s own tools, about 2,300, which unreal_edit runs: levels, actors, Blueprints, materials, meshes, animation, UI, effects, '
        + 'input, and more. Without arguments it lists the groups; search finds tools with their parameters; describe gives a tool in full.',
      parameters: {
        project: PROJECT,
        search: { type: 'string', description: 'Words of a tool\'s name or description, such as blueprint variable, or a group, such as LevelToolset.' },
        describe: { type: 'array', items: { type: 'string' }, description: 'Tools to describe in full, such as LevelToolset.AddToSceneFromAsset.' },
        limit: { type: 'integer', description: `Most tools that search lists, at most ${SEARCH_RESULTS.max}. Default: ${SEARCH_RESULTS.fallback}.` },
      },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
        render: (_args, value) => textBlock(value.text),
      },
      async execute(args, exec) {
        const { limit = SEARCH_RESULTS.fallback } = args
        if (!(limit >= 1 && limit <= SEARCH_RESULTS.max)) throw argumentError(`limit must be from 1 to ${SEARCH_RESULTS.max}.`)
        const project = await host.project(agentOf(exec), args.project, exec.signal)
        return await host.editors.use(project.file, exec.signal, async (editor) => {
          const catalog = await catalogOf(editor, exec.signal)
          const parts = [
            ...args.describe === undefined || args.describe.length === 0 ? [] : [catalog.describe(args.describe)],
            ...args.search === undefined ? [] : [catalog.search(args.search, limit)],
          ]
          return { text: parts.length > 0 ? parts.join('\n\n') : `The editor has ${catalog.size} tools in these groups, each with its number of tools:\n${catalog.overview()}` }
        })
      },
    }),
    defineTool({
      name: 'unreal_edit',
      description: 'Change the Unreal project with the editor\'s own tools, in a windowless editor that stays ready for the next call: run calls in order, stop at the '
        + 'first that fails, then save. Find tools and their parameters with unreal_tools. Load the level to change first, with EditorToolset.LevelToolset.LoadLevel. '
        + 'A reference to an actor or asset is {"refPath": path}, which other calls return. Its first call takes about 20 seconds.',
      parameters: {
        project: PROJECT,
        calls: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              tool: { type: 'string', required: true, description: 'Tool name, such as LevelToolset.LoadLevel.' },
              args: { type: 'object', additionalProperties: true, description: 'Its arguments, such as {"levelPath": "/Game/Maps/Level1"}.' },
            },
          },
          description: `1 to ${MAX_CALLS} calls.`,
        },
        save: { type: 'boolean', description: 'Save every changed asset and level afterwards, so that the game has the changes. Default: true.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            results: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  tool: { type: 'string', required: true },
                  result: { type: 'string', description: 'What the tool returned; absent for nothing.' },
                  error: { type: 'string', description: 'Why the call failed, which ended the edit.' },
                },
              },
            },
            left: { type: 'integer', required: true, description: 'Calls that did not run.' },
            ...SAVED_SCHEMA,
            images: { type: 'array', required: true, items: ATTACHED_IMAGE_SCHEMA },
            issues: { ...ISSUES_SCHEMA, required: true },
          },
        },
        render: (_args, value) => [
          ...textBlock(
            [
              ...value.results.map(({ tool, result = 'done', error }, index) => `${index + 1}. ${tool}: ${error === undefined ? result : `failed: ${error}`}`),
              ...notRun(value.left, 'call'),
            ].join('\n'),
            describeSaved(value),
            formatIssues(value.issues, 'The editor'),
          ),
          ...imageBlocks(...value.images),
        ],
      },
      async execute(args, exec) {
        const { calls } = args
        if (calls.length === 0 || calls.length > MAX_CALLS) throw argumentError(`calls needs 1 to ${MAX_CALLS} calls.`)
        const project = await host.project(agentOf(exec), args.project, exec.signal)
        const keep = await surface.pictures(exec)
        return await host.editors.use(project.file, exec.signal, async (editor) => {
          const catalog = await catalogOf(editor, exec.signal)
          // A wrong name fails before the first call changes anything.
          const named = calls.map(call => ({ tool: catalog.find(call.tool).name, input: call.args ?? {} }))
          const results: { tool: string; result?: string; error?: string }[] = []
          const images: AttachedImage[] = []
          for (const { tool, input } of named) {
            try {
              const { text, images: taken } = await readResult(tool, await editor.callTool(tool, input, exec.signal), keep)
              images.push(...taken)
              results.push({ tool, ...text === undefined ? {} : { result: text } })
            } catch (error) {
              exec.signal.throwIfAborted()
              if (editor.over || !(error instanceof UnrealError)) throw error
              results.push({ tool, error: clip(error.message, RESULT_CHARS) })
              break
            }
          }
          const files = await save(editor, args.save ?? true, exec.signal)
          // A failed call says itself what the editor logged about it.
          const failure = results.at(-1)?.error
          const log = editor.takeLog().filter(({ message }) => failure === undefined || !message.includes(failure))
          return { results, left: calls.length - results.length, ...files, images, issues: issuesOf(log) }
        })
      },
    }),
    defineTool({
      name: 'unreal_python',
      description: 'Run Python code with Unreal\'s unreal module, in the project\'s windowless editor, or in the running game. Use it for what unreal_edit\'s tools lack, for '
        + 'loops over many assets or actors, and to read a state. In the editor it can create and change every asset; the changes are saved afterwards. The last '
        + 'expression is the result; names stay defined for the next call.',
      parameters: {
        project: PROJECT,
        code: { type: 'string', required: true, description: 'The code. unreal is imported, and world is the open level\'s or the running game\'s world.' },
        where: { type: 'string', enum: ['editor', 'game'], description: 'Where the code runs. Default: editor.' },
        save: { type: 'boolean', description: 'editor: save every changed asset and level afterwards. Default: true.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            value: { type: 'string', description: 'The last expression\'s value, as JSON.' },
            printed: { type: 'array', required: true, items: { type: 'string' } },
            error: { type: 'string', description: 'The exception that ended the code.' },
            ...SAVED_SCHEMA,
            ...GAME_ISSUES_SCHEMA,
          },
        },
        render: (args, value) => textBlock(
          [...value.printed, describeOutcome(value)].join('\n'),
          describeSaved(value),
          args.where === 'game' ? formatGameIssues(value) : formatIssues(value.issues, 'The editor'),
        ),
      },
      async execute(args, exec) {
        const agent = agentOf(exec)
        const describe = ({ value, output, error }: Awaited<ReturnType<UnrealEditor['python']>>): { value?: string; printed: string[]; error?: string } => ({
          ...value === null ? {} : { value: clip(JSON.stringify(value), RESULT_CHARS) },
          printed: [
            ...output.slice(0, MAX_PRINTED).map(line => clip(line, LINE_CHARS)),
            ...output.length > MAX_PRINTED ? [`… ${output.length - MAX_PRINTED} more lines`] : [],
          ],
          ...error === undefined ? {} : { error: clip(error, RESULT_CHARS) },
        })
        if (args.where === 'game') {
          const session = host.runs.session(agent)
          const reply = await runGamePython(runningGame(session), args.code, GAME_SCRIPT_MS, exec.signal)
          return { ...describe(reply), saved: [], unsaved: [], ...takeIssues(session) }
        }
        const project = await host.project(agent, args.project, exec.signal)
        return await host.editors.use(project.file, exec.signal, async (editor) => {
          const reply = await editor.python(args.code, exec.signal)
          const files = await save(editor, args.save ?? true, exec.signal)
          return { ...describe(reply), ...files, issues: issuesOf(editor.takeLog()) }
        })
      },
    }),
    defineTool({
      name: 'unreal_package',
      description: 'Package the Unreal game to run without Unreal Engine: an app on a Mac, a folder with an .exe on Windows. It takes minutes. To give a Mac app to '
        + 'others, the user signs and notarizes it with an Apple developer account; a Windows game needs its whole folder.',
      parameters: {
        project: PROJECT,
        configuration: { type: 'string', enum: ['shipping', 'development'], description: 'shipping is what players get; development keeps the console and the log. Default: shipping.' },
        folder: { type: 'string', description: 'Folder for the game, relative to the working directory. Default: a builds folder beside the project\'s.' },
      },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { game: { type: 'string', required: true, description: 'The absolute app or .exe that starts the game.' } } },
        render: (_args, value) => textBlock(`Packaged the game: ${value.game}`),
      },
      async execute(args, exec) {
        const agent = agentOf(exec)
        const project = await host.project(agent, args.project, exec.signal)
        const folder = args.folder === undefined ? undefined : resolve(await host.folder(agent, exec.signal), args.folder)
        return { game: await host.package(project, { configuration: args.configuration ?? 'shipping', folder }, exec.signal) }
      },
    }),
  ]
}
