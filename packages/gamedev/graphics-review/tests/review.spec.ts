/**
 * `graphics_review` as the Session's agent calls it through the real tool and model runtimes: the image and the agent's
 * words go to the WASD Engine account's model route with the reviewer's instructions, the add-on catalog, a low
 * reasoning effort, and room for the reasoning; the reply comes back as the review, with a line that says which review
 * of the work it was; a batch gets three reviews and a view of the running game one, counted for each Session or,
 * without one, for the game project of the folder the image is really in, each tells the reviewer which of the work's
 * reviews it is, and a later one sends the reviewer the one before; and failures, which count as no
 * review, come back as messages that name no model or provider and ask for a retry only when one can help, with their
 * class and code in the result.
 */
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { GameToolCatalog } from '@deepseek-ai/dsh-game-mcp/src/catalog.ts'
import { LLM_FAILURE_CODES, LlmError, ReasoningEffortId, ToolCallId, type ImageBlock, type TextBlock } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { Config } from '../src/index.ts'
import { failureMessage } from '../src/review.ts'
import { compose, failedReply, fixtureTool, review, text, textReply, type ComposeOptions, type Composition } from './composition.ts'
import { checkerboardDifference, writeCheckerboard } from './pixels.ts'
import { createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'

let current: Composition | undefined

afterEach(async () => {
  await current?.cleanup()
  current = undefined
})

/** The WASD Engine API's refusal once the account's AI usage and credits are used up, as `billing.limit_message` words it. */
const LIMIT = 'Usage limit reached: the AI usage that the WASD Engine Free plan includes this month, and your credits, are used up. '
  + 'Your AI usage refreshes on December 3 (UTC). Upgrade your plan or turn on auto recharge on your account page at '
  + 'https://app.wasdengine.com/account for more.'

/** The WASD Engine API's refusal of a waitlisted account, as `accounts.WAITLISTED` words it. */
const WAITLISTED = 'This account is on the WASD Engine waitlist. You can use WASD Engine once it is approved.'

const SIGN_IN = 'The graphics reviewer needs WASD Engine to be signed in. Ask the user to sign in to WASD Engine, then try again.'
const UNAVAILABLE = 'The graphics reviewer is not available in this WASD Engine, and calling it again will not help. Go on without a review and '
  + 'tell the user; updating WASD Engine may bring it back.'
const UPDATE = 'The graphics reviewer needs a newer version of WASD Engine, and calling it again will not help. Ask the user to update WASD '
  + 'Engine, and go on without a review until then.'
const REFUSED = 'The graphics reviewer cannot review this image: its request fails the same way on every try. Send another image, such as a '
  + 'fresh screenshot saved as PNG, or go on without a review and tell the user.'
const TRY_AGAIN = 'The graphics reviewer could not review this image right now. Try again in a minute; if it fails again, go on without a '
  + 'review and tell the user.'

/** Failures that repeat on every try, whose messages must not invite another call. */
const PERMANENT = [
  'CLIENT_UPGRADE_REQUIRED', 'MODEL_UNSUPPORTED', 'INVALID_REQUEST', 'UNSUPPORTED_CONTENT', 'CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED',
  'NO_ADAPTER', 'UNKNOWN_MODEL', 'UNSUPPORTED_REASONING_EFFORT', 'UNSUPPORTED_OPTION', 'INVALID_CONFIG', 'INVALID_MODEL_INFO',
  'INVALID_MODEL_CONTEXT', 'INVALID_MODEL_MAX_TOKENS', 'INVALID_MODEL_REASONING', 'INVALID_PREPARED_CALL',
]

/** A review in the form the reviewer's instructions ask for: the changes to make first, and those that could polish it. */
const NOTES = '**Fix first:**\n1. The trees are cones: model them in Blender with sapling-tree-gen.\n**Could polish:**\n- Warm the dusk light a little.'

/** What a batch's closing line asks for before its last review. */
const AGAIN = 'then review this work again with a new image of all of it, the same work, and previous with what you changed and which notes '
  + 'you left and why.'

/**
 * The line that ends the result of a batch's first or second review that lists something to fix first.
 * @param work - the work's name.
 * @param number - which review it was.
 * @returns the line.
 */
function nextNote(work: string, number: 1 | 2): string {
  return `Review ${String(number)} of 3 of "${work}". Make its Fix first changes in one pass, ${AGAIN}`
}

/** The line that ends the result of a batch's third review. */
function lastNote(work: string): string {
  return `Review 3 of 3 of "${work}", its last. Make its Fix first changes in one pass and move on.`
}

/** The refusal of a batch's fourth review. */
function refusal(work: string): string {
  return `"${work}" has had 3 graphics reviews, all that a batch gets. Finish what the last review says is still wrong, then move on.`
}

async function png(path: string, width: number, height: number, alpha = true): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  const channels = alpha ? 4 : 3
  await writeFile(path, await sharp({ create: { width, height, channels, background: alpha ? { r: 200, g: 60, b: 40, alpha: 1 } : '#c83c28' } }).png().toBuffer())
}

describe('graphics_review', () => {
  it('sends the image and the agent\'s words to the account\'s model with the reviewer\'s instructions, and returns the review', async () => {
    current = await compose()
    await png(join(current.work, 'shots', 'forest.png'), 800, 450)
    current.models.reply = textReply(NOTES)
    const result = await review(current, {
      image: 'shots/forest.png', work: 'forest level', subject: 'the forest level at dusk from the player\'s camera', goal: 'cozy low-poly',
      focus: 'the lighting',
    })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe(`Graphics review of ${join(current.work, 'shots', 'forest.png')}:\n\n${NOTES}\n\n${nextNote('forest level', 1)}`)

    const [request] = current.models.requests
    expect(request).toMatchObject({ provider: 'deepseek-account', model: 'reviewer', purpose: 'graphics-review', sessionId: current.agent.session.id })
    expect(request?.system).toContain('Review the image as a senior game art director and technical artist reviews a teammate\'s work')
    expect(request?.system).toContain('Give no score and no grade.')
    expect(request?.system).toContain('  - sky3d (Godot): day and night sky')
    // A Blender add-on runs in Blender, whose tools this Session lacks.
    expect(request?.system).not.toContain('sapling-tree-gen')
    expect(request?.system).not.toContain('beehave')
    const [message] = request?.messages ?? []
    const [image, words] = (message?.content ?? []) as [ImageBlock, TextBlock]
    expect(message?.role).toBe('user')
    expect(image).toMatchObject({ type: 'image', attachment: { attachmentId: 'attachment-1', mediaType: 'image/png', name: 'forest.png' } })
    expect(words.text).toBe([
      'Image: forest.png, 800x450 px.',
      'Work under review: forest level',
      'Review of this work: 1 of 3',
      'What it shows: the forest level at dusk from the player\'s camera',
      'The look the game is going for: cozy low-poly',
      'Look most at: the lighting',
    ].join('\n'))
  })

  it('sends the reviewer the review before in a later one, with what the agent says it changed and which notes it left', async () => {
    current = await compose()
    await png(join(current.work, 'hero.png'), 640, 360)
    const previous = 'Warmed the rim light and added hand bones; left the face notes, since the character is a stock MakeHuman model.'
    const words = (): string[] => current!.models.requests.map(request => ((request.messages[0]?.content ?? [])[1] as TextBlock).text)
    current.models.reply = textReply(NOTES)
    expect((await review(current, { image: 'hero.png', work: 'hero', subject: 'the hero on the balcony' })).isError).toBe(false)
    current.models.reply = textReply('**Fix first:** Darken the cape.')
    expect((await review(current, { image: 'hero.png', work: 'Hero', subject: 'the hero on the balcony', previous: `  ${previous} ` })).isError).toBe(false)
    const [first, second] = words()
    expect(first).not.toMatch(/previous review|changed/u)
    expect(second).toBe([
      'Image: hero.png, 640x360 px, shown at 1280x720 px.',
      'Work under review: Hero',
      'Review of this work: 2 of 3',
      'What it shows: the hero on the balcony',
      'The look the game is going for: not given; judge it against the style the image itself sets.',
      'Your notes from the previous review of this work:',
      NOTES,
      `What the agent says it changed since then: ${previous}`,
    ].join('\n'))
    // A blank previous says nothing, and a first review keeps what the agent says changed since a review this tool does not hold.
    await review(current, { image: 'hero.png', work: 'villain', subject: 'the villain', previous: `  ${previous} ` })
    await review(current, { image: 'hero.png', work: 'villain', subject: 'the villain', previous: ' ' })
    const [, , villain, again] = words()
    expect(villain?.split('\n').at(-1)).toBe(`What the agent says it changed since an earlier review: ${previous}`)
    expect(again?.endsWith('Your notes from the previous review of this work:\n**Fix first:** Darken the cape.\nThe agent did not say what it changed.')).toBe(true)
  })

  it('gives a batch three reviews, whatever its subject or the case and spacing of its name, and refuses a fourth before any request', async () => {
    current = await compose()
    await png(join(current.work, 'shots', 'forest.png'), 800, 450)
    current.models.reply = textReply(NOTES)
    const subjects = [
      ['Forest level', 'the forest level at dusk'], [' forest\tlevel ', 'the forest level with warmer light'], ['forest LEVEL', 'the forest level with less fog'],
    ] as const
    for (const [work, subject] of subjects) expect((await review(current, { image: 'shots/forest.png', work, subject })).isError).toBe(false)
    const fourth = await review(current, { image: 'shots/forest.png', work: 'FOREST  LEVEL', subject: 'the forest level at night' })
    expect(fourth.isError).toBe(true)
    expect(text(fourth)).toContain(refusal('FOREST LEVEL'))
    expect(current.models.requests).toHaveLength(3)
    // Another piece of work has reviews of its own.
    expect((await review(current, { image: 'shots/forest.png', work: 'knight sprite sheet', subject: 'the knight\'s sprite sheet' })).isError).toBe(false)
  })

  it('gives a view of the running game one review, counted apart from a batch of the same name', async () => {
    current = await compose()
    await png(join(current.work, 'shots', 'forest.png'), 800, 450)
    current.models.reply = textReply(NOTES)
    const view = { image: 'shots/forest.png', kind: 'game', work: 'forest level', subject: 'the forest level from the player\'s camera' }
    expect(text(await review(current, view)))
      .toContain('Review 1 of 1 of "forest level", its last. Make its Fix first changes in one pass and move on.')
    expect(text(await review(current, view))).toContain('"forest level" has had 1 graphics review, all that a view of the running game gets. Finish what '
      + 'the last review says is still wrong, then move on.')
    expect(text(await review(current, { ...view, kind: 'batch' }))).toContain(nextNote('forest level', 1))
    const sent = current.models.requests.map(request => ((request.messages[0]?.content ?? [])[1] as TextBlock).text)
    expect(sent.map(words => words.split('\n')[2])).toEqual(['Review of this work: 1 of 1, its last', 'Review of this work: 1 of 3'])
  })

  it('ends each result with which review of the work it was and what to do next', async () => {
    current = await compose()
    await png(join(current.work, 'props.png'), 640, 360)
    const heading = `Graphics review of ${join(current.work, 'props.png')}:\n\n`
    current.models.reply = textReply(NOTES)
    const first = await review(current, { image: 'props.png', work: ' Dungeon  props', subject: 'eight props on a neutral stage' })
    expect(text(first)).toBe(`${heading}${NOTES}\n\n${nextNote('Dungeon props', 1)}`)
    const second = await review(current, { image: 'props.png', work: 'dungeon props', subject: 'eight props', previous: 'Beveled the crates.' })
    expect(text(second)).toBe(`${heading}${NOTES}\n\n${nextNote('dungeon props', 2)}`)
    const third = await review(current, { image: 'props.png', work: 'dungeon props', subject: 'eight props', previous: 'Lit the shelf.' })
    expect(text(third)).toBe(`${heading}${NOTES}\n\n${lastNote('dungeon props')}`)
    const clean = '**Fix first:** Nothing to fix first.\n**Could polish:**\n- Warm the torchlight.'
    current.models.reply = textReply(clean)
    const polish = await review(current, { image: 'props.png', work: 'title screen', subject: 'the title screen' })
    expect(text(polish)).toBe(`${heading}${clean}\n\nReview 1 of 3 of "title screen". It lists nothing to fix first: make its Could polish `
      + `changes, ${AGAIN} If it lists none, this work is done.`)
    await review(current, { image: 'props.png', work: 'title screen', subject: 'the title screen' })
    const done = await review(current, { image: 'props.png', work: 'title screen', subject: 'the title screen' })
    expect(text(done)).toBe(`${heading}${clean}\n\nReview 3 of 3 of "title screen", its last, lists nothing to fix first: move on.`)
  })

  it('counts no call that fails, before or after the request', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const call = (image = 'a.png'): Promise<ToolExecutionResult> => review(current!, { image, work: 'crate', subject: 'a crate' })
    current.models.reply = failedReply('SERVER', 'DeepSeek Messages request failed (503)')
    expect((await call()).isError).toBe(true)
    expect((await call('gone.png')).isError).toBe(true)
    current.models.reply = textReply(NOTES)
    expect(text(await call())).toContain(nextNote('crate', 1))
    expect(text(await call())).toContain(nextNote('crate', 2))
    expect(text(await call())).toContain(lastNote('crate'))
    expect(text(await call())).toContain(refusal('crate'))
    expect(current.models.requests).toHaveLength(4)
  })

  it('records the class and code of each expected failure in the result, beside the message for the agent', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const info = async (args: Record<string, unknown>, caller: Agent | boolean = true): Promise<unknown> =>
      (await review(current!, { work: 'crate', subject: 'a crate', ...args }, caller)).error?.info
    const argument = { name: 'HarnessError', code: 'GRAPHICS_REVIEW_ARGUMENT' }
    expect(await info({ image: 'a.png', subject: ' ' })).toEqual(argument)
    expect(await info({ image: 'a.png', work: ' ' })).toEqual(argument)
    expect(await info({ image: 'a.png' }, false)).toEqual(argument)
    expect(await info({ image: '//host/share/a.png' })).toEqual(argument)
    expect(await info({ image: 'gone.png' })).toEqual({ name: 'UnreadableImage', code: 'GRAPHICS_REVIEW_IMAGE' })
    current.models.reply = failedReply('SERVER', 'DeepSeek Messages request failed (503)')
    expect(await info({ image: 'a.png' })).toEqual({ name: 'ReviewFailure', code: 'GRAPHICS_REVIEW_FAILED' })
    current.models.reply = textReply(NOTES)
    for (const _review of [1, 2, 3]) expect(await info({ image: 'a.png' })).toBeUndefined()
    expect(await info({ image: 'a.png' })).toEqual({ name: 'HarnessError', code: 'GRAPHICS_REVIEW_LIMIT' })
  })

  it('counts the reviews of a work for each Session, apart from the calls without one', async () => {
    current = await compose()
    await png(join(current.work, 'title.png'), 640, 360)
    const other = await current.addAgent('other')
    const call = async (caller: Agent | boolean): Promise<string> =>
      text(await review(current!, { image: join(current!.work, 'title.png'), work: 'title screen', subject: 'the title screen' }, caller))
    for (const caller of [true, other, false]) expect(await call(caller)).toContain(nextNote('title screen', 1))
    for (const caller of [true, other, false]) expect(await call(caller)).toContain(nextNote('title screen', 2))
    for (const caller of [true, other, false]) expect(await call(caller)).toContain(lastNote('title screen'))
    for (const caller of [true, other, false]) expect(await call(caller)).toContain(refusal('title screen'))
    expect(current.models.requests).toHaveLength(9)
  })

  it('counts the reviews of a call without a Session under the game project of its image, or the image\'s folder outside one', async () => {
    current = await compose()
    const { work } = current
    await mkdir(join(work, 'game'))
    await writeFile(join(work, 'game', 'project.godot'), 'config_version=5\n')
    for (const image of ['game/shots/a.png', 'game/.wasdengine/sheets/b.png', 'game/c.png', 'loose/a.png', 'loose/b.png', 'other/a.png']) {
      await png(join(work, image), 64, 64)
    }
    const call = async (image: string): Promise<string> =>
      text(await review(current!, { image: join(work, image), work: 'props', subject: 'the props' }, false))
    expect(await call('game/shots/a.png')).toContain(nextNote('props', 1))
    expect(await call('game/.wasdengine/sheets/b.png')).toContain(nextNote('props', 2))
    expect(await call('game/c.png')).toContain(lastNote('props'))
    expect(await call('game/shots/a.png')).toContain(refusal('props'))
    expect(await call('loose/a.png')).toContain(nextNote('props', 1))
    expect(await call('loose/b.png')).toContain(nextNote('props', 2))
    expect(await call('other/a.png')).toContain(nextNote('props', 1))
  })

  it('counts a call without a Session under the folders its image is really in, however the path spells them', async () => {
    current = await compose()
    const { work } = current
    for (const game of ['game', 'b']) {
      await mkdir(join(work, game))
      await writeFile(join(work, game, 'project.godot'), 'config_version=5\n')
    }
    for (const image of ['game/shots/a.png', 'b/a.png', 'c/x.png']) await png(join(work, image), 64, 64)
    const call = async (image: string): Promise<string> =>
      text(await review(current!, { image, work: 'props', subject: 'the props' }, false))
    // One file, named through `.`, `..`, and a doubled separator.
    expect(await call(join(work, 'game', 'shots', 'a.png'))).toContain(nextNote('props', 1))
    expect(await call(`${work}/game/./shots/../shots/a.png`)).toContain(nextNote('props', 2))
    expect(await call(`${work}/game//shots/a.png`)).toContain(lastNote('props'))
    // `b/../c/x.png` is in `c`, which holds no project, so the project `b` does not count it.
    expect(await call(join(work, 'b', 'a.png'))).toContain(nextNote('props', 1))
    expect(await call(join(work, 'b', 'a.png'))).toContain(nextNote('props', 2))
    expect(await call(`${work}/b/../c/x.png`)).toContain(nextNote('props', 1))
    expect(await call(join(work, 'c', 'x.png'))).toContain(nextNote('props', 2))
    // A link to the project's folder names the same project; Windows links need privileges.
    if (process.platform !== 'win32') {
      await symlink(join(work, 'game'), join(work, 'link'))
      expect(await call(join(work, 'link', 'shots', 'a.png'))).toContain(refusal('props'))
    }
    expect(current.models.requests).toHaveLength(7)
  })

  it('asks for a low reasoning effort with room for the reasoning and the review, and sets no temperature', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 1280, 720)
    await review(current, { image: 'a.png', work: 'title screen', subject: 'the title screen' })
    const [request] = current.models.requests
    expect(request).toMatchObject({ reasoningEffort: 'low', maxTokens: 16_384 })
    expect(request).not.toHaveProperty('temperature')
  })

  it('uses the model\'s least effort when it lacks the configured one, and none for a model without efforts', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 1280, 720)
    current.models.reasoning = { efforts: [{ id: ReasoningEffortId('off'), name: 'Off' }], defaultEffort: ReasoningEffortId('off') }
    await review(current, { image: 'a.png', work: 'title screen', subject: 'the title screen' })
    current.models.reasoning = undefined
    await review(current, { image: 'a.png', work: 'title screen', subject: 'the title screen' })
    const [thinkingOff, noEfforts] = current.models.requests
    expect(thinkingOff?.reasoningEffort).toBe('off')
    expect(noEfforts).not.toHaveProperty('reasoningEffort')
  })

  it('picks the route\'s first model that takes images, and leaves the catalog out without the add-on service', async () => {
    current = await compose({}, { addons: false })
    current.models.models = [{ id: 'text-only', images: false }, { id: 'sees', images: true }]
    await png(join(current.work, 'ui.png'), 600, 600)
    expect((await review(current, { image: join(current.work, 'ui.png'), work: 'pause menu', subject: 'the pause menu' })).isError).toBe(false)
    expect(current.models.requests[0]?.model).toBe('sees')
    expect(current.models.requests[0]?.system).not.toContain('game_addons installs')
    const [message] = current.models.requests[0]?.messages ?? []
    expect((message?.content[1] as TextBlock).text).toContain('The look the game is going for: not given; judge it against the style the image itself sets.')
  })

  it('names to the reviewer only the tools of the plugins that the calling agent has, for the Session and for connected agents', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 640, 360)
    await review(current, { image: 'a.png', work: 'dock', subject: 'the dock at dusk' })
    current.ctx.tools.register(fixtureTool('ambientcg_search'))
    current.ctx.tools.register(fixtureTool('mcp__wasd_blender__execute_python'))
    await review(current, { image: 'a.png', work: 'dock', subject: 'the dock at dusk' })
    // An agent that sees only the review names none of them and no add-on, as after the user switched those plugins off.
    const onlyReviewId = brandString<SessionId>('only-review')
    const onlyReview = { id: onlyReviewId, session: await createUnpublishedSession(current.ctx, { id: onlyReviewId }) as Session } as Agent
    let scope!: Scope
    await current.ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, onlyReview) }, { inject: ['tools'] }))
    scope.ctx.tools.restrict({ allow: ['graphics_review'] })
    await executeToolFixture(current.ctx, {
      signal: new AbortController().signal, callId: ToolCallId('review-step'), name: 'graphics_review',
      arguments: { image: join(current.work, 'a.png'), kind: 'batch', work: 'dock', subject: 'the dock at dusk' }, agent: onlyReview,
    })
    // A connected agent's call, which has no Session, gets the tools that WASD Engine registers.
    const catalog = new GameToolCatalog(() => current?.providers ?? [], () => {})
    const [entry] = catalog.tools()
    const call = {
      client: { id: 'claude-code', title: 'Claude Code' }, signal: new AbortController().signal,
      session: () => Promise.reject(new Error('the review needs no Session')), reveal: () => {},
    }
    expect(await catalog.run(entry!, { image: join(current.work, 'a.png'), kind: 'batch', work: 'dock', subject: 'the dock at dusk' }, call))
      .not.toHaveProperty('isError')
    const [none, both, admitted, connected] = current.models.requests.map(request => String(request.system))
    expect(none).toContain('the agent also has a catalog of tested add-ons.')
    expect(none).toContain('  - sky3d (Godot): day and night sky')
    expect(none).not.toMatch(/ambientcg|headless Blender|- Blender:|sapling-tree-gen/u)
    for (const system of [both, connected]) {
      expect(system).toContain('the agent also has a headless Blender and a catalog of tested add-ons.')
      expect(system).toContain('- ambientcg_* (ambientCG): more than 2,000 free CC0 PBR materials')
      expect(system).toContain('\n- Blender: model, sculpt')
      expect(system).toContain('  - sky3d (Godot): day and night sky\n  - sapling-tree-gen (Blender): parametric trees and bushes')
    }
    expect(admitted).not.toMatch(/ambientcg|headless Blender|- Blender:|catalog of tested add-ons|game_addons|sky3d|sapling-tree-gen/u)
  })

  it('scales a large image down, and enlarges small pixel art by whole pixels until the route takes it without scaling it up', async () => {
    current = await compose()
    await png(join(current.work, 'big.png'), 4000, 2000)
    await writeCheckerboard(join(current.work, 'knight.png'), 32, 16)
    await review(current, { image: 'big.png', work: 'screenshot', subject: 'a screenshot' })
    await review(current, { image: 'knight.png', work: 'knight', subject: 'a pixel art knight' })
    const big = await sharp(current.models.stored[0]?.data).metadata()
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(1568)
    expect(big.width * big.height).toBeLessThanOrEqual(1_150_000)
    // 25 times 32×16 is the smallest whole enlargement of at least 544×544 pixels, the route's floor.
    expect(await checkerboardDifference(current.models.stored[1]!.data, 25)).toEqual({ width: 800, height: 400, differing: 0 })
    const [, second] = current.models.requests
    expect((second?.messages[0]?.content[1] as TextBlock).text).toContain('Image: knight.png, 32x16 px, shown at 800x400 px.')
  })

  it('passes on the account\'s own words where the user acts, and names no model on other failures', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const call = async (): Promise<string> => text(await review(current!, { image: 'a.png', work: 'crate', subject: 'a crate' }))
    current.models.reply = failedReply('ACCOUNT_QUOTA', LIMIT)
    expect(await call()).toContain(`${LIMIT} Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.`)
    current.models.reply = failedReply('AUTH', WAITLISTED)
    expect(await call()).toContain(`${WAITLISTED} Pass this on to the user, and go on without a review until they have done what it says.`)
    current.models.reply = failedReply('AUTH', 'DeepSeek Messages request failed (403)')
    expect(await call()).toContain(SIGN_IN)
    current.models.reply = failedReply('ACCOUNT_TOKEN_INVALID', 'Sign in again.')
    expect(await call()).toContain(SIGN_IN)
    current.models.reply = failedReply('SERVER', 'DeepSeek Messages request failed (503)')
    expect(await call()).toContain(TRY_AGAIN)
    current.models.reply = failedReply('RATE_LIMIT', 'DeepSeek is busy')
    expect(await call()).toContain('The graphics reviewer is busy. Wait a few seconds, then try again.')
    for (const code of ['INVALID_REQUEST', 'UNSUPPORTED_CONTENT']) {
      current.models.reply = failedReply(code, 'DeepSeek Messages image input requires a vision model')
      const refused = await call()
      expect(refused).toContain(REFUSED)
      expect(refused).not.toContain('DeepSeek')
    }
    current.models.reply = new LlmError('DeepSeek Messages transport failed', 'TRANSPORT')
    expect(await call()).toContain(TRY_AGAIN)
  })

  it('says why a reply holds no review instead of asking for the same call again', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const call = async (): Promise<string> => text(await review(current!, { image: 'a.png', work: 'crate', subject: 'a crate' }))
    current.models.reply = textReply('', 'max-tokens')
    expect(await call()).toContain('The graphics reviewer reached its length limit before it wrote a review, so the same call would likely stop '
      + 'again. Send a closer view of one part of the image, or a focus that names one thing to look at; if that stops too, go on without a '
      + 'review and tell the user.')
    current.models.reply = textReply('   ')
    expect(await call()).toContain('The graphics reviewer finished without writing a review. Check that the image shows the graphics to review '
      + 'and that subject describes it, then call it once more; if it again writes none, go on without a review and tell the user.')
    current.models.reply = textReply('**Fix first:** Model the trees', 'max-tokens')
    expect(await call()).toContain('**Fix first:** Model the trees\n\n(The review stops here: it reached its length limit.)')
  })

  it('tells a missing sign-in apart from a route that offers no reviewer or needs a newer WASD Engine, before any request', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const call = async (): Promise<string> => text(await review(current!, { image: 'a.png', work: 'crate', subject: 'a crate' }))
    current.models.models = []
    current.account.signedIn = false
    expect(await call()).toContain(SIGN_IN)
    // A sign-in that cannot be read cannot sign the requests either.
    current.account.unreadable = true
    expect(await call()).toContain(SIGN_IN)
    // Signed in, the route can list nothing that takes images, as when its reviewer needs a newer WASD Engine.
    current.account.unreadable = false
    current.account.signedIn = true
    expect(await call()).toContain(UNAVAILABLE)
    current.models.models = [{ id: 'text-only', images: false }]
    expect(await call()).toContain(UNAVAILABLE)
    expect(current.models.requests).toEqual([])
    expect(current.models.stored).toEqual([])
  })

  it('says the reviewer is not available without its route, the attachment store, or, for an empty listing, the account service', async () => {
    const unavailable = async (config: Partial<Config>, options: ComposeOptions, listed: boolean): Promise<string> => {
      const composition = await compose(config, options)
      try {
        if (!listed) composition.models.models = []
        await png(join(composition.work, 'a.png'), 600, 600)
        return text(await review(composition, { image: 'a.png', work: 'crate', subject: 'a crate' }))
      } finally {
        await composition.cleanup()
      }
    }
    expect(await unavailable({ provider: 'missing' }, {}, true)).toContain(UNAVAILABLE)
    expect(await unavailable({}, { attachments: false }, true)).toContain(UNAVAILABLE)
    expect(await unavailable({}, { account: false }, false)).toContain(UNAVAILABLE)
  })

  it('asks for one more try when the model service throws, the listing fails, or the reply has no end', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    const call = async (): Promise<string> => text(await review(current!, { image: 'a.png', work: 'crate', subject: 'a crate' }))
    current.models.listFailure = new Error('the listing broke')
    expect(await call()).toContain(TRY_AGAIN)
    current.models.listFailure = undefined
    current.models.reply = textReply('**Fix first:** Model the trees in Blender.').filter(chunk => chunk.type !== 'finish')
    expect(await call()).toContain(TRY_AGAIN)
    current.models.reply = textReply('**Fix first:** Model the trees in Blender.')
    current.ctx.on('llm/stream', () => { throw new Error('a stream listener failed') })
    const failed = await call()
    expect(failed).toContain(TRY_AGAIN)
    expect(failed).not.toContain('listener')
  })

  it('needs an absolute path from a call without an Agent, and sends that call without a Session id', async () => {
    current = await compose()
    await png(join(current.work, 'a.png'), 600, 600)
    expect(text(await review(current, { image: 'a.png', work: 'crate', subject: 'a crate' }, false))).toContain('Pass image as an absolute path.')
    expect((await review(current, { image: join(current.work, 'a.png'), work: 'crate', subject: 'a crate' }, false)).isError).toBe(false)
    expect(current.models.requests).toHaveLength(1)
    expect(current.models.requests[0]).not.toHaveProperty('sessionId')
  })

  it('sends a large image without transparency as JPEG', async () => {
    current = await compose()
    const noise = sharp({ create: { width: 1568, height: 733, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 60 } } })
    await writeFile(join(current.work, 'noise.png'), await noise.png({ compressionLevel: 1 }).toBuffer())
    expect((await review(current, { image: 'noise.png', work: 'noise', subject: 'a noisy screenshot' })).isError).toBe(false)
    expect(current.models.stored[0]).toMatchObject({ name: 'noise.png', mediaType: 'image/jpeg' })
    expect(await sharp(current.models.stored[0]?.data).metadata()).toMatchObject({ format: 'jpeg', width: 1568, height: 733 })
  })

  it('refuses a file above the size limit, one that cannot be converted, and links that loop', async () => {
    current = await compose({ maxImageBytes: 1024 * 1024 })
    await writeFile(join(current.work, 'huge.png'), Buffer.alloc(1024 * 1024 + 1))
    const whole = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 30 } } })
      .png().toBuffer()
    await writeFile(join(current.work, 'cut.png'), whole.subarray(0, Math.floor(whole.byteLength / 2)))
    expect(text(await review(current, { image: 'huge.png', work: 'x', subject: 'x' }))).toContain('huge.png is larger than 1 MB; pass a smaller image, such as a screenshot.')
    expect(text(await review(current, { image: 'cut.png', work: 'x', subject: 'x' }))).toContain('cut.png could not be converted for the review; save it as PNG and try again.')
    // Two links to each other fail the lookup, which the refusal names; Windows links need privileges.
    if (process.platform !== 'win32') {
      await symlink('b.png', join(current.work, 'a.png'))
      await symlink('a.png', join(current.work, 'b.png'))
      expect(text(await review(current, { image: 'a.png', work: 'x', subject: 'x' }))).toContain('a.png is a symbolic link that loops; pass the path of the image file itself.')
    }
    expect(current.models.requests).toEqual([])
  })

  it('refuses a configured model that the route holds back for a newer WASD Engine or that takes no images, before any request', async () => {
    current = await compose({ model: 'next-reviewer' })
    await png(join(current.work, 'a.png'), 600, 600)
    current.models.models = [{ id: 'next-reviewer', images: true }]
    current.models.refusals = { 'next-reviewer': 'CLIENT_UPGRADE_REQUIRED' }
    expect(text(await review(current, { image: 'a.png', work: 'crate', subject: 'a crate' }))).toContain(UPDATE)
    current.models.refusals = {}
    current.models.models = [{ id: 'next-reviewer', images: false }]
    expect(text(await review(current, { image: 'a.png', work: 'crate', subject: 'a crate' }))).toContain(UNAVAILABLE)
    expect(current.models.requests).toEqual([])
  })

  it('refuses a missing file, a folder, a file that is not an image, a GIF, and a network path, before any request', async () => {
    current = await compose()
    await mkdir(join(current.work, 'folder'))
    await writeFile(join(current.work, 'notes.png'), 'not an image')
    await writeFile(join(current.work, 'loop.gif'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).gif().toBuffer())
    expect(text(await review(current, { image: 'gone.png', work: 'x', subject: 'x' }))).toContain('does not exist; pass the path of the image to review.')
    expect(text(await review(current, { image: 'folder', work: 'x', subject: 'x' }))).toContain('is a folder; pass the path of a PNG, JPEG, or WebP image.')
    expect(text(await review(current, { image: 'notes.png', work: 'x', subject: 'x' }))).toContain('is not an image WASD Engine can read')
    expect(text(await review(current, { image: 'loop.gif', work: 'x', subject: 'x' }))).toContain('is a gif file; pass a PNG, JPEG, or WebP image.')
    expect(text(await review(current, { image: '//fileserver/share/a.png', work: 'x', subject: 'x' })))
      .toContain('//fileserver/share/a.png is a network path; pass an image on this computer.')
    expect(text(await review(current, { image: 'gone.png', work: 'x', subject: '  ' }))).toContain('Pass subject: what the image shows and what it is for.')
    expect(text(await review(current, { image: 'gone.png', work: ' \t', subject: 'x' })))
      .toContain('Pass work: a short name for the work under review, the same in each review of a batch.')
    expect(text(await review(current, { image: 'gone.png', subject: 'x' }))).toContain('"work"')
    expect(current.models.requests).toEqual([])
  })
})

describe('failureMessage', () => {
  it('names no model, provider, or cost, and asks for another call only when one can help', () => {
    const wrong: string[] = []
    for (const code of [...Object.keys(LLM_FAILURE_CODES), 'HTTP_404']) {
      const message = failureMessage({ code, message: 'DeepSeek model "deepseek-v4-flash" failed for DeepSeek Harness 0.2.0' })
      if (/DeepSeek|deepseek|Harness|LLM|same model/u.test(message)) wrong.push(`${code} names the model: ${message}`)
      if (!['QUOTA', 'ACCOUNT_QUOTA'].includes(code) && /cost|credit|charge|usage|price/iu.test(message)) wrong.push(`${code} names a cost: ${message}`)
      if (PERMANENT.includes(code) && /try again|once more/iu.test(message)) wrong.push(`${code} invites a retry: ${message}`)
    }
    expect(wrong).toEqual([])
    expect(failureMessage({ code: 'CLIENT_UPGRADE_REQUIRED', message: '' })).toBe(UPDATE)
    expect(failureMessage({ code: 'NO_ADAPTER', message: '' })).toBe(UNAVAILABLE)
    expect(failureMessage({ code: 'INVALID_REQUEST', message: '' })).toBe(REFUSED)
    expect(failureMessage({ code: 'TIMEOUT', message: '' })).toBe(TRY_AGAIN)
  })
})
