/**
 * The model-facing `devlog_add` tool: one entry of the game's devlog, with the videos and images that show the change.
 * The Session's own tool writes the devlog of its working directory and takes paths relative to it or absolute; the
 * tool of agents connected through WASD Engine's MCP server takes the game project's folder as `project`, an absolute
 * path, and paths relative to that folder or absolute.
 * @module @deepseek-ai/dsh-devlog/src/tools
 */
import { isAbsolute } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  DEVLOG_ERROR, DEVLOG_FILE, DEVLOG_FOLDER, IMAGE_EXTENSIONS, IMAGES_FOLDER, MAX_TITLE_CHARS, VIDEO_EXTENSIONS, VIDEOS_FOLDER,
  type AddedEntry, type Devlog, type FiledMedia,
} from './devlog.ts'
import { isNetworkShare } from './paths.ts'
import { TOOL_NAME } from './prompt.ts'

/** The tool's description, which both surfaces share. */
const DESCRIPTION = `Add an entry to the game's devlog, ${DEVLOG_FOLDER}/${DEVLOG_FILE} in the project folder, for one substantive change to the game, once it `
  + 'works. The entry goes under today\'s date, and the videos and images that show the change are filed in '
  + `${DEVLOG_FOLDER}/${VIDEOS_FOLDER}/ and ${DEVLOG_FOLDER}/${IMAGES_FOLDER}/ under the entry's date and linked from it. Returns the date and `
  + 'where each file went.'

const TITLE = {
  type: 'string',
  required: true,
  description: `The change in a few words, as a devlog headline, such as "Double jump and coyote time"; at most ${String(MAX_TITLE_CHARS)} characters.`,
} as const

const DETAILS = {
  type: 'string',
  required: true,
  description: 'What changed and why, in two to six short Markdown lines or bullets: the specifics worth telling in a devlog, such as how it '
    + 'plays, tuning values, the tools and assets used, and the problem it solved. No headings.',
} as const

/**
 * The `media` parameter.
 * @param paths - how its paths are written.
 * @returns the parameter.
 */
function mediaParameter(paths: string): { readonly type: 'array'; readonly items: { readonly type: 'string' }; readonly description: string } {
  return {
    type: 'array',
    items: { type: 'string' },
    description: `Videos and images that show the change, such as the video that godot_record saved: ${paths}, inside the project folder. `
      + `Videos (${VIDEO_EXTENSIONS.join(', ')}) move into ${DEVLOG_FOLDER}/${VIDEOS_FOLDER}/; images (${IMAGE_EXTENSIONS.join(', ')}) are `
      + `copied into ${DEVLOG_FOLDER}/${IMAGES_FOLDER}/.`,
  }
}

const STRING = { type: 'string', required: true } as const

/**
 * The text the agent reads of an added entry.
 * @param value - the added entry.
 * @returns the text.
 */
export function addedText(value: AddedEntry): string {
  const files = value.media.map(file => `\n- ${file.path}${file.action === 'kept' ? '' : `, ${file.action} from ${file.from}`}`)
  return `Added "${value.title}" to ${DEVLOG_FOLDER}/${DEVLOG_FILE} in ${value.project} under ${value.date}.${files.join('')}`
}

/** What the definitions of both surfaces share: the name, the description, the canonical value, and its text. */
const SHARED = {
  name: TOOL_NAME,
  description: DESCRIPTION,
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: STRING,
        date: STRING,
        title: STRING,
        media: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: { path: STRING, from: STRING, action: { type: 'string', enum: ['moved', 'copied', 'kept'], required: true } },
          },
        },
      },
    },
    render: (_args: unknown, value: AddedEntry) => [{ type: 'text' as const, text: addedText(value) }],
  },
  // Each project's entries are written one at a time, so calls may run together.
  isConcurrencySafe: () => true,
} as const

/** One call's entry, as both surfaces' arguments hold it. */
interface EntryArguments {
  readonly title: string
  readonly details: string
  readonly media?: readonly string[]
}

/**
 * Add a call's entry to a project's devlog.
 * @param devlog - the devlogs' writer.
 * @param project - absolute path of the project folder.
 * @param args - the call's entry.
 * @param signal - the call's cancellation.
 * @returns the added entry as the tool's canonical value.
 */
async function addEntry(
  devlog: Devlog, project: string, args: EntryArguments, signal: AbortSignal,
): Promise<AddedEntry & { media: FiledMedia[] }> {
  const added = await devlog.add(project, { title: args.title, details: args.details, media: args.media ?? [] }, signal)
  return { ...added, media: added.media.map(file => ({ ...file })) }
}

/**
 * Build the Session's `devlog_add`, which writes the devlog of the Session's working directory.
 * @param devlog - the devlogs' writer.
 * @param project - the absolute folder of a call's Session.
 * @returns the definition, not registered.
 */
export function devlogToolDefinition(devlog: Devlog, project: (exec: ToolRunContext) => Promise<string>): ToolDefinition {
  return defineTool({
    ...SHARED,
    parameters: { title: TITLE, details: DETAILS, media: mediaParameter('paths relative to the working directory or absolute') },
    execute: async (args, exec) => await addEntry(devlog, await project(exec), args, exec.signal),
  })
}

/**
 * Build the `devlog_add` of agents connected through WASD Engine's MCP server, which name the game project's folder.
 * @param devlog - the devlogs' writer.
 * @returns the definition, not registered.
 */
export function devlogMcpTool(devlog: Devlog): ToolDefinition {
  return defineTool({
    ...SHARED,
    parameters: {
      project: {
        type: 'string',
        required: true,
        description: `Absolute path of the game project's folder, which holds ${DEVLOG_FOLDER}/, such as the folder that holds project.godot or the .uproject file.`,
      },
      title: TITLE,
      details: DETAILS,
      media: mediaParameter('absolute paths, or paths relative to project'),
    },
    async execute(args, exec) {
      const project = args.project.trim()
      if (!isAbsolute(project) || isNetworkShare(project)) {
        throw new HarnessError(`project must be the absolute path of the game project's folder, got ${JSON.stringify(args.project)}.`, DEVLOG_ERROR.project)
      }
      return await addEntry(devlog, project, args, exec.signal)
    },
  })
}
