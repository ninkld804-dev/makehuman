/**
 * WASDEngine fork (wasdengine/FORK.md): plugin recommendations offer no bundle that the Plugins page hides, such as voice
 * input and read aloud, whose speech routes the WASD Engine API does not serve, or computer use.
 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { HIDDEN_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { bundle, fixture, proposal } from './fixture.ts'

/** Shipped optional bundles that WASD Engine hides. */
const HIDDEN = ['@deepseek-ai/dsh-experimental-voice-input-bundle', '@deepseek-ai/dsh-read-aloud-bundle', '@deepseek-ai/dsh-cua-bundle']

describe('WASD Engine hidden bundles', () => {
  it('leaves the bundles the Plugins page hides out of the catalog and refuses a card that names one', async () => {
    expect(HIDDEN.filter(name => !HIDDEN_BUNDLES.has(name))).toEqual([])
    const f = await fixture()
    f.manager.listBundles.mockResolvedValue([bundle, ...HIDDEN.map(name => ({ ...bundle, name }))])
    const result = await executeToolFixture(f.ctx, { name: 'skill', arguments: { name: 'official-plugins' }, agent: f.agent,
      callId: brandString<ToolCallId>('catalog'), signal: new AbortController().signal })
    expect(result.isError, JSON.stringify(result.content)).toBe(false)
    const { value } = result
    const content = typeof value === 'object' && value !== null && 'content' in value ? value.content : undefined
    if (typeof content !== 'string') throw new Error('the skill returned no content')
    const catalog = content.slice(content.lastIndexOf('## Official plugins'))
    expect(catalog).toContain(`"name":"${bundle.name}"`)
    for (const name of HIDDEN) expect(catalog).not.toContain(`"name":"${name}"`)
    for (const [index, name] of HIDDEN.entries()) {
      f.agent.session.append('turn/start', { turn: index + 1 })
      const card = f.propose(`card-hidden-${index}`, { ...proposal, details: { name } })
      expect(await f.ctx.pluginRecommendations.describe(f.agent, card)).toEqual({ status: 'refused', reason: 'unavailable' })
      expect(await f.ctx.actionCards.act(f.agent, card, 'enable')).toEqual({ status: 'refused', reason: 'unavailable' })
    }
    expect(f.manager.setBundleEnabled).not.toHaveBeenCalled()
  })
})
