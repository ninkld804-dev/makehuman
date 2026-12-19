/**
 * The graphics review for agents connected through WASD Engine's MCP server: the Session's own tool definition, which
 * needs no Session, with the image named by absolute path, under the provider `graphics`, whose description in the
 * server instructions asks for three reviews of each batch of graphics the agent makes, each acted on before the next,
 * and one of the running game with its downloads. A connected agent's call has no Session, so the tool counts the
 * reviews of each work under the game project of its image, which every connected agent working on that game shares,
 * helper agents included; the `work` description asks each agent for a name of its own.
 * @module @deepseek-ai/dsh-graphics-review/src/mcp
 */
import { isAbsolute } from 'node:path'
import type { GameMcpProvider, GameMcpTool } from '@deepseek-ai/dsh-game-mcp'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { GRAPHICS_REVIEW_ERROR } from './errors.ts'
import { MCP_DESCRIPTION, MCP_INSTRUCTIONS } from './prompt.ts'
import { graphicsReviewToolDefinition, WORK_DESCRIPTION, type GraphicsReviewHost, type GraphicsReviewWording } from './tools.ts'

/** Provider id; it prefixes the tool name. */
export const MCP_PROVIDER_ID = 'graphics'

/**
 * Wording for connected agents, which name every file by absolute path, see Blender's tools under the `blender_`
 * prefix, and share the count of each work's name with the other agents on the same game.
 */
export const MCP_WORDING: GraphicsReviewWording = {
  image: 'Absolute path of the PNG, JPEG, or WebP image to review: a game screenshot that a Godot tool saved, such as godot_play with save, '
    + 'the sheet of a batch of models that blender_build_models made, a numbered sheet of a set of images that image_generate or '
    + 'asset_sheet saved, an image from image_generate, a texture, or a sprite sheet.',
  work: `${WORK_DESCRIPTION} Agents on the same game share the review count of each name, so give your work a name of its own, such as `
    + 'your batch\'s name.',
}

/**
 * The graphics review provider of WASD Engine's MCP server.
 * @param host - the limits and the review; the provider resolves only absolute image paths.
 * @returns the provider.
 */
export function graphicsReviewMcpProvider(host: Omit<GraphicsReviewHost, 'image'>): GameMcpProvider {
  const definition = graphicsReviewToolDefinition({
    ...host,
    image: requested => isAbsolute(requested)
      ? Promise.resolve(requested)
      : Promise.reject(new HarnessError(`image must be an absolute path, got ${JSON.stringify(requested)}.`, GRAPHICS_REVIEW_ERROR.argument)),
  }, MCP_WORDING)
  // The review reads the image and changes nothing in the game project.
  const tool: GameMcpTool = { name: definition.name, definition, readOnly: true }
  return {
    id: MCP_PROVIDER_ID,
    title: 'Graphics review',
    description: MCP_DESCRIPTION,
    instructions: MCP_INSTRUCTIONS,
    spendsUsage: true,
    tools: () => [tool],
    status: () => Promise.resolve({ state: 'ready' }),
  }
}
