/**
 * The prompts that a game project's tile writes for the user's agent, which the user finishes there: Start developing's,
 * from the basics that its dialog offers while the project's folder holds no game yet, and Keep developing's, which
 * continues the game once the folder holds one. The cameras and art styles on offer follow the dimension: first-person
 * and third-person only in 3D, isometric only in 2.5D. A prompt is a line that points the agent at the project's folder,
 * then the locale's sentence with the game's name and any chosen basics in it, cut off where the user goes on.
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'

/** The dialogs' copy. */
type Translate = PropsLocale<typeof NS>['t']

/** Whether the game is flat, 3D seen from a fixed angle, or 3D. */
export type StartDimension = '2d' | '25d' | '3d'

/** Where the game's camera looks from. */
export type StartCamera = 'side' | 'topDown' | 'isometric' | 'firstPerson' | 'thirdPerson'

/** How the game is drawn. */
export type StartStyle = 'pixel' | 'handDrawn' | 'vector' | 'lowPoly' | 'toon' | 'voxel' | 'realistic'

/** The dimensions, in the dialog's order. */
export const START_DIMENSIONS: readonly StartDimension[] = ['2d', '25d', '3d']

/** The cameras that each dimension offers, in the dialog's order. */
export const START_CAMERAS = {
  '2d': ['side', 'topDown'],
  '25d': ['isometric', 'side'],
  '3d': ['firstPerson', 'thirdPerson', 'topDown'],
} as const satisfies Readonly<Record<StartDimension, readonly StartCamera[]>>

/** The art styles that each dimension offers, in the dialog's order. */
export const START_STYLES = {
  '2d': ['pixel', 'handDrawn', 'vector'],
  '25d': ['pixel', 'lowPoly', 'voxel', 'toon'],
  '3d': ['lowPoly', 'toon', 'voxel', 'realistic'],
} as const satisfies Readonly<Record<StartDimension, readonly StartStyle[]>>

/** A camera of one dimension, such as `3d.firstPerson`, which names its copy and its picture. */
export type StartCameraOption = { [D in StartDimension]: `${D}.${(typeof START_CAMERAS)[D][number]}` }[StartDimension]

/** What the user chose so far; each basic is optional, and a camera comes with a dimension. */
export interface StartChoice {
  readonly dimension?: StartDimension
  readonly camera?: StartCamera
  readonly style?: StartStyle
}

/** The project that a prompt starts or continues. */
export interface DevelopProject {
  /** The project's title, which the prompt calls the game by. */
  readonly title: string
  /** Absolute project folder, which the agent passes to WASD Engine's tools. */
  readonly projectDir: string
}

/** One run of a prompt's sentence: the locale's words, the game's name, or a chosen basic, which the dialog marks. */
export interface DevelopPromptPart {
  readonly kind: 'text' | 'name' | 'choice'
  readonly text: string
}

/** A prompt: the line that points the agent at the project's folder, then the sentence that the user finishes. */
export interface DevelopPrompt {
  readonly tools: string
  readonly sentence: readonly DevelopPromptPart[]
}

/**
 * The cameras that a dimension offers.
 * @param dimension - the dimension.
 * @returns its cameras, in the dialog's order.
 */
export function camerasOf(dimension: StartDimension): readonly StartCamera[] {
  return START_CAMERAS[dimension]
}

/**
 * The art styles that a dimension offers.
 * @param dimension - the dimension.
 * @returns its styles, in the dialog's order.
 */
export function stylesOf(dimension: StartDimension): readonly StartStyle[] {
  return START_STYLES[dimension]
}

/**
 * The key of a camera of one dimension.
 * @param dimension - the dimension.
 * @param camera - the camera.
 * @returns the key, such as `3d.firstPerson`, or undefined when the dimension does not offer the camera.
 */
export function cameraOption(dimension: StartDimension, camera: StartCamera): StartCameraOption | undefined {
  // The check makes the key one of the union's.
  return camerasOf(dimension).includes(camera) ? `${dimension}.${camera}` as StartCameraOption : undefined
}

/**
 * The choice after the user picks a dimension: the camera and the art style stay where the new dimension offers them
 * too, and are cleared where it does not.
 * @param choice - the choice so far.
 * @param dimension - the picked dimension.
 * @returns the new choice.
 */
export function chooseDimension(choice: StartChoice, dimension: StartDimension): StartChoice {
  const camera = choice.camera !== undefined && camerasOf(dimension).includes(choice.camera) ? choice.camera : undefined
  const style = choice.style !== undefined && stylesOf(dimension).includes(choice.style) ? choice.style : undefined
  return { dimension, ...camera === undefined ? {} : { camera }, ...style === undefined ? {} : { style } }
}

/** The values that a prompt's sentence places: the game's name, and the chosen basics, each empty when not chosen. */
type SentenceValues = Readonly<Record<'name' | 'dimension' | 'camera' | 'style', string>>

/** Marks that stand in for the values while a sentence's template is split into runs; no copy holds them. */
const OPEN = '\u0001'
const CLOSE = '\u0002'
const MARKED: SentenceValues = {
  name: `${OPEN}name${CLOSE}`, dimension: `${OPEN}dimension${CLOSE}`, camera: `${OPEN}camera${CLOSE}`, style: `${OPEN}style${CLOSE}`,
}
const MARK = new RegExp(`${OPEN}(name|dimension|camera|style)${CLOSE}`, 'u')

/**
 * Join the sentence's runs, leaving out empty ones and the space that an empty run leaves twice, as in "a  game".
 * @param parts - the runs, in order.
 * @returns the runs that show.
 */
function joinParts(parts: readonly DevelopPromptPart[]): DevelopPromptPart[] {
  const joined: DevelopPromptPart[] = []
  let text = ''
  for (const part of parts) {
    const words = text.endsWith(' ') ? part.text.replace(/^ +/u, '') : part.text
    if (words === '') continue
    text += words
    const last = joined.at(-1)
    if (last !== undefined && last.kind === part.kind) joined[joined.length - 1] = { kind: part.kind, text: last.text + words }
    else joined.push({ kind: part.kind, text: words })
  }
  return joined
}

/**
 * Write a prompt from the locale's sentence.
 * @param t - the dialogs' copy.
 * @param project - the project, whose folder the line for the agent names.
 * @param template - the sentence, with the values' marks in place of `{name}` and the basics.
 * @param values - the values that the marks stand in for.
 * @returns the prompt.
 */
function writePrompt(t: Translate, project: DevelopProject, template: string, values: SentenceValues): DevelopPrompt {
  const parts = template.split(MARK).map((text, index): DevelopPromptPart => {
    // split() puts each captured name, one of the values' keys, at an odd index, between the template's own words.
    if (index % 2 === 0) return { kind: 'text', text }
    const key = text as keyof SentenceValues
    return { kind: key === 'name' ? 'name' : 'choice', text: values[key] }
  })
  return { tools: t('develop.prompt.tools', { folder: project.projectDir }), sentence: joinParts(parts) }
}

/**
 * Write the prompt that starts a project's game.
 * @param t - the dialogs' copy, whose sentences place `{name}` and the chosen basics.
 * @param project - the project.
 * @param choice - the user's basics, or `advanced` for the sentence that leaves all of the game to the user.
 * @returns the prompt.
 */
export function startPrompt(t: Translate, project: DevelopProject, choice: StartChoice | 'advanced'): DevelopPrompt {
  const camera = choice === 'advanced' || choice.dimension === undefined || choice.camera === undefined
    ? undefined
    : cameraOption(choice.dimension, choice.camera)
  const values: SentenceValues = {
    name: project.title,
    dimension: choice === 'advanced' || choice.dimension === undefined ? '' : t(`start.prompt.dimension.${choice.dimension}`),
    camera: camera === undefined ? '' : t(`start.prompt.camera.${camera}`),
    style: choice === 'advanced' || choice.style === undefined ? '' : t(`start.prompt.style.${choice.style}`),
  }
  return writePrompt(t, project, t(choice === 'advanced' ? 'start.prompt.advanced' : 'start.prompt.quick', MARKED), values)
}

/**
 * Write the prompt that continues a project's game: it has the agent look at what the game has so far and keep to its
 * style, and stops where the user says what to make next.
 * @param t - the dialogs' copy, whose sentence places `{name}`.
 * @param project - the project.
 * @returns the prompt.
 */
export function keepPrompt(t: Translate, project: DevelopProject): DevelopPrompt {
  return writePrompt(t, project, t('keep.prompt', MARKED), { name: project.title, dimension: '', camera: '', style: '' })
}

/**
 * The prompt as the user copies it.
 * @param prompt - the prompt.
 * @returns its line for the agent, a blank line, and its sentence, which ends where the user goes on.
 */
export function promptText(prompt: DevelopPrompt): string {
  return `${prompt.tools}\n\n${prompt.sentence.map(part => part.text).join('')}`
}
