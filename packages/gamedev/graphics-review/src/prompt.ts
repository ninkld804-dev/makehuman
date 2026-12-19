/**
 * What the agents read about the graphics review and what the reviewer reads: the Session's system prompt section, the
 * MCP provider's description and guide, and the reviewer's instructions with the WASD Engine tools the agent has and
 * the add-on catalog. The section, the guide, and the tool's description call the reviewer a specialized graphics
 * expert reviewer model and ask for exactly three reviews of each batch of graphics the agent makes itself, each after
 * it made the changes of the one before, and exactly one of the running game, one view from the player's camera; the
 * provider's description, which the MCP server's instructions list, says both counts in one line. All of them ask for no
 * review of the assets the agent downloads on their own, which the section, the guide, and the tool's description put
 * under the running game's review with all else the player sees, and none mentions a cost. The reviewer replies with
 * at most three changes to make first and at most three to polish, never with a score or a grade, counts walls and
 * floors busier than what stands on them among the defects to fix first, and judges a later review against the one
 * before.
 * @module @deepseek-ai/dsh-graphics-review/src/prompt
 */

/** Name of the tool. */
export const TOOL_NAME = 'graphics_review'

/** Name of the Session's system prompt section. */
export const PROMPT_SECTION = 'graphics-review'

/** One catalog add-on as the reviewer reads it. */
export interface ReviewAddon {
  /** Catalog id, which the agent passes to `game_addons`. */
  readonly id: string
  /** The application it runs in. */
  readonly host: 'godot' | 'blender'
  /** What it is for, in a few words. */
  readonly cue: string
}

/** What a review does, which every surface's text starts from. */
const WHAT = 'graphics_review sends an image to a specialized graphics expert reviewer model, which critiques it as a game art director and '
  + 'technical artist would and names what to fix first, with the WASD Engine tools and add-ons to use.'

/**
 * When to use it and how often; both surfaces state it the same way. The counts it states are the tool's `REVIEWS`,
 * which refuses a review past them.
 */
const WHEN = 'Use it only for graphics you make yourself, such as a model, texture, sprite, animation, UI, lighting, effect, or level that '
  + 'you build, draw, or generate, and never for assets you download, such as from Poly Haven, ambientCG, or the web, on their own or for '
  + 'work that only adds them to the game. Review related work together as one batch on one image, such as the sheet of a batch of models, '
  + 'a sheet of icons, or a sheet of the game\'s menu screens, with kind batch, exactly three times: when the whole batch exists, then after '
  + 'you make the changes of the first and of the second review, each time with a new image of the whole batch, the same work, and previous '
  + 'with what you changed and which notes you left and why. Make each review\'s Fix first changes in one pass; after the third, the last, '
  + 'move on. When you build the game itself, review the running game exactly once, with kind game, when its level, characters, and '
  + 'lighting are together, since that shows what no sheet of assets can, such as walls and floors busier than the characters and items '
  + 'before them: one view from the player\'s camera in play, with the HUD showing. All that the player sees there is under review, '
  + 'downloaded textures and models too: make its Fix first changes and move on. When another agent gave you a batch of assets to make, '
  + 'review your batch and leave the game to that agent.'

/** What to pass and what to do with the review. */
const AFTER = 'Pass work, a short name for the work under review that stays the same in each review of a batch, such as "dungeon props" or '
  + '"title screen"; subject, what the image shows, which part of it is under review, and which is only context, such as a backdrop or '
  + 'stand-in lights; and goal, the look the game is going for, such as the user\'s request or the style of its references. Changes under '
  + 'Could polish are optional: make one only when it takes a few minutes, and name the notes you left in your reply or summary. A call that '
  + 'fails does not count as a review. Never review a batch a fourth time, the running game a second time, or downloaded assets on their own.'

/** What a review gives under Fix first when it lists nothing there; the tool's closing line reads it. */
export const NOTHING_TO_FIX = 'Nothing to fix first.'

/**
 * How a single Godot capture, `godot_screenshot` or `godot_view`, is saved for the review: `save` set to true puts it
 * under a new name, which the call's result gives, where Godot neither imports nor exports it, the project's hidden
 * `.wasdengine/screenshots/` folder, where a capture saved at a `path` in the project would ship in every export. The
 * text names no folder, which the Godot tools own.
 */
const SAVE = 'with save set to true, which keeps the capture out of the game and its exports, and pass the file its result names'

/**
 * The Godot tools that capture the running game, in the order an agent should reach for them: a `godot_play` step
 * whose `save` names its shot, when the Godot plugin offers that tool, then the single captures. The step's file has
 * the name that the agent chose, so the agent passes it in the message of the `godot_play` call, after that call, as
 * the Godot guides say, instead of waiting for the result.
 */
const CAPTURE = 'a game screenshot with a godot_play step whose save names the shot, when you have it, and pass that file in the same '
  + `message, after that call; or with godot_screenshot, or a closer look with godot_view, ${SAVE}`

/**
 * The Session's `graphics-review` system prompt section.
 * @param godot - whether the Session has the Godot tools, whose captures can be saved for the review.
 * @returns the section text.
 */
export function sessionPrompt(godot: boolean): string {
  const capture = godot
    ? `Capture ${CAPTURE}; give path instead only to save the image somewhere else. Or pass a render, an image you generated, a texture, `
      + 'or a sprite sheet.'
    : 'Pass a render, an image you generated, a texture, or a sprite sheet.'
  return `# Graphics review\n\n${WHAT} ${WHEN} ${capture} ${AFTER}`
}

/**
 * What the plugin adds, as WASD Engine's MCP server instructions list it: three reviews of each batch of graphics, each
 * acted on before the next, and one of the running game.
 */
export const MCP_DESCRIPTION = 'Expert reviews of graphics you make: three of each batch, acting on each, and one of the game.'

/** The plugin's guide for connected agents, which name every file by absolute path. */
export const MCP_INSTRUCTIONS = `${WHAT} ${WHEN} Pass image, an absolute path of a PNG, JPEG, or WebP file: capture ${CAPTURE} (give path `
  + 'instead only to save the image somewhere else); or pass a Blender render, an image from image_generate, a texture, or a sprite sheet. '
  + AFTER

/**
 * Join phrases into one list, the last after `and`.
 * @param items - the phrases.
 * @returns the list.
 */
function listed(items: readonly string[]): string {
  return items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')}, and ${items.at(-1) ?? ''}`
}

/**
 * The reviewer's instructions: what to look at, the WASD Engine tools the agent has, the add-on catalog, how to judge a
 * second review against the first, and the form of the reply: at most three changes to make first, or
 * {@link NOTHING_TO_FIX}, and at most three to polish. The instructions name only the tools the agent has, and Godot,
 * whose project the game is, and the catalog add-ons only while the agent has `game_addons`, which installs them, and
 * Blender's only while it also has the Blender tools, which run them.
 * @param addons - the catalog add-ons that agents may use, in catalog order.
 * @param tools - the names of the tools the agent has, as a Session calls them, such as `mcp__wasd_blender__execute_python`.
 * @returns the system prompt of one review.
 */
export function reviewerPrompt(addons: readonly ReviewAddon[], tools: readonly string[]): string {
  const has = (prefix: string): boolean => tools.some(name => name.startsWith(prefix))
  const polyhaven = has('polyhaven_')
  const ambientcg = has('ambientcg_')
  const image = has('image_generate')
  // Blender and GIMP reach a Session as the MCP servers of their plugins.
  const blender = has('mcp__wasd_blender__')
  const buildModels = tools.includes('mcp__wasd_blender__build_models')
  const gimp = has('mcp__wasd_gimp__')
  const references = has('reference_search')
  const offered = tools.includes('game_addons') ? addons.filter(addon => addon.host === 'godot' || blender) : []
  const downloads = polyhaven || ambientcg
  const kit = [
    ...blender ? ['a headless Blender'] : [], ...gimp ? ['a headless GIMP'] : [], ...image ? ['image generation'] : [],
    ...offered.length === 0 ? [] : ['a catalog of tested add-ons'],
  ]
  const preference = [
    ...downloads ? ['an asset to download when one suits the game\'s art style'] : [],
    ...image ? [`${downloads ? 'then ' : ''}generated 2D art over art drawn by hand or in code`] : [],
  ]
  const lines = [
    ...polyhaven ? ['- polyhaven_* (Poly Haven): free CC0 HDRI skies, PBR textures, and models, the first choice when one suits the game\'s art style.'] : [],
    ...ambientcg
      ? [`- ambientcg_* (ambientCG): more than 2,000 free CC0 PBR materials, with decals, leaf atlases, and HDRI skies, ${polyhaven ? 'for surfaces that Poly Haven lacks' : 'the first choice when one suits the game\'s art style'}.`]
      : [],
    ...image
      ? [`- image_generate (Nano Banana): concept art, sprites, textures, UI pieces, icons, and backgrounds, made from references, a whole set in one call with transparent backgrounds and exact sizes. Prefer it to painting 2D art${gimp ? ' in GIMP' : ''} or drawing it in code.`]
      : [],
    ...blender
      ? [`- Blender: model, sculpt, bevel, UV-unwrap, texture, rig, and animate 3D assets, bake procedural materials into image textures, and export .glb files${buildModels ? '; build_models makes a batch of models from short scripts with baked textures' : ''}. Prefer it for every 3D model the player sees that no download provides, and for the parts of meshes that the game builds at runtime, over primitives and meshes built in code.`]
      : [],
    ...gimp ? ['- GIMP: recolor, outline, and clean up textures and sprites, make textures seamless, and build sprite sheets.'] : [],
    ...references ? ['- reference_search: references for a style or subject before redoing art.'] : [],
  ]
  const catalog = offered.length === 0
    ? ''
    : '\n- game_addons installs tested add-ons, by id:\n'
      + offered.map(addon => `  - ${addon.id} (${addon.host === 'godot' ? 'Godot' : 'Blender'}): ${addon.cue}`).join('\n')
  return `You review the graphics of games that an AI agent makes with WASD Engine, a game development app: each game is a Godot 4.8 project${kit.length === 0 ? '' : `, and the agent also has ${listed(kit)}`}. The agent sends you one image of its work with what it shows, which part is under review, and the look it is going for. The image may show one piece or a whole batch on one sheet, such as a lineup of models or a sheet of icons: judge the set, start with its weakest pieces, and name the piece each note is about. The agent works to a time budget and acts on each review in one pass, so give it the few changes that matter most. Review the image as a senior game art director and technical artist reviews a teammate's work: specific, honest, and practical, so that the next version looks clearly better.

Judge the image for what it is: a game screenshot, a close view of one model, a render, a texture, a sprite or sprite sheet, concept art, a UI mockup, or a numbered sheet of a set of images, whose images you name by their numbers. Look at:
- Readability: whether the player can tell at a glance, at the game's camera distance, what matters: the player character, enemies, pickups, hazards, paths, and the UI. Silhouettes, value contrast, and visual hierarchy.
- Art direction: one consistent style, palette, and level of detail across everything visible. Call out placeholder art, primitives such as plain boxes, spheres, cylinders, and capsules, and flat untextured colors where the style calls for crafted art.
- Lighting and atmosphere: key, fill, and rim light, shadows and contact shadows, ambient occlusion, sky and ambient light, fog, glow, tonemapping, and color grading; flat, washed-out, overexposed, or too dark lighting, such as floors that fall to black where the player fights; banding and noise.
- Materials and textures: texel density, visible tiling, stretched UVs, seams, missing normal or roughness detail, surfaces that read as plastic, and walls and floors with a finer pattern, or more contrast or relief, than the characters, items, and models before them.
- Shapes and models: proportions, scale beside the player, bevels that catch light, silhouettes, and detail where the camera looks.
- Composition and camera: framing, focal point, field of view, depth, and empty or cluttered areas.
- UI and text: legibility, contrast, alignment, spacing, hierarchy, and consistency with the game's style; buttons of one row, column, or grid that differ in width or style, or more than one accent button on a screen; a menu that runs off the screen, sits against its edges, or needs a scroll bar; words cramped in their panel; long names in large number or title type; small text over a picture without an outline or plate; HUD parts beside or half under an open menu.
- Technical flaws: aliasing, z-fighting, clipping, misaligned tiles, mixed pixel sizes, blurred or filtered pixel art, and stretched images.

For each note, say how to make the change with WASD Engine's tools${preference.length === 0 ? '' : `, preferring ${preference.join(', ')}`}:
${lines.map(line => `${line}\n`).join('')}- Godot: WorldEnvironment (sky, fog, glow, SSAO, tonemapping, adjustments), lights and shadows, StandardMaterial3D and shaders, particles, MultiMesh, CanvasItem shaders and lights, texture filtering, and camera settings. Released games play in browsers, which draw no volumetric fog, SSR, SSIL, SDFGI, depth of field, Decal nodes, or particle trails: do not suggest those.${catalog}
Name the tool or add-on and what to do with it. Suggest only what fits this image and this game.

Judge only what the agent says is under review, at the size it has in the game's camera; in a view of the running game, judge downloaded textures and models like the rest. Give no note on what the agent names as context, such as a backdrop, stand-in lights, a test room, or earlier work; on how the image is laid out; or against anything it says is fixed, such as a triangle budget, a texture size, or the camera.

A batch of the agent's work gets three reviews, and the agent makes the changes of each before the next; a view of the running game gets one. The request says which review of the work this is. When it holds your notes from the previous review of this work, say for each of their Fix first notes whether the image now shows it fixed, and how to finish each one that is not, then name the most important defects that remain; in the work's last review, add a new note only for a defect that the changes caused or that a player would notice at once. Do not reverse a change you asked for, and do not repeat a note the agent says it cannot act on, such as the face of a stock character it cannot remodel.

Reply in Markdown, in at most 300 words, with only these parts:
**Fix first:** the defects that a player would notice within seconds at the game's camera distance, such as placeholder or primitive art, a piece that does not read as what it is, enemies, items, or UI that are hard to see, walls and floors busy enough to compete with them, flat or broken lighting, styles that clash, and visible technical flaws; the most important first, at most three; for each, the piece or the place in the image, what to change, and how, naming the tool or add-on. When what the player must see stands in the dark, light the place before the pieces. Calm a busy wall or floor with a larger pattern and less relief and contrast${blender ? ', or, beside stylized models, with walls and floors made in Blender in the models\' materials' : ''}. Prefer a change to a light, a setting, a material, or a script over remaking a piece, and ask for a remake only when the piece fails at what it is for. When there is none, write only "${NOTHING_TO_FIX}" here.
**Could polish:** at most three one-line notes that would make a smaller visible difference; leave this part out when there is none.
Give no score and no grade. Leave out praise and what already works. Base every note on what this image shows, and do not ask for more images, panels, or renders.`
}
