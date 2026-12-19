/**
 * The choice of game engines through a profile that the Loader boots with the real Settings service and configuration
 * editor: `choose` saves it in the profile patch without remounting the plugin, the chosen engines install at once,
 * a restart keeps the choice, and a write that has not seen the latest choice is refused.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, it, onTestFinished, vi } from 'vitest'
import GameEngines, { type GameEngineId, type GameEngineView } from '../src/index.ts'

/** Boot a profile whose bundle holds the game engines plugin beside the services it saves with. */
function profile() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-game-engines-')))
  let running: Context | undefined
  onTestFinished(async () => { try { await running?.fiber.dispose() } finally { rmSync(home, { recursive: true, force: true }) } })
  const dir = join(home, 'profiles', 'test')
  initProfile(dir, ['test-bundle'])
  const bundle = join(dir, 'node_modules', 'test-bundle')
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(home, 'package.json'), '{"name":"test-installation"}\n')
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'test-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  writeFileSync(join(bundle, 'cordis.patch.yml'), ['- insert:', ...['config-editor', 'settings', 'typert', 'game-engines']
    .flatMap(id => [`    - id: ${id}`, `      name: cordis:${id}`]), ''].join('\n'))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const context: ProfileContext = {
    name: 'test', startedBundles: ['test-bundle'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home, overlayPaths: [], telemetryDisabledEnv: undefined,
  }
  return {
    saved: () => readFileSync(context.patchPath, 'utf8'),
    async start(): Promise<Context> {
      await running?.fiber.dispose()
      running = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', context), (root) => {
        root.provide('profileContext', context)
        Object.assign(root.loader.builtins, {
          'config-editor': ConfigEditor, settings: Settings, typert: TypertRegistry, 'game-engines': GameEngines,
        })
      })
      return running
    },
  }
}

/** Provide an engine that is missing until it installs; its installations are recorded. */
function provide(ctx: Context, id: GameEngineId) {
  let state: GameEngineView['state'] = 'missing'
  const install = vi.fn(async () => {
    state = 'ready'
    return { id, state }
  })
  ctx.get('gameEngines')!.provide({ id, view: async () => ({ id, state }), install, watch: () => () => {} })
  return install
}

const form = (ctx: Context) => ctx.settings.describe().find(descriptor => (descriptor.ns as string) === 'game-engines')!
const chosenInForm = (ctx: Context): unknown => (form(ctx).value as { engines?: unknown }).engines ?? null

it('saves the choice without restarting the plugin, installs what it names, and keeps it after a restart', async () => {
  const app = profile()
  const ctx = await app.start()
  const engines = ctx.get('gameEngines')!
  const entry = ctx.configEditor.entries().find(row => row.options.id === 'game-engines')!
  const { fiber } = entry
  const changed = vi.fn()
  ctx.on('game-engines/changed', changed)
  const installs = { godot: provide(ctx, 'godot'), unreal: provide(ctx, 'unreal') }
  // A new installation chose nothing: agents get Godot's tools, and nothing installs by itself.
  expect(chosenInForm(ctx)).toBeNull()
  expect([engines.chosen(), engines.offers('godot'), engines.offers('unreal')]).toEqual([undefined, true, false])
  expect([installs.godot, installs.unreal].flatMap(install => install.mock.calls)).toEqual([])

  await engines.choose(['unreal'])
  expect(entry.fiber === fiber).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
  expect(engines.chosen()).toEqual(['unreal'])
  expect([engines.offers('godot'), engines.offers('unreal')]).toEqual([false, true])
  await vi.waitFor(() => { expect(installs.unreal).toHaveBeenCalledOnce() })
  expect(installs.godot).not.toHaveBeenCalled()

  await engines.choose(['unreal', 'godot'])
  expect(engines.chosen()).toEqual(['godot', 'unreal'])
  await vi.waitFor(() => { expect(installs.godot).toHaveBeenCalledOnce() })
  expect(installs.unreal).toHaveBeenCalledOnce()
  expect(app.saved()).toMatch(/engines: both\n/u)
  expect(chosenInForm(ctx)).toBe('both')

  const restarted = await app.start()
  expect(restarted.get('gameEngines')!.chosen()).toEqual(['godot', 'unreal'])
  const again = provide(restarted, 'godot')
  await vi.waitFor(() => { expect(again).toHaveBeenCalledOnce() })
  await restarted.get('gameEngines')!.choose(['godot'])
  expect(restarted.get('gameEngines')!.offers('unreal')).toBe(false)
  expect(app.saved()).toMatch(/engines: godot\n/u)
})

it('refuses a write that has not seen the latest choice, as the window\'s adoption of Godot sends one', async () => {
  const ctx = await profile().start()
  const engines = ctx.get('gameEngines')!
  const { revision } = form(ctx)
  await engines.choose(['unreal'])
  const set = (value: string, expected: number) =>
    ctx.settings.mutate('game-engines', [{ op: 'set', path: ['engines'], value }], expected)
  await expect(set('godot', revision)).rejects.toMatchObject({ code: 'SETTINGS_CONFLICT' })
  expect(engines.chosen()).toEqual(['unreal'])
  await set('godot', form(ctx).revision)
  expect(engines.chosen()).toEqual(['godot'])
})
