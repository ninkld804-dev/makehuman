/** Host answers the Game tools specs share: the tool entries as the inventory and the plugin manager list them. */
import type {
  ChangeResult, PluginEntryId, PluginInfo, PluginInventorySnapshot, RemoteResult,
} from '@deepseek-ai/dsh-api-remotes/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'

/** A Loader entry id. */
export function entryId(value: string): PluginEntryId {
  return brandString<PluginEntryId>(value)
}

/** The icon data URL the Host would send for Blender. */
export const BLENDER_ICON = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzYiIGhlaWdodD0iMzYiLz4='

/** The icon data URL the Host would send for GIMP. */
export const GIMP_ICON = 'data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMzYgMzYiLz4='

/** ambientCG running, switchable through its patch row, with a package that declares no icon. */
export const AMBIENTCG: PluginInfo = {
  entryId: entryId('ambientcg'),
  moduleName: '@deepseek-ai/dsh-ambientcg',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'ambientcg',
  meta: { title: 'ambientCG', description: 'Find CC0 materials.' },
}

/** Blender as the plugin manager lists it: running, switchable through its patch row. */
export const BLENDER: PluginInfo = {
  entryId: entryId('blender'),
  moduleName: '@deepseek-ai/dsh-blender',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'blender',
  meta: {
    title: { en: 'Blender', zh: 'Blender 建模' },
    description: { en: 'Build 3D models.', zh: '构建 3D 模型。' },
    icon: BLENDER_ICON,
  },
}

/** ElevenLabs running, switchable through its patch row, with a package that declares no icon. */
export const ELEVENLABS: PluginInfo = {
  entryId: entryId('elevenlabs'),
  moduleName: '@deepseek-ai/dsh-elevenlabs',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'elevenlabs',
  meta: { title: 'ElevenLabs', description: 'Make voices, sound effects, and music.' },
}

/** Image generation running, switchable through its patch row, with a package that declares no icon. */
export const IMAGE_GENERATION: PluginInfo = {
  entryId: entryId('image-generation'),
  moduleName: '@deepseek-ai/dsh-image-generation',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'image-generation',
  meta: { title: 'Nano Banana', description: 'Make game art, UI pieces, and textures.' },
}

/** The game add-ons running, switchable through their patch row. */
export const GAME_ADDONS: PluginInfo = {
  entryId: entryId('game-addons'),
  moduleName: '@deepseek-ai/dsh-game-addons',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'game-addons',
  meta: { title: 'Game add-ons', description: 'Install tested add-ons.' },
}

/** GIMP switched off in the profile patch. */
export const GIMP: PluginInfo = {
  entryId: entryId('gimp'),
  moduleName: '@deepseek-ai/dsh-gimp',
  enabled: false,
  fiberPhase: null,
  patchId: 'gimp',
  meta: { title: 'GIMP', description: 'Paint 2D art.', icon: GIMP_ICON },
}

/** Godot running; the tab leaves it out, because Settings → General switches the game engines. */
export const GODOT: PluginInfo = {
  entryId: entryId('godot'),
  moduleName: '@deepseek-ai/dsh-godot',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'godot',
  meta: { title: 'Godot', description: 'Run Godot games.' },
}

/** Poly Haven running, switchable through its patch row, with a package that declares no icon. */
export const POLY_HAVEN: PluginInfo = {
  entryId: entryId('polyhaven'),
  moduleName: '@deepseek-ai/dsh-polyhaven',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'polyhaven',
  meta: { title: 'Poly Haven', description: 'Find CC0 assets.' },
}

/** SuperCollider running, switchable through its patch row. */
export const SUPERCOLLIDER: PluginInfo = {
  entryId: entryId('supercollider'),
  moduleName: '@deepseek-ai/dsh-supercollider',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'supercollider',
  meta: { title: 'SuperCollider', description: 'Render game audio.' },
}

/** An unrelated Loader entry the tab leaves out. */
export const OTHER: PluginInfo = {
  entryId: entryId('tool-web'),
  moduleName: '@deepseek-ai/dsh-tool-web',
  enabled: true,
  fiberPhase: 'active',
  patchId: 'tool-web',
}

/** The Loader entries both answers hold unless a test names others: the unrelated one, then every game tool and Godot. */
const ENTRIES: readonly PluginInfo[] = [
  OTHER, AMBIENTCG, BLENDER, ELEVENLABS, GAME_ADDONS, GIMP, GODOT, IMAGE_GENERATION, POLY_HAVEN, SUPERCOLLIDER,
]

/**
 * The inventory answer for these entries.
 * @param entries - the Loader entries.
 * @param managementAvailable - whether the Host manages a profile.
 * @returns the successful answer.
 */
export function inventory(
  entries: readonly PluginInfo[] = ENTRIES,
  managementAvailable = true,
): RemoteResult<PluginInventorySnapshot> {
  return { ok: true, value: { managementAvailable, entries } }
}

/**
 * The plugin manager's answer for these entries.
 * @param entries - the Loader entries.
 * @returns the successful answer.
 */
export function plugins(entries: readonly PluginInfo[] = ENTRIES): RemoteResult<PluginInfo[]> {
  return { ok: true, value: [...entries] }
}

/**
 * A failed Remote answer.
 * @param denied - whether it is the owner-only refusal a Peer without access receives.
 * @returns the failed answer.
 */
export function failed<T>(denied = false): RemoteResult<T> {
  return {
    ok: false,
    error: denied
      ? new RemoteError('remote-access/denied', 'access denied', { action: 'pluginInventory/list', reason: 'no-allow' })
      : new RemoteError('gateway/internal', 'the Host is gone', {}),
  }
}

/**
 * A switch write's answer.
 * @param result - the fields that differ from an applied change.
 * @returns the successful answer.
 */
export function change(result: Partial<ChangeResult> = {}): RemoteResult<ChangeResult> {
  return { ok: true, value: { changed: true, application: 'applied', stage: 'enable', target: 'blender', ...result } }
}
