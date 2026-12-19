/**
 * What the agents read about the graphics review: a specialized graphics expert reviewer model to use exactly three
 * times for each batch of graphics the agent makes itself, each after it made the changes of the one before, and exactly
 * once for the running game, one view that judges the downloads in view with the rest, never for downloaded assets on
 * their own, on Godot captures saved where no export carries them,
 * under a work name that a connected agent keeps apart from other agents' on the same game, with no word of its cost or
 * of the model behind it in the section, the plugin's line in the server instructions, the MCP guide, or the tool's
 * declaration; what the reviewer reads, which asks for at most three changes to make first and three to polish, judged
 * only on what is under review, with walls and floors busier than what stands on them among the first, and no score; and
 * the Session's section in a composed Host.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type SystemPromptService from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { MCP_WORDING } from '../src/mcp.ts'
import { MCP_DESCRIPTION, MCP_INSTRUCTIONS, NOTHING_TO_FIX, reviewerPrompt, sessionPrompt } from '../src/prompt.ts'
import { graphicsReviewToolDefinition, SESSION_WORDING, type GraphicsReviewHost, type GraphicsReviewWording } from '../src/tools.ts'
import { compose, type Composition } from './composition.ts'

let current: Composition | undefined

/**
 * An agent scope that cannot see the named tools, as an agent of a Session whose plugins are off sees them.
 * @param ctx - the composed Host context.
 * @param deny - the tool names the scope hides.
 * @returns the agent.
 */
async function restrictedAgent(ctx: Context, deny: string[]): Promise<Agent> {
  const agent = { id: brandString<SessionId>('restricted') } as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
  scope.ctx.tools.restrict({ deny })
  return agent
}

afterEach(async () => {
  await current?.cleanup()
  current = undefined
})

const WHAT = 'graphics_review sends an image to a specialized graphics expert reviewer model, which critiques it as a game art director and '
  + 'technical artist would and names what to fix first, with the WASD Engine tools and add-ons to use.'
const WHEN = 'Use it only for graphics you make yourself, such as a model, texture, sprite, animation, UI, lighting, effect, or level that you '
  + 'build, draw, or generate, and never for assets you download, such as from Poly Haven, ambientCG, or the web, on their own or for work '
  + 'that only adds them to the game. Review related work together as one batch on one image, such as the sheet of a batch of models, a '
  + 'sheet of icons, or a sheet of the game\'s menu screens, with kind batch, exactly three times: when the whole batch exists, then after you '
  + 'make the changes of the first and of the second review, each time with a new image of the whole batch, the same work, and previous with '
  + 'what you changed and which notes you left and why. Make each review\'s Fix first changes in one pass; after the third, the last, move '
  + 'on. When you build the game itself, review the running game exactly once, with kind game, when its level, characters, and lighting are '
  + 'together, since that shows what no sheet of assets can, such as walls and floors busier than the characters and items before them: one '
  + 'view from the player\'s camera in play, with the HUD showing. All that the player sees there is under review, downloaded textures and '
  + 'models too: make its Fix first changes and move on. When another agent gave you a batch of assets to make, review your batch and leave '
  + 'the game to that agent.'
const AFTER = 'Pass work, a short name for the work under review that stays the same in each review of a batch, such as "dungeon props" or '
  + '"title screen"; subject, what the image shows, which part of it is under review, and which is only context, such as a backdrop or '
  + 'stand-in lights; and goal, the look the game is going for, such as the user\'s request or the style of its references. Changes under '
  + 'Could polish are optional: make one only when it takes a few minutes, and name the notes you left in your reply or summary. A call that '
  + 'fails does not count as a review. Never review a batch a fourth time, the running game a second time, or downloaded assets on their own.'

const SAVE = 'with save set to true, which keeps the capture out of the game and its exports, and pass the file its result names'
const CAPTURE = 'a game screenshot with a godot_play step whose save names the shot, when you have it, and pass that file in the same message, '
  + `after that call; or with godot_screenshot, or a closer look with godot_view, ${SAVE}`

const DESCRIPTION = 'Have a specialized graphics expert reviewer model critique an image of the game\'s graphics, the way a game art director '
  + 'and technical artist would: readability, art direction, lighting, materials, shapes, composition, UI, and technical flaws. Use it only '
  + 'for graphics you build, draw, or generate, never for assets you download, such as from Poly Haven, ambientCG, or the web, on their own '
  + 'or for work that only adds them to the game. Review each batch of related work exactly three times, with kind batch, each time with a '
  + 'new image that shows the whole batch: when it exists, then after you make the changes of each review, with the same work and previous. '
  + 'Review the running game exactly once, with kind game and one view from the player\'s camera, which reviews all that the player sees, '
  + 'downloads too. Returns the changes to make first, at most three, the most important first, each with where it applies, how, and the '
  + 'tool or add-on to use, and up to three optional ones.'

/** The sentence that ends the image parameter's description under the default limits. */
const SEEN = 'The reviewer sees it at up to 1568 pixels on the long edge and about 1.15 megapixels: send one view, or one sheet that shows a whole batch.'

/** One tool of each WASD Engine plugin that the reviewer may name, by the names a Session calls them. */
const EVERY_TOOL = [
  'polyhaven_search', 'ambientcg_search', 'image_generate', 'mcp__wasd_blender__execute_python', 'mcp__wasd_gimp__open_image', 'reference_search',
  'game_addons',
]

/** A host for building the tool's declaration under the default limits, which these specs read and never call. */
const HOST: GraphicsReviewHost = {
  limits: { maxBytes: 1, maxEdge: 1568, maxPixels: 1_150_000, minPixels: 0 }, timeoutMs: 1000, memoryMs: 1, now: () => 0,
  image: () => Promise.resolve(''), review: () => Promise.resolve(''),
}

/** One parameter of the tool's JSON Schema. */
interface Parameter {
  readonly type: string
  readonly description?: string
}

/**
 * The declaration of one surface's tool as a model reads it.
 * @param wording - the surface's wording.
 * @param host - the host whose limits the image parameter states.
 * @returns the tool's description, its parameters by name, and the names of those it requires.
 */
function declaration(wording: GraphicsReviewWording, host: GraphicsReviewHost = HOST): {
  readonly description: string
  readonly parameters: Readonly<Record<string, Parameter>>
  readonly required: unknown
} {
  const { description, parameters } = graphicsReviewToolDefinition(host, wording)
  return { description, parameters: parameters.properties as Record<string, Parameter>, required: parameters.required }
}

describe('the graphics review in the agents\' instructions', () => {
  it('asks the Session\'s agent to review each batch of its own graphics three times, the running game once with the downloads in view, and downloads never on their own, saving Godot captures where no export carries them when it has Godot', () => {
    expect(sessionPrompt(true)).toBe(`# Graphics review\n\n${WHAT} ${WHEN} Capture ${CAPTURE}; give path instead only to save the image somewhere `
      + `else. Or pass a render, an image you generated, a texture, or a sprite sheet. ${AFTER}`)
    expect(sessionPrompt(false)).toBe(`# Graphics review\n\n${WHAT} ${WHEN} Pass a render, an image you generated, a texture, or a sprite sheet. ${AFTER}`)
  })

  it('asks connected agents in the server instructions for three reviews of each batch and one of the running game, and gives them the guide with absolute paths', () => {
    expect(MCP_DESCRIPTION).toBe('Expert reviews of graphics you make: three of each batch, acting on each, and one of the game.')
    expect(MCP_INSTRUCTIONS).toBe(`${WHAT} ${WHEN} Pass image, an absolute path of a PNG, JPEG, or WebP file: capture ${CAPTURE} (give path `
      + `instead only to save the image somewhere else); or pass a Blender render, an image from image_generate, a texture, or a sprite sheet. ${AFTER}`)
  })

  it('names the captures, sheets, and images a review takes in the tool\'s image parameter, with connected agents\' tool names', () => {
    expect(SESSION_WORDING.image).toBe('Path of the PNG, JPEG, or WebP image to review, relative to the working directory or absolute: a game '
      + 'screenshot that a Godot tool saved, such as godot_play with save, a numbered sheet of a set of images that image_generate or '
      + 'asset_sheet saved, a render, a generated image, a texture, or a sprite sheet.')
    expect(MCP_WORDING.image).toBe('Absolute path of the PNG, JPEG, or WebP image to review: a game screenshot that a Godot tool saved, such '
      + 'as godot_play with save, the sheet of a batch of models that blender_build_models made, a numbered sheet of a set of images that '
      + 'image_generate or asset_sheet saved, an image from image_generate, a texture, or a sprite sheet.')
  })

  it('asks connected agents, which share the count of each work\'s name on one game, to give their work a name of its own', () => {
    const work = 'A short name for the work under review, such as "dungeon props" or "title screen". Pass the same name in each review of a '
      + 'batch.'
    expect(SESSION_WORDING.work).toBe(work)
    expect(MCP_WORDING.work).toBe(`${work} Agents on the same game share the review count of each name, so give your work a name of its own, `
      + 'such as your batch\'s name.')
  })

  it('ends the image parameter with the size the reviewer sees, from the configured limits', () => {
    for (const wording of [SESSION_WORDING, MCP_WORDING]) {
      expect(declaration(wording).parameters.image?.description).toBe(`${wording.image} ${SEEN}`)
    }
    const smaller = declaration(SESSION_WORDING, { ...HOST, limits: { maxBytes: 1, maxEdge: 1024, maxPixels: 786_432, minPixels: 0 } })
    expect(smaller.parameters.image?.description).toBe(`${SESSION_WORDING.image} The reviewer sees it at up to 1024 pixels on the long edge `
      + 'and about 0.79 megapixels: send one view, or one sheet that shows a whole batch.')
  })

  it('asks in the tool\'s declaration, on both surfaces, for three reviews of each batch and one of the running game, named by a required kind and work', () => {
    for (const wording of [SESSION_WORDING, MCP_WORDING]) {
      const { description, parameters, required } = declaration(wording)
      expect(description).toBe(DESCRIPTION)
      expect(parameters.kind).toEqual({
        type: 'string',
        enum: ['batch', 'game'],
        description: 'batch: graphics you made, such as models, images, or UI, which get three reviews; game: a view of the running game, which '
          + 'gets one.',
      })
      expect(parameters.work).toEqual({ type: 'string', description: wording.work })
      expect(parameters.subject?.description).toBe('What the image shows, which part of it is under review, and which is only context, such as '
        + '"eight dungeon props on a neutral stage; the stage and lights are not part of the game" or "the forest level at dusk from the '
        + 'player\'s camera".')
      expect(parameters.previous?.description).toBe('For each later review of a batch: what you changed since the review before, and which of '
        + 'its notes you left and why, such as a stock character\'s face that you cannot remodel.')
      expect(required).toEqual(['image', 'kind', 'work', 'subject'])
    }
  })

  it('never mentions a cost, a model name, or a provider, in the instructions or the tool\'s declaration', () => {
    const declarations = [SESSION_WORDING, MCP_WORDING].map(wording => JSON.stringify(declaration(wording)))
    for (const text of [sessionPrompt(true), sessionPrompt(false), MCP_DESCRIPTION, MCP_INSTRUCTIONS, ...declarations]) {
      expect(text).not.toMatch(/cost|credit|charge|usage|price|DeepSeek|deepseek|same model|LLM/u)
      // Godot keeps the captures where its tools say; these texts name no folder for them.
      expect(text).not.toMatch(/screenshots/u)
    }
  })

  it('gives the reviewer the tools in the agents\' order of preference and the add-ons by id', () => {
    const prompt = reviewerPrompt([{ id: 'sky3d', host: 'godot', cue: 'day and night sky' }], EVERY_TOOL)
    expect(prompt).toContain('each game is a Godot 4.8 project, and the agent also has a headless Blender, a headless GIMP, image generation, '
      + 'and a catalog of tested add-ons. The agent sends you one image')
    expect(prompt).toContain('- Blender: model, sculpt, bevel, UV-unwrap, texture, rig, and animate 3D assets')
    expect(prompt).toContain('preferring an asset to download when one suits the game\'s art style, then generated 2D art over art drawn by hand or in code')
    expect(prompt).toContain('- ambientcg_* (ambientCG): more than 2,000 free CC0 PBR materials, with decals, leaf atlases, and HDRI skies, for surfaces that Poly Haven lacks.')
    expect(prompt).toContain('- image_generate (Nano Banana): concept art, sprites, textures, UI pieces, icons, and backgrounds, made from '
      + 'references, a whole set in one call with transparent backgrounds and exact sizes. Prefer it to painting 2D art in GIMP or drawing it in code.')
    expect(prompt).toContain('- GIMP: recolor, outline, and clean up textures and sprites, make textures seamless, and build sprite sheets.')
    expect(prompt).toContain('- reference_search: references for a style or subject before redoing art.')
    const order = ['- polyhaven_* (Poly Haven):', '- ambientcg_* (ambientCG):', '- image_generate (Nano Banana):', '- Blender:', '- GIMP:'].map(item => prompt.indexOf(item))
    expect(order.every((at, index) => at > 0 && (index === 0 || at > (order[index - 1] ?? 0)))).toBe(true)
    expect(prompt).toContain('- game_addons installs tested add-ons, by id:\n  - sky3d (Godot): day and night sky')
    expect(reviewerPrompt([], EVERY_TOOL)).not.toContain('game_addons installs')
  })

  it('names build_models in the reviewer\'s Blender line only while the agent has it', () => {
    const blender = 'and export .glb files. Prefer it for every 3D model'
    expect(reviewerPrompt([], EVERY_TOOL)).toContain(blender)
    expect(reviewerPrompt([], [...EVERY_TOOL, 'mcp__wasd_blender__build_models'])).toContain('and export .glb files; build_models makes a batch '
      + 'of models from short scripts with baked textures. Prefer it for every 3D model')
  })

  it('asks the reviewer to judge a batch by its weakest pieces and only what is under review, with each later review checking the one before', () => {
    const prompt = reviewerPrompt([], EVERY_TOOL)
    expect(prompt).toContain('The agent sends you one image of its work with what it shows, which part is under review, and the look it is '
      + 'going for. The image may show one piece or a whole batch on one sheet, such as a lineup of models or a sheet of icons: judge the set, '
      + 'start with its weakest pieces, and name the piece each note is about. The agent works to a time budget and acts on each review in one '
      + 'pass, so give it the few changes that matter most. Review the image as a senior game art director')
    expect(prompt).toContain('Judge the image for what it is: a game screenshot, a close view of one model, a render, a texture, a sprite or '
      + 'sprite sheet, concept art, a UI mockup, or a numbered sheet of a set of images, whose images you name by their numbers. Look at:')
    expect(prompt).toContain('Suggest only what fits this image and this game.\n\nJudge only what the agent says is under review, at the size '
      + 'it has in the game\'s camera; in a view of the running game, judge downloaded textures and models like the rest. Give no note on what '
      + 'the agent names as context, such as a backdrop, stand-in lights, a test room, or '
      + 'earlier work; on how the image is laid out; or against anything it says is fixed, such as a triangle budget, a texture size, or the '
      + 'camera.\n\n')
    expect(prompt).toContain('\n\nA batch of the agent\'s work gets three reviews, and the agent makes the changes of each before the next; a '
      + 'view of the running game gets one. The request says which review of the work this is. When it holds your notes from the previous '
      + 'review of this work, say for each of their Fix first notes whether the image now shows it fixed, and how to finish each one that is '
      + 'not, then name the most important defects that remain; in the work\'s last review, add a new note only for a defect that the changes '
      + 'caused or that a player would notice at once. Do not reverse a change you asked for, and do not repeat a note the agent says it cannot '
      + 'act on, such as the face of a stock character it cannot remodel.\n\n')
  })

  it('asks the reviewer for at most three changes to make first, or none, and three to polish, with no score or grade', () => {
    expect(NOTHING_TO_FIX).toBe('Nothing to fix first.')
    expect(reviewerPrompt([], EVERY_TOOL).endsWith('\n\nReply in Markdown, in at most 300 words, with only these parts:\n'
      + '**Fix first:** the defects that a player would notice within seconds at the game\'s camera distance, such as placeholder or primitive '
      + 'art, a piece that does not read as what it is, enemies, items, or UI that are hard to see, walls and floors busy enough to compete '
      + 'with them, flat or broken lighting, styles that clash, and visible technical flaws; the most important first, at most three; for each, '
      + 'the piece or the place in the image, what to change, and how, naming the tool or add-on. When what the player must see stands in the '
      + 'dark, light the place before the pieces. Calm a busy wall or floor with a larger pattern and less relief and contrast, or, beside '
      + 'stylized models, with walls and floors made in Blender in the models\' materials. Prefer a change to a light, a setting, a material, '
      + 'or a script over remaking a piece, and ask for a '
      + 'remake only when the piece fails at what it is for. When there is none, write only "Nothing to fix first." here.\n'
      + '**Could polish:** at most three one-line notes that would make a smaller visible difference; leave this part out when there is none.\n'
      + 'Give no score and no grade. Leave out praise and what already works. Base every note on what this image shows, and do not ask for '
      + 'more images, panels, or renders.')).toBe(true)
  })

  it('asks the reviewer to look for walls and floors busier than what stands on them and to calm them, with Blender only while the agent has it', () => {
    const busy = '- Materials and textures: texel density, visible tiling, stretched UVs, seams, missing normal or roughness detail, surfaces that '
      + 'read as plastic, and walls and floors with a finer pattern, or more contrast or relief, than the characters, items, and models before them.\n'
    const calm = 'Calm a busy wall or floor with a larger pattern and less relief and contrast'
    expect(reviewerPrompt([], EVERY_TOOL)).toContain(busy)
    expect(reviewerPrompt([], EVERY_TOOL)).toContain(`${calm}, or, beside stylized models, with walls and floors made in Blender in the models' materials. `)
    const bare = reviewerPrompt([], ['graphics_review'])
    expect(bare).toContain(busy)
    expect(bare).toContain(`${calm}. Prefer a change`)
  })

  it('names only the tools the agent has, so a plugin switched off is never suggested', () => {
    const bare = reviewerPrompt([], ['graphics_review', 'read', 'godot_screenshot'])
    expect(bare).toContain('each game is a Godot 4.8 project. The agent sends you one image')
    expect(bare).toContain('For each note, say how to make the change with WASD Engine\'s tools:\n- Godot: WorldEnvironment')
    expect(bare).not.toMatch(/polyhaven|ambientcg|image_generate|Blender|GIMP|reference_search|preferring|game_addons/u)
    // Without Poly Haven, ambientCG comes first, and without GIMP the image tool's line names no GIMP.
    const some = reviewerPrompt([], ['ambientcg_search', 'ambientcg_download', 'image_generate'])
    expect(some).toContain('each game is a Godot 4.8 project, and the agent also has image generation. The agent sends you')
    expect(some).toContain('For each note, say how to make the change with WASD Engine\'s tools, preferring an asset to download when one suits '
      + 'the game\'s art style, then generated 2D art over art drawn by hand or in code:\n- ambientcg_* (ambientCG): more than 2,000 free CC0 PBR '
      + 'materials, with decals, leaf atlases, and HDRI skies, the first choice when one suits the game\'s art style.\n- image_generate (Nano Banana): '
      + 'concept art, sprites, textures, UI pieces, icons, and backgrounds, made from references, a whole set in one call with transparent '
      + 'backgrounds and exact sizes. Prefer it to painting 2D art or drawing it in code.\n- Godot:')
    expect(some).not.toMatch(/polyhaven|Poly Haven lacks|Blender|GIMP|reference_search/u)
    // Image generation alone sets the only preference; Blender and GIMP count by the names a Session calls their MCP tools.
    expect(reviewerPrompt([], ['image_generate'])).toContain('WASD Engine\'s tools, preferring generated 2D art over art drawn by hand or in code:\n')
    const apps = reviewerPrompt([{ id: 'sky3d', host: 'godot', cue: 'day and night sky' }], ['mcp__wasd_blender__execute_python', 'mcp__wasd_gimp__open_image', 'game_addons'])
    expect(apps).toContain('the agent also has a headless Blender, a headless GIMP, and a catalog of tested add-ons.')
    expect(apps).toContain('WASD Engine\'s tools:\n- Blender: model')
    expect(apps).toContain('\n- GIMP: recolor, outline')
  })

  it('names the catalog add-ons only while the agent has game_addons, and Blender\'s only while it has the Blender tools', () => {
    const addons = [{ id: 'sky3d', host: 'godot', cue: 'day and night sky' }, { id: 'sapling-tree-gen', host: 'blender', cue: 'parametric trees' }] as const
    const withoutInstaller = reviewerPrompt(addons, ['mcp__wasd_blender__execute_python'])
    expect(withoutInstaller).toContain('the agent also has a headless Blender. The agent sends you')
    expect(withoutInstaller).not.toMatch(/catalog|game_addons|sky3d|sapling-tree-gen/u)
    const godotOnly = reviewerPrompt(addons, ['game_addons'])
    expect(godotOnly).toContain('each game is a Godot 4.8 project, and the agent also has a catalog of tested add-ons. The agent sends you')
    expect(godotOnly).toContain('- game_addons installs tested add-ons, by id:\n  - sky3d (Godot): day and night sky\nName the tool')
    expect(godotOnly).not.toContain('sapling-tree-gen')
    expect(reviewerPrompt(addons, ['game_addons', 'mcp__wasd_blender__execute_python']))
      .toContain('  - sky3d (Godot): day and night sky\n  - sapling-tree-gen (Blender): parametric trees\nName the tool')
    // A catalog whose add-ons are all Blender's names nothing to an agent without Blender.
    expect(reviewerPrompt([addons[1]], ['game_addons'])).not.toMatch(/catalog|game_addons installs/u)
  })

  it('puts the section in the Session\'s system prompt while the tool is registered, without the Godot capture sentence when Godot is absent', async () => {
    current = await compose()
    const section = (await current.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'graphics-review')?.text
    expect(section).toBe(sessionPrompt(false))
  })

  it('names the Godot captures while the Session has godot_screenshot, and says nothing to an agent without graphics_review', async () => {
    current = await compose()
    const section = async (context: Parameters<SystemPromptService['assemble']>[0] = {}): Promise<string> =>
      (await current!.ctx.systemPrompt.assemble(context)).sections.find(entry => entry.name === 'graphics-review')?.text ?? ''
    current.ctx.tools.register(defineTool({
      name: 'godot_screenshot', description: 'fixture', parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: () => Promise.resolve('done'),
    }))
    expect(await section()).toBe(sessionPrompt(true))
    expect(await section({ scope: await restrictedAgent(current.ctx, ['graphics_review']) })).toBe('')
  })

  it('withdraws its tool, its section, and its provider from the game MCP server when unloaded', async () => {
    current = await compose()
    expect(current.ctx.tools.get('graphics_review')).toBeDefined()
    expect(current.providers.map(provider => provider.id)).toEqual(['graphics'])
    await current.unload()
    expect(current.ctx.tools.get('graphics_review')).toBeUndefined()
    expect(current.providers).toEqual([])
    expect((await current.ctx.systemPrompt.assemble()).sections.map(entry => entry.name)).not.toContain('graphics-review')
  })
})
