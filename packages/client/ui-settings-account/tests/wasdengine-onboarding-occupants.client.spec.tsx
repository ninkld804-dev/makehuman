// @vitest-environment jsdom
/**
 * The steps that other plugins draw in the Desktop introduction (fork-owned drift spec; `wasdengine/FORK.md` lists the
 * fork changes), mounted from the Web client's own rows with progress saved through the settings Remote: the occupants
 * of the introduction's slots show between the welcome and the last choice, in the order of their steps, each with the
 * introduction's heading and its way on, and the steps of a plugin that is gone stay out.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { ok, type RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import { createClientTest, type TestClient, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { ChatSettingsSchema } from '../../ui-chat/src/chat-settings.ts'
import { DeveloperToolsSettingsSchema } from '../../ui-settings/src/developer-tools-settings.ts'
import { Config } from '../src/index.ts'
import { en } from '../src/client/locales.ts'
import { withWasdengineMessages } from '../src/client/wasdengine-copy.ts'
import { WasdengineUsageTile } from '../src/client/wasdengine-usage-tile.tsx'

const SELF = '@deepseek-ai/dsh-client-ui-settings-account'
const it = createClientTest({ roster: webApp.closure([SELF]) }, { mount: true })
const copy = withWasdengineMessages({ en }).en
const stored: AccountView = {
  status: 'credential-stored', attempt: null,
  links: { usageUrl: 'https://wasdengine.example/usage', topUpUrl: 'https://wasdengine.example/top_up' },
}

beforeEach(() => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  vi.stubGlobal('dshDesktop', {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

/** Answer the settings Remote from memory, and return the introduction's saved progress. */
function settings(mock: RemoteMock): Readonly<Record<string, unknown>> {
  const schemas = { 'ui-settings-account': Config, 'ui-chat': ChatSettingsSchema, 'ui-settings': DeveloperToolsSettingsSchema }
  const values: Record<string, Record<string, unknown>> = {
    'ui-settings-account': { version: 1, step: 'welcome', purpose: null, process: null, workflow: null, completion: null, usage: 'compact', developerTools: false },
    'ui-chat': { transcriptView: 'compact', performanceUsage: 'detailed', linkOpening: 'sidebar' },
    'ui-settings': { enabled: false },
  }
  const namespace = (ns: keyof typeof schemas) => ({
    ns, autoGenerate: false, schema: JSON.parse(JSON.stringify(schemas[ns].toJSON())) as JsonValue,
    value: { ...values[ns] } as JsonValue, applies: 'live' as const, secrets: [], revision: 0,
  })
  mock.remote.settings.describe.mockImplementation(async () => ok({
    writable: true, hasDocument: true, namespaces: (Object.keys(schemas) as (keyof typeof schemas)[]).map(namespace),
  }))
  mock.remote.settings.mutate.mockImplementation(async (ns, ops) => {
    const key = ns as keyof typeof schemas
    for (const op of ops) if (op.op === 'set') values[key]![String(op.path[0])] = op.value
    return ok(namespace(key))
  })
  return values['ui-settings-account']!
}

/** Occupy the introduction's slots, as the plugins that draw its steps do. */
function occupy(c: TestClient): () => void {
  const page = (name: string, next: (() => void) | undefined): ReactNode =>
    <div data-occupant={name}>{next !== undefined && <button type="button" onClick={next}>{`Leave ${name}`}</button>}</div>
  const disposers = [
    c.ctx.slots.register({ name: 'settings.account.onboarding.areas' }, ({ next }) => page('areas', next)),
    c.ctx.slots.register({ name: 'settings.account.onboarding.engines' }, ({ next, heading, headingId }) =>
      <><h1 id={headingId} ref={heading} tabIndex={-1}>Engines</h1>{page('engines', next)}</>),
    c.ctx.slots.register({ name: 'settings.account.onboarding.agent-logos' }, () => page('agent-logos', undefined)),
    c.ctx.slots.register({ name: 'settings.account.onboarding.agents' }, ({ next }) => page('agents', next)),
  ]
  return () => { for (const dispose of disposers) dispose() }
}

const occupants = (): string[] => [...document.querySelectorAll('[data-occupant]')].map(element => element.getAttribute('data-occupant')!)
const click = async (role: 'button' | 'radio', name: string | RegExp): Promise<void> => {
  const control = await screen.findByRole(role, { name })
  await act(async () => { fireEvent.click(control) })
}

it('shows each occupant at its step, the choice of game engines after the pages on each part of a game', async ({ start, mock }) => {
  const progress = settings(mock)
  const c = await start()
  occupy(c)
  mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  await click('button', en.onboardingStart)
  await waitFor(() => { expect(occupants()).toEqual(['areas']) })
  await click('button', 'Leave areas')
  await waitFor(() => { expect(occupants()).toEqual(['engines']) })
  expect(progress.step).toBe('engines')
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Engines' }))
  await click('button', 'Leave engines')
  await waitFor(() => { expect(occupants()).toEqual(['agent-logos']) })
  expect(progress.step).toBe('workflow')
  await click('radio', new RegExp(copy.onboardingWorkflowAgent))
  await click('button', en.onboardingContinue)
  await waitFor(() => { expect(occupants()).toEqual(['agents']) })
  expect(progress).toMatchObject({ step: 'agents', workflow: 'agent', completion: null })
}, 60_000)

it('leaves out the steps of plugins that are gone', async ({ start, mock }) => {
  const progress = settings(mock)
  const c = await start()
  occupy(c)()
  mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  await click('button', en.onboardingStart)
  await waitFor(() => { expect(progress.step).toBe('purpose') })
  expect(occupants()).toEqual([])
  expect(mock.remote.settings.mutate.mock.calls.flatMap(([, ops]) => ops.flatMap(op => op.op === 'set' && op.path[0] === 'step' ? [op.value] : [])))
    .toEqual(['purpose'])
}, 60_000)

it('keeps the step on screen while the connection that reports the account is lost', async ({ start, mock }) => {
  const progress = settings(mock)
  const c = await start()
  occupy(c)
  mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  await click('button', en.onboardingStart)
  await click('button', 'Leave areas')
  await waitFor(() => { expect(occupants()).toEqual(['engines']) })
  const changes = vi.fn()
  c.ctx.on('account-ui/change', changes)
  mock.streams.fail('account/watch', Object.assign(new Error('connection lost'), { code: 'gateway/carrier-lost' }))
  await waitFor(() => { expect(changes).toHaveBeenCalledWith(expect.objectContaining({ view: stored, failed: true }), true) })
  expect(occupants()).toEqual(['engines'])
  expect(progress.step).toBe('engines')
}, 60_000)

for (const native of [false, true]) it(`opens Platform pages from the out-of-usage tile in an app that shows them (${native})`, async ({ start }) => {
  if (native) vi.stubGlobal('dshPlatform', { open: vi.fn(), setBounds: vi.fn(), close: vi.fn() })
  const c = await start()
  const tile = c.ctx.slots.entries('conversation.chat.turn-failure.row').find(entry => entry.component === WasdengineUsageTile)!
  expect('openPlatformPage' in tile.inject!()).toBe(native)
}, 60_000)
