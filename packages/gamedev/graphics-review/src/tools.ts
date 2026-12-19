/**
 * The model-facing `graphics_review` tool: one image that the agent captured or made, the kind and name of the work
 * under review, what the image shows, and the look the game is going for, reviewed by the graphics reviewer. One
 * definition serves the Session's own agent, whose paths are relative to its working directory or absolute, and agents
 * connected through WASD Engine's MCP server, which name the image by absolute path. Its texts ask for exactly the
 * {@link REVIEWS} of each kind of work: three of a batch of graphics, each after the agent made the changes of the one
 * before, and one of a view of the running game. It refuses a review past them, counted by the work's kind and name and
 * the calling Session, or, for a call without one, the game project of the folder that the image is really in. Each
 * review tells the reviewer which of the work's reviews it is, a later one sends the reviewer the one before, and each
 * result ends with a line that says which review of the work it was and what to do next. Its expected failures are
 * `HarnessError`s with the codes of `GRAPHICS_REVIEW_ERROR`. Its texts call the reviewer a specialized graphics expert
 * reviewer model and never mention a cost.
 * @module @deepseek-ai/dsh-graphics-review/src/tools
 */
import { realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { GRAPHICS_REVIEW_ERROR } from './errors.ts'
import { readReviewImage, type ImageLimits } from './image.ts'
import { NOTHING_TO_FIX, TOOL_NAME } from './prompt.ts'
import type { ReviewRequest } from './review.ts'
import { REVIEW_KINDS, REVIEWS, ReviewedWorks, type ReviewKind } from './works.ts'

/** What the tool needs from the plugin on one surface. */
export interface GraphicsReviewHost {
  /** The limits of the image sent. */
  readonly limits: ImageLimits
  /** Time limit of one call. */
  readonly timeoutMs: number
  /** How long the tool remembers a piece of work after its last review, in milliseconds. */
  readonly memoryMs: number
  /** The clock of that memory, in milliseconds. */
  readonly now: () => number
  /**
   * The image file of a call; the tool refuses a network path before it asks.
   * @param requested - the `image` argument.
   * @param exec - the call's execution.
   * @returns the file's absolute path.
   * @throws HarnessError with the code `GRAPHICS_REVIEW_ARGUMENT` when the surface does not take the path.
   */
  image(requested: string, exec: ToolRunContext): Promise<string>
  /**
   * Review one image.
   * @param request - the image and what the agent says about it, without the add-ons and tools, which the host adds.
   * @param exec - the call's execution: its agent and step admission tell which tools the agent has, and its signal
   * cancels the review.
   * @returns the review.
   * @throws ReviewFailure with the message for the agent.
   */
  review(request: Omit<ReviewRequest, 'addons' | 'tools'>, exec: ToolRunContext): Promise<string>
}

/** How one surface's description names the image file and the work under review. */
export interface GraphicsReviewWording {
  /** Description of the `image` parameter, before the sentence on the size the reviewer sees it at. */
  readonly image: string
  /** Description of the `work` parameter. */
  readonly work: string
}

/** The description of the `work` parameter, which a surface whose agents share the count of a work adds to. */
export const WORK_DESCRIPTION = 'A short name for the work under review, such as "dungeon props" or "title screen". Pass the same name in '
  + 'each review of a batch.'

/** Wording of the Session's own tool. */
export const SESSION_WORDING: GraphicsReviewWording = {
  image: 'Path of the PNG, JPEG, or WebP image to review, relative to the working directory or absolute: a game screenshot that a Godot '
    + 'tool saved, such as godot_play with save, a numbered sheet of a set of images that image_generate or asset_sheet saved, a render, '
    + 'a generated image, a texture, or a sprite sheet.',
  work: WORK_DESCRIPTION,
}

const STRING = { type: 'string', required: true } as const

/** The file whose folder is a Godot project. */
const GODOT_PROJECT = 'project.godot'

/**
 * Whether a folder holds a Godot project.
 * @param folder - absolute path of the folder.
 * @returns true when it holds `project.godot` as a file.
 */
async function holdsProject(folder: string): Promise<boolean> {
  try {
    return (await stat(join(folder, GODOT_PROJECT))).isFile()
  } catch (_absent) {
    // A folder without the file, or one that cannot be read, holds no project the count can tell.
    return false
  }
}

/**
 * The real path of the folder that holds an image, so that every spelling of the folder, such as one with `.`, `..`, a
 * doubled separator, or a symbolic link, names it the same way.
 * @param image - absolute path of the image.
 * @returns the folder's real path, or its normalized path when the system cannot resolve it.
 */
async function imageFolder(image: string): Promise<string> {
  const folder = dirname(resolve(image))
  try {
    return await realpath(folder)
  } catch (_unresolved) {
    // A folder that is missing or cannot be read keeps its normalized path; reading the image then fails the call.
    return folder
  }
}

/**
 * The game project of an image, which counts the reviews of a call without a Session.
 * @param image - absolute path of the image.
 * @returns the nearest folder at or above the image's real folder that holds `project.godot`, else that folder.
 */
async function gameProject(image: string): Promise<string> {
  const own = await imageFolder(image)
  for (let folder = own; ; folder = dirname(folder)) {
    if (await holdsProject(folder)) return folder
    if (dirname(folder) === folder) return own
  }
}

/**
 * The sentence that ends the `image` parameter's description: the size the reviewer sees an image at.
 * @param limits - the limits of the image sent.
 * @returns the sentence.
 */
function seenSize(limits: Pick<ImageLimits, 'maxEdge' | 'maxPixels'>): string {
  return `The reviewer sees it at up to ${String(limits.maxEdge)} pixels on the long edge and about `
    + `${(limits.maxPixels / 1_000_000).toFixed(2)} megapixels: send one view, or one sheet that shows a whole batch.`
}

/** What a refusal calls each kind of work. */
const KIND_NAMES: Readonly<Record<ReviewKind, string>> = { batch: 'a batch', game: 'a view of the running game' }

/**
 * The line that ends a review's result: which review of the work it was, and what to do next.
 * @param work - the work's name as the call gave it.
 * @param number - which review of the work it was, from 1.
 * @param most - how many reviews the work gets.
 * @param review - the review.
 * @returns the line.
 */
function reviewNote(work: string, number: number, most: number, review: string): string {
  const which = `Review ${String(number)} of ${String(most)} of "${work}"`
  const nothing = review.includes(NOTHING_TO_FIX)
  if (number >= most) {
    return nothing ? `${which}, its last, lists nothing to fix first: move on.` : `${which}, its last. Make its Fix first changes in one pass and move on.`
  }
  const next = 'then review this work again with a new image of all of it, the same work, and previous with what you changed and which notes '
    + 'you left and why.'
  return nothing
    ? `${which}. It lists nothing to fix first: make its Could polish changes, ${next} If it lists none, this work is done.`
    : `${which}. Make its Fix first changes in one pass, ${next}`
}

/**
 * Build the `graphics_review` tool definition for one surface.
 * @param host - the image resolution, the limits, the memory of the works reviewed, and the review of this surface.
 * @param wording - how the description names the image file.
 * @returns the definition, not registered; it keeps its own count of the works it reviewed.
 */
export function graphicsReviewToolDefinition(host: GraphicsReviewHost, wording: GraphicsReviewWording): ToolDefinition {
  const works = new ReviewedWorks(host.memoryMs, host.now)
  return defineTool({
    name: TOOL_NAME,
    description: 'Have a specialized graphics expert reviewer model critique an image of the game\'s graphics, the way a game art director '
      + 'and technical artist would: readability, art direction, lighting, materials, shapes, composition, UI, and technical flaws. Use it '
      + 'only for graphics you build, draw, or generate, never for assets you download, such as from Poly Haven, ambientCG, or the web, on '
      + 'their own or for work that only adds them to the game. Review each batch of related work exactly three times, with kind batch, '
      + 'each time with a new image that shows the whole batch: when it exists, then after you make the changes of each review, with the '
      + 'same work and previous. Review the running game exactly once, with kind game and one view from the player\'s camera, which reviews '
      + 'all that the player sees, downloads too. Returns the changes to make first, at most three, the most important first, each with '
      + 'where it applies, how, and the tool or add-on to use, and up to three optional ones.',
    parameters: {
      image: { type: 'string', required: true, description: `${wording.image} ${seenSize(host.limits)}` },
      kind: {
        type: 'string',
        enum: REVIEW_KINDS,
        required: true,
        description: 'batch: graphics you made, such as models, images, or UI, which get three reviews; game: a view of the running game, '
          + 'which gets one.',
      },
      work: { type: 'string', required: true, description: wording.work },
      subject: {
        type: 'string',
        required: true,
        description: 'What the image shows, which part of it is under review, and which is only context, such as "eight dungeon props on a '
          + 'neutral stage; the stage and lights are not part of the game" or "the forest level at dusk from the player\'s camera".',
      },
      goal: {
        type: 'string',
        description: 'The look the game is going for: art style, mood, and references, such as the user\'s request. Default: the style the '
          + 'image itself sets.',
      },
      focus: { type: 'string', description: 'What to look at most, such as the lighting, the character\'s silhouette, or the HUD\'s legibility.' },
      previous: {
        type: 'string',
        description: 'For each later review of a batch: what you changed since the review before, and which of its notes you left and '
          + 'why, such as a stock character\'s face that you cannot remodel.',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { image: STRING, review: STRING, note: STRING } },
      render: (_args, value) => [{ type: 'text', text: `Graphics review of ${value.image}:\n\n${value.review}\n\n${value.note}` }],
    },
    timeoutMs: host.timeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const subject = args.subject.trim()
      if (subject === '') throw new HarnessError('Pass subject: what the image shows and what it is for.', GRAPHICS_REVIEW_ERROR.argument)
      const work = args.work.trim().replaceAll(/\s+/gu, ' ')
      if (work === '') {
        throw new HarnessError(
          'Pass work: a short name for the work under review, the same in each review of a batch.', GRAPHICS_REVIEW_ERROR.argument,
        )
      }
      // A Windows network path (`\\host\share`, `//host/share`) would connect to another computer with the user's
      // credentials as soon as the tool looked it up.
      if (/^[\\/]{2}/u.test(args.image)) {
        throw new HarnessError(`${args.image} is a network path; pass an image on this computer.`, GRAPHICS_REVIEW_ERROR.argument)
      }
      const path = await host.image(args.image, exec)
      const owner = exec.agent === undefined ? `project:${await gameProject(path)}` : `session:${exec.agent.session.id}`
      const most = REVIEWS[args.kind]
      // The place is given back unless the review arrives, so a call that fails does not count.
      using place = works.start(`${owner}\n${args.kind}\n${work.toLowerCase()}`, most)
      if (place === undefined) {
        throw new HarnessError(`"${work}" has had ${String(most)} graphics review${most === 1 ? '' : 's'}, all that ${KIND_NAMES[args.kind]} gets. `
          + 'Finish what the last review says is still wrong, then move on.', GRAPHICS_REVIEW_ERROR.limit)
      }
      const image = await readReviewImage(path, host.limits, exec.signal)
      exec.signal.throwIfAborted()
      // Calls for one work at the same time review in turn, so each reads the review before it.
      const turn = await place.turn(exec.signal)
      const goal = args.goal?.trim()
      const focus = args.focus?.trim()
      const previous = args.previous?.trim()
      const review = await host.review({
        image,
        work,
        subject,
        ...goal === undefined || goal === '' ? {} : { goal },
        ...focus === undefined || focus === '' ? {} : { focus },
        ...previous === undefined || previous === '' ? {} : { previous },
        count: { number: turn.number, of: most },
        ...turn.earlier === undefined ? {} : { earlier: turn.earlier },
        ...exec.agent === undefined ? {} : { sessionId: exec.agent.session.id },
      }, exec)
      place.given(review)
      return { image: path, review, note: reviewNote(work, turn.number, most, review) }
    },
  })
}
