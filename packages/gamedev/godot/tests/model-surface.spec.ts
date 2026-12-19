/**
 * Model-visible text of `godot_play`, the Godot tool that tests the game in one call: its description and the
 * descriptions of its parameters and of a step's fields, as the plugin registers it for every Session, and the size that
 * the package README gives for its declaration.
 */
import { readFile } from 'node:fs/promises'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { compose, type Composition } from './composition.ts'

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/** A property's description in a JSON Schema. */
const DESCRIBED = z.object({ description: z.string().optional() })

/** The fields of `godot_play`'s JSON Schema that the pins read: the parameters, with the fields of a step, and which are required. */
const PARAMETERS = z.object({
  properties: z.record(z.string(), DESCRIBED.extend({ items: z.object({ properties: z.record(z.string(), DESCRIBED) }).optional() })),
  required: z.array(z.string()).optional(),
})

/**
 * `godot_play` as the plugin registers it for every Session.
 * @returns its name, description, and parameters.
 */
async function godotPlay(): Promise<{ name: string; description: string; parameters: Record<string, unknown> }> {
  composition = await compose()
  const definition = composition.ctx.tools.get('godot_play')
  if (definition === undefined) throw new Error('godot_play is not registered')
  return { name: definition.name, description: definition.description, parameters: definition.parameters }
}

/**
 * A count as the README rounds it: to two significant digits, with thousands separated by commas.
 * @param count - the count.
 * @returns the text, such as `4,600`.
 */
function about(count: number): string {
  return Number(count.toPrecision(2)).toLocaleString('en-US')
}

it('pins godot_play\'s description and the descriptions of its parameters and steps word for word', async () => {
  const play = await godotPlay()
  expect(play.description).toBe('Test the game in one call: restart it when a project file changed since it started, run steps in order, and return each step\'s '
    + 'value and printed lines, the new errors and warnings, and one image that shows every shot as a numbered tile. A step does one of code, '
    + 'events, or click, then waits, then takes its shot; a step that fails stops the rest, and when a script fails to load at the restart no '
    + 'step runs. One shot comes at the window\'s size; more shots share the image, so tiles of a 1280x720 window are 1010 px wide with 2 shots, '
    + '825 with 3, 715 with 4, 584 with 6, 476 with 9, and 357 with 16. The restart keeps the launch options of the last godot_run; without '
    + 'one, the call starts the main scene as godot_run does.')
  const { properties, required } = PARAMETERS.parse(play.parameters)
  expect(required).toEqual(['steps'])
  expect(Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, schema.description]))).toEqual({
    project: 'Folder containing project.godot, relative to the working directory. Default: the running game\'s project, or the nearest project.godot.',
    steps: 'Steps in order.',
    restart: 'true restarts the game first; false keeps it running, unless it is still stuck in the frame in which an earlier call\'s time limit '
      + 'passed. Default: restart only when a project file changed since the game started, or start it when none runs.',
    timeout_seconds: 'Real seconds for all steps; the steps stop when they pass. Default: 120.',
  })
  const step = properties.steps?.items?.properties ?? {}
  expect(Object.fromEntries(Object.entries(step).map(([name, schema]) => [name, schema.description]))).toEqual({
    code: 'GDScript statements as godot_eval code takes them: scene, root, and tree are defined, await works, and return gives the step\'s value.',
    events: 'Input events as godot_input takes them; mouse x and y are window pixels.',
    click: 'Click a visible button or other control with the mouse: its text, or its node path starting with /.',
    wait: 'Seconds of game time to let pass after the action; real seconds while the game is paused. Engine.time_scale, set in a code step, '
      + 'shortens it. Default: 0, or 2 frames before a shot.',
    shot: 'Take a screenshot after the wait; a short label for it in the result.',
    region: 'Show only this rectangle of the window in the shot, in window pixels.',
    save: 'Also save the shot at the window\'s size as <project>/.wasdengine/screenshots/<save>.png, replacing that file; letters, digits, - '
      + 'and _. For a tool that takes an image file, such as graphics_review in the same message.',
  })
  expect(play).toMatchSnapshot('godot_play declaration')
})

it('measures godot_play\'s declaration as the README gives it', async () => {
  const play = await godotPlay()
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  expect(readme).toContain(`\`godot_play\`, whose steps take the input events of \`godot_input\`, is the largest at about ${about(JSON.stringify(play).length)} characters`)
})
