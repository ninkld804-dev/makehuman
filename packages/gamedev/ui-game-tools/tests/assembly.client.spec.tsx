// @vitest-environment jsdom
/**
 * The Game tools tab in the assembled Web client: the web profile's bundle roster, the fork's overlay row included,
 * boots without a new boot-time Remote call, the Plugins page's Game tools tab lists the tools but Godot with their
 * logos, and a switch there writes through the plugin manager, with a toast that outlives the tab.
 */
import type { PluginInventorySnapshot } from '@deepseek-ai/dsh-api-remotes/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { fireEvent, screen, within } from '@testing-library/react'
import { expect, vi } from 'vitest'
import {
  AMBIENTCG, BLENDER, BLENDER_ICON, ELEVENLABS, GAME_ADDONS, GIMP, GIMP_ICON, GODOT, IMAGE_GENERATION, OTHER, POLY_HAVEN,
  SUPERCOLLIDER,
} from './fixtures.client.ts'

usePinnedBrowserLanguages('en-US')

const PACKAGE = '@deepseek-ai/dsh-client-ui-game-tools'

const it = createClientTest({ roster: webApp.without(['@deepseek-ai/dsh-client-ui-settings-models']) }, { mount: true })

const SNAPSHOT: PluginInventorySnapshot = {
  managementAvailable: true,
  entries: [OTHER, AMBIENTCG, BLENDER, ELEVENLABS, GAME_ADDONS, GIMP, GODOT, IMAGE_GENERATION, POLY_HAVEN, SUPERCOLLIDER],
}

it('opens the Plugins page on the Game tools tab with each tool and its logo, without a boot-time Remote call', async ({ mock, remote, start }) => {
  expect(webApp.rows.map(row => row.name)).toContain(PACKAGE)
  remote.pluginInventory.list.mockResolvedValue(ok(SNAPSHOT))
  remote.pluginManager.listBundles.mockResolvedValue(ok([]))
  remote.pluginManager.listPlugins.mockResolvedValue(
    ok([OTHER, AMBIENTCG, BLENDER, ELEVENLABS, GAME_ADDONS, GIMP, GODOT, IMAGE_GENERATION, POLY_HAVEN, SUPERCOLLIDER]),
  )
  const client = await start()
  await vi.waitFor(() => {
    expect(client.ctx.slots.entries('plugins.tab').map(entry => entry.options.id)).toContain('game-tools')
  })
  expect(mock.log.calls('pluginInventory/list')).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
  fireEvent.click(await screen.findByRole('tab', { name: 'Game tools' }))
  const list = await screen.findByRole('list', { name: 'Game tools' })
  const cards = within(list).getAllByRole('listitem')
  expect(cards.map(card => card.getAttribute('data-game-tool'))).toEqual([
    AMBIENTCG.moduleName, BLENDER.moduleName, ELEVENLABS.moduleName, GAME_ADDONS.moduleName, GIMP.moduleName,
    IMAGE_GENERATION.moduleName, POLY_HAVEN.moduleName, SUPERCOLLIDER.moduleName,
  ])
  expect(cards.map(card => card.querySelector('img')?.getAttribute('src')))
    .toEqual([undefined, BLENDER_ICON, undefined, undefined, GIMP_ICON, undefined, undefined, undefined])
}, 60_000)

it('switches a tool from the Plugins page Game tools tab, and its toast stays when the tab closes', async ({ mock, remote, start }) => {
  remote.pluginInventory.list.mockResolvedValue(ok(SNAPSHOT))
  remote.pluginManager.listBundles.mockResolvedValue(ok([]))
  remote.pluginManager.listPlugins.mockResolvedValue(
    ok([OTHER, AMBIENTCG, BLENDER, ELEVENLABS, GAME_ADDONS, GIMP, GODOT, IMAGE_GENERATION, POLY_HAVEN, SUPERCOLLIDER]),
  )
  remote.pluginManager.setPluginEnabled.mockResolvedValue(ok({
    changed: true, application: 'restart-required', restartReason: 'no-hmr', stage: 'enable', target: GIMP.entryId, enabled: true,
  }))
  await start()
  fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
  fireEvent.click(await screen.findByRole('tab', { name: 'Game tools' }))
  const gimp = await screen.findByRole('switch', { name: 'Enable GIMP' })
  expect(gimp.getAttribute('aria-checked')).toBe('false')
  expect(screen.getByRole('switch', { name: 'Enable Blender' }).getAttribute('aria-checked')).toBe('true')
  const before = mock.log.calls('pluginManager/listPlugins').length
  fireEvent.click(gimp)
  await vi.waitFor(() => { expect(remote.pluginManager.setPluginEnabled).toHaveBeenCalledWith(GIMP.entryId, true) })
  await vi.waitFor(() => { expect(mock.log.calls('pluginManager/listPlugins').length).toBeGreaterThan(before) })
  const restart = 'Restart WASD Engine to apply the change to GIMP. This profile applies changes only at startup.'
  expect(await screen.findByText(restart)).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Installed' }))
  expect(screen.queryByRole('switch', { name: 'Enable GIMP' })).toBeNull()
  expect(screen.getByText(restart)).toBeTruthy()
}, 60_000)
