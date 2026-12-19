// @vitest-environment jsdom
/**
 * The shipped Web client composition: the choice of game engines fills the Desktop introduction's step and adds a row to
 * Settings › General, and unloading the plugin removes both. An introduction that stopped at the step comes back to it,
 * saves a pick through the Host, shows how its installation goes, and leads on to the next step. Godot becomes the
 * choice of an installation that finished the introduction before it asked.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { Config as OnboardingConfig } from '@deepseek-ai/dsh-client-ui-settings-account'
import { ok, type RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import z from '@deepseek-ai/schemastery'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { EnginesRow } from '../src/client/EnginesRow.tsx'
import { EnginesStep } from '../src/client/EnginesStep.tsx'
import { en } from '../src/client/locales.ts'
import type { GameEnginesView } from '../src/types.ts'

const SELF = '@deepseek-ai/dsh-game-engines'
/** The settings schemas that the Host describes; a Client program cannot import the game engines' own `Config`. */
const SCHEMAS = {
  'ui-settings-account': OnboardingConfig,
  'game-engines': z.object({ engines: z.union(['godot', 'unreal', 'both', z.const(null)]).volatile() }),
}
const it = createClientTest({ roster: webApp })
const mounted = createClientTest({ roster: webApp.closure([SELF]) }, { mount: true })

beforeEach(() => {
  // The account plugin declares the introduction, and with it the step's slot, in the Desktop app only.
  vi.stubGlobal('dshDesktop', {})
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

/**
 * Answer the settings Remote from memory.
 * @param mock - the test's Remote.
 * @param progress - the introduction's saved progress.
 * @returns the saved settings of both plugins, and every write with the revision it named.
 */
function settings(mock: RemoteMock, progress: Readonly<Record<string, unknown>>) {
  const saved: Record<keyof typeof SCHEMAS, Record<string, unknown>> = {
    'ui-settings-account': { version: 1, step: 'welcome', purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false, ...progress },
    'game-engines': {},
  }
  const writes: { ns: string; field: string; value: unknown; revision: number | undefined }[] = []
  const namespace = (ns: keyof typeof SCHEMAS) => ({
    ns, autoGenerate: false, schema: JSON.parse(JSON.stringify(SCHEMAS[ns].toJSON())) as JsonValue,
    value: { ...saved[ns] } as JsonValue, applies: 'live' as const, secrets: [], revision: writes.filter(write => write.ns === ns).length + 7,
  })
  mock.remote.settings.describe.mockImplementation(async () => ok({
    writable: true, hasDocument: true, namespaces: (Object.keys(SCHEMAS) as (keyof typeof SCHEMAS)[]).map(namespace),
  }))
  mock.remote.settings.mutate.mockImplementation(async (ns, ops, revision) => {
    const key = ns as keyof typeof SCHEMAS
    for (const op of ops) {
      if (op.op !== 'set') continue
      saved[key][String(op.path[0])] = op.value
      writes.push({ ns: key, field: String(op.path[0]), value: op.value, revision })
    }
    return ok(namespace(key))
  })
  return { saved, writes }
}

it('fills the introduction\'s step and adds a row to Settings › General, and removes both on unload', async ({ mock, start }) => {
  settings(mock, {})
  const c = await start()
  const step = () => c.ctx.slots.entries('settings.account.onboarding.engines').map(entry => entry.component)
  const row = () => c.ctx.slots.entries('settings.general.item').filter(entry => entry.component === EnginesRow)
  await vi.waitFor(() => { expect(step()).toEqual([EnginesStep]) })
  expect(row().map(entry => entry.options.id)).toEqual(['game-engines'])
  // Nothing follows the Host's engines before the step or the row shows.
  expect(mock.log.streams('gameEngines/follow')).toEqual([])

  await c.unload(SELF)
  expect(step()).toEqual([])
  expect(row()).toEqual([])
}, 60_000)

mounted('comes back to the step, saves a pick, shows its installation, and leads on', async ({ mock, start }) => {
  const { saved, writes } = settings(mock, { step: 'engines' })
  const views: Record<string, GameEnginesView> = {
    none: { chosen: null, engines: [{ id: 'godot', state: 'missing' }, { id: 'unreal', state: 'missing', version: '5.9', needs: 'engine' }] },
    godot: { chosen: ['godot'], engines: [{ id: 'godot', state: 'installing', progress: { phase: 'downloading', receivedBytes: 10, totalBytes: 40 } }, { id: 'unreal', state: 'missing', version: '5.9', needs: 'engine' }] },
  }
  mock.stream('gameEngines/follow', (_args, stream) => { stream.push(views['none']) })
  mock.unary('gameEngines/choose', ok(undefined))
  await start()
  mock.streams.push('account/watch', { type: 'snapshot', state: {
    status: 'credential-stored', attempt: null,
    links: { usageUrl: 'https://site.test/usage', topUpUrl: 'https://site.test/top_up' },
  } })
  const heading = await screen.findByRole('heading', { level: 1, name: en['step.title'] })
  expect(document.activeElement).toBe(heading)
  expect(screen.queryByRole('button', { name: en['step.continue'] })).toBeNull()
  // The introduction stays at the saved step: it writes none by itself.
  expect(writes).toEqual([])

  await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Godot' })) })
  expect(mock.log.calls('gameEngines/choose').map(call => call.args)).toEqual([[{ engines: ['godot'] }]])
  await act(async () => { mock.streams.push('gameEngines/follow', views['godot']) })
  const card = document.querySelector<HTMLElement>('[data-engine="godot"]')!
  await waitFor(() => { expect(within(card).getByRole('status').textContent).toBe('Downloading… 25%') })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['step.continue'] })) })
  // This roster has no plugin that sets another agent up, so the introduction does not ask for one.
  await waitFor(() => { expect(saved['ui-settings-account']['step']).toBe('purpose') })
  expect(screen.queryByRole('heading', { level: 1, name: en['step.title'] })).toBeNull()
  // The Host saves the pick; the window writes no choice of its own while the introduction runs.
  expect(writes.filter(write => write.ns === 'game-engines')).toEqual([])
}, 60_000)

it('makes Godot the choice of an installation that finished the introduction before it asked', async ({ mock, start }) => {
  const { writes } = settings(mock, { step: 'done', completion: 'completed' })
  await start()
  await vi.waitFor(() => { expect(writes).toEqual([{ ns: 'game-engines', field: 'engines', value: 'godot', revision: 7 }]) })
}, 60_000)
