/**
 * What the agents read about the devlog, pinned verbatim: the Session's `devlog` section, with one entry for a new game
 * once it plays and one `godot_record` video of ordinary play for each entry, taken once, while the Session has that
 * tool, and the MCP provider's description and guide;
 * and, in a composed Host, the section while the agent has `devlog_add`, the tool writing the devlog of the
 * Session's working directory, and everything withdrawn when the plugin unloads.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type SystemPromptService from '@deepseek-ai/dsh-system-prompt'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { DEVLOG_HEADER } from '../src/devlog.ts'
import { MCP_DESCRIPTION, MCP_INSTRUCTIONS, sessionPrompt } from '../src/prompt.ts'
import { addEntry, compose, fixtureTool, text, type Composition } from './composition.ts'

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

const WHAT = 'Keep the game\'s devlog, from which the user makes devlogs later: devlog/DEVLOG.md in the project folder, where devlog_add '
  + 'puts each entry under the date it was added and files its videos and images beside it.'
const WHEN = 'After each substantive change to the game, once it works, add an entry with devlog_add: a new or changed mechanic, control, '
  + 'level, character, enemy, item, menu, HUD, art, animation, lighting, effect, sound, or music; a fix that players would notice; a '
  + 'performance gain; or a release. The parts of one feature make one entry, and separate features one entry each. A new game is one '
  + 'change: add one entry for it when the whole game first plays from start to end, and none while you build it.'
const SKIP = 'Leave out what a devlog would not tell: small tweaks, refactors, setup, fixes of problems you caused earlier in the same task, '
  + 'and attempts you undid. When another agent gave you your task, leave the devlog to that agent.'
const SHORT = 'Keep each entry short: a title of a few words that names the change, and two to six lines of details on what changed and why, '
  + 'with the specifics worth telling, such as how it plays, tuning values, the tools and assets used, and the problem it solved.'
const OFF = 'Skip the devlog when the user or the project\'s instructions say not to keep one.'

/**
 * The video instruction.
 * @param paths - how it names the video's path.
 * @returns the instruction.
 */
function record(paths: string): string {
  return 'Show each change that can be seen on screen or in play: once the game runs it, record 5 to 15 seconds of ordinary play with '
    + 'godot_record at max_width 1280, one recording for each entry, with events or code that show the change in action, such as the new '
    + `jump or the boss's attack, and pass the video's ${paths} in media. Take each recording once, and add no script, scene, or cheat to `
    + 'the game for it: godot_record takes the code that plays the game while it records. When recording fails, pass a screenshot that a '
    + 'Godot tool saved with save instead. Recordings have no sound, so name the sound and music files in details.'
}

describe('the devlog in the agents\' instructions', () => {
  it('asks the Session\'s agent for a short entry for each substantive change and one for a new game once it plays, with one godot_record video for each entry while it has the tool', () => {
    const steps = (show: string): string => [
      `${WHEN} Add it before you end your turn; when you keep a todo list, make the devlog its last item.`, SKIP, SHORT, show, OFF,
    ].map(step => `- ${step}`).join('\n')
    expect(sessionPrompt(true)).toBe(`# Devlog\n\n${WHAT}\n\n${steps(record('path'))}`)
    expect(sessionPrompt(false)).toBe(`# Devlog\n\n${WHAT}\n\n${steps('Show each change that can be seen on screen or in play: when you can '
      + 'capture it, pass a video or screenshot of it in media.')}`)
  })

  it('tells connected agents the same in the guide, with the project folder and absolute paths, and gives the server instructions a short line', () => {
    // A new game gets one entry once it plays, not one for each feature.
    expect(MCP_DESCRIPTION).toBe('Log a new game once it plays and each later change, with a short video.')
    expect(MCP_INSTRUCTIONS).toBe(`${WHAT} Pass project, the game project's folder as an absolute path. ${WHEN} ${SKIP} ${SHORT} `
      + `${record('absolute path')} ${OFF}`)
  })

  it('puts the section in the Session\'s system prompt while its agent has devlog_add, with the video while godot_record is there too', async () => {
    current = await compose()
    const section = async (context: Parameters<SystemPromptService['assemble']>[0] = {}): Promise<string | undefined> =>
      (await current!.ctx.systemPrompt.assemble(context)).sections.find(entry => entry.name === 'devlog')?.text
    expect(await section()).toBe(sessionPrompt(false))
    current.ctx.tools.register(fixtureTool('godot_record'))
    expect(await section()).toBe(sessionPrompt(true))
    expect(await section({ scope: await restrictedAgent(current.ctx, ['devlog_add']) })).toBe('')
  })

  it('writes the devlog of the Session\'s working directory, and refuses a call outside a Session', async () => {
    current = await compose()
    const result = await addEntry(current, { title: 'Double jump', details: 'The player can jump again in mid-air.' })
    const date = /under (\d{4}-\d{2}-\d{2})\./u.exec(text(result))?.[1] ?? ''
    expect(result.content.length).toBe(1)
    expect(text(result)).toMatch(/^Added "Double jump" to devlog\/DEVLOG\.md in .+ under \d{4}-\d{2}-\d{2}\.$/u)
    expect(await readFile(join(current.work, 'devlog', 'DEVLOG.md'), 'utf8'))
      .toBe(`${DEVLOG_HEADER}\n## ${date}\n\n### Double jump\n\nThe player can jump again in mid-air.\n`)
    const outside = await addEntry(current, { title: 'Double jump', details: 'Again.' }, false)
    expect(text(outside)).toBe('Error: devlog_add runs only inside a Session.')
  })

  it('withdraws its tool, its section, and its provider from the game MCP server when unloaded', async () => {
    current = await compose()
    expect(current.ctx.tools.get('devlog_add')).toBeDefined()
    expect(current.providers.map(provider => provider.id)).toEqual(['devlog'])
    await current.unload()
    expect(current.ctx.tools.get('devlog_add')).toBeUndefined()
    expect(current.providers).toEqual([])
    expect((await current.ctx.systemPrompt.assemble()).sections.map(entry => entry.name)).not.toContain('devlog')
  })
})
