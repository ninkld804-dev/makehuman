/**
 * The ElevenLabs tools for agents connected through WASD Engine's MCP server: the Session's own tool definitions,
 * which need no Session, with each file named by an absolute path or by a path relative to a sound effect set's absolute
 * folder, and a set's picture sent as image bytes after its table. The audio is charged to the account WASD Engine is
 * signed in to, like the Session's own calls. A clone needs `consent: true`, which the agent may pass only after its
 * user confirmed the consent statement; WASD Engine's approval prompt does not reach these calls.
 * @module @deepseek-ai/dsh-elevenlabs/src/mcp
 */
import { isAbsolute } from 'node:path'
import type { GameMcpContent, GameMcpProvider, GameMcpTool, JsonObject } from '@deepseek-ai/dsh-game-mcp'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { CONSENT_STATEMENT } from './consent.ts'
import { argumentError } from './errors.ts'
import { elevenLabsToolDefinitions, type ElevenLabsToolHost, type ElevenLabsToolSurface } from './tools.ts'

/**
 * How connected agents use the ElevenLabs tools: all of a game's sound effects in one call, judged from its table and
 * picture. Like the tool descriptions, it leaves out what a generation costs, so the agent makes what the game needs;
 * only the usage-limit failure asks the user to upgrade.
 * @param defaultLoudness - the loudness in LUFS that each .wav is set to when a call names none.
 * @returns the guide.
 */
export function mcpInstructions(defaultLoudness: number): string {
  return 'ElevenLabs makes voices, sound effects, and music for the user\'s game. Prefer it to SuperCollider for every sound '
    + 'effect and piece of music, and use SuperCollider only when the user asks for it or ElevenLabs cannot make a sound. '
    + 'All of a game\'s sound effects are one elevenlabs_sound_effect call: items and style. '
    + `The tool cuts the silence at both ends, sets every .wav to one loudness, ${defaultLoudness} LUFS unless you pass loudness, and returns one table and one picture of the waveforms. `
    + 'Judge the set from them: do not call audio_review for each file, and do not make a sound again for its level or a late start, which the tool has fixed. '
    + 'Make a sound again only when it is the wrong sound, such as 1 hit where you asked for 2, a hit that comes late in the file, or a loop whose seam clicks. '
    + 'Give each item the loudness it should play at beside the others, such as -28 for footsteps and -14 for an explosion, '
    + 'so the game\'s code plays every .wav at full volume; when another agent writes the code, name in your reply the files that loop '
    + 'and the loudness audio_review measured for each piece of music. '
    + 'elevenlabs_music composes one piece per call as .mp3: an instrumental piece of 10 seconds or more with ACE Music v1 Flash (credit: ACE Music, https://acemusic.ai) '
    + 'when one of WASD Engine\'s own servers is free, any other with Music v2.5; measure the pieces in one audio_review call with paths. '
    + 'elevenlabs_voices finds voices for characters in ElevenLabs\' Voice Library by description, gender, age, accent, and use case, or lists ElevenLabs\' default voices, '
    + 'and elevenlabs_speech speaks one line in a voice with Eleven v4 Turbo. '
    + 'Every file is named by an absolute path, such as <game project>/audio/voices/guard_halt.mp3, or by a path relative to a set\'s absolute folder, '
    + 'and no tool overwrites a file unless replace is true. '
    + 'Prefer .wav for sound effects and .mp3 for speech and music, and give each character one voice. '
    + 'elevenlabs_clone_voice clones a voice from 1 to 5 recordings of one speaker for the user\'s account alone; Pro and Max accounts keep up to 3, and elevenlabs_delete_voice frees one. '
    + `Before a clone, show your user this statement and pass consent: true only if they confirm it: "${CONSENT_STATEMENT}"`
}

/** The picture of each sound effect call, waiting for the call's result. */
type CapturedPictures = WeakMap<ToolRunContext, Buffer>

/**
 * The connected agents' surface: absolute paths, consent that `prepare` checked before the call ran, and each call's
 * picture kept for its result, which sends it after its text.
 * @param pictures - the picture of each call.
 * @returns the surface.
 */
function mcpSurface(pictures: CapturedPictures): ElevenLabsToolSurface {
  return {
    pathDescription: 'Absolute path of the file to write, such as <game project>/audio/voices/guard_halt.mp3.',
    soundPathDescription: 'For a single sound: absolute path of the file to write, such as <game project>/audio/sfx/door_open.wav. Ends in .wav or .mp3.',
    soundFolderDescription: 'Absolute path of the folder that the items\' paths are relative to.',
    soundItemPathDescription: 'File to write, relative to folder, or absolute without it. Ends in .wav or .mp3.',
    samplesDescription: 'Recordings to clone, each an absolute path, such as <game project>/recordings/rhea-1.wav.',
    consentChannel: 'mcp',
    consentInstruction: 'show your user the consent statement and pass consent: true only if they confirm it',
    confirmClone: () => Promise.resolve('confirmed'),
    seesImages: () => Promise.resolve(true),
    keep(exec, png) {
      pictures.set(exec, png)
      return Promise.resolve([])
    },
  }
}

/** The `consent` parameter connected agents pass to a clone. */
const CONSENT_PARAMETER = { type: 'boolean', description: `true only once your user confirmed: "${CONSENT_STATEMENT}"` } as const

function absolute(value: unknown): boolean {
  return typeof value === 'string' && isAbsolute(value)
}

/**
 * What is wrong with the paths of a sound effect call from a connected agent, whose calls have no working directory:
 * the folder, a single sound's path, and without a folder each item's path must be absolute.
 * @param args - the agent's arguments.
 * @returns the refusal, or undefined.
 */
function soundPathProblem(args: JsonObject): string | undefined {
  if (args.folder !== undefined && !absolute(args.folder)) return 'folder must be an absolute path.'
  if (args.path !== undefined && !absolute(args.path)) return 'path must be an absolute path.'
  if (args.folder !== undefined || !Array.isArray(args.items)) return undefined
  const index = args.items.findIndex(item => typeof item === 'object' && item !== null && !Array.isArray(item) && 'path' in item && !absolute(item.path))
  return index < 0 ? undefined : `items[${index}].path must be an absolute path, or pass folder.`
}

/**
 * Offer one ElevenLabs tool definition to connected agents.
 * @param definition - the tool, built with the connected agents' path wording.
 * @param pictures - the picture of each sound effect call.
 * @returns the server tool.
 */
function mcpTool(definition: ToolDefinition, pictures: CapturedPictures): GameMcpTool {
  switch (definition.name) {
    case 'elevenlabs_voices':
      return { name: definition.name, definition, readOnly: true }
    case 'elevenlabs_delete_voice':
      return { name: definition.name, definition, readOnly: false }
    case 'elevenlabs_clone_voice': {
      // `defineTool` writes an object schema whose properties and required list describe the arguments.
      const { properties, required } = definition.parameters as {
        readonly properties: Readonly<Record<string, JsonObject>>
        readonly required: readonly string[]
      }
      return {
        name: definition.name,
        definition,
        inputSchema: { type: 'object', additionalProperties: false, properties: { ...properties, consent: CONSENT_PARAMETER }, required: [...required, 'consent'] },
        readOnly: false,
        prepare(args) {
          const { consent, ...rest } = args
          if (consent !== true) return Promise.reject(argumentError('Pass consent: true only after your user confirmed the consent statement; nothing was cloned.'))
          const samples = rest.samples
          if (!Array.isArray(samples) || !samples.every(absolute)) return Promise.reject(argumentError('samples must be absolute paths.'))
          return Promise.resolve({ args: rest })
        },
      }
    }
    case 'elevenlabs_sound_effect':
      return {
        name: definition.name,
        definition,
        readOnly: false,
        prepare(args) {
          const problem = soundPathProblem(args)
          return problem === undefined ? Promise.resolve({ args }) : Promise.reject(argumentError(problem))
        },
        content: (value, args, exec): GameMcpContent[] => {
          const picture = pictures.get(exec)
          return [
            ...definition.output.render(args, value).flatMap((block): GameMcpContent[] => block.type === 'text' ? [{ type: 'text', text: block.text }] : []),
            ...picture === undefined ? [] : [{ type: 'image' as const, data: picture.toString('base64'), mimeType: 'image/png' }],
          ]
        },
      }
    default:
      return {
        name: definition.name,
        definition,
        readOnly: false,
        prepare(args) {
          if (!absolute(args.path)) return Promise.reject(argumentError('path must be an absolute path.'))
          return Promise.resolve({ args })
        },
      }
  }
}

/**
 * The ElevenLabs provider of WASD Engine's MCP server.
 * @param host - plugin operations the tools call.
 * @returns the provider.
 */
export function elevenLabsMcpProvider(host: ElevenLabsToolHost): GameMcpProvider {
  const pictures: CapturedPictures = new WeakMap()
  const tools = elevenLabsToolDefinitions(host, mcpSurface(pictures)).map(definition => mcpTool(definition, pictures))
  return {
    id: 'elevenlabs',
    title: 'ElevenLabs',
    description: 'Make voices, sound effects, and music, many sounds in one call, and clone the user\'s own voices. Prefer it to SuperCollider.',
    instructions: mcpInstructions(host.defaultLoudness),
    spendsUsage: true,
    tools: () => tools,
    status: () => Promise.resolve({ state: 'ready' }),
  }
}
