// @vitest-environment jsdom
/**
 * The shipped Web client composition: the game add-ons fill the Desktop introduction's pages on each part of a game,
 * the section under the Your games view's projects, which shows while the user builds games with another agent, and the
 * blank home's outermost frame layer, which shows the section under the composer for the built-in agent; unloading the
 * plugin removes them.
 */
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { Config as OnboardingConfig } from '@deepseek-ai/dsh-client-ui-settings-account'
import { afterEach, expect, vi } from 'vitest'
import { AreaShowcase } from '../src/client/AreaShowcase.tsx'
import { HomeShowcase } from '../src/client/HomeShowcase.tsx'
import { HOME_SHOWCASE_ORDER } from '../src/client/mount.ts'
import { OnboardingAreas } from '../src/client/OnboardingAreas.tsx'

const it = createClientTest({ roster: webApp })

const SELF = '@deepseek-ai/dsh-game-addons'

/** The account plugin's settings schema as the Host serializes it. */
const ONBOARDING_SCHEMA: unknown = JSON.parse(JSON.stringify(OnboardingConfig.toJSON()))

afterEach(() => { vi.unstubAllGlobals() })

it('fills the introduction\'s pages on each part of a game, the Your games section, and the blank home\'s section, and removes them on unload', async ({ mock, start }) => {
  // The account plugin declares the introduction, and with it the pages' slot, in the Desktop app only; the projects
  // view, which declares the section's slot, shows while the introduction's workflow choice is With another agent.
  vi.stubGlobal('dshDesktop', {})
  mock.unary('settings/describe', {
    ok: true as const,
    value: { writable: true, hasDocument: true, namespaces: [{
      ns: 'ui-settings-account', schema: ONBOARDING_SCHEMA, applies: 'live' as const, secrets: [] as never[], revision: 1,
      value: { version: 1, step: 'done', completion: 'completed', usage: 'compact', developerTools: false, workflow: 'agent' },
    }] },
  })
  const c = await start()
  const occupants = (name: 'settings.account.onboarding.areas' | 'game-mcp.projects.areas'): unknown[] =>
    c.ctx.slots.spec(name) === undefined ? [] : c.ctx.slots.entries(name).map(entry => entry.component)
  await vi.waitFor(() => {
    expect(occupants('settings.account.onboarding.areas')).toEqual([OnboardingAreas])
    expect(occupants('game-mcp.projects.areas')).toEqual([AreaShowcase])
  })
  // The home's other layer, the click animation's, keeps the default order, so the section's layer wraps it.
  const layers = (): unknown[] => c.ctx.slots.entries('conversation.hero.frame').map(entry => entry.component)
  expect(c.ctx.slots.entries('conversation.hero.frame').find(entry => entry.component === HomeShowcase)?.options)
    .toMatchObject({ id: 'game-addons-areas', order: HOME_SHOWCASE_ORDER })
  expect(HOME_SHOWCASE_ORDER).toBeLessThan(0)
  expect(layers()).toHaveLength(2)

  await c.unload(SELF)
  expect(occupants('settings.account.onboarding.areas')).toEqual([])
  expect(occupants('game-mcp.projects.areas')).toEqual([])
  expect(layers()).not.toContain(HomeShowcase)
  expect(layers()).toHaveLength(1)
}, 60_000)
